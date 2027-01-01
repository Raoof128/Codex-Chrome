// Rank controls from a normal read against a plain-language description.
// Pure and local: the same controls and words always give the same order, and
// page labels are only ever compared as text.
const digits = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
const normalise = text => String(text ?? "").slice(0,512)
  .replace(/(\p{Ll})(\p{Lu})/gu,"$1 $2").normalize("NFKD").replace(/[\p{M}\u0640]/gu,"").toLowerCase()
  .replace(/[۰-۹٠-٩]/g, digit => digits.indexOf(digit) % 10).replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/ة/g,"ه")
  .replace(/[×✕✖]/g," x ").replace(/[^\p{L}\p{N}]+/gu," ").trim()
  // Two-word verbs must join before "in" and "up" are dropped as filler.
  .replace(/\b(?:sign|log) ?in\b/g,"signin").replace(/\b(?:sign|log) ?(?:out|off)\b/g,"signout").replace(/\bsign ?up\b/g,"signup")
  .replace(/\b(check|tick|text|combo|drop) (box|down)\b/g,"$1$2");

const stem = word => !/^[a-z]{4,}$/.test(word) ? word : word.endsWith("ies") ? word.slice(0,-3) + "y" :
  /(?:ss|x|ch|sh)es$/.test(word) ? word.slice(0,-2) : /[^su]s$/.test(word) ? word.slice(0,-1) : word;
const split = text => text ? text.split(" ").map(stem) : [];

const stop = new Set(("a an the of to on in at for with by from my me your this that these those it its is and or " +
  "please click press tap thing control near beside under above labelled called named " +
  "را از به در و با برای این آن").split(" "));

// Reviewed by hand. Add a word only when the two really are used for one control.
const synonyms = new Map();
for (const group of ["search find magnifier magnifying", "menu hamburger more option", "basket cart bag",
  "signin login", "next continue", "close dismiss x", "delete remove bin trash", "setting preference gear cog",
  "send submit post", "profile account avatar", "upload attach", "tick check toggle"]) {
  const words = group.split(" ");
  for (const word of words) synonyms.set(word,new Set(words));
}
const roles = new Map();
for (const [names,kinds] of [["button btn دکمه",["button"]], ["field textbox textfield input box فیلد کادر",["field","editor"]],
  ["link لینک",["link"]], ["checkbox tickbox",["checkbox","switch"]], ["radio",["radio"]], ["switch",["switch","checkbox"]],
  ["dropdown select combobox",["select","combobox"]]])
  for (const name of names.split(" ")) roles.set(name,kinds);
const ordinals = new Map();
"first second third fourth fifth sixth seventh eighth ninth tenth".split(" ").forEach((word,i) => {
  ordinals.set(word,i);
  ordinals.set((i + 1) + (["st","nd","rd"][i] ?? "th"),i);
});
ordinals.set("last",-1);

// One typo: a changed, missing, extra or swapped letter.
function near(a, b) {
  if (a.length < 5 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rest = (x, y) => a.slice(i + x) === b.slice(i + y);
  return rest(1,1) || rest(1,0) || rest(0,1) || (a[i] === b[i+1] && a[i+1] === b[i] && rest(2,2));
}

// A prefix gets the same word score as a full token. Only a whole
// matching label can be called exact after the words are combined.
function grade(word, list) {
  if (list.includes(word) || (word.length >= 3 && list.some(other => other.startsWith(word)))) return 3;
  if (list.some(other => synonyms.get(word)?.has(other))) return 2;
  return list.some(other => near(word,other)) ? 1 : 0;
}

export function rank(controls, query, limit = 20) {
  // "next" is filler only in "next to". On its own it names a button.
  const all = split(normalise(query).replace(/\bnext to\b/g,"near"));
  const hints = new Set(all.flatMap(word => roles.get(word) ?? []));
  const terms = all.filter(word => !stop.has(word) && !roles.has(word));
  const items = (Array.isArray(controls) ? controls : []).map((control, order) => {
    const label = split(normalise(control.label));
    return {control,order,label,name:label.filter(word => !stop.has(word)).join(" "),
      fits:hints.has(control.kind) || hints.has(control.role),
      around:split(normalise([control.context, ...(control.options ?? []).slice(0,30)].filter(Boolean).join(" ").slice(0,512)))};
  });
  // Keep "First name" literal without letting that field capture "first delete".
  const literal = terms.join(" ");
  const position = terms.find(word => ordinals.has(word));
  const named = position && items.some(item => (!hints.size || item.fits) && (item.name === literal ||
    (terms.length > 1 && (" " + item.name + " ").includes(" " + literal + " "))));
  const ordinal = named ? undefined : position;
  const words = terms.filter(word => word !== ordinal);
  if (!words.length && !hints.size) return [];
  const phrase = words.join(" ");

  const found = [];
  for (const item of items) {
    const {fits} = item;
    if (!words.length) {
      if (fits) found.push({...item,tier:2,score:0});
      continue;
    }
    let score = 0, matched = 0, inLabel = 0, weakest = 3;
    for (const word of words) {
      const own = grade(word,item.label);
      const other = own === 3 ? 0 : grade(word,item.around);
      const best = Math.max(own,other);
      if (!best) continue;
      matched++;
      if (own) inLabel++;
      weakest = Math.min(weakest,best);
      // A name counts for more than the text around it.
      score += Math.max(own * 4, other);
    }
    // Context alone never picks a control, and most of the words must land.
    if (!inLabel || matched * 2 < words.length) continue;
    const exact = item.name === phrase && (!hints.size || fits);
    const tier = matched < words.length || weakest === 1 ? 1 : exact ? 3 : 2;
    score += (item.name === phrase ? 20 : 0) + (hints.size ? fits ? 6 : -6 : 0) - Math.min(item.label.length,20) * 0.1;
    found.push({...item,tier,score});
  }
  found.sort((a,b) => b.tier - a.tier || b.score - a.score || a.order - b.order);
  let chosen = found;
  if (ordinal !== undefined && found.length) {
    // Count among equally good matches, in the order the page shows them.
    const peers = found.filter(item => item.tier === found[0].tier && item.score >= found[0].score - 1)
      .sort((a,b) => a.order - b.order);
    const pick = peers.at(ordinals.get(ordinal));
    chosen = pick ? [pick] : [];
  }
  return chosen.slice(0,Math.max(0,Math.min(limit,20)))
    .map(item => ({...item.control, match:["related","related","close","exact"][item.tier]}));
}
