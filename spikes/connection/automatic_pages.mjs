import { readFileSync } from 'node:fs';

// Static decoration only. The offline guide remains usable if an older
// installation is missing the bundled artwork.
function landscape() {
  try {
    return readFileSync(new URL('../../extension/shared-tab/flight.svg', import.meta.url), 'utf8');
  } catch {
    return '';
  }
}
const art = landscape();
const ORIGIN = 'https://companion.test';
export const HOME = ORIGIN + '/';
const pages = new Set(['/', '/guide', '/privacy', '/search']);

export function demoURL(url) {
  if (url.origin !== ORIGIN || url.username || url.password || !pages.has(url.pathname)) return false;
  if (url.pathname !== '/search') return url.search === '';
  const params = [...url.searchParams];
  return params.length === 0 || (params.length === 1 && params[0][0] === 'q' && params[0][1].length <= 200);
}

function escapeHTML(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function demoDocument(url) {
  const search = '<form action="/search" method="get" role="search" aria-label="Search the library"><label>Search the library <input type="search" name="q" maxlength="200" placeholder="Try privacy or browser"></label><button>Search</button></form>';
  let title, content;
  if (url.pathname === '/') {
    title = 'Companion library';
    content = `<p>Browse the reading guide or search this offline library in a fresh Chrome profile.</p><p><a href="/guide">Reading guide</a></p>${search}<details><summary>Browser controls</summary><p>Native disclosure controls work in this window. Ask Codex to follow a link, search this library or go back.</p></details>`;
  } else if (url.pathname === '/guide') {
    title = 'Reading guide';
    content = `<p>Read a page, follow a link, or search the library for privacy.</p><p><a href="/privacy">Privacy notes</a></p>${search}`;
  } else if (url.pathname === '/privacy') {
    title = 'Privacy notes';
    content = '<p>The automatic browser opens a fresh disposable Chrome profile.</p><p><a href="/">Library home</a></p>';
  } else {
    title = 'Library search results';
    const query = url.searchParams.get('q') || '';
    content = `<p>Results for ${escapeHTML(query)}.</p>${/privacy|browser|profile/i.test(query) ? '<p><a href="/privacy">Privacy notes</a></p>' : '<p>No matching articles.</p>'}${search}`;
  }
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root {
  color-scheme:light dark;
  --page:light-dark(#f9fbf8,#171c1b);
  --ink:light-dark(#192a26,#f2f6f3);
  --quiet:light-dark(#50635d,#b2c5bd);
  --accent:light-dark(#10614e,#91e0c1);
  --border:light-dark(#82958d,#788e85);
  --line:light-dark(#d8e2dc,#3c4844);
}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:17px/1.55 system-ui,sans-serif}
main{max-width:780px;margin:clamp(32px,12vh,160px) auto;padding:0 clamp(22px,6vw,60px)}
header{display:flex;align-items:center;gap:16px;padding-bottom:20px;border-bottom:1px solid var(--line)}
h1{flex:1;font-size:clamp(29px,4vw,46px);line-height:1.1;letter-spacing:-.035em;font-weight:650;margin:0;text-wrap:balance}
header svg{width:100%;display:block}
header div{width:42%;min-width:0}
p{color:var(--quiet);overflow-wrap:anywhere}
a,summary{color:var(--accent);font-weight:600;text-underline-offset:4px}
form {display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-block:26px}
label{font-weight:550;font-size:15px;flex:1 1 200px}
input,button{font:inherit;font-size:16px;padding:10px 14px;border-radius:10px;height:46px}
input{width:100%;margin-top:7px;font-weight:400;border:1px solid var(--border);background:var(--page);color:inherit}
input::placeholder{color:var(--quiet)}
button{background:var(--accent);color:var(--page);border:0;cursor:pointer;font-weight:600;padding-inline:22px}
button:hover{box-shadow:0 4px 10px -3px #14272145}
details{border-top:1px solid var(--line)}
summary{cursor:pointer;padding:16px 0}
details p{margin:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
::selection{background:var(--accent);color:var(--page)}
@media(max-width:540px){
  header{flex-direction:column-reverse;align-items:flex-start}
  header div{width:min(85%,260px);margin-inline:auto}
  form button{flex-grow:1}
}
</style></head>
<body><main><header><h1>${title}</h1>${url.pathname==='/' && art?'<div aria-hidden="true">'+art+'</div>':''}</header>${content}</main></body></html>`;
}
