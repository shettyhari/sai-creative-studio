/* The creative brief: everything the studio knows about one request, in one object, before any AI call.
   Every later step (design plan, photograph, layers, review) reads this and nothing else, so no step can miss a brand
   rule or see different copy. Nothing here knows a brand, a campaign or an AI provider. */
import { readContent, wantsLabels } from "../content.js";

export const BRIEF_VERSION = 1;
const KIND_NAMES = { headline: "Headline", subhead: "Supporting line", kicker: "Line above the headline", support: "Description", usp: "Benefit", offer: "Offer", urgency: "Urgency line", finance: "Figure", cta: "Button", disclaimer: "Small print" };
export const kindName = (k) => KIND_NAMES[k] || k;
const s = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v.map(s).filter(Boolean) : []);
const hex = (v) => /^#[0-9a-f]{6}$/i.test(v || "");
const esc = (w) => w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const has = (text, w) => new RegExp("(^|[^\\p{L}\\p{N}])" + esc(w) + "(?=$|[^\\p{L}\\p{N}])", "iu").test(text);

/* figures that make a claim: money, percentages, and counts of something ("25 Years", "40+ centres") */
const UNIT = "lakhs?|lacs?|crores?|cr|k|million|billion|years?|yrs?|months?|days?|hours?|hrs?|minutes?|outlets?|stores?|cent(?:re|er)s?|cities|countries|customers?|clients?|members?|people|seats?|awards?|x";
const FIGURE = new RegExp(`(?:₹|rs\\.?\\s*|inr\\s*|\\$|€|£)\\s*\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:${UNIT})\\b)?|\\d[\\d,]*(?:\\.\\d+)?\\s*(?:%|\\+?\\s*(?:${UNIT})\\b)`, "giu");
const normFig = (f) => f.toLowerCase().replace(/rs\.?|inr/g, "₹").replace(/[\s,+]/g, "").replace(/(lakh|lac|crore|year|yr|month|day|hour|outlet|store|centre|center|customer|client|member|seat|award)s$/, "$1").replace(/lac$/, "lakh").replace(/yr$/, "year").replace(/center$/, "centre");
export const figuresIn = (t) => [...new Set((String(t || "").match(FIGURE) || []).map((f) => f.trim()))];

function readBrand(brand, assets, logos, knownFonts) {
  const g = brand.guidelines || {};
  const colours = [{ hex: brand.primaryColor, role: "primary" }, { hex: brand.secondaryColor, role: "secondary" }, ...list(brand.extraColors).map((h) => ({ hex: h, role: "extra" }))].filter((c) => hex(c.hex));
  const files = assets.filter((a) => a.category === "font").map((a) => a.name.replace(/\.[a-z0-9]+$/i, ""));
  const font = (family, role) => ({ role, family: s(family) || "Inter", ready: knownFonts.includes(s(family) || "Inter") || files.includes(s(family)) });
  return {
    id: brand.id, name: brand.name, industry: s(brand.industry), description: s(brand.description), audience: s(brand.audience), tone: s(brand.tone), tagline: s(brand.tagline),
    colours: colours.filter((c, i) => colours.findIndex((d) => d.hex.toLowerCase() === c.hex.toLowerCase()) === i),
    fonts: [font(brand.primaryFont, "headings"), font(brand.secondaryFont, "text")],
    logos: logos.map((l) => ({ slot: l.slot, w: l.w, h: l.h, tone: l.tone || null })),
    /* whole and in the brand's own words: never shortened */
    rules: { visual: s(g.visual), logo: s(g.logoUsage), other: s(g.instructions) },
    facts: list(g.facts), restricted: list(g.restricted), headlines: list(g.headlines),
  };
}

/* the checks a careful designer makes before starting. "fix": must be looked at before publishing; "note": good to know */
function checkBrief({ message, brand, text, reference }) {
  const out = []; const add = (level, about, msg) => out.push({ level, about, msg });
  const words = brand.restricted.filter((w) => has(text, w));
  if (words.length) add("fix", "restricted", `The copy uses ${words.length > 1 ? "words" : "a word"} your ${brand.name} kit doesn't allow: ${words.map((w) => `“${w}”`).join(", ")}.`);
  const figs = figuresIn(text);
  if (figs.length && brand.facts.length) {
    const ok = new Set(brand.facts.flatMap((f) => figuresIn(f).map(normFig)));
    const bad = figs.filter((f) => !ok.has(normFig(f)));
    if (bad.length) add("fix", "facts", `${bad.map((f) => `“${f}”`).join(", ")} ${bad.length > 1 ? "aren't" : "isn't"} in the approved facts for ${brand.name}. Check before publishing.`);
  } else if (figs.length) add("note", "facts", `This brand has no approved facts saved, so ${figs.map((f) => `“${f}”`).join(", ")} can't be checked.`);
  if (message) {
    const joined = message.blocks.flatMap((b) => b.text.match(/\p{Lu}{4,}\p{Ll}[\p{L}-]*/gu) || []);
    if (joined.length) add("fix", "copy", `Two words look joined together: “${joined[0]}”. The copy is used exactly as typed, so correct it first.`);
    const seen = new Set(); for (const b of message.blocks) { const k = b.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); if (k && seen.has(k)) add("fix", "copy", `“${b.text}” appears twice.`); seen.add(k); }
    const at = message.blocks.findIndex((b) => b.kind === "cta");
    if (at < 0) add("note", "copy", "No button text was found, so the design won't have a button.");
    const actions = message.blocks.filter((b) => b.kind !== "cta" && b.kind !== "headline" && b.text.split(/\s+/).length <= 6 && /^(?:request|apply|book|call|enquire|inquire|contact|register|join|become|download|visit|order|buy)\b/i.test(b.text));
    if (at >= 0 && actions.length) add("note", "copy", `There are two calls to action. “${message.blocks[at].text}” becomes the button; “${actions[0].text}” stays as text.`);
    const after = at >= 0 ? message.blocks.slice(at + 1).filter((b) => b.kind === "support" && b.text.split(/\s+/).length > 8) : [];
    if (after.length) add("fix", "copy", `“${after[0].text.slice(0, 60)}…” comes after the button. Is it part of the copy, or an instruction?`);
  } else add("note", "copy", "No approved copy was found. The studio will need to write it.");
  if (!brand.logos.length) add("fix", "logo", `${brand.name} has no logo in its brand kit. None will be invented.`);
  for (const f of brand.fonts) if (!f.ready) add("fix", "font", `The ${f.role} font “${f.family}” isn't available. Upload it to the brand kit.`);
  if (!brand.rules.visual) add("note", "rules", `${brand.name} has no visual guidelines yet, so the design relies on its colours, fonts and industry.`);
  if (!reference) add("note", "reference", "No reference image, so the design direction comes from the brand and the message.");
  return out;
}

export function buildBrief({ prompt = "", copy = "", brand, assets = [], logos = [], sizes = [], reference = null, referenceMode = "balanced", product = null, knownFonts = [] }) {
  if (!brand) throw { code: "no_brand", message: "Choose a brand first." };
  const read = readContent({ prompt, copy, showLabels: wantsLabels(prompt) });
  const b = readBrand(brand, assets, logos, knownFonts);
  const message = read.content ? { source: read.source, blocks: read.content.blocks.map((x, i) => ({ id: "b" + (i + 1), kind: x.kind, text: x.text })), hidden: read.content.labels, ignored: read.content.ignored } : null;
  const text = message ? message.blocks.map((x) => x.text).join("\n") : read.request;
  const ref = reference ? { name: reference.name || "reference", w: reference.w, h: reference.h, mode: referenceMode } : null;
  return {
    version: BRIEF_VERSION, copyMode: message ? "exact" : "write", message, request: read.request, brand: b,
    sizes: sizes.length ? sizes.map((z) => ({ w: z.w, h: z.h })) : [{ w: 1080, h: 1080 }], sizeChosen: sizes.length > 0,
    reference: ref, product: product ? { name: product.name || "product", w: product.w, h: product.h } : null,
    checks: checkBrief({ message, brand: b, text, reference: ref }),
  };
}

/* the brief in words, for any AI provider. One text for every step: nothing is cut, and what is a rule is said to be one */
export function briefText(brief) {
  const b = brief.brand, or = (v) => v || "(not given)"; const lines = (a) => (a.length ? a.map((x) => "- " + x).join("\n") : "(none)");
  return [
    `BRAND: ${b.name}. ${or(b.industry)}.`, b.description && `About: ${b.description}`, `Audience: ${or(b.audience)}`, `Tone: ${or(b.tone)}`,
    `COLOURS (only these, plus white and black): ${b.colours.map((c) => `${c.hex} ${c.role}`).join(", ")}`,
    `FONTS (only these): ${b.fonts.map((f) => `${f.family} for ${f.role}`).join("; ")}`,
    `LOGO: ${b.logos.length ? b.logos.map((l) => `${l.slot}, ${(l.w / l.h).toFixed(2)} times as wide as tall${l.tone ? `, ${l.tone} artwork` : ""}`).join("; ") + ". The original file is placed by the studio." : "none. Do not invent one."}`,
    b.rules.visual && `BRAND VISUAL RULES (follow all):\n${b.rules.visual}`, b.rules.logo && `LOGO RULES (follow all):\n${b.rules.logo}`, b.rules.other && `OTHER BRAND RULES (follow all):\n${b.rules.other}`,
    `APPROVED FACTS (the only claims allowed beyond the copy):\n${lines(b.facts)}`, `NEVER USE THESE WORDS: ${b.restricted.join(", ") || "(none)"}`,
    brief.message ? `APPROVED COPY (use every block once, character for character; add no other words):\n${brief.message.blocks.map((x) => `${x.id} [${x.kind}] ${JSON.stringify(x.text)}`).join("\n")}` : "COPY: none was supplied. It has to be written within the brand's rules and facts.",
    `SIZES: ${brief.sizes.map((z) => `${z.w}x${z.h}`).join(", ")}`,
    `REFERENCE: ${brief.reference ? `attached. Learn why it works; never copy its photograph, words or brand.` : "none"}`, brief.product && `PRODUCT IMAGE: attached. Show it unchanged.`,
    `REQUEST: ${brief.request || "(none beyond the above)"}`,
  ].filter(Boolean).join("\n");
}
