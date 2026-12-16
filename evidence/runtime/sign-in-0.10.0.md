# YOLO sign-in and tab status

16 December 2026 · [Usage](../../README.md#sign-in-in-yolo) · [Field reference](../../skills/codex-chrome-companion/references/shared-tab.md#sign-in) · [Test inventory](tool-coverage-0.10.0.json)

A direct main Chrome task can encounter a sign-in page without changing the profile's review setting. Earlier versions stopped at the URL or the first protected field. The new view reports the verified origin, sign-in step, supported fields and recognized choices. A field reports whether it matches the browser's [autofill state](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:autofill). This signal disappears when the field is edited. A false result says nothing about which accounts Chrome has saved.

## How to use it

Ask Codex to use main Chrome to fill the sign-in form on a named site. For a task that only calls for reading a page, discovering a login screen does not authorize using a credential.

1. Verify the selected origin and YOLO mode. Use `tab_read` to identify username, current password, verification or handoff. The options are hints based on common English labels. Embedded frames and shadow trees do not receive sign-in references.
2. Prefer a field already autofilled by Chrome. Otherwise, `tab_fill` with the field reference, exact origin and `signIn:"chrome"` focuses it for Chrome. Read again. Focus alone cannot force a suggestion or prove a successful login. [Chrome Password Manager](https://support.google.com/chrome/answer/95606?hl=en) owns account selection and biometric checks. The [public extension API catalog](https://developer.chrome.com/docs/extensions/reference/api) provides no general saved-password reader.
3. When the user explicitly supplied a value for this origin, `signIn:"username"` or `signIn:"password"` and `text` can fill one eligible field. Direct typing passes text through the model, tool client, local bridge, isolated script and intended website. Chat, panel history and tool transcripts can retain it. Prefer saved autofill for real credentials. Keep secrets out of logs, examples, saved tasks and support reports.
4. The action returns a receipt. The website can react immediately to input. Companion does not click submit or automate security challenges. Finish those steps in Chrome and read the requested page again.

## What was checked

The worker derives permission from the automatic channel, checks foreground ownership and site policy, and pins dispatch to the [same document](https://developer.chrome.com/docs/extensions/reference/api/scripting). The page checks the form owner, destination, control identity, visibility, hit target and field type again after focus. A new read or a successful action invalidates the old references. Direct entry requires a same-origin HTTPS POST form. A page that uses JavaScript alone may still offer focus for [recognized username and current-password inputs](https://web.dev/articles/sign-in-form-best-practices).

The sign-in view uses a fixed vocabulary. The text extractor, page title, arbitrary labels, input values and arbitrary site messages are excluded from this view. The debugger and recording are cleared on a recognized sign-in read. The extension does not retrieve passwords from Chrome storage. These checks cannot establish that a site is trustworthy. Only fill credentials for the user's intended site.

The [field tests](../../tests/connection/shared_extension.test.mjs) use synthetic pages and simulate the autofill flag with a getter that fails on attempts to read the password. The [Chrome for Testing workflow](../../tests/shared_tab_smoke.mjs) uses a random single-use marker on a local HTTPS page. It checks focus, typing, absence of submission, stale references, origin mismatch, redacted extraction, debugger refusal and ordinary-session denial. Neither real saved credentials nor a biometric challenge were exercised.

## Other findings from the documentation and logs

| Opportunity | Decision |
| --- | --- |
| [Split view and frozen tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs) | Implemented. Listings include a split identifier or a frozen flag when Chrome provides them. Group reads skip frozen pages and report partial coverage. A split identifier helps distinguish panes without sharing another tab. |
| [Virtual lists](https://web.dev/articles/virtualize-long-lists-react-window) | A future bounded history reader could track overlap between adjacent windows and stop on ambiguous repeated rows. The [current extractor](text-reader-0.9.0.md) reports limits for unloaded content. |
| [Passkey conditional UI](https://developer.chrome.com/docs/identity/webauthn-conditional-ui) | The reader recognizes common passkey options. The site and Chrome perform authentication. |
| [WebMCP updates](https://developer.chrome.com/docs/ai/webmcp/updates) | Evaluate read-only discovery separately. A site advertising a tool does not authorize its execution. |
