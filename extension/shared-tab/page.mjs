// Serialized by chrome.scripting.executeScript into the extension's isolated
// world. Page scripts cannot reach the reference map or pass code to this API.
export async function operatePage(origin, sessionKey, phase, command = {}) {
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
  const sensitive = /password|passwd|passcode|one.time|verification.?code|credit.?card|card.?number|security.?code|payment|cvv|cvc|cc.number|cc.exp|\botp\b|secret.?key|access.?token/i;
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
  function viewportText(node, limit, clip, exposed) {
    const range = new Range();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!intersects(rect)) return "";
    function boundary(past, edge) {
      let lo = 0, hi = node.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        range.setStart(node, mid);
        range.setEnd(node, mid + 1);
        const r = range.getBoundingClientRect();
        if (past ? r.top < edge : r.bottom <= edge) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    const lines = range.getClientRects();
    const fragments = [];
    let last = 0;
    for (const line of lines) {
      if (line.bottom <= clip.top || line.top >= clip.bottom || line.left < clip.left - 1 ||
          line.right > clip.right + 1 || !exposed(line)) continue;
      const start = Math.max(last, line.top <= rect.top ? 0 : boundary(false,line.top));
      const end = line.bottom >= rect.bottom ? node.length : boundary(true,line.bottom);
      if (end > start) fragments.push(node.data.slice(start,Math.min(start+limit,end)));
      last = end;
      if (fragments.length >= 200) break;
    }
    return fragments.join("").slice(0,limit);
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
      if (element.readOnly || /otp/i.test(semantics) || sensitive.test(semantics) ||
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

  // A pane grant only lives in the isolated world of this document. The caller
  // supplies a random reference, never a selector or executable expression.
  const stale = () => fail("The pane changed. Run tab_regions again.");
  if (viewport && (current?.sessionKey !== sessionKey || current.href !== location.href ||
      Date.now() >= current.expiresAt)) return stale();
  if (phase === "read" || viewport) {
    const scoped = command.region !== undefined;
    const saved = scoped && current?.regions?.get(command.region);
    if (scoped && !saved?.valid()) return stale();
    const discovery = command.op === "regions" || command.op === "diagnose";
    const reasons = new Set();
    const regions = scoped ? current.regions : new Map();
    const references = new Map();
    const controls = [], links = [], panes = [], rows = [];
    const encoder = new TextEncoder();
    const query = clean(command.query, 80).normalize("NFC").toLowerCase();
    let visited = 0, length = 0, pending = false, shadows = 0, frames = 0;
    let draftAreas = 0, canvases = 0;
    const root = scoped ? saved.element : document.body;
    const skip = '[hidden],[inert],[aria-hidden="true"],script,style,noscript,template,svg,canvas,iframe,object,embed,textarea,select,input,[contenteditable]:not([contenteditable="false"])';
    const parentOf = el => el.parentElement || el.getRootNode().host;
    const blocked = el => {
      for (let host = el; host; host = host.getRootNode().host) {
        if (host.closest(skip)) return true;
      }
      return false;
    };
    const protectedField = el => el.matches("input,textarea") && visible(el) &&
      (el.type === "password" || /otp/i.test([el.name,el.id,el.autocomplete].join(" ")) || sensitive.test([el.id,el.name,el.autocomplete,el.getAttribute("aria-label")].join(" ")));
    // Check the whole document even if the selected pane precedes a sign-in
    // prompt or a text budget has already been reached.
    function guard(container) {
      const fields = container.querySelectorAll("input,textarea");
      if (fields.length > 2000) return false;
      for (const field of fields) if (protectedField(field)) return false;
      return true;
    }
    const fieldError = () => fail("This page contains a protected field.");
    if (!guard(document) || (root.getRootNode() !== document && !guard(root.getRootNode()))) return fieldError();

    // Do not infer readiness from document.readyState on virtualised pages.
    // Wait only on request or after a scoped scroll. Keep a hard deadline
    // even for a busy feed and disconnect the observer on every exit.
    const moving = viewport && !scoped && current.movedPane;
    if (moving || (scoped && ["wait","scroll_region"].includes(command.op))) {
      const watch = moving || root;
      const deadline = command.timeoutMs ?? 1500;
      pending = await new Promise(resolve => {
        let timer;
        const finish = busy => {
          observer.disconnect();
          clearTimeout(timer);
          clearTimeout(limit);
          resolve(busy);
        };
        const quiet = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            if (!watch.matches('[aria-busy="true"]')) finish(false);
          }, 220);
        };
        const observer = new MutationObserver(quiet);
        const limit = setTimeout(() => finish(true), deadline);
        observer.observe(watch,{subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:["aria-busy"]});
        quiet();
      });
      if (globalThis[stateKey] !== current || document.visibilityState !== "visible" ||
          current.href !== location.href || Date.now() >= current.expiresAt || !watch.isConnected || (scoped && !saved.valid())) return stale();
      if (!guard(document) || (root.getRootNode() !== document && !guard(root.getRootNode()))) return fieldError();
    }
    if (root.matches('[aria-busy="true"]') || root.querySelector('[aria-busy="true"]')) pending = true;
    if (pending) reasons.add("loading");

    // Layout boxes can exist behind a modal or outside an overflow container.
    // Intersect every clipping ancestor, including hosts above open roots.
    function bounds(el) {
      let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
      for (let p = el; p && p !== document.documentElement; p = parentOf(p)) {
        const css = getComputedStyle(p);
        if (css.overflowX === "visible" && css.overflowY === "visible") continue;
        const rect = p.getBoundingClientRect();
        if (css.overflowX !== "visible") {
          left = Math.max(left,rect.left + p.clientLeft);
          right = Math.min(right,rect.left + p.clientLeft + p.clientWidth);
        }
        if (css.overflowY !== "visible") {
          top = Math.max(top,rect.top + p.clientTop);
          bottom = Math.min(bottom,rect.top + p.clientTop + p.clientHeight);
        }
      }
      return {left,top,right,bottom};
    }
    function hit(el, rect, clip, textOnly = false) {
      const l = Math.max(rect.left,clip.left), r = Math.min(rect.right,clip.right);
      const t = Math.max(rect.top,clip.top), b = Math.min(rect.bottom,clip.bottom);
      if (l >= r || t >= b) return false;
      const x = (l+r)/2, y = (t+b)/2;
      // Check each shadow boundary as well as the innermost hit target.
      for (let item = el; item; item = item.getRootNode().host) {
        const target = item.getRootNode().elementFromPoint(x,y);
        if (!target || !item.contains(target) || (textOnly && item === el && target !== el)) return false;
      }
      return true;
    }
    function paneIdentity(el) {
      const heading = el.querySelector('header h1,header h2,:scope > h1,:scope > h2,[role="heading"]');
      return JSON.stringify([el.id, el.getAttribute("role"), el.getAttribute("aria-label"),
        el.getAttribute("aria-labelledby"), el.getAttribute("data-conversation-id"),
        el.getAttribute("data-thread-id"), heading && visibleWords(heading,140)]);
    }
    function offer(el) {
      if (panes.length >= 24) { reasons.add("region_limit"); return; }
      if (el === document.body || el.clientWidth < 40 || el.clientHeight < 16 || blocked(el)) return;
      const hint = el.matches('[role="log"],[role="feed"],[role="list"],[role="main"],[role="navigation"],[role="region"],main,nav,aside,dialog');
      const overflow = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
      if (!hint && !overflow) return;
      const css = getComputedStyle(el);
      const scrollable = overflow && /auto|scroll|overlay/.test(css.overflowY + " " + css.overflowX);
      if (!hint && !scrollable) return;
      const rect = el.getBoundingClientRect();
      if (!intersects(rect) || !visible(el) || !hit(el, rect, bounds(el))) return;
      const role = ["log","feed","list","main","navigation","region"].includes(el.getAttribute("role"))
        ? el.getAttribute("role") : el.matches("nav,aside") ? "navigation" : el.matches("main") ? "main" : "panel";
      const region = crypto.randomUUID();
      const identity = paneIdentity(el);
      const box = [rect.left,rect.top,rect.width,rect.height].map(Math.round);
      panes.push({region, role, box, scrollable});
      regions.set(region, {element:el, valid:() => el.isConnected && !blocked(el) && visible(el) &&
        paneIdentity(el) === identity && hit(el,el.getBoundingClientRect(),bounds(el))});
    }

    // Keep adjacent inline fragments together, but never join separate rows.
    // Explicit message metadata wins over generic layout heuristics.
    let group, pieces = [], sender = [], time = [], buffered = 0;
    function flush() {
      if (!pieces.length) return;
      const raw = clean(pieces.join(""), 8192).normalize("NFC");
      pieces = [];
      buffered = 0;
      const author = clean(sender.join(" "),120), stamp = clean(time.join(" "),80);
      sender = []; time = [];
      if (!raw || sensitive.test(raw)) { if (raw) reasons.add("filtered"); return; }
      const match = query ? raw.toLowerCase().indexOf(query) : 0;
      if (match < 0) return;
      if (rows.length >= 150 || length >= 3999) { reasons.add("text_limit"); return; }
      const start = Math.max(0,match-80);
      const text = clean(raw.slice(start),4000-length);
      if (start || text.length < raw.length) reasons.add("partial_row");
      if (!text) return;
      rows.push({text, ...(author ? {sender:author} : {}), ...(stamp ? {time:stamp} : {})});
      length += text.length + 1;
    }
    function collect(node) {
      const el = node.parentElement;
      if (!el || !renderedText(node) || blocked(el)) return;
      const key = el.closest('[data-message-id],[role="listitem"],article,li,[role="row"]') ||
        el.closest("p,div,section,blockquote,pre,h1,h2,h3,h4,button") || el;
      if (key !== group) { flush(); group = key; }
      if (buffered >= 8192) { reasons.add("fragment_limit"); return; }
      let raw = node.data;
      if (viewport) {
        const clip = bounds(el);
        if (clip.left >= clip.right || clip.top >= clip.bottom) return;
        raw = viewportText(node,8192,clip,rect => hit(el,rect,clip,true));
      }
      if (raw.length > 8192-buffered) reasons.add("fragment_limit");
      raw = raw.slice(0,8192-buffered);
      if (!raw) return;
      if (el.closest("time,[data-timestamp]")) time.push(raw);
      if (el.closest("[data-sender],[itemprop=author],[rel=author]")) sender.push(raw);
      if (pieces.length && (el.closest("time,[data-timestamp],[data-sender],[itemprop=author],[rel=author]") ||
          el.previousElementSibling?.matches("time,[data-timestamp],[data-sender],[itemprop=author],[rel=author]"))) pieces.push(" ");
      pieces.push(raw);
      buffered += raw.length;
    }
    function inspectControl(node) {
      if (scoped || discovery || !node.matches('a[href],button,input,textarea,summary,[role="button"]')) return;
      if (viewport && !hit(node,node.getBoundingClientRect(),bounds(node))) return;
      const item = describe(node);
      if (!item || (query && !(item.label+" "+item.context).toLowerCase().includes(query))) return;
      const list = item.kind === "link" ? links : controls;
      if (list.length >= (list === links ? 140 : 100)) { reasons.add("control_limit"); return; }
      const ref = crypto.randomUUID();
      references.set(ref,{element:node,signature:item.signature});
      list.push({ref,kind:item.kind,label:item.label,...(item.context ? {context:item.context} : {})});
    }

    // Visit semantic conversation regions before sidebar previews. Use a
    // single traversal budget even when the preferred node is deep in the DOM.
    const priority = scoped ? null :
      root.querySelector('[role="log"]') || root.querySelector("main,[role=main]");
    const preferred = priority && priority !== root && !blocked(priority) && visible(priority) ? priority : null;
    const stack = [root];
    if (preferred) stack.push(preferred);
    while (stack.length && visited++ < 18000) {
      const node = stack.pop();
      if (node.nodeType === Node.TEXT_NODE) {
        if (!discovery && length < 4000) collect(node);
        else if (!discovery) reasons.add("text_limit");
        continue;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.matches('[hidden],[inert],[aria-hidden="true"]')) continue;
        if (node.matches("iframe")) frames++;
        if (node.matches("canvas")) canvases++;
        if (node.matches('textarea,[contenteditable]:not([contenteditable="false"])')) draftAreas++;
        if (node.getRootNode() === document) inspectControl(node);
        if (node.matches(skip)) continue;
        if (discovery) offer(node);
        if (node.shadowRoot) {
          shadows++;
          if (!guard(node.shadowRoot)) return fieldError();
          stack.push(node.shadowRoot);
        }
      }
      if (node.childNodes.length > 18000 - visited - stack.length) reasons.add("node_limit");
      for (let i = Math.min(node.childNodes.length,18000-visited-stack.length)-1; i >= 0; i--) {
        const child = node.childNodes[i];
        if (child !== preferred && child.nodeType !== Node.COMMENT_NODE) stack.push(child);
      }
    }
    if (stack.length) reasons.add("node_limit");
    flush();
    if (frames) reasons.add("embedded_document");
    if (canvases) reasons.add("canvas");
    const data = discovery ? {panes, frames, shadows, visited:Math.min(visited,18000)} :
      scoped ? {region:command.region, scope:"visible", pending} :
      {origin,title:clean(document.title,180),text:rows.map(row => row.text).join(" "),controls:[]};
    if (command.op === "diagnose") {
      data.regionCount = panes.length;
      data.draftAreas = draftAreas;
      data.canvases = canvases;
      data.pending = pending;
      data.scrollableRegions = panes.filter(pane => pane.scrollable).length;
      delete data.panes;
    } else if (scoped && command.op === "read_region") {
      data.text = rows.map(row => row.text).join("\n");
    } else if (scoped || (!discovery && preferred?.matches('[role="log"]'))) {
      data.messages = [];
    }
    if (!discovery && !scoped) {
      data.rowCount = rows.length;
      if (viewport) data.pending = pending;
    }
    let bytes = encoder.encode(JSON.stringify(data)).length + 512;
    const output = data.messages ? rows : [];
    for (const item of [...output,...controls,...links]) {
      bytes += 1 + encoder.encode(JSON.stringify(item)).length;
      if (bytes > 40*1024) {
        reasons.add("byte_limit");
        if (item.ref) references.delete(item.ref);
      } else if (item.ref) data.controls.push(item);
      else data.messages.push(item);
    }
    data.truncated = reasons.size > 0;
    data.reasons = [...reasons];
    if (current) {
      clearTimeout(current.expiry);
      current.references.clear();
      if (!scoped) current.regions?.clear();
    }
    const expiry = setTimeout(() => { references.clear(); regions.clear(); },120000);
    globalThis[stateKey] = {sessionKey,href:location.href,references,regions,expiry,expiresAt:Date.now()+120000};
    return {ok:true,data};
  }

  if (!current || current.sessionKey !== sessionKey || current.href !== location.href || Date.now() >= current.expiresAt) return fail("Read the shared tab again.");
  const entry = current.references.get(command.ref);
  const element = entry?.element;
  if (!element?.isConnected) return fail("Read the shared tab again.");
  const item = describe(element);
  if (!item || entry.signature !== item.signature) return fail("The target changed. Read the shared tab again.");
  if (!((command.op === "click" && item.kind !== "field") || (command.op === "fill" && item.kind === "field" &&
      typeof command.text === "string" && command.text.length >= 1 && command.text.length <= 32000 &&
      command.text.isWellFormed() && !/[\p{C}\p{Z}]/u.test(command.text.replace(/[ \n\u200c\u200d]/g, "")))))
    return fail("This control does not support that action.");
  if (command.op === "fill") {
    if (element instanceof HTMLInputElement && command.text.includes("\n"))
      return fail("This field accepts a single line. Choose a multiline text area.");
    if (element.maxLength >= 0 && command.text.length > element.maxLength)
      return fail("This site limits the field to " + element.maxLength + " UTF-16 units. No text was entered.");
  }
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
    if (!element.isConnected || element.value !== command.text)
      return fail("The site changed or replaced the field after input. Check the result before retrying.");
  } else if (item.kind === "link") {
    // An approved hyperlink follows its actual HTTPS address in the bound tab.
    // Page-provided click handlers do not run on this automatic path.
    location.assign(item.destination);
  } else {
    element.click();
  }
  return {ok:true,data:{status:"dispatched", action:command.op}};
}
