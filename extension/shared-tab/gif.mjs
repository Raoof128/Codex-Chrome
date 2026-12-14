// Small, bounded GIF89a encoder for user-reviewed demo captures. A fixed
// 3:3:2 palette and regular LZW resets keep the code width at nine bits.
export function encodeGif(frames, width, height, delay = 50) {
  if (
    !frames.length ||
    frames.length > 24 ||
    width < 1 ||
    height < 1 ||
    width * height > 100000 ||
    frames.some((frame) => frame.length !== width * height * 4)
  )
    throw Error("Invalid recording.");
  const data = new Uint8Array(1024 + frames.length * (64 + Math.ceil(width * height * 1.2)));
  let pos = 0;
  const byte = (value) => {
    data[pos++] = value;
  };
  const word = (value) => {
    byte(value);
    byte(value >> 8);
  };
  const ascii = (value) => {
    for (const ch of value) byte(ch.charCodeAt(0));
  };
  ascii("GIF89a");
  word(width);
  word(height);
  byte(247);
  word(0);
  for (let i = 0; i < 256; i++) {
    byte(((i >> 5) * 255) / 7);
    byte((((i >> 2) & 7) * 255) / 7);
    byte((i & 3) * 85);
  }
  byte(33);
  byte(255);
  byte(11);
  ascii("NETSCAPE2.0");
  byte(3);
  byte(1);
  word(0);
  byte(0);
  for (const frame of frames) {
    byte(33);
    byte(249);
    byte(4);
    byte(0);
    word(delay);
    word(0);
    byte(44);
    word(0);
    word(0);
    word(width);
    word(height);
    byte(0);
    byte(8);
    let bits = 0,
      count = 0,
      block = pos++;
    function emit(value) {
      bits |= value << count;
      count += 9;
      while (count >= 8) {
        byte(bits);
        bits >>= 8;
        count -= 8;
        if (pos - block === 256) {
          data[block] = 255;
          block = pos++;
        }
      }
    }
    for (let i = 0; i < frame.length; i += 4) {
      if (i % 960 === 0) emit(256);
      emit((frame[i] & 224) | ((frame[i + 1] >> 3) & 28) | (frame[i + 2] >> 6));
    }
    emit(257);
    if (count) byte(bits);
    data[block] = pos - block - 1;
    if (pos > block + 1) byte(0);
  }
  byte(59);
  if (pos > data.length) throw Error("Recording too large.");
  return data.slice(0, pos);
}

export function base64(bytes) {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

export function discardRecording(s) {
  clearTimeout(s.recording?.timer);
  s.recording = null;
}

export async function recordDemo(s, valid, notify) {
  discardRecording(s);
  const recording = { frames: [], active: true };
  s.recording = recording;
  const sample = async () => {
    if (recording !== s.recording || !recording.active) return;
    try {
      if (!(await valid())) throw Error();
      const data = await chrome.tabs.captureVisibleTab(s.windowId, { format: "jpeg", quality: 60 });
      if (!(await valid())) throw Error();
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      try {
        if (recording !== s.recording || !recording.active) return;
        const ratio = Math.min(1, 360 / bitmap.width, 240 / bitmap.height);
        recording.width ??= Math.max(1, Math.round(bitmap.width * ratio));
        recording.height ??= Math.max(1, Math.round(bitmap.height * ratio));
        const { width, height } = recording;
        const ctx = new OffscreenCanvas(width, height).getContext("2d");
        ctx.drawImage(bitmap, 0, 0, width, height);
        recording.frames.push(ctx.getImageData(0, 0, width, height).data);
        if (recording.frames.length >= 24) {
          recording.active = false;
          notify();
        } else recording.timer = setTimeout(sample, 550);
      } finally {
        bitmap.close();
      }
    } catch {
      if (s.recording === recording) {
        discardRecording(s);
        notify();
      }
    }
  };
  await sample();
  if (!s.recording) throw Error();
}

export function recordingAction(s, action) {
  const rec = s.recording;
  if (action === "clear") {
    discardRecording(s);
    return { frames: 0 };
  }
  if (!rec) throw Error();
  clearTimeout(rec.timer);
  rec.active = false;
  return { frames: rec.frames.length, width: rec.width, height: rec.height };
}
