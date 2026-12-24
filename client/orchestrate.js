/* Automatic engine orchestration. Brand-agnostic: nothing here knows a brand name, colour, font or campaign.
   1. planEngine   — before any image exists: which engine plans the picture (the image is generated for that plan)
   2. designQuality — measures the rendered composition (typography proportions, hierarchy, readability, image
                      visibility, logo prominence, text-to-image balance) so a technically valid but clearly poor
                      layout is not delivered as finished
   3. orchestrate  — after the real photograph exists: candidates from BOTH engines, laid out on the SAME photo, are
                      ranked together; validity stays a gate, design quality ranks, the reference stays authoritative */
import { eligible, repairable, selectDesign } from "./designpolicy.js";
import { typeUnit } from "./quality.js";
import { textBox } from "./layout.jsx";

export function planEngine({ refStyle, hasProduct = false, needsPhoto = true } = {}) {
  const rs = refStyle || {};
  if (!needsPhoto) return { engine: "A", why: "type-led creative (no photograph needed)" };
  if (hasProduct) return { engine: "A", why: "the supplied product image is the visual" };
  if (rs.kind === "layout" && rs.blueprint && rs.mode !== "inspired") return { engine: "A", why: "the reference's own layout is adapted, and the photograph is generated for it" };
  return { engine: "B", why: "no layout to follow: the whole visual is designed around the copy, leaving clean space for it" };
}

const area = (e) => Math.max(0, e.w) * Math.max(0, e.h);
const inter = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
/* union area of rectangles clipped to `t` (coarse grid; exact enough for proportions) */
function coveredShare(t, rects, n = 40) {
  if (!rects.length || area(t) <= 0) return 0; let hit = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = t.x + (i + 0.5) * t.w / n, y = t.y + (j + 0.5) * t.h / n; if (rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)) hit++; }
  return hit / (n * n);
}

/* proportions relative to the canvas's short side, so every size and every brand is judged the same way */
export const QUALITY = { headMin: 0.052, headMinDense: 0.045, headMax: 0.15, bodyMin: 0.018, noteMin: 0.012, hierMin: 1.25, logoMin: 0.0035, logoMax: 0.07, photoMin: 0.28, subjectMin: 0.8, textMax: 0.5, footMin: 0.09 };

export function designQuality(k, { W, H } = {}) {
  const doc = k && k.doc; if (!doc) return { score: 0, poor: ["No layout"], weak: [], metrics: {} };
  W = W || doc.width; H = H || doc.height; const m = typeUnit(W, H), canvas = W * H;
  const els = doc.elements || [];
  /* measured text boxes (wrapped lines with the real fonts) */
  const texts = els.filter((e) => e.type === "text" && e.text && String(e.text).trim()).map((e) => { let b = null; try { b = textBox(e); } catch (_) {} const lines = b ? b.lines : String(e.text).split("\n"); return { ...e, w: b ? b.w : e.wrapWidth || e.w || 0, h: b ? b.h : lines.length * e.fontSize * 1.2, lines }; });
  const head = texts.find((t) => t.role === "headline") || [...texts].sort((a, b) => b.fontSize - a.fontSize)[0];
  const reading = texts.filter((t) => t !== head && !["disclaimer", "cta"].includes(t.role));
  const notes = texts.filter((t) => t.role === "disclaimer");
  const photo = els.find((e) => e.type === "image" && e.role === "photo");
  const logo = els.find((e) => e.type === "logo");
  const pi = els.findIndex((e) => e.type === "image" && e.role === "photo");
  /* only shapes drawn ABOVE the photo hide it */
  const opaque = els.filter((e, i) => i > pi && e.type === "shape" && ["panel", "field", "card"].includes(e.role) && (e.opacity ?? 1) >= 0.85 && area(e) > canvas * 0.02);
  const v = k.validation || {};
  const poor = [], weak = [];
  const metrics = {};
  if (head) {
    const hs = (metrics.headline = head.fontSize / m);
    if (hs < (texts.length > 6 ? QUALITY.headMinDense : QUALITY.headMin)) poor.push(`Headline is too small for the canvas (${Math.round(head.fontSize)}px on ${W}×${H}).`);
    else if (hs > QUALITY.headMax) poor.push(`Headline is oversized for the canvas (${Math.round(head.fontSize)}px on ${W}×${H}).`);
    const words = (k.doc.engine && k.doc.engine.content ? k.doc.engine.content.blocks.map((b) => b.text).join(" ") : texts.map((t) => t.text).join(" ")).split(/\s+/).filter(Boolean).length;
    metrics.words = words;
    const ln = head.lines.map((l) => String(l).trim()).filter(Boolean);
    if (ln.length > 2 && ln.some((l, i) => i > 0 && i < ln.length && l.length <= 2)) poor.push(`Awkward headline line break ("${ln.find((l, i) => i > 0 && l.length <= 2)}" on a line of its own).`);
    else if (ln.length >= 6) weak.push("The headline breaks into many short lines.");
    const bodyMax = Math.max(0, ...reading.map((t) => t.fontSize));
    if (bodyMax) { metrics.hierarchy = head.fontSize / bodyMax; if (metrics.hierarchy < QUALITY.hierMin) weak.push("Headline barely stands out from the supporting text."); }
  }
  if (reading.length) { const s = (metrics.body = Math.min(...reading.map((t) => t.fontSize)) / m); if (s < QUALITY.bodyMin) poor.push(`Supporting text is too small to read comfortably (${Math.round(s * m)}px).`); }
  if (notes.length) { const s = Math.min(...notes.map((t) => t.fontSize)) / m; if (s < QUALITY.noteMin) weak.push("Disclaimer text is very small."); }
  if (logo) { const s = (metrics.logo = area(logo) / canvas); if (s < QUALITY.logoMin) poor.push("The logo is too small to register."); else if (s > QUALITY.logoMax) weak.push("The logo is oversized."); }
  /* structure: a rich message must not sit entirely inside one panel or text column */
  if (texts.length >= 5) {
    const boxes = els.filter((e) => e.type === "shape" && ["panel", "field"].includes(e.role) && (e.opacity ?? 1) >= 0.5 && area(e) > canvas * 0.02 && area(e) < canvas * 0.95);
    const inside = (t, b) => { const cx = t.x + (t.align === "center" ? 0 : t.w / 2), cy = t.y + t.h / 2; const x = t.align === "center" ? t.x : cx; return x >= b.x && x <= b.x + b.w && cy >= b.y && cy <= b.y + b.h; };
    for (const b of boxes) {
      const n = texts.filter((t) => inside(t, b)).length;
      if (n / texts.length >= 0.9) { metrics.oneBox = n / texts.length; (b.role === "panel" ? poor : weak).push(`All the copy sits in one ${b.role === "panel" ? "panel" : "text column"} (${n} of ${texts.length} text blocks) — the content isn't structured across the design.`); break; }
    }
  }
  /* each kind of content gets its own treatment: benefits as cards or marked items, urgency distinct from body copy */
  const usps = texts.filter((t) => t.role === "usp" || t.role === "offer");
  if (usps.length >= 2) {
    const cards = els.filter((e) => e.type === "shape" && e.role === "card");
    const icons = els.filter((e) => e.type === "shape" && e.role === "icon");
    /* a designed treatment: a card behind it, an icon beside it, or an icon glyph of its own — a plain list bullet is not one */
    const treated = usps.filter((t) => /^\s*[✔✓★☆◆►▸]/.test(String(t.text)) || /[✔✓★◆►▸]/.test(String(t.marker || "")) || cards.some((c) => t.x >= c.x - 4 && t.y >= c.y - 4 && t.y + t.h <= c.y + c.h + 4) || icons.some((c) => c.x < t.x && t.x - (c.x + c.w) < c.w * 1.5 && c.y < t.y + t.h && c.y + c.h > t.y)).length;
    metrics.uspTreated = treated / usps.length;
    if (treated < usps.length) (usps.length >= 3 ? poor : weak).push("The benefits are plain lines of text rather than cards or icon items.");
  }
  /* a standard template: every block of a rich message stacked down one column with no graphic structure */
  const main = texts.filter((t) => !["disclaimer", "cta"].includes(t.role));
  if (main.length >= 5 && !els.some((e) => e.type === "shape" && (e.role === "card" || e.role === "icon"))) {
    const tol = W * 0.015; const lefts = main.map((t) => (t.align === "center" ? t.x : t.x)); const same = lefts.every((x) => Math.abs(x - lefts[0]) <= tol);
    if (same) { metrics.singleColumn = true; weak.push("Every block is stacked down one column with no graphic structure (a standard template)."); }
  }
  const urg = texts.find((t) => t.role === "urgency");
  if (urg) { const body = reading.filter((t) => t.role === "body"); if (body.length && !(urg.fontWeight >= 600 || urg.fill !== body[0].fill || urg.fontSize > body[0].fontSize * 1.04)) weak.push("The urgency line looks like ordinary body copy."); }
  const textShare = (metrics.text = texts.reduce((s, t) => s + area(t), 0) / canvas);
  /* the copy block as a whole: too small a footprint reads as an afterthought (common when a layout is stretched to a
     much taller or wider canvas than it was designed for) */
  if (texts.length) {
    const x0 = Math.min(...texts.map((t) => t.x)), y0 = Math.min(...texts.map((t) => t.y)), x1 = Math.max(...texts.map((t) => t.x + t.w)), y1 = Math.max(...texts.map((t) => t.y + t.h));
    const fp = (metrics.footprint = ((x1 - x0) * (y1 - y0)) / canvas);
    const words = texts.reduce((n, t) => n + String(t.text).split(/\s+/).filter(Boolean).length, 0);
    if (fp < QUALITY.footMin * (0.6 + 0.4 * Math.min(1, words / 30))) poor.push(`The copy occupies too little of the creative (${Math.round(fp * 100)}% of the canvas).`);
  }
  if (photo && !photo.placeholder) {
    const r = { x: Math.max(0, photo.x), y: Math.max(0, photo.y), w: Math.min(W, photo.x + photo.w) - Math.max(0, photo.x), h: Math.min(H, photo.y + photo.h) - Math.max(0, photo.y) };
    const vis = (metrics.photo = (area(r) * (1 - coveredShare(r, opaque.filter((o) => inter(o, r) > 0))) ) / canvas);
    if (vis < QUALITY.photoMin) poor.push(`The photograph is mostly hidden or very small (${Math.round(vis * 100)}% of the creative is image).`);
    if (Number.isFinite(v.subjectShown) && v.subjectShown < QUALITY.subjectMin) poor.push("The photograph's main subject is not fully visible.");
    if (textShare > QUALITY.textMax) weak.push("Text dominates the creative; the image has little room.");
  }
  const score = Math.max(0, 100 - poor.length * 25 - weak.length * 10);
  return { score, poor, weak, metrics };
}

const engineOf = (k) => (k.composition === "visual-first" ? "B" : "A");

/* aCands / bCands: candidates already laid out on the same photograph and validated */
export function orchestrate({ aCands = [], bCands = [], mode = "balanced", referenceExpected = false, planned = null, keep = null, W, H }) {
  const all = [...aCands, ...bCands].filter((k) => k && k.doc).map((k) => {
    const quality = designQuality(k, { W, H });
    return { ...k, quality, engineId: engineOf(k), baseScore: k.score, score: (k.score || 0) + (quality.score - 100) * 1.0 + (planned && engineOf(k) === planned ? 6 : 0) };
  });
  if (!all.length) throw new Error("No layout candidates could be constructed.");
  const good = all.filter((k) => eligible(k) && !k.quality.poor.length);
  const refs = all.filter((k) => k.composition === "reference");
  let dec;
  /* a layout reference that names its arrangement (e.g. photograph on top): that arrangement is kept whenever it passes
     every mandatory check */
  const kept = keep ? all.filter((k) => k.composition === keep && eligible(k)).sort((a, b) => b.score - a.score)[0] : null;
  if (kept) dec = { best: kept, reason: "The reference's arrangement was kept (it passed every check)", issue: null };
  else if (referenceExpected && mode === "close" && refs.some((k) => eligible(k) || repairable(k))) {
    /* Close: the reference is the brief. Its best well-composed version wins; otherwise it is kept and its problems shown */
    const goodRef = good.filter((k) => k.composition === "reference");
    dec = goodRef.length ? { ...selectDesign(goodRef, { mode, referenceExpected }), reason: "Close adaptation: validated, well-composed reference design" } : selectDesign(all, { mode, referenceExpected });
  } else if (good.length) {
    /* Balanced: the reference inspires (its own arrangement competes with its score bonus; its look styles the
       structured and visual-first designs) — the strongest well-composed design wins */
    const hasRef = referenceExpected && good.some((k) => k.composition === "reference");
    if (hasRef) dec = selectDesign(good, { mode, referenceExpected: true }); /* the uploaded reference's own design, when it is well composed */
    else dec = { best: good.slice().sort((a, b) => b.score - a.score)[0], reason: "Highest-ranked layout that passed every check and the design-quality gate", issue: null };
  } else {
    dec = selectDesign(all, { mode, referenceExpected });
  }
  const best = dec.best;
  /* never a silent fallback: when the reference's design isn't delivered, say why */
  let fallbackIssues = [];
  if (kept) {
    fallbackIssues = [];
  } else if (referenceExpected && best.composition !== "reference" && mode !== "close" && ["structured", "visual-first"].includes(best.composition)) {
    fallbackIssues = [{ level: "info", msg: "Your reference's design language (panel style, benefit treatment, call-to-action shape) was applied to a structured layout that suits this photograph and copy better than repeating its exact arrangement." }];
  } else if (referenceExpected && best.composition !== "reference") {
    const r = refs.slice().sort((a, b) => b.score - a.score)[0];
    const why = r ? [...r.validation.issues.filter((q) => q.level === "critical").map((q) => q.msg), ...r.quality.poor].slice(0, 2).join(" ") : "the reference's layout could not be read";
    fallbackIssues = [{ level: "warn", msg: `Your reference's layout couldn't be used with this photo and size${why ? ` (${why.replace(/\.$/, "")})` : ""}, even after adapting it — a ${best.engineId === "B" ? "visual-first" : best.composition} layout was used instead. Regenerate for a new photo, or try another size.` }];
  }
  const other = all.filter((k) => k.engineId !== best.engineId).sort((a, b) => b.score - a.score)[0];
  return {
    best, engine: best.engineId, reason: dec.reason, issue: dec.issue, fallbackIssues, candidates: all.sort((a, b) => b.score - a.score),
    qualityIssues: best.quality.poor.map((msg) => ({ level: "warn", msg: "Design quality: " + msg })),
    summary: `Compared ${aCands.length} layout${aCands.length === 1 ? "" : "s"} from the layout engine and ${bCands.length} from the visual-first engine on the same image; chose ${best.engineId === "B" ? "a visual-first layout" : "a " + (best.composition === "reference" ? "reference-derived" : "structured") + " layout"} (design quality ${best.quality.score}/100)` + (other ? `, best alternative ${other.engineId === "B" ? "visual-first" : other.composition} at ${other.quality.score}/100.` : "."),
  };
}
