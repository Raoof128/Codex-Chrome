// Persistent task display around the page. The isolated world receives only a
// random token, one of four states, a fixed activity word and the mode. The
// root is closed: the website cannot read it, and only the pill takes pointers.
(() => {
  "use strict";
  if (globalThis.__codexCompanionHud) return;

  const states = new Map([
    ["working", "Codex is working here"], ["waiting", "Codex needs your review"],
    ["paused", "Paused"], ["idle", "Connected"],
  ]);
  const words = new Set(["Reading", "Clicking", "Typing", "Choosing", "Attaching", "Scrolling",
    "Searching", "Inspecting", "Opening a page", "Pointing", "Dragging", "Pressing keys"]);
  // Each state has its own outline as well as its own colour.
  const marks = {
    working:"M16 6a10 10 0 1 1-10 10M16 16h.01",
    waiting:"M10 6h12M10 26h12M11 6c0 6 10 8 10 10s-10 4-10 10M21 6c0 6-10 8-10 10s10 4 10 10",
    paused:"M12 8v16M20 8v16",
    idle:"M16 6a10 10 0 1 1 0 20a10 10 0 0 1 0-20M11 16l3.5 3.5L21.500 13",
  };
  const css = `
    :host{--tone:#38bdf8;--ink:#04202f}
    *{box-sizing:border-box;margin:0;padding:0}
    .stage{position:absolute;inset:0;pointer-events:none;direction:inherit;font:14px/20px system-ui,-apple-system,sans-serif}
    .stage[data-state=waiting]{--tone:#f5b33c}
    .stage[data-state=paused]{--tone:#c4b5fd}
    .stage[data-state=idle]{--tone:#94a9b8}
    .wash,.line{position:absolute;inset:0;pointer-events:none}
    .wash{box-shadow:inset 0 0 20px color-mix(in srgb,var(--tone) 75%,transparent),
      inset 0 0 42px color-mix(in srgb,var(--tone) 45%,transparent),inset 0 0 68px color-mix(in srgb,var(--tone) 22%,transparent)}
    /* The dark hairline keeps the edge visible on a white page. */
    .line{border:4px solid var(--tone);outline:1px solid #04202f66;outline-offset:-5px}
    [data-state=waiting] .line{border-style:dashed}
    [data-state=paused] .line{border:6px double var(--tone);outline-offset:-7px}
    [data-state=idle] .line{border-width:2px;outline-offset:-3px}
    [data-state=idle] .wash{opacity:.3}
    /* One slow breath of a layer whose pixels never change. Stepping it keeps
       the compositor to about eight frames a second on any display. */
    [data-state=working] .wash{animation:breathe 1.25s steps(10) infinite alternate}
    [data-asleep] .wash{animation:none}
    @keyframes breathe{from{opacity:.55}to{opacity:1}}

    /* The tab grows out of the page edge, so the two read as one piece. */
    .dock{position:absolute;left:8px;right:8px;top:0;display:flex;justify-content:center;pointer-events:none}
    .pill,.dot{pointer-events:auto;background:var(--tone);color:var(--ink);border:0;border-radius:0 0 14px 14px;
      filter:drop-shadow(0 2px 5px #00000038)}
    .pill{display:flex;align-items:center;gap:8px;max-width:100%;min-width:0;height:46px;padding:4px 8px 0 14px}
    .pill:dir(rtl){padding:4px 14px 0 8px}
    .mark{flex:none;display:grid;place-items:center}
    svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}
    .text{display:flex;align-items:baseline;min-width:0;text-align:start;white-space:nowrap}
    .state{font-weight:650;overflow:hidden;text-overflow:ellipsis}
    .sub{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
    .sub::before{content:"\\a0· "}
    .sub:empty{display:none}
    button{font:inherit;cursor:pointer;flex:none;border:0;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
    .stop{display:flex;align-items:center;gap:6px;height:30px;margin-inline-start:4px;padding:0 11px 0 9px;border-radius:9px;background:var(--ink);color:#fff;font-weight:600}
    .stop:hover{background:#0b3a52}
    .stop i{width:10px;height:10px;border-radius:2px;background:currentColor}
    .fold{width:26px;height:30px;display:grid;place-items:center;border-radius:8px;background:transparent;color:inherit}
    .fold:hover{background:#04202f24}
    .fold svg{width:16px;height:16px}
    .dot{width:48px;height:40px;padding:4px 0 0;display:grid;place-items:center}
    [hidden]{display:none!important}
    .live{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    @media (max-width:420px){
      .dock{left:4px;right:4px}
      .stage{font-size:13px}
      .pill,.pill:dir(rtl){gap:6px;padding:4px 6px 0}
      .stop{padding:0 9px 0 8px;margin:0}
      .fold{width:24px}
    }
    @media (prefers-reduced-motion:reduce){
      *{animation:none!important}
    }
    @media (prefers-reduced-transparency:reduce){
      .wash{display:none}
      .line{outline-color:var(--ink)}
    }
    @media (forced-colors:active){
      .wash{display:none!important}
      .line{border-color:CanvasText!important;outline:0}
      .pill,.dot{background:Canvas;color:CanvasText;border:2px solid CanvasText;filter:none}
      .fold{color:CanvasText}
      .stop{background:ButtonFace;color:ButtonText;border:2px solid ButtonText}
      .stop i{forced-color-adjust:none;background:ButtonText}
      button:focus-visible{outline-color:Highlight}
    }`;

  const dead = new Set();
  const conceals = [];
  let host, ui, token, view, stopping = "", collapsed = false, timer, release, listening;

  function node(parent, tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }

  function icon(parent) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 32 32");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    svg.append(path);
    parent.append(svg);
    return path;
  }

  const style = (el, rules) => {
    for (const [property, value] of Object.entries(rules)) el.style.setProperty(property, value, "important");
  };

  // Website events are untrusted. A trusted one always counts: the pill is out
  // of the way during agent input, and if a click lands anyway, stop is safe.
  async function stop(event) {
    if (!event.isTrusted || !token || stopping === "Stopping…") return;
    const current = token;
    // The periodic check must not take away what the user needs to read.
    clearInterval(timer);
    tell("Stopping…");
    for (let attempt = 0; attempt < 2; attempt++) {
      let reply;
      try { reply = await chrome.runtime.sendMessage({hud:"stop", token:current}); } catch {}
      if (reply?.ok === true || token !== current) return;
    }
    tell("Use the toolbar to stop");
  }

  function tell(message) {
    stopping = message;
    paint();
    ui.live.textContent = message;
  }

  function fold(value, event) {
    if (!event.isTrusted || conceals.length) return;
    const held = ui.shadow.activeElement;
    collapsed = value;
    paint();
    // The user asked for this from the keyboard, so keep their place.
    if (held) (value ? ui.dot : ui.fold).focus({preventScroll:true});
  }

  function build() {
    host = document.createElement("div");
    host.setAttribute("data-companion-hud", "");
    host.setAttribute("popover", "manual");
    style(host, {
      all:"initial", position:"fixed", inset:"0", display:"block", width:"100%", height:"100%",
      "max-width":"none", "max-height":"none", margin:"0", padding:"0", border:"0",
      background:"transparent", overflow:"hidden", "pointer-events":"none", "z-index":"2147483647",
      "user-select":"none", visibility:"visible", opacity:"1",
    });
    const shadow = host.attachShadow({mode:"closed"});
    node(shadow, "style", "", css);
    const stage = node(shadow, "div", "stage");
    const frame = node(stage, "div", "frame");
    frame.setAttribute("aria-hidden", "true");
    node(frame, "div", "wash");
    node(frame, "div", "line");
    const live = node(stage, "div", "live");
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    const dock = node(stage, "div", "dock");
    const pill = node(dock, "div", "pill");
    pill.setAttribute("role", "group");
    pill.setAttribute("aria-label", "Codex Companion task");
    const mark = icon(node(pill, "span", "mark"));
    const text = node(pill, "span", "text");
    text.setAttribute("dir", "auto");
    const state = node(text, "span", "state");
    const sub = node(text, "span", "sub");
    const end = node(pill, "button", "stop");
    end.type = "button";
    end.setAttribute("aria-label", "Stop Codex and end sharing");
    node(end, "i").setAttribute("aria-hidden", "true");
    node(end, "span", "", "Stop");
    end.addEventListener("click", stop);
    const hide = node(pill, "button", "fold");
    hide.type = "button";
    hide.setAttribute("aria-label", "Shrink Codex status to a dot");
    icon(hide).setAttribute("d", "M8 20l8-8 8 8");
    hide.addEventListener("click", event => fold(true, event));
    const dot = node(dock, "button", "dot");
    dot.type = "button";
    const dotMark = icon(node(dot, "span", "mark"));
    dot.addEventListener("click", event => fold(false, event));
    // Using the pill must not take focus from the page, close its menus or
    // trigger its shortcuts.
    for (const type of ["pointerdown","pointerup","mousedown","mouseup","click","dblclick","keydown","keyup","keypress"])
      dock.addEventListener(type, event => {
        if (type === "mousedown") event.preventDefault();
        event.stopPropagation();
      });
    ui = {shadow, stage, live, pill, mark, state, sub, stop:end, fold:hide, dot, dotMark};
  }

  function paint() {
    const label = states.get(view.state);
    ui.stage.dataset.state = view.state;
    ui.mark.setAttribute("d", marks[view.state]);
    ui.dotMark.setAttribute("d", marks[view.state]);
    ui.state.textContent = stopping || label;
    ui.sub.textContent = stopping ? "" : [view.label, view.mode === "yolo" ? "YOLO" : ""].filter(Boolean).join(" · ");
    ui.dot.setAttribute("aria-label", "Show Codex status. " + label);
    ui.pill.hidden = collapsed;
    ui.dot.hidden = !collapsed;
    apply();
  }

  // Full concealment is for capture. Input concealment keeps the frame, which
  // never takes a pointer, so clicks do not make the whole display flash.
  // Only nodes inside the closed root change, so the website sees nothing.
  function apply() {
    if (!ui) return;
    if (conceals.length) ui.shadow.activeElement?.blur();
    ui.stage.style.visibility = conceals.includes(false) ? "hidden" : "";
    ui.pill.parentElement.style.visibility = conceals.length ? "hidden" : "";
  }

  // The top layer is ordered by opening time. Reopen after the page opens a
  // dialog, popover or full screen view. A manual popover closes nothing else.
  function raise() {
    if (!host?.isConnected || !host.showPopover) return;
    try {
      if (host.matches(":popover-open")) {
        if (ui.shadow.activeElement) return;
        host.hidePopover();
      }
      host.showPopover();
    } catch { /* The maximum z-index still applies. */ }
  }

  async function check() {
    const current = token;
    if (!current) return;
    let reply;
    try { reply = await chrome.runtime.sendMessage({hud:"check", token:current}); }
    catch { reply = null; }
    if (token === current && reply?.ok !== true) remove();
  }

  // Nothing moves while nobody can see it.
  function rest() {
    ui?.stage.toggleAttribute("data-asleep", document.visibilityState === "hidden");
  }

  function remove() {
    clearInterval(timer);
    listening?.abort();
    host?.remove();
    host = ui = token = view = listening = undefined;
    stopping = "";
  }

  function show(next, detail) {
    if (window !== top || typeof next !== "string" || !next || next.length > 64 || dead.has(next) ||
        !states.has(detail?.state)) return false;
    const fresh = !host?.isConnected;
    const changed = fresh || view.state !== detail.state;
    if (fresh) { remove(); build(); }
    if (!fresh && token !== next) {
      stopping = "";
      clearInterval(timer);
      timer = setInterval(check, 5000);
    }
    token = next;
    view = {state:detail.state, label:detail.state === "working" && words.has(detail.label) ? detail.label : "", mode:detail.mode === "yolo" ? "yolo" : ""};
    if (fresh) {
      // Appended last, so the buttons come after the page's own in tab order.
      document.documentElement.append(host);
      listening = new AbortController();
      const signal = listening.signal;
      document.addEventListener("fullscreenchange", raise, {signal});
      document.addEventListener("visibilitychange", rest, {signal});
      window.addEventListener("pagehide", remove, {signal});
      timer = setInterval(check, 5000);
    }
    paint();
    rest();
    if (fresh || (changed && document.querySelector(":modal,:popover-open:not([data-companion-hud]),:fullscreen"))) raise();
    // A live region announces only text that changes after it exists.
    if (changed) {
      const announce = () => { if (ui && view) ui.live.textContent = states.get(view.state) + "."; };
      if (fresh) setTimeout(announce, 60);
      else announce();
    }
    return true;
  }

  function hide(old) {
    if (typeof old === "string") {
      dead.add(old);
      if (dead.size > 32) dead.delete(dead.values().next().value);
      if (old !== token) return false;
    }
    remove();
    return true;
  }

  // Resolves once the change has had a chance to reach the screen. Hidden tabs
  // run no animation frames, so a short timer backs them up.
  function painted() {
    return new Promise(resolve => {
      const timeout = setTimeout(resolve, 80);
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
    });
  }

  function conceal(input = false) {
    conceals.push(input === true);
    apply();
    clearTimeout(release);
    // A worker that died mid-action must not leave the display hidden.
    release = setTimeout(() => { conceals.length = 0; apply(); }, 20000);
    // Flush the dock's visibility for hit testing before the worker probes
    // the target again. Hidden tabs can suspend animation frames indefinitely.
    // Screenshots and recordings still need the full paint barrier below.
    if (input === true && ui && getComputedStyle(ui.pill.parentElement).visibility === "hidden")
      return Promise.resolve();
    return painted();
  }

  function reveal() {
    conceals.pop();
    if (!conceals.length) clearTimeout(release);
    apply();
  }

  // Identity, not an attribute: a website cannot pass its own overlay off as ours.
  const owns = element => Boolean(host) && element === host;

  // A failed drawing never affects the task.
  const quiet = fn => (...args) => { try { return fn(...args); } catch { return false; } };
  const api = Object.freeze({show:quiet(show), hide:quiet(hide), conceal:quiet(conceal), reveal:quiet(reveal), owns});
  globalThis.__codexCompanionHud = api;

  globalThis.chrome?.runtime?.onMessage?.addListener((message, sender, respond) => {
    // Only the worker: another tab or an extension page is not an instruction.
    if (sender.id !== chrome.runtime.id || sender.tab || typeof message?.companionHud !== "string") return;
    if (message.companionHud === "show") respond({ok:api.show(message.token, message.view)});
    else if (message.companionHud === "hide") { api.hide(message.token); respond({ok:true}); }
    else if (message.companionHud === "reveal") { api.reveal(); respond({ok:true}); }
    else if (message.companionHud === "conceal") {
      Promise.resolve(api.conceal(message.input)).then(() => respond({ok:true}));
      return true;
    }
  });
})();
