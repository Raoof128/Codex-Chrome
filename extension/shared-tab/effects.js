// A packaged, document-local renderer. The isolated world receives only a
// short-lived cancellation token, a known gesture and viewport geometry.
(() => {
  "use strict";
  if (globalThis.__codexCompanionCursor) return;

  const labels = new Map(Object.entries({
    click: "Click", left_click: "Click", right_click: "Right click",
    double_click: "Double click", triple_click: "Triple click",
    hover: "Hover", drag: "Drag", key: "Key", fill: "Type",
    select_option: "Select", upload: "Attach", scroll_to: "Reveal",
    scroll: "Scroll", up: "Scroll", down: "Scroll", left: "Scroll", right: "Scroll",
  }));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const contrast = matchMedia("(forced-colors: active)");
  const ease = "cubic-bezier(.22,.84,.24,1)";
  const press = "cubic-bezier(.32,0,.18,1)";
  const ns = "http://www.w3.org/2000/svg";
  let active, pending;

  function clear(token) {
    if (token !== undefined && token !== active?.token && token !== pending) return false;
    if (token === undefined || token === pending) pending = undefined;
    if (!active) return false;
    const {host, controller, timer} = active;
    active = undefined;
    clearTimeout(timer);
    controller.abort();
    host?.remove();
    return Boolean(host);
  }

  // Model calls are often seconds apart. Keep only the landing point between
  // nearby gestures. A blur, navigation, stop or capture still forgets it.
  function expire(token) {
    if (active?.token !== token) return;
    active.host.remove();
    active.host = active.pointer = null;
    active.timer = setTimeout(() => clear(token), 6600);
  }

  function layer(parent, css) {
    const el = document.createElement("div");
    el.style.cssText = "position:absolute;box-sizing:border-box;pointer-events:none;" + css;
    parent.append(el);
    return el;
  }

  function icon(parent, size, path, fill, stroke, width) {
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 32 32");
    svg.style.cssText = `display:block;pointer-events:none;width:${size}px;height:${size}px;flex:none`;
    const shape = document.createElementNS(ns, "path");
    for (const [key, value] of Object.entries({
      d:path, fill, stroke, "stroke-width":width, "stroke-linejoin":"round", "stroke-linecap":"round",
    })) shape.setAttribute(key, value);
    svg.append(shape);
    parent.append(svg);
    return svg;
  }

  const move = p => `translate3d(${p.x}px,${p.y}px,0)`;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const inside = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) &&
    p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight;

  function render(token, kind, point, dest, rect) {
    if (!labels.has(kind) || !inside(point) || (dest && !inside(dest)) ||
        window !== top || !document.hasFocus() || document.visibilityState !== "visible" ||
        document.prerendering || document.fullscreenElement || document.querySelector(":modal")) {
      clear();
      return;
    }
    const still = reduced.matches || contrast.matches;
    const ink = contrast.matches ? "CanvasText" : "#07344d";
    const sky = contrast.matches ? "Highlight" : "#38bdf8";
    const white = contrast.matches ? "Canvas" : "#ffffff";
    // Retarget from the current painted position, even during a fast sequence.
    const visible = Boolean(active?.pointer);
    const last = active?.pointer?.getBoundingClientRect() ?? active?.anchor;
    clear();
    const end = dest || point;
    const start = dest ? point : last && inside(last) ? last : {
      x: point.x + (point.x > innerWidth / 2 ? -72 : 72),
      y: point.y + (point.y > innerHeight / 2 ? -43 : 43),
    };
    const dx = end.x - start.x, dy = end.y - start.y;
    const distance = Math.hypot(dx, dy);
    const travel = still || distance < 2 ? 0 : Math.round(clamp(125 + distance * .32, 160, dest ? 410 : 335));
    const host = document.createElement("div");
    host.setAttribute("data-companion-cursor", "");
    host.setAttribute("aria-hidden", "true");
    host.inert = true;
    // Keep the page's own CSS, accessible names and pointer hit tests intact.
    for (const [property, value] of Object.entries({
      all:"initial", position:"fixed", inset:"0", display:"block", "pointer-events":"none",
      overflow:"hidden", "z-index":"2147483647", contain:"strict", isolation:"isolate",
      "user-select":"none", direction:"ltr", visibility:"visible", "color-scheme":"light",
    })) host.style.setProperty(property, value, "important");
    const shadow = host.attachShadow({mode:"closed"});
    const stage = layer(shadow, "inset:0");
    const pointer = layer(stage, `width:0;height:0;transform:${move(end)}`);
    const controller = new AbortController();
    // No callback owns a page element, a user value, or the action itself.
    const close = () => clear(token);
    active = {token, host, pointer, controller, anchor:{x:end.x,y:end.y}, timer:setTimeout(expire, 1400, token)};
    const options = {signal:controller.signal, once:true};
    for (const event of ["blur","pagehide","resize","hashchange","popstate"])
      window.addEventListener(event, close, options);
    document.addEventListener("visibilitychange", close, options);
    document.addEventListener("fullscreenchange", close, options);
    reduced.addEventListener("change", close, options);
    contrast.addEventListener("change", close, options);
    document.documentElement.append(host);

    // The highlight stays at the verified target while the pointer moves.
    const ringColor = contrast.matches ? "Highlight" : "#0284c7";
    if (rect && !dest && rect.width >= 10 && rect.height >= 8 &&
        rect.width < innerWidth * .85 && rect.height < innerHeight * .6) {
      const outline = layer(stage, `left:${rect.left - 3}px;top:${rect.top - 3}px;` +
        `width:${rect.width + 6}px;height:${rect.height + 6}px;border:2px solid ${ringColor};` +
        `border-radius:${clamp(rect.height * .25, 5, 13)}px;box-shadow:0 0 0 1px #ffffffc0,0 0 0 5px #38bdf83d`);
      if (!still) outline.animate([{opacity:0},{opacity:1,offset:.24},{opacity:.85,offset:.62},{opacity:0}],
        {duration:720, fill:"both", easing:"ease-out"});
    }
    const typing = kind === "fill";
    const hand = kind === "drag" || kind === "hover";
    const glyph = layer(pointer, `left:${typing ? -14 : hand ? -11 : -3}px;top:${typing ? -14 : -3}px;` +
      "filter:drop-shadow(0 2px 2px #00182760);transform-origin:35% 35%;z-index:2");
    if (typing) {
      const beam = "M9 4 Q16 4 16 9 Q16 4 23 4 M16 9V23 M9 28 Q16 28 16 23 Q16 28 23 28";
      icon(glyph, 28, beam, "none", white, 6);
      icon(glyph, 28, beam, "none", ink, 3).style.cssText += ";position:absolute;inset:0";
    } else if (hand) {
      icon(glyph, 30, "M10 16V5a2.5 2.5 0 0 1 5 0v7a2.3 2.3 0 0 1 4.6 0v1a2.3 2.3 0 0 1 4.6 0v2a2.3 2.3 0 0 1 4.6 0v4c0 5-2 8-5 10H13L3 17c-1.6-2.6 1-5 3-3l4 4Z", ink, white, 2);
    } else {
      // Sky with a white edge, and a dark hairline so it holds on a white page.
      const path = "M3.5 3.5 27 14.2c1.3.6 1.2 2-.2 2.4l-9 2.1-3 9c-.4 1.2-2 1.2-2.5 0Z";
      icon(glyph, 30, path, ink, ink, 5);
      icon(glyph, 30, path, sky, white, 2.6).style.cssText += ";position:absolute;inset:0";
    }

    // Put the callout on the side with room and leave the hotspot uncovered.
    const left = end.x + 150 > innerWidth;
    const above = end.y + 60 > innerHeight;
    const tag = layer(pointer, `top:${above ? -32 : 23}px;${left ? "right" : "left"}:16px;` +
      `display:flex;align-items:center;gap:4px;white-space:nowrap;border-radius:${above ? "10px" : left ? "10px 3px 10px 10px" : "3px 10px 10px 10px"};` +
      `color:${ink};background:${contrast.matches ? white : sky};padding:3px 9px;border:1px solid ${contrast.matches ? ink : "#07344d40"};` +
      "box-shadow:0 1px 3px #04202f3d;font:600 12px/16px system-ui,sans-serif");
    const arrow = {up:0,down:180,left:-90,right:90};
    if (Object.hasOwn(arrow,kind)) {
      icon(tag, 12, "M6 15 16 5 26 15M16 5V27", "none", ink, 4).style.transform = `rotate(${arrow[kind]}deg)`;
    }
    tag.append(document.createTextNode(labels.get(kind)));
    if (still) return;
    if (travel) {
      const mid = {x:start.x+dx*.54, y:start.y+dy*.54-Math.min(distance*.13,38)};
      pointer.animate([{transform:move(start)},{transform:move(mid),offset:.54},{transform:move(end)}],
        {duration:travel,easing:"cubic-bezier(.24,.66,.25,1)"});
    }
    if (!visible) glyph.animate([{opacity:0},{opacity:1}], {duration:100});
    tag.animate([{opacity:0,transform:"translateY(4px) scale(.94)"},{opacity:1,transform:"none"}],
      {duration:165,easing:ease,fill:"backwards",delay:Math.max(0,travel-100)});
    if (!["hover","scroll","scroll_to","up","down","left","right"].includes(kind)) {
      const count = kind === "triple_click" ? 3 : kind === "double_click" ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const delay = travel + i * 145;
        glyph.animate([{transform:"scale(1)"},{transform:"scale(.78)",offset:.35},
          {transform:"scale(1.07)",offset:.77},{transform:"scale(1)"}],
          {duration:count > 1 ? 145 : 230,delay,easing:press});
        const pulse = layer(pointer, `left:-21px;top:-21px;width:42px;height:42px;border-radius:50%;` +
          `border:2px solid ${sky};background:#38bdf82b;box-shadow:0 0 0 1px #07415f65`);
        pulse.animate([{opacity:.95,transform:"scale(.18)"},{opacity:0,transform:"scale(1.45)"}],
          {duration:460,delay,fill:"both",easing:"cubic-bezier(.16,.58,.32,1)"});
      }
    }
    stage.animate([{opacity:1},{opacity:0}],{duration:230,delay:1090,fill:"forwards"});
  }

  function show(...args) {
    // A rendering failure cannot affect the action receipt or cause a retry.
    try { render(...args); } catch { clear(); }
  }
  globalThis.__codexCompanionCursor = Object.freeze({
    clear,
    show,
    arm(token) {
      pending = token;
      if (document.visibilityState !== "visible" || !document.hasFocus()) return null;
      return (...args) => {
        if (pending === token) show(token, ...args);
      };
    },
  });
})();
