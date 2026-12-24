/* Visual-first hybrid generation (engine B) — evaluated alongside the current layout engine (engine A).
   1. A visual concept is planned from the brand, the exact copy and the reference (AI, or derived from the blueprint).
   2. ONE composition-aware visual base is generated (photography + decorative treatments) with clean areas reserved
      for the copy and the logo. The base is a raster: its photographic and decorative content can't be separated.
   3. The generated base is measured (pixels): clean, calm regions; their brightness; the subject stays protected.
   4. Editable layers (exact copy, original logo, CTA button, light scrims/cards) are built into those regions with the
      same measured-text engine as engine A, then validated; bounded alternatives on the SAME base are tried. */
import { rescaleBoxes } from "./boxes.js";
import { layoutBlueprint } from "./blueprint.js";
import { eligible, repairable } from "./designpolicy.js";

const R = Math.round; const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const VF_VERSION = 1;

/* ---------- 1. visual concept ---------- */
export function conceptPrompt({ brand, content, refStyle, blueprint, W, H, standards }) {
  const blocks = content.blocks.map((b) => `${b.kind}: "${b.text}"`).join("\n");
  return `VISUAL CONCEPT. You are the art director of a premium ${brand.industry || ""} advertisement for "${brand.name}". Plan the complete visual design of ONE ${W}×${H} creative. A photograph-and-graphics base image will be generated from your plan; the exact copy below, the original logo and the CTA button are then set on it as separate editable layers, so the image itself must contain no text at all.
EXACT COPY (set later, never in the image):
${blocks}
REFERENCE DESIGN: ${refStyle && refStyle.notes ? refStyle.notes : "(none)"}. Photographic style: ${(refStyle && refStyle.photoStyle) || "(none)"}.${blueprint ? ` Its layout puts the copy in ${describeZones(blueprint)}.` : ""}
BRAND: colours ${[brand.primaryColor, brand.secondaryColor, ...(brand.extraColors || [])].join(", ")}; ${brand.tone || ""}. ${brand.guidelines && brand.guidelines.visual ? "Visual guidelines: " + brand.guidelines.visual.slice(0, 600) : ""}
${standards || ""}
Design it like the reference (its character, hierarchy and balance), adapted to this copy and this canvas. Decide where the copy goes (areas of calm, evenly lit background reserved for it), where the logo goes, where the main subject sits (never under copy), and any decorative graphic treatments painted into the image (soft light, shadows, abstract shapes or thin lines in brand colours — never text, never logos, never inside the copy areas).
Coordinates are fractions of the canvas (0–1).
Reply with ONLY JSON: {"scene":"what the photograph shows","subject":{"desc":"main subject","x":0,"y":0,"w":0,"h":0},"copyAreas":[{"for":"main","x":0,"y":0,"w":0,"h":0,"backdrop":"what the clean area looks like (e.g. soft out-of-focus warm wall)"},{"for":"details","x":0,"y":0,"w":0,"h":0,"backdrop":""}],"logoArea":{"x":0,"y":0,"w":0,"h":0},"graphics":"decorative treatments, or 'none'","lighting":"","mood":"","camera":"","align":"left|center"}`;
}
function describeZones(bp) {
  const pct = (v) => R(v * 100);
  const hs = bp.slots.find((s) => s.role === "headline");
  return hs ? `an area around ${pct(hs.x)}–${pct(hs.x + hs.w)}% across, ${pct(hs.y)}% down` : "its own areas";
}
const zone = (z) => { if (!z) return null; const x = clamp(+z.x || 0, 0, 1), y = clamp(+z.y || 0, 0, 1); const w = clamp(+z.w || 0, 0, 1 - x), h = clamp(+z.h || 0, 0, 1 - y); return w > 0.05 && h > 0.04 ? { x, y, w, h } : null; };
export function normalizeConcept(raw) {
  if (!raw || typeof raw !== "object") return null;
  raw = JSON.parse(JSON.stringify(raw)); /* the model may answer in its own coordinate scale */
  rescaleBoxes(raw, [raw.subject, raw.logoArea, ...(Array.isArray(raw.copyAreas) ? raw.copyAreas : [])]);
  const areas = (Array.isArray(raw.copyAreas) ? raw.copyAreas : []).map((a) => { const z = zone(a); return z && { ...z, for: a.for === "details" ? "details" : "main", backdrop: String(a.backdrop || "").slice(0, 160) }; }).filter(Boolean).slice(0, 3);
  if (!areas.some((a) => a.for === "main")) return null;
  return { scene: String(raw.scene || "").slice(0, 400), subject: raw.subject && zone(raw.subject) ? { ...zone(raw.subject), desc: String(raw.subject.desc || "").slice(0, 160) } : null, copyAreas: areas, logoArea: zone(raw.logoArea), graphics: String(raw.graphics || "none").slice(0, 300), lighting: String(raw.lighting || "").slice(0, 200), mood: String(raw.mood || "").slice(0, 200), camera: String(raw.camera || "").slice(0, 200), align: raw.align === "center" ? "center" : "left", source: "ai" };
}
/* the same plan derived from the reference blueprint, when the AI plan isn't available (and for offline tests) */
export function conceptFromBlueprint(bp, { W = 1080, H = 1350 } = {}) {
  const tops = bp.panels.filter((p) => p.w < 0.9 || p.h < 0.9);
  const hs = bp.slots.find((s) => s.role === "headline") || { x: 0.06, y: 0.1, w: 0.5, h: 0.2 };
  const holder = tops.find((p) => hs.x + hs.w / 2 > p.x && hs.x + hs.w / 2 < p.x + p.w && hs.y + hs.h / 2 > p.y && hs.y + hs.h / 2 < p.y + p.h);
  const groupBox = (roles) => { const ss = bp.slots.filter((s) => roles.includes(s.role)); if (!ss.length) return null; const x0 = Math.min(...ss.map((s) => s.x)), y0 = Math.min(...ss.map((s) => s.y)), x1 = Math.max(...ss.map((s) => s.x + s.w)), y1 = Math.max(...ss.map((s) => s.y + s.h)); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; };
  const main = holder || groupBox(["kicker", "headline", "subhead", "body", "usps", "cta"]) || hs;
  const det = groupBox(["finance", "disclaimer"]);
  const lg = bp.slots.find((s) => s.role === "logo");
  const s = bp.photo && bp.photo.subject;
  return { scene: s && s.desc ? s.desc : "", subject: s ? { x: s.x, y: s.y, w: s.w, h: s.h, desc: s.desc } : null, copyAreas: [{ for: "main", ...main, backdrop: "calm, softly lit continuation of the scene" }, ...(det && det.y > main.y + main.h - 0.02 ? [{ for: "details", ...det, backdrop: "calm, even background" }] : [])], logoArea: lg ? { x: lg.x, y: lg.y, w: lg.w, h: lg.h } : null, graphics: "none", lighting: "", mood: "", camera: "", align: hs.align === "center" ? "center" : "left", source: "blueprint" };
}

/* ---------- 2. the visual-base prompt ---------- */
export function basePrompt({ concept, brand, W, H, img = { w: 1024, h: 1536 }, standards, photoStyle }) {
  const k = Math.max(W / img.w, H / img.h); const cw = W / (img.w * k), ch = H / (img.h * k); const ox = (1 - cw) / 2, oy = (1 - ch) / 2;
  const f = (z) => ({ x: ox + z.x * cw, y: oy + z.y * ch, w: z.w * cw, h: z.h * ch });
  const pct = (v) => R(clamp(v, 0, 1) * 100);
  const at = (z) => { const q = f(z); return `${pct(q.x)}–${pct(q.x + q.w)}% across × ${pct(q.y)}–${pct(q.y + q.h)}% down`; };
  const c = concept;
  return [
    `Create the complete visual base of a premium advertisement for "${brand.name}"${brand.industry ? ` (${brand.industry})` : ""}: one photorealistic image with its graphic treatments, ${img.w}×${img.h}, filling the whole frame. It will be cropped to ${W}×${H}; all positions below are in this image's own frame.`,
    `SCENE: ${c.scene || "a scene that expresses the brand and the message"}.`,
    c.subject ? `MAIN SUBJECT: ${c.subject.desc || "the main subject"} — entirely inside ${at(c.subject)}, fully visible, with every face, hand and key object inside that area.` : "",
    `RESERVED COPY AREAS — editable text and the logo will be placed here later, so these areas must be calm, evenly lit, low in detail and free of objects, faces, hands, patterns and any text: ${c.copyAreas.map((a) => `${at(a)} (${a.backdrop || "soft, plain background"})`).join("; ")}${c.logoArea ? `; a small logo area at ${at(c.logoArea)}` : ""}. Keep each reserved area evenly light or evenly dark (not half-and-half) so text on it reads clearly.`,
    c.graphics && c.graphics !== "none" ? `GRAPHIC TREATMENT (painted into the image, outside the reserved areas): ${c.graphics}. No text, letters, numbers, logos, badges, buttons or user-interface shapes.` : "",
    [c.lighting && `LIGHTING: ${c.lighting}`, c.mood && `MOOD: ${c.mood}`, c.camera && `CAMERA: ${c.camera}`].filter(Boolean).join(". "),
    photoStyle ? `PHOTOGRAPHIC STYLE FROM THE REFERENCE: ${photoStyle}` : "",
    `BRAND COLOURS for accents and grading: ${[brand.primaryColor, brand.secondaryColor, ...(brand.extraColors || [])].join(", ")} — natural, not oversaturated.`,
    standards || "",
    "STRICTLY NO text, letters, numbers, logos, brand marks, watermarks, signage, price tags or UI elements anywhere in the image.",
  ].filter(Boolean).join("\n");
}

/* ---------- 3. measuring the generated base ---------- */
const loadImg = (data) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("image")); i.src = data; });
export async function analyzeBase(data, W, H, { subject, concept, focus, cols = 72 } = {}) {
  const img = await loadImg(data);
  const gw = cols, gh = R(cols * H / W);
  const c = document.createElement("canvas"); c.width = gw; c.height = gh; const x = c.getContext("2d", { willReadFrequently: true });
  /* the same cover crop the creative uses (layout.jsx coverCrop), centred on the subject when there is one, so a base
     whose shape differs from the canvas keeps its subject in frame; subject boxes are mapped from photo to canvas space */
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const f = focus || (subject ? { x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 } : { x: 0.5, y: 0.5 });
  const k = Math.max(gw / iw, gh / ih), sw = gw / k, sh = gh / k;
  const sx = clamp(f.x * iw - sw / 2, 0, iw - sw), sy = clamp(f.y * ih - sh / 2, 0, ih - sh);
  x.drawImage(img, sx, sy, sw, sh, 0, 0, gw, gh);
  const toCanvas = (z) => z && { x: (z.x * iw - sx) / sw, y: (z.y * ih - sy) / sh, w: (z.w * iw) / sw, h: (z.h * ih) / sh };
  const px = x.getImageData(0, 0, gw, gh).data;
  const L = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) { const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255; L[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b; }
  /* local detail: standard deviation in a 3×3 neighbourhood + gradient */
  const busy = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let xx = 0; xx < gw; xx++) {
    let s = 0, s2 = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = clamp(y + dy, 0, gh - 1), x2 = clamp(xx + dx, 0, gw - 1); const v = L[yy * gw + x2]; s += v; s2 += v * v; n++; }
    const m = s / n; busy[y * gw + xx] = Math.sqrt(Math.max(0, s2 / n - m * m));
  }
  const sorted = Array.from(busy).sort((a, b) => a - b);
  const T = Math.max(0.03, Math.min(0.07, sorted[Math.floor(sorted.length * 0.45)] * 1.15));
  const blocked = new Uint8Array(gw * gh);
  const block = (z, m) => { if (!z) return; const x0 = Math.floor((z.x - m) * gw), x1 = Math.ceil((z.x + z.w + m) * gw), y0 = Math.floor((z.y - m) * gh), y1 = Math.ceil((z.y + z.h + m) * gh); for (let y = Math.max(0, y0); y < Math.min(gh, y1); y++) for (let xx = Math.max(0, x0); xx < Math.min(gw, x1); xx++) blocked[y * gw + xx] = 1; };
  if (subject) { block(toCanvas(subject), 0.015); if (subject.face) block(toCanvas(subject.face), 0.05); }
  const clean = (i) => !blocked[i] && busy[i] < T;
  /* largest rectangles (greedy, non-overlapping) of cells that pass `ok`, each with its brightness and evenness */
  const rects = (ok, passes, minW, minH, scrim) => {
    const used = new Uint8Array(gw * gh); const out = [];
    for (let pass = 0; pass < passes; pass++) {
      const hgt = new Int32Array(gw); let best = null;
      for (let y = 0; y < gh; y++) {
        for (let xx = 0; xx < gw; xx++) hgt[xx] = ok(y * gw + xx) && !used[y * gw + xx] ? hgt[xx] + 1 : 0;
        for (let xx = 0; xx < gw; xx++) { let h = Infinity; for (let x2 = xx; x2 < gw && hgt[x2] > 0; x2++) { h = Math.min(h, hgt[x2]); const w = x2 - xx + 1; const ww = w / gw, hh = h / gh; if (ww < minW || hh < minH) continue; const a = ww * hh * Math.min(1, ww / 0.45) * Math.min(1, hh / 0.2); if (!best || a > best.a) best = { a, x: xx, y: y - h + 1, w, h }; } }
      }
      if (!best) break;
      let s = 0, s2 = 0, n = 0, bz = 0;
      for (let y = best.y; y < best.y + best.h; y++) for (let xx = best.x; xx < best.x + best.w; xx++) { const v = L[y * gw + xx]; s += v; s2 += v * v; n++; bz += busy[y * gw + xx]; }
      for (let y = Math.max(0, best.y - 2); y < Math.min(gh, best.y + best.h + 2); y++) for (let xx = Math.max(0, best.x - 2); xx < Math.min(gw, best.x + best.w + 2); xx++) used[y * gw + xx] = 1;
      const lum = s / n, spread = Math.sqrt(Math.max(0, s2 / n - lum * lum));
      out.push({ x: best.x / gw, y: best.y / gh, w: best.w / gw, h: best.h / gh, lum, spread, busy: bz / n, scrim, tone: !scrim && lum > 0.55 && spread < 0.12 ? "light" : !scrim && lum < 0.33 && spread < 0.12 ? "dark" : "mixed" });
    }
    return out;
  };
  /* calm areas the copy can sit on directly; then larger subject-free areas that need a reading scrim */
  const regions = [...rects(clean, 4, 0.3, 0.1, false), ...rects((i) => !blocked[i], 2, 0.36, 0.22, true)];
  /* the four corners, for the logo */
  const corner = (cx, cy) => { const w = R(gw * 0.26), h = R(gh * 0.11); const x0 = cx ? gw - w - 1 : 1, y0 = cy ? gh - h - 1 : 1; let s = 0, bz = 0, n = 0, bad = 0; for (let y = y0; y < y0 + h; y++) for (let xx = x0; xx < x0 + w; xx++) { const i = y * gw + xx; s += L[i]; bz += busy[i]; n++; if (blocked[i]) bad++; } return { x: x0 / gw, y: y0 / gh, w: w / gw, h: h / gh, lum: s / n, busy: bz / n, blocked: bad / n }; };
  const corners = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)];
  /* how well the base honoured the plan: share of each planned copy area that is actually clean */
  const honoured = concept ? concept.copyAreas.map((a) => { let ok = 0, n = 0; for (let y = Math.floor(a.y * gh); y < Math.ceil((a.y + a.h) * gh) && y < gh; y++) for (let xx = Math.floor(a.x * gw); xx < Math.ceil((a.x + a.w) * gw) && xx < gw; xx++) { n++; if (busy[y * gw + xx] < T && !blocked[y * gw + xx]) ok++; } return n ? ok / n : 0; }) : [];
  return { regions, corners, threshold: T, honoured, grid: { gw, gh }, focus: f, subjectBox: subject ? toCanvas(subject) : null, faceBox: subject && subject.face ? toCanvas(subject.face) : null };
}

/* ---------- 4. editable layers on the base ---------- */
const GROUP_MAIN = ["kicker", "headline", "subhead", "support", "usp", "offer", "cta"];
/* a synthetic blueprint: the base is the full-bleed photo; each used region is an invisible content area (or a scrim
   just strong enough to read on); slots are stacked inside it in reading order */
function blueprintFor({ content, main, second, details, logo, align, scrim, upper, look }) {
  const has = (k) => content.blocks.some((b) => b.kind === k);
  const nUsp = content.blocks.filter((b) => b.kind === "usp" || b.kind === "offer").length;
  if (second && second.y + second.h <= main.y + 0.02 && !nUsp && !has("urgency")) second = null;
  const tone = (r) => (r.tone === "light" ? "light" : r.tone === "dark" ? "dark" : r.lum > 0.5 ? "light" : "dark");
  const lookPanel = look && look.panel;
  const panel = (r, info) => {
    const glass = r.tone === "mixed" || scrim || r.scrim;
    if (glass && lookPanel) return { x: r.x, y: r.y, w: r.w, h: r.h, tone: lookPanel.tone || tone(r), exact: true, opacity: Math.max(0.82, lookPanel.opacity || 0.88), radius: lookPanel.radius ?? 0.03, shadow: !!lookPanel.shadow, border: false };
    return { x: r.x, y: r.y, w: r.w, h: r.h, tone: tone(r), exact: true, opacity: glass ? (scrim || 0.6) : 0, radius: glass ? 0.03 : 0, shadow: false, border: false };
  };
  const textTone = (r) => { const p = panel(r); return p.opacity >= 0.5 ? (p.tone === "light" ? "dark" : "light") : tone(r) === "light" ? "dark" : "light"; };
  const slots = []; const put = (role, r, y0, hh) => slots.push({ role, x: r.x + r.w * 0.06, y: r.y + r.h * y0, w: r.w * 0.88, h: r.h * hh, align, tone: textTone(r) });
  /* structured arrangement: the headline group and the information group (description, benefit cards, urgency line,
     CTA) occupy different areas of the photo when it offers two; otherwise they stack in one area in reading order */
  if (second) {
    /* weights: share of the zone's height each block gets, in reading order */
    const Wt = { kicker: 0.08, headline: 0.42, subhead: 0.16, body: 0.2, usps: nUsp > 2 ? 0.42 : 0.32, urgency: 0.1, cta: 0.14 };
    const stack = (r, roles) => { const on = roles.filter((q) => (q === "headline") || has({ body: "support" }[q] || (q === "usps" ? "usp" : q)) || (q === "usps" && nUsp > 0)); const tot = on.reduce((t, q) => t + Wt[q], 0); const gap = 0.04, avail = 1 - 0.08 - gap * Math.max(0, on.length - 1); let y = 0.04; for (const q of on) { const hh = (Wt[q] / tot) * avail; put(q, r, y, hh); y += hh + gap; } };
    /* when the information area sits above the headline area, the call to action stays with the headline so the message still ends on it */
    const above = second.y + second.h <= main.y + 0.02;
    stack(main, above ? ["kicker", "headline", "subhead", "body", "cta"] : ["kicker", "headline", "subhead"]);
    stack(second, above ? ["usps", "urgency"] : ["body", "usps", "urgency", "cta"]);
  } else {
    const order = [["kicker", 0.04, 0.06, has("kicker")], ["headline", 0.1, 0.3, true], ["subhead", 0.42, 0.1, has("subhead")], ["body", 0.53, 0.1, has("support")], ["usps", 0.64, 0.14, nUsp > 0], ["urgency", 0.79, 0.05, has("urgency")], ["cta", 0.86, 0.1, has("cta")]];
    for (const [role, y0, hh, on] of order) if (on) put(role, main, y0, hh);
  }
  if (has("finance")) put("finance", details || second || main, details ? 0.1 : 0.74, details ? 0.6 : 0.08);
  if (has("disclaimer")) put("disclaimer", details || second || main, details ? 0.78 : 0.95, details ? 0.18 : 0.04);
  if (logo) slots.push({ role: "logo", x: logo.x, y: logo.y, w: logo.w, h: logo.h, align: logo.x > 0.5 ? "right" : "left", tone: null });
  const st = look && look.styles ? look.styles : {};
  return { aspect: 1, photo: { x: 0, y: 0, w: 1, h: 1, subject: null }, overlay: { type: "none", strength: 0 }, panels: [panel(main), ...(second ? [panel(second, true)] : []), ...(details ? [panel(details)] : [])], slots,
    styles: { uspStyle: nUsp >= 2 ? (st.uspStyle && st.uspStyle !== "list" ? st.uspStyle : "cards") : "list", financeStyle: "inline", financeSplit: false, ctaShape: st.ctaShape || "rounded", headlineCase: st.headlineCase || (upper ? "upper" : "as-is") }, notes: second ? "visual-first, structured" : "visual-first" };
}
/* the reference's graphic treatment (panel tone, glass, corner radius, card/CTA styles) for layouts built on the photo */
export function lookFromBlueprint(bp) {
  if (!bp) return null;
  const p = (bp.panels || []).slice().sort((a, b) => b.w * b.h - a.w * a.h)[0];
  return { panel: p ? { tone: p.tone === "brand" || p.tone === "accent" ? "dark" : p.tone, opacity: p.opacity, radius: p.radius, shadow: p.shadow } : null, styles: bp.styles || null };
}
export async function layoutsOnBase({ W, H, brand, content, logo, base, analysis, concept, subject, validateOpts, scoreCandidate, validateCreative, max = 16, look = null }) {
  const regs = analysis.regions.filter((r) => r.w >= 0.3 && r.h >= 0.1);
  if (!regs.length) return [];
  /* prefer the region that matches the plan's main copy area, else the largest */
  const plan = concept && concept.copyAreas.find((a) => a.for === "main");
  const iou = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? (w * h) / (a.w * a.h + b.w * b.h - w * h) : 0; };
  const rank = (r) => (plan ? iou(r, plan) * 2 : 0) + r.w * r.h * (r.scrim ? 0.6 : 1) + Math.min(r.w, 0.6) * 0.3;
  const ranked = [...regs].sort((a, b) => rank(b) - rank(a));
  const needsDetails = content.blocks.some((b) => b.kind === "finance" || b.kind === "disclaimer");
  const okCorner = analysis.corners.filter((c) => c.blocked < 0.1).sort((a, b) => a.busy - b.busy);
  const logoSpot = (...used) => { const c = okCorner.find((q) => used.every((u) => !u || iou(q, u) === 0)) || okCorner[0]; return c ? { x: c.x + 0.01, y: c.y + 0.005, w: c.w * 0.8, h: c.h * 0.9 } : null; };
  const variants = [];
  const sep = (a, b) => iou(a, b) === 0;
  const structured = [], single = [];
  for (const main of ranked.slice(0, 3)) {
    const details = needsDetails ? regs.find((r) => r !== main && sep(r, main) && r.y > main.y + main.h * 0.6) || null : null;
    const aligns = [concept && concept.align === "center" ? "center" : "left", main.x > 0.2 && main.x + main.w < 0.8 ? "center" : null].filter((a, i, arr) => a && arr.indexOf(a) === i);
    /* two areas: a second clean area of the photo, or the main area divided with breathing room between the groups */
    const pairs = regs.filter((r) => r !== main && r !== details && sep(r, main) && r.w >= 0.3 && r.h >= 0.12).slice(0, 2).map((o) => (o.y < main.y && o.w * o.h < main.w * main.h ? [main, o] : [main, o]));
    if (main.h >= 0.42) pairs.push([{ ...main, h: main.h * 0.46 }, { ...main, y: main.y + main.h * 0.52, h: main.h * 0.48 }]);
    else if (main.w >= 0.7 && main.h >= 0.22) pairs.push([{ ...main, w: main.w * 0.52 }, { ...main, x: main.x + main.w * 0.56, w: main.w * 0.44 }]);
    for (const [a, b] of pairs) for (const align of aligns.slice(0, 1)) for (const scrim of a.scrim || a.tone === "mixed" || b.scrim || b.tone === "mixed" ? [0.62] : [0, 0.62]) structured.push({ main: a, second: b, details, align, scrim });
    for (const align of aligns) for (const scrim of main.scrim || main.tone === "mixed" ? [0.62] : [0, 0.62]) single.push({ main, details, align, scrim });
  }
  variants.push(...structured.slice(0, Math.ceil(max * 0.6)), ...single);
  const out = [];
  for (const v of variants.slice(0, max)) {
    const bp = blueprintFor({ content, main: v.main, second: v.second, details: v.details, logo: logoSpot(v.main, v.second, v.details), align: v.align, scrim: v.scrim, look });
    try {
      const o = await layoutBlueprint({ W, H, brand, content, logo, photo: { ...base, product: false }, blueprint: bp, mode: "close", photoFocus: analysis.focus || { x: 0.5, y: 0.5 }, photoSubject: null, tune: { lockPhoto: true } });
      o.doc.engine.composition = "visual-first"; o.doc.engine.engineB = { version: VF_VERSION, concept: concept || null, region: v.main, scrim: v.scrim, align: v.align };
      const val = await validateCreative(o.doc, { ...validateOpts, subject });
      out.push({ ...o, composition: "visual-first", variant: `${v.second ? "structured, " : ""}${v.align}${v.scrim ? ", reading scrim" : ""}${v.details ? ", details area" : ""}`, validation: val, score: scoreCandidate(o, val, {}) - (v.scrim ? 3 : 0) });
    } catch (e) { console.warn("[visual-first] layout failed", e); }
  }
  return out.sort((a, b) => b.score - a.score);
}
export function pickOnBase(cands) {
  const valid = cands.filter(eligible); if (valid.length) return { best: valid[0], draft: false };
  const fix = cands.filter(repairable); if (fix.length) return { best: fix[0], draft: true };
  return { best: cands[0] || null, draft: true };
}

/* before the base exists: the planned copy areas hold the copy over a photo placeholder, so the rest of the pipeline
   (photo brief geometry, review) works unchanged */
export const DEFAULT_CONCEPT = { scene: "", subject: { x: 0.5, y: 0.3, w: 0.45, h: 0.55, desc: "" }, copyAreas: [{ for: "main", x: 0.06, y: 0.07, w: 0.5, h: 0.5, backdrop: "calm, softly lit background" }], logoArea: null, graphics: "none", lighting: "", mood: "", camera: "", align: "left", source: "default" };
export async function draftOnPlan({ W, H, brand, content, logo, concept }) {
  const main = concept.copyAreas.find((a) => a.for === "main"); const det = concept.copyAreas.find((a) => a.for === "details");
  const asRegion = (a) => a && { ...a, tone: "mixed", lum: 0.3 };
  const bp = blueprintFor({ content, main: asRegion(main), details: asRegion(det), logo: concept.logoArea, align: concept.align, scrim: 0.62 });
  const o = await layoutBlueprint({ W, H, brand, content, logo, photo: null, blueprint: bp, mode: "close", tune: { lockPhoto: true } });
  o.doc.engine.composition = "visual-first"; o.doc.engine.engineB = { version: VF_VERSION, concept, stage: "plan" };
  return o;
}
export const RASTER_NOTE = "The background (photograph and any painted graphic treatments) is a single generated raster image and can't be separated into parts; the copy, original logo, CTA button and reading panels are separate editable layers.";
