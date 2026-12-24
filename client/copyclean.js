/* Advertising copy clean-up (deterministic, no AI):
   - brief labels such as "USP 1", "Headline:", "CTA" are not printed as copy
   - the headline and the call to action are not repeated in other text boxes
   Approved wording itself is never rewritten. */
const LABEL = "(?:usp|point|benefit|feature|highlight|reason|key\\s*point|headline|sub-?\\s*headline|sub-?\\s*heading|heading|title|kicker|eyebrow|tagline|cta|call\\s*to\\s*action|button|body(?:\\s*copy)?|copy|content|description|caption|offer)";
const LABEL_ONLY = new RegExp(`^\\s*[*_#>\\-•]*\\s*${LABEL}\\s*#?\\s*\\d{0,2}\\s*[:\\-–—.)]?\\s*[*_]*\\s*$`, "i");
const LABEL_PREFIX = new RegExp(`^(\\s*[*_#>\\-•]*\\s*)${LABEL}\\s*#?\\s*\\d{0,2}\\s*[:\\-–—]\\s+(?=\\S)`, "i");
const norm = (s) => String(s || "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}₹$€£%]+/gu, " ").trim();

export function cleanCopy(doc, form) {
  const notes = [];
  if (!doc || !Array.isArray(doc.elements)) return { doc, notes };
  let els = doc.elements.map((e) => ({ ...e }));
  const texts = () => els.filter((e) => e.type === "text" && !e.hidden);
  /* 1. labels */
  for (const t of texts()) {
    const lines = String(t.text).split("\n");
    const out = [];
    for (const l of lines) {
      if (LABEL_ONLY.test(l) && lines.length > 1) { notes.push(`Removed the content label "${l.trim()}" — it isn't advertising copy.`); continue; }
      const m = LABEL_PREFIX.exec(l);
      if (m && t.role !== "headline") { out.push(m[1] + l.slice(m[0].length)); notes.push(`Removed the label in front of "${l.slice(m[0].length).trim().slice(0, 40)}".`); continue; }
      out.push(l);
    }
    t.text = out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  }
  /* 2. repeated headline / CTA */
  const head = texts().find((t) => t.role === "headline");
  const ctas = texts().filter((t) => t.role === "cta").map((t) => norm(t.text)).concat(form && form.cta ? [norm(form.cta)] : []).filter(Boolean);
  const hn = head ? norm(head.text) : "";
  for (const t of texts()) {
    if (t === head) continue;
    const tn = norm(t.text);
    if (hn && tn && (tn === hn || (["kicker", "label", "eyebrow", "subheadline"].includes(t.role) && hn.includes(tn) && tn.split(" ").length >= 2))) {
      t._drop = true; notes.push(`Removed "${t.text.replace(/\n/g, " ").slice(0, 40)}" because it repeats the headline.`); continue;
    }
    if (t.role !== "cta") {
      const lines = String(t.text).split("\n");
      const kept = lines.filter((l) => !(norm(l) && (ctas.includes(norm(l)) || (hn && norm(l) === hn))));
      if (kept.length !== lines.length) { t.text = kept.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, ""); notes.push(`Removed a repeated ${ctas.length ? "call to action / headline" : "headline"} from ${t.name || t.role || "a text box"}.`); }
    }
    if (!String(t.text).trim()) t._drop = true;
  }
  els = els.filter((e) => !e._drop);
  return { doc: { ...doc, elements: els }, notes: [...new Set(notes)] };
}

/* the approved copy itself (as extracted from the prompt) gets the same treatment, so "exact copy"
   restores the real wording — never the labels or a duplicated CTA */
export function cleanForm(form) {
  if (!form) return form;
  const doc = { elements: [
    { type: "text", role: "headline", text: form.headline || "" },
    { type: "text", role: "subheadline", text: form.subheadline || "" },
    { type: "text", role: "cta", text: form.cta || "" },
  ] };
  const strip = (s) => String(s || "").split("\n").filter((l) => !(LABEL_ONLY.test(l))).map((l) => { const m = LABEL_PREFIX.exec(l); return m ? m[1] + l.slice(m[0].length) : l; }).join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  const h = strip(form.headline), c = strip(form.cta);
  const hn = norm(h), cn = norm(c);
  const sub = strip(form.subheadline).split("\n").filter((l) => !(norm(l) && (norm(l) === cn || norm(l) === hn))).join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  void doc;
  return { ...form, headline: h, subheadline: sub, cta: c };
}
