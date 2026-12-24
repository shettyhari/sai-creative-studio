/* Every AI answer is checked against a declared format before any of it is used, whichever provider gave it.
   The same declaration writes the format into the prompt and checks the reply, so the two can't disagree.
   A reply that doesn't fit is sent back once with the exact problems. If it still doesn't fit, the step stops with a
   clear message: a stand-in plan is never used silently. */
import { boxScale, toFraction } from "../boxes.js";

export const F = {
  text: (about, o = {}) => ({ t: "text", about, max: 400, ...o }), num: (about, min, max, o = {}) => ({ t: "num", about, min, max, ...o }), yes: (about, o = {}) => ({ t: "yes", about, ...o }),
  one: (options, o = {}) => ({ t: "one", options, ...o }), box: (about, o = {}) => ({ t: "box", about, ...o }), list: (item, o = {}) => ({ t: "list", item, min: 0, max: 40, ...o }), obj: (fields, o = {}) => ({ t: "obj", fields, ...o }),
};
/* the format in words, for the prompt */
export function formatText(f) {
  const opt = f.optional ? " or null" : "";
  if (f.t === "obj") return `{${Object.entries(f.fields).map(([k, v]) => `"${k}":${formatText(v)}`).join(",")}}${opt}`;
  if (f.t === "list") return `[${formatText(f.item)}${f.max > 1 ? ", …" : ""}]${opt}`;
  if (f.t === "one") return f.options.map((x) => JSON.stringify(x)).join("|") + opt;
  if (f.t === "box") return `{"x":0.1,"y":0.1,"w":0.5,"h":0.3}${opt}`;
  if (f.t === "num") return `${f.min}-${f.max}${opt}`; if (f.t === "yes") return `true|false${opt}`;
  return `"${f.about}"${opt}`;
}
const hasBox = (f) => f.t === "box" || (f.t === "obj" ? Object.values(f.fields).some(hasBox) : f.t === "list" && hasBox(f.item));
export const askFor = (f) => `Reply with ONLY this JSON, no other text:\n${formatText(f)}${hasBox(f) ? "\nEvery x, y, w, h is a fraction of the width or height from 0 to 1; x and y are the top left corner." : ""}`;

const gather = (f, v, out) => { if (v == null) return out; if (f.t === "box") (out[f.frame || ""] ||= []).push(v); else if (f.t === "obj" && typeof v === "object") for (const k in f.fields) gather(f.fields[k], v[k], out); else if (f.t === "list" && Array.isArray(v)) v.forEach((x) => gather(f.item, x, out)); return out; };
export function readReply(format, raw, { size } = {}) {
  const problems = []; const found = gather(format, raw, {}); /* boxes of the photograph and of the canvas may come in different scales */
  const scales = Object.fromEntries(Object.entries(found).map(([k, v]) => [k, boxScale(v, size)]));
  const bad = (at, msg) => { problems.push(`${at || "the reply"} ${msg}`); return undefined; };
  const read = (f, v, at) => {
    if (v == null || v === "") { if (f.optional) return null; if (f.t === "list" && !f.min) return []; return bad(at, "is missing"); }
    if (f.t === "text") { if (typeof v === "object") return bad(at, "must be text"); return String(v).trim().slice(0, f.max); }
    if (f.t === "num") { const n = typeof v === "string" ? parseFloat(v) : Number(v); if (typeof v === "boolean" || !Number.isFinite(n)) return bad(at, "must be a number"); return n < f.min || n > f.max ? bad(at, `must be between ${f.min} and ${f.max}, not ${n}`) : n; }
    if (f.t === "yes") { if (typeof v === "boolean") return v; const t = String(v).toLowerCase(); return ["true", "yes"].includes(t) ? true : ["false", "no"].includes(t) ? false : bad(at, "must be true or false"); }
    if (f.t === "one") { const m = f.options.find((o) => String(o).toLowerCase() === String(v).trim().toLowerCase()); return m === undefined ? bad(at, `must be one of ${f.options.join(", ")}, not "${String(v).slice(0, 40)}"`) : m; }
    if (f.t === "box") { const b = toFraction(v, scales[f.frame || ""], f.thin ? { minW: 0.0005, minH: 0.0005 } : undefined); return b || (f.optional ? null : bad(at, "isn't a usable box (x, y, w, h from 0 to 1)")); }
    if (f.t === "list") { if (!Array.isArray(v)) return bad(at, "must be a list"); if (v.length < f.min) return bad(at, `needs at least ${f.min} item${f.min > 1 ? "s" : ""}`); return v.slice(0, f.max).map((x, i) => read(f.item, x, `${at || "list"}[${i + 1}]`)); }
    if (typeof v !== "object" || Array.isArray(v)) return bad(at, "must be an object");
    const o = {}; for (const k in f.fields) o[k] = read(f.fields[k], v[k], at ? `${at}.${k}` : k); return o;
  };
  const value = read(format, raw, ""); return { ok: !problems.length, value: problems.length ? null : value, problems };
}

/* check(value) may add problems only this step can know (for example "block b3 isn't placed") */
export async function askAI({ sample, step, prompt, format, check, size, options = {}, onRetry, record = [] }) {
  let last = null; const full = `${prompt}\n\n${askFor(format)}`;
  for (let turn = 0; turn < 2; turn++) {
    const input = turn ? `${full}\n\nYour previous reply could not be used:\n${last.slice(0, 12).map((p) => "- " + p).join("\n")}\nSend the whole JSON again with these corrected.` : full;
    let raw = null;
    try { raw = await sample.json(input, { cache: false, modelTier: "default", ...options }); }
    catch (e) { if (!e || e.code !== "invalid_json") throw e; last = ["it was not valid JSON"]; record.push({ turn: turn + 1, reply: null, problems: last }); if (!turn && onRetry) onRetry(last); continue; } /* no credit, limits, cancelled: passed on as they are */
    const r = readReply(format, raw, { size }); const more = r.ok && check ? (await check(r.value, turn)) || [] : [];
    if (r.ok && !more.length) { record.push({ turn: turn + 1, reply: raw, problems: [] }); return { value: r.value, calls: turn + 1 }; }
    last = [...r.problems, ...more]; record.push({ turn: turn + 1, reply: raw, problems: last }); if (!turn && onRetry) onRetry(last);
  }
  throw { code: "ai_reply_unusable", record, step, problems: last, message: `The AI's answer for “${step}” couldn't be used, even after asking again. Nothing was made from it. Try again, or choose another AI model.` };
}
