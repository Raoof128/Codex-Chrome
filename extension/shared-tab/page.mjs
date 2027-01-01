// Serialized by chrome.scripting.executeScript into the extension's isolated
// world. Page scripts cannot reach the reference map or pass code to this API.
export async function operatePage(origin, sessionKey, phase, command = {}, allowSignIn = false, background = false, effectToken = null) {
  // Playwright passes one argument for the disposable public reader.
  // The extension supplies the same fixed parameters as individual arguments.
  if (Array.isArray(origin)) [origin, sessionKey, phase, command] = origin;
  const fail = error => ({ok: false, error});
  const effects = sessionKey ? globalThis.__codexCompanionCursor : null;
  // A previous action may still be settling when a stop or capture arrives.
  // Arm before any asynchronous file lookup or editor verification.
  const draw = effectToken ? effects?.arm(effectToken) : null;
  if (command.op === "javascript" || command.signIn) effects?.clear();
  if (command.op === "screenshot" && effects?.clear()) {
    // Let the compositor present the clean page first. All capture guards
    // still run below, including after this bounded wait.
    await new Promise(resolve => {
      const timeout = setTimeout(resolve, 100);
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
    });
  }
  let attachment;
  if (phase === "apply" && command.op === "upload" && command.uploadToken) {
    // Receive the browser-backed File before inspecting the page. All origin,
    // visibility, form and reference checks below must run after this await.
    try {
      attachment = await chrome.runtime.sendMessage({uploadToken:command.uploadToken});
    } catch {
      return fail("File unavailable. Read the shared tab again.");
    }
    if (!(attachment instanceof File)) return fail("File unavailable. Read the shared tab again.");
  }
  // Only the service worker can opt a permitted automatic operation into
  // hidden-page access. Public readers and manual grants stay visible-only.
  const available = () => document.visibilityState === "visible" ||
    (document.visibilityState === "hidden" && (background === true || command.op === "group"));
  // A frame check before a screenshot returns only a verdict, never content.
  const frameCheck = phase === "frame" && command.op === "screenshot";
  if (!frameCheck && (window !== window.top || document.prerendering || !available() ||
      location.protocol !== "https:" || location.origin !== origin)) {
    return fail("Open the shared tab and try again.");
  }
  const viewport = phase === "viewport";
  const intersects = r => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  if ((viewport || phase === "read") && (!document.body || document.readyState === "loading")) {
    return fail("The shared tab is still loading. Read again in a moment.");
  }
  const loginAllowed = allowSignIn === true && !!sessionKey;
  const restricted = /\/(?:mfa|checkout|payment|payments|buy\/spc|gp\/buy|credentials|wallet|oauth|authorize)(?:\/|$)/i;
  const passwordRoute = /\/password(?:\/|$)/i.test(location.pathname);
  if (!document.body || restricted.test(location.pathname) || (passwordRoute && !loginAllowed)) {
    effects?.clear();
    return fail("This page is unavailable for sharing.");
  }

  const clean = (value, max) => String(value ?? "").slice(0, Math.max(512,max * 4)).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).toWellFormed();
  const sensitive = /password|passwd|passcode|one.time|verification.?code|credit.?card|card.?number|security.?code|payment|cvv|cvc|cc.number|cc.exp|\botp\b|secret.?key|access.?token/i;
  const purchase = /place (?:your )?order|buy now|proceed to checkout|pay now|confirm purchase|submit order|complete purchase/i;
  // Matched only against a field's own name, label and autocomplete tokens.
  // These lock one field, while a sensitive field above refuses the page.
  const identity = new RegExp("birth|\\bdob\\b|\\bbday|\\bpin\\b(?! (?:title|description|message|to|board|comment|post|it)\\b)|" +
    "\\bbsb\\b|\\biban\\b|\\bbic\\b|\\bswift\\b(?! (?:experience|skills?|version|language|developer)\\b)|\\bsort code|\\brouting (?:number|no)\\b|\\bbank\\b|\\baccount ?(?:number|num|no)\\b|\\bacct\\b|" +
    "\\bcard\\b|cardholder|\\bexpiry\\b|\\bexpiration (?:date|month|year)|passport|\\bssn\\b|\\bsocial (?:security|insurance)|" +
    "\\bnational (?:id|insurance|identity|identification|code)\\b|\\b(?:tax|vat|gst|identity|identification|id) (?:file|id|identification|payer|number|no|card|document)\\b|" +
    "taxpayer|\\b(?:tfn|itin|abn|nino)\\b|medicare|\\bdriv(?:er|ers|er s|ing) licen[cs]e|\\blicen[cs]e (?:number|no)\\b|maiden|\\bsecurity (?:question|answer)|" +
    "\\bcode\\b[^|]{0,20}\\b(?:sent|texted|emailed|received?)\\b|\\b(?:sent|received?)\\b[^|]{0,20}\\bcode\\b|\\bdigit code\\b|\\b[2m]fa\\b|\\btoken\\b(?! (?:name|label|description|limit|count)\\b)|" +
    "\\b(?:auth\\w*|confirm\\w*|log ?in|sign ?in|sms|access|security|activation|backup|recovery) code\\b|" +
    "کد ملی|شماره ملی|شناسنامه|رمز|گذرواژه|کد ت[اأ][یئ]ید|کد فعال|شماره کارت|کارت بانکی|شماره حساب|تولد|گذرنامه|پاسپورت|(?<!\\p{L})شبا(?!\\p{L})","iu");
  const lockedToken = /^(?:cc-|bday|one-time-code|new-password|current-password|username|transaction-|webauthn)/i;
  const editors = '[contenteditable]:not([contenteditable="false" i]),[role="textbox" i],[role="searchbox" i]';
  const excluded = 'script,style,noscript,template,svg,canvas,iframe,object,embed,pre,code,textarea,select,' + editors;
  const customControl = '[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=option],[role=switch],[role=checkbox],[role=radio],[role=combobox],[role=spinbutton],[role=slider],[role=link],[role=treeitem]';
  const entryFields = 'input:not([type=hidden i]),textarea,select,' + editors;
  const typedFormats = {date:"YYYY-MM-DD", time:"24-hour HH:MM", "datetime-local":"YYYY-MM-DDTHH:MM", month:"YYYY-MM",
    week:"YYYY-Www", color:"#rrggbb", number:"a plain number such as 12.5", range:"a number inside the slider's range",
    email:"an email address without extra spaces", url:"a web address without extra spaces", tel:"a single line"};
  // Treat snake case, camel case and Persian letter variants as the same words.
  const words = (...parts) => parts.filter(Boolean).join(" | ").replace(/([a-z])([A-Z])/g,"$1 $2")
    .replace(/ي/g,"ی").replace(/ك/g,"ک").replace(/[\s_\-.:/\\()[\]'’*#\u200c]+/g," ");
  // Any "otp" is a code field unless it only spans two ordinary words, as in
  // hotpicks or robotParts. Unknown combinations stay protected.
  const oneTime = value => /otp/.test(String(value).toLowerCase().replace(
    /(?:foot|hot|spot|robot|slot|plot|pilot|depot|root|boot|shot|pivot|pot|lot|dot)p(?:ick|art|rice|rint|ath|late|lay|oint|ress|ot|atch|age|os|roject|anel|rev|rod|lan|ack|ut)/g," "));
  const parentOf = el => el.parentElement || el.getRootNode().host;
  // Match across shadow boundaries, where closest() stops at the root.
  const within = (el, selector) => {
    for (let host = el; host; host = host.getRootNode().host) if (host.closest(selector)) return true;
    return false;
  };
  // Chrome holds CSS fades at their first frame while a tab is hidden, so a
  // field that is fading in stays at zero opacity until the user opens the tab.
  // Judge it by where the fade ends. Everything else at zero stays hidden.
  function fadingIn(element) {
    for (const {effect,playState} of element.getAnimations().reverse()) {
      const frames = effect?.getKeyframes?.().filter(frame => frame.opacity !== undefined);
      if (!frames?.length) continue;
      const {direction,endTime} = effect.getComputedTiming();
      return playState === "running" && Number.isFinite(endTime) && ["normal","reverse"].includes(direction) &&
        Number(frames.at(direction === "normal" ? -1 : 0).opacity) > 0;
    }
    return false;
  }
  function displayed(element) {
    if (element.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) return true;
    if (document.visibilityState !== "hidden" || !element.checkVisibility({checkVisibilityCSS:true})) return false;
    for (let el = element; el; el = el.assignedSlot || parentOf(el))
      if (getComputedStyle(el).opacity === "0" && !fadingIn(el)) return false;
    return true;
  }
  function visible(element) {
    if (!element.isConnected || within(element,'[hidden],[inert],[aria-hidden="true"]') ||
        !displayed(element) || !element.getClientRects().length) return false;
    let closed = element.closest("details:not([open])");
    while (closed) {
      if (!closed.querySelector(":scope > summary")?.contains(element)) return false;
      closed = closed.parentElement?.closest("details:not([open])");
    }
    return true;
  }
  // Styled checkboxes, radios and file pickers often hide the native input and
  // show its label. The label is then what the user sees and clicks.
  const toggle = 'input[type=checkbox i],input[type=radio i],input[type=file i]';
  function shown(element) {
    if (visible(element)) return element;
    if (!element.matches(toggle) || element.matches('[aria-hidden="true"]') || within(element,"[inert]")) return null;
    return Array.from(element.labels ?? []).find(visible) ?? null;
  }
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
  // Companion's own task display never counts as covering a control.
  function atPoint(root, x, y) {
    const hud = globalThis.__codexCompanionHud, top = root.elementFromPoint(x,y);
    return top && hud?.owns(top) ? root.elementsFromPoint(x,y).find(item => !hud.owns(item)) ?? null : top;
  }
  // document.elementFromPoint() stops at a shadow host. Continue inside open
  // roots, then accept only the control itself or a label that activates it.
  function owns(element, x, y) {
    let target = atPoint(document,x,y);
    while (target?.shadowRoot) {
      const inner = target.shadowRoot.elementFromPoint(x,y);
      if (!inner || inner === target) break;
      target = inner;
    }
    const parent = el => el.assignedSlot || parentOf(el);
    for (let el = target; el; el = parent(el)) if (el === element) return true;
    for (let el = target; el; el = parent(el)) {
      if (el instanceof HTMLLabelElement) return el.control === element;
      if (el.matches("a,button,input,select,textarea,summary")) return false;
    }
    return false;
  }
  // An icon can sit on the middle of a field without covering the field. Try a
  // few points along it and return one that really reaches the control.
  function contact(element, clipped = false) {
    for (const target of new Set([element,...(element.matches(toggle) ? element.labels ?? [] : [])])) {
      if (!visible(target)) continue;
      const rect = target.getBoundingClientRect();
      const clip = clipped ? bounds(target) : {left:0,top:0,right:innerWidth,bottom:innerHeight};
      const left = Math.max(rect.left,clip.left), right = Math.min(rect.right,clip.right);
      const top = Math.max(rect.top,clip.top), bottom = Math.min(rect.bottom,clip.bottom);
      if (left >= right || top >= bottom) continue;
      for (const part of [0.5,0.25,0.75,0.1,0.9]) {
        const x = left + (right-left)*part, y = (top+bottom)/2;
        if (owns(element,x,y)) return {x,y};
      }
    }
    return null;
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
    if (!node.parentElement || !visible(node.parentElement) ||
        getComputedStyle(node.parentElement).webkitTextSecurity !== "none") return false;
    const range = new Range();
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
  }
  const stateKey = "__codexSharedTab";
  const current = sessionKey === null ? undefined : globalThis[stateKey];
  const urlOf = address => {
    try { return new URL(address, location.href); } catch { return null; }
  };

  function visibleWords(root, limit) {
    // innerText on a container can include a textarea's initial value. Labels
    // are assembled from rendered text nodes without descending into fields.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const found = [];
    let length = 0;
    for (let count = 0, node; count < 80 && length < limit && (node = walker.nextNode()); count++) {
      const parent = node.parentElement;
      if (!parent || parent.closest(excluded + ",input") || !renderedText(node)) continue;
      const word = clean(node.textContent, limit - length);
      if (word) { found.push(word); length += word.length + 1; }
    }
    // A component's button or label can render text slotted by its host.
    const slots = root instanceof HTMLSlotElement ? [root] : root.getElementsByTagName("slot");
    for (let i = 0; i < Math.min(slots.length,8) && length < limit; i++) {
      for (const node of slots[i].assignedNodes().slice(0,20)) {
        const word = node.nodeType === Node.TEXT_NODE ? (renderedText(node) ? clean(node.textContent,limit) : "") :
          node instanceof Element && !node.matches(excluded + ",input") ? visibleWords(node,limit) : "";
        if (word && length < limit) { found.push(word); length += word.length + 1; }
      }
    }
    return clean(found.join(" "),limit);
  }

  function labelledBy(element, attribute = "aria-labelledby") {
    const ids = element.getAttribute(attribute);
    if (!ids) return "";
    const root = element.getRootNode();
    return clean(ids.slice(0,512).trim().split(/\s+/).slice(0,4).map(id => {
      const label = root.getElementById(id);
      return label && visible(label) ? visibleWords(label,140) : "";
    }).join(" "),140);
  }
  function labelNodes(element) {
    const ids = (element.getAttribute("aria-labelledby") ?? "").slice(0,512).trim().split(/\s+/).slice(0,4);
    const root = element.getRootNode();
    return [...Array.from(element.labels ?? []).slice(0,3),...ids.map(id => id && root.getElementById(id))].filter(Boolean);
  }
  // Components such as <x-field label="Name"> keep the label on the host. Use it
  // only when the root holds one field, so a label cannot name its neighbour.
  function hostLabel(element) {
    for (let node = element, depth = 0; depth < 4; depth++) {
      const root = node.getRootNode(), host = root.host;
      if (!host || root.querySelectorAll(entryFields).length > 1) return "";
      const id = host.id && Array.from(host.getRootNode().querySelectorAll("label")).slice(0,200).find(label => label.htmlFor === host.id);
      const wrapper = id || host.closest("label");
      const label = host.getAttribute("label") || host.getAttribute("aria-label") || (wrapper && visible(wrapper) && visibleWords(wrapper,140)) ||
        labelledBy(host) || host.getAttribute("placeholder");
      if (label) return label;
      node = host;
    }
    return "";
  }
  // Text near a field can explain it instead of naming it, as in "We'll text you
  // a code". Skip such notes, and any note on a field that says phone or email.
  const note = /\b(?:never|not|don|won|will|ll)\b|نمی|هرگز|خواه|ارسال می/i;
  const contactName = /\b(?:phone|mobile|cell|telephone|e ?mail)\b|موبایل|تلفن|ایمیل/i;
  // Collect every text that names a field, shown or hidden. The caption is only
  // the first of these, so a harmless placeholder could hide "Card number". Use
  // the result to lock a private field and never return it.
  function allNames(element) {
    const nodes = labelNodes(element);
    const names = [...nodes.map(node => visible(node) ? visibleWords(node,140) : clean(node.textContent,140)),
      ...["aria-label","placeholder","title","aria-placeholder","data-placeholder"].map(key => clean(element.getAttribute(key),140)),
      clean(hostLabel(element),140)];
    if (!contactName.test(words(...names))) {
      const beside = nodes.some(visible) ? null : nearby(element);
      names.push(...[labelledBy(element,"aria-describedby"),beside?.weak ? "" : beside?.text]
        .filter(text => text && text.length <= 80 && !note.test(words(text))));
    }
    return names.filter(Boolean).join(" | ");
  }
  function caption(element) {
    // The content of an editor or a value widget is the user's data, not a name.
    const entry = element.matches("input,textarea,select," + editors);
    const value = entry || element.matches("[role=combobox i],[role=spinbutton i],[role=slider i]");
    const button = element instanceof HTMLInputElement && {submit:"Submit",reset:"Reset",image:"Submit",button:""}[element.type];
    const icon = !entry && element.querySelector("img[alt],svg[aria-label],[role=img][aria-label]");
    return clean(element.getAttribute("aria-label") ||
      (element.labels && Array.from(element.labels).slice(0, 3).map(label => visibleWords(label, 140)).join(" ").trim()) ||
      (typeof button === "string" ? (element.type === "image" ? element.alt : element.value) || button : "") ||
      (element.tagName === "INPUT" || element.tagName === "TEXTAREA" ? element.placeholder : value ? "" : visibleWords(element, 140)) ||
      labelledBy(element) || element.getAttribute("title") || element.getAttribute("data-tooltip") ||
      element.getAttribute("aria-placeholder") || element.getAttribute("data-placeholder") ||
      (element.matches(editors) && element.querySelector("[data-placeholder]")?.getAttribute("data-placeholder")) ||
      (icon && (icon.getAttribute("alt") || icon.getAttribute("aria-label"))) ||
      (!entry && element.querySelector("svg title")?.textContent) || (value && hostLabel(element)) || "", 140);
  }
  // Many forms place plain text beside a field without connecting the two.
  // Stop at another field or a section edge instead of borrowing its label. A
  // paragraph at that edge may only introduce the page, so it counts as weak.
  function nearby(element) {
    const edge = "body,form,fieldset,section,article,main,dialog,table,ul,ol";
    const holds = node => node instanceof Element && (node.matches(entryFields) || node.querySelector(entryFields));
    const read = node => {
      const text = node.nodeType === Node.TEXT_NODE ? (renderedText(node) ? clean(node.textContent,100) : "") :
        node instanceof Element && !node.matches("a,button,h1,h2,nav,header,footer,[role=button]," + excluded) ? visibleWords(node,100) : "";
      return text.length <= 80 && /\p{L}{2}/u.test(text) ? text : "";
    };
    const scan = (node, step) => {
      for (let i = 0, next = node[step]; next && i < 8 && !holds(next); i++, next = next[step]) {
        const text = read(next);
        if (text) return {text,weak:next instanceof Element && !next.matches("span,b,strong,em,small,label,legend,dt") &&
          Boolean(next.parentElement?.matches(edge))};
      }
      return null;
    };
    let box = element;
    for (let depth = 0; depth < 5; depth++) {
      const found = (element.matches("[type=checkbox i],[type=radio i]") && scan(box,"nextSibling")) || scan(box,"previousSibling");
      if (found) return found;
      const parent = box.parentNode;
      if (parent instanceof ShadowRoot) {
        if (parent.querySelectorAll(entryFields).length > 1) return null;
        box = parent.host;
        continue;
      }
      if (!(parent instanceof Element) || parent.matches(edge)) return null;
      if (parent.matches("td,th")) {
        const row = parent.parentElement, table = parent.closest("table");
        const head = table?.tHead?.rows[0] ?? table?.rows[0];
        const column = head && head !== row ? head.cells[parent.cellIndex] : null;
        const names = [row.cells?.[0],column?.matches("th") ? column : null].filter(cell => cell && cell !== parent && !holds(cell));
        return {text:clean(names.map(cell => visibleWords(cell,70)).join(" "),140),weak:false};
      }
      box = parent;
    }
    return null;
  }
  function nameOf(element) {
    const label = caption(element);
    if (label || !element.matches(entryFields + ",[role=combobox i],[role=spinbutton i],[role=slider i]")) return {label,inferred:false};
    const beside = nearby(element);
    let inferred = (!beside?.weak && beside?.text) || labelledBy(element,"aria-describedby");
    if (!inferred && element.matches("[role=combobox i]")) inferred = visibleWords(element,140);
    for (const name of inferred ? [] : [element.name,element.id]) {
      const text = typeof name === "string" ? words(name).trim() : "";
      if (text.length <= 60 && /^[a-z]{2,}(?: [a-z]{2,}){0,5}$/i.test(text) && !/^(?:input|text|field|value|data|item|content)$/i.test(text)) {
        inferred = text;
        break;
      }
    }
    // Do not guess when the page names the field with text it does not show.
    if (!labelNodes(element).some(node => !visible(node) && clean(node.textContent,140))) inferred ||= beside?.text ?? "";
    return {label:clean(inferred,140),inferred:Boolean(inferred)};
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

  // Return the words that mark a field as private, or an empty string. The
  // caller reports those words instead of a label that could carry page data.
  function privateWords(element, shownLabel) {
    const attributes = [element.name,element.id,element.autocomplete];
    const label = [shownLabel,element.matches(entryFields) && allNames(element)].filter(Boolean).join(" | ");
    const found = sensitive.exec([...attributes,label].join(" "))?.[0];
    if (found) return found;
    if (oneTime([...attributes,label].join(" "))) return "one-time code";
    if (String(element.autocomplete ?? "").split(/\s+/).some(token => lockedToken.test(token))) return "private field";
    if (/\busername\b/i.test(attributes.join(" ")) || /\buser ?name\b|(?:^|\| )(?:user ?id|login)(?:$| \|)/i.test(label)) return "username";
    const numeric = /^(?:numeric|tel|decimal)$/i.test(element.getAttribute("inputmode") ?? "") || ["tel","number"].includes(element.type);
    if (/(?:^|\| )(?:enter )?(?:the |your )?code(?:$| \|)/i.test(label) || (element.maxLength === 1 &&
        (numeric || element.getRootNode().querySelectorAll('input[maxlength="1"]').length >= 4))) return "one-time code";
    const kind = identity.exec(words(...attributes,label))?.[0].trim() ?? "";
    // The words between "code" and "sent" can be the code itself.
    return /\d{3}|\bcode\b.*\b(?:sent|texted|emailed|received?)\b|\b(?:sent|received?)\b.*\bcode\b/i.test(kind) ? "one-time code" : kind;
  }
  // An editor is empty when it holds no text and nothing the user inserted.
  // Known placeholder nodes are part of the editor, not a draft.
  const placeholders = '[data-slate-placeholder],.ql-placeholder,[class*="placeholder" i][contenteditable="false" i]';
  function emptyEditor(element) {
    if (Array.from(element.querySelectorAll('img:not(.ProseMirror-separator),picture,video,audio,canvas,svg,iframe,object,embed,table,hr,input,textarea,select,button'))
      .some(node => !node.closest(placeholders))) return false;
    const walker = document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    for (let count = 0, node; (node = walker.nextNode());) {
      if (++count > 2000) return false;
      if (/[^\s\u200b-\u200d\u2060\ufeff]/.test(node.data) && !node.parentElement.closest(placeholders)) return false;
    }
    return true;
  }

  // innerText inserts extra breaks between paragraphs and collapses spaces.
  // Compare the logical lines directly, keeping the draft inside this page.
  function editorMatches(element, expected) {
    if (typeof expected !== "string" || !element.isContentEditable || !displayed(element)) return false;
    let offset = 0, remaining = 64000;
    function consume(part) {
      // Chrome can encode each leading or trailing space as a nonbreaking space.
      if (part.length > expected.length - offset || !expected.startsWith(part.replace(/\u00a0/g," "),offset)) return false;
      offset += part.length;
      return true;
    }
    function contents(parent, depth) {
      if (depth > 64) return false;
      let seen = false, previousBlock = false;
      for (let node = parent.firstChild; node; node = node.nextSibling) {
        if (--remaining < 0) return false;
        if (node.nodeType === Node.COMMENT_NODE || (node.nodeType === Node.TEXT_NODE && !node.length)) continue;
        const block = node.nodeType === Node.ELEMENT_NODE &&
          (node.matches("div,p") || getComputedStyle(node).display === "block");
        if (seen && (block || previousBlock) && !consume("\n")) return false;
        if (node.nodeType === Node.TEXT_NODE) {
          if (!consume(node.data)) return false;
        } else if (node.nodeType !== Node.ELEMENT_NODE || !displayed(node)) {
          return false;
        } else if (node.localName === "br") {
          // An otherwise empty block has one caret placeholder, not a second break.
          const placeholder = parent !== element && parent.matches("div,p") && parent.childNodes.length === 1;
          if (!placeholder && !consume("\n")) return false;
        } else if (node.matches("img,picture,video,audio,canvas,svg,iframe,object,embed,table,hr,input,textarea,select,button") ||
            !contents(node,depth+1)) return false;
        seen = true;
        previousBlock = block;
      }
      return true;
    }
    return contents(element,0) && offset === expected.length;
  }

  // Accept only cosmetic digit grouping. Keep every sign and decimal mark,
  // including punctuation whose meaning depends on the site's locale.
  function sameFormattedValue(element, expected) {
    if (!(element instanceof HTMLInputElement) || typeof expected !== "string" || element.value.length > 64000) return false;
    const mode = element.inputMode;
    const phone = mode === "tel" || (element.type === "tel" && !["numeric","decimal"].includes(mode));
    if (!phone && !["numeric","decimal"].includes(mode)) return false;
    const compact = value => phone ?
      value.replace(/[ \u00a0\u202f]/g,"").replace(/\((\p{Nd}+)\)/gu,"$1").replace(/(?<=\p{Nd})-(?=\p{Nd})/gu,"") :
      value.replace(/(?<=\p{Nd})[ \u00a0\u202f](?=\p{Nd})/gu,"");
    const value = compact(expected);
    const shape = phone ? /^\+?\p{Nd}+$/u : /^[+\-−]?\p{Nd}+(?:[.,٫]\p{Nd}+)?$/u;
    return shape.test(value) && compact(element.value) === value;
  }

  // Explain a control that is visible but cannot be used. Without a reason, a
  // caller cannot tell a locked or read-only field from a missing one.
  // An unusable address is null and counts as leaving the site. A script action
  // stays in this document, like any other page handler.
  const formAddress = raw => {
    try { return raw ? new URL(raw,document.baseURI) : new URL(location.href); } catch { return null; }
  };
  const leavesSite = url => url?.protocol !== "javascript:" &&
    (!url || url.origin !== origin || url.protocol !== "https:" || Boolean(url.username || url.password));
  // A query also finds linked and image buttons, which form.elements can miss
  // or a control named "elements" can hide. Kept for one synchronous pass only.
  let overrideButtons;
  function submitOverrides(form, root) {
    if (!overrideButtons) {
      overrideButtons = new Map();
      queueMicrotask(() => { overrideButtons = undefined; });
    }
    if (!overrideButtons.has(root)) overrideButtons.set(root,Array.from(root.querySelectorAll("button[formaction],input[formaction]"))
      .filter(button => ["submit","image"].includes(button.type)));
    return overrideButtons.get(root).filter(button => button.form === form).map(button => formAddress(button.getAttribute("formaction")));
  }
  const mixedToggle = element => element.indeterminate === true || element.matches('[aria-checked="mixed" i]');
  function assess(element) {
    if (!(element instanceof HTMLElement) || element instanceof HTMLLabelElement || !shown(element)) return null;
    const native = element.matches("input,textarea,select");
    const editor = !native && element.matches(editors);
    if (element.parentElement?.closest(editors) || (!editor && element.closest('[contenteditable]:not([contenteditable="false" i])'))) return null;
    // A click on a nested role can activate an enclosing link, disclosure,
    // submitter or label. Only review the actual native control, including a
    // labelled input. Recheck the composed ancestry even after preparation.
    for (let owner = element.assignedSlot || element.parentElement || element.getRootNode().host; owner;
      owner = owner.assignedSlot || parentOf(owner)) {
      if (owner.matches("a,button,summary,[inert]," + editors) ||
          (owner instanceof HTMLLabelElement && owner.control && owner.control !== element && !owner.control.shadowRoot)) return null;
    }

    const type = element instanceof HTMLInputElement ? element.type : "";
    const readonly = element.readOnly === true || element.matches('[aria-readonly="true" i]');
    // Date and list pickers often keep a read-only input that opens on click.
    const picker = readonly && type && element.matches('[role=combobox i],[aria-haspopup]:not([aria-haspopup="false" i])');
    let kind = "button";
    if (editor) kind = "editor";
    else if (element instanceof HTMLAnchorElement && element.hasAttribute("href")) kind = element.hasAttribute("download") ? "download" : "link";
    else if (element instanceof HTMLTextAreaElement || ["search","text"].includes(type) || Object.hasOwn(typedFormats,type))
      kind = picker ? "button" : "field";
    else if (type === "file") kind = "upload";
    else if (["checkbox","radio"].includes(type)) kind = type;
    else if (element instanceof HTMLSelectElement) kind = "select";
    else if (!(element instanceof HTMLButtonElement || ["submit","button","reset","image"].includes(type) ||
               (!element.matches("input,option") && element.matches("summary," + customControl)))) return null;

    const {label,inferred} = nameOf(element);
    const block = (reason, name = label) => ({blocked:{kind,...(name ? {label:name} : {}),reason}});
    const entry = ["field","select","editor"].includes(kind) || picker;
    const secret = entry ? privateWords(element,label) :
      sensitive.exec(label)?.[0] ?? (["upload","checkbox","radio"].includes(kind) ? sensitive.exec(element.name + " " + element.id)?.[0] : "");
    // Never repeat a sensitive label. It can hold the code or number itself.
    const plain = label.length <= 40 && /^[\p{L}\p{M}' ’?*():/&-]+$/u.test(label) && !/\S{16}/.test(label);
    if (secret) return block("protected",entry && plain && !/code/i.test(secret) && !sensitive.test(label) ? label : clean(secret.toLowerCase(),40));
    if (purchase.test(label)) return block("purchase",plain ? label : purchase.exec(label)[0]);
    if (!label) return native || editor ? block("unlabelled") : null;
    if (element.matches(":disabled") || within(element,'[aria-disabled="true" i]')) return block("disabled");

    // A partially selected group cannot be represented by a boolean.
    // Re-evaluate these flags during preparation and again before dispatch.
    const toggle = ["checkbox","radio"].includes(kind) || element.matches('[role="checkbox" i],[role="radio" i],[role="switch" i]');
    if (readonly && (toggle || kind === "select")) return block("readonly");
    if (toggle && mixedToggle(element)) return block("unsupported");

    let destination = "", choices, selection;
    if (kind === "link" || kind === "download") {
      // A base target also affects links with no explicit target.
      const target = element.target || document.querySelector("base[target]")?.target || "_self";
      const url = urlOf(element.href);
      if (!url || url.protocol !== "https:" || url.origin !== origin || url.username || url.password) return block("external_link");
      if (!["_self","_top"].includes(target.toLowerCase())) return block("new_window");
      destination = url.href;
    } else if (kind === "field" || kind === "editor") {
      if (readonly) return block("readonly");
      if (editor && !element.isContentEditable) return block("unsupported");
      if (editor && !emptyEditor(element)) return block("has_content");
    } else if (kind === "upload") {
      if (element.webkitdirectory) return block("unsupported");
    } else if (kind === "select") {
      if (element.multiple || element.options.length > 2000) return block("unsupported");
      selection = Array.from(element.options, option => [
        clean(option.label,140), option.value, option.matches(":disabled") || option.label.length > 140 || option.value.length > 512 || Boolean(option.closest("[hidden]"))
      ]);
      choices = selection.filter(([name,,disabled]) => name && !disabled && !sensitive.test(name)).map(([name]) => name);
    } else if (["checkbox","radio"].includes(type)) selection = element.checked;

    // Never turn a submit button into a cross-origin or new-window form action.
    // Entering text does not submit, so its fields stay available for review.
    const form = element.form ?? (editor ? element.closest("form") : null);
    let action = "", method = "", recipient = "";
    if (form) {
      // Named controls can mask form.action, form.target and even getAttribute.
      const attr = key => Element.prototype.getAttribute.call(form,key);
      const submits = ["submit","image"].includes(element.type);
      const target = (element.getAttribute("formtarget") || attr("target") || document.querySelector("base[target]")?.target || "_self").toLowerCase();
      if (submits && !["_self","_top"].includes(target)) return block("new_window");
      // Browsers only honour formaction on a submit button. On any other control
      // it means nothing, and trusting it would hide where the form really goes.
      const raw = (submits ? element.getAttribute("formaction") : null) ?? attr("action");
      const url = formAddress(raw);
      // Everything else in the form is sent by whichever button is used.
      const outside = [url, ...(submits ? [] : submitOverrides(form,element.getRootNode()))].find(leavesSite);
      if (outside !== undefined) {
        // A page can upload or send a chosen file without a submit button.
        if (submits || kind === "upload") return block("external_form");
        recipient = outside && /^https?:$/.test(outside.protocol) ? outside.origin : "another destination";
      }
      action = url?.href ?? raw;
      method = attr("method");
    }
    const group = element.closest('article,[role=listitem],li,[data-component-type="s-search-result"]');
    const heading = group?.querySelector("h1,h2,h3,h4");
    let context = heading ? visibleWords(heading, 140) : "";
    let shopping = "";
    if (/add.{0,18}(?:cart|basket)/i.test(label)) {
      const item = shoppingContext(element, group);
      if (!item) return block("unclear_item");
      shopping = item.signature;
      context = item.summary;
    }
    if (recipient) context = [context,"This form submits to " + recipient].filter(Boolean).join(" · ");
    const submitValue = element.type === "submit" ? element.value : "";
    const state = {};
    if (element.matches(customControl)) state.role = element.getAttribute("role");
    for (const key of ["expanded","selected","pressed","checked"]) {
      const value = element.getAttribute("aria-" + key);
      if (value === "true" || value === "false") state[key] = value === "true";
      else if (value === "mixed" && ["pressed","checked"].includes(key)) state[key] = value;
    }
    const signature = JSON.stringify([kind,label,context,shopping,destination,action,selection,element.selectedIndex,element.id,element.name,element.type,submitValue,element.getAttribute("formmethod"),method,state,element.getAttribute("aria-controls")]);
    // Report only that a field has a value, never the value itself.
    // A site's chooser button is a search hint only. Never infer an upload
    // grant from its text or bind it to a neighbouring hidden input.
    const pickerButton = kind === "button" && (
      /^(select|choose|browse)( (a |an )?(files?|photos?|videos?|images?))? from (your )?(computer|device)$/i.test(label) ||
      /^(select|choose|browse|attach|upload) (a |an )?(files?|photos?|videos?|images?)(…|[.]{3})?$/i.test(label) ||
      /^(upload|attach|انتخاب فایل)$/i.test(label));
    const details = {
      ...(kind === "link" ? {activation:"navigate",
        ...(destination.split("#",1)[0] === location.href.split("#",1)[0] ? {sameDocument:true} : {})} : {}),
      ...(pickerButton ? {uploadHint:"picker_button"} : {}),
      ...(kind === "field" && !["","search","text"].includes(type) ? {type} : {}),
      ...(inferred ? {inferredLabel:true} : {}),
      ...(entry && (element.required === true || element.matches('[aria-required="true" i]')) ? {required:true} : {}),
      ...(kind === "field" && !["range","color"].includes(type) && element.value ? {filled:true} : {}),
      ...(recipient ? {submitsTo:recipient} : {})};
    return {item:{kind,label,context,destination,signature,choices,selection,state,details,recipient}};
  }
  const describe = element => assess(element)?.item ?? null;
  // Only compare segment values inside the document. Never return them to the client.
  const spinValue = element => {
    if (!(element instanceof HTMLInputElement) || !["text","number","tel"].includes(element.type)) return NaN;
    const value = element.value;
    return /^[0-9]{1,2}$/.test(value) && Number(value) <= 59 ? Number(value) : NaN;
  };

  // A pane grant only lives in the isolated world of this document. The caller
  // supplies a random reference, never a selector or executable expression.
  const stale = () => fail("The pane changed. Run tab_regions again.");
  if (viewport && (current?.sessionKey !== sessionKey || current.href !== location.href ||
      Date.now() >= current.expiresAt)) return stale();
  // Name the kind of protected field from a fixed vocabulary, so the user can
  // find what stopped the read. Never return its label or attributes.
  function protection(el) {
    if (!el.matches("input,textarea") || !visible(el)) return "";
    if (el.type === "password") return "password";
    if (oneTime([el.name,el.id,el.autocomplete].join(" "))) return "one-time code";
    const found = sensitive.exec([el.id,el.name,el.autocomplete,el.getAttribute("aria-label")].join(" "))?.[0];
    return !found ? "" : /^pass/i.test(found) ? "password" : /one.time|verification|otp/i.test(found) ? "one-time code" :
      /secret|token/i.test(found) ? "secret" : "payment";
  }
  const protectedField = el => protection(el) !== "";
  function risk(container) {
    const fields = container.querySelectorAll("input,textarea");
    if (fields.length > 2000) return "too many fields to check";
    for (const field of fields) {
      const found = protection(field);
      if (found) return found;
    }
    return "";
  }
  function roots() {
    const found = [document];
    for (let i = 0; i < found.length; i++)
      for (const el of found[i].querySelectorAll("*")) if (el.shadowRoot) found.push(el.shadowRoot);
    return found;
  }
  // A sign-in or payment component can render inside any open shadow root.
  function pageRisk() {
    for (const root of roots()) {
      const found = risk(root);
      if (found) return found;
    }
    return "";
  }
  const guard = container => !(container ? risk(container) : pageRisk());
  // Text and metadata reads also pin a document in the worker. Let a later
  // scroll use that pin without retaining any page text or granting controls.
  function rememberRead(references = new Map(), regions = new Map()) {
    if (current) {
      clearTimeout(current.expiry);
      delete current.canScroll;
      current.references.clear();
      if (current.regions !== regions) current.regions?.clear();
    }
    const expiry = setTimeout(() => { references.clear(); regions.clear(); },120000);
    globalThis[stateKey] = {sessionKey,href:location.href,references,regions,expiry,expiresAt:Date.now()+120000,
      canScroll:() => guard()};
  }
  const fieldError = found => fail("This page contains a protected field" + (found ? " (" + found + ")." : "."));
  // Only the worker chooses sign-in mode. Return a fixed vocabulary even if
  // labels, error messages or headings contain account data or echoed input.
  const signInRoute = passwordRoute || /\/(?:log[-_]?in|sign[-_]?in|signon)(?:[./]|$)/i.test(location.pathname);
  const visibleInput = selector => Array.prototype.some.call(document.querySelectorAll(selector), visible);
  const hasPassword = loginAllowed && visibleInput('input[type="password" i]');
  const hasUsername = loginAllowed && visibleInput('input[autocomplete~="username" i]');
  const verification = loginAllowed && visibleInput('input[autocomplete~="one-time-code" i]');
  if (signInRoute && !loginAllowed) {
    effects?.clear();
    return fail("This page is unavailable for sharing.");
  }
  if (signInRoute || hasPassword || hasUsername || verification || command.signIn !== undefined) {
    effects?.clear();
    if (!loginAllowed || !["read","prepare","apply"].includes(phase)) return fieldError();
    const changed = () => fail("Check the sign-in page and read the selected tab again.");
    const attr = (element, key) => Element.prototype.getAttribute.call(element,key) ?? "";
    const blocked = /(?:new[-_ ]?pass|reset|confirm|register|sign[-_ ]?up|one[-_ ]?time|otp|passcode|verification|captcha|card|cc-|cvv|cvc|payment|security[-_ ]?code|\bpin\b)/i;
    function loginFields() {
      const fields = document.querySelectorAll("input,textarea");
      if (fields.length > 2000 || blocked.test(location.pathname)) return [];
      let password, username;
      for (const el of fields) {
        if (!visible(el)) continue;
        const semantics = [el.name,el.id,el.autocomplete,attr(el,"aria-label"),el.placeholder].join(" ");
        if (blocked.test(semantics)) return [];
        if (el.type === "password") {
          if (password || (el.autocomplete && !/^(on|off|current-password)( webauthn)?$/i.test(el.autocomplete))) return [];
          password = el;
        } else if (protectedField(el)) return [];
        else if (["email","text","tel"].includes(el.type) &&
            (el.type === "email" || /username|e-?mail|^user\b|\blogin\b/i.test(semantics))) {
          if (username) return [];
          username = el;
        }
      }
      const form = (password ?? username)?.form;
      if (username && username.form !== form) return [];
      // A password route may be a password change. Require an explicit current
      // password marker there, even when the form contains just one field.
      if (passwordRoute && !password?.matches('[autocomplete~="current-password" i]')) return [];
      if (!form) {
        // A site can use JS-only inputs. Chrome may still offer suggestions.
        return [username,password].filter(el => el && el.matches(
          'input[autocomplete~="username" i],input[autocomplete~="current-password" i]') &&
          !el.matches(":disabled,[readonly],[aria-readonly=true i]") && !el.closest("[aria-disabled=true i]")).map(element => ({
            element,form:null,kind:element === password ? "password" : "username",post:false,
            signature:JSON.stringify([element.type,element.name,element.id,element.autocomplete]),
          }));
      }
      // Use native attributes to avoid form properties shadowed by named inputs.
      let url;
      try {
        const action = attr(form,"action");
        url = action ? new URL(action,document.baseURI) : new URL(location.href);
      } catch { return []; }
      if (url.origin !== origin || url.protocol !== "https:" || url.username || url.password ||
          blocked.test(url.pathname) || restricted.test(url.pathname) ||
          !/^(?:_self)?$/i.test(attr(form,"target")) || document.querySelector("base[target]") ||
          document.querySelector("[formaction],[formtarget],[formmethod]")) return [];
      const post = /^post$/i.test(attr(form,"method"));
      const result = [];
      for (const element of [username,password]) {
        if (!element || element.matches(":disabled,[readonly],[aria-readonly=true i]") || element.closest("[aria-disabled=true i]")) continue;
        const kind = element === password ? "password" : "username";
        const signature = JSON.stringify([url.href,post,element.type,element.name,element.id,element.autocomplete]);
        result.push({element,form,kind,signature,post});
      }
      return result;
    }

    if (phase === "read") {
      if (!["read","page","diagnose","text"].includes(command.op) || command.region) return fieldError();
      const references = new Map(), controls = [];
      const fields = loginFields();
      const step = verification ? "verification" : fields.length ? (hasPassword ? "password" : "username") : "handoff";
      // Report only known navigation choices, never account names or arbitrary
      // page instructions. Sites may present alternatives before any input.
      const options = new Set();
      if (command.op !== "diagnose") {
        const links = document.querySelectorAll('a,button,[role="button"],input[type=submit]');
        for (let i=0; i<Math.min(links.length,100); i++) {
          if (!visible(links[i])) continue;
          const label = caption(links[i]);
          if (/^sign[ -]?in$|^log[ -]?in$/i.test(label)) options.add("sign_in");
          if (/^(continue|next)$/i.test(label)) options.add("continue");
          if (/\bpasskey\b/i.test(label)) options.add("passkey");
          if (/forgot (your )?password|reset password/i.test(label)) options.add("recovery");
          if (/^(?:sign in|continue|log in) with (?:google|apple|microsoft)$/i.test(label))
            options.add(label.split(" ").at(-1).toLowerCase());
        }
      }
      if (["read","page"].includes(command.op)) {
        for (const field of fields) {
          const ref = crypto.randomUUID();
          references.set(ref,field);
          controls.push({ref,kind:field.kind,label:field.kind === "password" ? "Current password" : "Username",
            autofilled:field.element.matches(":autofill"),canType:field.post && !field.element.matches(":autofill")});
        }
      }
      clearTimeout(current?.expiry);
      current?.references.clear();
      current?.regions?.clear();
      const expiry = setTimeout(() => references.clear(),120000);
      globalThis[stateKey] = {signIn:true,sessionKey,href:location.href,references,regions:new Map(),expiry,expiresAt:Date.now()+120000};
      return {ok:true,data:{origin,signIn:{step,options:[...options]},controls,truncated:true,reasons:["sign_in"],
        ...(command.op === "diagnose" ? {} : {text:"Sign in"})}};
    }

    if (command.op !== "fill" || command.origin !== origin || !current?.signIn ||
        current.sessionKey !== sessionKey || current.href !== location.href || Date.now() >= current.expiresAt)
      return changed();
    const entry = current.references.get(command.ref);
    if (!entry) return changed();
    const {element,form,signature,kind,post} = entry;
    const chrome = command.signIn === "chrome";
    function valid() {
      if (current.href !== location.href || document.visibilityState !== "visible" ||
          !loginFields().some(item => item.element === element && item.form === form && item.signature === signature)) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 &&
        atPoint(document,rect.x+rect.width/2,rect.y+rect.height/2) === element &&
        (chrome ? command.text === undefined :
          command.signIn === kind && post && !element.matches(":autofill") &&
          ((phase === "prepare" && command.text === undefined) || (
          typeof command.text === "string" && command.text.length > 0 && command.text.length <= 1024 &&
          command.text.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(command.text) &&
          (element.maxLength < 0 || command.text.length <= element.maxLength))));
    }
    if (!valid()) return changed();
    if (phase === "prepare") return {ok:true,data:{signIn:true,kind}};
    current.references.clear();
    element.focus({preventScroll:true});
    // Focus handlers can synchronously replace a field or change its form.
    if (!valid() || document.activeElement !== element) return changed();
    if (chrome) return {ok:true,data:{focused:true,autofilled:element.matches(":autofill")}};
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
    setter.call(element,command.text);
    element.dispatchEvent(new Event("input",{bubbles:true,composed:true}));
    // Detect a missing required value, a placeholder returning or replacement
    // during input and change handlers without reading the credential back.
    const accepted = () => valid() && !element.validity.valueMissing && !element.matches(":placeholder-shown");
    if (accepted()) element.dispatchEvent(new Event("change",{bubbles:true}));
    if (!accepted()) return fail("The sign-in field changed during entry. Check the result. Do not retry.");
    return {ok:true,data:{entered:true}};
  }
  // Recheck even for a prepared action. A sign-in overlay can appear during review.
  const found = pageRisk();
  if (found) {
    effects?.clear();
    return fieldError(found);
  }

  if (command.op === "javascript") {
    // Parse an explicit read-only subset. The caller cannot supply executable
    // source, read arbitrary input values or reach page storage.
    const expression = command.expression.trim();
    const basic = new Map([["document.title",clean(document.title,180)],["location.origin",location.origin],
      ["innerWidth",innerWidth],["innerHeight",innerHeight]]);
    const match = /^document\.(querySelectorAll|querySelector)\((["'])([a-zA-Z0-9_#. >-]{1,180})\2\)\.(length|getBoundingClientRect\(\))$/.exec(expression);
    if (!basic.has(expression) && (!match || (match[1] === "querySelectorAll") !== (match[4] === "length")))
      return fail("Use a supported read-only expression with a simple selector.");
    if (phase === "prepare") return {ok:true,data:{label:expression}};
    if (phase !== "apply") return fail("Review the expression first.");
    if (basic.has(expression)) return {ok:true,data:{value:basic.get(expression)}};
    try {
      const value = match[4] === "length" ? document.querySelectorAll(match[3]).length :
        document.querySelector(match[3])?.getBoundingClientRect().toJSON() ?? null;
      return {ok:true,data:{value}};
    } catch { return fail("Invalid selector."); }
  }
  // Read-only checks for trusted input and other added tools. Nothing here may
  // focus, scroll or change the page. A sign-in page never reaches this point.
  if (phase === "probe") {
    if (current?.sessionKey !== sessionKey || current.href !== location.href)
      return fail("The page changed. Use tab_screenshot or tab_read again.");
    // The common pageRisk check above runs in this same synchronous turn.
    if (command.op === "guard") return {ok:true,data:{}};
    if (command.op === "pixel") return pixelProbe(command);
    if (command.op === "form") {
      if (command.end) { current.references.clear(); return {ok:true,data:{}}; }
      if (current.signIn) return fieldError();
      if (Date.now() >= current.expiresAt) return fail("Read the shared tab again.");
      // Only choices and ticks may move under a form. Signature positions 6, 7
      // and 14 are the options or checked value, selected index and ARIA state.
      const fixed = signature => JSON.stringify(JSON.parse(signature).map((part,i) => [6,7,14].includes(i) ? null : part));
      const rows = command.refs.map((ref,i) => {
        const entry = current.references.get(ref);
        const element = entry?.element;
        const result = element?.isConnected ? assess(element) : null;
        if (result?.blocked) return {blocked:result.blocked.reason,label:result.blocked.label};
        const item = result?.item;
        if (!item) return {gone:true};
        if (command.rebase?.includes(ref) && fixed(item.signature) === fixed(entry.signature)) entry.signature = item.signature;
        const row = {kind:item.kind,label:item.label,role:item.state.role,choices:item.choices,recipient:item.recipient,
          checked:typeof item.selection === "boolean" ? item.selection : item.state.checked,
          submit:Boolean(element.form) && ["submit","image","reset"].includes(element.type),
          changed:entry.signature !== item.signature};
        if (command.preflight && !row.changed) {
          const action = command.preflight[i];
          if (action?.ref !== ref || !["fill","click","select_option"].includes(action.op)) return row;
          // Defer only a missing choice that an earlier field could load. A
          // present but ambiguous choice must still block the entire form.
          if (i > 0 && action.op === "select_option" && item.kind === "select" && !item.choices.includes(action.option)) {
            row.deferred = true;
            row.prepared = true;
          } else {
            const checked = validateAction(action,element,item);
            row.prepared = checked.ok;
            if (!checked.ok) row.error = checked.error;
          }
        }
        return row;
      });
      // Compare here and answer only with references. Values stay in the page.
      const kept = (element, field) => {
        if ("checked" in field)
          return !mixedToggle(element) && (element instanceof HTMLInputElement ?
            element.checked === field.checked : element.getAttribute("aria-checked") === String(field.checked));
        if ("spin" in field) return describe(element)?.state.role === "spinbutton" && spinValue(element) === field.spin;
        if ("option" in field) return clean(element.selectedOptions?.[0]?.label,140) === field.option;
        if (!element.matches("input,textarea")) return editorMatches(element,field.text);
        if (element.type === "color") return element.value === field.text.toLowerCase();
        return element.value === field.text || sameFormattedValue(element,field.text);
      };
      const missed = (command.expect ?? []).filter(field => {
        const element = current.references.get(field.ref)?.element;
        return !element?.isConnected || !kept(element,field);
      }).map(field => field.ref);
      return {ok:true,data:{rows,missed}};
    }
    return fail("Unsupported shared-tab request.");
  }

  // Automatic captures cover private fields and unchecked frames instead of
  // refusing the page. Manual shares and recordings keep the stricter gate below.
  if (command.op === "screenshot" && (frameCheck || background === true)) {
    if (phase === "read") {
      // Pin this document for coordinate actions. Controls from an earlier read
      // of the same page stay usable.
      if (!current || current.signIn || current.sessionKey !== sessionKey || current.href !== location.href ||
          Date.now() >= current.expiresAt) rememberRead();
      return {ok:true,data:{}};
    }
    if (!frameCheck) {
      if (phase !== "prepare" || current?.signIn || current?.sessionKey !== sessionKey || current.href !== location.href)
        return fail("Read the shared tab again.");
      if (Math.abs((globalThis.visualViewport?.scale ?? 1) - 1) > 0.01)
        return fail("Reset pinch zoom, then take the screenshot again.");
    }
    const tooLarge = () => fail("The page is too large to check before sharing a screenshot.");
    // Closed roots are visible in pixels too. Extensions may look inside them.
    const shadowOf = el => {
      if (el.shadowRoot) return el.shadowRoot;
      try { return globalThis.chrome?.dom?.openOrClosedShadowRoot(el) ?? null; } catch { return null; }
    };
    function elements(doc) {
      const roots = [doc], found = [];
      for (let i = 0; i < roots.length; i++) {
        const walker = doc.createTreeWalker(roots[i], NodeFilter.SHOW_ELEMENT);
        for (let el; (el = walker.nextNode());) {
          if (found.push(el) > 40000) return null;
          const shadow = shadowOf(el);
          if (shadow) roots.push(shadow);
        }
      }
      return found;
    }
    const isFrame = el => el.localName === "iframe" || el.localName === "frame";
    // These can host a document too, without the frame element's checks.
    const isHost = el => ["object","embed","fencedframe"].includes(el.localName);
    const all = elements(document);
    if (!all) return tooLarge();
    // Everything the element paints, including text that overflows its box.
    const extent = el => {
      let {left,top,right,bottom,width,height} = el.getBoundingClientRect();
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      if (text.width && text.height) {
        const empty = !width || !height;
        left = empty ? text.left : Math.min(left,text.left); top = empty ? text.top : Math.min(top,text.top);
        right = empty ? text.right : Math.max(right,text.right); bottom = empty ? text.bottom : Math.max(bottom,text.bottom);
      }
      return {left,top,right,bottom,width:right - left,height:bottom - top};
    };
    // Opacity is ignored here. A faded field can still reach the pixels.
    const rendered = (el, area) => {
      // An element without its own box still paints its contents.
      const holder = getComputedStyle(el).display === "contents" ? parentOf(el) : el;
      return Boolean(holder?.checkVisibility({checkVisibilityCSS:true})) && area.width > 0 && area.height > 0;
    };
    const boxOf = ({left,top,width,height}) => [left - 2, top - 2, width + 4, height + 4].map(Math.round);
    // Whether a field's contents must be covered. Other fields stay visible so
    // that typed text can be checked.
    const isPrivate = el => {
      if (el.matches(":autofill")) return true;
      const label = nameOf(el).label;
      if (privateWords(el,label)) return true;
      const hint = el.getAttribute("autocomplete")?.trim().toLowerCase();
      // Without a name, anything that looks like a code or a saved detail is private.
      return !label && Boolean((hint && hint !== "off") ||
        /^(?:numeric|tel)$/i.test(el.getAttribute("inputmode") ?? "") || (el.maxLength >= 0 && el.maxLength <= 8));
    };
    const boxes = [], frames = [];
    let children = 0, others = 0, hidden = false;
    for (const el of all) {
      if (isFrame(el)) {
        const index = children++, area = extent(el);
        if (!frameCheck && rendered(el,area) && intersects(area)) frames.push({index, box:boxOf(area)});
        continue;
      }
      const host = isHost(el);
      if (host) others++;
      if (!host && (!el.matches(entryFields) || el.matches("input:is([type=submit],[type=button],[type=reset],[type=image])")))
        continue;
      const area = extent(el);
      if (!rendered(el,area)) continue;
      const secret = el.matches("input,textarea") && (el.type === "password" ||
        oneTime([el.name,el.id,el.autocomplete].join(" ")) ||
        sensitive.test([el.id,el.name,el.autocomplete,el.getAttribute("aria-label")].join(" ")));
      if (!host && !secret && !isPrivate(el)) continue;
      hidden = true;
      if (frameCheck || !intersects(area)) continue;
      // A secret the user can see keeps the whole page closed.
      if (secret && displayed(el)) return fieldError(el.type === "password" ? "password" : "");
      boxes.push(boxOf(area));
    }
    // A child window that no element accounts for leaves the count in doubt.
    if (window.length > children + others) others++;
    if (boxes.length + frames.length > 400) return tooLarge();
    if (frameCheck) {
      // The position among the parent's frames maps a same-origin frame back to
      // its element. Cross-origin parents leave it unmapped.
      let path = [];
      for (let view = window; path && view !== view.parent; view = view.parent) {
        let element = null;
        try { element = view.frameElement; } catch { /* Cross-origin parent. */ }
        const siblings = element && elements(element.ownerDocument)?.filter(isFrame);
        if (siblings && siblings.indexOf(element) >= 0) path.unshift([siblings.indexOf(element), siblings.length]);
        else path = null;
      }
      return {ok:true,data:{safe:!hidden, origin:String(globalThis.origin), path, children, others}};
    }
    return {ok:true,data:{viewport:[innerWidth,innerHeight], scroll:[scrollX,scrollY], dpr:devicePixelRatio,
      boxes, frames, children, others,
      label:"Visible area of this tab",
      context:"Private fields and unchecked frames are covered. Other page content can be private."}};
  }

  // Say what trusted input at a screen position, or at the focused element,
  // would act on, and refuse what Codex must leave to the user. Nothing is
  // focused or scrolled, and no field value leaves the page.
  function pixelProbe(request) {
    const {action} = request;
    const refusals = {
      protected:"That is a protected field. Ask the user to fill it in.",
      purchase:"That is a purchase control. Ask the user to press it.",
      upload:"That opens a file picker. Use tab_upload.",
      download:"That is a download. Use tab_download.",
      external_link:"That link leaves this site. Use tab_open if the user asked for it.",
      new_window:"That would open a new tab or window. Use tab_open instead.",
      external_form:"That form submits to another site. Ask the user to submit it.",
      unclear_item:"The item for that basket button is unclear. Use tab_read, then tab_click.",
      dropdown:"That opens a browser menu that Codex cannot see. Use tab_read, then tab_select_option.",
    };
    const refuse = reason => fail(refusals[reason]);
    // Closed roots are reachable from an extension's isolated world only.
    const rootOf = el => {
      try { return el.shadowRoot || (el instanceof HTMLElement && globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el)) || null; }
      catch { return el.shadowRoot; }
    };
    const up = el => {
      const host = el.parentElement;
      const slot = el.assignedSlot || (host && Array.from(rootOf(host)?.querySelectorAll("slot") ?? [])
        .find(candidate => candidate.assignedNodes().includes(el)));
      return slot || parentOf(el);
    };
    const chain = el => { const found = []; for (; el && found.length < 200; el = up(el)) found.push(el); return found; };
    const embedded = el => el.matches("iframe,frame,object,embed");
    const buttonInput = el => el.matches("input[type=submit i],input[type=button i],input[type=reset i],input[type=image i]");
    const valueWidget = "[role=combobox i],[role=spinbutton i],[role=slider i]";
    const textEntry = el => !buttonInput(el) && !el.matches("input[type=checkbox i],input[type=radio i]") &&
      el.matches(entryFields + "," + valueWidget);
    const recognised = "a,area[href],button,input,select,textarea,summary,label," + customControl + "," + editors;
    const linkOf = el => (el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement || el instanceof SVGAElement) &&
      (el.hasAttribute("href") || el.hasAttribute("xlink:href"));
    const attribute = (el, key) => Element.prototype.getAttribute.call(el,key);
    const baseTarget = () => document.querySelector("base[target]")?.getAttribute("target");
    const sameWindow = target => ["","_self","_top","_parent"].includes(String(target ?? "").toLowerCase());
    const submitter = el => (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && ["submit","image"].includes(el.type);
    const privateEntry = el => (el instanceof HTMLInputElement && el.type === "password") ||
      (textEntry(el) && (el.matches(":autofill") || Boolean(privateWords(el,nameOf(el).label))));
    // Held keys count whether they came with the click or inside the chord.
    let modified = Boolean(request.modifiers?.length) || /(?:cmd|ctrl|alt|shift)\+./.test(request.keys ?? "");
    let external = false;

    // Why pressing this one node is left to the user, or an empty string.
    function blocked(el, asControl) {
      if (el instanceof HTMLInputElement && el.type === "file") return "upload";
      if (privateEntry(el)) return "protected";
      if ((el instanceof HTMLSelectElement && !el.multiple && el.size <= 1) ||
          el.matches("input[type=color i]")) return "dropdown";
      if (linkOf(el)) {
        if (el.hasAttribute("download")) return "download";
        const url = urlOf(el instanceof SVGAElement ? el.href.baseVal : el.href);
        // A script link is the page's own handler and stays in this document.
        if (url?.protocol !== "javascript:") {
          if (!url || url.protocol !== "https:" || url.origin !== origin || url.username || url.password) return "external_link";
          // Held keys turn a link click into a new tab, window or download.
          if (modified || !sameWindow(attribute(el,"target") || baseTarget())) return "new_window";
        }
      }
      const form = el.form instanceof HTMLFormElement ? el.form : null;
      if (form && submitter(el)) {
        if (modified || !sameWindow(el.getAttribute("formtarget") || attribute(form,"target") || baseTarget())) return "new_window";
        if (leavesSite(formAddress(el.getAttribute("formaction") ?? attribute(form,"action")))) return "external_form";
      } else if (form && (leavesSite(formAddress(attribute(form,"action"))) || submitOverrides(form,el.getRootNode()).some(leavesSite))) {
        external = true;
      }
      if (!asControl) return "";
      const label = textEntry(el) ? nameOf(el).label : caption(el);
      const names = words(label,attribute(el,"aria-label"),attribute(el,"title"),attribute(el,"alt"),
        buttonInput(el) ? el.value : "",textEntry(el) ? "" : attribute(el,"name"),textEntry(el) ? "" : el.id);
      if (!textEntry(el)) {
        if (purchase.test(names)) return "purchase";
        if (sensitive.test(label)) return "protected";
      }
      const found = assess(el);
      if (found?.item?.recipient) external = true;
      const reason = found?.blocked?.reason;
      return ["protected","purchase","unclear_item","new_window","external_form"].includes(reason) ? reason : "";
    }

    function pressed(start) {
      const path = chain(start);
      for (const [index,el] of path.entries()) {
        const control = el.matches(recognised);
        let reason = control || el === start ? blocked(el,control) : "";
        if (!reason && el instanceof HTMLLabelElement && el.control) reason = blocked(el.control,true);
        if (reason) return reason;
        // A clickable box with no role can still say what it does.
        const box = el.getBoundingClientRect();
        if (index < 6 && !(box.width > innerWidth * 0.8 && box.height > innerHeight * 0.5) &&
            (el === start || el.hasAttribute("onclick") || getComputedStyle(el).cursor === "pointer")) {
          const text = el.matches(editors) ? "" : visibleWords(el,81);
          if (text.length <= 60 && purchase.test(words(text,attribute(el,"aria-label"),attribute(el,"title")))) return "purchase";
        }
      }
      return "";
    }

    function hash(text) {
      let value = 2166136261;
      for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i),16777619);
      return (value >>> 0).toString(36);
    }
    function describeTarget(start, extra = []) {
      const target = chain(start).find(el => el.matches(recognised)) ?? start;
      const control = target.matches(recognised);
      const rect = target.getBoundingClientRect();
      const entry = control && textEntry(target);
      let label = clean(entry ? nameOf(target).label : control ? caption(target) : visibleWords(target,81),81);
      if (!control && label.length > 60) label = "";
      const kind = linkOf(target) ? "link" : target.matches("canvas") ? "canvas" : entry ? "field" :
        control ? "control" : "point";
      const link = linkOf(target) ? String(target instanceof SVGAElement ? target.href.baseVal : target.href) : "";
      const form = target.form instanceof HTMLFormElement ? attribute(target.form,"action") : "";
      return {kind,label:label.slice(0,60),external,
        signature:hash(JSON.stringify([start.tagName,target.tagName,kind,label,target.id,attribute(target,"name"),
          attribute(target,"type"),link,form,...extra])),
        box:[rect.left,rect.top,rect.width,rect.height].map(Math.round)};
    }

    if (action !== "type" && action !== "key") {
      // CSS pixels and dispatched input disagree while the page is pinch zoomed.
      if (Math.abs((globalThis.visualViewport?.scale ?? 1) - 1) > 0.01)
        return fail("The page is zoomed in. Ask the user to reset the zoom, then take a new screenshot.");
      const points = [[request.x,request.y],...(action === "drag" ? [[request.toX,request.toY]] : [])];
      const found = [];
      for (const [x,y] of points) {
        if (!(x >= 0 && y >= 0 && x < innerWidth && y < innerHeight))
          return fail("That point is outside the visible page. Take a new screenshot.");
        // The task's own display is not part of the page under the point.
        const hud = globalThis.__codexCompanionHud;
        let hit = document.elementFromPoint(x,y);
        if (hit && hud?.owns(hit)) hit = document.elementsFromPoint(x,y).find(item => !hud.owns(item)) ?? null;
        for (let root; hit && (root = rootOf(hit));) {
          const inner = root.elementFromPoint(x,y);
          if (!inner || inner === hit) break;
          hit = inner;
        }
        if (!hit) return fail("Nothing is at that point. Take a new screenshot.");
        if (embedded(hit)) return {ok:true,data:{frame:true}};
        if (!["hover","scroll"].includes(action)) {
          const reason = pressed(hit);
          if (reason) return refuse(reason);
        } else if (action === "scroll") {
          // A wheel turn can change the value of a focused field.
          const focused = hit.getRootNode().activeElement === hit;
          if (focused && privateEntry(hit)) return refuse("protected");
        }
        found.push(hit);
      }
      const first = describeTarget(found[0]);
      if (found[1]) {
        const end = describeTarget(found[1]);
        first.endSignature = end.signature;
        first.end = end.label;
        first.endBox = end.box;
        first.external = external;
      }
      return {ok:true,data:first};
    }

    let focus = document.activeElement;
    for (let inner; focus && (inner = rootOf(focus)?.activeElement);) focus = inner;
    if (focus && embedded(focus)) return {ok:true,data:{frame:true}};
    const idle = !focus || ((focus === document.body || focus === document.documentElement) && !focus.isContentEditable);
    const base = action === "key" ? request.keys.split("+").pop() : "";
    const editable = !idle && (focus.isContentEditable || focus.matches("textarea") ||
      (focus.matches("input") && !buttonInput(focus) && !focus.matches("input[type=checkbox i],input[type=radio i],input[type=file i],input[type=range i]")));
    // Tab and Escape only move away, so they stay available on a private field.
    if (!idle && !["Tab","Escape"].includes(base) && chain(focus).some(el => el.matches(recognised) && privateEntry(el)))
      return refuse("protected");
    if (action === "type") {
      if (idle) return fail("Nothing that takes text has focus. Click the field first, then type.");
      if (focus instanceof HTMLInputElement && request.text.includes("\n"))
        return fail("This field takes one line. Remove the line breaks, or press Enter with the key action.");
    }
    let submit = "";
    if (!idle && (base === "Enter" || base === "Space")) {
      const reason = pressed(focus);
      if (reason) return refuse(reason);
      // Enter in a form is a press of its first submit button.
      const form = focus.form instanceof HTMLFormElement ? focus.form : focus.closest("form");
      if (base === "Enter" && form && !buttonInput(focus) && !focus.matches("button,a,summary")) {
        // Held keys leave Enter usable in a field. Where the form goes still counts.
        modified = false;
        const button = Array.from(form.getRootNode().querySelectorAll("button,input"))
          .find(el => el.form === form && submitter(el));
        const failed = button ? pressed(button) :
          !sameWindow(attribute(form,"target") || baseTarget()) ? "new_window" :
          leavesSite(formAddress(attribute(form,"action"))) ? "external_form" : "";
        if (failed) return refuse(failed);
        submit = button ? clean(caption(button),60) : "form";
      }
    } else if (!idle) {
      for (const el of chain(focus)) if (el.matches(recognised)) blocked(el,false);
    }
    if (idle) return {ok:true,data:{kind:"page",label:"",external:false,editable:false,signature:"page"}};
    const data = describeTarget(focus,[submit]);
    const [left,top,width,height] = data.box;
    const at = {x:Math.round(left + width / 2),y:Math.round(top + height / 2)};
    return {ok:true,data:{...data,external,editable,...(submit ? {submit} : {}),
      ...(at.x >= 0 && at.y >= 0 && at.x < innerWidth && at.y < innerHeight ? {at} : {})}};
  }

  if (command.op === "screenshot") {
    if (phase !== "prepare" || current?.sessionKey !== sessionKey || current.href !== location.href ||
        Date.now() >= current.expiresAt) return fail("Read the shared tab again.");
    // ARIA visibility doesn't affect pixels. Check rendered fields in open
    // shadow roots too, declining if we cannot inspect the complete tree.
    const roots = [document];
    let remaining = 40000;
    while (roots.length) {
      const nodes = document.createTreeWalker(roots.pop(),NodeFilter.SHOW_ELEMENT);
      for (let el; (el = nodes.nextNode());) {
        if (--remaining < 0) return fail("The page is too large to check before sharing a screenshot.");
        if (el.shadowRoot) roots.push(el.shadowRoot);
        if (!el.matches("input,textarea,iframe,object,embed,[contenteditable],[role=textbox i],[role=searchbox i]") ||
            !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !intersects(el.getBoundingClientRect())) continue;
        if (!el.matches("input,textarea") || el.matches("input[type=password i],:autofill") ||
            (!el.matches("input[type=submit],input[type=button],input[type=checkbox],input[type=radio]") && el.value))
          return fail("Hide embedded content and filled fields before sharing a screenshot.");
      }
    }
    return {ok:true,data:{viewport:[innerWidth,innerHeight],label:"Visible area of this tab",context:"The image can include private information. Check the whole viewport before sharing."}};
  }

  if ((phase === "read" || viewport) && command.op === "text") {
    // Read only the loaded, rendered tree. Never scroll, expand a disclosure,
    // fetch data, or retain a copy of page text between requests.
    const href = location.href;
    const {region, scope = "page", offset = 0, limit = 24000} = command;
    const pane = region && current?.regions?.get(region);
    if (region && (!viewport || !pane?.valid())) return stale();
    current?.references.clear();
    if (!region) current?.regions?.clear();
    const skip = 'input,textarea,select,script,style,noscript,template,svg,object,embed,iframe,canvas,' +
      'audio,video,[hidden],[inert],[aria-hidden="true" i],' + editors;
    let root = pane?.element ?? document.body;
    if (scope === "main") {
      if (region) return fail("Choose a pane or main content, not both.");
      for (const selector of ["main,[role=main]", "article"]) {
        const candidates = document.querySelectorAll(selector);
        if (candidates.length > 100) return fail("Choose a pane with tab_regions or read the whole page.");
        const shown = Array.from(candidates).filter(el => !el.closest(skip) && visible(el));
        if (shown.length > 1) return fail("Multiple content areas. Choose a pane or read the whole page.");
        if (shown.length) { root = shown[0]; break; }
      }
      if (root === document.body && !root.matches("[role=main]"))
        return fail("No unique main content. Use page scope or choose a pane.");
    }
    for (let el = root; el; el = el.getRootNode().host) {
      if (el.closest(skip)) return stale();
      if (el.getRootNode() !== document && !guard(el.getRootNode())) return fieldError();
    }
    const query = clean(command.query,80).normalize("NFC");
    // Escape the entire literal. Locate matches even across inline formatting.
    const pattern = query && new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "giu");
    const reasons = new Set();
    const blocks = [];
    const maxUnits = 500000, maxNodes = 40000;
    let visited = 0, units = 0, matches = 0, fragments = [];
    function flushBlock() {
      if (!fragments.length) return;
      const line = clean(fragments.join(""),maxUnits).normalize("NFC");
      fragments = [];
      if (!line) return;
      if (sensitive.test(line)) { reasons.add("filtered"); return; }
      if (!pattern) { blocks.push(line); return; }
      // Merge nearby hits. A single unbroken paragraph can span a whole book.
      let start = -1, end = -1;
      const emit = () => blocks.push((start ? "… " : "") + line.slice(start,end).toWellFormed() +
        (end < line.length ? " …" : ""));
      for (const hit of line.matchAll(pattern)) {
        matches++;
        const left = Math.max(0,hit.index-180);
        if (left > end) {
          if (start >= 0) emit();
          start = left;
        }
        end = Math.min(line.length,hit.index + hit[0].length + 180);
      }
      if (start >= 0) emit();
    }

    // Carry hard clipping bounds into scoped reads as well. Overflow:auto
    // and overflow:scroll still allow access to rows outside the viewport.
    function clipBounds(node, style, clip) {
      if (style.clipPath !== "none" || style.clip !== "auto") return false;
      const x = ["clip","hidden"].includes(style.overflowX);
      const y = ["clip","hidden"].includes(style.overflowY);
      if ((!x && !y) || style.display === "contents" || node === document.body ||
          node === document.documentElement) return clip;
      const rect = node.getBoundingClientRect();
      return {
        left:Math.max(clip?.left ?? -Infinity, x ? rect.left : -Infinity),
        top:Math.max(clip?.top ?? -Infinity, y ? rect.top : -Infinity),
        right:Math.min(clip?.right ?? Infinity, x ? rect.right : Infinity),
        bottom:Math.min(clip?.bottom ?? Infinity, y ? rect.bottom : Infinity),
      };
    }
    let inheritedClip = null;
    const parentOf = el => el.assignedSlot || el.parentElement || el.getRootNode().host;
    for (let ancestor = parentOf(root); ancestor; ancestor = parentOf(ancestor)) {
      if (ancestor.matches(skip)) return stale();
      inheritedClip = clipBounds(ancestor,getComputedStyle(ancestor),inheritedClip);
      if (inheritedClip === false) return fail("This content is clipped.");
    }
    // Keep a cursor per ancestor instead of pushing every sibling. Visit
    // assigned nodes in slot order, checking open roots before reading them.
    const stack = [{children:[root], index:0, block:true, clip:inheritedClip}];
    const range = new Range();
    while (stack.length) {
      const frame = stack.at(-1);
      if (frame.index >= frame.children.length) {
        if (frame.block) flushBlock();
        stack.pop();
        continue;
      }
      const node = frame.children[frame.index++];
      if (++visited > maxNodes) { reasons.add("node_limit"); break; }
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.length) continue;
        if (units + node.length > maxUnits) {
          // Check the full block before returning any of it, including its
          // sensitive-word filter. Do not expose an unchecked partial block.
          reasons.add("scan_limit");
          break;
        }
        units += node.length;
        const el = node.parentElement || node.getRootNode().host;
        if (!el) continue;
        if (!displayed(el) &&
            getComputedStyle(el).display !== "contents") continue;
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (!box.height || !box.width) continue;
        const clip = frame.clip;
        if (clip && (box.top < clip.top-1 || box.bottom > clip.bottom+1 ||
            box.left < clip.left-1 || box.right > clip.right+1)) {
          reasons.add("clipped");
          continue;
        }
        fragments.push(node.data);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      if (node.matches(skip)) {
        if (node.matches("iframe,object,embed,canvas,svg") && visible(node)) reasons.add("non_text_content");
        continue;
      }
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility !== "visible" ||
          (style.opacity === "0" && !(document.visibilityState === "hidden" && fadingIn(node))) ||
          style.contentVisibility === "hidden" || style.webkitTextSecurity !== "none") continue;
      if (node.matches('[aria-busy="true"]')) reasons.add("loading");
      if (node.matches('[role="feed"],[role="log"],[aria-setsize],[aria-rowcount]')) reasons.add("dynamic_list");
      if (node.localName === "br") { flushBlock(); continue; }
      const block = !style.display.startsWith("inline") && style.display !== "contents";
      if (block) flushBlock();
      const clip = clipBounds(node,style,frame.clip);
      if (clip === false) { reasons.add("clipped"); continue; }
      let children = node.childNodes;
      if (node.matches("details:not([open])")) {
        const summary = node.querySelector(":scope > summary");
        children = summary ? [summary] : [];
      } else if (node.shadowRoot) {
        if (!guard(node.shadowRoot)) return fieldError();
        children = node.shadowRoot.childNodes;
      } else if (node instanceof HTMLSlotElement) {
        const assigned = node.assignedNodes();
        if (assigned.length) children = assigned;
      }
      if (children.length) stack.push({children,index:0,block,clip});
    }
    // Newlines, normalization and search excerpts can expand the raw input.
    // Keep every continuation offset inside the accepted wire range.
    const joined = blocks.join("\n");
    if (joined.length > maxUnits) reasons.add("scan_limit");
    const text = joined.length <= maxUnits ? joined :
      joined.slice(0,maxUnits).replace(/[\uD800-\uDBFF]$/, "");
    const splitPair = i => i > 0 && i < text.length && /[\uD800-\uDBFF]/.test(text[i-1]);
    if (offset > text.length || splitPair(offset)) return fail("Text offset changed. Restart at offset 0.");
    let end = Math.min(offset + limit,text.length);
    if (splitPair(end)) end--;
    if (end === offset && end < text.length) return fail("Increase the text limit to include a complete character.");
    const more = end < text.length;
    const data = {origin, scope:region ? "region" : scope, coverage:"loaded", totalUnits:text.length,
      ...(query ? {matches} : {}), truncated:more || reasons.size > 0, reasons:[...reasons]};
    if (more || command.snapshot) {
      const payload = JSON.stringify([sessionKey,href,region,scope,query,text]);
      const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload));
      const snapshot = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
      if (location.href !== href || !available() ||
          (command.snapshot && snapshot !== command.snapshot))
        return fail("Page text changed. Restart at offset 0 without a snapshot.");
      if (pane && (!pane.valid() || globalThis[stateKey] !== current || Date.now() >= current.expiresAt)) return stale();
      if (more) Object.assign(data,{nextOffset:end,snapshot});
    }
    if (!region) {
      data.title = clean(document.title,180);
      if (sessionKey !== null) {
        // A newer read may have finished while the snapshot was hashing.
        if (globalThis[stateKey] !== current) return fail("The shared tab changed. Read again.");
        rememberRead();
      }
    }
    data.text = text.slice(offset,end);
    return {ok:true,data};
  }

  if (phase === "read" && command.op === "group") {
    const limit = 1600;
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    let text="",visited=0;
    const query=command.query?.toLowerCase();
    for (let node; (node=walker.nextNode()) && visited++ < 18000 && text.length<=limit;) {
      const parent=node.parentElement;
      if (!parent || parent.closest(excluded+",input") || !renderedText(node)) continue;
      const raw=clean(node.data,125000);
      if (raw && !sensitive.test(raw) && (!query || raw.toLowerCase().includes(query)))
        text+=(text?" ":"")+raw;
    }
    const end=limit;
    const data={origin,title:clean(document.title,180),text:text.slice(0,end).toWellFormed(),
      truncated:text.length>end || visited>=18000};
    return {ok:true,data};
  }
  if (phase === "read" && ["tables","performance"].includes(command.op)) {
    if (sessionKey !== null) rememberRead();
    if (command.op === "performance") {
      const [navigation] = performance.getEntriesByType("navigation");
      const resources = performance.getEntriesByType("resource");
      const counts = {};
      for (const entry of resources.slice(0,2000)) {
        const type = ["script","img","fetch","xmlhttprequest","css","link","iframe"].includes(entry.initiatorType) ?
          entry.initiatorType : "other";
        counts[type] = (counts[type] || 0) + 1;
      }
      const milliseconds = value => value > 0 ? Math.round(value) : null;
      return {ok:true,data:{responseStartMs:milliseconds(navigation?.responseStart),
        domReadyMs:milliseconds(navigation?.domContentLoadedEventEnd), loadMs:milliseconds(navigation?.loadEventEnd),
        resourceCounts:counts, truncated:resources.length > 2000}};
    }
    const tables = [];
    let cells = 0, length = 0, truncated = false;
    const candidates = document.querySelectorAll("table");
    outer: for (const table of Array.from(candidates).slice(0,40)) {
      if (table.closest(excluded) || !visible(table)) continue;
      const rows = [];
      tables.push(rows);
      for (let i=0; i<table.rows.length; i++) {
        if (i >= 100) { truncated = true; break outer; }
        const row = table.rows[i];
        if (!visible(row)) continue;
        const values = [];
        rows.push(values);
        for (const cell of row.cells) {
          if (++cells > 500 || length >= 10000) { truncated = true; break outer; }
          const text = visibleWords(cell,241);
          if (text.length > 240 || sensitive.test(text)) truncated = true;
          values.push(sensitive.test(text) ? "" : text.slice(0,240).toWellFormed());
          length += text.length;
        }
      }
    }
    return {ok:true,data:{tables,truncated:truncated || candidates.length > 40}};
  }
  if (phase === "read" || viewport) {
    const scoped = command.region !== undefined;
    const saved = scoped && current?.regions?.get(command.region);
    if (scoped && !saved?.valid()) return stale();
    const discovery = command.op === "regions" || command.op === "diagnose";
    const reasons = new Set();
    const regions = scoped ? current.regions : new Map();
    const references = new Map();
    const inputs = [], actions = [], links = [], unavailable = [], panes = [], rows = [], structure = [];
    const terms = command.op === "locate" ? clean(command.query,80).toLowerCase().split(/\s+/).filter(Boolean) : [];
    const encoder = new TextEncoder();
    const query = clean(command.query, 80).normalize("NFC").toLowerCase();
    let visited = 0, length = 0, pending = false, shadows = 0, frames = 0;
    let draftAreas = 0, canvases = 0;
    let fileInputs = 0, fileInputsWithoutTarget = 0;
    const root = scoped ? saved.element : document.body;
    const skip = '[hidden],[inert],[aria-hidden="true"],script,style,noscript,template,svg,canvas,iframe,object,embed,textarea,select,input,' + editors;
    const blocked = el => {
      for (let host = el; host; host = host.getRootNode().host) {
        if (host.closest(skip)) return true;
      }
      return false;
    };
    if (root.getRootNode() !== document && !guard(root.getRootNode())) return fieldError();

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
      if (globalThis[stateKey] !== current || !available() ||
          current.href !== location.href || Date.now() >= current.expiresAt || !watch.isConnected || (scoped && !saved.valid())) return stale();
      if (!guard()) return fieldError();
    }
    if (root.matches('[aria-busy="true"]') || root.querySelector('[aria-busy="true"]')) pending = true;
    if (pending) reasons.add("loading");

    function hit(el, rect, clip, textOnly = false) {
      const l = Math.max(rect.left,clip.left), r = Math.min(rect.right,clip.right);
      const t = Math.max(rect.top,clip.top), b = Math.min(rect.bottom,clip.bottom);
      if (l >= r || t >= b) return false;
      const x = (l+r)/2, y = (t+b)/2;
      // Check each shadow boundary as well as the innermost hit target.
      for (let item = el; item; item = item.getRootNode().host) {
        const target = atPoint(item.getRootNode(),x,y);
        if (!target || !item.contains(target) || (textOnly && item === el && target !== el)) return false;
      }
      return true;
    }
    function paneIdentity(el) {
      const heading = el.querySelector('header h1,header h2,:scope > h1,:scope > h2,[role="heading"]');
      return JSON.stringify([el.id, el.getAttribute("role"), el.getAttribute("aria-label"),
        el.getAttribute("aria-labelledby"), labelledBy(el),
        el.closest("[data-conversation-id]")?.getAttribute("data-conversation-id"),
        el.closest("[data-thread-id]")?.getAttribute("data-thread-id"), heading && visibleWords(heading,140)]);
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
    const candidates = "a[href],button,input,textarea,select,summary,label,iframe," + customControl + "," + editors;
    const seen = new Set();
    let order = 0;
    const wanted = text => terms.length ? terms.every(term => text.includes(term)) : !query || text.includes(query);
    function explain(kind, label, reason, extra = {}) {
      if (!wanted([label,kind].join(" ").toLowerCase())) return;
      // Off-site links are ordinary on most pages. Mention one only on request.
      if (kind === "link" && !terms.length && !query) return;
      unavailable.push({order:order++, row:{kind,...(label ? {label} : {}),reason,...extra}});
    }
    function inspectControl(node) {
      if (scoped || discovery || !node.matches(candidates)) return;
      if (node instanceof HTMLLabelElement) {
        // The label is visited even when display:none removes its checkbox.
        const control = node.control;
        if (!control?.matches(toggle) || visible(control)) return;
        node = control;
      }
      if (seen.has(node)) return;
      seen.add(node);
      if (node instanceof HTMLIFrameElement) {
        const rect = node.getBoundingClientRect();
        if (!visible(node) || rect.width < 40 || rect.height < 20 || (viewport && !intersects(rect))) return;
        const name = clean(node.title || node.getAttribute("aria-label"),80);
        const url = node.hasAttribute("srcdoc") ? null : urlOf(node.src);
        return explain("frame",name && !privateWords(node,name) ? name : "Embedded page","embedded_document",
          url?.protocol === "https:" ? {site:url.origin} : {});
      }
      if (viewport && !contact(node,true)) return;
      const result = assess(node);
      if (!result) return;
      if (result.blocked) return explain(result.blocked.kind,result.blocked.label,result.blocked.reason);
      const item = result.item;
      const long = item.choices?.length > 100;
      const aliases = item.details.uploadHint ? ["upload","attach"] : [];
      if (!wanted([item.label,item.context,item.kind,item.state.role,...aliases,...(long ? item.choices : [])].join(" ").toLowerCase())) return;
      const list = item.kind === "link" ? links : ["field","select","editor","upload"].includes(item.kind) ? inputs : actions;
      if (list.length >= (list === links ? 140 : 100)) { reasons.add("control_limit"); return; }
      // Keep action references visually distinct from tab and pane UUIDs.
      const ref = "ctrl_" + crypto.randomUUID();
      references.set(ref,{element:node,signature:item.signature});
      const box = command.op === "page" ? (shown(node) ?? node).getBoundingClientRect() : null;
      const matching = long ? item.choices.filter(name => (terms.length ? terms : query ? [query] : []).some(term => name.toLowerCase().includes(term))) : [];
      const options = long ? (matching.length ? matching : item.choices).slice(0,30) : item.choices;
      list.push({order:order++, row:{ref,kind:item.kind,label:item.label,...item.details,...item.state,
        ...(item.kind === "link" && query ? {pointerTarget:!!contact(node,true)} : {}),
        ...(box ? {box:[box.x,box.y,box.width,box.height].map(Math.round)} : {}),
        ...(options ? {options} : {}),...(long ? {optionCount:item.choices.length} : {}),
        ...(typeof item.selection === "boolean" ? {checked:item.selection} : {}),
        ...(item.context ? {context:item.context} : {})}});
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
        // Diagnostic counts only. Do not expose hidden labels, file names,
        // selectors or references, or descend into excluded containers.
        if (command.op === "diagnose" && node instanceof HTMLInputElement && node.type === "file") {
          fileInputs++;
          if (!shown(node)) fileInputsWithoutTarget++;
        }
        if (node.matches('[hidden],[inert],[aria-hidden="true"]')) continue;
        if (node.matches("iframe")) frames++;
        if (node.matches("canvas")) canvases++;
        if (node.matches("textarea," + editors)) draftAreas++;
        if (command.op === "page" && node.matches("h1,h2,h3,h4,section,main,nav,aside,article,form,table,[role]") &&
            !node.closest(excluded) && visible(node)) {
          let depth=0;
          for (let el=node; el && el!==document.body && depth<13; el=el.parentElement) depth++;
          if (depth <= (command.depth ?? 8) && structure.length < (command.limit ?? 100))
            structure.push({depth,role:clean(node.getAttribute("role") || node.localName,36),
              name:clean(node.getAttribute("aria-label") || (/^H[1-4]$/.test(node.tagName) ? visibleWords(node,80) : ""),80)});
          else reasons.add("structure_limit");
        }
        inspectControl(node);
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
    if (!scoped && !discovery && reasons.has("node_limit")) {
      // Keep field recovery independent of the action budget, even in a later shadow root.
      const trees = roots();
      for (const tree of trees) for (const el of tree.querySelectorAll(entryFields)) inspectControl(el);
      if (!viewport && query && (command.op === "read" || command.op === "locate")) {
        // Search only unseen actions. Never interpolate a page query into a selector.
        let remaining = 2000;
        search: for (const tree of trees) {
          for (const el of tree.querySelectorAll("a[href],button,summary," + customControl)) {
            if (seen.has(el) || el instanceof HTMLLabelElement) continue;
            if (remaining-- === 0) { reasons.add("control_limit"); break search; }
            // A flat selector also finds descendants the normal walk prunes.
            // Check both DOM ancestry and slots, which closest() cannot cross.
            if (blocked(el)) continue;
            let owner = el;
            while (owner && owner !== root) {
              if (owner.assignedSlot && within(owner.assignedSlot,skip + ',[aria-disabled="true" i]')) break;
              owner = owner.assignedSlot || parentOf(owner);
            }
            if (owner === root) inspectControl(el);
          }
        }
      }
    }
    flush();
    if (frames) reasons.add("embedded_document");
    if (canvases) reasons.add("canvas");
    const data = discovery ? {panes, frames, shadows, visited:Math.min(visited,18000)} :
      scoped ? {region:command.region, scope:"visible", pending} :
      {origin,title:clean(document.title,180),text:rows.map(row => row.text).join(" "),controls:[]};
    if (command.op === "diagnose") {
      data.regionCount = panes.length;
      data.draftAreas = draftAreas;
      data.fileInputs = fileInputs;
      data.fileInputsWithoutTarget = fileInputsWithoutTarget;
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
    if (command.op === "page") {
      data.viewport=[innerWidth,innerHeight];
      data.structure=[];
      for (const row of structure) {
        if (encoder.encode(JSON.stringify(data)).length > 24000) { reasons.add("byte_limit"); break; }
        data.structure.push(row);
      }
    }
    let bytes = encoder.encode(JSON.stringify(data)).length + 512;
    // Charge only emitted rows. A long dropdown must not hide smaller controls.
    function reserve(row) {
      const next = bytes + 1 + encoder.encode(JSON.stringify(row)).length;
      if (next > 40*1024) { reasons.add("byte_limit"); return false; }
      bytes = next;
      return true;
    }
    for (const row of data.messages ? rows : []) {
      if (!reserve(row)) break;
      data.messages.push(row);
    }
    // Keep fields first when space runs out, then restore the page order.
    if (inputs.length + actions.length > 100) {
      reasons.add("control_limit");
      for (const {row} of actions.splice(100-inputs.length)) references.delete(row.ref);
    }
    function fit(list) {
      return list.filter(({row}) => {
        if (reserve(row)) return true;
        if (row.ref) references.delete(row.ref);
        return false;
      }).sort((a,b) => a.order-b.order);
    }
    const kept = fit([...inputs,...actions]);
    if (kept.some(({row}) => row.uploadHint) && !kept.some(({row}) => row.kind === "upload")) {
      unavailable.push({order:order++,row:{kind:"upload",reason:"picker_button"}});
    }
    const fieldRow = ({row}) => !["button","link","download"].includes(row.kind);
    const notes = [...unavailable.filter(fieldRow),...unavailable.filter(entry => !fieldRow(entry))];
    if (notes.length > 40) reasons.add("unavailable_limit");
    const explained = fit(notes.slice(0,40));
    if (data.controls) data.controls.push(...[...kept,...fit(links)].map(({row}) => row));
    if (explained.length) data.unavailable = explained.map(({row}) => row);
    data.truncated = reasons.size > 0;
    data.reasons = [...reasons];
    rememberRead(references,regions);
    return {ok:true,data};
  }

  if (!current || current.sessionKey !== sessionKey || current.href !== location.href || Date.now() >= current.expiresAt) return fail("Read the shared tab again.");
  if (current.signIn) return fieldError();
  const entry = current.references.get(command.ref);
  if (!entry) return fail("Unknown or expired control. A page-wide read replaces previous refs. Use tab_read or tab_locate and copy the exact ref from the latest matching control.");
  const element = entry?.element;
  if (!element?.isConnected) return fail("Read the shared tab again.");
  const item = describe(element);
  if (!item && assess(element)?.blocked?.reason === "has_content")
    return fail("The editor now has content. Nothing was changed. Ask the user before replacing a draft.");
  if (!item || entry.signature !== item.signature) return fail("The target changed. Read the shared tab again.");
  // Both a single action and an entire form use this read-only validator.
  // Never return its internal plan (which can contain values) from the page.
  function validateAction(command, element, item) {
    let choice;
    if (command.op === "select_option" && item.kind === "select") {
      const matches = item.selection.flatMap(([label,,disabled], index) =>
        !disabled && label === command.option && item.choices.includes(label) ? [index] : []);
      if (matches.length !== 1) return fail("Choose one unambiguous enabled option from tab_read.");
      choice = matches[0];
    }
    const pointer=command.op === "computer" && !["upload","download"].includes(item.kind);
    if (background && pointer && command.shift && item.kind === "link")
      return fail("Use tab_open for a new background tab.");
    // Check the hit target at review and again at dispatch. A moving page must
    // never turn an approved position into an action on a different control.
    const precise=pointer && command.x !== undefined;
    if (precise && !owns(element,command.x,command.y))
      return fail("The chosen point is outside the control. Check tab_page again.");
    const downloading=command.op === "download" && ["link","download"].includes(item.kind);
    if (command.op === "upload" && item.details.uploadHint)
      return fail('Picker button only. Use tab_locate for upload and pass a fresh kind:"upload" ref. If absent, check tab_diagnose and ask the user to select the file on the site.');
    const uploading=command.op === "upload" && item.kind === "upload";
    // Share the allowlist with the toolbar. The picker filter is only a hint,
    // so check the suffix again here before the site can see the selection.
    const uploadFormats = [".png",".jpg",".jpeg",".webp",".gif"];
    if (!command.imagesOnly) uploadFormats.push(".pdf",".txt",".csv",".xlsx",".docx",".pptx",".mp4",".mov",".webm");
    let end;
    if (pointer && command.action === "drag") {
      const target=current.references.get(command.to);
      if (!target || target.signature !== describe(target.element)?.signature) return fail("Read the drag target again.");
      end=target.element;
    }
    if (!(pointer || uploading || downloading || choice !== undefined || (command.op === "click" && !["field","select","upload","download","editor"].includes(item.kind)) || (command.op === "fill" && ["field","editor"].includes(item.kind) &&
        typeof command.text === "string" && command.text.length >= 1 && command.text.length <= 32000 &&
        command.text.isWellFormed() && !/[\p{C}\p{Z}]/u.test(command.text.replace(/[ \n\u200c\u200d]/g, "")))))
      return fail("This control does not support that action.");
    if (pointer && command.action === "key" && command.key === "Enter" && item.recipient)
      return fail("This form submits to another site. Ask the user to submit it.");
    const spin = command.spin;
    if (spin !== undefined) {
      if (command.op !== "fill" || item.kind !== "field" || item.state.role !== "spinbutton" ||
          !Number.isInteger(spin) || spin < 0 || spin > 59 || !Number.isFinite(spinValue(element)))
        return fail("Use spin on a numeric spinbutton from 0 through 59.");
      const min = element.getAttribute("aria-valuemin") ?? (element.min || "0");
      const max = element.getAttribute("aria-valuemax") ?? (element.max || "59");
      if (!(Number(min) <= spin && spin <= Number(max))) return fail("Outside the spinbutton bounds.");
    }
    let expected = command.text;
    if (command.op === "fill") {
      if (element instanceof HTMLInputElement && command.text.includes("\n"))
        return fail("This field accepts a single line. Choose a multiline text area.");
      if (element.maxLength >= 0 && command.text.length > element.maxLength)
        return fail("This site limits the field to " + element.maxLength + " UTF-16 units. No text was entered.");
      if (Object.hasOwn(typedFormats,element.type)) {
        // Chrome empties or clamps a value in the wrong format. Test it on a
        // detached input first, so a mistake cannot erase what is there.
        const probe = document.createElement("input");
        probe.type = element.type;
        for (const key of ["min","max","multiple"]) if (element.hasAttribute(key)) probe.setAttribute(key,element.getAttribute(key));
        if (probe.type === "range") probe.step = element.getAttribute("step") ?? "";
        probe.value = command.text;
        expected = probe.value;
        if (expected.toLowerCase() !== command.text.toLowerCase())
          return fail("This " + probe.type + " field needs " + typedFormats[probe.type] + ". No text was entered.");
        if (probe.validity.rangeUnderflow || probe.validity.rangeOverflow)
          return fail(clean("This field accepts values from " + (probe.min || "any") + " to " + (probe.max || "any") + ". No text was entered.",200));
      }
    }
    return {ok:true,choice,pointer,precise,downloading,uploading,uploadFormats,end,spin,expected};
  }
  const plan = validateAction(command,element,item);
  if (!plan.ok) return plan;
  const {choice,pointer,precise,downloading,uploading,uploadFormats,end,spin,expected} = plan;
  if (phase === "prepare") {
    const url = item.destination ? new URL(item.destination) : null;
    // Only simple navigation is eligible for the optional link grant. A
    // query or action-like path goes through the ordinary popup review.
    const autoLink = command.op === "click" && url && !url.search && !url.hash && !url.pathname.includes("%") && !/cart|basket|add|remove|delete|save|logout|signout|order|checkout|subscribe|cancel|pay|confirm|purchase|authorize|auth|token|verify|submit|send|approve|accept|connect|revoke|reset/i.test(url.pathname + " " + item.label);
    return {ok:true,data:{kind:item.kind,label:item.label,
      context:pointer ? [command.action,command.shift && "Shift",command.key,command.repeat && "×"+command.repeat,
        precise && [command.x,command.y].join(", "),end && caption(end),item.context].filter(Boolean).join(" · ") :
        // The reviewer should know when the page never connected this label.
        item.details.inferredLabel && command.op === "fill" && item.kind === "field" ?
          ["Label taken from nearby text or the field name",item.context].filter(Boolean).join(" · ") :
        uploading ? "The site may upload your selected file immediately." :
        item.kind === "editor" ? ["The editor is empty. This inserts plain text once",item.context].filter(Boolean).join(" · ") : item.context,
      needsDownload:downloading, disclosure:command.op === "click" && element.matches("summary"),
      autoLink:Boolean(autoLink), external:Boolean(item.recipient),
      ...(uploading ? {accept:uploadFormats.join(","),imagesOnly:!!command.imagesOnly} : {}),
      ...(choice !== undefined ? {option:command.option} : {}),
      ...(url ? {destination:url.origin + url.pathname} : {})}};
  }
  if (phase !== "apply") return fail("Unknown action.");
  // A form keeps the references it was checked with until it ends. Only the
  // worker can set keep, and every other reference expires as usual.
  if (command.keep) {
    for (const ref of current.references.keys()) if (!command.keep.includes(ref)) current.references.delete(ref);
    // Only a reviewed form requests this. Check the exact validated option
    // index or numeric segment before scrolling, focusing or firing events.
    if (command.skipIfSet && ((choice !== undefined && element.selectedIndex === choice) ||
        (spin !== undefined && spinValue(element) === spin)))
      return {ok:true,data:{status:"unchanged"}};
  } else current.references.clear();
  if (downloading) {
    const address = new URL(item.destination);
    if (address.origin !== origin || !/\.(pdf|csv|xlsx?|docx?|pptx?|txt|jpe?g|png|webp|gif|zip)$/i.test(address.pathname))
      return fail("Use a supported same-site file link.");
    return {ok:true,data:{url:address.href}};
  }
  let point = precise ? {x:command.x, y:command.y} : null;
  if (!precise && (item.kind !== "link" || pointer)) {
    (shown(element) ?? element).scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
    point = contact(element);
    if (!point) return fail("The control is covered. Reveal it and read the shared tab again.");
  } else if (draw && !point) {
    point = contact(element);
  }
  // Measure before the site's handlers can replace or move the element.
  // The only feedback sent to the renderer is a gesture and geometry.
  const box = draw && point ? (shown(element) ?? element).getBoundingClientRect() : null;
  let destination = null;
  const feedback = () => {
    if (!draw || !point) return;
    try {
      if (available() && location.href === current.href && guard())
        draw(pointer ? command.action : command.op, point, destination, box);
      else effects.clear();
    } catch { /* Rendering cannot change the result of a dispatched action. */ }
  };
  if (spin !== undefined) {
    // A controlled time widget may ignore ordinary fills. Use its keyboard
    // handler only on explicit request. Every step must move by exactly one.
    const error = "Spinbutton changed or did not advance. Check the displayed value before any further input.";
    const ready = () => available() && current.href === location.href && guard() &&
      describe(element)?.signature === item.signature && element.getRootNode().activeElement === element &&
      owns(element,point.x,point.y);
    element.focus({preventScroll:true});
    if (!ready()) return fail(error);
    const start = spinValue(element);
    if (!Number.isFinite(start)) return fail(error);
    const delta = Math.sign(spin - start);
    const key = delta > 0 ? "ArrowUp" : "ArrowDown";
    // Focus or the preceding keyup check has just validated this step.
    // Recheck after each dispatch and after the site's queued updates.
    for (let value = start; value !== spin; value += delta) {
      const options = {key,code:key,bubbles:true,cancelable:true,composed:true};
      element.dispatchEvent(new KeyboardEvent("keydown",options));
      if (!ready()) return fail(error);
      element.dispatchEvent(new KeyboardEvent("keyup",options));
      await Promise.resolve();
      if (!ready() || spinValue(element) !== value + delta) return fail(error);
    }
    feedback();
    return {ok:true,data:{status:"dispatched",action:"fill",dispatch:"key"}};
  }
  if (uploading) {
    const name = attachment?.name ?? command.file?.name;
    if (typeof name !== "string" || !name || name.length>180 || name.startsWith(".") || /[\\/\p{C}]/u.test(name) ||
        !uploadFormats.includes(name.slice(name.lastIndexOf(".")).toLowerCase()))
      return fail(command.imagesOnly ? "Choose a supported image." : "Choose a supported document, image or video.");
    if (!attachment) {
      // The legacy JSON path is deliberately small, even when a message is malformed.
      const {type,data} = command.file;
      const limit = 10 * 1024 ** 2;
      if (typeof type !== "string" || typeof data !== "string" || data.length > 4 * Math.ceil(limit / 3))
        return fail("Invalid file data.");
      try {
        const decoded = atob(data);
        if (decoded.length > limit) return fail("Files over 10 MiB require Chrome 148 or later.");
        const bytes = new Uint8Array(decoded.length);
        for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
        attachment = new File([bytes],name,{type});
      } catch {
        return fail("Invalid file data.");
      }
    }
    if (attachment.size > 10 * 1024 ** 3) return fail("The file exceeds 10 GiB.");
    const transfer=new DataTransfer();
    transfer.items.add(attachment);
    element.files=transfer.files;
    element.dispatchEvent(new Event("input",{bubbles:true}));
    element.dispatchEvent(new Event("change",{bubbles:true}));
    feedback();
    return {ok:true,data:{status:"attached",bytes:attachment.size}};
  } else if (pointer) {
    if (!point) return fail("Reveal the target and read the page again.");
    point = {x:Math.round(point.x),y:Math.round(point.y)};
    const xy={clientX:point.x,clientY:point.y};
    const shiftKey=command.shift===true;
    const mouse=(type,detail=1)=>element.dispatchEvent(new MouseEvent(type,{...xy,shiftKey,button:type==="contextmenu"?2:0,
      buttons:type==="mousedown"?1:0,view:window,bubbles:true,cancelable:true,composed:true,detail}));
    if (command.action === "hover") { mouse("mouseover"); mouse("mouseenter"); mouse("mousemove"); }
    else if (command.action === "key") {
      if (!["Enter","Escape","Tab","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown","Space"].includes(command.key))
        return fail("Unsupported key.");
      element.focus();
      const key=command.key === "Space" ? " " : command.key;
      for (let i=0; i<(command.repeat ?? 1); i++) {
        if (!element.isConnected || element.getRootNode().activeElement!==element) return fail("Keyboard focus changed. Check the result.");
        element.dispatchEvent(new KeyboardEvent("keydown",{key,shiftKey,repeat:i>0,code:command.key,bubbles:true,cancelable:true,composed:true}));
      }
      element.dispatchEvent(new KeyboardEvent("keyup",{key,shiftKey,code:command.key,bubbles:true,cancelable:true,composed:true}));
    } else if (command.action === "drag") {
      const place=contact(end);
      if (!place) return fail("Reveal both controls and read again.");
      destination = {x:Math.round(place.x),y:Math.round(place.y)};
      const dest={clientX:destination.x,clientY:destination.y};
      const dataTransfer=new DataTransfer();
      for (const type of ["dragstart","dragover","drop","dragend"]) {
        const source=type==="dragstart" || type==="dragend";
        (source ? element : end).dispatchEvent(new DragEvent(type,{...(source?xy:dest),shiftKey,dataTransfer,bubbles:true,cancelable:true,composed:true}));
      }
    } else if (command.action === "right_click") mouse("contextmenu");
    else if (command.action === "left_click") {
      // Custom menus can act on mouse-down. Stop the gesture if a handler
      // changes the reviewed control or opens an overlay over it.
      const unchanged = () => available() && current.href === location.href && guard() &&
        owns(element,xy.clientX,xy.clientY) &&
        describe(element)?.signature === item.signature;
      const allowFocus = mouse("mousedown");
      // Synthetic mouse events omit the native focus step. Keep controls
      // that cancelled mouse-down or changed underneath the pointer alone.
      if (allowFocus && item.kind === "field" && item.state.role === "spinbutton" && unchanged())
        element.focus({preventScroll:true});
      if (unchanged()) {
        mouse("mouseup");
        if (unchanged()) mouse("click");
      }
    } else if (["double_click","triple_click"].includes(command.action)) {
      if (!["field","link"].includes(item.kind)) return fail("Multiple clicks require a text target.");
      if (item.kind === "link") return fail("Use one click for navigation.");
      mouse("dblclick",2);
      if (command.action === "triple_click") mouse("click",3);
    } else if (command.action !== "scroll_to") return fail("Unsupported action.");
  } else if (choice !== undefined) {
    const option = element.options[choice];
    element.selectedIndex = choice;
    element.dispatchEvent(new Event("input", {bubbles:true}));
    element.dispatchEvent(new Event("change", {bubbles:true}));
    if (!element.isConnected || element.selectedOptions[0] !== option)
      return fail("The site changed the selection. Verify the result before another action.");
  } else if (item.kind === "editor") {
    // Rich editors keep their own document model. Changing the DOM behind one
    // can lose text, so offer the draft as input, then as a plain-text paste.
    // Use the browser's editing command only when the editor takes neither.
    const root = element.getRootNode();
    let previous = document.activeElement;
    while (previous?.shadowRoot?.activeElement) previous = previous.shadowRoot.activeElement;
    element.focus({preventScroll:true});
    // A focus handler can restore a draft or replace the editor.
    if (!element.isConnected || root.activeElement !== element || !emptyEditor(element) || !guard())
      return fail("The editor changed when it was focused. Nothing was entered. Read the shared tab again.");
    const selection = root.getSelection?.() ?? document.getSelection();
    if (!selection.anchorNode || !element.contains(selection.anchorNode)) {
      selection.selectAllChildren(element);
      selection.collapseToStart();
    }
    const init = {bubbles:true,cancelable:true,composed:true};
    const untouched = () => element.isConnected && root.activeElement === element && emptyEditor(element);
    let taken = !element.dispatchEvent(new InputEvent("beforeinput",{...init,inputType:"insertText",data:command.text}));
    // ProseMirror and Quill follow DOM edits. Skip the paste there, because a
    // site can turn a long paste into an attachment.
    if (!taken && untouched() && !element.matches(".ProseMirror,.ql-editor")) {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain",command.text);
      taken = !element.dispatchEvent(new ClipboardEvent("paste",{...init,clipboardData}));
    }
    if (!taken && untouched()) document.execCommand("insertText",false,command.text);
    // Return the caret at once. The user may be typing elsewhere in this tab.
    if (root.activeElement === element) {
      if (previous && previous !== element && previous !== document.body && previous.isConnected) previous.focus({preventScroll:true});
      else element.blur();
    }
    await new Promise(resolve => setTimeout(resolve,60));
    // Compare here and report only the outcome. Draft text never leaves the page.
    if (!element.isConnected || current.href !== location.href || !available())
      return fail("The site replaced the editor after input. Check the result before retrying.");
    if (emptyEditor(element)) return fail("The editor did not accept the text. Check the page, then ask the user to enter it.");
    if (!editorMatches(element,command.text))
      return fail("The editor changed the text after input. Check the result before retrying.");
  } else if (command.op === "fill") {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const type = element.type;
    const sameField = () => element.isConnected && element.type === type && current.href === location.href &&
      available() && !element.matches(":autofill");
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, expected);
    element.dispatchEvent(new InputEvent("input", {bubbles:true,composed:true,inputType:"insertReplacementText"}));
    if (sameField()) element.dispatchEvent(new Event("change", {bubbles:true}));
    // Controlled inputs may revert in a microtask. Yield without relying on
    // animation frames or background timers, and never repeat the edit.
    await Promise.resolve();
    // Phone and number inputs commonly add spaces or brackets. That is the
    // same value, so report it instead of prompting a second edit.
    const reformatted = sameField() && element.value !== expected && sameFormattedValue(element,expected);
    if (reformatted && guard()) {
      feedback();
      return {ok:true,data:{status:"dispatched",action:"fill",reformatted:true}};
    }
    if (!sameField() || !guard() || element.value !== expected) {
      if (item.state.role === "spinbutton")
        return fail("The spinbutton changed after input. Check the displayed value first. If needed, focus its fresh ref with tab_computer left_click and use ArrowUp or ArrowDown. Verify again.");
      return fail("The site changed or replaced the field after input. Check the result before retrying.");
    }
  } else if (item.kind === "link") {
    // An approved hyperlink follows its actual HTTPS address in the bound tab.
    // Page-provided click handlers do not run on this automatic path.
    location.assign(item.destination);
  } else {
    element.click();
  }
  feedback();
  const dispatch = pointer ? (command.action === "key" ? "key" : command.action === "scroll_to" ? "scroll" : "pointer") :
    item.kind === "link" ? "navigate" : command.op === "click" ? "click" : undefined;
  return {ok:true,data:{status:"dispatched",action:command.op,...(dispatch ? {dispatch} : {})}};
}
