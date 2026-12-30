// Trusted pointer and keyboard input at viewport coordinates.
// ctx is described in worker.mjs (context). Both functions return
// {ok:true,data} or {ok:false,error}. prepare() never changes the page.
import * as frames from "./frames.mjs";

// What the user was shown, so a review that takes a while cannot land elsewhere.
const reviewed = new WeakMap();
const MOVED = "The page moved. Take a new screenshot.";
const DIALOG_OPEN = "A dialog is open on this tab. Answer it with tab_dialog first.";
const PARTIAL = "Input stopped partway. Take a new screenshot and check the page before repeating it.";
const BITS = {alt:1, ctrl:2, cmd:4, shift:8};
const MODIFIER_KEYS = {cmd:["Meta","MetaLeft",91], ctrl:["Control","ControlLeft",17],
  alt:["Alt","AltLeft",18], shift:["Shift","ShiftLeft",16]};
const bits = keys => (keys ?? []).reduce((sum,key) => sum | BITS[key], 0);
const clip = (text, max) => text.length > max ? text.slice(0,max - 1).toWellFormed() + "…" : text;

const named = {Enter:[13,"\r"], Escape:[27], Tab:[9], Backspace:[8], Delete:[46], Space:[32," "], Home:[36], End:[35],
  PageUp:[33], PageDown:[34], ArrowLeft:[37], ArrowUp:[38], ArrowRight:[39], ArrowDown:[40]};
// US layout: unshifted and shifted characters that share one physical key.
const symbols = [[";:","Semicolon",186], ["=+","Equal",187], [",<","Comma",188], ["-_","Minus",189],
  [".>","Period",190], ["/?","Slash",191], ["`~","Backquote",192], ["[{","BracketLeft",219],
  ["\\|","Backslash",220], ["]}","BracketRight",221], ["'\"","Quote",222]];
const shiftedDigits = ")!@#$%^&*(";

// Chrome on macOS only edits text for these chords when told which command.
const editing = {
  "cmd+KeyA":"selectAll", "cmd+KeyC":"copy", "cmd+KeyX":"cut", "cmd+KeyZ":"undo", "shift+cmd+KeyZ":"redo",
  "cmd+KeyB":"bold", "cmd+KeyI":"italic", "cmd+KeyU":"underline",
  "Backspace":"deleteBackward", "shift+Backspace":"deleteBackward", "Delete":"deleteForward",
  "alt+Backspace":"deleteWordBackward", "alt+Delete":"deleteWordForward", "cmd+Backspace":"deleteToBeginningOfLine",
  "ArrowUp":"moveUp", "ArrowDown":"moveDown", "ArrowLeft":"moveLeft", "ArrowRight":"moveRight",
  "shift+ArrowUp":"moveUpAndModifySelection", "shift+ArrowDown":"moveDownAndModifySelection",
  "shift+ArrowLeft":"moveLeftAndModifySelection", "shift+ArrowRight":"moveRightAndModifySelection",
  "alt+ArrowLeft":"moveWordLeft", "alt+ArrowRight":"moveWordRight",
  "shift+alt+ArrowLeft":"moveWordLeftAndModifySelection", "shift+alt+ArrowRight":"moveWordRightAndModifySelection",
  "cmd+ArrowUp":"moveToBeginningOfDocument", "cmd+ArrowDown":"moveToEndOfDocument",
  "cmd+ArrowLeft":"moveToLeftEndOfLine", "cmd+ArrowRight":"moveToRightEndOfLine",
  "shift+cmd+ArrowUp":"moveToBeginningOfDocumentAndModifySelection",
  "shift+cmd+ArrowDown":"moveToEndOfDocumentAndModifySelection",
  "shift+cmd+ArrowLeft":"moveToLeftEndOfLineAndModifySelection",
  "shift+cmd+ArrowRight":"moveToRightEndOfLineAndModifySelection",
  "shift+Home":"moveToBeginningOfDocumentAndModifySelection", "shift+End":"moveToEndOfDocumentAndModifySelection",
  "ctrl+KeyA":"moveToBeginningOfParagraph", "ctrl+KeyE":"moveToEndOfParagraph", "ctrl+KeyB":"moveBackward",
  "ctrl+KeyF":"moveForward", "ctrl+KeyD":"deleteForward", "ctrl+KeyH":"deleteBackward",
  "ctrl+KeyK":"deleteToEndOfParagraph",
};

// Keys with cmd or ctrl are allowed by name. Everything else could reach the
// browser's own shortcuts: close, quit, new tab, address bar, reload, tools.
const navigation = ["Enter","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End"];
const allowed = {
  cmd:["a","c","x","z","b","i","u","k","/","Backspace","Delete",...navigation],
  "cmd+shift":["z","x",...navigation],
  ctrl:["a","b","d","e","f","h","i","k","u","Backspace","Delete","Space",...navigation],
  "ctrl+shift":["a","b","e","f",...navigation],
};

export function parseChord(keys) {
  const held = new Set();
  let base = keys, found;
  while ((found = /^(cmd|ctrl|alt|shift)\+(?=.)/.exec(base))) { held.add(found[1]); base = base.slice(found[0].length); }
  const [cmd,ctrl,alt,shift] = ["cmd","ctrl","alt","shift"].map(key => held.has(key));
  const blocked = {error:`${keys} is a browser or system shortcut, so it was not sent.`};
  if ((cmd || ctrl) && base.toLowerCase() === "v")
    return {error:"Paste is off because the clipboard can hold secrets. Use the type action with the text instead."};
  if (/^F\d+$/.test(base)) {
    if (cmd || ctrl || alt || !["F2","F4","F8","F9"].includes(base)) return blocked;
  } else if (cmd || ctrl) {
    if ((cmd && ctrl) || alt || !allowed[(cmd ? "cmd" : "ctrl") + (shift ? "+shift" : "")].includes(base.toLowerCase().length === 1 ? base.toLowerCase() : base))
      return blocked;
  } else if (alt && (base === "Tab" || base === "Home")) return blocked;

  let key = base, code = base, keyCode, text = "";
  if (Object.hasOwn(named,base)) {
    [keyCode,text = ""] = named[base];
    if (base === "Space") key = " ";
  } else if (/^F\d+$/.test(base)) keyCode = 111 + Number(base.slice(1));
  else if (/^[a-z]$/i.test(base)) {
    // An upper-case letter means shift only when nothing else is held.
    if (base !== base.toLowerCase() && !cmd && !ctrl && !alt) held.add("shift");
    key = held.has("shift") ? base.toUpperCase() : base.toLowerCase();
    code = "Key" + base.toUpperCase();
    keyCode = base.toUpperCase().charCodeAt(0);
    text = key;
  } else if (/^\d$/.test(base) || shiftedDigits.includes(base)) {
    let digit = shiftedDigits.indexOf(base);
    if (digit >= 0) held.add("shift"); else digit = Number(base);
    key = held.has("shift") ? shiftedDigits[digit] : String(digit);
    code = "Digit" + digit;
    keyCode = 48 + digit;
    text = key;
  } else {
    const match = symbols.find(([pair]) => pair.includes(base));
    if (!match) return blocked;
    if (match[0][1] === base) held.add("shift");
    key = match[0][held.has("shift") ? 1 : 0];
    [,code,keyCode] = match;
    text = key;
  }
  if (cmd || ctrl || alt) text = "";
  const mods = ["ctrl","alt","shift","cmd"].filter(name => held.has(name));
  const command = editing[[...["shift","ctrl","alt","cmd"].filter(name => held.has(name)),code].join("+")];
  return {base, mods, key, code, keyCode, text, commands:command ? [command] : []};
}

// A frame's answer in the shape that the page itself uses.
async function framed(ctx, point, command) {
  const result = await frames.probeFrame(ctx, point, command);
  if (!result?.ok) return {ok:false,error:result?.error || "That is inside an embedded page. Use tab_frames."};
  const {box, ...data} = result.data;
  return {ok:true,data:{kind:"frame",label:"",...data,
    ...(box ? {box:[box.x,box.y,box.width,box.height].map(Math.round)} : {})}};
}

// Read-only look at what the input would act on, in the page or in a frame.
async function look(ctx, command) {
  let result = await ctx.page("probe", command);
  if (result.ok && result.data.frame) {
    result = await framed(ctx, {x:command.x, y:command.y}, command);
    if (result.ok && command.action === "drag") {
      // Both ends count, and a drag stays inside the page it started in.
      const end = await framed(ctx, {x:command.toX, y:command.toY}, command);
      if (!end.ok) return end;
      if (end.data.frameOrigin !== result.data.frameOrigin)
        return {ok:false,error:"That drag would end in a different embedded page. Ask the user to do it."};
      Object.assign(result.data, {end:end.data.label, endSignature:end.data.signature, endBox:end.data.box});
    }
  }
  if (!result.ok) return result;
  // Outside a text field these arrows move back and forward through history.
  if (command.action === "key" && !result.data.editable &&
      /(?:cmd|alt)\+(?:shift\+)?Arrow(?:Left|Right)$/.test(command.keys))
    return {ok:false,error:`${command.keys} outside a text field moves through browser history, so it was not sent.`};
  return result;
}

// A hover effect may grow a target a little around its centre. A row that
// slid into its place moves the centre.
const shifted = (before, after) => Boolean(before) && (!after || [0,1].some(i =>
  Math.abs(before[i] + before[i+2] / 2 - after[i] - after[i+2] / 2) > 4 ||
  Math.abs(before[i+2] - after[i+2]) > Math.max(4, before[i+2] * 0.1)));
const moved = (before, after) => Boolean(before) && (before.signature !== after.signature ||
  before.endSignature !== after.endSignature ||
  shifted(before.box, after.box) || shifted(before.endBox, after.endBox));

const verbs = {left_click:"Click",right_click:"Right click",double_click:"Double click",triple_click:"Triple click",
  hover:"Hover",drag:"Drag",scroll:"Scroll"};

function summary(command, data) {
  const {action} = command;
  const name = data.label ? ` · ${data.label}` : "";
  const held = command.modifiers?.length ? `Holding ${command.modifiers.join("+")}` : "";
  let label, context = held;
  if (action === "type") {
    label = `Type ${command.text.length} characters${data.label ? " into " + data.label : ""}`;
    context = clip(command.text.replace(/\s+/g," "), 300);
  } else if (action === "key") {
    label = `Press ${command.keys}${command.repeat > 1 ? " × " + command.repeat : ""}${name}`;
    context = data.submit ? `Enter can submit this form${data.submit === "form" ? "" : " with " + data.submit}.` : "";
  } else {
    label = `${verbs[action]} at ${command.x}, ${command.y}${name}`;
    if (action === "drag") context = [`To ${command.toX}, ${command.toY}`,data.end,held].filter(Boolean).join(" · ");
    if (action === "scroll") context = `${command.direction}, ${command.amount ?? 3} steps`;
  }
  if (data.external) context = [context,"This form submits to another site."].filter(Boolean).join(" · ");
  // The toolbar names the task's site, so a review must name a frame's own site.
  if (data.frameOrigin) context = [`Inside an embedded page from ${data.frameOrigin}`,context].filter(Boolean).join(" · ");
  return {kind:data.kind, label:clip(label,200), context, external:Boolean(data.external)};
}

export async function prepare(ctx, command) {
  if (ctx.s.link?.dialog) return {ok:false,error:DIALOG_OPEN};
  if (command.action === "key") {
    const chord = parseChord(command.keys);
    if (chord.error) return {ok:false,error:chord.error};
    if (command.repeat > 1 && (chord.base === "Enter" || chord.base === "Space"))
      return {ok:false,error:"Press Enter or Space once at a time, and check the result in between."};
  }
  const seen = await look(ctx, command);
  if (!seen.ok) return seen;
  reviewed.set(command, seen.data);
  return {ok:true,data:summary(command, seen.data)};
}

export async function run(ctx, command) {
  if (ctx.s.link?.dialog) return {ok:false,error:DIALOG_OPEN};
  const chord = command.action === "key" ? parseChord(command.keys) : null;
  if (chord?.error) return {ok:false,error:chord.error};
  const unsent = {ok:false,error:"The page changed before any input was sent. Take a new screenshot."};
  try {
    const first = await look(ctx, command);
    if (!first.ok) return first;
    if (moved(reviewed.get(command), first.data)) return {ok:false,error:MOVED};
    await cursor(ctx, command, first.data);
    const link = await ctx.link();
    // The task display steps aside so that input under it reaches the page.
    return await ctx.unobstructed(async () => {
      // Chrome's debugging banner can resize the page when the link opens.
      const second = await look(ctx, command);
      if (!second.ok) return second;
      if (moved(first.data, second.data)) return {ok:false,error:MOVED};
      return ctx.valid() ? dispatch(ctx, link, command, chord, second.data) : unsent;
    }, {input:true});
  } catch (error) {
    // Named errors already say what to do. A plain one would read as an
    // unknown outcome, although nothing has been sent yet.
    if (error.constructor !== Error) throw error;
    return unsent;
  }
}

// Throws only while nothing has been sent.
async function dispatch(ctx, link, command, chord, target) {
  const {action} = command;
  const data = {action, ...(command.x === undefined ? {} : {x:command.x, y:command.y})};
  const input = gesture(ctx, link, command, target);
  try {
    await actions[action](input, command, chord);
  } catch (error) {
    if (error !== input.dialog) {
      if (error.refusal) return {ok:false,error:input.pressed
        ? `${error.refusal} Input had already started, so the outcome is unknown. Check the page before repeating it.`
        : error.refusal};
      // Nothing left this worker, so the usual errors still describe it.
      if (!input.sent) throw error;
      return {ok:false,error:PARTIAL};
    }
  } finally {
    await input.release();
  }
  // Give Chrome a moment to report a dialog or a navigation the input started.
  if (!input.opened) await new Promise(resolve => setTimeout(resolve, 100));
  if (input.opened || link.dialog) return {ok:true,data:{...data, dialog:true,
    note:"A dialog opened during the input. Answer it with tab_dialog."}};
  if (ctx.s.documentId !== ctx.documentId) data.navigated = true;
  return {ok:true,data:{...data, note:"Input sent. Take a new screenshot to check the result."}};
}

async function cursor(ctx, {action, direction, x, y, toX, toY}, data) {
  const point = x === undefined ? data.at : {x,y};
  if (!point) return;
  const [left,top,width,height] = data.box ?? [];
  await ctx.draw(action === "type" ? "fill" : action === "scroll" ? direction : action, point,
    action === "drag" ? {x:toX,y:toY} : null, data.box ? {left,top,width,height} : null);
}

// Sends events for one command, remembering what is still held down.
function gesture(ctx, link, command, target) {
  const held = [];
  const {signature:start, endSignature:end} = target;
  const dialogued = () => {
    if (!link.dialog) return;
    input.opened = true;
    throw input.dialog;
  };
  const input = {
    sent:0, pressed:false, opened:false, dialog:Symbol("dialog"),
    // Look once more right before a button goes down or a drag lands. The
    // pointer's arrival, or an earlier click, may have changed what is there.
    async confirm(drop = false) {
      dialogued();
      if (!ctx.valid()) throw Error("Interrupted.");
      const {id, op, modifiers, x, y, toX, toY} = command;
      const seen = await look(ctx, {id, op, action:"left_click", x:drop ? toX : x, y:drop ? toY : y,
        ...(modifiers ? {modifiers} : {})});
      dialogued();
      if (!seen.ok) throw {refusal:seen.error};
      const box = drop ? target.endBox : target.box;
      const same = seen.data.signature === (drop ? end : start) && !shifted(box, seen.data.box);
      // What is being dragged often follows the pointer to the drop point.
      if (!same && !(drop && seen.data.signature === start)) throw {refusal:MOVED};
    },
    async send(method, params, ms) {
      // A stop, pause or navigation ends the gesture before the next event.
      if (!ctx.valid()) throw Error("Interrupted.");
      input.sent++;
      await input.deliver(method, params, ms);
    },
    async deliver(method, params, ms) {
      let reply;
      try { reply = await link.send(method, params, ms); }
      catch (error) { if (!link.dialog) throw error; }
      // Input blocks while a dialog is open, so send nothing more.
      if (reply?.dialog) input.opened = true;
      if (input.opened) throw input.dialog;
      dialogued();
    },
    // Press something that must come up again, even if a later step fails.
    // "back" returns the pointer before letting go, when a gesture is cut short.
    async hold(method, down, up, back) {
      if (!ctx.valid()) throw Error("Interrupted.");
      const release = {method, up, back};
      held.push(release);
      input.pressed = true;
      await input.send(method, down);
      return async (params = up) => {
        held.splice(held.indexOf(release), 1);
        await input.deliver(method, params);
      };
    },
    async release() {
      while (held.length && !input.opened && !link.closed) {
        const {method, up, back} = held.pop();
        try {
          if (back) await input.deliver(method, back);
          await input.deliver(method, up);
        } catch { /* The first failure is the one reported. */ }
      }
    },
  };
  return input;
}

const mouse = (input, params) => input.send("Input.dispatchMouseEvent", params);

async function click(input, {x, y, modifiers}, button, count) {
  const at = {x, y, modifiers:bits(modifiers)};
  const buttons = button === "right" ? 2 : 1;
  await mouse(input, {type:"mouseMoved", ...at, button:"none", buttons:0});
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    await input.confirm();
    const release = await input.hold("Input.dispatchMouseEvent",
      {type:"mousePressed", ...at, button, buttons, clickCount},
      {type:"mouseReleased", ...at, button, buttons:0, clickCount});
    await release();
  }
}

const actions = {
  left_click:(input, command) => click(input, command, "left", 1),
  right_click:(input, command) => click(input, command, "right", 1),
  double_click:(input, command) => click(input, command, "left", 2),
  triple_click:(input, command) => click(input, command, "left", 3),
  hover:(input, {x, y, modifiers}) => mouse(input, {type:"mouseMoved", x, y, modifiers:bits(modifiers), button:"none", buttons:0}),
  async drag(input, {x, y, toX, toY, modifiers}) {
    const keys = bits(modifiers);
    const up = (px, py) => ({type:"mouseReleased", x:px, y:py, modifiers:keys, button:"left", buttons:0, clickCount:1});
    const move = (px, py) => ({type:"mouseMoved", x:px, y:py, modifiers:keys, button:"left", buttons:1});
    await mouse(input, {type:"mouseMoved", x, y, modifiers:keys, button:"none", buttons:0});
    await input.confirm();
    // A drag that is cut short goes home before it lets go.
    const release = await input.hold("Input.dispatchMouseEvent",
      {type:"mousePressed", x, y, modifiers:keys, button:"left", buttons:1, clickCount:1}, up(x, y), move(x, y));
    for (let step = 1; step <= 10; step++)
      await mouse(input, move(Math.round(x + (toX - x) * step / 10), Math.round(y + (toY - y) * step / 10)));
    await input.confirm(true);
    await release(up(toX, toY));
  },
  async scroll(input, {x, y, direction, amount = 3}) {
    await mouse(input, {type:"mouseMoved", x, y, button:"none", buttons:0});
    const delta = amount * 100 * (direction === "up" || direction === "left" ? -1 : 1);
    const sideways = direction === "left" || direction === "right";
    await mouse(input, {type:"mouseWheel", x, y, deltaX:sideways ? delta : 0, deltaY:sideways ? 0 : delta});
  },
  // Inserted text fires no key events, so line breaks cannot submit a form.
  type:(input, {text}) => input.send("Input.insertText", {text}, 15000),
  async key(input, {repeat = 1}, chord) {
    const releases = [];
    let modifiers = 0;
    for (const name of chord.mods) {
      const [key, code, windowsVirtualKeyCode] = MODIFIER_KEYS[name];
      const event = {key, code, windowsVirtualKeyCode};
      modifiers |= BITS[name];
      releases.push(await input.hold("Input.dispatchKeyEvent", {type:"rawKeyDown", ...event, modifiers},
        {type:"keyUp", ...event, modifiers:modifiers & ~BITS[name]}));
    }
    const event = {key:chord.key, code:chord.code, windowsVirtualKeyCode:chord.keyCode, modifiers};
    for (let i = 0; i < repeat; i++) {
      const release = await input.hold("Input.dispatchKeyEvent",
        {type:chord.text ? "keyDown" : "rawKeyDown", ...event, autoRepeat:i > 0,
          ...(chord.text ? {text:chord.text, unmodifiedText:chord.text} : {}),
          ...(chord.commands.length ? {commands:chord.commands} : {})},
        {type:"keyUp", ...event});
      await release();
    }
    while (releases.length) await releases.pop()();
  },
};
