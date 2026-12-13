// Serialized by chrome.scripting.executeScript into the extension's isolated
// world. Page scripts cannot reach the reference map or pass code to this API.
export function operatePage(origin, sessionKey, phase, command = {}) {
  const fail = error => ({ok: false, error});
  if (window !== window.top || document.visibilityState !== "visible" ||
      location.protocol !== "https:" || location.origin !== origin) {
    return fail("Open the shared tab and try again.");
  }
  const viewport = phase === "viewport";
  const intersects = r => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  if ((viewport || phase === "read") && (!document.body || document.readyState === "loading")) {
    return fail("The shared tab is still loading. Read again in a moment.");
  }
  if (!document.body || /\/(?:ap\/(?:signin|mfa)|checkout|payment|payments|buy\/spc|gp\/buy|login|signin|password|credentials|wallet|oauth|authorize)(?:\/|$)/i.test(location.pathname)) {
    return fail("This page is unavailable for sharing.");
  }

  const clean = (value, max) => String(value ?? "").slice(0, Math.max(512,max * 4)).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).toWellFormed();
  const sensitive = /password|passwd|passcode|one.time|verification.?code|credit.?card|card.?number|security.?code|payment|cvv|cvc|cc.number|cc.exp|otp|secret.?key|access.?token/i;
  const purchase = /place (?:your )?order|buy now|proceed to checkout|pay now|confirm purchase|submit order|complete purchase/i;
  const excluded = 'script,style,noscript,template,svg,canvas,iframe,object,embed,pre,code,textarea,select,[contenteditable]:not([contenteditable="false"])';
  function visible(element) {
    if (!element.isConnected || element.closest('[hidden],[inert],[aria-hidden="true"]') ||
        !element.checkVisibility({checkOpacity:true, checkVisibilityCSS:true}) || !element.getClientRects().length) return false;
    let closed = element.closest("details:not([open])");
    while (closed) {
      if (!closed.querySelector(":scope > summary")?.contains(element)) return false;
      closed = closed.parentElement?.closest("details:not([open])");
    }
    return true;
  }
  // A single wrapped text node can span many screens. Locate line
  // boundaries with logarithmic work instead of returning its first page.
  function viewportText(node, limit) {
    const range = new Range();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!intersects(rect)) return "";
    function boundary(past) {
      let lo = 0, hi = node.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        range.setStart(node, mid);
        range.setEnd(node, mid + 1);
        const r = range.getBoundingClientRect();
        if (past ? r.top < innerHeight : r.bottom <= 0) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    const start = rect.top < 0 ? boundary(false) : 0;
    const end = rect.bottom > innerHeight ? boundary(true) : node.length;
    return node.data.slice(start, Math.min(end, start + limit));
  }
  function renderedText(node) {
    if (!node.parentElement || !visible(node.parentElement)) return false;
    const range = new Range();
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
  }
  const stateKey = "__codexSharedTab";
  const current = globalThis[stateKey];
  const urlOf = address => {
    try { return new URL(address, location.href); } catch { return null; }
  };

  function visibleWords(root, limit) {
    // innerText on a container can include a textarea's initial value. Labels
    // are assembled from rendered text nodes without descending into fields.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const words = [];
    let length = 0;
    for (let count = 0, node; count < 80 && length < limit && (node = walker.nextNode()); count++) {
      const parent = node.parentElement;
      if (!parent || parent.closest(excluded + ",input") || !renderedText(node)) continue;
      const word = clean(node.textContent, limit - length);
      if (word) { words.push(word); length += word.length + 1; }
    }
    return words.join(" ");
  }

  function caption(element) {
    return clean(element.getAttribute("aria-label") ||
      (element.labels && Array.from(element.labels).slice(0, 3).map(label => visibleWords(label, 140)).join(" ")) ||
      (element instanceof HTMLInputElement && ["submit","button"].includes(element.type) ? element.value : "") ||
      (element.tagName === "INPUT" || element.tagName === "TEXTAREA" ? element.placeholder : visibleWords(element, 140)) ||
      element.getAttribute("title") || element.querySelector("img[alt]")?.alt, 140);
  }

  function shoppingContext(element, group) {
    const area = group || document;
    const title = area.querySelector('#productTitle,h1,h2,h3,h4');
    if (!title || !visible(title)) return null;
    const product = visibleWords(title, 140);
    if (!product) return null;
    // Retain only item identifiers and product options. Account/payment fields
    // and arbitrary form values are outside the shopping context.
    const options = [], identifiers = [];
    const controls = area.querySelectorAll('select,input[name="quantity" i],input[name="asin" i],input[name="sku" i],input[type=radio]:checked,[aria-checked=true],[id^=variation_] .selection');
    if (controls.length > 80) return null;
    for (const control of controls) {
      const name = clean(control.name || control.id, 100);
      if (/^(?:asin|sku)$/i.test(name) && control instanceof HTMLInputElement) {
        if (/^[\w-]{1,40}$/.test(control.value)) identifiers.push(control.value);
      } else if (/(?:quantity|^qty$)/i.test(name)) {
        if (/^\d{1,4}$/.test(control.value)) options.push("Quantity " + control.value);
      } else if (!sensitive.test(name) && visible(control) &&
          /(?:size|color|colour|style|variant|variation|flavou?r|pattern|configuration)/i.test(name + " " + (control.closest("[id^=variation_]")?.id || ""))) {
        const choice = control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent :
          control.getAttribute("aria-label") || visibleWords(control, 80) || caption(control);
        if (choice) options.push(clean(choice, 80));
      }
    }
    const asin = group?.getAttribute("data-asin");
    if (asin && /^[\w-]{1,40}$/.test(asin)) identifiers.push(asin);
    return {summary:clean([product,...options].join(" · "), 300), signature:JSON.stringify([product,options,identifiers])};
  }

  function describe(element) {
    if (!visible(element) || element.matches(":disabled,[aria-disabled=true]") ||
        element.closest('[contenteditable]:not([contenteditable="false"])')) return null;
    const label = caption(element);
    if (!label || sensitive.test(label) || purchase.test(label)) return null;

    let kind = "button", destination = "";
    if (element instanceof HTMLAnchorElement) {
      if (!element.hasAttribute("href") || element.hasAttribute("download") ||
          (element.target && !["_self","_top"].includes(element.target.toLowerCase()))) return null;
      const url = urlOf(element.href);
      if (!url || url.protocol !== "https:" || url.origin !== origin || url.username || url.password) return null;
      kind = "link";
      destination = url.href;
    } else if ((element instanceof HTMLInputElement && ["search","text"].includes(element.type)) ||
               element instanceof HTMLTextAreaElement) {
      const semantics = [element.name,element.id,element.autocomplete,element.getAttribute("inputmode"),label].join(" ");
      if (element.readOnly || sensitive.test(semantics) ||
          /\b(?:email|username|address|phone|postal|account|iban|pin|card|expiry|ssn|birth|numeric|transaction)\b/i.test(semantics) ||
          (element.autocomplete && !["on","off"].includes(element.autocomplete))) return null;
      kind = "field";
    } else if (!(element instanceof HTMLButtonElement ||
                 (element instanceof HTMLInputElement && ["submit","button"].includes(element.type)) ||
                 element.matches('[role="button"],summary'))) return null;

    // Never turn a submit button into a cross-origin or new-window form action.
    const form = element.form;
    let action = "";
    if (form) {
      const target = (element.getAttribute("formtarget") || form.target || "_self").toLowerCase();
      if (!["_self","_top"].includes(target)) return null;
      const url = urlOf(element.getAttribute("formaction") || form.action || location.href);
      if (!url || url.origin !== origin || url.protocol !== "https:" || url.username || url.password) return null;
      action = url.href;
    }
    const group = element.closest('article,[role=listitem],li,[data-component-type="s-search-result"]');
    const heading = group?.querySelector("h1,h2,h3,h4");
    let context = heading ? visibleWords(heading, 140) : "";
    let shopping = "";
    if (/add.{0,18}(?:cart|basket)/i.test(label)) {
      const item = shoppingContext(element, group);
      if (!item) return null;
      shopping = item.signature;
      context = item.summary;
    }
    const submitValue = element.matches('input[type=submit],button[type=submit]') ? element.value : "";
    const signature = JSON.stringify([kind,label,context,shopping,destination,action,element.id,element.name,element.type,submitValue,element.getAttribute("formmethod"),form?.method]);
    return {kind,label,context,destination,signature};
  }

  if (viewport && (current?.sessionKey !== sessionKey || current.href !== location.href))
    return fail("Read the shared tab again.");
  if (phase === "read" || viewport) {
    const query = command.query?.trim().toLowerCase() || "";
    const controls = [], links = [], fragments = [];
    const references = new Map();
    let length = 0, visited = 0, truncated = false;
    // Walk only light DOM. Skip control contents that can reflect typed values.
    // Bound visited nodes, outgoing text, and retained element references.
    const root = document.body;
    let node = root;
    while (node && visited++ < 18000) {
      let descend = true;
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.matches('[hidden],[inert],[aria-hidden="true"],script,style,noscript,template,svg,canvas,iframe,object,embed,pre,code,[contenteditable]:not([contenteditable="false"])')) {
          descend = false;
        } else {
          if (node.matches("input,textarea") && visible(node) &&
              (node.type === "password" || sensitive.test([node.id,node.name,node.autocomplete,node.getAttribute("aria-label")].join(" ")))) {
            return fail("This page contains a protected field.");
          }
          if (node.matches('a[href],button,input,textarea,summary,[role="button"]') &&
              (!viewport || intersects(node.getBoundingClientRect()))) {
            const item = describe(node);
            const list = item?.kind === "link" ? links : controls;
            const matches = item && (!query || (item.label + " " + item.context).toLowerCase().includes(query));
            if (matches && list.length < (list === links ? 140 : 100)) {
              const ref = crypto.randomUUID();
              references.set(ref, {element:node, signature:item.signature});
              list.push({ref, kind:item.kind, label:item.label, ...(item.context ? {context:item.context} : {})});
            } else if (matches) truncated = true;
          }
          if (node.matches(excluded + ",input")) descend = false;
        }
      } else if (node.nodeType === Node.TEXT_NODE && length < 4000 && renderedText(node)) {
        const raw = viewport ? viewportText(node, 8192) : node.textContent.slice(0, 8192);
        const match = query ? raw.toLowerCase().indexOf(query) : 0;
        const text = match < 0 ? "" : clean(raw.slice(Math.max(0, match - 80)), Math.min(viewport ? 4000 : 500, 4000 - length));
        if (text && !sensitive.test(text)) {
          fragments.push(text);
          length += text.length + 1;
        }
      }
      if (descend && node.firstChild) node = node.firstChild;
      else {
        while (node && node !== root && !node.nextSibling) node = node.parentNode;
        node = !node || node === root ? null : node.nextSibling;
      }
    }
    const data = {origin, title:clean(document.title, 180), text:fragments.join(" "), controls:[], truncated:truncated || Boolean(node) || length >= 4000};
    const encoder = new TextEncoder();
    let bytes = encoder.encode(JSON.stringify(data)).length;
    for (const item of [...controls,...links]) {
      bytes += 1 + encoder.encode(JSON.stringify(item)).length;
      if (bytes <= 40 * 1024) data.controls.push(item);
      else { data.truncated = true; references.delete(item.ref); }
    }
    // Keep live DOM wrappers stable while the person reviews the proposal.
    // Release detached wrappers even if the connection is revoked on this page.
    if (current) { clearTimeout(current.expiry); current.references.clear(); }
    const expiry = setTimeout(() => references.clear(), 120000);
    globalThis[stateKey] = {sessionKey, href:location.href, references, expiry, expiresAt:Date.now() + 120000};
    return {ok:true, data};
  }

  if (!current || current.sessionKey !== sessionKey || current.href !== location.href) return fail("Read the shared tab again.");
  const entry = current.references.get(command.ref);
  const element = entry?.element;
  if (!element?.isConnected) return fail("Read the shared tab again.");
  const item = describe(element);
  if (!item || entry.signature !== item.signature) return fail("The target changed. Read the shared tab again.");
  if (!((command.op === "click" && item.kind !== "field") || (command.op === "fill" && item.kind === "field" &&
      typeof command.text === "string" && command.text.length >= 1 && command.text.length <= 256))) return fail("This control does not support that action.");
  if (phase === "prepare") {
    const url = item.destination ? new URL(item.destination) : null;
    // Only simple navigation is eligible for the optional link grant. A
    // query or action-like path goes through the ordinary popup review.
    const autoLink = url && !url.search && !url.hash && !/cart|basket|add|remove|delete|save|logout|signout|order|checkout|subscribe|cancel|pay|confirm|purchase/i.test(url.pathname + " " + item.label);
    return {ok:true,data:{kind:item.kind,label:item.label,context:item.context,autoLink:Boolean(autoLink),
      ...(url ? {destination:url.origin + url.pathname} : {})}};
  }
  if (phase !== "apply") return fail("Unknown action.");
  current.references.clear();
  if (item.kind !== "link") {
    element.scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
    const r = element.getBoundingClientRect();
    const x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
    const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !element.contains(hit)) return fail("The control is covered. Reveal it and read the shared tab again.");
  }
  if (command.op === "fill") {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, command.text);
    element.dispatchEvent(new Event("input", {bubbles:true}));
    element.dispatchEvent(new Event("change", {bubbles:true}));
  } else if (item.kind === "link") {
    // An approved hyperlink follows its actual HTTPS address in the bound tab.
    // Page-provided click handlers do not run on this automatic path.
    location.assign(item.destination);
  } else {
    element.click();
  }
  return {ok:true,data:{status:"dispatched", action:command.op}};
}
