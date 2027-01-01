// Closed schemas for commands added in 0.15. Mirrors packages/shared_tab/commands.py.
// Anything outside these shapes is refused before a page or debugger is touched.
const id = /^[\w-]{1,100}$/;
const within = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const only = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key));
const line = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max &&
  value.isWellFormed() && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
export const plainText = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max &&
  value.isWellFormed() && !/[\p{C}\p{Z}]/u.test(value.replace(/[ \n\u200c\u200d]/g, ""));

const modifier = "(?:cmd|ctrl|alt|shift)";
const named = "Enter|Escape|Tab|Backspace|Delete|Space|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|F(?:[1-9]|1[0-2])";
export const chord = new RegExp(`^(?:${modifier}\\+){0,4}(?:${named}|[\\x21-\\x7e])$`);
export const pixelActions = ["left_click","right_click","double_click","triple_click","hover","drag","scroll","type","key"];

const checks = {
  // Coordinates are CSS pixels in the viewport, as reported by tab_screenshot.
  pixel(m) {
    const {action} = m;
    const pointed = ["left_click","right_click","double_click","triple_click","hover","drag","scroll"].includes(action);
    const allowed = ["action", ...(pointed ? ["x","y"] : []),
      ...(action === "drag" ? ["toX","toY"] : []), ...(action === "scroll" ? ["direction","amount"] : []),
      ...(action === "type" ? ["text"] : []), ...(action === "key" ? ["keys","repeat"] : []),
      ...(pointed && action !== "scroll" ? ["modifiers"] : [])];
    return pixelActions.includes(action) && only(m, allowed) &&
      (!pointed || (within(m.x,0,10000) && within(m.y,0,10000))) &&
      (action !== "drag" || (within(m.toX,0,10000) && within(m.toY,0,10000))) &&
      (action !== "scroll" || (["up","down","left","right"].includes(m.direction) && (m.amount === undefined || within(m.amount,1,20)))) &&
      (action !== "type" || plainText(m.text,32000)) &&
      (action !== "key" || (typeof m.keys === "string" && chord.test(m.keys) && (m.repeat === undefined || within(m.repeat,1,100)))) &&
      (m.modifiers === undefined || (Array.isArray(m.modifiers) && m.modifiers.length <= 4 &&
        new Set(m.modifiers).size === m.modifiers.length && m.modifiers.every(key => ["cmd","ctrl","alt","shift"].includes(key))));
  },
  form: m => only(m, ["fields"]) && Array.isArray(m.fields) && m.fields.length >= 1 && m.fields.length <= 25 &&
    new Set(m.fields.map(field => field?.ref)).size === m.fields.length &&
    m.fields.every(field => only(field, ["ref","text","option","checked","spin"]) && Object.keys(field).length === 2 &&
      typeof field.ref === "string" && id.test(field.ref) &&
      ("text" in field ? plainText(field.text,8000) : "option" in field ? line(field.option,140) :
        "spin" in field ? Number.isInteger(field.spin) && field.spin >= 0 && field.spin <= 59 : typeof field.checked === "boolean")),
  frames: m => only(m, ["frame","query"]) && (m.frame === undefined || (typeof m.frame === "string" && id.test(m.frame))) &&
    (m.query === undefined || (m.frame !== undefined && line(m.query,80) && !!m.query.trim())),
  dialog: m => only(m, ["action","text"]) && ["status","accept","dismiss"].includes(m.action) &&
    (m.text === undefined || (m.action === "accept" && line(m.text,1000))),
  script: m => only(m, ["code"]) && typeof m.code === "string" && !!m.code.trim() && m.code.length <= 16000 && m.code.isWellFormed(),
};

export const isExtra = op => Object.hasOwn(checks, op);
// Returns a fresh command holding only checked arguments, or null.
export function parseExtra({type, id:requestId, op, ...args}) {
  return checks[op](args) ? {id:requestId, op, ...structuredClone(args)} : null;
}
