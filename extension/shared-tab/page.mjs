// Serialized by chrome.scripting.executeScript into the extension's isolated
// world. Page scripts cannot reach the reference map or pass code to this API.
export async function operatePage(origin, sessionKey, phase, command = {}, allowSignIn = false, background = false) {
  // Playwright passes one argument for the disposable public reader.
  // The extension supplies the same fixed parameters as individual arguments.
  if (Array.isArray(origin)) [origin, sessionKey, phase, command] = origin;
  const fail = error => ({ok: false, error});
  // Only the service worker can opt a permitted automatic operation into
  // hidden-page access. Public readers and manual grants stay visible-only.
  const available = () => document.visibilityState === "visible" ||
    (document.visibilityState === "hidden" && (background === true || command.op === "group"));
  if (window !== window.top || document.prerendering || !available() ||
      location.protocol !== "https:" || location.origin !== origin) {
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
    return fail("This page is unavailable for sharing.");
  }

  const clean = (value, max) => String(value ?? "").slice(0, Math.max(512,max * 4)).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).toWellFormed();
  const sensitive = /password|passwd|passcode|one.time|verification.?code|credit.?card|card.?number|security.?code|payment|cvv|cvc|cc.number|cc.exp|\botp\b|secret.?key|access.?token/i;
  const purchase = /place (?:your )?order|buy now|proceed to checkout|pay now|confirm purchase|submit order|complete purchase/i;
  const editors = '[contenteditable]:not([contenteditable="false" i]),[role="textbox" i],[role="searchbox" i]';
  const excluded = 'script,style,noscript,template,svg,canvas,iframe,object,embed,pre,code,textarea,select,' + editors;
  const customControl = '[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=option],[role=switch],[role=checkbox],[role=radio]';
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

  function labelledBy(element) {
    const ids = element.getAttribute("aria-labelledby");
    if (!ids) return "";
    const root = element.getRootNode();
    return clean(ids.slice(0,512).trim().split(/\s+/).slice(0,4).map(id => {
      const label = root.getElementById(id);
      return label && visible(label) ? visibleWords(label,140) : "";
    }).join(" "),140);
  }
  function caption(element) {
    return clean(element.getAttribute("aria-label") ||
      (element.labels && Array.from(element.labels).slice(0, 3).map(label => visibleWords(label, 140)).join(" ")) ||
      (element instanceof HTMLInputElement && ["submit","button"].includes(element.type) ? element.value : "") ||
      (element.tagName === "INPUT" || element.tagName === "TEXTAREA" ? element.placeholder : visibleWords(element, 140)) ||
      labelledBy(element) || element.getAttribute("title") || element.getAttribute("data-tooltip") ||
      element.querySelector("img[alt]")?.alt, 140);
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
    if (!(element instanceof HTMLElement) || !visible(element) || element.matches(":disabled") ||
        element.closest('[aria-disabled="true" i],[contenteditable]:not([contenteditable="false" i])') ||
        element.parentElement?.closest(editors)) return null;
    // A click on a nested role can activate an enclosing link, disclosure,
    // submitter or label. Only review the actual native control, including a
    // labelled input. Recheck the composed ancestry even after preparation.
    if (element instanceof HTMLLabelElement) return null;
    for (let owner = element.assignedSlot || element.parentElement; owner;
      owner = owner.assignedSlot || owner.parentElement || owner.getRootNode().host) {
      if (owner.matches("a,button,summary") ||
          (owner instanceof HTMLLabelElement && owner.control !== element)) return null;
    }
    const label = caption(element);
    if (!label || sensitive.test(label) || purchase.test(label)) return null;

    let kind = "button", destination = "", choices, selection;
    if (element instanceof HTMLAnchorElement) {
      // A base target also affects links with no explicit target.
      const target = element.target || document.querySelector("base[target]")?.target || "_self";
      if (!element.hasAttribute("href") || !["_self","_top"].includes(target.toLowerCase())) return null;
      const url = urlOf(element.href);
      if (!url || url.protocol !== "https:" || url.origin !== origin || url.username || url.password) return null;
      kind = element.hasAttribute("download") ? "download" : "link";
      destination = url.href;
    } else if ((element instanceof HTMLInputElement && ["search","text"].includes(element.type)) ||
               element instanceof HTMLTextAreaElement) {
      const semantics = [element.name,element.id,element.autocomplete,element.getAttribute("inputmode"),label].join(" ");
      if (element.readOnly || element.matches('[aria-readonly="true" i]') || /otp/i.test(semantics) || sensitive.test(semantics) ||
          /\b(?:email|username|address|phone|postal|account|iban|pin|card|expiry|ssn|birth|numeric|transaction)\b/i.test(semantics) ||
          (element.autocomplete && !["on","off"].includes(element.autocomplete))) return null;
      kind = "field";
    } else if (element instanceof HTMLInputElement && element.type === "file") {
      if (element.webkitdirectory || sensitive.test(element.name+" "+element.id)) return null;
      kind = "upload";
    } else if (element instanceof HTMLSelectElement) {
      if (element.multiple || element.options.length > 100 ||
          sensitive.test([element.name,element.id,element.autocomplete].join(" ")) ||
          (element.autocomplete && !["on","off"].includes(element.autocomplete))) return null;
      kind = "select";
      selection = Array.from(element.options, option => [
        clean(option.label,140), option.value, option.matches(":disabled") || option.label.length > 140 || option.value.length > 512 || Boolean(option.closest("[hidden]"))
      ]);
      if (selection.some(([,value]) => value.length > 512)) return null;
      choices = selection.filter(([name,,disabled]) => name && !disabled && !sensitive.test(name)).map(([name]) => name);
    } else if (element instanceof HTMLInputElement && ["checkbox","radio"].includes(element.type)) {
      if (sensitive.test(element.name+" "+element.id)) return null;
      kind = element.type;
      selection = element.checked;
    } else if (!(element instanceof HTMLButtonElement ||
                 (element instanceof HTMLInputElement && ["submit","button"].includes(element.type)) ||
                 (!element.matches("input,option") && element.matches("summary," + customControl)))) return null;

    // Never turn a submit button into a cross-origin or new-window form action.
    const form = element.form;
    let action = "", method = "";
    if (form) {
      // Named controls can mask form.action, form.target and even getAttribute.
      const attr = key => Element.prototype.getAttribute.call(form,key);
      const target = (element.getAttribute("formtarget") || attr("target") || document.querySelector("base[target]")?.target || "_self").toLowerCase();
      if (!["_self","_top"].includes(target)) return null;
      const raw = element.getAttribute("formaction") ?? attr("action");
      let url;
      try { url = raw ? new URL(raw,document.baseURI) : new URL(location.href); } catch { return null; }
      if (!url || url.origin !== origin || url.protocol !== "https:" || url.username || url.password) return null;
      action = url.href;
      method = attr("method");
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
    const submitValue = element.type === "submit" ? element.value : "";
    const state = {};
    if (element.matches(customControl)) state.role = element.getAttribute("role");
    for (const key of ["expanded","selected","pressed","checked"]) {
      const value = element.getAttribute("aria-" + key);
      if (value === "true" || value === "false") state[key] = value === "true";
      else if (value === "mixed" && ["pressed","checked"].includes(key)) state[key] = value;
    }
    const signature = JSON.stringify([kind,label,context,shopping,destination,action,selection,element.selectedIndex,element.id,element.name,element.type,submitValue,element.getAttribute("formmethod"),method,state,element.getAttribute("aria-controls")]);
    return {kind,label,context,destination,signature,choices,selection,state};
  }

  // A pane grant only lives in the isolated world of this document. The caller
  // supplies a random reference, never a selector or executable expression.
  const stale = () => fail("The pane changed. Run tab_regions again.");
  if (viewport && (current?.sessionKey !== sessionKey || current.href !== location.href ||
      Date.now() >= current.expiresAt)) return stale();
  const protectedField = el => el.matches("input,textarea") && visible(el) &&
    (el.type === "password" || /otp/i.test([el.name,el.id,el.autocomplete].join(" ")) ||
     sensitive.test([el.id,el.name,el.autocomplete,el.getAttribute("aria-label")].join(" ")));
  function guard(container) {
    const fields = container.querySelectorAll("input,textarea");
    if (fields.length > 2000) return false;
    for (const field of fields) if (protectedField(field)) return false;
    return true;
  }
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
      canScroll:() => guard(document)};
  }
  const fieldError = () => fail("This page contains a protected field.");
  // Only the worker chooses sign-in mode. Return a fixed vocabulary even if
  // labels, error messages or headings contain account data or echoed input.
  const signInRoute = passwordRoute || /\/(?:log[-_]?in|sign[-_]?in|signon)(?:[./]|$)/i.test(location.pathname);
  const visibleInput = selector => Array.prototype.some.call(document.querySelectorAll(selector), visible);
  const hasPassword = loginAllowed && visibleInput('input[type="password" i]');
  const hasUsername = loginAllowed && visibleInput('input[autocomplete~="username" i]');
  const verification = loginAllowed && visibleInput('input[autocomplete~="one-time-code" i]');
  if (signInRoute && !loginAllowed) return fail("This page is unavailable for sharing.");
  if (signInRoute || hasPassword || hasUsername || verification || command.signIn !== undefined) {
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
        document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2) === element &&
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
  if (!guard(document)) return fieldError();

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
        if (!el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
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
      if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0" ||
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
    const controls = [], links = [], panes = [], rows = [], structure = [];
    const terms = command.op === "locate" ? clean(command.query,80).toLowerCase().split(/\s+/).filter(Boolean) : [];
    const encoder = new TextEncoder();
    const query = clean(command.query, 80).normalize("NFC").toLowerCase();
    let visited = 0, length = 0, pending = false, shadows = 0, frames = 0;
    let draftAreas = 0, canvases = 0;
    const root = scoped ? saved.element : document.body;
    const skip = '[hidden],[inert],[aria-hidden="true"],script,style,noscript,template,svg,canvas,iframe,object,embed,textarea,select,input,' + editors;
    const parentOf = el => el.parentElement || el.getRootNode().host;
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
    function inspectControl(node) {
      if (scoped || discovery || !node.matches("a[href],button,input,textarea,select,summary," + customControl)) return;
      if (viewport && !hit(node,node.getBoundingClientRect(),bounds(node))) return;
      const item = describe(node);
      if (!item) return;
      const haystack=[item.label,item.context,item.kind,item.state.role].join(" ").toLowerCase();
      if (terms.length ? !terms.every(term => haystack.includes(term)) : query && !haystack.includes(query)) return;
      const list = item.kind === "link" ? links : controls;
      if (list.length >= (list === links ? 140 : 100)) { reasons.add("control_limit"); return; }
      // Keep action references visually distinct from tab and pane UUIDs.
      const ref = "ctrl_" + crypto.randomUUID();
      references.set(ref,{element:node,signature:item.signature});
      const box = node.getBoundingClientRect();
      list.push({ref,kind:item.kind,label:item.label,...item.state,
        ...(command.op === "page" ? {box:[box.x,box.y,box.width,box.height].map(Math.round)} : {}),
        ...(item.choices ? {options:item.choices} : {}),
        ...(typeof item.selection === "boolean" ? {checked:item.selection} : {}),
        ...(item.context ? {context:item.context} : {})});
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
    if (command.op === "page") {
      data.viewport=[innerWidth,innerHeight];
      data.structure=[];
      for (const row of structure) {
        if (encoder.encode(JSON.stringify(data)).length > 24000) { reasons.add("byte_limit"); break; }
        data.structure.push(row);
      }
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
    rememberRead(references,regions);
    return {ok:true,data};
  }

  if (!current || current.sessionKey !== sessionKey || current.href !== location.href || Date.now() >= current.expiresAt) return fail("Read the shared tab again.");
  if (current.signIn) return fieldError();
  const entry = current.references.get(command.ref);
  if (!entry) return fail("Unknown or expired control. Use tab_read or tab_locate and copy the exact ref from the matching control.");
  const element = entry?.element;
  if (!element?.isConnected) return fail("Read the shared tab again.");
  const item = describe(element);
  if (!item || entry.signature !== item.signature) return fail("The target changed. Read the shared tab again.");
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
  if (precise && !element.contains(document.elementFromPoint(command.x,command.y)))
    return fail("The chosen point is outside the control. Check tab_page again.");
  const downloading=command.op === "download" && ["link","download"].includes(item.kind);
  const uploading=command.op === "upload" && item.kind === "upload";
  let end;
  if (pointer && command.action === "drag") {
    const target=current.references.get(command.to);
    if (!target || target.signature !== describe(target.element)?.signature) return fail("Read the drag target again.");
    end=target.element;
  }
  if (!(pointer || uploading || downloading || choice !== undefined || (command.op === "click" && !["field","select","upload","download"].includes(item.kind)) || (command.op === "fill" && item.kind === "field" &&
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
    const autoLink = command.op === "click" && url && !url.search && !url.hash && !url.pathname.includes("%") && !/cart|basket|add|remove|delete|save|logout|signout|order|checkout|subscribe|cancel|pay|confirm|purchase|authorize|auth|token|verify|submit|send|approve|accept|connect|revoke|reset/i.test(url.pathname + " " + item.label);
    return {ok:true,data:{kind:item.kind,label:item.label,
      context:pointer ? [command.action,command.shift && "Shift",command.key,command.repeat && "×"+command.repeat,
        precise && [command.x,command.y].join(", "),end && caption(end),item.context].filter(Boolean).join(" · ") :
        uploading ? "The site may upload your selected file immediately." : item.context,
      needsDownload:downloading, disclosure:command.op === "click" && element.matches("summary"),
      autoLink:Boolean(autoLink),
      ...(choice !== undefined ? {option:command.option} : {}),
      ...(url ? {destination:url.origin + url.pathname} : {})}};
  }
  if (phase !== "apply") return fail("Unknown action.");
  current.references.clear();
  if (downloading) {
    const address = new URL(item.destination);
    if (address.origin !== origin || !/\.(pdf|csv|xlsx?|docx?|pptx?|txt|jpe?g|png|webp|gif|zip)$/i.test(address.pathname))
      return fail("Use a supported same-site file link.");
    return {ok:true,data:{url:address.href}};
  }
  if (!precise && (item.kind !== "link" || pointer)) {
    element.scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
    const r = element.getBoundingClientRect();
    const x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
    const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !element.contains(hit)) return fail("The control is covered. Reveal it and read the shared tab again.");
  }
  if (uploading) {
    const {name,type,data} = command.file || {};
    if (!name || name.length>180 || name.startsWith(".") || /[\\/\p{C}]/u.test(name) ||
        !/\.(png|jpe?g|webp|gif|pdf|txt|csv|xlsx|docx|pptx)$/i.test(name) ||
        (command.imagesOnly && !/\.(png|jpe?g|webp|gif)$/i.test(name)) || typeof data !== "string" || data.length>13981016)
      return fail("Choose a supported document or image up to 10 MB.");
    const bytes=Uint8Array.from(atob(data),ch=>ch.charCodeAt(0));
    if (bytes.length>10485760) return fail("The file exceeds 10 MB.");
    const transfer=new DataTransfer();
    transfer.items.add(new File([bytes],name,{type}));
    element.files=transfer.files;
    element.dispatchEvent(new Event("input",{bubbles:true}));
    element.dispatchEvent(new Event("change",{bubbles:true}));
    return {ok:true,data:{status:"attached",bytes:bytes.length}};
  } else if (pointer) {
    const point=el=>{
      const r=el.getBoundingClientRect();
      const x=Math.round(r.left+r.width/2), y=Math.round(r.top+r.height/2);
      return el.contains(document.elementFromPoint(x,y)) ? {clientX:x,clientY:y} : null;
    };
    const xy=precise ? {clientX:command.x,clientY:command.y} : point(element);
    if (!xy) return fail("Reveal the target and read the page again.");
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
        if (!element.isConnected || document.activeElement!==element) return fail("Keyboard focus changed. Check the result.");
        element.dispatchEvent(new KeyboardEvent("keydown",{key,shiftKey,repeat:i>0,code:command.key,bubbles:true,cancelable:true}));
      }
      element.dispatchEvent(new KeyboardEvent("keyup",{key,shiftKey,code:command.key,bubbles:true,cancelable:true}));
    } else if (command.action === "drag") {
      const dest=point(end);
      if (!dest) return fail("Reveal both controls and read again.");
      const dataTransfer=new DataTransfer();
      for (const type of ["dragstart","dragover","drop","dragend"]) {
        const source=type==="dragstart" || type==="dragend";
        (source ? element : end).dispatchEvent(new DragEvent(type,{...(source?xy:dest),shiftKey,dataTransfer,bubbles:true,cancelable:true}));
      }
    } else if (command.action === "right_click") mouse("contextmenu");
    else if (command.action === "left_click") {
      // Custom menus can act on mouse-down. Stop the gesture if a handler
      // changes the reviewed control or opens an overlay over it.
      const unchanged = () => available() && current.href === location.href && guard(document) &&
        element.contains(document.elementFromPoint(xy.clientX,xy.clientY)) &&
        describe(element)?.signature === item.signature;
      mouse("mousedown");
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
  } else if (command.op === "fill") {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const type = element.type;
    const sameField = () => element.isConnected && element.type === type && current.href === location.href &&
      available() && !element.matches(":autofill");
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, command.text);
    element.dispatchEvent(new InputEvent("input", {bubbles:true,composed:true,inputType:"insertReplacementText"}));
    if (sameField()) element.dispatchEvent(new Event("change", {bubbles:true}));
    // Controlled inputs may revert in a microtask. Yield without relying on
    // animation frames or background timers, and never repeat the edit.
    await Promise.resolve();
    if (!sameField() || !guard(document) || element.value !== command.text)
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
