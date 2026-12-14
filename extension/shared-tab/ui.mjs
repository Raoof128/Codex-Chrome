// These paths are packaged constants. Remote titles, prompts and page text
// are always inserted with textContent, never interpreted as markup or SVG.
const paths = {
  chat: "M20 14a4 4 0 0 1-4 4H9l-6 3 1.2-5A5 5 0 0 1 3 13V8a5 5 0 0 1 5-5h7a5 5 0 0 1 5 5z M8 9h7M8 13h4",
  flash: "M14 2 4 14h7l-1 8 10-13h-7z",
  shield: "m12 2 8 3v6c0 5-4.5 9-8 11-3.5-2-8-6-8-11V5z M8.5 11.5l2.5 2.4 4.8-5",
  stop: "M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2Z",
  plus: "M12 5v14M5 12h14",
  arrow: "m9 6 6 6-6 6",
  use: "M5 18 18 5 M6 5h12v12",
  up: "M12 20V4M5 11l7-7 7 7",
  down: "m6 9 6 6 6-6",
  page: "M6 3h8l5 5v13H5V3h1 M14 3v6h5M9 13h6M9 17h4",
  tabs: "M7 7V5q0-2 2-2h10q2 0 2 2v9q0 2-2 2h-2M5 8h10q2 0 2 2v9q0 2-2 2H5q-2 0-2-2v-9q0-2 2-2ZM3 12h14",
  list: "M10 6h10M10 12h10M10 18h10M3 5l1.5 1.5L7 4M3 11l1.5 1.5L7 10M3 17l1.5 1.5L7 16",
  record: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
  time: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v5l3 2",
  clock: "M3 11a9 9 0 1 1 1.7 6M3 5v6h6M12 7v5l3 2",
  globe: "M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 1 0 0-19M12 2.5c-5.5 5-5.5 14 0 19 5.5-5 5.5-14 0-19ZM3 12h18",
  panel: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM14 4v16",
  edit: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  close: "m6 6 12 12M6 18 18 6",
  paperclip: "M20 11 11 20a5.6 5.6 0 0 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2 2 0 0 1-3-3l8-8",
  check: "m4 12 5 5L20 6",
  copy: "M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2ZM16 5V4q0-2-2-2H5Q3 2 3 4v10q0 2 2 2",
  play: "m7 4 13 8-13 8z",
  pause: "M8 5v14M16 5v14",
  bell: "M5 10a7 7 0 0 1 14 0c0 4 1 5 2 7H3c1-2 2-3 2-7ZM10 21h4",
  sliders: "M4 7h7M15 7h5M4 17h4M12 17h8M11 5h4v4h-4zM8 15h4v4H8z",
};
export const el = (id) => document.getElementById(id);
export function glyph(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({
    viewBox: "0 0 24 24",
    class: "glyph",
    "aria-hidden": "true",
    fill: name === "stop" ? "currentColor" : "none",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": "1.75",
  }))
    svg.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
export function label(button, text, name) {
  if (button.textContent === text && button.dataset.currentIcon === name) return;
  button.dataset.currentIcon = name;
  button.replaceChildren(glyph(name), document.createTextNode(text));
}
export function signal(element, text, state) {
  if (element.textContent !== text) element.textContent = text;
  element.dataset.state = state;
}
for (const target of document.querySelectorAll("[data-icon]")) target.prepend(glyph(target.dataset.icon));
