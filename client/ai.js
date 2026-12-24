/* AI Creative Director: art-direction prompts sent to Claude, and strict validation of what comes back. */
import { weightsFor, closestWeight, isHex, uid, clamp } from "./shared.jsx";
import { textBox } from "./layout.jsx";
import { allowedColors, gridFor } from "./quality.js";

/* professional ad archetypes. photo: needs a real photo; placeholder: explicitly marked photo-ready layout */
export const CONCEPTS = {
  hero: { name: "Full-bleed photo", photo: true, brief: "The photo fills the entire canvas (x 0, y 0, w = canvas width, h = canvas height, fit cover) with the focal point on the subject. Add ONE linear-gradient scrim shape over the text zone only (from the brand's darkest allowed colour at opacity 0 to opacity 0.85, direction toward the text edge). Headline and subheadline sit on the scrim, anchored to the grid at the bottom-left (or top-left if the subject is low). Small logo in the opposite corner. Compact CTA pill." },
  split: { name: "Split layout", photo: true, brief: "Divide the canvas into two fields: the photo (fit cover) fills one side edge-to-edge (about 50–58% of the width, or the top 52–60% on tall formats) and a solid brand-colour field fills the other. All type and the logo live on the colour field, aligned to the grid columns of that field. The seam between photo and field is a clean straight edge." },
  editorial: { name: "Editorial", photo: true, brief: "Magazine-spread feel on a light ground: the photo is a large rectangle aligned to grid columns (not centred, may bleed off one edge), generous negative space, a small ALL-CAPS kicker with wide letter spacing, a refined headline, at most one hairline rule (a rect 2–3px tall). Restrained colour: one accent only." },
  productHero: { name: "Product hero", photo: true, brief: "The product is shown whole (fit contain) and large on a solid brand-colour field, offset toward one side on the grid with room to breathe. Headline on the opposite side or above, short subheadline, CTA. No other decoration." },
  typeLed: { name: "Type-led campaign", photo: false, brief: "An oversized headline (tight line height 0.92–1.05, slightly negative letter spacing) dominates 45–60% of the canvas on a confident 2-colour scheme. If a photo is available, use it as a supporting crop in one grid-aligned block; otherwise no imagery at all. Supporting text is small and quiet." },
  colourBlock: { name: "Colour block", photo: false, brief: "Two large flat brand-colour fields in an asymmetric split (about 62/38, horizontal or vertical). Headline on the larger field, supporting copy and CTA aligned to the same column edge. No circles, blobs or extra ornaments." },
  editorialType: { name: "Editorial typographic", photo: false, brief: "Light ground, generous negative space, small ALL-CAPS kicker with wide letter spacing, a large elegant headline, one hairline rule, supporting copy in narrow columns, logo small. Feels like a premium print ad." },
  placeholderSplit: { name: "Photo-ready split (placeholder)", photo: false, placeholder: true, brief: "A split layout where one side is reserved for product photography: put exactly one element {\"type\":\"photo-placeholder\"} filling that side edge-to-edge. The other side is a solid brand-colour field holding all type and the logo." },
  placeholderEditorial: { name: "Photo-ready editorial (placeholder)", photo: false, placeholder: true, brief: "An editorial layout on a light ground: one {\"type\":\"photo-placeholder\"} as a large grid-aligned rectangle (may bleed off one edge) reserved for the photo, generous negative space, small ALL-CAPS kicker, refined headline, one hairline rule." },
  placeholderProduct: { name: "Photo-ready product hero (placeholder)", photo: false, placeholder: true, brief: "A solid brand-colour field with one large {\"type\":\"photo-placeholder\"} offset to one side where the product photo will sit; headline and CTA on the opposite side, aligned to the grid." },
  placeholderHero: { name: "Photo-ready full-bleed (placeholder)", photo: false, placeholder: true, brief: "A full-bleed layout reserved for a hero photo: one {\"type\":\"photo-placeholder\"} element covering the whole canvas, a gradient scrim over the text zone, headline bottom-left on the grid, small logo top-left." },
};
export const PURPOSES = ["Social media post", "Advertisement", "Announcement", "Event promotion", "Product launch", "Offer or sale", "Hiring", "Brand awareness"];
export const STYLES = ["Brand default", "Modern", "Premium / luxury", "Minimal", "Bold", "Playful", "Corporate"];

export function conceptOrder(style, hasPhoto) {
  const base = hasPhoto ? ["hero", "split", "editorial", "productHero", "typeLed"] : ["typeLed", "colourBlock", "editorialType", "placeholderSplit", "placeholderHero"];
  const pref = (hasPhoto
    ? { "Premium / luxury": "editorial", Minimal: "editorial", Bold: "typeLed", Playful: "split", Corporate: "split", Modern: "hero" }
    : { "Premium / luxury": "editorialType", Minimal: "editorialType", Bold: "typeLed", Playful: "colourBlock", Corporate: "colourBlock", Modern: "typeLed" })[style];
  return pref ? [pref, ...base.filter((k) => k !== pref)] : base;
}

/* what is missing from a brand kit before generating */
export function preflight(brand, assets, logos) {
  if (!brand) return [];
  const out = [];
  const photos = assets.filter((a) => a.category === "product");
  out.push(logos.some((l) => l.slot === "primary") ? { ok: true, text: "Original logo uploaded" } : { ok: false, level: "critical", text: "No logo uploaded — designs will have no logo. The AI never draws or invents a logo." });
  const cols = [brand.primaryColor, brand.secondaryColor, ...brand.extraColors].filter(isHex);
  out.push(new Set(cols.map((c) => c.toLowerCase())).size >= 2 ? { ok: true, text: `${cols.length} brand colours` } : { ok: false, level: "warn", text: "Fewer than 2 distinct brand colours — layouts will look flat." });
  out.push(brand.primaryFont && brand.secondaryFont ? { ok: true, text: `Fonts: ${brand.primaryFont} / ${brand.secondaryFont}` } : { ok: false, level: "warn", text: "Brand fonts not set." });
  out.push(photos.length ? { ok: true, text: `${photos.length} product photo${photos.length > 1 ? "s" : ""}` } : { ok: false, level: "warn", text: "No product photos — the AI will make type-led layouts and clearly marked photo placeholders, never fake product imagery." });
  const lowRes = photos.filter((a) => Math.max(a.w, a.h) < 900);
  if (lowRes.length) out.push({ ok: false, level: "warn", text: `${lowRes.length} product photo${lowRes.length > 1 ? "s are" : " is"} under 900px and may look soft.` });
  if (!brand.guidelines.visual && !brand.tone) out.push({ ok: false, level: "info", text: "Add a tone of voice and visual guidelines for more on-brand results." });
  return out;
}

function brandBlock(b, logos) {
  const g = b.guidelines;
  const list = (a) => (a.length ? a.map((x) => "  - " + x).join("\n") : "  (none)");
  return `BRAND: ${b.name}${b.aliases && b.aliases.length ? ` (also known as ${b.aliases.join(", ")})` : ""}
Industry / category: ${b.industry || "(not given — infer from the description)"}
Tagline: ${b.tagline || "(none)"}
Description: ${b.description || "(none)"}
Default audience: ${b.audience || "(none)"}
Tone of voice: ${b.tone || "(none)"}
Allowed colours (ONLY these hex values): ${allowedColors(b).join(", ")} — primary ${b.primaryColor}, secondary ${b.secondaryColor}
Fonts (ONLY these): heading "${b.primaryFont}" weights ${weightsFor(b.primaryFont).join("/")}; body "${b.secondaryFont}" weights ${weightsFor(b.secondaryFont).join("/")}
Logos: ${logos.length ? logos.map((l) => `"${l.slot}" (width/height ratio ${(l.w / l.h).toFixed(3)}; the logo artwork is ${l.tone || "unknown"}-toned, so place it on a ${l.tone === "dark" ? "light" : l.tone === "light" ? "dark" : "plain"} area)`).join("; ") : "NONE — do not add any logo element and never imitate one with text or shapes"}
Visual guidelines: ${g.visual || "(none)"}
Logo usage: ${g.logoUsage || "(none)"}
Additional creative instructions: ${g.instructions || "(none)"}
Approved headlines and taglines:
${list(g.headlines)}
Approved business facts (the ONLY facts, numbers, prices, statistics or claims allowed):
${list(g.facts)}
Restricted words (never use): ${g.restricted.length ? g.restricted.join(", ") : "(none)"}`;
}

function gridBlock(W, H) {
  const g = gridFor(W, H);
  return `GRID AND SAFE ZONES (canvas ${W} x ${H}px, origin top-left)
- 12-column grid: outer margin ${g.m}px, gutter ${g.gutter}px, column width ${g.colW.toFixed(1)}px.
- Column left edges: ${g.starts.join(", ")}. Column right edges: ${g.ends.join(", ")}.
- Align every text box and the logo to these column edges (x = a left edge, x + width = a right edge).
- Text and logo must stay inside the safe area: left ${g.safe.left}, right ${W - g.safe.right}, top ${g.safe.top}, bottom ${H - g.safe.bottom}.${g.story ? " (Story format: the top and bottom bands are covered by app UI.)" : ""}
- Photos, colour fields and scrims may bleed to the canvas edges. Use an 8px spacing rhythm.`;
}

const TYPE_RULES = (W, H) => {
  const s = Math.min(W, H);
  return `TYPOGRAPHY
- At most 4 text elements: optional kicker (small ALL-CAPS label), headline, optional subheadline, CTA. No paragraphs of body copy.
- Headline: ${Math.round(s * 0.075)}–${Math.round(s * 0.14)}px, heading font, weight 600–800, lineHeight 0.92–1.08, letterSpacing about -0.01 × size (px). Break it into balanced lines by choosing the box width.
- Subheadline: about 0.33–0.45 × headline size, body font, lineHeight 1.25–1.4. Kicker: ${Math.round(s * 0.022)}–${Math.round(s * 0.03)}px, caps true, letterSpacing 0.12–0.2 × size.
- CTA: ${Math.round(s * 0.028)}–${Math.round(s * 0.036)}px, weight 600+, on a button shape (pill: radius = h/2) sized with ~0.9 × text size horizontal padding.
- Minimum text size anywhere: ${Math.max(16, Math.round(s * 0.022))}px.
- Every text box: x, y = top-left; "width" = box width (text wraps inside). Text height = lines × size × lineHeight. Estimate characters at 0.52 × size wide (0.58 for weight ≥ 700) and choose widths so nothing overflows.
- Text must have at least 4.5:1 contrast with EVERYTHING directly behind it (3:1 for large headlines). Never place text across a boundary between two different backgrounds (e.g. half on a photo, half on a colour field).`;
};

const SHAPE_RULES = `SHAPES (use sparingly — every shape needs a job)
- Allowed jobs only: "field" (a large flat colour area of the layout), "scrim" (gradient or solid overlay that makes text readable on a photo), "cta-button", "rule" (hairline 2–3px), "frame" (thin outline). Set "role" to the job.
- Do NOT add floating circles, blobs, confetti, random rectangles or ornaments. Maximum 4 shapes in total. No drop shadows.
- Gradient scrim: {"type":"shape","shape":"rect","role":"scrim","fill":"#darkhex","gradient":{"to":"#darkhex","fromOpacity":0,"toOpacity":0.85,"direction":"down"}} (direction: down, up, left, right).
- Colour balance: about 60% dominant / 30% secondary / 10% accent. Use the accent for the CTA.`;

const SCHEMA = `OUTPUT: ONLY one JSON object, no other text. Decide the art direction FIRST, then build the layout from it:
{
  "artDirection": {
    "visualHook": "what stops the scroll",
    "mainSubject": "what the eye lands on first",
    "headlineHierarchy": "reading order and size relationships",
    "imageComposition": "how the photo is cropped/placed and why (or why no photo)",
    "typographyDirection": "fonts, weights, case, spacing",
    "colourBalance": "which colours dominate, support and accent",
    "logoPlacement": "where and why",
    "overall": "one sentence on the campaign idea"
  },
  "conceptName": "2–4 word name for THIS campaign idea, specific to this brand's industry and the objective (e.g. for a spa: 'Quiet Hour Ritual'); never mention other brands, products or industries",
  "rationale": "2 sentences for the client",
  "background": "#hex",
  "elements": [  /* bottom layer first */
    {"id":"photo","type":"image","asset":"<asset id>","x":0,"y":0,"w":1080,"h":1080,"fit":"cover","focus":{"x":0.5,"y":0.4},"zoom":1},
    {"id":"scrim","type":"shape","shape":"rect","role":"scrim","x":0,"y":540,"w":1080,"h":540,"fill":"#hex","gradient":{"to":"#hex","fromOpacity":0,"toOpacity":0.85,"direction":"down"}},
    {"id":"kicker","type":"text","role":"kicker","text":"...","font":"...","weight":600,"size":26,"caps":true,"letterSpacing":4,"lineHeight":1.2,"color":"#hex","align":"left","x":70,"y":700,"width":600},
    {"id":"headline","type":"text","role":"headline","text":"...","font":"...","weight":700,"size":104,"lineHeight":1.0,"letterSpacing":-1,"color":"#hex","align":"left","x":70,"y":740,"width":800},
    {"id":"cta-bg","type":"shape","shape":"rect","role":"cta-button","x":70,"y":960,"w":300,"h":76,"fill":"#hex","radius":38},
    {"id":"cta","type":"text","role":"cta","text":"...","font":"...","weight":600,"size":30,"color":"#hex","align":"center","x":70,"y":979,"width":300},
    {"id":"logo","type":"logo","logo":"primary","x":70,"y":70,"w":180}
  ],
  "imagePrompt": "If new photography would lift this concept, a detailed prompt for an image generator (subject, setting, composition, camera, lens, lighting, mood, brand colours, aspect ratio, where to leave empty space for text). Otherwise empty string."
}
Image "focus" = the subject's position inside the photo (0–1) used for cropping; "zoom" 1–2.5 crops tighter. Logos take x, y, w only (height comes from the ratio; never distorted).`;

function copyBlock(f) {
  const labelRule = `\nCONTENT LABELS: words such as "USP 1", "USP 2", "Headline", "Subheadline", "CTA", "Body" in the brief are labels that tell you what a line is — never print the label itself. Use each piece of copy once: do not repeat the headline in a kicker or the call to action inside body text.`;
  const lines = [`Headline: ${f.headline || "(not given)"}`, `Subheadline: ${f.subheadline || "(not given)"}`, `Call to action: ${f.cta || "(not given)"}`];
  if (f.copyMode === "exact") return labelRule + `\nCOPY MODE: EXACT — use these strings exactly (same words, spelling, punctuation; you may only add line breaks via box width and set caps on a kicker). Omit any marked "(not given)". The only other text allowed is a short kicker taken from the brand tagline or an approved headline.\n${lines.join("\n")}`;
  return labelRule + `\nCOPY MODE: SUGGEST — write sharp, short advertising copy in the brand's tone (headline ideally 3–8 words, subheadline ≤ 14 words, CTA 1–3 words). Prefer approved headlines when they fit. Starting points:\n${lines.join("\n")}\nNever invent statistics, numbers, prices, discounts, awards, guarantees or product claims: only what appears in the brief, the user's copy or the approved business facts. Never use restricted words.`;
}

export function buildGeneratePrompt({ brand, logos, assets, form, W, H, concept, others, photo, refs = [], photoAttached = false, userRef = false, userRefNotes = "" }) {
  const c = CONCEPTS[concept];
  const extras = assets.filter((a) => a.category === "asset").slice(0, 8);
  const imgLines = [];
  if (photo) imgLines.push(`- id "${photo.id}": the PRODUCT PHOTO "${photo.name}", ${photo.w}x${photo.h}px (${photo.w > photo.h * 1.15 ? "landscape" : photo.h > photo.w * 1.15 ? "portrait" : "square"}). This is the hero of the creative — use it.${photoAttached ? " It is attached as image 1: look at it to choose the crop, focus point, where text can sit, and colours that suit it." : " Assume the subject is near the centre."}`);
  else imgLines.push(c.placeholder ? `- No product photo is available. Use one {"type":"photo-placeholder","x":..,"y":..,"w":..,"h":..} element where the photo will go.` : "- No product photo: design with type and colour fields only. Do not draw shapes that pretend to be a product.");
  extras.forEach((a) => imgLines.push(`- id "${a.id}": optional brand graphic "${a.name}", ${a.w}x${a.h}px — only if it clearly helps.`));
  let idx = photo && photoAttached ? 2 : 1; let refLine = "";
  if (userRef) { refLine += `\nUSER'S REFERENCE: attached image ${idx} is a reference the user wants this creative to follow${userRefNotes ? ` (${userRefNotes})` : ""}. Adopt its composition structure, scale relationships between elements and overall mood, translated into THIS brand's colours, fonts, logo and copy. Never copy its text, logo, brand name or imagery.`; idx++; }
  if (refs.length) refLine += `\nBRAND REFERENCE CREATIVES: attached image${refs.length > 1 ? "s" : ""} ${refs.map((_, i) => i + idx).join(" and ")} ${refs.length > 1 ? "are" : "is an"} approved past creative${refs.length > 1 ? "s" : ""} from this brand. Match their level of finish, typography mood and colour use — do not copy their layout or text.`;
  return `You are an award-winning art director at a top advertising agency. Design ONE paid-social advertising creative for the brand below — it must look like a real campaign ad by a professional designer, not a template or a presentation slide.

${brandBlock(brand, logos)}

CREATIVE BRIEF
Brief: ${form.brief || "(none — infer from the copy and purpose)"}
Purpose: ${form.purpose}
Target audience: ${form.audience || brand.audience || "(brand default)"}
Requested style: ${form.style}

${copyBlock(form)}

IMAGES
${imgLines.join("\n")}${refLine}

LAYOUT CONCEPT FOR THIS VARIATION: ${c.name}
${c.brief}
${others.length ? `Other variations are being made separately as: ${others.map((k) => CONCEPTS[k].name).join(", ")}. Yours must be structurally different from those.` : ""}

${gridBlock(W, H)}

${TYPE_RULES(W, H)}

${SHAPE_RULES}

COMPOSITION
- One dominant focal point; clear reading order (hook → headline → support → CTA → logo).
- Use negative space deliberately: group related text tightly, leave the rest open. No elements floating in the middle without alignment.
- Avoid centred-everything, evenly spaced "slide" layouts; prefer asymmetric, grid-anchored compositions.
- Logo: small (12–18% of canvas width), in a corner on the safe-area margin, with clear space of at least half its height; place it at most once.

${SCHEMA}`;
}

/* current canvas -> compact JSON the AI can edit */
export function serializeDoc(doc) {
  return {
    width: doc.width, height: doc.height, background: doc.background,
    elements: doc.elements.map((e) => {
      const base = { id: e.id, ...(e.locked ? { locked: true } : {}), ...(e.hidden ? { hidden: true } : {}) };
      if (e.type === "text") return { ...base, type: "text", role: e.role || undefined, text: e.text, font: e.fontFamily, weight: e.fontWeight, size: e.fontSize, lineHeight: e.lineHeight || 1.2, letterSpacing: e.letterSpacing || 0, caps: e.caps || undefined, color: e.fill, align: e.align, x: e.x, y: e.y, width: textBox(e).w };
      if (e.type === "shape") return { ...base, type: "shape", shape: e.shape, role: e.role || undefined, x: e.x, y: e.y, w: e.w, h: e.h, fill: e.fill, opacity: e.opacity ?? 1, radius: e.radius || 0, stroke: e.stroke, strokeWidth: e.strokeWidth || 0, gradient: e.gradient || undefined };
      if (e.type === "logo") return { ...base, type: "logo", logo: "keep", x: e.x, y: e.y, w: e.w, note: `ratio ${(e.w / e.h).toFixed(3)}` };
      if (e.placeholder) return { ...base, type: "photo-placeholder", x: e.x, y: e.y, w: e.w, h: e.h };
      return { ...base, type: "image", asset: "keep", name: e.name, x: e.x, y: e.y, w: e.w, h: e.h, fit: e.fit || "stretch", focus: e.fit === "cover" ? { x: e.focusX ?? 0.5, y: e.focusY ?? 0.5 } : undefined, zoom: e.zoom || undefined };
    }),
  };
}

export function buildRevisionPrompt({ brand, logos, assets, doc, instruction, keepCopy }) {
  const usable = assets.filter((a) => a.category === "product" || a.category === "asset").slice(0, 12);
  return `You are an award-winning art director revising an existing paid-social creative for the brand below. Apply the instruction precisely and keep the professional standard.

${brandBlock(brand, logos)}

CURRENT DESIGN (elements bottom to top):
${JSON.stringify(serializeDoc(doc))}

INSTRUCTION: ${instruction}

REVISION RULES
- Change only what the instruction requires. Return every other element unchanged with the same id and values.
- Keep ids of elements you keep; new elements get new ids. Elements with "locked": true must be returned exactly as they are.
- Existing images/logos keep "asset":"keep" / "logo":"keep" (you may move/resize/re-crop them; logos only via x, y, w). New images may use: ${usable.length ? usable.map((a) => `"${a.id}" (${a.category} "${a.name}", ${a.w}x${a.h})`).join("; ") : "(none)"}${logos.length ? `; logos: ${logos.map((l) => `"${l.slot}"`).join(", ")}` : ""}.
- ${keepCopy ? "Keep every text string exactly as it is unless the instruction explicitly asks to change wording." : "Never invent facts, numbers, prices or claims."}
- Canvas stays ${doc.width} x ${doc.height}.

${gridBlock(doc.width, doc.height)}

${TYPE_RULES(doc.width, doc.height)}

${SHAPE_RULES}

OUTPUT: ONLY one JSON object: {"summary":"1–2 sentences on what changed","background":"#hex","elements":[ ...full list... ],"imagePrompt":""}`;
}

/* re-compose an existing creative for a different size (not a scale-down) */
export function buildAdaptPrompt({ brand, logos, assets, doc, W, H, notes }) {
  return `You are an award-winning art director adapting an approved paid-social creative to a new placement. Re-compose it for ${W} x ${H}px — do not simply scale it. Keep the same concept, copy, images, logo, colours and typography, and rebuild the layout so it looks purpose-made for this format.

${brandBlock(brand, logos)}

SOURCE CREATIVE (${doc.width} x ${doc.height}, elements bottom to top):
${JSON.stringify(serializeDoc(doc))}
${notes ? `\nUSER NOTES: ${notes}\n` : ""}
ADAPTATION RULES
- Keep every text string exactly as it is (you may drop the kicker only if the format is very small).
- Existing images and logos keep "asset":"keep" / "logo":"keep" with the same id; re-crop images with "focus"/"zoom" so the subject stays in frame. Logos use x, y, w only.
- Every coordinate must be for the NEW ${W} x ${H} canvas. Elements with "locked": true keep their values.

${gridBlock(W, H)}

${TYPE_RULES(W, H)}

${SHAPE_RULES}

OUTPUT: ONLY one JSON object: {"summary":"one sentence on how the layout was adapted","background":"#hex","elements":[ ...full list... ],"imagePrompt":""}`;
}

/* ---------------- validation ---------------- */
const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
function snapper(allowed, counter) {
  return (c, fallback) => {
    if (typeof c !== "string") return fallback;
    let v = c.trim().toLowerCase();
    if (/^#[0-9a-f]{3}$/.test(v)) v = "#" + v.slice(1).split("").map((x) => x + x).join("");
    if (!isHex(v)) return fallback;
    if (allowed.includes(v)) return v;
    counter.n++;
    const [r, g, b] = hexToRgb(v);
    return allowed.reduce((best, a) => { const [r2, g2, b2] = hexToRgb(a); const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2; return d < best[1] ? [a, d] : best; }, [fallback, Infinity])[0];
  };
}
const num = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const SHAPE_JOBS = ["field", "scrim", "cta-button", "rule", "frame", "overlay"];

/* turns AI JSON into a safe canvas document; throws an Error with a readable message if unusable */
export function validateDesign(spec, ctx) {
  const { W, H, brand, assetsById, logos, prev, form, photo } = ctx;
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw new Error("The AI reply was not a design object.");
  if (!Array.isArray(spec.elements) || !spec.elements.length) throw new Error("The AI reply contained no design elements.");
  const warnings = [];
  const counter = { n: 0 };
  const allowed = allowedColors(brand);
  const snap = snapper(allowed, counter);
  const fonts = [...new Set([brand.primaryFont, brand.secondaryFont])];
  const g = gridFor(W, H);
  if ((spec.width && +spec.width !== W) || (spec.height && +spec.height !== H)) warnings.push(`Kept your exact ${W}×${H} size (the AI suggested another).`);
  const prevById = prev ? Object.fromEntries(prev.elements.map((e) => [e.id, e])) : {};
  const usedIds = new Set();
  const newId = (want) => { const id = typeof want === "string" && prevById[want] && !usedIds.has(want) ? want : uid(); usedIds.add(id); return id; };
  const background = snap(spec.background, brand.primaryColor.toLowerCase());
  const out = [];
  let decor = 0;
  const snapX = (x, w) => {
    const tol = g.gutter * 1.6;
    const s = g.starts.reduce((b, v) => (Math.abs(v - x) < Math.abs(b - x) ? v : b), g.starts[0]);
    const nx = Math.abs(s - x) <= tol ? s : x;
    const r = nx + w; const e = g.ends.reduce((b, v) => (Math.abs(v - r) < Math.abs(b - r) ? v : b), g.ends[0]);
    return [nx, Math.abs(e - r) <= tol && e > nx ? e - nx : w];
  };

  for (const raw of spec.elements.slice(0, 40)) {
    if (!raw || typeof raw !== "object") continue;
    const p = prevById[raw.id];
    if (p && p.locked) { out.push({ ...p }); usedIds.add(p.id); continue; }
    const x = num(raw.x), y = num(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < -W || x > W * 2 || y < -H || y > H * 2) { warnings.push(`Removed an element with invalid coordinates (${String(raw.type || "unknown").slice(0, 20)}).`); continue; }
    const role = typeof raw.role === "string" ? raw.role.slice(0, 20) : undefined;
    const common = { x: Math.round(x), y: Math.round(y), role, brandId: brand.id, ...(p && p.hidden ? { hidden: true } : {}) };
    const opacity = Number.isFinite(num(raw.opacity)) ? clamp(num(raw.opacity), 0, 1) : 1;
    const wh = () => { const w = num(raw.w), h = num(raw.h); return w > 0 && h > 0 && w <= W * 3 && h <= H * 3 ? [Math.round(w), Math.round(h)] : null; };

    if (raw.type === "shape") {
      const s = wh(); if (!s) { warnings.push("Removed a shape with an invalid size."); continue; }
      const job = SHAPE_JOBS.includes(role) ? role : "decoration";
      if (job === "decoration") { decor++; warnings.push("Removed an unnecessary decorative shape."); continue; }
      const gr = raw.gradient && typeof raw.gradient === "object" ? { to: snap(raw.gradient.to, allowed[0]), direction: ["down", "up", "left", "right"].includes(raw.gradient.direction) ? raw.gradient.direction : "down", fromOpacity: clamp(Number.isFinite(num(raw.gradient.fromOpacity)) ? num(raw.gradient.fromOpacity) : 0, 0, 1), toOpacity: clamp(Number.isFinite(num(raw.gradient.toOpacity)) ? num(raw.gradient.toOpacity) : 0.85, 0, 1) } : undefined;
      const fill = raw.fill === "none" && !gr ? "none" : snap(raw.fill, gr ? gr.to : allowed[0]);
      out.push({ ...common, role: job, id: newId(raw.id), type: "shape", shape: raw.shape === "ellipse" ? "ellipse" : "rect", name: { "cta-button": "CTA button", scrim: "Scrim", field: "Colour field", rule: "Rule", frame: "Frame", overlay: "Overlay" }[job] || "Shape", w: s[0], h: s[1], fill, gradient: gr, opacity, radius: clamp(num(raw.radius) || 0, 0, Math.max(...s)), stroke: snap(raw.stroke, allowed[0]), strokeWidth: clamp(num(raw.strokeWidth) || 0, 0, 40), lockRatio: false });
      continue;
    }
    if (raw.type === "photo-placeholder" || (raw.type === "image" && raw.asset === "keep" && p && p.placeholder)) {
      const s = wh(); if (!s) continue;
      if (photo) { out.push({ ...common, id: newId(raw.id), type: "image", src: photo.data, assetId: photo.id, iw: photo.w, ih: photo.h, name: photo.name.replace(/\.[a-z0-9]+$/i, ""), w: s[0], h: s[1], fit: "cover", focusX: 0.5, focusY: 0.5, zoom: 1, lockRatio: false }); warnings.push("Filled the photo placeholder with your product photo."); }
      else out.push({ ...common, id: newId(raw.id), type: "image", placeholder: true, src: "", name: "Photo placeholder", w: s[0], h: s[1], fit: "cover", lockRatio: false });
      continue;
    }
    if (raw.type === "image") {
      let src, assetId, name, iw, ih;
      if (raw.asset === "keep" && p && p.type === "image") { src = p.src; assetId = p.assetId; name = p.name; iw = p.iw; ih = p.ih; }
      else if (assetsById[raw.asset]) { const a = assetsById[raw.asset]; src = a.data; assetId = a.id; name = a.name.replace(/\.[a-z0-9]+$/i, ""); iw = a.w; ih = a.h; }
      else { warnings.push("Removed an image that referenced an unknown asset."); continue; }
      const s = wh(); if (!s) { warnings.push("Removed an image with an invalid size."); continue; }
      const fit = raw.fit === "contain" ? "contain" : raw.fit === "stretch" && p && !p.fit ? undefined : "cover";
      const f = raw.focus && typeof raw.focus === "object" ? raw.focus : {};
      out.push({ ...common, id: newId(raw.id), type: "image", src, assetId, iw, ih, name: name || "Image", w: s[0], h: s[1], fit, focusX: clamp(Number.isFinite(num(f.x)) ? num(f.x) : p ? p.focusX ?? 0.5 : 0.5, 0, 1), focusY: clamp(Number.isFinite(num(f.y)) ? num(f.y) : p ? p.focusY ?? 0.5 : 0.5, 0, 1), zoom: clamp(num(raw.zoom) || (p && p.zoom) || 1, 1, 3), lockRatio: !fit, opacity });
      continue;
    }
    if (raw.type === "logo") {
      let src, ratio, name, iw, ih;
      if (raw.logo === "keep" && p && p.type === "logo") { src = p.src; ratio = p.w / p.h; name = p.name; iw = p.iw; ih = p.ih; }
      else { const l = logos.find((q) => q.slot === raw.logo); if (!l) { warnings.push(`Removed a logo that isn't in the brand kit — logos are never invented.`); continue; } src = l.data; ratio = l.w / l.h; name = `${brand.name} ${l.slot} logo`; iw = l.w; ih = l.h; }
      if (!(ratio > 0) || !Number.isFinite(ratio)) ratio = 1;
      let w = num(raw.w); if (!(w > 0)) { warnings.push("Removed a logo with an invalid size."); continue; }
      w = Math.min(w, W * 0.4, (H * 0.2) * ratio); const h = w / ratio;
      const lx = clamp(common.x, g.safe.left, W - g.safe.right - w), ly = clamp(common.y, g.safe.top, H - g.safe.bottom - h);
      out.push({ ...common, id: newId(raw.id), type: "logo", brandLogo: true, src, iw, ih, name, x: Math.round(lx), y: Math.round(ly), w: Math.round(w), h: Math.round(h), lockRatio: true });
      continue;
    }
    if (raw.type === "text") {
      let text = typeof raw.text === "string" ? raw.text.replace(/\r/g, "").trim().slice(0, 400) : "";
      if (form && form.copyMode === "exact") {
        const want = { headline: form.headline, subheadline: form.subheadline, cta: form.cta }[role];
        if (want && want.trim() && text !== want.trim()) { text = want.trim(); warnings.push(`Restored your exact ${role} wording.`); }
      }
      if (!text) continue;
      const heading = role === "headline" || role === "cta" || role === "kicker";
      let fam = typeof raw.font === "string" ? raw.font : "";
      if (!fonts.includes(fam)) { if (fam) warnings.push(`Replaced font "${fam.slice(0, 30)}" with a brand font.`); fam = heading ? brand.primaryFont : brand.secondaryFont; }
      const weight = closestWeight(fam, Number.isFinite(num(raw.weight)) ? num(raw.weight) : heading ? 700 : 400);
      const size = clamp(Math.round(num(raw.size) || g.minText * 2), g.minText, Math.round(Math.min(W, H) * 0.3));
      const maxW = W - g.safe.left - g.safe.right;
      let width = clamp(Math.round(num(raw.width) || maxW), Math.min(maxW, size * 2), maxW);
      let tx = clamp(common.x, g.safe.left, W - g.safe.right - width);
      [tx, width] = snapX(tx, width);
      const el = {
        ...common, id: newId(raw.id), type: "text", name: role ? role[0].toUpperCase() + role.slice(1) : "Text", text,
        fontFamily: fam, fontWeight: weight, fontSize: size, fill: snap(raw.color, "#111111"),
        align: ["left", "center", "right"].includes(raw.align) ? raw.align : "left", x: Math.round(tx), y: common.y, wrapWidth: Math.round(width), opacity,
        lineHeight: clamp(num(raw.lineHeight) || (role === "headline" ? 1.05 : 1.3), 0.85, 2),
        letterSpacing: Math.round(clamp(num(raw.letterSpacing) || 0, -0.08 * size, 0.4 * size) * 10) / 10,
        caps: !!raw.caps,
      };
      out.push(el);
      continue;
    }
    warnings.push(`Removed an element of unknown type "${String(raw.type).slice(0, 20)}".`);
  }
  if (prev) prev.elements.forEach((e, i) => { if (e.locked && !out.some((o) => o.id === e.id)) { out.splice(Math.min(i, out.length), 0, { ...e }); warnings.push(`Kept locked element "${e.name}" unchanged.`); } });
  if (!out.length) throw new Error("None of the AI's elements passed validation, so nothing was changed.");
  return { doc: { width: W, height: H, background, elements: out }, warnings: [...new Set(warnings)], colorFixes: counter.n };
}

export function aiErrorMessage(e) {
  const code = e && e.code;
  return ({
    not_granted: "AI access wasn't allowed for this page. Reload it and choose Allow when Claude asks.",
    sampling_disabled: "AI isn't available for this Claude account or organization.",
    capability_disabled: "AI isn't available in this view. Open the studio inside Claude.",
    not_declared: "AI isn't switched on for this page.",
    rate_limited: e && e.message ? e.message : "Too many AI requests at once. Wait a minute and try again.",
    session_expired: "Your sign-in has expired. Sign in again, then retry.",
    refused: e && e.message ? e.message : "The AI declined this request. Try rewording the brief.",
    invalid_json: "The AI's reply wasn't valid design data. Please try again.",
    empty_completion: "The AI returned nothing. Try again with a shorter brief.",
    prompt_too_large: "The brief and brand kit are too long to send. Shorten the guidelines or brief.",
    image_rejected: e && e.message ? e.message : "One of the images couldn't be sent to the AI. Try a different photo (JPG, PNG or WEBP).",
    cancelled: "Stopped.",
  })[code] || (e && e.message ? e.message : "AI generation failed because of a temporary problem. Please try again.");
}
