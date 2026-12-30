// Demo recordings: event-driven frames, overlays drawn only into the export and
// a bounded GIF89a encoder. Frames are held compressed and decoded one at a
// time, so a full recording stays small in the service worker.
const MAX_FRAMES = 50;
const MAX_STORED = 12 * 1024 ** 2; // compressed bytes held
const MAX_OUTPUT = 8 * 1024 ** 2; // exported file
const MAX_SIDE = 800;
const MAX_DURATION = 10 * 60_000;
const HEARTBEAT = 1500;
const SETTLE = 350;
// Fixed words only. Never a label, value or address from the page.
const labels = {click:"Click", double:"Double click", right:"Right click", fill:"Type", select:"Select",
  scroll:"Scroll", navigate:"Open page", hover:"Hover", drag:"Drag", key:"Key press", upload:"Attach file"};
// Overlay colours get their own palette entries so they stay crisp.
const reserved = [[0,0,0], [255,255,255], [31,111,255]];

// ---- encoder ----

// Median cut over a 15-bit histogram. Bucket means keep flat UI colours exact.
function createPalette() {
  const count = new Uint32Array(32768);
  const sum = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)];
  return {
    sample(rgba, step = 1) {
      for (let i = 0; i < rgba.length; i += 4 * step) {
        const key = ((rgba[i] >> 3) << 10) | ((rgba[i+1] >> 3) << 5) | (rgba[i+2] >> 3);
        count[key]++;
        for (let c = 0; c < 3; c++) sum[c][key] += rgba[i+c];
      }
    },
    build() {
      const all = [];
      for (let key = 0; key < 32768; key++) if (count[key])
        all.push([sum[0][key] / count[key], sum[1][key] / count[key], sum[2][key] / count[key], count[key]]);
      // Index 255 is transparency for unchanged pixels.
      const wanted = 255 - reserved.length;
      const measure = items => {
        let channel = 0, range = -1, weight = 0;
        for (const item of items) weight += item[3];
        for (let c = 0; c < 3; c++) {
          let low = 255, high = 0;
          for (const item of items) { low = Math.min(low,item[c]); high = Math.max(high,item[c]); }
          if (high - low > range) { range = high - low; channel = c; }
        }
        // Range counts for more than area, so small accents survive.
        return {items, channel, score:items.length > 1 ? range * Math.sqrt(weight) : -1};
      };
      const boxes = all.length ? [measure(all)] : [];
      while (boxes.length && boxes.length < wanted) {
        let best = 0;
        for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[best].score) best = i;
        const {items, channel, score} = boxes[best];
        if (score < 0) break;
        items.sort((a,b) => a[channel] - b[channel]);
        let half = items.reduce((total,item) => total + item[3], 0) / 2, cut = 0;
        while (cut < items.length - 1 && half > 0) half -= items[cut++][3];
        cut = Math.max(1,cut);
        boxes.splice(best, 1, measure(items.slice(0,cut)), measure(items.slice(cut)));
      }
      const colours = [...reserved];
      for (const {items} of boxes) {
        const total = [0,0,0,0];
        for (const item of items) {
          for (let c = 0; c < 3; c++) total[c] += item[c] * item[3];
          total[3] += item[3];
        }
        colours.push([0,1,2].map(c => Math.round(total[c] / total[3])));
      }
      return colours;
    },
  };
}

class TooLarge extends Error {}

// Frames after the first hold only the changed rectangle, with unchanged pixels
// transparent. An identical frame only lengthens the one before it.
function createWriter(width, height, colours, limit) {
  const chunks = [];
  let size = 0;
  function push(bytes) {
    size += bytes.length;
    if (size > limit) throw new TooLarge("Recording too large.");
    chunks.push(bytes);
  }
  const word = value => [value & 255, (value >> 8) & 255];
  const header = [...new TextEncoder().encode("GIF89a"), ...word(width), ...word(height), 247, 0, 0];
  const table = new Uint8Array(768);
  colours.forEach((colour, i) => table.set(colour, i * 3));
  push(Uint8Array.from(header));
  push(table);
  push(Uint8Array.from([33,255,11, ...new TextEncoder().encode("NETSCAPE2.0"), 3,1,0,0,0]));

  const nearest = new Int16Array(32768).fill(-1);
  function index(r, g, b) {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    if (nearest[key] >= 0) return nearest[key];
    let best = 0, distance = Infinity;
    for (let i = 0; i < colours.length; i++) {
      const [x,y,z] = colours[i];
      const d = 2 * (r-x) ** 2 + 4 * (g-y) ** 2 + 3 * (b-z) ** 2;
      if (d < distance) { distance = d; best = i; }
    }
    return nearest[key] = best;
  }

  // Variable-width LZW. The dictionary is a flat table, cleared by the keys used.
  const dictionary = new Int16Array(1 << 20);
  function compress(pixels) {
    const out = new Uint8Array(Math.ceil(pixels.length * 1.6) + 64);
    const used = [];
    let pos = 1, block = 0, bits = 0, held = 0, codeSize = 9, next = 258;
    out[0] = 8; // minimum code size
    block = pos++;
    const byte = value => {
      out[pos++] = value;
      if (pos - block === 256) { out[block] = 255; block = pos++; }
    };
    const emit = code => {
      bits |= code << held;
      held += codeSize;
      while (held >= 8) { byte(bits & 255); bits >>= 8; held -= 8; }
    };
    const reset = () => {
      for (const key of used) dictionary[key] = 0;
      used.length = 0;
      codeSize = 9;
      next = 258;
    };
    emit(256);
    let current = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const key = (current << 8) | pixels[i];
      if (dictionary[key]) { current = dictionary[key]; continue; }
      emit(current);
      if (next < 4096) {
        dictionary[key] = next;
        used.push(key);
        if (next++ >= (1 << codeSize)) codeSize++;
      } else { emit(256); reset(); }
      current = pixels[i];
    }
    emit(current);
    if (next === (1 << codeSize) && codeSize < 12) codeSize++;
    emit(257);
    if (held) byte(bits & 255);
    out[block] = pos - block - 1;
    if (out[block]) out[pos++] = 0;
    reset();
    return out.slice(0, pos);
  }

  let shown = null, waiting = null, frames = 0, duration = 0;
  function flush() {
    if (!waiting) return;
    const {left, top, w, h, data, delay} = waiting;
    push(Uint8Array.from([33,249,4,5, ...word(delay),255,0, 44, ...word(left), ...word(top), ...word(w), ...word(h), 0]));
    push(data);
    frames++;
    duration += delay * 10;
    waiting = null;
  }
  return {
    add(rgba, delay) {
      delay = Math.max(2, Math.min(65535, Math.round(delay)));
      const next = new Uint8Array(width * height);
      let left = width, top = height, right = -1, bottom = -1;
      for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p++) {
        next[p] = index(rgba[p*4], rgba[p*4+1], rgba[p*4+2]);
        if (shown && shown[p] === next[p]) continue;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
      if (right < 0) { waiting.delay = Math.min(65535, waiting.delay + delay); return; }
      flush();
      const w = right - left + 1, h = bottom - top + 1;
      const region = new Uint8Array(w * h);
      for (let y = 0, out = 0; y < h; y++) {
        for (let x = 0, p = (top + y) * width + left; x < w; x++, p++, out++)
          region[out] = shown && shown[p] === next[p] ? 255 : next[p];
      }
      shown = next;
      waiting = {left, top, w, h, data:compress(region), delay};
    },
    finish() {
      flush();
      push(Uint8Array.of(59));
      const bytes = new Uint8Array(size);
      let pos = 0;
      for (const chunk of chunks) { bytes.set(chunk, pos); pos += chunk.length; }
      return {bytes, frames, duration};
    },
  };
}

// Encode RGBA frames with one delay, or one per frame, in hundredths.
export function encodeGif(frames, width, height, delay = 50) {
  if (!frames.length || frames.length > MAX_FRAMES || width < 1 || height < 1 ||
      width * height > MAX_SIDE * MAX_SIDE || frames.some(frame => frame.length !== width * height * 4))
    throw Error("Invalid recording.");
  const palette = createPalette();
  for (const frame of frames) palette.sample(frame);
  const writer = createWriter(width, height, palette.build(), MAX_OUTPUT);
  frames.forEach((frame, i) => writer.add(frame, Array.isArray(delay) ? delay[i] : delay));
  return writer.finish().bytes;
}

export function base64(bytes) {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

// ---- overlays ----

// A dark stroke under a light one reads on any background, in any colour vision.
function doubleStroke(ctx, path, unit) {
  ctx.lineJoin = ctx.lineCap = "round";
  for (const [colour, width] of [["#000", 7], ["#fff", 3]]) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width * unit;
    ctx.beginPath();
    path();
    ctx.stroke();
  }
}

function dot(ctx, x, y, unit) {
  for (const [colour, radius] of [["#000", 7], ["#fff", 5.5], ["#38bdf8", 3.5]]) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, radius * unit, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Click: ring. Double: two rings. Right: square. Hover: dashes. Drag: arrow.
function drawGesture(ctx, {kind, point, to}, scale, unit) {
  const [x,y] = [point[0] * scale, point[1] * scale];
  const circle = radius => () => ctx.arc(x, y, radius * unit, 0, Math.PI * 2);
  if (kind === "drag" && to) {
    const [a,b] = [to[0] * scale, to[1] * scale];
    const angle = Math.atan2(b - y, a - x);
    doubleStroke(ctx, () => { ctx.moveTo(x,y); ctx.lineTo(a,b); }, unit);
    doubleStroke(ctx, () => {
      for (const side of [-1,1]) {
        ctx.moveTo(a,b);
        ctx.lineTo(a - 18 * unit * Math.cos(angle + side * 0.5), b - 18 * unit * Math.sin(angle + side * 0.5));
      }
    }, unit);
    doubleStroke(ctx, circle(9), unit);
  } else if (kind === "right") {
    doubleStroke(ctx, () => ctx.rect(x - 17 * unit, y - 17 * unit, 34 * unit, 34 * unit), unit);
  } else if (kind === "hover") {
    ctx.setLineDash([6 * unit, 8 * unit]);
    doubleStroke(ctx, circle(17), unit);
    ctx.setLineDash([]);
  } else if (kind === "click" || kind === "double") {
    doubleStroke(ctx, circle(18), unit);
    if (kind === "double") doubleStroke(ctx, circle(28), unit);
  } else return;
  dot(ctx, x, y, unit);
}

function pill(ctx, text, unit, size, place) {
  ctx.font = `600 ${Math.round(size * unit)}px sans-serif`;
  const w = ctx.measureText(text).width + size * unit, h = size * 1.8 * unit;
  const [x,y] = place(w,h);
  for (const [colour, inset] of [["#000", -2], ["#fff", -1], ["#000", 1]]) {
    ctx.fillStyle = colour;
    ctx.fillRect(x + inset * unit, y + inset * unit, w - 2 * inset * unit, h - 2 * inset * unit);
  }
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + size * unit / 2, y + h / 2 + unit);
}

function decorate(ctx, frame, width, height, progress, options) {
  const scale = width / frame.viewport[0];
  const unit = Math.max(0.6, Math.min(1.25, width / 800));
  const {overlay} = frame;
  if (overlay?.point && options.clicks) drawGesture(ctx, overlay, scale, unit);
  if (overlay && options.labels)
    pill(ctx, labels[overlay.kind], unit, 17, (w,h) => [(width - w) / 2, height - h - 16 * unit]);
  if (options.caption) pill(ctx, "Codex Companion", unit, 12, w => [width - w - 8 * unit, 8 * unit]);
  if (options.progress) {
    const bar = Math.max(4, Math.round(5 * unit)), done = Math.round(width * progress);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, height - bar, width, bar);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, height - bar + 1, done, bar - 2);
  }
}

// How long each frame shows, in hundredths. Actions linger, idle time shrinks.
function delays(frames) {
  return frames.map((frame, i) => {
    const next = frames[i+1];
    const hold = frame.overlay ? frame.overlay.point ? 90 : 140 :
      next ? Math.max(30, Math.min(120, (next.at - frame.at) / 10)) : 60;
    return next ? hold : Math.max(250, hold + 150);
  });
}

// ---- recorder ----

async function store(shot) {
  const source = await (await fetch(shot.url)).blob();
  const bitmap = await createImageBitmap(source);
  try {
    const ratio = Math.min(1, MAX_SIDE / bitmap.width, MAX_SIDE / bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * ratio)), height = Math.max(1, Math.round(bitmap.height * ratio));
    let blob = source;
    if (ratio < 1) {
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
      blob = await canvas.convertToBlob({type:"image/jpeg", quality:0.85});
    }
    return {bytes:new Uint8Array(await blob.arrayBuffer()), width, height, viewport:shot.viewport};
  } finally { bitmap.close(); }
}

const sameBytes = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

function trim(rec) {
  let held = rec.frames.reduce((total, frame) => total + frame.bytes.length, 0);
  while (rec.frames.length > 1 && (rec.frames.length > MAX_FRAMES || held > MAX_STORED)) {
    const [gone, next] = rec.frames;
    rec.frames.shift();
    // Copies made for overlays share their bytes.
    if (gone.bytes !== next.bytes) held -= gone.bytes.length;
  }
}

function halt(rec) {
  rec.active = false;
  clearTimeout(rec.timer);
  clearTimeout(rec.soon);
  rec.soon = null;
}

export function discardRecording(s) {
  const rec = s.recording;
  if (!rec) return;
  halt(rec);
  rec.frames.length = 0;
  s.recording = null;
}

// Drop the recording once its task reaches another site. Returns true if dropped.
export function leftSite(s, origin) {
  if (!s.recording || origin === s.recording.origin) return false;
  discardRecording(s);
  return true;
}

// One capture at a time, in order. grab() returns {status:"ok",url,viewport},
// {status:"skip"} or {status:"stop"}. It alone decides what may be seen.
function queue(rec, job) {
  return rec.chain = rec.chain.then(job).catch(() => { rec.skipped++; });
}

function capture(rec) {
  return queue(rec, async () => {
    if (rec.s.recording !== rec || !rec.active) return;
    const shot = await rec.grab();
    if (rec.s.recording !== rec || !rec.active) return;
    if (shot.status === "stop") { discardRecording(rec.s); rec.notify(); return; }
    if (shot.status !== "ok") { rec.skipped++; return; }
    const frame = await store(shot);
    if (rec.s.recording !== rec || !rec.active) return;
    const last = rec.frames.at(-1), label = rec.label;
    rec.label = null;
    if (!label && last && sameBytes(last.bytes, frame.bytes)) return;
    rec.frames.push({...frame, at:Date.now(), overlay:label ? {kind:label} : null});
    trim(rec);
  });
}

function heartbeat(rec) {
  rec.timer = setTimeout(async () => {
    if (rec.s.recording !== rec || !rec.active) return;
    if (Date.now() - rec.started >= MAX_DURATION) { halt(rec); rec.notify(); return; }
    await capture(rec);
    if (rec.s.recording === rec && rec.active) heartbeat(rec);
  }, HEARTBEAT);
  rec.timer?.unref?.();
}

function captureSoon(rec) {
  clearTimeout(rec.soon);
  rec.soon = setTimeout(() => { rec.soon = null; void capture(rec); }, SETTLE);
  rec.soon?.unref?.();
}

// Take a waiting capture now, before something newer changes the page.
function flush(rec) {
  if (!rec.soon) return;
  clearTimeout(rec.soon);
  rec.soon = null;
  void capture(rec);
}

export async function recordDemo(s, grab, notify) {
  discardRecording(s);
  // Frames are kept only while the task stays on the site they came from.
  const rec = {s, grab, notify, origin:s.origin, frames:[], active:true, skipped:0, label:null, gesture:null,
    chain:Promise.resolve(), started:Date.now()};
  s.recording = rec;
  await capture(rec);
  if (s.recording !== rec || !rec.frames.length) {
    if (s.recording === rec) discardRecording(s);
    throw Error("Capture unavailable.");
  }
  heartbeat(rec);
}

function summary(rec) {
  const [first] = rec.frames;
  return {frames:rec.frames.length, width:first?.width, height:first?.height,
    durationMs:delays(rec.frames).reduce((total, delay) => total + delay * 10, 0), skipped:rec.skipped};
}

export async function recordingAction(s, action) {
  const rec = s.recording;
  if (action === "clear") {
    discardRecording(s);
    return {frames:0};
  }
  if (!rec) throw Error("Nothing is recording.");
  // Keep the result of the last action, without waiting on a stuck capture.
  flush(rec);
  let timer;
  await Promise.race([rec.chain, new Promise(resolve => { timer = setTimeout(resolve, 3000); })]);
  clearTimeout(timer);
  if (s.recording !== rec) throw Error("The recording was discarded.");
  halt(rec);
  return summary(rec);
}

// ---- action hooks ----

// Centre of a listed control. Geometry only. The element is kept so the same
// control can be located again if the action scrolled it into view.
function locate(sessionKey, ref, to) {
  const centre = element => {
    const box = element?.isConnected && element.getBoundingClientRect();
    return box && box.width && box.height ? [box.x + box.width / 2, box.y + box.height / 2] : null;
  };
  const state = globalThis.__codexSharedTab;
  if (ref === null) {
    const [element, end] = globalThis.__codexDemoTarget ?? [];
    delete globalThis.__codexDemoTarget;
    return {point:centre(element), to:centre(end)};
  }
  if (state?.sessionKey !== sessionKey) return null;
  const elements = [state.references.get(ref)?.element, to && state.references.get(to)?.element];
  globalThis.__codexDemoTarget = elements;
  return {point:centre(elements[0]), to:centre(elements[1])};
}

async function geometry(s, doc, ref, to) {
  let timer;
  try {
    const [answer] = await Promise.race([
      chrome.scripting.executeScript({target:{tabId:s.tabId, documentIds:[doc]}, world:"ISOLATED",
        func:locate, args:[s.key, ref, to]}),
      new Promise(resolve => { timer = setTimeout(() => resolve([]), 300); }),
    ]);
    return answer?.result ?? null;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

const inside = (point, viewport) => !!point && point[0] >= 0 && point[1] >= 0 &&
  point[0] <= viewport[0] && point[1] <= viewport[1];

// Call before an action runs. Returns a function to call with its success.
export async function noteAction(s, command, kind) {
  const rec = s.recording;
  if (!rec?.active || !Object.hasOwn(labels, kind)) return null;
  flush(rec);
  const before = rec.chain.then(() => rec.frames.at(-1));
  const doc = s.documentId;
  rec.gesture = null;
  let start = null;
  if (Number.isInteger(command.x)) start = {point:[command.x, command.y],
    to:Number.isInteger(command.toX) ? [command.toX, command.toY] : null};
  else if (command.ref && doc) start = await geometry(s, doc, command.ref, command.to ?? null);
  return ok => {
    if (!ok || rec.s.recording !== rec || !rec.active) return;
    const gesture = rec.gesture;
    queue(rec, async () => {
      const frame = await before;
      const end = command.ref && doc && !Number.isInteger(command.x) ? await geometry(s, doc, null, null) : null;
      if (rec.s.recording !== rec) return;
      // The point the action reported wins over the control's centre.
      const found = gesture ?? start;
      const target = found?.point ? found : end;
      const at = rec.frames.lastIndexOf(frame);
      // Mark the view the action was aimed at, when the target was on screen.
      if (at >= 0 && target?.point && inside(target.point, frame.viewport)) {
        const marked = {...frame, overlay:{kind, point:target.point, to:target.to ?? null}};
        if (frame.overlay) rec.frames.splice(at + 1, 0, marked);
        else rec.frames[at] = marked;
        trim(rec);
      }
    });
    rec.label = kind;
    captureSoon(rec);
  };
}

// The point an action reported, in CSS pixels.
export function notePoint(s, point, destination) {
  const rec = s.recording;
  const pair = value => Number.isFinite(value?.x) && Number.isFinite(value?.y) ? [value.x, value.y] :
    Array.isArray(value) && value.every(Number.isFinite) ? value.slice(0,2) : null;
  if (rec?.active && pair(point)) rec.gesture = {point:pair(point), to:pair(destination)};
}

// Reads, scrolls and navigation finish without a prepared action.
export function noteView(s, kind, ok) {
  const rec = s.recording;
  if (!rec?.active || !ok || !kind) return;
  if (kind === "scroll" || kind === "navigate") rec.label = kind;
  else if (kind !== "read" && kind !== "search") return;
  captureSoon(rec);
}

// ---- export ----

// Render and encode, one frame in memory at a time. A result over the size
// limit is retried narrower. alive() ends the work if the recording is dropped.
export async function exportGif(rec, choices = {}, alive = () => true, limit = MAX_OUTPUT) {
  const options = {labels:true, clicks:true, progress:true, caption:false};
  for (const key of Object.keys(options)) if (typeof choices[key] === "boolean") options[key] = choices[key];
  const frames = rec.frames.slice();
  if (!frames.length) throw Error("Nothing was recorded.");
  const timing = delays(frames), total = timing.reduce((sum, delay) => sum + delay, 0);
  const full = Math.max(...frames.map(frame => frame.width));
  const tall = frames.find(frame => frame.width === full).height / full;
  const started = Date.now();
  for (const width of [full, ...[640,480,320].filter(size => size < full)]) {
    const height = Math.max(1, Math.round(width * tall));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    const palette = createPalette();
    let elapsed = 0;
    // Two passes: choose the colours, then write. Yield between frames.
    const each = async use => {
      elapsed = 0;
      for (let i = 0; i < frames.length; i++) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!alive()) throw Error("The recording was discarded.");
        if (Date.now() - started > 18_000) throw Error("The recording took too long to encode.");
        const frame = frames[i];
        const bitmap = await createImageBitmap(new Blob([frame.bytes], {type:"image/jpeg"}));
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, width, height);
        // A resized window is fitted, never stretched.
        const fit = Math.min(width / bitmap.width, height / bitmap.height);
        ctx.drawImage(bitmap, 0, 0, bitmap.width * fit, bitmap.height * fit);
        const shown = bitmap.width * fit;
        bitmap.close();
        elapsed += timing[i];
        decorate(ctx, {...frame, viewport:[frame.viewport[0] * width / shown, frame.viewport[1]]},
          width, height, elapsed / total, options);
        use(ctx.getImageData(0, 0, width, height).data, timing[i]);
      }
    };
    await each(data => palette.sample(data, 3));
    try {
      const writer = createWriter(width, height, palette.build(), limit);
      await each((data, delay) => writer.add(data, delay));
      const {bytes, frames:count, duration} = writer.finish();
      return {bytes, width, height, frames:count, durationMs:duration};
    } catch (error) {
      if (!(error instanceof TooLarge)) throw error;
    }
  }
  throw Error("Recording too large. Record a shorter demo.");
}
