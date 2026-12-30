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
function step(field, row) {
  if (row.gone) return {error:"This control is unknown or expired. Use tab_read again."};
  if (row.blocked) return {error:blocked[row.blocked] ?? "This control cannot be used."};
  if (row.submit) return {error:"This control submits or resets the form. Use tab_click if the user asked for that."};
  const {ref} = field;
  if ("text" in field) return ["field","editor"].includes(row.kind) ? {command:{op:"fill",ref,text:field.text}} :
    {error:"Text needs a text field."};
  if ("option" in field) return row.kind === "select" ? {command:{op:"select_option",ref,option:field.option}} :
    {error:"An option needs a dropdown. Use checked:true for a radio button."};
  const radio = row.kind === "radio" || row.role === "radio";
  // A link can carry a checkbox role. Following it is never part of a form.
  if (["link","download"].includes(row.kind) || !(["checkbox","radio"].includes(row.kind) || ["checkbox","switch","radio"].includes(row.role)) || row.checked === undefined)
    return {error:"checked needs a checkbox, switch or radio button."};
  if (radio && !field.checked) return {error:"A radio button cannot be cleared. Check the other choice instead."};
  return {command:{op:"click",ref}, same:row.checked === field.checked};
}

// Check every field before any of them changes.
async function check(ctx, fields) {
  let rows;
  try { ({rows} = await look(ctx,{refs:fields.map(field => field.ref)})); }
  catch (error) {
    // The page refused the look itself, so its own reason applies to the form.
    if (error.page) return {ok:false,error:error.message};
    throw error;
  }
  const refuse = (i, reason) => ({ok:false,error:named(i+1,rows[i]?.label) + ": " + reason + " Nothing was changed."});
  const steps = [];
  for (const [i,field] of fields.entries()) {
    const next = step(field,rows[i]);
    if (next.error) return refuse(i,next.error);
    if (rows[i].changed) return refuse(i,"The control changed. Use tab_read again.");
    // An earlier field can load the options of a later dropdown.
    const later = i > 0 && next.command.op === "select_option" && !rows[i].choices.includes(field.option);
    if (!later) {
      const prepared = await ctx.page("prepare",next.command);
      if (!prepared.ok) return refuse(i,prepared.error);
    }
    steps.push(next);
  }
  return {ok:true,rows,steps};
}

export async function prepare(ctx, command) {
  const checked = await check(ctx,command.fields);
  if (!checked.ok) return checked;
  const away = [...new Set(checked.rows.map(row => row.recipient).filter(Boolean))];
  // Shown only in the toolbar review, in full, as tab_fill shows its draft.
  const fields = command.fields.map((field,i) => ({label:checked.rows[i].label,
    value:"checked" in field ? field.checked ? "Checked" : "Unchecked" : field.text ?? field.option}));
  return {ok:true,data:{kind:"form",label:"Fill " + fields.length + (fields.length === 1 ? " field" : " fields"),
    ...(away.length ? {context:"This form submits to " + away.join(", ")} : {}),fields,external:away.length > 0,
    // A tick is a click, which every mode except YOLO reviews. Its state can
    // change before it runs, so one that looks already set still counts.
    clicks:command.fields.some(field => "checked" in field)}};
}

export async function run(ctx, command) {
  // A review can take a while, so check the whole form again.
  const checked = await check(ctx,command.fields);
  if (!checked.ok) return checked;
  const {fields} = command;
  const refs = fields.map(field => field.ref);
  const results = fields.map((_,i) => ({position:i+1,label:checked.rows[i].label,status:"not_attempted"}));
  const set = (i, status, reason) => Object.assign(results[i],{status},reason && {reason});
  let changed = false;
  try {
    for (const [i,field] of fields.entries()) {
      let sent = false;
      try {
        if (!ctx.valid()) { set(i,"failed","Stopped before this field."); break; }
        const waiting = changed && "option" in field;
        let row;
        // Reading again is safe. The entry itself is sent once.
        for (let tries = 0; ; tries++) {
          [row] = (await look(ctx,{refs:[field.ref],rebase:waiting ? [field.ref] : []})).rows;
          if (!waiting || tries >= 15 || row.choices?.includes(field.option)) break;
          await pause(100);
        }
        const next = step(field,row);
        if (next.error) { set(i,"failed",next.error); break; }
        if (row.changed) { set(i,"failed","The control changed for another reason."); break; }
        if (next.same) { set(i,"unchanged"); continue; }
        sent = true;
        const answer = await ctx.page("apply",{...next.command,keep:refs});
        if (!answer.ok) { set(i,"failed",answer.error); break; }
        changed = true;
        await pause(80);
        const after = await look(ctx,{refs:refs.slice(i+1),rebase:refs.slice(i+1),expect:[field]});
        if (after.missed.length) { set(i,"failed",reverted); break; }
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
        for (const i of held) if (results[i].status === "done") set(i,"unknown",unknown);
      }
    }
  } finally {
    // The form's references end with the form, as they do after any single action.
    try { await ctx.page("probe",{op:"form",end:true}); } catch { /* The document or session has gone. */ }
  }
  const done = results.filter(result => ["done","unchanged"].includes(result.status)).length;
  return {ok:true,data:{status:done === fields.length ? "filled" : "incomplete",done,total:fields.length,fields:results}};
}
