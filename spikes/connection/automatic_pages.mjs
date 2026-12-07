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
  const search = '<form action="/search" method="get" role="search" aria-label="Search the library"><label>Search the library <input type="search" name="q"></label><button>Search</button></form>';
  let title, content;
  if (url.pathname === '/') {
    title = 'Companion library';
    content = `<p>Browse the guide or search this offline library.</p><p><a href="/guide">Reading guide</a></p>${search}<details><summary>Browser controls</summary><p>Native disclosure controls work in this window.</p></details>`;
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
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><style>body{margin:8vh auto;padding:0 24px;max-width:42em;font:18px/1.6 system-ui;color:#222}input,button{font:inherit}details{margin:1.5em 0}summary{cursor:pointer}a{color:#174e91}</style><main><h1>${title}</h1>${content}</main></html>`;
}
