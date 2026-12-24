/* Immutable content engine.
   The user's approved advertising copy is separated from design instructions and locked before generation.
   Every block keeps its exact characters (words, numbers, ₹, decimals, punctuation, asterisks, emoji);
   the engine only decides which part is the headline, supporting copy, a USP, a financial highlight or the CTA.
   Structural labels ("USP 1", "Headline:", "CTA") are recognised and hidden unless the user asks to show them. */

const LABEL_WORDS = {
  headline: /^(?:main\s*)?(?:headline|heading|title)$/i,
  subhead: /^(?:sub-?\s*headline|sub-?\s*heading|sub-?\s*title|sub-?\s*line|sub-?\s*text|tagline|strapline)$/i,
  kicker: /^(?:kicker|eyebrow|tag|pre-?\s*headline|overline|intro\s*line)$/i,
  support: /^(?:supporting(?:\s*copy|\s*text|\s*line)?|body(?:\s*copy)?|description|intro|copy)$/i,
  usp: /^(?:usp|key\s*point|point|benefit|feature|highlight|reason)$/i,
  offer: /^(?:offer|deal|discount|promo(?:tion)?)$/i,
  urgency: /^(?:urgency|urgency\s*line|deadline)$/i,
  finance: /^(?:financials?|investment|price|pricing|fees?)$/i,
  cta: /^(?:cta|call\s*to\s*action|button)$/i,
  disclaimer: /^(?:disclaimer|terms|t\s*&\s*cs?|small\s*print|fine\s*print|note)$/i,
};
const LABEL_ALT = "sub-?\\s*line|sub-?\\s*text|kicker|eyebrow|tag|pre-?\\s*headline|overline|intro\\s*line|main\\s*headline|headline|heading|title|sub-?\\s*headline|sub-?\\s*heading|sub-?\\s*title|tagline|strapline|deal|discount|promo(?:tion)?|disclaimer|terms|t\\s*&\\s*cs?|small\\s*print|fine\\s*print|note|supporting(?:\\s*copy|\\s*text|\\s*line)?|body(?:\\s*copy)?|description|intro|usp|key\\s*point|point|benefit|feature|highlight|reason|financials?|investment|pricing|price|offer|fees?|cta|call\\s*to\\s*action|button";
const LABEL_ONLY = new RegExp(`^\\s*[*_#>•-]*\\s*(${LABEL_ALT})\\s*#?\\s*(\\d{1,2})?\\s*[:\\-–—.)]?\\s*[*_]*\\s*$`, "i");
const LABEL_PREFIX = new RegExp(`^\\s*[*_#>•-]*\\s*(${LABEL_ALT})\\s*#?\\s*(\\d{1,2})?\\s*[*_]*\\s*[:\\-–—]\\s*[*_]*\\s*(\\S.*)$`, "i");
/* a heading for a whole list ("USPs:", "Key benefits:"): it names the lines below it and is never printed itself */
const GROUP_LABEL = /^\s*[*_#>•-]*\s*(usps\s*[:\-–—]?|(?:key\s*)?(?:points|benefits|features|highlights)\s*:)\s*[*_]*\s*$/i;
const kindOfLabel = (w) => Object.keys(LABEL_WORDS).find((k) => LABEL_WORDS[k].test(w.trim().replace(/\s+/g, " ")));

/* "**CONTENT:**", "Use this exact content:", "Ad copy:" … up to the next section header */
const START = /^[ \t]*[*_#]*[ \t]*(?:(?:please[ \t]+)?use[ \t]+(?:this|the[ \t]+following)[ \t]+)?(?:exact[ \t]+|approved[ \t]+|final[ \t]+|original[ \t]+)?(?:ad(?:vertising)?[ \t]+|creative[ \t]+)?(?:content|copy|text)(?:[ \t]+to[ \t]+use)?[ \t]*[*_]*[ \t]*:[ \t]*[*_]*[ \t]*$/im;
const HEADER = /^[ \t]*[*_#]*[ \t]*([A-Z][A-Za-z0-9 &/()'-]{2,48}?)[ \t]*[*_]*[ \t]*:[ \t]*[*_]*[ \t]*(.*)$/;
export function extractContentSection(prompt) {
  const s = String(prompt || "").replace(/\r\n?/g, "\n");
  const m = START.exec(s);
  if (!m) return null;
  const rest = s.slice(m.index + m[0].length).split("\n");
  const out = [];
  for (const line of rest) {
    const h = HEADER.exec(line);
    if (h && !GROUP_LABEL.test(line.trim()) && !kindOfLabel(h[1]) && !/\d/.test(h[1])) break; /* a new section such as "**BRAND GUIDELINES:**" or "Dimensions: …" */
    out.push(line);
  }
  const text = out.join("\n").replace(/^\s*\n/, "").replace(/\s+$/, "");
  return text.trim() ? text : null;
}

const isCaps = (l) => /[A-Z]/.test(l) && l === l.toUpperCase();
const words = (l) => l.trim().split(/\s+/).filter(Boolean).length;
const FINANCE = /[₹$€£]|\b(?:rs\.?|inr|usd|lakhs?|lacs?|crores?|cr|k|million|billion|per\s*month|monthly|p\.?a\.?|roi|emi|investment|payout|returns?|capital)\b|\d+(?:\.\d+)?\s*%/i;
export const BULLET = /^\s*[•·▪◦●○■□✓✔✅☑★☆➤➢►▶→\-–—]\s+\S/;
const DISCLAIMER = /^\s*(?:\*|†|‡)|^\s*(?:t\s*&\s*c|terms\b|conditions\b|disclaimer\b|note:|\*?\s*subject to\b|image(?:s)? (?:is|are) for (?:representation|illustration)|for illustration)|\b(?:t\s*&\s*cs?\s*apply|conditions apply|terms apply)\b/i;
const OFFER = /\b(?:\d+\s*%\s*off|flat\s+(?:₹|rs\.?|\$)?\s*\d+|up\s*to\s+\d+\s*%|buy\s+\d+\s+get\s+\d+|bogo|free\s+(?:delivery|shipping|consultation|trial|gift|session|check-?up)|save\s+(?:₹|rs\.?|\$)?\s*\d+|limited[-\s]period|special\s+(?:offer|price)|launch\s+offer|festive\s+offer|combo\s+offer)/i;
/* time pressure / availability lines get their own role (a distinct treatment), text unchanged */
const URGENCY = /\b(?:slots?\s+(?:open|available)\s+(?:today|now|this\s+week)|open\s+today|ends?\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|sale\s+ends|book\s+before|now\s+open|opening\s+soon|limited\s+(?:slots|seats|units|stock|period|time|offer)|only\s+\d+\s+\w+\s+left|few\s+(?:slots|seats|units)\s+left|hurry|last\s+(?:few|chance|date|day)|ends?\s+(?:soon|today|tonight|on)|today\s+only|closing\s+soon|while\s+stocks?\s+last|don'?t\s+miss|registrations?\s+(?:open|close)|book\s+before|apply\s+before|valid\s+till|offer\s+ends)\b/i;
const CTA_HINT = /^(?:request|become|schedule|enquire|inquire|book|call|apply|contact|visit|shop|order|buy|get|start|join|register|sign\s*up|learn|discover|download|claim|reserve|whatsapp|dm|message|explore|try|grab)\b/i;
const stripMdBold = (l) => (/^\s*\*\*.+\*\*\s*$/.test(l) ? l.replace(/^\s*\*\*/, "").replace(/\*\*\s*$/, "") : l);

/* text → { blocks:[{kind,text,label?}], labels:[…], showLabels } ; text is kept exactly (only outer whitespace trimmed) */
export function parseContent(text, { showLabels = false } = {}) {
  let lines = String(text || "").replace(/\r\n?/g, "\n").split("\n").map((l) => stripMdBold(l).replace(/\s+$/, ""));
  /* "Creative 1 — Ownership Opportunity" above a labelled "HEADLINE": a document title, not copy */
  const ignored = [];
  const firstLabel = lines.findIndex((l) => { const m = LABEL_ONLY.exec(l.trim()) || LABEL_PREFIX.exec(l.trim()); return m && kindOfLabel(m[1]); });
  if (firstLabel > 0) {
    const m = LABEL_ONLY.exec(lines[firstLabel].trim()) || LABEL_PREFIX.exec(lines[firstLabel].trim());
    const before = lines.slice(0, firstLabel).filter(l=>l.trim());
    // Remove only explicitly formatted document titles, not arbitrary approved lines.
    if (m && kindOfLabel(m[1]) === "headline" && before.length === 1 && /^creative\s*\d+\s*[-–—:]\s*.+$/i.test(before[0].trim())) { ignored.push(before[0].trim()); lines = lines.slice(firstLabel); }
  }
  const blocks = []; const labels = [];
  let pending = null; /* a label waiting for its text: {kind, label} */
  let headlineOpen = true; let first = true;
  let group = null; /* inside a list named by its heading */
  let gap = false; /* a blank line before this one: a new paragraph */
  const push = (kind, t, label) => {
    const prev = blocks[blocks.length - 1];
    if (kind === "headline" && prev && prev.kind === "headline" && headlineOpen) { prev.text += "\n" + t; return; }
    blocks.push(label ? { kind, text: t, label, ...(gap ? { _gap: true } : {}) } : { kind, text: t, ...(gap ? { _gap: true } : {}) }); gap = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]; const l = raw.trim();
    if (!l) { if (blocks.length) { headlineOpen = false; gap = true; } continue; }
    const gl = GROUP_LABEL.exec(l);
    if (gl) { labels.push(gl[1].replace(/[\s:\-–—]+$/, "")); group = "usp"; pending = null; headlineOpen = false; first = false; continue; }
    const lo = LABEL_ONLY.exec(l), lp = !lo && LABEL_PREFIX.exec(l);
    const lm = lo || lp; const lk = lm && kindOfLabel(lm[1]);
    if (lk) {
      group = null;
      const label = (lm[1].trim() + (lm[2] ? " " + lm[2] : "")).trim();
      labels.push(label);
      if (lo) { pending = { kind: lk, label }; continue; } /* "USP 1" alone on its line */
      if (lk !== "headline") headlineOpen = false;
      if (lk === "headline" && blocks.some((b) => b.kind === "headline")) headlineOpen = false;
      /* a written-out "Disclaimer: …" / "T&C: …" is real copy: kept exactly as typed */
      push(lk, lk === "disclaimer" ? l : lp[3].trim(), label); first = false; continue; /* "Headline: …" */
    }
    if (pending) { if (pending.kind !== "headline") headlineOpen = false; push(pending.kind, l, pending.label); pending = null; first = false; continue; }
    if (group) {
      const plain = l.replace(/^[^\p{L}\p{N}₹$€£]+/u, "");
      if (!DISCLAIMER.test(l) && !(CTA_HINT.test(plain) && words(l) <= 6) && words(l) <= 14) { push(OFFER.test(l) ? "offer" : "usp", l); continue; }
      group = null;
    }
    if (first) { push("headline", l); first = false; if (!isCaps(l)) headlineOpen = false; continue; }
    if (headlineOpen && blocks.length && blocks[blocks.length - 1].kind === "headline" && isCaps(l) && words(l) <= 6 && !FINANCE.test(l)) { push("headline", l); continue; }
    headlineOpen = false;
    if (DISCLAIMER.test(l)) { push("disclaimer", l); continue; }
    if (BULLET.test(l) && !first) { push(OFFER.test(l) ? "offer" : "usp", l); continue; } /* "• Report in 24 hours" — the writer's own bullet is kept */
    if (OFFER.test(l)) { push("offer", l); continue; }
    /* a figure and its label written on two lines ("Capital Commitment Starts from" / "₹70 LAKHS", or "₹1.05 LAKHS" /
       "Monthly Minimum Payout Protection*") are one financial highlight: kept exactly, line break included */
    const nx = (lines[i + 1] || "").trim();
    const figOnly = (q) => /\d/.test(q) && FINANCE.test(q) && words(q.replace(/^[^\p{L}\p{N}₹$€£]+/u, "")) <= 3;
    const finLabel = (q) => q && !/\d/.test(q) && FINANCE.test(q) && words(q) <= 8 && !CTA_HINT.test(q.replace(/^[^\p{L}]+/u, "")) && !DISCLAIMER.test(q);
    if (finLabel(l) && figOnly(nx)) { push("finance", l + "\n" + nx); i++; continue; }
    if (figOnly(l) && finLabel(nx)) { push("finance", l + "\n" + nx); i++; continue; }
    if (FINANCE.test(l) && /\d/.test(l)) { push("finance", l); continue; }
    if (URGENCY.test(l) && words(l) <= 12 && !CTA_HINT.test(l.replace(/^[^\p{L}]+/u, ""))) { push("urgency", l); continue; }
    /* the first short line straight after the headline is its subheadline */
    if (!blocks.some((b) => b.kind !== "headline") && blocks.length && words(l) <= 16) { push("subhead", l); continue; }
    /* a short stand-alone phrase after the description (no sentence punctuation) is a selling point: its own card/line */
    if (gap && blocks.some((b) => b.kind === "support" || b.kind === "subhead") && words(l) <= 7 && !/[.!?:;,]$/.test(l) && !CTA_HINT.test(l.replace(/^[^\p{L}]+/u, ""))) { push("usp", l); continue; }
    push("support", l);
  }
  /* the CTA: an explicitly labelled one, else the last short action line, else a short closing line in capitals.
     Trailing punctuation ("ENQUIRE TODAY.", "Book now!") does not stop a line being the CTA; it is kept exactly. */
  if (!blocks.some((b) => b.kind === "cta")) {
    const bare = (t) => t.trim().replace(/[.!?…]+$/, "");
    const short = (b) => b.kind !== "headline" && !b.label && !/\n/.test(b.text) && words(bare(b.text)) <= 6 && !/[,;:]/.test(bare(b.text));
    const action = blocks.filter((b) => short(b) && CTA_HINT.test(bare(b.text).replace(/^[^\p{L}]+/u, ""))).pop();
    const last = blocks[blocks.length - 1];
    const pick = action || (last && short(last) && isCaps(bare(last.text)) && last.kind !== "finance" && words(bare(last.text)) <= 4 ? last : null);
    if (pick) pick.kind = "cta";
  }
  /* consecutive supporting lines belong together (one text layer each paragraph) */
  const merged = [];
  for (const b of blocks) {
    const p = merged[merged.length - 1];
    if (p && b.kind === "support" && p.kind === "support" && !b.label && !p.label && !p._split && !b._gap) p.text += "\n" + b.text;
    else merged.push({ ...b });
  }
  return { blocks: merged.map(({ _split, _gap, ...b }) => b), labels, showLabels, ignored };
}

/* does the request ask for the labels to be displayed? */
export const wantsLabels = (prompt) => /\b(?:show|display|keep|include|print)\b[^.\n]{0,40}\b(?:labels?|usp\s*(?:numbers|labels|headings)|"usp)/i.test(String(prompt || ""));

/* the exact strings that must appear in the creative */
export const mandatoryStrings = (content) => content.blocks.map((b) => b.text).concat(content.showLabels ? content.blocks.filter((b) => b.label && b.kind === "usp").map((b) => b.label) : []);
export const normWS = (s) => String(s || "").replace(/\s+/g, " ").trim();

/* form fields used by the existing pipeline (exact copy mode), built from the locked blocks */
export function contentForm(content) {
  const by = (k) => content.blocks.filter((b) => b.kind === k).map((b) => b.text);
  return { headline: by("headline").join("\n"), subheadline: [...by("subhead"), ...by("support")].join("\n"), cta: by("cta")[0] || "", copyMode: "exact" };
}

/* ONE way in for the copy, wherever the person typed it. Order: the content box, a "CONTENT:" section of the instructions,
   then lines labelled inside the instructions ("Headline: …", "CTA: …"). `request` is what remains: the instructions. */
const INLINE = /^(?:main\s*headline|headline|heading|sub-?\s*(?:headline|heading|line|title|text)|tagline|kicker|supporting(?:\s*(?:copy|text|line))?|body(?:\s*copy)?|usp|benefit|offer|urgency|cta|call\s*to\s*action|disclaimer)$/i;
export function readContent({ prompt = "", copy = "", showLabels = false } = {}) {
  const src = String(prompt || "").replace(/\r\n?/g, "\n");
  const done = (text, source, request) => { const c = parseContent(text, { showLabels }); return c.blocks.length ? { content: c, source, request: request.replace(/\n{3,}/g, "\n\n").trim() } : null; };
  if (String(copy || "").trim()) { const r = done(copy, "content box", src); if (r) return r; }
  const sec = extractContentSection(src);
  if (sec) { const m = START.exec(src); const r = done(sec, "instructions, content section", src.slice(0, m.index) + src.slice(m.index + m[0].length).replace(sec, "")); if (r) return r; }
  const keep = [], rest = []; let open = false;
  for (const line of src.split("\n")) {
    const l = line.trim(); const lp = LABEL_PREFIX.exec(l), lo = !lp && LABEL_ONLY.exec(l);
    if (GROUP_LABEL.test(l)) { keep.push(l); open = true; continue; }
    if (lp && INLINE.test(lp[1].trim())) { keep.push(l); open = false; continue; }
    if (lo && INLINE.test(lo[1].trim())) { keep.push(l); open = true; continue; }
    if (open && l) { keep.push(l); continue; }
    if (!l) open = open && keep.length > 0 && (LABEL_ONLY.test(keep[keep.length - 1]) || GROUP_LABEL.test(keep[keep.length - 1]));
    rest.push(line);
  }
  if (keep.some((l) => /^[\s*_#>•-]*(?:main\s*)?head(?:line|ing)/i.test(l))) { const r = done(keep.join("\n"), "instructions, labelled lines", rest.join("\n")); if (r) return r; }
  return { content: null, source: "none", request: src.trim() };
}
