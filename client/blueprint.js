import { eligible } from "./designpolicy.js";
import { rescaleBoxes } from "./boxes.js";
import { designQuality } from "./orchestrate.js";
/* Reference blueprint engine.
   1. The AI reads the uploaded reference as a graphic design and returns a structured BLUEPRINT:
      photo placement and subject, panels/cards (tone, opacity, radius, shadow), text slots and their
      hierarchy, logo position and size, USP and financial treatment, CTA style, overlays.
      Never the reference's text, figures, prices or logos.
   2. This engine rebuilds that design with the selected brand's logo, colours, fonts and the user's
      exact copy: every text block is measured with the real fonts, panels grow or shrink to their
      content, nothing collides, and a different canvas shape is adapted proportionally. */
import { uid, closestWeight as cw0, GOOGLE_FONTS } from "./shared.jsx";
import { textBox, lineRects, ensureFonts, measure, shown } from "./layout.jsx";
import { ratio, hexRgb, gridFor, typeUnit } from "./quality.js";
import { palette, ENGINE_VERSION, subjectRect, ensureLogoVisible } from "./autolayout.js";
import { BULLET } from "./content.js";

const R = Math.round; const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const closestWeight = (f, w) => (GOOGLE_FONTS[f] ? cw0(f, w) : 400);

/* ---------- 1. analysis prompt + normaliser ---------- */
export const BLUEPRINT_ROLES = ["kicker", "headline", "subhead", "body", "usps", "urgency", "finance", "cta", "disclaimer", "logo", "badge"];
export function blueprintPrompt({ brandName, contentSummary, mode }) {
  return `REFERENCE DESIGN BLUEPRINT. The attached image is a professionally designed advertisement chosen as the reference for a new ${brandName} creative. Analyse it as a complete graphic design and describe its STRUCTURE (not its words) so that a layout engine can rebuild the same design with different copy, brand colours and a new photograph.
Coordinates are fractions of the reference image (0–1, origin top-left): x, y, w, h.
Report:
- photo: where the photograph sits (usually the whole canvas if it is a background photo) and the main subject's box and a short description (e.g. "smiling couple holding coffee cups"). If there is no photo, photo = null.
- overlay: any gradient or dark band over the photo ("none", "bottom", "top", "left", "right"), and strength 0–1.
- panels: every graphic panel, card, band or bar that sits behind text: box, tone ("light", "dark", "brand", "accent"), opacity 0–1 (translucent glass ≈ 0.75–0.9), corner radius as a fraction of the panel width, shadow true/false, border true/false.
- slots: where each kind of content sits: role (${BLUEPRINT_ROLES.join(", ")}), box, align (left/center/right), tone of the text ("light", "dark", "accent"), and for headline whether it is two-tone. "usps" = the group of benefit items; "finance" = the group of investment/price figures; "badge" = a stat badge such as "25+ outlets"; "logo" = the brand logo.
- styles: uspStyle ("cards", "list", "chips", "icons" = each benefit beside an icon), financeStyle ("bar", "cards", "inline"), ctaShape ("pill", "rounded", "square"), headlineCase ("upper", "as-is"), iconStyle ("line icons", "none").
- notes: one sentence on what makes the design work (hierarchy, layering, negative space).
Do NOT transcribe the reference's text, prices, figures, claims or brand names anywhere in your answer.
The new creative's copy: ${contentSummary}. Influence mode: ${mode}.
Reply with ONLY JSON: {"photo":{"x":0,"y":0,"w":1,"h":1,"subject":{"x":0,"y":0,"w":0,"h":0,"desc":""}} or null,"overlay":{"type":"bottom","strength":0.6},"panels":[{"x":0,"y":0,"w":0,"h":0,"tone":"light","opacity":0.85,"radius":0.04,"shadow":true,"border":false}],"slots":[{"role":"headline","x":0,"y":0,"w":0,"h":0,"align":"left","tone":"accent","twoTone":false}],"styles":{"uspStyle":"cards","financeStyle":"bar","ctaShape":"pill","headlineCase":"as-is","iconStyle":"none"},"notes":""}`;
}
const box = (b) => { if (!b || typeof b !== "object") return null; const n = (v) => clamp(Number(v) || 0, 0, 1); const x = n(b.x), y = n(b.y); const w = clamp(Number(b.w) || 0, 0, 1 - x), h = clamp(Number(b.h) || 0, 0, 1 - y); return w > 0.01 && h > 0.005 ? { x, y, w, h } : null; };
export function normalizeBlueprint(raw, refW = 1, refH = 1) {
  if (!raw || typeof raw !== "object") return null;
  raw = JSON.parse(JSON.stringify(raw)); /* the model may answer in its own coordinate scale */
  rescaleBoxes(raw, [raw.photo, raw.photo && raw.photo.subject, ...(Array.isArray(raw.panels) ? raw.panels : []), ...(Array.isArray(raw.slots) ? raw.slots : [])], refW > 1 ? { w: refW, h: refH } : null);
  const photo = raw.photo && box(raw.photo) ? { ...box(raw.photo), subject: raw.photo.subject && box(raw.photo.subject) ? { ...box(raw.photo.subject), desc: String(raw.photo.subject.desc || "").slice(0, 120) } : null } : null;
  const panels = (Array.isArray(raw.panels) ? raw.panels : []).map((p) => { const b = box(p); return b && { ...b, tone: ["light", "dark", "brand", "accent"].includes(p.tone) ? p.tone : "dark", opacity: clamp(Number(p.opacity ?? 0.9), 0.3, 1), radius: clamp(Number(p.radius) || 0, 0, 0.5), shadow: !!p.shadow, border: !!p.border }; }).filter(Boolean).slice(0, 8);
  const slots = (Array.isArray(raw.slots) ? raw.slots : []).map((s) => { const b = box(s); return b && BLUEPRINT_ROLES.includes(s.role) && { ...b, role: s.role, align: ["left", "center", "right"].includes(s.align) ? s.align : "left", tone: ["light", "dark", "accent"].includes(s.tone) ? s.tone : null, twoTone: !!s.twoTone }; }).filter(Boolean).slice(0, 16);
  if (!slots.some((s) => s.role === "headline")) return null;
  const st = raw.styles || {};
  let o = raw.overlay || {};
  const tint = panels.find((p) => p.w >= 0.9 && p.h >= 0.9 && p.opacity < 0.7);
  if (tint) { panels.splice(panels.indexOf(tint), 1); if (!o.type || o.type === "none") o = { type: "full", strength: tint.opacity }; }
  return {
    aspect: refH / refW, photo, panels, slots,
    overlay: { type: ["none", "bottom", "top", "left", "right", "full"].includes(o.type) ? o.type : "none", strength: clamp(Number(o.strength) || 0, 0, 1) },
    styles: { uspStyle: ["cards", "list", "chips", "icons"].includes(st.uspStyle) ? (st.uspStyle === "list" && /icon/i.test(String(st.iconStyle || "")) && !/none/i.test(String(st.iconStyle)) ? "icons" : st.uspStyle) : /icon/i.test(String(st.iconStyle || "")) && !/none/i.test(String(st.iconStyle)) ? "icons" : "list", financeStyle: ["bar", "cards", "inline"].includes(st.financeStyle) ? st.financeStyle : "inline", ctaShape: ["pill", "rounded", "square"].includes(st.ctaShape) ? st.ctaShape : "pill", headlineCase: st.headlineCase === "upper" ? "upper" : "as-is" },
    notes: String(raw.notes || "").slice(0, 300),
  };
}

/* ---------- 2. layout ---------- */
/* the plain background colour of a product shot (its corners), so the product's area blends with its own ground */
async function groundColor(data) {
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = data; });
    const c = document.createElement("canvas"); c.width = 32; c.height = 32; const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, 32, 32);
    const px = [[0, 0], [31, 0], [0, 31], [31, 31], [16, 0], [16, 31]].map(([a, b]) => x.getImageData(a, b, 1, 1).data);
    const avg = [0, 1, 2].map((k) => px.reduce((s2, p) => s2 + p[k], 0) / px.length);
    if (px.some((p) => [0, 1, 2].some((k) => Math.abs(p[k] - avg[k]) > 18) || p[3] < 200)) return null;
    return "#" + avg.map((v) => R(v).toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}
const inside = (s, p) => { const cx = s.x + s.w / 2, cy = s.y + s.h / 2; return cx > p.x && cx < p.x + p.w && cy > p.y && cy < p.y + p.h; };
const ORDER = ["kicker", "headline", "subhead", "body", "usps", "finance", "cta", "disclaimer"];
/* split "Capital Commitment Starts from ₹70 Lakhs" into a small label and a big figure (same words, two layers) */
export function splitFigure(text) {
  const t = String(text);
  const m = /^(.*?)((?:[₹$€£]|rs\.?\s?|inr\s?)\s?[\d.,]+\s*(?:lakhs?|lacs?|lac|crores?|cr|k|l|million|mn|bn)?\*?|[\d.,]+\s*%(?:\s*off)?\*?|[\d.,]+\+?\s*(?:lakhs?|crores?|cr)\*?)(.*)$/i.exec(t);
  if (!m) return null;
  const pre = m[1].trim(), post = m[3].trim();
  const symbolsOnly = !/[\p{L}\p{N}]/u.test(pre);
  if (pre && !symbolsOnly && post.length <= 24) return { label: m[1].replace(/\s+$/, ""), figure: (m[2] + m[3]).trim(), first: "label" };
  /* "🛡️ ₹1.05 Lakhs Monthly Minimum Payout Protection*" → big "🛡️ ₹1.05 Lakhs", small label after it */
  if (post && /^[\p{L}]/u.test(post)) return { figure: (m[1] + m[2]).trim(), label: post, first: "figure" };
  return null;
}
const fitSize = (e, maxW, maxH, hi, lo, oneLine) => { /* biggest font size (≤hi) whose wrapped text fits maxW × maxH without splitting words */
  let a = lo, b = hi, best = lo;
  for (let k = 0; k < 14; k++) { const mid = (a + b) / 2; e.fontSize = R(mid); const lw = Math.max(0, ...shown(e).split(/\s+/).map((w) => measure(e, w))); const tb = textBox(e); const ok = lw <= maxW && tb.h <= maxH && (!oneLine || tb.widest <= maxW && lineRects(e).length <= 1); if (ok) { best = R(mid); a = mid; } else b = mid; }
  e.fontSize = best; return best;
};

/* tune: corrections from validation or the AI review — { headline: ×type size cap, depth: shadows/borders, opacity: min panel opacity, logo: ×size, spacing: ×gaps } */
/* blueprints stored before tints were recognised: a translucent panel over (nearly) the whole canvas is a photo tint */
export function untint(bp) {
  const t = bp && (bp.panels || []).find((p) => p.w >= 0.9 && p.h >= 0.9 && p.opacity < 0.7 && !p.exact);
  if (!t) return bp;
  return { ...bp, panels: bp.panels.filter((p) => p !== t), overlay: bp.overlay && bp.overlay.type !== "none" ? bp.overlay : { type: "full", strength: t.opacity } };
}
export async function layoutBlueprint({ W, H, brand, content, logo, photo, blueprint: bp0, mode = "balanced", photoFocus, photoSubject, tune = {} }) {
  const bp = untint(bp0);
  const fams = [brand.primaryFont, brand.secondaryFont].filter(Boolean);
  await ensureFonts(fams.flatMap((f) => [300, 400, 500, 600, 700, 800].map((w) => [f, closestWeight(f, w)])));
  const sample = content.blocks.map((b) => b.text).join(" ");
  await Promise.race([Promise.all(fams.map((f) => document.fonts.load(`700 40px "${f}"`, sample).catch(() => {}))), new Promise((r) => setTimeout(r, 3000))]);
  const g = gridFor(W, H); const floor = g.minText; const u = typeUnit(W, H);
  const pal = palette(brand, "dark"); const light = palette(brand, "light");
  const brandId = brand.id; const notes = [], info = [];
  const allBrand = [brand.primaryColor, brand.secondaryColor, ...(brand.extraColors || [])];
  const px = (b) => ({ x: R(b.x * W), y: R(b.y * H), w: R(b.w * W), h: R(b.h * H) });
  const head = brand.primaryFont, body = brand.secondaryFont || brand.primaryFont;
  const els = [];

  /* background + photo */
  const bgFill = pal.panel;
  els.push({ id: uid(), type: "shape", shape: "rect", role: "field", name: "Background", x: 0, y: 0, w: W, h: H, fill: bgFill, opacity: 1, radius: 0, stroke: bgFill, strokeWidth: 0, lockRatio: false, brandId });
  const pb = bp.photo ? px(bp.photo) : null;
  /* the product's own plain ground; when one of the brand's colours is practically the same, that colour is used */
  if (pb && photo && photo.data && photo.product) { let gc = await groundColor(photo.data); if (gc) { const near = [...allBrand, "#ffffff"].map((c) => c.toLowerCase()).find((c) => hexRgb(c).every((v, i) => Math.abs(v - hexRgb(gc)[i]) <= 12)); if (near) gc = near; } if (gc) els.push({ id: uid(), type: "shape", shape: "rect", role: "photo-ground", name: "Product ground", ...pb, fill: gc, opacity: 1, radius: 0, stroke: gc, strokeWidth: 0, lockRatio: false, brandId }); }
  if (pb) {
    els.push(photo && photo.data
      ? { id: uid(), type: "image", role: "photo", name: photo.product ? "Product image" : "Generated visual", src: photo.data, assetId: photo.assetId, iw: photo.w, ih: photo.h, ...pb, fit: photo.product ? "contain" : "cover", focusX: photoFocus ? photoFocus.x : 0.5, focusY: photoFocus ? photoFocus.y : 0.5, zoom: 1, lockRatio: false, opacity: 1, brandId }
      : { id: uid(), type: "image", role: "photo", placeholder: true, src: "", name: "Photo placeholder", ...pb, fit: "cover", lockRatio: false, brandId });
  }
  if (bp.overlay.type === "full" && bp.overlay.strength > 0.05 && pb) {
    /* an even tint over the whole photograph (the reference darkens or warms its image) */
    els.push({ id: uid(), type: "shape", shape: "rect", role: "tint", name: "Photo tint", ...pb, fill: pal.darkest, opacity: clamp(bp.overlay.strength, 0.1, 0.5), radius: 0, stroke: pal.darkest, strokeWidth: 0, lockRatio: false, brandId });
  } else if (bp.overlay.type !== "none" && bp.overlay.strength > 0.05 && pb) {
    const dir = { bottom: "down", top: "up", left: "left", right: "right" }[bp.overlay.type];
    const area = bp.overlay.type === "bottom" ? { x: 0, y: R(H * 0.45), w: W, h: R(H * 0.55) } : bp.overlay.type === "top" ? { x: 0, y: 0, w: W, h: R(H * 0.5) } : bp.overlay.type === "left" ? { x: 0, y: 0, w: R(W * 0.6), h: H } : { x: R(W * 0.4), y: 0, w: R(W * 0.6), h: H };
    els.push({ id: uid(), type: "shape", shape: "rect", role: "scrim", name: "Overlay", ...area, fill: pal.darkest, gradient: { to: pal.darkest, direction: dir, fromOpacity: 0, toOpacity: clamp(bp.overlay.strength, 0.3, 0.92) }, opacity: 1, radius: 0, stroke: pal.darkest, strokeWidth: 0, lockRatio: false, brandId });
  }

  /* panels in brand colours; the text colour inside each is chosen for contrast */
  const lum = (c) => { const [r, g, b] = hexRgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const lightGlass = [...allBrand, "#ffffff"].filter(Boolean).map((c) => c.toLowerCase()).sort((a, b) => lum(b) - lum(a)).find((c) => lum(c) > 0.8) || "#ffffff";
  /* "field": an invisible zone on the plain background — it only groups its slots so they flow without colliding */
  const toneFill = (t) => (t === "field" ? bgFill.toLowerCase() : t === "light" ? lightGlass : t === "brand" ? brand.primaryColor.toLowerCase() : t === "accent" ? brand.secondaryColor.toLowerCase() : pal.darkest);
  /* panels nested inside another panel (a benefits box, a button plate) are decorations of the content they hold, not separate groups */
  const contains = (a, b) => a !== b && b.x >= a.x - 0.01 && b.y >= a.y - 0.01 && b.x + b.w <= a.x + a.w + 0.01 && b.y + b.h <= a.y + a.h + 0.01;
  const nested = bp.panels.filter((q) => bp.panels.some((o) => contains(o, q)));
  const panels = bp.panels.filter((q) => !nested.includes(q)).map((p) => {
    const fill = toneFill(p.tone);
    const textOn = [pal.darkest, "#ffffff", "#111111"].find((c) => ratio(hexRgb(c), hexRgb(fill)) >= 4.5) || "#ffffff";
    /* accent text (offers, figures) must read at body size: a brand accent with ≥4.5:1, else the nearest brand accent
       deepened (or lightened) just enough, keeping its hue */
    const readable = (c) => { const bg = hexRgb(fill), dark = (bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114) > 140; let rgb = hexRgb(c); for (let k = 0; k < 12 && ratio(rgb, bg) < 4.5; k++) rgb = rgb.map((v) => Math.round(dark ? v * 0.85 : v + (255 - v) * 0.15)); return ratio(rgb, bg) >= 4.5 ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : null; };
    const accents = [brand.secondaryColor, ...(brand.extraColors || []), brand.primaryColor].map((c) => c.toLowerCase()).filter((c) => c !== fill);
    /* only the brand's own colours (or the panel's text colour) — never a derived tint */
    const accentOn = accents.find((c) => ratio(hexRgb(c), hexRgb(fill)) >= 4.5) || textOn;
    if (p.exact) return { ...p, ...px(p), fill, textOn, accentOn, opacity: clamp(p.opacity, 0, 1), shadow: !!p.shadow };
    return { ...p, ...px(p), fill, textOn, accentOn, opacity: Math.max(tune.opacity || 0, p.tone === "light" || p.tone === "dark" ? Math.max(p.opacity, mode === "close" ? 0.55 : 0.72) : Math.max(p.opacity, mode === "close" ? 0.8 : 0.9)), /* the reference's own transparency where it stays readable; an opaque variant competes */ shadow: p.shadow || !!tune.depth };
  });
  /* a nested panel behind a slot (other than the button) becomes that slot's backing box */
  const slotBox = (sl) => nested.find((q) => sl.role !== "cta" && inside({ x: sl.nx, y: sl.ny, w: sl.w / W, h: sl.h / H }, q));

  /* content → slots */
  const slots = bp.slots.filter((s) => s.role !== "badge").map((s) => ({ ...s, ...px(s), refH: R(s.h * H * (s.hScale || 1)), nx: s.x, ny: s.y }));
  const byRole = (r) => slots.filter((s) => s.role === r);
  const kinds = { kicker: ["kicker"], headline: ["headline"], subhead: ["subhead"], body: ["support"], usps: ["usp", "offer"], urgency: ["urgency"], finance: ["finance"], cta: ["cta"], disclaimer: ["disclaimer"] };
  const assigned = new Map(); /* slot -> blocks */
  const leftover = [];
  content.blocks.forEach((b, i) => {
    const role = Object.keys(kinds).find((r) => kinds[r].includes(b.kind));
    let slot = role && byRole(role)[0];
    const alt = { body: ["subhead", "usps"], subhead: ["body", "kicker"], kicker: ["subhead"], usps: ["finance", "body", "subhead"], finance: ["usps", "body", "subhead"], disclaimer: [] }[role] || [];
    for (const r2 of alt) if (!slot) slot = byRole(r2)[0];
    if (!slot) { leftover.push({ b, i }); return; }
    if (!assigned.has(slot)) assigned.set(slot, []); assigned.get(slot).push({ b, i });
  });
  /* content without a matching slot joins the headline's group, in reading order — nothing is dropped */
  const hs = byRole("headline")[0];
  const groupOf = (s) => panels.findIndex((p) => inside(s, p));
  const hostIdx = groupOf(hs);
  if (leftover.length) {
    const host = { role: "extra", align: hs.align, x: hs.x, w: hs.w, y: hs.y + hs.h, h: R(H * 0.05), nx: hs.nx, ny: hs.ny + 0.001, tone: null };
    slots.push(host); assigned.set(host, leftover);
    info.push(`The reference has no place for ${leftover.map(({ b }) => b.kind).join(", ")} — added under the headline.`);
  }

  /* build items (elements with measured heights) for one slot at type scale s */
  const sizeFor = (role, s) => {
    const lerp = (a, b) => b + (a - b) * s;
    const bodyS = Math.max(floor, R(lerp(u * 0.034, u * 0.022)));
    return { kicker: Math.max(floor, R(bodyS * 1.05)), headline: Math.max(R(bodyS * 1.8), R(lerp(u * 0.105, u * 0.05))), subhead: Math.max(floor, R(bodyS * 1.15)), body: bodyS, extra: bodyS, usps: bodyS, urgency: Math.max(floor, R(bodyS * 1.05)), finance: Math.max(floor, R(bodyS * 0.85)), figure: Math.max(floor, R(lerp(u * 0.07, u * 0.04))), cta: Math.max(floor, R(bodyS * 1.0)), disclaimer: Math.max(floor, R(bodyS * 0.62)) }[role] || bodyS;
  };
  const T = (kind, text, size, fill, x, w, align, extra = {}) => ({ id: uid(), type: "text", role: { support: "body", subhead: "subheadline" }[kind] || kind, name: { headline: "Headline", subhead: "Subheadline", support: "Supporting copy", usp: "USP", finance: "Financial highlight", offer: "Offer", urgency: "Urgency line", cta: "CTA", disclaimer: "Disclaimer", kicker: "Kicker" }[kind] || "Text", text, fontFamily: kind === "headline" ? head : body, fontWeight: kind === "headline" ? closestWeight(head, 800) : kind === "urgency" ? closestWeight(body, 700) : kind === "kicker" || kind === "cta" || kind === "usp" || kind === "offer" ? closestWeight(body, 600) : closestWeight(body, 400), fontSize: size, lineHeight: kind === "headline" ? 1.02 : 1.28, letterSpacing: kind === "kicker" ? R(size * 0.06) : kind === "urgency" ? R(size * 0.02) : 0, fill, align, x, y: 0, wrapWidth: w, brandId, ...extra });

  let ctaRoom = 0, ctaMin = 0, headSize = 0;
  /* hierarchy: inside a group, nothing competes with the headline */
  const underHead = (fs) => (headSize ? Math.max(floor, Math.min(fs, R(headSize * 0.58))) : fs);
  const buildSlot = (slot, s, colours, maxW, key) => {
    const list = assigned.get(key || slot) || []; if (!list.length) return null;
    const w = Math.min(slot.w, maxW); const x = slot.align === "right" ? slot.x + slot.w - w : slot.x;
    const parts = []; let h = 0; const gap = R(sizeFor("body", s) * 0.55 * (tune.spacing || 1));
    const push = (el, eh, extraEls = []) => { parts.push({ el, dy: h, extraEls }); h += eh + gap; };
    /* no word of a benefit may be split across lines: the type steps down until the longest word fits its card */
    /* whole words (hyphenated ones included) are kept on one line whenever a readable size allows it; a break after a
       hyphen is only the last resort at the smallest readable size */
    const wordFits = (el) => Math.max(0, ...shown(el).split(/\s+/).map((q) => measure(el, q))) <= (el.wrapWidth || 1e9) + 0.5;
    if (slot.role === "usps" && bp.styles.uspStyle === "icons" && list.length > 1) {
      /* benefits with check-mark icons: an accent disc + tick beside each line, in columns when the slot is wide */
      let sz = underHead(sizeFor("usps", s));
      const cap = slot.refH ? slot.refH * (mode === "close" ? 1.3 : mode === "inspired" ? 2.4 : 1.7) : Infinity;
      const tickOn = ratio([255, 255, 255], hexRgb(colours.accent)) >= 2.6 ? "#ffffff" : pal.darkest;
      let items, rowsH, cols, cwid, d, ig, colCap = 9;
      for (let k = 0; k < 18; k++) {
        d = R(sz * 1.45); ig = R(sz * 0.6);
        cols = Math.max(1, Math.min(list.length, Math.floor(w / Math.max(u * 0.3, 1)), list.length === 4 ? 2 : 3, colCap));
        cwid = R((w - ig * 2 * (cols - 1)) / cols);
        items = []; rowsH = [];
        list.forEach(({ b, i }, kk) => {
          const mk = (/^\s*[•·▪◦●○■□\-–—✔✓]\s*/.exec(b.text) || [""])[0];
          const el = T(b.kind, b.text.slice(mk.length), sz, colours.textOn, 0, cwid - d - ig, "left", { contentKey: b.kind + ":" + i, ...(mk ? { marker: mk } : {}) });
          const r = Math.floor(kk / cols); rowsH[r] = Math.max(rowsH[r] || 0, Math.max(textBox(el).h, d));
          items.push({ el, r, c: kk % cols });
        });
        if (rowsH.reduce((a2, v) => a2 + v + ig, -ig) <= cap && items.every((q) => wordFits(q.el))) break;
        if (sz <= floor) { if (cols > 1 && !items.every((q) => wordFits(q.el))) { colCap = cols - 1; continue; } break; }
        sz = Math.max(floor, Math.round(sz * 0.93));
      }
      const top = h;
      items.forEach(({ el, r, c }) => {
        const cy = top + rowsH.slice(0, r).reduce((a2, v) => a2 + v + ig, 0); const cx = x + c * (cwid + ig * 2);
        const th = textBox(el).h; el.x = cx + d + ig;
        parts.push({ el, dy: cy + Math.max(0, R((d - th) / 2)), extraEls: [
          { id: uid(), type: "shape", shape: "ellipse", role: "icon", name: "Benefit icon", x: cx, y: 0, _dy: cy + Math.max(0, R((th - d) / 2)), w: d, h: d, fill: colours.accent, opacity: 1, radius: 0, stroke: colours.accent, strokeWidth: 0, lockRatio: true, brandId },
          { id: uid(), type: "shape", shape: "tick", role: "icon", name: "Benefit tick", x: cx + R(d * 0.18), y: 0, _dy: cy + Math.max(0, R((th - d) / 2)) + R(d * 0.18), w: R(d * 0.64), h: R(d * 0.64), fill: "none", stroke: tickOn, strokeWidth: Math.max(2, R(d * 0.09)), opacity: 1, radius: 0, lockRatio: true, brandId }] });
      });
      h = top + rowsH.reduce((a2, v) => a2 + v + ig, 0);
      return { slot, parts, h: h - ig };
    }
    if (slot.role === "usps" && bp.styles.uspStyle !== "list" && !slot.boxed && list.length > 1) {
      /* benefit cards in a row (or a grid when they don't fit) */
      let sz = underHead(sizeFor("usps", s));
      if (slot.refH) { const grow = mode === "close" ? 1.3 : mode === "inspired" ? 2.4 : 1.7; const rows = Math.ceil(list.length / Math.max(1, Math.min(list.length, Math.floor(w / Math.max(u * 0.2, 1))))); const per = slot.refH * grow / rows; sz = Math.max(floor, Math.min(sz, R(per / 3.6))); }
      let pad = R(sz * 0.7);
      let cols = Math.max(1, Math.min(list.length, Math.floor((w + pad) / Math.max(u * 0.2, 1))));
      let cwid = R((w - pad * (cols - 1)) / cols);
      let rowsH, cards;
      let per = slot.refH ? slot.refH * (mode === "close" ? 1.3 : mode === "inspired" ? 2.4 : 1.7) / Math.ceil(list.length / cols) : Infinity;
      for (let k = 0; k < 16; k++) {
        rowsH = []; cards = []; const p2 = R(sz * 0.7);
        list.forEach(({ b, i }, kk) => {
          const mk = (/^\s*[•·▪◦●○■□\-–—]\s+/.exec(b.text) || [""])[0]; /* a plain list bullet: the card replaces it; icon marks (✔ ★ →) stay */
          const el = T(b.kind, b.text.slice(mk.length), sz, colours.textOn, 0, cwid - p2 * 2, "left", { contentKey: b.kind + ":" + i, ...(mk ? { marker: mk } : {}) });
          const th = textBox(el).h; const r = Math.floor(kk / cols);
          rowsH[r] = Math.max(rowsH[r] || 0, th + p2 * 2);
          cards.push({ el, k: kk, r, c: kk % cols });
        });
        if (Math.max(...rowsH) <= per && cards.every((q) => wordFits(q.el))) break;
        /* at the smallest readable size a whole word still doesn't fit its card: fewer, wider cards per row */
        if (sz <= floor) { if (cols > 1 && !cards.every((q) => wordFits(q.el))) { cols--; cwid = R((w - pad * (cols - 1)) / cols); per = slot.refH ? slot.refH * (mode === "close" ? 1.3 : mode === "inspired" ? 2.4 : 1.7) / Math.ceil(list.length / cols) : Infinity; continue; } break; }
        sz = Math.max(floor, Math.round(sz * 0.92));
      }
      pad = R(sz * 0.7);
      const top = h;
      cards.forEach(({ el, r, c }) => {
        const cy = top + rowsH.slice(0, r).reduce((a, v) => a + v + pad, 0);
        const cx = x + c * (cwid + pad);
        el.x = cx + pad;
        parts.push({ el, dy: cy + pad, extraEls: [{ id: uid(), type: "shape", shape: "rect", role: "card", name: "USP card", x: cx, y: 0, _dy: cy, w: cwid, h: rowsH[r], fill: colours.cardFill, opacity: colours.cardOpacity, radius: R(sz * 0.5), ...(tune.depth ? { shadow: { blur: R(u * 0.014), y: R(u * 0.004), opacity: 0.16 } } : {}), stroke: colours.cardStroke, strokeWidth: colours.cardStroke !== "none" ? 1 : 0, lockRatio: false, brandId }] });
      });
      h = top + rowsH.reduce((a, v) => a + v + pad, 0);
      return { slot, parts, h: h - pad };
    }
    /* "lines": the figure gets its own large layer only where the writer put it on its own line (label / figure) */
    const splitOK = bp.styles.financeSplit === "lines" ? list.every(({ b }) => /\n/.test(b.text)) : bp.styles.financeSplit !== false;
    if (slot.role === "finance" && splitOK && list.some(({ b }) => splitFigure(b.text))) {
      /* label + big figure, side by side when possible */
      const cols = Math.min(list.length, w > u * 0.55 ? list.length : 1); const cwid = R(w / cols);
      const rows = [];
      list.forEach(({ b, i }, k) => {
        const sp = splitFigure(b.text); const r = Math.floor(k / cols), c = k % cols; const cx = x + c * cwid;
        const items = [];
        if (sp) {
          const al = slot.align === "center" ? "center" : "left";
          const lf = sp.first === "label";
          const lab = T("finance", sp.label, sizeFor("finance", s), colours.textOn, cx, cwid - R(u * 0.03), al, { contentKey: "finance:" + i, part: lf ? 0 : 1 });
          const fig = T("finance", sp.figure, sizeFor("figure", s), colours.accent, cx, cwid - R(u * 0.03), al, { contentKey: "finance:" + i, part: lf ? 1 : 0, fontFamily: head, fontWeight: closestWeight(head, 800), lineHeight: 1.0 });
          fitSize(fig, cwid - R(u * 0.03), u, fig.fontSize, floor, true);
          if (lf) items.push([lab, textBox(lab).h], [fig, textBox(fig).h]); else items.push([fig, textBox(fig).h], [lab, textBox(lab).h]);
        } else { const el = T("finance", b.text, sizeFor("body", s), colours.accent, cx, cwid - R(u * 0.03), "left", { contentKey: "finance:" + i }); items.push([el, textBox(el).h]); }
        rows[r] = rows[r] || []; rows[r].push(items);
      });
      for (const row of rows) {
        const rh = Math.max(...row.map((it) => it.reduce((a, [, eh]) => a + eh, 0) + R(u * 0.006)));
        for (const it of row) { let yy = h; for (const [el, eh] of it) { parts.push({ el, dy: yy, extraEls: [] }); yy += eh + R(u * 0.006); } }
        h += rh + gap;
      }
      return { slot, parts, h: h - gap };
    }
    for (const { b, i } of list) {
      const kind = b.kind; const role = slot.role === "extra" ? (kind === "support" ? "body" : kind === "usp" || kind === "offer" ? "usps" : kind) : slot.role;
      const fill = role === "headline" ? (slot.tone === "accent" ? colours.accent : colours.textOn) : kind === "finance" || kind === "offer" || kind === "urgency" ? colours.accent : kind === "kicker" && slot.tone === "accent" ? colours.accent : colours.textOn;
      if (kind === "cta") {
        const te = T("cta", b.text, underHead(sizeFor("cta", s)), pal.ctaText, x, 100000, "center", { contentKey: "cta:" + i });
        const tw = textBox(te).widest; const padX = R(te.fontSize * 1.15); let bh = Math.max(R(u * 0.045), R(te.fontSize * 2.1));
        const room = Math.max(w, ctaRoom || w);
        if (Math.ceil(tw) + padX * 2 + 4 > room) { const f0 = te.fontSize; te.fontSize = Math.max(floor, R(f0 * 0.82), Math.floor(f0 * (room - padX * 2 - 4) / Math.max(1, tw))); /* never tiny: below 82 % it wraps to two lines instead */ }
        const tw2 = textBox(te).widest; const bw = Math.min(room, Math.ceil(tw2) + padX * 2 + 4); const bx = clamp(slot.align === "center" ? R(x + (w - bw) / 2) : slot.align === "right" ? x + w - bw : x, ctaMin, ctaMin + Math.max(w, ctaRoom || w) - bw);
        te.x = bx + padX; te.wrapWidth = bw - padX * 2 + 2;
        /* a long call to action may take two lines: the button grows to hold it instead of the text spilling out */
        const tH = textBox(te).h; if (tH + R(te.fontSize * 0.9) > bh) bh = tH + R(te.fontSize * 0.9);
        const rad = bp.styles.ctaShape === "pill" ? R(Math.min(bh, te.fontSize * 2.4) / 2) : bp.styles.ctaShape === "rounded" ? R(Math.min(bh, te.fontSize * 2.4) * 0.2) : 0;
        parts.push({ el: te, dy: h + R((bh - textBox(te).h) / 2), extraEls: [{ id: uid(), type: "shape", shape: "rect", role: "cta-button", name: "CTA button", x: bx, y: 0, _dy: h, w: bw, h: bh, fill: pal.cta, opacity: 1, radius: rad, stroke: pal.cta, strokeWidth: 0, lockRatio: false, brandId, shadow: { blur: R(u * 0.012), y: R(u * 0.004), opacity: 0.22 } }] });
        h += bh + gap; continue;
      }
      const chip = (role === "subhead" || role === "kicker") && slot.tone && colours.bg && ((slot.tone === "light" && lum(colours.bg) > 0.5) || (slot.tone === "dark" && lum(colours.bg) < 0.2));
      const el = T(kind, b.text, role === "headline" ? sizeFor(role, s) : underHead(sizeFor(role, s)), chip ? (slot.tone === "light" ? "#ffffff" : pal.darkest) : fill, x, w, slot.align, { contentKey: kind + ":" + i, caps: false });
      if (chip) {
        /* the reference sets this line on its own contrasting strip */
        const cp = R(el.fontSize * 0.55); el.wrapWidth = w - cp * 2; el.x = x + cp;
        const tb = textBox(el); const cw = Math.min(w, Math.ceil(tb.widest) + cp * 2 + 2); const chH = tb.h + R(cp * 0.9);
        const cfill = slot.tone === "light" ? pal.darkest : lightGlass;
        parts.push({ el, dy: h + R(cp * 0.45), extraEls: [{ id: uid(), type: "shape", shape: "rect", role: "card", name: "Text strip", x, y: 0, _dy: h, w: cw, h: chH, fill: cfill, opacity: 1, radius: R(cp * 0.35), stroke: cfill, strokeWidth: 0, lockRatio: false, brandId }] });
        h += chH + gap; continue;
      }
      /* two-tone headline (reference style): first part in the text colour, the rest in the brand accent — same words, two layers */
      const words = String(b.text).split(/\s+/);
      if (role === "headline" && slot.twoTone && words.length >= 4 && colours.accent !== colours.textOn && ratio(hexRgb(colours.accent), hexRgb(colours.bg || pal.darkest)) >= 3) {
        const nl = String(b.text).indexOf("\n"); const cut = nl > 0 ? String(b.text).slice(0, nl).split(/\s+/).length : Math.ceil(words.length / 2);
        const t1 = words.slice(0, cut).join(" "), t2 = words.slice(cut).join(" ");
        const e1 = { ...el, text: t1, fill: colours.textOn, part: 0, id: uid() }, e2 = { ...el, text: t2, fill: colours.accent, part: 1, id: uid() };
        const fitBoth = (e) => { const lw = Math.max(0, ...shown(e).split(/\s+/).map((q) => measure(e, q))); if (lw > w) e.fontSize = Math.floor(e.fontSize * w / lw); };
        fitBoth(e1); fitBoth(e2); const fsz = Math.min(e1.fontSize, e2.fontSize); e1.fontSize = e2.fontSize = fsz;
        const cap = slot.refH ? Math.max(slot.refH * (mode === "close" ? 1.25 : mode === "inspired" ? 2.6 : 1.8) * (tune.headline || 1), u * 0.09 * (tune.headline || 1)) : Infinity;
        for (let k = 0; k < 20 && textBox(e1).h + textBox(e2).h > cap && e1.fontSize > floor * 1.4; k++) { e1.fontSize = e2.fontSize = Math.round(e1.fontSize * 0.94); }
        headSize = e1.fontSize; const h1 = textBox(e1).h; push(e1, h1 - gap + R(e1.fontSize * 0.02)); push(e2, textBox(e2).h); continue;
      }
      /* keep the reference's hierarchy: a slot's type may grow only so far beyond the area the reference gave it */
      if (slot.refH && (role === "headline" || role === "kicker" || role === "subhead")) {
        const grow = (mode === "close" ? 1.25 : mode === "inspired" ? 2.6 : 1.8) * (role === "headline" ? tune.headline || 1 : 1);
        const cap = Math.max(slot.refH * grow, role === "headline" ? u * 0.09 * (tune.headline || 1) : 0) / Math.max(1, list.filter((q) => q.b.kind === kind).length);
        if (textBox(el).h > cap) fitSize(el, w, cap, el.fontSize, Math.max(floor, role === "headline" ? R(sizeFor("body", s) * 1.4) : floor));
      }
      if (kind === "headline") { const lw = Math.max(0, ...shown(el).split(/\s+/).map((q) => measure(el, q))); if (lw > w) el.fontSize = Math.max(R(sizeFor("body", s) * 1.4), Math.floor(el.fontSize * w / lw)); }
      /* no orphaned short word on a line of its own: step the size down a little until the break is balanced */
      if (role === "headline") { const orphan = () => { try { const ln = textBox(el).lines.map((q) => String(q).trim()).filter(Boolean); return ln.length > 2 && ln.some((q, i) => i > 0 && q.length <= 2); } catch (_) { return false; } }; const lo = Math.max(floor, R(sizeFor("body", s) * 1.5)); let n = 0; while (orphan() && el.fontSize > lo && n++ < 12) el.fontSize = R(el.fontSize * 0.95); }
      if (role === "headline") headSize = el.fontSize;
      push(el, textBox(el).h);
    }
    return { slot, parts, h: Math.max(0, h - gap) };
  };

  /* groups: each panel with its slots; every free slot on its own */
  const colourSet = (pi, grp) => {
    if (pi >= 0) { const p = panels[pi]; const lightP = ratio(hexRgb(p.fill), [255, 255, 255]) < 3; return { bg: p.fill, textOn: p.textOn, accent: p.accentOn, cardFill: lightP ? "#ffffff" : p.fill, cardOpacity: lightP ? 0.9 : 0.6, cardStroke: lightP ? light.lightest === "#ffffff" ? "#e6e6e6" : light.lightest : p.textOn === "#ffffff" ? "#ffffff" : "none" }; }
    /* free copy: on the photograph it is light text (with the scrim), on the plain brand background it takes the
       colour that reads on that background, and its cards are a light (or dark) tint of the background */
    const sl = grp && grp.slots && grp.slots[0];
    const overPhoto = pb && (!sl || (sl.x + sl.w / 2 >= pb.x && sl.x + sl.w / 2 <= pb.x + pb.w && sl.y + sl.h / 2 >= pb.y && sl.y + sl.h / 2 <= pb.y + pb.h));
    if (overPhoto) return { textOn: "#ffffff", accent: pal.accent, cardFill: pal.darkest, cardOpacity: 0.55, cardStroke: "none" };
    const darkBg = ratio(hexRgb(bgFill), [255, 255, 255]) >= 4.5;
    const textOn = darkBg ? "#ffffff" : ratio(hexRgb(pal.text), hexRgb(bgFill)) >= 4.5 ? pal.text : "#111111";
    const acc = [brand.secondaryColor, ...(brand.extraColors || []), brand.primaryColor].map((c) => c.toLowerCase()).find((c) => ratio(hexRgb(c), hexRgb(bgFill)) >= 4.5) || textOn;
    return { bg: bgFill, textOn, accent: acc, cardFill: darkBg ? "#ffffff" : "#111111", cardOpacity: darkBg ? 0.12 : 0.06, cardStroke: "none" };
  };
  const groups = [];
  panels.forEach((p, pi) => { const ss = slots.filter((s) => assigned.has(s) && groupOf(s) === pi).sort((a, b) => a.y - b.y || ORDER.indexOf(a.role) - ORDER.indexOf(b.role)); if (ss.length) groups.push({ pi, panel: p, slots: ss }); });
  slots.filter((s) => assigned.has(s) && groupOf(s) < 0).forEach((s) => groups.push({ pi: -1, panel: null, slots: [s] }));
  if (leftover.length && hostIdx >= 0) { /* the extra host sits in the headline's panel */ }

  /* logo in its slot (sized by visible ink, original artwork untouched) */
  const ls = byRole("logo")[0];
  let logoEl = null;
  if (logo) {
    const L = ls ? { ...ls } : { x: R(W * 0.06), y: R(H * 0.05), w: R(W * 0.2), h: R(H * 0.09), align: "left" };
    const inkH = clamp((logo.ink && logo.ink.h) || 1, 0.35, 1), inkW = clamp((logo.ink && logo.ink.w) || 1, 0.35, 1);
    let lh = R(Math.max(L.h, u * 0.07) * (tune.logo || 1) / inkH); let lw = R(lh * logo.w / logo.h); if (lw * inkW > Math.max(L.w, W * 0.16) * 1.15) { lw = R(Math.max(L.w, W * 0.16) * 1.15 / inkW); lh = R(lw * logo.h / logo.w); }
    const lx = L.x + L.w / 2 > W * 0.55 ? L.x + L.w - lw : L.x;
    logoEl = ({ id: uid(), type: "logo", brandLogo: true, brandId, name: `${brand.name} logo`, src: logo.data, iw: logo.w, ih: logo.h, x: R(clamp(lx, 4, W - lw - 4)), y: R(clamp(L.y, 4, H - lh - 4)), w: lw, h: lh, lockRatio: true });
  }
  const placed = []; const panelEls = [];
  const gap = R(u * 0.02);
  /* every group has a reference box; groups in the lower part of the canvas are anchored to their bottom edge and grow upward */
  groups.forEach((gr) => { const P = gr.panel; const r = P || gr.slots[0]; gr.ref = { x: r.x, y: r.y, w: r.w, h: r.h }; gr.bottom = r.y + r.h / 2 > H * 0.6; });
  /* top groups first (top-down), then bottom groups (bottom-up), so each knows the real edges of its neighbours */
  const order = [...groups.filter((x) => !x.bottom).sort((a, b) => a.ref.y - b.ref.y), ...groups.filter((x) => x.bottom).sort((a, b) => b.ref.y + b.ref.h - (a.ref.y + a.ref.h))];
  const edgeTop = (o) => (o.box ? o.box.y : o.ref.y), edgeBot = (o) => (o.box ? o.box.y + o.box.h : o.ref.y + o.ref.h);
  const cy = (b) => b.y + b.h / 2;
  const hOverlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 4;
  for (const gr of order) {
    const P = gr.panel; const padX = P ? R(Math.min(Math.max(P.w, P.h) * 0.06 + u * 0.01, u * 0.06)) : 0; const pad = P ? Math.min(padX, R(P.h * 0.18)) : 0;
    const R0 = gr.ref; const others = groups.filter((x) => x !== gr && hOverlap(x.box || x.ref, R0));
    if (logoEl && hOverlap(logoEl, R0) && !(P && logoEl.y >= P.y - 4 && logoEl.y < P.y + P.h / 3)) others.push({ box: { x: logoEl.x, y: logoEl.y - R(u * 0.01), w: logoEl.w, h: logoEl.h + R(u * 0.02) }, ref: logoEl, isLogo: true });
    const edgeM = R(g.m * 0.6);
    let top, bottom; /* the band this group may occupy */
    if (!gr.bottom) {
      top = P ? R0.y : Math.max(R0.y, ...others.filter((o) => o.isLogo && edgeTop(o) <= R0.y + 4 && edgeBot(o) > R0.y).map((o) => edgeBot(o) + gap));
      bottom = Math.min(H - edgeM, ...others.filter((o) => (o.isLogo ? edgeTop(o) > R0.y + 4 : cy(o.ref) > cy(R0))).map((o) => edgeTop(o) - gap));
      if (mode === "close") bottom = Math.min(bottom, R0.y + R(R0.h * ((P && P.hScale) || 1)) + R(H * 0.06));
    } else {
      bottom = R0.y + R0.h >= H - 4 ? H : Math.min(R0.y + R0.h, H - edgeM);
      bottom = Math.min(bottom, ...others.filter((o) => o.box && (o.isLogo ? edgeTop(o) >= cy(R0) : cy(o.ref) > cy(R0))).map((o) => edgeTop(o) - (o.isLogo ? gap : P ? 0 : R(u * 0.008))));
      top = Math.max(R(H * 0.3), ...others.filter((o) => o.box && (o.isLogo ? edgeBot(o) <= cy(R0) : cy(o.ref) < cy(R0))).map((o) => edgeBot(o) + gap));
      if (mode === "close") top = Math.max(top, R0.y - R(H * 0.06));
    }
    /* a stand-alone finance or disclaimer line at the foot may use the full width (the figures need room) */
    let ix = P ? P.x + padX : R0.x, iw = P ? P.w - 2 * padX : R0.w;
    if (!P && gr.bottom && mode !== "close" && ["finance", "disclaimer"].includes(gr.slots[0].role)) { ix = R(W * 0.06); iw = R(W * 0.88); }
    /* a logo sitting inside this panel's top: the copy starts under it */
    /* a logo sitting inside this panel's top (or reaching down into it): the copy starts under it */
    const lead = P && logoEl && hOverlap(logoEl, P) && logoEl.y < P.y + P.h / 3 && logoEl.y + logoEl.h > P.y ? Math.max(0, logoEl.y + logoEl.h + gap - (P.y + pad)) : 0;
    const maxH = bottom - top - 2 * pad - lead;
    const colours = colourSet(gr.pi, gr);
    let tight = false;
    const build = (s) => {
      let y = 0; const out = []; headSize = 0;
      for (const sl of gr.slots) {
        const slot = { ...sl, x: Math.max(ix, Math.min(sl.x, ix + iw - 10)) };
        slot.w = P ? ix + iw - slot.x : Math.max(sl.w, iw - (slot.x - ix));
        if (P && sl.w < iw * 0.5) slot.w = ix + iw - slot.x;
        if (!P) { slot.x = ix; slot.w = iw; }
        const bx = slotBox(sl); if (bx) { slot.boxed = bx; const bpad = R(u * 0.018); slot.x += bpad; slot.w = Math.min(slot.w, Math.max(R(bx.w * W) + R(u * 0.06), R(iw * 0.55))) - bpad * 2; }
        ctaRoom = P ? iw : R(W * 0.8); ctaMin = P ? ix : R(W * 0.1);
        const b = buildSlot(slot, s, colours, iw, sl); if (!b) continue;
        const pref = Math.max(0, sl.y - (P ? P.y + pad : R0.y));
        const sp = R(sizeFor("body", s) * 0.9 * (tune.spacing || 1)) + (slot.boxed ? R(u * 0.036) : 0);
        y = out.length ? (tight || mode === "inspired" ? y + sp : Math.max(y + sp, Math.min(pref, y + R(H * 0.05)))) : (gr.bottom || tight ? 0 : Math.min(pref, R(H * 0.12)));
        out.push({ ...b, y }); y += b.h;
      }
      return { out, total: y };
    };
    let lo = 0, hi = 1, best = null;
    const fits = (r) => r.total <= maxH;
    const r1 = build(1);
    if (fits(r1)) best = { r: r1, s: 1 };
    else { for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; const r = build(mid); if (fits(r)) { best = { r, s: mid }; lo = mid; } else hi = mid; } }
    if (!best || best.s < 0.35) { tight = true; lo = 0; hi = 1; const r1t = build(1); if (fits(r1t)) best = { r: r1t, s: 1 }; else { for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; const r = build(mid); if (fits(r)) { if (!best || mid > best.s) best = { r, s: mid }; lo = mid; } else hi = mid; } } }
    if (!best) { best = { r: build(0), s: 0 }; notes.push(`The ${P ? "panel" : gr.slots[0].role} content doesn't fit its area at a readable size.`); }
    const used = best.r.total;
    /* box = the group's final area. A panel takes its content's height (balanced) or at least the reference's (close) */
    const needH = used + 2 * pad + lead;
    let bh = P ? Math.min(bottom - top, mode === "close" ? Math.max(needH, Math.min(R0.h, bottom - top)) : (gr.bottom && R0.y + R0.h >= H - 4 ? Math.max(needH, R0.h) : needH)) : needH;
    let by = gr.bottom ? bottom - bh : top;
    /* a structural band or column (fixed) keeps exactly its place and size; only overflowing content may grow it */
    if (P && P.fixed) { by = R0.y; bh = Math.min(H - R0.y, Math.max(R0.h, needH)); }
    gr.box = { x: P ? P.x : ix, y: by, w: P ? P.w : iw, h: bh };
    if (P && P.opacity >= 0.02) panelEls.push({ id: uid(), type: "shape", shape: "rect", role: "panel", name: "Panel", x: P.x, y: R(by), w: P.w, h: R(bh), fill: P.fill, opacity: P.opacity, radius: R(P.radius * P.w), stroke: P.border ? P.textOn : P.fill, strokeWidth: P.border ? 2 : 0, lockRatio: false, brandId, ...(P.shadow ? { shadow: { blur: R(u * 0.03), y: R(u * 0.01), opacity: 0.22 } } : {}) });
    const y0 = by + pad + lead + (gr.bottom ? Math.max(0, bh - needH) / 2 : 0);
    for (const it of best.r.out) if (it.slot.boxed) {
      /* the reference's inner box (e.g. a bordered benefits panel) drawn around this slot's content */
      const q = it.slot.boxed; const bpad = R(u * 0.018); const fill = toneFill(q.tone);
      const xs = it.parts.flatMap((pp) => [pp.el, ...pp.extraEls]).filter((e) => e.type === "text"); const right = Math.max(...xs.map((e) => e.x + Math.min(e.wrapWidth || 0, textBox(e).widest + 2)));
      placed.push({ id: uid(), type: "shape", shape: "rect", role: "card", name: "Inner panel", x: it.slot.x - bpad, y: R(y0 + it.y - bpad), w: R(right - it.slot.x + bpad * 2), h: R(it.h + bpad * 2), fill, opacity: q.opacity, radius: R(q.radius * W), stroke: q.border ? (lum(fill) > 0.5 ? pal.darkest : "#ffffff") : fill, strokeWidth: q.border ? 1 : 0, lockRatio: false, brandId, ...(tune.depth ? { shadow: { blur: R(u * 0.012), y: R(u * 0.003), opacity: 0.14 } } : {}) });
    }
    for (const it of best.r.out) for (const part of it.parts) {
      placed.push({ ...part.el, y: R(y0 + it.y + part.dy) });
      for (const x of part.extraEls) { const { _dy, ...rest } = x; placed.push({ ...rest, y: R(y0 + it.y + (_dy ?? part.dy)) }); }
    }
    gr.scale = best.s;
  }

  if (logoEl) placed.push(logoEl);
  /* free text at the foot of a photo needs a scrim strong enough to read (the reference's gradient is the starting point) */
  const footTop = Math.min(H, ...groups.filter((x) => !x.panel && x.bottom && x.box).map((x) => x.box.y));
  if (pb && footTop < H) {
    const y0 = Math.max(0, R(footTop - H * 0.16));
    const old = els.findIndex((e) => e.role === "scrim" && e.gradient && e.gradient.direction === "down");
    const sc = { id: uid(), type: "shape", shape: "rect", role: "scrim", name: "Overlay", x: 0, y: y0, w: W, h: H - y0, fill: pal.darkest, gradient: { to: pal.darkest, direction: "down", fromOpacity: 0, toOpacity: 0.92 }, opacity: 1, radius: 0, stroke: pal.darkest, strokeWidth: 0, lockRatio: false, brandId };
    if (old >= 0) els[old] = { ...sc, y: Math.min(els[old].y, y0), h: H - Math.min(els[old].y, y0) }; else els.push(sc);
  }
  /* a product is shown whole: its area ends where a panel overlaps its lower edge, so the card never hides the product */
  const prodEl = els.find((e) => e.role === "photo" && !e.placeholder && e.fit === "contain");
  if (prodEl) {
    const cut = Math.min(prodEl.y + prodEl.h, ...groups.filter((g2) => g2.box && g2.box.y > prodEl.y + prodEl.h * 0.4 && g2.box.y < prodEl.y + prodEl.h && Math.min(g2.box.x + g2.box.w, prodEl.x + prodEl.w) - Math.max(g2.box.x, prodEl.x) > prodEl.w * 0.3).map((g2) => g2.box.y - R(u * 0.02)));
    if (cut < prodEl.y + prodEl.h) prodEl.h = R(cut - prodEl.y);
  }
  /* photo window: move/zoom the cover crop so the subject sits in the space the design leaves free */
  const photoEl = els.find((e) => e.role === "photo" && !e.placeholder);
  if (photoEl && photoSubject && photoEl.fit === "cover" && !tune.lockPhoto) {
    const blockers = [...panelEls, ...placed.filter((e) => e.type === "text" || e.type === "logo" || e.role === "cta-button" || e.role === "card")].map((e) => e.type === "text" ? { x: e.x + (e.align === "center" ? 0 : 0), y: e.y, w: e.wrapWidth || textBox(e).w, h: textBox(e).h } : e);
    const ovA = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
    let bestW = null;
    for (const zoom of [1, 1.12, 1.25, 1.4]) for (let fx = 0; fx <= 1.001; fx += 0.1) for (let fy = 0; fy <= 1.001; fy += 0.1) {
      const t = { ...photoEl, zoom, focusX: fx, focusY: fy }; const sr = subjectRect(t, photoSubject); if (!sr || !sr.visible) continue;
      const area = sr.full.w * sr.full.h; const cov = blockers.reduce((a, b) => a + ovA(b, sr.visible), 0) / Math.max(1, sr.visible.w * sr.visible.h);
      /* faces are protected first: a covered or cropped face costs far more than a covered shoulder */
      let fcov = 0, fshown = 1;
      if (photoSubject.face) { const fr = subjectRect(t, photoSubject.face); fshown = fr ? fr.shown : 0; if (fr && fr.visible) fcov = blockers.reduce((a, b) => a + ovA(b, fr.visible), 0) / Math.max(1, fr.visible.w * fr.visible.h); }
      const sc = cov * 100 + (1 - sr.shown) * 120 + fcov * 400 + (1 - fshown) * 400 + (zoom - 1) * 25 + Math.hypot(fx - 0.5, fy - 0.5) * 2 - Math.min(area / (W * H), 0.35) * 20;
      if (!bestW || sc < bestW.sc) bestW = { sc, zoom, fx, fy, cov, fcov, shown: sr.shown };
    }
    if (bestW) { photoEl.zoom = bestW.zoom; photoEl.focusX = R(bestW.fx * 100) / 100; photoEl.focusY = R(bestW.fy * 100) / 100; if (bestW.fcov > 0.05) info.push(`A face in the photo is partly behind the design at this size.`); else if (bestW.cov > 0.2) info.push(`The photo's subject is ${R(bestW.cov * 100)}% behind the design at this size; a photo generated for this layout will fix it.`); }
  }
  const shapes = placed.filter((e) => e.type !== "text"), texts = placed.filter((e) => e.type === "text");
  els.push(...panelEls, ...shapes, ...texts);
  const scale = groups.length ? Math.min(...groups.map((x) => x.scale)) : 0;
  const doc = { width: W, height: H, background: bgFill, elements: els, engine: { version: ENGINE_VERSION, composition: "reference", mode, align: hs.align, theme: "dark", scale: R(scale * 100) / 100, content, blueprint: bp } };
  for (const f of await ensureLogoVisible(doc, brand)) info.push(f);
  return { doc, fits: !notes.some((n) => /doesn't fit/.test(n)), scale, composition: "reference", notes, info };
}

/* ---------- 3. agent helpers ---------- */
export const INFLUENCE = { inspired: "Inspired — brand layout, reference mood", balanced: "Balanced — follow the reference's design", close: "Close adaptation — stay near the reference" };
export function mirrorBlueprint(bp) {
  const m = (b) => b && { ...b, x: Math.max(0, 1 - b.x - b.w) };
  const flip = { left: "right", right: "left", center: "center" };
  return { ...bp, mirrored: true, photo: bp.photo && { ...m(bp.photo), subject: bp.photo.subject && { ...m(bp.photo.subject), desc: bp.photo.subject.desc } }, overlay: { ...bp.overlay, type: { left: "right", right: "left" }[bp.overlay.type] || bp.overlay.type }, panels: bp.panels.map(m), slots: bp.slots.map((s) => ({ ...m(s), align: s.role === "logo" ? s.align : flip[s.align] })) };
}
const imgDims = (data) => new Promise((ok) => { const i = new Image(); i.onload = () => ok({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => ok({ w: 1, h: 1 }); i.src = data; });
/* AI reads the reference as a design (one text-model call with the image; no image credits) */
export async function analyzeBlueprint({ sample, ref, brand, content, mode, toBlob }) {
  if (!ref || !ref.data) return null;
  const sum = content.blocks.map((b) => b.kind + (b.kind === "usp" ? "" : ` (${b.text.length} chars)`)).join(", ");
  const raw = await sample.json(blueprintPrompt({ brandName: brand.name, contentSummary: sum, mode }), { cache: false, modelTier: "default", images: [toBlob(ref.data)], imageLabels: [`reference design "${ref.name || "reference"}"`] });
  const d = await imgDims(ref.data);
  return normalizeBlueprint(raw, d.w, d.h);
}
/* blueprint candidates: the chosen influence mode, and (except "close") its mirror image so a photo whose subject sits on the other side still gets the reference design */
/* where the subject (or its face) lands on the canvas before the photo window is tuned: normalised 0–1 */
export function protectZone(photo, subject, W, H, bp) {
  if (!photo || !subject || !photo.w) return null;
  const pb = bp.photo || { x: 0, y: 0, w: 1, h: 1 };
  const el = { x: pb.x * W, y: pb.y * H, w: pb.w * W, h: pb.h * H, iw: photo.w, ih: photo.h, fit: photo.product ? "contain" : "cover", zoom: 1, focusX: subject.x + subject.w / 2, focusY: subject.y + subject.h / 2 };
  const pick = subject.face ? { x: subject.face.x - subject.face.w * 0.25, y: subject.face.y - subject.face.h * 0.2, w: subject.face.w * 1.5, h: subject.face.h * 1.4 } : subject;
  const r = subjectRect(el, pick); if (!r || !r.visible) return null;
  return { x: r.visible.x / W, y: r.visible.y / H, w: r.visible.w / W, h: r.visible.h / H, face: !!subject.face };
}
/* repair: narrow the panels (and their text areas) that sit on the subject so it stays visible — the panel keeps its
   reference position, corner, style and layering; only its width gives way. Returns null when nothing needed changing. */
export function clearSubject(bp, z, minW = 0.42) {
  if (!z) return null;
  const ov = (a) => Math.min(a.x + a.w, z.x + z.w) - Math.max(a.x, z.x) > 0.01 && Math.min(a.y + a.h, z.y + z.h) - Math.max(a.y, z.y) > 0.01;
  let changed = false;
  const panels = bp.panels.map((p) => ({ ...p })); const slots = bp.slots.map((q) => ({ ...q }));
  for (const p of panels) {
    if (p.w > 0.9 || !ov(p)) continue;
    const zc = z.x + z.w / 2, pc = p.x + p.w / 2; const old = { ...p };
    if (zc >= pc && z.x - 0.03 - p.x >= minW) { p.w = z.x - 0.03 - p.x; }
    else if (zc < pc && p.x + p.w - (z.x + z.w + 0.03) >= minW) { const nx = z.x + z.w + 0.03; p.w = p.x + p.w - nx; p.x = nx; }
    else if (zc >= pc && 0.94 - p.w >= 0 && z.x - 0.03 - minW >= 0.04) { p.x = Math.max(0.04, z.x - 0.03 - Math.max(minW, Math.min(p.w, z.x - 0.07))); p.w = z.x - 0.03 - p.x; }
    else {
      /* no room beside the subject: move the panel (with everything in it) above or below the subject instead, if the
         reference's other panels leave space — the panel keeps its size, style and horizontal position */
      const others = panels.filter((o) => o !== p && !(o.x >= p.x - 0.01 && o.y >= p.y - 0.01 && o.x + o.w <= p.x + p.w + 0.01 && o.y + o.h <= p.y + p.h + 0.01));
      const floor = Math.min(0.98, ...others.filter((o) => o.y > z.y).map((o) => o.y - 0.02));
      const ceil = Math.max(0.02, ...others.filter((o) => o.y + o.h < z.y).map((o) => o.y + o.h + 0.02));
      let ny = null;
      if (z.y + z.h + 0.03 + p.h <= floor) ny = z.y + z.h + 0.03; else if (z.y - 0.03 - p.h >= ceil) ny = z.y - 0.03 - p.h;
      if (ny == null) continue;
      const dy = ny - p.y; p.y = ny; changed = true;
      for (const q of [...slots, ...panels]) { if (q === p) continue; const cx = q.x + q.w / 2, cy = q.y + q.h / 2; if (q.role !== "logo" && cx > old.x && cx < old.x + old.w && cy > old.y && cy < old.y + old.h) q.y += dy; }
      continue;
    }
    changed = true; p.hScale = Math.min(1.8, old.w / p.w);
    /* everything that sat inside the old panel follows it */
    for (const q of [...slots, ...panels]) {
      if (q === p) continue; const cx = q.x + q.w / 2, cy = q.y + q.h / 2;
      if (cx > old.x && cx < old.x + old.w && cy > old.y && cy < old.y + old.h) {
        const rx = (q.x - old.x) / old.w, rw = q.w / old.w; if (q.role) q.hScale = Math.min(1.8, old.w / p.w); /* narrower text area → more lines: allow the height */
        q.x = p.x + rx * p.w; q.w = Math.max(rw * p.w, Math.min(q.w, p.w * 0.9)); if (q.x + q.w > p.x + p.w) q.w = p.x + p.w - q.x;
      }
    }
  }
  return changed ? { ...bp, panels, slots, repaired: "panel moved or narrowed to keep the photo's subject clear" } : null;
}
/* repair: the copy is longer than the reference's text area — widen the text panel (keeping clear of the subject) and set
   benefits as a compact list, instead of abandoning the reference design */
export function widenForCopy(bp, z, {factor = 1.4, maxWidth = 0.64} = {}) {
  const panels = bp.panels.map((p) => ({ ...p })); const slots = bp.slots.map((q) => ({ ...q })); let changed = false;
  const holds = (o, q) => { const cx = q.x + q.w / 2, cy = q.y + q.h / 2; return cx > o.x && cx < o.x + o.w && cy > o.y && cy < o.y + o.h; };
  const tops = panels.filter((p) => !panels.some((o) => o !== p && p.x >= o.x - 0.01 && p.y >= o.y - 0.01 && p.x + p.w <= o.x + o.w + 0.01 && p.y + p.h <= o.y + o.h + 0.01));
  for (const p of tops) {
    if (p.w >= 0.6 || !slots.some((q) => q.role !== "logo" && holds(p, q))) continue;
    const old = { ...p }; let target = Math.min(maxWidth, p.w * factor);
    if (z && z.x > old.x + old.w / 2 && p.x + target > z.x - 0.02) target = Math.min(target, z.x - 0.02 - p.x);
    if (target <= p.w + 0.03) continue;
    if (p.x + target > 0.98) p.x = Math.max(0.02, 0.98 - target);
    p.w = target; changed = true;
    for (const q of [...slots, ...panels]) {
      if (q === p || !holds(old, q)) continue;
      const rx = (q.x - old.x) / old.w, rw = q.w / old.w; q.x = p.x + rx * p.w; q.w = Math.min(rw * p.w, p.x + p.w - q.x);
    }
  }
  return { ...bp, panels, slots, styles: { ...bp.styles, uspStyle: "list" }, repaired: changed ? "text panel widened to fit the copy" : "benefits set as a compact list to fit the copy" };
}
export async function blueprintCandidates(opts, bp0, mode, validateOpts, scoreCandidate, validateCreative, tune = {}) {
  const out = []; const bp = untint(bp0);
  const z = protectZone(opts.photo, opts.photoSubject, opts.W, opts.H, bp);
  const variants = [[bp, mode]];
  const cleared = clearSubject(bp, z); if (cleared) variants.push([cleared, mode]);
  if (mode !== "close") { const m = mirrorBlueprint(bp); variants.push([m, mode]); const mc = clearSubject(m, protectZone(opts.photo, opts.photoSubject, opts.W, opts.H, m)); if (mc) variants.push([mc, mode]); }
  /* the same designs with near-opaque panels: chosen when the reference's transparency makes text hard to read */
  if (!tune.opacity) for (const [b, md] of [...variants]) variants.push([{ ...b, opaque: true }, md]);
  for (const [b, md] of variants) {
    try {
      const o = await layoutBlueprint({ ...opts, blueprint: b, mode: md, tune: b.opaque ? { ...tune, opacity: 0.92 } : tune });
      const v = await validateCreative(o.doc, validateOpts);
      o.doc.engine.variant = [b.adapted || "", b.mirrored ? "mirrored" : "", b.repaired || "", b.opaque ? "panels made more opaque for readability" : ""].filter(Boolean).join(", ") || "as read from the reference";
      if (Object.keys(tune).length) o.doc.engine.tune = tune;
      out.push({ ...o, variant: o.doc.engine.variant, validation: v, score: scoreCandidate(o, v, { preferred: "reference" }) + (md === "close" ? 16 : 10) - (b.mirrored ? 3 : 0) - (b.repaired ? 1 : 0) - (b.opaque ? 2 : 0) }); /* following the reference is the request: it wins unless it has a real defect */
    } catch (e) { console.warn("[blueprint] layout failed", e); }
  }
  /* nothing usable — the copy doesn't fit the reference's text areas, or it only fits at a size that is clearly too small
     for this canvas (typically a reference adapted to a much taller or wider shape) — repair the fit rather than give up
     the design */
  const usable = (k) => eligible(k) && !designQuality(k, { W: opts.W, H: opts.H }).poor.length;
  if (!out.some(usable)) {
    // Compact cards first, then expand the real reference panel at several measured sizes.
    // Each candidate still passes the same absolute validation gate. No image/API calls.
    const repairs = [{...bp, styles:{...bp.styles,uspStyle:"list"}, repaired:"benefits compacted into a list"}];
    /* text set straight on the photograph that reads poorly: give those text areas a backing in the reference's own
       panel style (tone opposite to the text), instead of abandoning the design */
    if (out.some((k) => k.validation.issues.some((q) => /low contrast/.test(q.msg)))) {
      const inPanel = (sl) => bp.panels.some((p) => sl.x + sl.w / 2 >= p.x && sl.x + sl.w / 2 <= p.x + p.w && sl.y + sl.h / 2 >= p.y && sl.y + sl.h / 2 <= p.y + p.h);
      const ref = bp.panels.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0] || {};
      const free = bp.slots.filter((sl) => sl.role !== "logo" && sl.role !== "cta" && !inPanel(sl));
      if (free.length) repairs.unshift({ ...bp, panels: [...bp.panels, ...free.map((sl) => ({ x: Math.max(0, sl.x - 0.015), y: Math.max(0, sl.y - 0.01), w: Math.min(1, sl.w + 0.03), h: Math.min(1, sl.h + 0.02), tone: sl.tone === "light" ? "dark" : "light", opacity: 0.88, radius: ref.radius ?? 0.02, shadow: false, border: false }))], repaired: "text on the photo given a backing for readability" });
    }
    for (const base of [bp, cleared].filter(Boolean)) for (const [factor,maxWidth] of [[1.4,.64],[1.65,.72],[1.9,.8]]) repairs.push(widenForCopy(base,z,{factor,maxWidth}));
    const seen = new Set();
    for (const base of repairs) {
      const key=JSON.stringify({panels:base.panels,slots:base.slots,styles:base.styles});if(seen.has(key)) continue;seen.add(key);
      for (const b of [base, {...base,opaque:true}]) {
        try {
          const o=await layoutBlueprint({...opts,blueprint:b,mode,tune:b.opaque?{...tune,opacity:0.92}:tune});
          const v=await validateCreative(o.doc,validateOpts);
          o.doc.engine.variant=[b.adapted||"",b.repaired,b.opaque?"panels made more opaque for readability":""].filter(Boolean).join(", ");
          out.push({...o,variant:o.doc.engine.variant,validation:v,score:scoreCandidate(o,v,{preferred:"reference"})+(mode==="close"?16:10)-2-(b.opaque?2:0)});
        } catch(e){console.warn("[blueprint] fit repair failed",e);}
      }
      // Don't spend more rendering time once a repaired reference satisfies every mandatory constraint.
      if(out.some(usable)) break;
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
/* hard defects make a creative unusable whatever its design: copy changed, text clipped, text overlapping text, unreadable text */
export const hardDefect = (msg) => /Missing approved copy|Approved copy appears|isn't in the approved copy|clipped|overlaps "|low contrast|doesn't fit inside its button|split across lines/.test(msg);
/* findings of the visual review → concrete layout corrections (no AI needed to apply them) */
export function correctionsFrom(review) {
  if (!review) return null;
  const t = (review.critical || []).join(" ").toLowerCase(); const sc = review.reference || {};
  const tune = {}; const why = [];
  if ((sc.typography ?? 100) < 72 || /hierarch|headline|typograph|weight|size contrast/.test(t)) { tune.headline = 1.3; tune.spacing = 1.15; why.push("stronger headline hierarchy and more breathing room"); }
  if ((sc.sophistication ?? 100) < 72 || (sc.graphics ?? 100) < 72 || /flat|layer|shadow|card|depth|template/.test(t)) { tune.depth = true; why.push("depth: shadows on panels and cards"); }
  if ((sc.readability ?? 100) < 72 || /contrast|readab|legib/.test(t)) { tune.opacity = 0.94; why.push("more opaque panels for readability"); }
  if ((sc.logo ?? 100) < 70 || /logo/.test(t)) { tune.logo = 1.25; why.push("larger logo"); }
  if ((sc.subjectVisibility ?? 100) < 75 || /face|subject|crop|obscur|cover/.test(t)) { tune.clear = true; why.push("subject kept clear of the panels"); }
  if ((sc.composition ?? 100) < 72 || /composition|centred|centered|structure/.test(t)) { tune.close = true; why.push("closer to the reference's positions"); }
  return why.length ? { tune, why } : null;
}
/* direct visual comparison with the reference: both images to the AI, scored per design dimension */
export const COMPARE_DIMS = ["composition", "typography", "imageIntegration", "sophistication", "subjectVisibility", "information", "graphics", "logo", "readability"];
export async function compareToReference({ sample, png, ref, brand, toBlob, signal }) {
  const raw = await sample.json(`REFERENCE COMPARISON. Image 1 is a rendered advertising creative for "${brand.name}". Image 2 is the professional reference it should match in design quality and structure (not its words, figures or brand).
Score image 1 from 0–100 on each dimension, judged against image 2: composition (structure and proportions similar), typography (hierarchy, weight contrast, sizes), imageIntegration (photo integrated with the graphics rather than a photo with text beside it), sophistication (layered panels, cards, depth), subjectVisibility (people/product clearly visible, not covered), information (benefits and figures presented as designed elements), graphics (panels, gradients, buttons, borders), logo (prominent and clear), readability.
Also say whether image 1 looks like a generic template rather than a professionally designed ad.
Reply with ONLY JSON: {"scores":{${COMPARE_DIMS.map((k) => `"${k}":0`).join(",")}},"overall":0,"generic":false,"critical":["what most separates it from the reference"]}`, { cache: false, modelTier: "default", images: [png, toBlob(ref.data)], imageLabels: ["rendered creative", "reference design"], signal });
  if (!raw || typeof raw !== "object") return null;
  const sc = {}; for (const k of COMPARE_DIMS) sc[k] = clamp(Math.round(+((raw.scores || {})[k]) || 0), 0, 100);
  const avg = R(COMPARE_DIMS.reduce((a, k) => a + sc[k], 0) / COMPARE_DIMS.length);
  const overall = clamp(Math.round(+raw.overall) || avg, 0, 100);
  return { scores: sc, overall: R((overall + avg) / 2), generic: !!raw.generic, critical: (Array.isArray(raw.critical) ? raw.critical : []).map((x) => String(x).slice(0, 200)).slice(0, 4) };
}
/* the photo brief for a reference-derived layout: where the subject goes, what must stay calm.
   Positions are given in the GENERATED image's own frame (it is cover-cropped onto the canvas), and the subject is
   placed in the largest area the panels leave free — never inside a panel zone. */
export function blueprintPhotoBrief(bp, W, H, img = { w: 1024, h: 1536 }) {
  if (!bp || !bp.photo) return "";
  const pct = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100);
  const contains = (a, b) => a !== b && b.x >= a.x - 0.01 && b.y >= a.y - 0.01 && b.x + b.w <= a.x + a.w + 0.01 && b.y + b.h <= a.y + a.h + 0.01;
  const ps = bp.panels.filter((q) => !bp.panels.some((o) => contains(o, q)));
  /* canvas → image frame (centred cover crop) */
  const k = Math.max(W / img.w, H / img.h); const cw = W / (img.w * k), ch = H / (img.h * k); const ox = (1 - cw) / 2, oy = (1 - ch) / 2;
  const toImg = (r) => ({ x: ox + r.x * cw, y: oy + r.y * ch, w: r.w * cw, h: r.h * ch });
  /* free regions: right of / left of / below the upper panels, above any foot bar */
  const top = ps.filter((p) => p.y + p.h / 2 < 0.6), foot = ps.filter((p) => p.y + p.h / 2 >= 0.6);
  const footTop = Math.min(0.98, ...foot.map((p) => p.y));
  const cands = [];
  if (top.length) {
    const right = Math.max(...top.map((p) => p.x + p.w)), left = Math.min(...top.map((p) => p.x)), bottom = Math.max(...top.map((p) => p.y + p.h));
    cands.push({ x: right + 0.02, y: 0.05, w: 0.97 - right - 0.02, h: footTop - 0.07 });
    cands.push({ x: 0.03, y: 0.05, w: left - 0.05, h: footTop - 0.07 });
    cands.push({ x: 0.05, y: bottom + 0.02, w: 0.9, h: footTop - bottom - 0.04 });
  } else cands.push({ x: 0.05, y: 0.05, w: 0.9, h: footTop - 0.08 });
  const free = cands.filter((c) => c.w > 0.22 && c.h > 0.22).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const s = bp.photo.subject; const desc = s && s.desc ? s.desc : "the people or product";
  const zones = ps.map((p) => toImg(p)).map((r) => `${pct(r.x)}–${pct(r.x + r.w)}% across × ${pct(r.y)}–${pct(r.y + r.h)}% down`).join("; ");
  const fz = free ? toImg(free) : null;
  return `\nCOMPOSITION FOR THIS LAYOUT (planned from the reference design; measured in this image's own frame, which is cropped to ${W}×${H}): ${fz ? `place the main subject (${desc}) — and every face — entirely within ${pct(fz.x)}–${pct(fz.x + fz.w)}% across and ${pct(fz.y)}–${pct(fz.y + fz.h)}% down, fully visible and not cut off. ` : ""}${zones ? `These areas will be covered by graphic panels, so keep them calm and empty (soft background only — no faces, hands, products or key objects): ${zones}. ` : ""}Keep a 6% margin inside the frame edges for cropping. Integrated lifestyle photograph that runs full-bleed behind the design; no text, logos or graphics in the photo.`;
}

/* When the generated photograph doesn't fit the reference's composition (a panel or button would cover faces or the
   key subject), the reference design is ADAPTED to the photo rather than abandoned: each conflicting panel — with the
   text areas it holds — moves (and if needed scales) into a clean area of the actual photo, as close to its original
   place as possible; every other panel, the card/CTA/finance treatments and the hierarchy stay as in the reference.
   `analysis` comes from visualfirst.analyzeBase (canvas coordinates). Returns adapted blueprints (possibly none). */
export function adaptBlueprintToPhoto(bp, analysis, content = null) {
  if (!bp || !analysis) return [];
  /* a safety margin: the final photo crop (photo window, reference photo area) can shift faces slightly */
  const grow = (r, m) => r && { x: Math.max(0, r.x - m), y: Math.max(0, r.y - m), w: Math.min(1, r.w + 2 * m), h: Math.min(1, r.h + 2 * m) };
  const face = grow(analysis.faceBox, 0.035), subj = grow(analysis.subjectBox, 0.02);
  /* S4 — a photo framed smaller than the canvas that crops the subject: extend it to full bleed under the panels */
  const s4 = bp.photo && (bp.photo.w < 0.95 || bp.photo.h < 0.95) ? [{ ...bp, photo: { x: 0, y: 0, w: 1, h: 1, subject: bp.photo.subject }, adapted: "adapted to the photograph: photo extended to full bleed so its subject shows in full" }] : [];
  const guard = face || subj; if (!guard) return s4;
  const inside = (a, b) => b.x >= a.x - 0.01 && b.y >= a.y - 0.01 && b.x + b.w <= a.x + a.w + 0.01 && b.y + b.h <= a.y + a.h + 0.01;
  const ov = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
  const tops = bp.panels.filter((p) => !bp.panels.some((o) => o !== p && inside(o, p)));
  const conflict = (p) => (face && ov(p, face) / (face.w * face.h) > 0.06) || (!face && subj && ov(p, subj) / (subj.w * subj.h) > 0.12);
  const bad = tops.filter(conflict);
  if (!bad.length) return s4;
  const regions = (analysis.regions || []).filter((r) => !ov(r, guard)).sort((a, b) => b.w * b.h - a.w * a.h);
  const outs = [];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  for (const pick of [0, 1, 2]) {
    const used = []; const moves = new Map(); let ok = true;
    bad.forEach((p, k) => {
      const free = regions.filter((r) => !used.some((u) => ov(u, r)));
      const R = free[(pick + k) % Math.max(1, free.length)];
      if (!R) { ok = false; return; }
      const s = Math.min(1, R.w / p.w, R.h / p.h);
      if (s < 0.55) { ok = false; return; }
      const w = p.w * s, h = p.h * s;
      const x = clamp(p.x + (p.w - w) / 2, R.x, R.x + R.w - w), y = clamp(p.y + (p.h - h) / 2, R.y, R.y + R.h - h);
      const T = { x, y, w, h }; used.push(T); moves.set(p, { s, dx: x, dy: y, ox: p.x, oy: p.y });
    });
    if (!ok) continue;
    const owner = (r) => bad.find((p) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h; });
    const mv = (r, p) => { const m = moves.get(p); return { ...r, x: m.dx + (r.x - m.ox) * m.s, y: m.dy + (r.y - m.oy) * m.s, w: r.w * m.s, h: r.h * m.s }; };
    const panels = bp.panels.map((q) => { const p = bad.includes(q) ? q : owner(q) && inside(owner(q), q) ? owner(q) : null; return p ? mv(q, p) : q; });
    const slots = bp.slots.map((sl) => { const p = sl.role !== "logo" && owner(sl); return p ? mv(sl, p) : sl; });
    const key = JSON.stringify(panels.map((q) => [q.x, q.y].map((v) => Math.round(v * 100))));
    if (outs.some((o) => o._key === key)) continue;
    outs.push({ ...bp, panels, slots, adapted: "adapted to the photograph: panel moved to its clear area", _key: key });
  }
  /* S2 — reshape: the conflicting panel becomes a wide band in the face-free part of the canvas (above or below the
     faces), keeping its style and the hierarchy of the text areas it holds */
  /* faces when there are people; otherwise the key subject (a product, a dish) is what must stay clear */
  const keep = face || subj;
  if (keep) {
    const face = keep;
    const logoS = bp.slots.find((q) => q.role === "logo");
    const above = { x: 0.04, y: Math.max(0.03, logoS && logoS.y + logoS.h < face.y ? logoS.y + logoS.h + 0.012 : 0.03), w: 0.92 }; above.h = face.y - 0.04 - above.y;
    const below = { x: 0.04, y: face.y + face.h + 0.03, w: 0.92 }; below.h = 0.97 - below.y;
    const main = [...bad].sort((p, q) => q.w * q.h - p.w * p.h)[0];
    for (const band of [above, below]) {
      if (band.h <= 0.12 || band.w * band.h < main.w * main.h * 0.55) continue;
      const others = bp.panels.filter((q) => q !== main && !inside(main, q));
      const T = { x: band.x, y: band.y, w: band.w, h: Math.min(band.h, Math.max(main.h, band.h * 0.9)) };
      if (others.some((q) => ov(q, T) > 0.25 * q.w * q.h)) continue;
      const sx = T.w / main.w, sy = T.h / main.h;
      const mvR = (r) => ({ ...r, x: T.x + (r.x - main.x) * sx, y: T.y + (r.y - main.y) * sy, w: r.w * sx, h: r.h * sy });
      const inMain = (r) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx >= main.x && cx <= main.x + main.w && cy >= main.y && cy <= main.y + main.h; };
      outs.push({ ...bp, panels: bp.panels.map((q) => (q === main || inside(main, q) ? mvR(q) : q)), slots: bp.slots.map((q) => (q.role !== "logo" && inMain(q) ? mvR(q) : q)), adapted: `adapted to the photograph: text panel reshaped into the clear ${band === above ? "upper" : "lower"} area` });
    }
    /* S3 — re-frame the photo: the design keeps its panels; the photograph moves to the part of the canvas the main
       panel doesn't cover, so faces show in full (the panel sits on the brand ground) */
    const photoR = main.y + main.h / 2 < 0.5 ? { x: 0, y: Math.min(0.85, main.y + main.h - 0.03), w: 1 } : { x: 0, y: 0, w: 1, h: Math.max(0.15, main.y + 0.03) };
    if (photoR.h == null) {
      /* a full-width band (e.g. a finance bar) below the panel keeps its place on the brand ground, under the photo */
      const bars = bp.panels.filter((q) => q !== main && q.w > 0.8 && q.h < 0.2 && q.y > photoR.y + 0.1);
      const foot = bars.length ? Math.min(...bars.map((q) => q.y)) : 1;
      photoR.h = Math.min(1, foot + 0.01) - photoR.y;
    }
    if (photoR.h >= 0.3) outs.push({ ...bp, photo: { ...photoR, subject: bp.photo && bp.photo.subject }, overlay: { type: "none", strength: 0 }, adapted: "adapted to the photograph: photo re-framed below the design's panel" + (photoR.y === 0 ? "" : "") });
  }
  /* small panels still on a face (a CTA pill, a badge) step just below or above the faces, with their text areas */
  const settle = (b) => {
    const face = keep; if (!face) return b;
    let panels = b.panels.slice(), slots = b.slots.slice();
    /* a panel whose text areas this copy doesn't use is not drawn, so it doesn't block anything */
    const has = (role) => !content || content.blocks.some((k) => ({ usps: ["usp", "offer"], body: ["support"], subhead: ["subhead"], headline: ["headline"], cta: ["cta"], finance: ["finance"], disclaimer: ["disclaimer"], kicker: ["kicker"], urgency: ["urgency"], badge: ["offer", "badge"] }[role] || [role]).includes(k.kind));
    const live = (p) => b.slots.some((sl) => { const cx = sl.x + sl.w / 2, cy = sl.y + sl.h / 2; return cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h && has(sl.role); });
    const topsB = () => panels.filter((p) => !panels.some((o) => o !== p && inside(o, p)) && live(p));
    for (const q of topsB()) {
      if (q.w * q.h > 0.08 || ov(q, face) / (face.w * face.h) <= 0.03) continue;
      const others = topsB().filter((o) => o !== q);
      const tryY = [face.y + face.h + 0.015, face.y - q.h - 0.015].find((y) => y >= 0.02 && y + q.h <= 0.98 && others.every((o) => ov(o, { ...q, y }) < 0.1 * q.w * q.h));
      if (tryY == null) continue;
      const dy = tryY - q.y; const inQ = (r) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx >= q.x && cx <= q.x + q.w && cy >= q.y && cy <= q.y + q.h; };
      slots = slots.map((sl) => (sl.role !== "logo" && inQ(sl) ? { ...sl, y: sl.y + dy } : sl));
      panels = panels.map((o) => (o === q || inside(q, o) ? { ...o, y: o.y + dy } : o));
    }
    return { ...b, panels, slots };
  };
  return [...outs.map(({ _key, ...b }) => settle(b)), ...s4];
}
