// Serialized by chrome.scripting into a pinned document's ISOLATED world.
// A change only prompts another protected read. No controls or values leave
// this function, and a quiet page still needs a fallback read.
export async function waitForChange(origin, durationMs) {
  if (window !== window.top || document.prerendering || !document.body ||
      location.protocol !== "https:" || location.origin !== origin ||
      !Number.isInteger(durationMs) || durationMs < 20 || durationMs > 400) return false;

  // A hidden tab can defer its timers past the worker's deadline. Retire
  // any previous wait before starting another one in this isolated world.
  const slot = Symbol.for("codex.companion.cancelReadiness");
  globalThis[slot]?.();
  const body = document.body;
  const deadline = performance.now() + durationMs;
  return new Promise(resolve => {
    let observer, timer;
    const cancel = () => finish(false);
    function finish(changed) {
      if (globalThis[slot] !== cancel) return;
      delete globalThis[slot];
      observer?.disconnect();
      clearTimeout(timer);
      removeEventListener("pagehide", cancel, true);
      resolve(changed);
    }
    globalThis[slot] = cancel;
    try {
      observer = new MutationObserver(records => {
        if (performance.now() >= deadline || location.origin !== origin) return cancel();
        // A body replacement matters, but the HUD and cursor are siblings
        // of the body. Their insertion or removal must not wake this wait.
        if (body !== document.body ||
            records.some(record => record.type !== "childList" || record.target !== document.documentElement))
          finish(true);
      });
      addEventListener("pagehide", cancel, true);
      timer = setTimeout(cancel, durationMs);
      observer.observe(document.documentElement, {
        childList:true, attributes:true, attributeFilter:["class", "style", "hidden", "inert", "aria-hidden"],
      });
      observer.observe(body, {
        subtree:true, childList:true, characterData:true, attributes:true,
        attributeFilter:[
          "disabled", "hidden", "inert", "open", "readonly", "role", "checked", "selected",
          "class", "style", "title", "alt", "placeholder", "type", "href", "contenteditable",
          "aria-label", "aria-labelledby", "aria-hidden", "aria-disabled", "aria-busy",
          "aria-expanded", "aria-checked", "aria-selected", "aria-pressed", "aria-readonly",
        ],
      });
    } catch {
      cancel();
    }
  });
}
