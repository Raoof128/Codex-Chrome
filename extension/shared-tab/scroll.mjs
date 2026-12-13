// Serialized into the browser by both readers. No selectors or executable
// strings come from the caller. The extension also pins the document ID.
export function moveViewport({origin, sessionKey, command}) {
  const fail = error => ({ok:false, error});
  const {direction, pixels} = command;
  if (!["up","down","left","right","top","bottom"].includes(direction) ||
      (pixels !== undefined && (["top","bottom"].includes(direction) ||
       !Number.isInteger(pixels) || pixels < 1 || pixels > 10000))) return fail("Invalid scroll request.");
  if (sessionKey !== null) {
    const state = globalThis.__codexSharedTab;
    if (window !== window.top || document.visibilityState !== "visible" ||
        location.protocol !== "https:" || location.origin !== origin ||
        state?.sessionKey !== sessionKey || state.href !== location.href || Date.now() >= state.expiresAt)
      return fail("Read the shared tab again.");
    state.references.clear();
  }
  const horizontal = direction === "left" || direction === "right";
  const root = document.scrollingElement;
  if (!root) return fail("The document is unavailable.");
  const extent = el => horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  let target = root;
  // Web apps often lock the document and scroll a central feed instead.
  // Only use a visible scroll surface under the centre, never a form field.
  if (extent(root) <= 1 || /^(hidden|clip)$/.test(getComputedStyle(root)[horizontal ? "overflowX" : "overflowY"])) {
    let node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    for (let i = 0; node && node !== root && i < 64; i++, node = node.parentElement) {
      if (node.closest("textarea,input,select,[contenteditable],iframe,[inert],[aria-hidden=true]")) continue;
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(node)[horizontal ? "overflowX" : "overflowY"]) &&
          extent(node) > 1) { target = node; break; }
    }
  }
  const beforeX = target.scrollLeft, beforeY = target.scrollTop;
  const size = horizontal ? target.clientWidth : target.clientHeight;
  const step = (pixels ?? Math.max(1, Math.round(size * 0.85))) *
    (["up","left"].includes(direction) ? -1 : 1);
  const top = direction === "top" ? 0 : direction === "bottom" ? target.scrollHeight :
    beforeY + (horizontal ? 0 : step);
  target.scrollTo({top, left:beforeX + (horizontal ? step : 0), behavior:"instant"});
  const x = target.scrollLeft, y = target.scrollTop;
  return {ok:true, data:{target:target === root ? "page" : "panel", x, y,
    moved:x !== beforeX || y !== beforeY, atTop:y <= 1, atBottom:y + target.clientHeight >= target.scrollHeight - 1}};
}
