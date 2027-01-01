// Fill several reviewed controls in one step.
// ctx is described in worker.mjs (context). Both functions return
// {ok:true,data} or {ok:false,error}. prepare() never changes the page.
//
// run() answers {ok:true,data:{status,done,total,fields}} once it has started:
// status "filled" or "incomplete"; each field has position (from 1), label and a
// status of "done", "unchanged", "failed", "unknown" or "not_attempted", with a
// reason for "failed" and "unknown". Values are never repeated in either.
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
const blocked = {protected:"This field is private. Leave it to the user.", purchase:"Purchase controls are left to the user.",
  disabled:"This control is disabled.", readonly:"This field is read-only.", has_content:"The editor already has content."};
const unknown = "Outcome unknown. Read the page and check before trying again.";
const reverted = "The site did not keep this value.";

// One read-only look at the form's controls, optionally accepting state changes
// that this form's own entries caused.
async function look(ctx, request) {
  const answer = await ctx.page("probe",{op:"form",...request});
  if (!answer.ok) throw Object.assign(Error(answer.error),{page:true});
  return answer.data;
}

const named = (position, label) => "Field " + position + (label ? " (" + label + ")" : "");

// The ordinary command for one field, the same one its own tool would send.
function actionFor(field) {
  const {ref} = field;
  if ("spin" in field) return {op:"fill",ref,text:String(field.spin),spin:field.spin};
  if ("text" in field) return {op:"fill",ref,text:field.text};
  if ("option" in field) return {op:"select_option",ref,option:field.option};
  return {op:"click",ref};
}

function step(field, row) {
  if (row.gone) return {error:"This control is unknown or expired. Each page-wide read replaces refs. Use tab_read again for the whole form."};
  if (row.blocked) return {error:blocked[row.blocked] ?? "This control cannot be used."};
  if (row.submit) return {error:"This control submits or resets the form. Use tab_click if the user asked for that."};
  if ("spin" in field) {
    if (row.kind !== "field" || row.role !== "spinbutton" || !Number.isInteger(field.spin) || field.spin < 0 || field.spin > 59)
      return {error:"Use spin only for a numeric spinbutton target from 0 through 59."};
    return {command:actionFor(field)};
  }
  if ("text" in field) return ["field","editor"].includes(row.kind) ? {command:actionFor(field)} :
    {error:"Text needs a text field."};
  if ("option" in field) return row.kind === "select" ? {command:actionFor(field)} :
    {error:"An option needs a dropdown. Use checked:true for a radio button."};
  const radio = row.kind === "radio" || row.role === "radio";
  // A link can carry a checkbox role. Following it is never part of a form.
  if (["link","download"].includes(row.kind) || !(["checkbox","radio"].includes(row.kind) || ["checkbox","switch","radio"].includes(row.role)) || row.checked === undefined)
    return {error:"checked needs a checkbox, switch or radio button."};
  if (radio && !field.checked) return {error:"A radio button cannot be cleared. Check the other choice instead."};
  return {command:actionFor(field), same:row.checked === field.checked};
}

// Check every field before any of them changes.
async function check(ctx, fields) {
  let rows;
  try {
    // Each side of the review gets one independent, synchronous page pass.
    ({rows} = await look(ctx,{refs:fields.map(field => field.ref),preflight:fields.map(actionFor)}));
  }
  catch (error) {
    // The page refused the look itself, so its own reason applies to the form.
    if (error.page) return {ok:false,error:error.message};
    throw error;
  }
  const refuse = (i, reason) => ({ok:false,error:named(i+1,rows[i]?.label) + ": " + reason + " Nothing was changed."});
  for (const [i,field] of fields.entries()) {
    const next = step(field,rows[i]);
    if (next.error) return refuse(i,next.error);
    if (rows[i].changed) return refuse(i,"The control changed. Use tab_read again.");
    if (rows[i].prepared !== true) return refuse(i,rows[i].error || "The field could not be checked.");
  }
  return {ok:true,rows};
}

export async function prepare(ctx, command) {
  const checked = await check(ctx,command.fields);
  if (!checked.ok) return checked;
  const away = [...new Set(checked.rows.map(row => row.recipient).filter(Boolean))];
  // Shown only in the toolbar review, in full, as tab_fill shows its draft.
  const fields = command.fields.map((field,i) => ({label:checked.rows[i].label,
    value:"checked" in field ? field.checked ? "Checked" : "Unchecked" : field.text ?? field.option ?? String(field.spin)}));
  return {ok:true,data:{kind:"form",label:"Fill " + fields.length + (fields.length === 1 ? " field" : " fields"),
    ...(away.length ? {context:"This form submits to " + away.join(", ")} : {}),fields,external:away.length > 0,
    // A tick is a click, which every mode except YOLO reviews. Its state can
    // change before it runs, so one that looks already set still counts.
    clicks:command.fields.some(field => "checked" in field || "spin" in field)}};
}

export async function run(ctx, command) {
  // A review can take a while, so check the whole form again.
  const checked = await check(ctx,command.fields);
  if (!checked.ok) return checked;
  const {fields} = command;
  const refs = fields.map(field => field.ref);
  // An earlier change event can be needed to load a dependent dropdown.
  const lastDependent = checked.rows.findLastIndex(row => row.deferred);
  // A run of matching ticks needs no apply. Look through it once, but avoid
  // rescanning every later dropdown (potentially thousands of options).
  const nextRefs = start => {
    let end = start;
    while (end < fields.length && "checked" in fields[end]) end++;
    return refs.slice(start,end+1);
  };
  const results = fields.map((_,i) => ({position:i+1,label:checked.rows[i].label,status:"not_attempted"}));
  const set = (i, status, reason) => Object.assign(results[i],{status},reason && {reason});
  let changed = false;
  // The review-time snapshot never crosses the approval boundary. Only reuse
  // the second preflight and the verification that just returned these rows.
  let remaining = checked.rows.slice();
  try {
    for (const [i,field] of fields.entries()) {
      let sent = false;
      try {
        if (!ctx.valid()) { set(i,"failed","Stopped before this field."); break; }
        const waiting = changed && "option" in field;
        // A matching spin or option can finish without a write or its follow-up
        // probe. Fetch the next rows only when the previous snapshot ran out.
        if (!remaining.length) {
          const pending = nextRefs(i);
          remaining = (await look(ctx,{refs:pending,rebase:pending})).rows;
        }
        let row = remaining.shift();
        // Applying a field rechecks its signature in the page. A no-op skips
        // that check, so refresh it explicitly before declaring it unchanged.
        if ("checked" in field && row.checked === field.checked)
          [row] = (await look(ctx,{refs:[field.ref]})).rows;
        // A dependent dropdown may still be loading. Poll reads only.
        for (let tries = 0; waiting && tries < 15 && !row.choices?.includes(field.option); tries++) {
          await pause(100);
          if (!ctx.valid()) break;
          [row] = (await look(ctx,{refs:[field.ref],rebase:[field.ref]})).rows;
        }
        if (!ctx.valid()) { set(i,"failed","Stopped before this field."); break; }
        const next = step(field,row);
        if (next.error) { set(i,"failed",next.error); break; }
        if (row.changed) { set(i,"failed","The control changed for another reason."); break; }
        if (next.same) { set(i,"unchanged"); continue; }
        sent = true;
        // Decide inside apply, after fresh checks on the live element. Ordinary
        // text fields still receive their input and change events every time.
        const skipIfSet = i >= lastDependent && ("option" in field || "spin" in field);
        const answer = await ctx.page("apply",{...next.command,keep:refs,...(skipIfSet && {skipIfSet})});
        if (!answer.ok) { set(i,"failed",answer.error); break; }
        if (skipIfSet && answer.data?.status === "unchanged") { set(i,"unchanged"); continue; }
        changed = true;
        await pause(80);
        const pending = nextRefs(i+1);
        const after = await look(ctx,{refs:pending,rebase:pending,expect:[field]});
        if (after.missed.length) { set(i,"failed",reverted); break; }
        remaining = after.rows;
        set(i,"done");
      } catch (error) {
        set(i,sent ? "unknown" : "failed",sent ? unknown : error.message);
        break;
      }
    }
    // One last look, for values the site puts back a moment later.
    const held = results.flatMap((result,i) => ["done","unchanged"].includes(result.status) ? [i] : []);
    if (held.length) {
      await pause(150);
      try {
        const {missed} = await look(ctx,{refs:[],expect:held.map(i => fields[i])});
        for (const i of held) if (missed.includes(refs[i])) set(i,"failed",reverted);
      } catch {
        for (const i of held) set(i,"unknown",unknown);
      }
    }
  } finally {
    // The form's references end with the form, as they do after any single action.
    try { await ctx.page("probe",{op:"form",end:true}); } catch { /* The document or session has gone. */ }
  }
  const done = results.filter(result => ["done","unchanged"].includes(result.status)).length;
  return {ok:true,data:{status:done === fields.length ? "filled" : "incomplete",done,total:fields.length,fields:results}};
}
