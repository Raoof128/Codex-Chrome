// Serialized into the browser by both readers. No selectors or executable
// strings come from the caller. The extension also pins the document ID.
export function moveViewport({origin, sessionKey, command, background = false}) {
  const fail = error => ({ok:false, error});
  const {direction, pixels} = command;
  // Only a shared, unscoped scroll may explicitly address the document.
  // Never make a pane request fall through to the surrounding page.
  const pageOnly = command.target === "page";
  const scoped = command.region !== undefined;
  if (command.target !== undefined && (!pageOnly || command.op !== "scroll" || sessionKey === null || scoped))
    return fail("Invalid scroll target.");
  if ((command.op === "scroll_region" && !scoped) || (scoped && sessionKey === null))
    return fail("Invalid scroll region.");
  if (!["up","down","left","right","top","bottom"].includes(direction) ||
      (pixels !== undefined && (["top","bottom"].includes(direction) ||
       !Number.isInteger(pixels) || pixels < 1 || pixels > 10000))) return fail("Invalid scroll request.");
  let pane;
  if (sessionKey !== null) {
    const state = globalThis.__codexSharedTab;
    if (window !== window.top || document.prerendering ||
        (document.visibilityState !== "visible" && !(background === true && document.visibilityState === "hidden")) ||
        location.protocol !== "https:" || location.origin !== origin ||
        !state || state.sessionKey !== sessionKey || state.href !== location.href || Date.now() >= state.expiresAt ||
        state.signIn || !state.canScroll?.())
      return fail("Read the shared tab again.");
    if (scoped) {
      const saved = state.regions?.get(command.region);
      if (!saved?.valid()) return fail("The pane changed. Run tab_regions again.");
      pane = saved.element;
    }
    state.references.clear();
    delete state.movedPane;
  }
  const horizontal = direction === "left" || direction === "right";
  const excluded = "textarea,input,select,[contenteditable],[role=textbox i],[role=searchbox i],iframe,[inert],[aria-hidden=true i]";
  const root = document.scrollingElement;
  if (!root) return fail("The document is unavailable.");
  const extent = el => horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  let target = pane ?? root;
  if (pane && pane !== root && !/^(auto|scroll|overlay)$/.test(
    getComputedStyle(pane)[horizontal ? "overflowX" : "overflowY"]))
    return fail("This pane cannot scroll in that direction. Choose its scrolling container in tab_regions.");
  // A single semantic conversation or main panel is a stronger signal
  // than the screen centre, which may land on an unrelated inbox.
  if (!pageOnly && !pane && sessionKey !== null && !horizontal) {
    for (const selector of ['[role="log"]','main,[role="main"]']) {
      const items = document.querySelectorAll(selector);
      if (items.length !== 1) continue;
      const item = items[0];
      const box = item.getBoundingClientRect();
      const x = (Math.max(0,box.left)+Math.min(innerWidth,box.right))/2;
      const y = (Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2;
      if (extent(item) > 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(item).overflowY) &&
          !item.closest(excluded) &&
          item.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && item.contains(document.elementFromPoint(x,y))) {
        target = item;
        break;
      }
    }
  }
  // Web apps often lock the document and scroll a central feed instead.
  // Only use a visible scroll surface under the centre, never a form field.
  if (!pageOnly && !pane && target === root &&
      (extent(root) <= 1 || /^(hidden|clip)$/.test(getComputedStyle(root)[horizontal ? "overflowX" : "overflowY"]))) {
    let node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    for (let i = 0; node && node !== root && i < 64; i++, node = node.parentElement) {
      if (node.closest(excluded)) continue;
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(node)[horizontal ? "overflowX" : "overflowY"]) &&
          extent(node) > 1) { target = node; break; }
    }
  }
  if (sessionKey !== null && !pane && target !== root) globalThis.__codexSharedTab.movedPane = target;
  const beforeX = target.scrollLeft, beforeY = target.scrollTop;
  const size = horizontal ? target.clientWidth : target.clientHeight;
  const step = (pixels ?? Math.max(1, Math.round(size * 0.85))) *
    (["up","left"].includes(direction) ? -1 : 1);
  // Reverse flex feeds start at zero at the bottom and use negative offsets.
  const style = getComputedStyle(target);
  const reverse = style.display.includes("flex") && style.flexDirection === "column-reverse";
  const range = Math.max(0, target.scrollHeight - target.clientHeight);
  const min = reverse ? -range : 0, max = reverse ? 0 : range;
  // Let the browser clamp the jump. Rounded CSS dimensions can otherwise
  // leave one extra pixel of movement after a reported end of the feed.
  const top = direction === "top" ? (reverse ? -target.scrollHeight : 0) :
    direction === "bottom" ? (reverse ? 0 : target.scrollHeight) :
    beforeY + (horizontal ? 0 : step);
  target.scrollTo({top, left:beforeX + (horizontal ? step : 0), behavior:"instant"});
  const x = target.scrollLeft, y = target.scrollTop;
  return {ok:true, data:{target:target === root ? "page" : "panel", x, y,
    moved:x !== beforeX || y !== beforeY, atTop:y <= min + 1, atBottom:y >= max - 1}};
}
