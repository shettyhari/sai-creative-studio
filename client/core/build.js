/* Builds a design plan into separate, editable layers. The plan decides what goes where; this file supplies the craft:
   type set to measure, balanced line breaks, spacing from one rhythm, panels that fit their contents, a photograph framed
   around its people, and contrast measured on the finished picture. It knows no brand and no layout. */
import { uid, loadImg, GOOGLE_FONTS } from "../shared.jsx";
import { textBox, measure, lineRects, coverCrop, drawDoc, ensureFonts, shown } from "../layout.jsx";
import { hexRgb, ratio, typeUnit } from "../quality.js";
import { logoVisibility } from "../autolayout.js";
import { ICONS } from "./icons.js";
import { paletteOf } from "./plan.js";

export const CORE_VERSION = 1;
const R = Math.round, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const inter = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
const share = (a, b) => inter(a, b) / Math.max(1, a.w * a.h);
const bounds = (rs) => { const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y)); return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }; };
const elBox = (e) => (e.type === "text" ? (() => { const r = lineRects(e); return r.length ? { ...bounds(r), y: e.y, h: textBox(e).h } : { x: e.x, y: e.y, w: 1, h: 1 }; })() : e);

/* sizes as a share of the type unit: [big, normal, quiet, smallest allowed] */
const SIZE = { headline: [0.132, 0.098, 0.074, 0.05], subhead: [0.041, 0.035, 0.03, 0.024], support: [0.031, 0.028, 0.025, 0.0215], kicker: [0.027, 0.024, 0.021, 0.019], usp: [0.0325, 0.029, 0.026, 0.022], offer: [0.062, 0.048, 0.038, 0.028], urgency: [0.034, 0.029, 0.026, 0.022], finance: [0.082, 0.064, 0.052, 0.036], cta: [0.031, 0.028, 0.0255, 0.022], disclaimer: [0.0165, 0.015, 0.0138, 0.0125] };
/* wide shapes are read at their height, so type grows less there than on tall ones */
const unitOf = (W, H) => (W > H ? R(H * (1 + 0.12 * clamp(W / H - 1, 0, 1))) : typeUnit(W, H));
const LEVEL = { big: 0, normal: 1, quiet: 2 };
/* space above a block, by what it follows (share of the type unit) */
const gapBetween = (a, b) => (a === "kicker" ? 0.014 : b === "cta" ? 0.044 : b === "disclaimer" ? 0.026 : a === "headline" && (b === "subhead" || b === "support") ? 0.022 : a === "headline" ? 0.034 : b === "usp" || a === "usp" || b === "finance" || a === "finance" ? 0.036 : 0.022);
const BULLET = /^\s*(?:[•·▪◦●○■□✓✔✅☑★☆➤➢►▶→]|[-–—](?=\s))\s*/;

function faces(brief) {
  const [hf, tf] = [brief.brand.fonts[0].family, brief.brand.fonts[1].family];
  const has = (f, w) => (GOOGLE_FONTS[f] ? GOOGLE_FONTS[f].reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a)) : 400);
  /* a text font saved as one single file has no bold of its own: strong text then uses the heading font */
  return { head: (w = 700) => ({ fontFamily: hf, fontWeight: has(hf, w) }), text: (w = 400) => (w >= 600 && !GOOGLE_FONTS[tf] ? { fontFamily: hf, fontWeight: has(hf, w) } : { fontFamily: tf, fontWeight: has(tf, w) }), list: [[hf, 400], [tf, 400], ...[400, 500, 600, 700, 800].flatMap((w) => [[hf, has(hf, w)], [tf, has(tf, w)]])] };
}
const T = (b, role, x, y, size, face, fill, o = {}) => ({ id: uid(), type: "text", role, name: o.name || role, text: o.text ?? b.text.replace(BULLET, "").trim(), x, y, fontSize: size, lineHeight: 1.2, letterSpacing: 0, align: "left", opacity: 1, fill, contentKey: b.id, ...face, ...o });
const S = (role, x, y, w, h, fill, o = {}) => ({ id: uid(), type: "shape", role, name: role, shape: "rect", x: R(x), y: R(y), w: R(w), h: R(h), fill, stroke: "none", strokeWidth: 0, radius: 0, opacity: 1, ...o });

/* the narrowest width that keeps the same number of lines: lines of even length, no lone last word */
function balance(e, max) {
  e.wrapWidth = Math.floor(max); const n = textBox(e).lines.length; if (n < 2) return e;
  let lo = Math.max(max * 0.45, longestWord(e) + 1), hi = max; if (lo >= hi) return e; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; const l = textBox({ ...e, wrapWidth: m }); if (l.lines.length <= n && l.widest <= m + 0.5) hi = m; else lo = m; }
  e.wrapWidth = Math.ceil(hi) + 1; return e;
}
const longestWord = (e) => Math.max(0, ...shown(e).split(/[\s-]+/).map((w) => measure(e, w)));
function put(e, w, align, even) { e.align = align; if (even) balance(e, w); else e.wrapWidth = Math.floor(w); const b = textBox(e); e.x = R(align === "center" ? e.x + (w - b.w) / 2 : align === "right" ? e.x + w - b.w : e.x); return b.h; }

function headline(b, ctx, w, k, align, g) {
  const { u, face } = ctx, sz = SIZE.headline, words = b.text.trim().split(/\s+/).length, caps = b.text === b.text.toUpperCase() && /[A-Z]/.test(b.text);
  const long = words > 7 ? 0.8 : words > 5 ? 0.9 : 1; let size = sz[LEVEL[g.size]] * u * long * k; const min = sz[3] * u, maxLines = words > 8 ? 5 : Math.min(4, Math.max(2, Math.ceil(words * 0.6)));
  const make = (s) => T(b, "headline", 0, 0, R(s), face.head(700), g.ink, { name: "Headline", lineHeight: caps ? 1.06 : 1.1, letterSpacing: +(-s * (caps ? 0.012 : 0.022)).toFixed(2), ...(g.highlight ? { accent: { text: g.highlight, fill: g.accent } } : {}) });
  let e = make(size);
  for (let i = 0; i < 50; i++) { e = make(size); e.wrapWidth = Math.floor(w); if ((longestWord(e) <= w - 2 && textBox(e).lines.length <= maxLines) || size <= min * 0.8) break; size *= 0.965; }
  /* a slightly smaller size that removes a stranded short line reads better */
  const rag = (q) => { const l = textBox({ ...balance({ ...q }, w) }); return l.lines.length < 3 ? 1 : Math.min(...l.widths) / l.widest; };
  if (rag(e) < 0.5) { const n = textBox(e).lines.length; for (let s = size * 0.97; s >= Math.max(min, size * 0.78); s *= 0.97) { const q = make(s); q.wrapWidth = Math.floor(w); if (textBox(q).lines.length < n && longestWord(q) <= w - 2) { e = q; break; } } }
  const h = put(e, w, align, true); return { els: [e], h };
}
function icon(name, x, y, s, colour, o = {}) { return S("icon", x, y, s, s, "none", { shape: "icon", d: ICONS[name] || ICONS.check, stroke: colour, strokeWidth: 1.7, name: "Icon", ...o }); }

function benefits(bs, ctx, w, k, align, g) {
  const { u, face, on } = ctx, sz = SIZE.usp; let size = R(Math.max(sz[3], sz[LEVEL[g.size]] * k) * u), n = bs.length, els = []; let look = g.benefits || (n > 1 ? "ticks" : "plain");
  const ic = (i) => (g.icons && g.icons[i]) || "check"; const text = (b, x, y, tw, al, o = {}) => { const e = T(b, "usp", x, y, size, face.text(600), o.fill || g.ink, { name: "Benefit", lineHeight: 1.25 }); const h = put(e, tw, al, al === "center" || o.even); els.push(e); return { e, h }; };
  const minCol = u * 0.17; let cols = look === "columns" ? n : look === "cards" ? Math.min(n, w / n >= minCol * 1.15 ? n : n === 4 ? 2 : 1) : 1; if (look === "columns" && w / n < minCol) { look = "icons"; cols = 1; }
  if (look === "columns") {
    const gap = R(u * 0.045), cw = (w - gap * (n - 1)) / n, s = R(size * 1.9), al = align === "center" ? "center" : "left"; const hs = [];
    bs.forEach((b, i) => { const x = i * (cw + gap); els.push(icon(ic(i), al === "center" ? x + (cw - s) / 2 : x, 0, s, g.accent)); hs.push(text(b, x, s + R(size * 0.65), cw, al).h); });
    const h = s + R(size * 0.65) + Math.max(...hs); for (let i = 1; i < n; i++) els.push(S("rule", i * (cw + gap) - gap / 2, R(h * 0.08), Math.max(1, R(u * 0.0014)), h * 0.84, g.ink, { opacity: 0.28, name: "Divider" })); return { els, h };
  }
  if (look === "cards") {
    const gap = R(u * 0.016), cw = (w - gap * (cols - 1)) / cols, rows = []; let pad = R(size * 0.8);
    { const room = () => cw - pad * 2 - (g.icons ? R(size * 1.45) + R(size * 0.6) : 0), tall = () => bs.some((b) => { const e = T(b, "usp", 0, 0, size, face.text(600), g.ink, { wrapWidth: room() }); return textBox(e).lines.length > 2 || longestWord(e) > room(); }); while (size > sz[3] * u * 0.95 && tall()) { size--; pad = R(size * 0.8); } }
    const s = g.icons ? R(size * 1.45) : 0;
    bs.forEach((b, i) => { const r = Math.floor(i / cols), x = (i % cols) * (cw + gap) + pad + (s ? s + R(size * 0.6) : 0); const q = text(b, x, 0, cw - pad * 2 - (s ? s + R(size * 0.6) : 0), "left"); (rows[r] ||= []).push({ q, i }); });
    let y = 0; for (const row of rows) { const ch = Math.max(...row.map((c) => c.q.h)) + pad * 1.7; for (const { q, i } of row) { const x = (i % cols) * (cw + gap); q.e.y = R(y + (ch - q.h) / 2); els.unshift(S("card", x, y, cw, ch, "none", { stroke: g.accent, strokeWidth: Math.max(1.5, +(u * 0.0018).toFixed(1)), radius: R(u * 0.012), name: "Benefit card" })); if (s) els.push(icon(ic(i), x + pad, R(y + (ch - s) / 2), s, g.accent)); } y += ch + gap; }
    return { els, h: y - gap };
  }
  let y = 0; const gap = R(size * (look === "lines" ? 0.62 : 0.72)); const badge = look === "icons", s = badge ? R(size * 2.1) : look === "ticks" ? R(size * 1.05) : 0, ind = s ? s + R(size * (badge ? 0.75 : 0.55)) : 0;
  /* a centred list with marks reads as ragged: the list block itself is centred and its rows share one left edge */
  const natural = Math.min(w - ind, Math.max(...bs.map((b) => measure({ ...face.text(600), fontSize: size }, b.text.replace(BULLET, "").trim()))) + 4); const x0 = align === "left" || (!s && align !== "left") ? 0 : align === "center" ? (w - ind - natural) / 2 : w - ind - natural;
  bs.forEach((b, i) => {
    if (look === "lines" && i) { els.push(S("rule", 0, y, w, Math.max(1, R(u * 0.0014)), g.ink, { opacity: 0.3, name: "Divider" })); y += gap; }
    const q = text(b, s ? x0 + ind : 0, y, s ? w - ind - x0 : w, s ? "left" : align); const rh = Math.max(q.h, badge ? s : 0); q.e.y = R(y + (rh - q.h) / 2);
    if (badge) { els.push(S("icon", x0, y + (rh - s) / 2, s, s, g.accent, { shape: "ellipse", name: "Icon ground" })); els.push(icon(ic(i), x0 + s * 0.22, y + (rh - s) / 2 + s * 0.22, R(s * 0.56), on(g.accent), { strokeWidth: 1.9 })); }
    else if (s) els.push(icon("check", x0, q.e.y + (size * 1.25 - s) / 2, s, g.accent, { strokeWidth: 2.6 }));
    y += rh + gap;
  });
  return { els, h: y - gap };
}
/* a figure and its words: the number large, its explanation small. Together they are exactly the approved line */
const FIG = /(?:₹|rs\.?\s*|\$|€|£)\s*\d[\d,.]*\s*(?:lakhs?|lacs?|crores?|cr|k|million|billion)?\*?|\d[\d,.]*\s*%/i;
function figures(bs, ctx, w, k, align, g) {
  const { u, face } = ctx, sz = SIZE.finance, n = bs.length, gap = R(u * 0.04), cw = (w - gap * (n - 1)) / n; let size = Math.max(sz[3], sz[LEVEL[g.size]] * k) * u; const small = R(Math.max(0.021, 0.026 * k) * u);
  const parts = bs.map((b) => { const t = b.text.replace(/^[^\p{L}\p{N}₹$€£]+/u, "").replace(/\s+/g, " ").trim(), m = FIG.exec(t); return m ? { b, pre: t.slice(0, m.index).trim(), fig: m[0].trim(), post: t.slice(m.index + m[0].length).trim() } : { b, pre: "", fig: t, post: "" }; });
  for (let i = 0; i < 40; i++) { if (parts.every((p) => measure({ ...face.head(700), fontSize: size }, p.fig) <= cw) || size <= sz[3] * u) break; size *= 0.96; } size = R(size);
  const els = [], hs = parts.map((p, i) => { let y = 0; const x = i * (cw + gap); for (const [t, big] of [[p.pre, 0], [p.fig, 1], [p.post, 0]]) { if (!t) continue; const e = T(p.b, "finance", x, y, big ? size : small, big ? face.head(700) : face.text(500), big ? g.accent : g.ink, { text: t, name: big ? "Figure" : "Figure label", lineHeight: big ? 1.12 : 1.3 }); y += put(e, cw, align, true); els.push(e); } return y; });
  const h = Math.max(...hs); for (let i = 1; i < n; i++) els.push(S("rule", i * (cw + gap) - gap / 2, h * 0.1, Math.max(1, R(u * 0.0016)), h * 0.8, g.ink, { opacity: 0.35, name: "Divider" })); return { els, h };
}
function button(b, ctx, w, k, align, g) {
  const { u, face, on } = ctx, sz = SIZE.cta; let size = R(Math.max(sz[3], sz[LEVEL[g.size]] * k) * u); const fill = g.buttonColour || g.accent; const caps = b.text === b.text.toUpperCase();
  const mk = () => T(b, "cta", 0, 0, size, face.text(700), on(fill), { name: "Button text", lineHeight: 1.2, letterSpacing: caps ? +(size * 0.03).toFixed(2) : 0 });
  let e = mk(); while (measure(e, e.text) + size * 2.6 > w && size > sz[3] * u) { size--; e = mk(); }
  let tw = measure(e, e.text), two = tw + size * 2.4 > w; if (two) { balance(e, w - size * 2.4); tw = textBox(e).widest; }
  const h = R(textBox(e).h + size * (two ? 1.1 : 1.35)), bw = R(Math.min(w, tw + size * 3.2)), x = align === "center" ? (w - bw) / 2 : align === "right" ? w - bw : 0;
  e.wrapWidth = bw; e.align = "center"; e.x = R(x); e.y = R((h - textBox(e).h) / 2);
  return { els: [S("cta-button", x, 0, bw, h, fill, { radius: g.button === "square" ? 0 : g.button === "soft" ? R(h * 0.2) : R(h / 2), name: "Button" }), e], h, w: bw };
}
function plain(b, ctx, w, k, align, g) {
  const { u, face } = ctx, sz = SIZE[b.kind] || SIZE.support, size = R(Math.max(sz[3], sz[LEVEL[g.size]] * k) * u); const strong = ["offer", "urgency"].includes(b.kind);
  const e = T(b, { subhead: "subheadline", support: "body" }[b.kind] || b.kind, 0, 0, size, strong ? face.head(700) : face.text(b.kind === "subhead" ? 500 : b.kind === "kicker" ? 600 : 400), strong || b.kind === "kicker" ? g.accent : g.ink, { name: { subhead: "Supporting line", support: "Description", kicker: "Kicker", offer: "Offer", urgency: "Urgency line", disclaimer: "Small print" }[b.kind] || "Text", lineHeight: b.kind === "disclaimer" ? 1.35 : strong ? 1.2 : 1.4, letterSpacing: b.kind === "kicker" ? +(size * 0.08).toFixed(2) : 0 });
  const measureW = Math.min(w, size * 25); const dx = align === "center" ? (w - measureW) / 2 : align === "right" ? w - measureW : 0; e.x = dx; const h = put(e, measureW, align, true); return { els: [e], h };
}
/* blocks → parts that are set together (all benefits, all figures) */
function clusters(blocks) { const out = []; for (const b of blocks) { const p = out[out.length - 1]; if (p && (b.kind === "usp" || b.kind === "finance") && p.kind === b.kind) p.bs.push(b); else out.push({ kind: b.kind, bs: [b] }); } return out; }
const setPart = (c, ctx, w, k0, align, g, kh = k0, k = c.kind === "headline" ? kh : k0) => (c.kind === "headline" ? headline(c.bs[0], ctx, w, k, align, g) : c.kind === "usp" ? benefits(c.bs, ctx, w, k, align, g) : c.kind === "finance" ? figures(c.bs, ctx, w, k, align, g) : c.kind === "cta" ? button(c.bs[0], ctx, w, k, align, g) : plain(c.bs[0], ctx, w, k, align, g));
const move = (els, dx, dy) => els.forEach((e) => { e.x = +(e.x + dx).toFixed(1); e.y = +(e.y + dy).toFixed(1); });

function setGroup(g, blocks, ctx, box) {
  const cs = clusters(blocks), across = g.direction === "across" && cs.length > 1; let best = null;
  /* the headline gives way first; supporting text keeps a comfortable size for as long as possible */
  const steps = []; for (let kh = 1; kh >= 0.6; kh -= 0.04) steps.push([kh, Math.max(0.9, kh)]); for (let k = 0.86; k >= 0.6; k -= 0.05) steps.push([0.6 + (k - 0.6) * 0.3, k]);
  for (const [kh, k] of steps) {
    const els = []; let h = 0;
    if (across) {
      const gap = R(ctx.u * 0.045); const ctaW = cs.filter((c) => c.kind === "cta").map((c) => button(c.bs[0], ctx, box.w * 0.45, k, "left", g).w); const rest = cs.filter((c) => c.kind !== "cta"); const free = box.w - ctaW.reduce((a, b) => a + b, 0) - gap * (cs.length - 1); const wt = (c) => (c.kind === "headline" ? 2 : c.kind === "usp" ? Math.min(2.2, 0.9 * c.bs.length) : c.kind === "finance" ? c.bs.length : 1), tot = rest.reduce((a, c) => a + wt(c), 0);
      let x = 0; const parts = cs.map((c) => { const w = c.kind === "cta" ? ctaW.shift() : (free * wt(c)) / tot; const p = setPart(c, ctx, w, k, c.kind === "cta" ? "left" : g.align, g, kh); move(p.els, x, 0); x += w + gap; return p; });
      h = Math.max(...parts.map((p) => p.h)); parts.forEach((p) => { move(p.els, 0, (h - p.h) / 2); els.push(...p.els); });
    } else cs.forEach((c, i) => { if (i) h += R(gapBetween(cs[i - 1].kind, c.kind) * ctx.u * Math.max(0.7, k)); const p = setPart(c, ctx, box.w, k, g.align, g, kh); move(p.els, 0, h); els.push(...p.els); h += p.h; });
    best = { els, h, k }; if (h <= box.h) break;
  }
  move(best.els, box.x, box.y + (best.h > box.h ? 0 : g.valign === "middle" ? (box.h - best.h) / 2 : g.valign === "bottom" ? box.h - best.h : 0));
  return best;
}

/* the crop that keeps faces and subject whole and out from under the words */
export function framePhoto(ph, place, blockers) {
  const iw = ph.w, ih = ph.h, base = { ...place, iw, ih, fit: "cover" }; const seen = (z, c) => ({ x: place.x + (z.x * iw - c.sx) * c.k, y: place.y + (z.y * ih - c.sy) * c.k, w: z.w * iw * c.k, h: z.h * ih * c.k });
  const cost = (z, c, cut, cov) => { const r = seen(z, c), a = Math.max(1, r.w * r.h); return (1 - inter(r, place) / a) * cut + Math.min(1, blockers.reduce((s, b) => s + inter(r, b), 0) / a) * cov; };
  let best = null; const zs = ph.subject || ph.face ? [1, 1.08, 1.18, 1.3, 1.45] : [1];
  for (const zoom of zs) for (let fx = 0; fx <= 1.001; fx += 0.05) for (let fy = 0; fy <= 1.001; fy += 0.05) {
    const e = { ...base, zoom, focusX: fx, focusY: fy }, c = coverCrop(e, iw, ih);
    const v = (ph.face ? cost(ph.face, c, 14, 14) : 0) + (ph.subject ? cost(ph.subject, c, 2.6, 3) : 0) + (zoom - 1) * 0.5 + Math.abs(fx - 0.5) * 0.02 + Math.abs(fy - 0.5) * 0.02;
    if (!best || v < best.v - 1e-6) best = { v, zoom, focusX: +fx.toFixed(3), focusY: +fy.toFixed(3), c };
  }
  const { v, c, ...o } = best; return { ...o, subject: ph.subject ? seen(ph.subject, c) : null, face: ph.face ? seen(ph.face, c) : null };
}
/* where the artwork really is inside a logo file (many files have wide empty margins) */
async function inkOf(src) {
  const img = await loadImg(src), k = Math.min(1, 400 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(2, R(img.naturalWidth * k)), h = Math.max(2, R(img.naturalHeight * k)); const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data;
  const solid = d[3] > 250 && d[(w * h - 1) * 4 + 3] > 250, bg = [d[0], d[1], d[2]]; let x0 = w, y0 = h, x1 = -1, y1 = -1, full = 0; for (let i = 0; i < w * h; i++) { const a = d[i * 4 + 3], ink = solid ? Math.abs(d[i * 4] - bg[0]) + Math.abs(d[i * 4 + 1] - bg[1]) + Math.abs(d[i * 4 + 2] - bg[2]) > 40 : a > 30; if (ink) { full++; const px = i % w, py = (i / w) | 0; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; } }
  return x1 < x0 ? { x: 0, y: 0, w: 1, h: 1 } : { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h, badge: full / ((x1 - x0 + 1) * (y1 - y0 + 1)) > 0.7 };
}

export async function buildDesign({ plan, brief, W, H, photo, logos }) {
  const face = faces(brief); await ensureFonts(face.list);
  const u = unitOf(W, H), min = Math.min(W, H), pal = paletteOf(brief), story = H / W > 1.7; const M = R(min * 0.06), safe = { x: M, y: story ? R(H * 0.115) : M, r: W - M, b: H - (story ? R(H * 0.135) : M) };
  const white = [255, 255, 255], darks = pal.filter((c) => c !== "#ffffff").sort((a, b) => ratio(hexRgb(b), white) - ratio(hexRgb(a), white)), own = darks.find((c) => c !== "#111111") || "#111111";
  /* words on a colour: the brand's own dark, else white, else near-black — whichever truly reads */
  const on = (fill) => { const r = (c) => ratio(hexRgb(c), hexRgb(fill)); return r(own) >= 4.5 ? own : r("#ffffff") >= 4.5 ? "#ffffff" : r("#111111") > r("#ffffff") ? "#111111" : "#ffffff"; };
  const ctx = { u, face, on }, problems = [], notes = []; const px = (b) => ({ x: R(b.x * W), y: R(b.y * H), w: R(b.w * W), h: R(b.h * H) });
  const snap = (r) => { const t = min * 0.022; let { x, y } = r, x2 = r.x + r.w, y2 = r.y + r.h; if (x < t) x = 0; if (y < t) y = 0; if (W - x2 < t) x2 = W; if (H - y2 < t) y2 = H; return { x, y, w: x2 - x, h: y2 - y }; };
  const byId = Object.fromEntries(brief.message.blocks.map((b) => [b.id, b])), short = (g) => g.blocks.join("+");

  /* panels, then the groups on them */
  const panels = plan.panels.map((p) => ({ ...p, r: snap(px(p.place)), kids: [] })); const pp = R(min * 0.048);
  /* things that nearly line up do line up: one shared left edge, one shared right edge */
  const near = min * 0.085, inPanel = (r) => panels.some((p) => p.r.x > safe.x && share(r, p.r) > 0.6), rs = [...plan.groups.map((g) => px(g.place)), ...(plan.logo ? [px(plan.logo.place)] : [])].filter((r) => !inPanel(r)); const ls = [safe.x, ...rs.map((r) => Math.max(safe.x, r.x))], rr = [safe.r, ...rs.map((r) => Math.min(safe.r, r.x + r.w))];
  const edgeL = (x) => Math.min(...ls.filter((v) => Math.abs(v - x) <= near), x), edgeR = (x) => Math.max(...rr.filter((v) => Math.abs(v - x) <= near), x);
  const groups = plan.groups.map((g) => {
    const r = px(g.place); const home = panels.map((p, i) => ({ i, s: share(r, p.r), a: p.r.w * p.r.h })).filter((q) => q.s > 0.6).sort((a, b) => a.a - b.a)[0];
    let x = Math.max(r.x, safe.x), y = Math.max(r.y, safe.y), x2 = Math.min(r.x + r.w, safe.r), y2 = Math.min(r.y + r.h, safe.b);
    if (home) { const q = panels[home.i].r; x = Math.max(x, q.x + pp); x2 = Math.min(x2, q.x + q.w - pp); y = Math.max(y, q.y + R(pp * 0.9)); y2 = Math.min(y2, q.y + q.h - R(pp * 0.9)); }
    /* one left edge: a group that starts almost on the margin starts on it */
    if (!inPanel(r)) { if (g.align !== "right") x = Math.max(home ? panels[home.i].r.x + pp : 0, edgeL(x)); if (g.align !== "left") x2 = edgeR(x2); }
    let box = { x, y, w: Math.max(min * 0.12, x2 - x), h: Math.max(min * 0.03, y2 - y) }; const low = home ? panels[home.i].r.y + panels[home.i].r.h - R(pp * 0.9) : safe.b; const gg = g.valign === "top" && Math.abs(y2 - low) < min * 0.045 && y > H * 0.55 ? { ...g, valign: "bottom" } : g; if (gg !== g) { box.h += low - y2; }
    let set = setGroup(gg, g.blocks.map((id) => byId[id]), ctx, box);
    /* a group that is short of room first uses the free space next to it */
    if (set.k < 0.9 || set.h > box.h) {
      const others = [...plan.groups.filter((o) => o !== g).map((o) => px(o.place)), ...(plan.logo ? [px(plan.logo.place)] : [])].filter((o) => o.x < box.x + box.w && o.x + o.w > box.x), air = R(u * 0.03), mid = box.y + box.h / 2;
      const floor = Math.min(safe.b, ...others.filter((o) => o.y + o.h / 2 > mid).map((o) => o.y - air)), roof = Math.max(safe.y, ...others.filter((o) => o.y + o.h / 2 < mid).map((o) => o.y + o.h + air)); const y0 = Math.min(box.y, Math.max(roof, box.y - box.h * 0.45)), y1 = Math.max(box.y + box.h, Math.min(floor, box.y + box.h * 1.6));
      const more = gg.valign === "bottom" ? { ...box, y: y0, h: box.y + box.h - y0 } : { ...box, h: y1 - box.y }, both = { ...box, y: y0, h: y1 - y0 }; for (const c of [more, both]) { if (c.h <= box.h) continue; const s2 = setGroup(gg, g.blocks.map((id) => byId[id]), ctx, c); if (s2.k > set.k) { set = s2; box = c; } if (set.k >= 0.9 && set.h <= box.h) break; }
    }
    const b = bounds(set.els.map(elBox));
    const out = { g, box, els: set.els, b, over: set.h - box.h, k: set.k, home: home ? home.i : -1 }; if (home) panels[home.i].kids.push(out); return out;
  });
  /* text that needs a little more room than planned takes it from free space before anything is reported */
  for (const q of groups) if (q.over > 1) { const up = q.b.y + q.b.h > safe.b ? safe.b - (q.b.y + q.b.h) : 0; if (up < 0 && q.b.y + up >= safe.y) { move(q.els, 0, up); q.b = bounds(q.els.map(elBox)); } if (q.b.y + q.b.h > safe.b + 2) problems.push(`group ${short(q.g)} does not fit its area; make it at least ${(q.b.h / H + 0.03).toFixed(2)} high or wider`); }
  /* groups one above the other keep a clear gap: the upper one moves up when there is room */
  { const air = R(u * 0.032), col = [...groups].sort((a, b) => b.b.y - a.b.y); const wall = plan.logo ? px(plan.logo.place) : null;
    for (const low of col) for (const up of col) { if (up === low || up.b.y >= low.b.y || up.b.x >= low.b.x + low.b.w || low.b.x >= up.b.x + up.b.w) continue; const gap = low.b.y - (up.b.y + up.b.h); if (gap >= air || gap < -up.b.h * 0.5) continue; const d = air - gap, moved = { ...up.b, y: up.b.y - d - 4, h: up.b.h }; if (moved.y >= safe.y && !groups.some((q) => q !== up && q !== low && inter(q.b, moved) > 0) && !(wall && inter(wall, moved) > 0)) { move(up.els, 0, -d); up.b = bounds(up.els.map(elBox)); } else if (gap < air * 0.4) problems.push(`groups ${short(up.g)} and ${short(low.g)} are too close; leave a clear gap between their areas`); } }
  /* a panel fits what it carries; sides that touch the canvas edge stay there */
  for (const p of panels) if (p.kids.length) { const c = bounds(p.kids.map((q) => q.b)), r = p.r, x2 = r.x + r.w, y2 = r.y + r.h, L = r.x === 0, T0 = r.y === 0, Rr = x2 === W, B = y2 === H; const v = R(pp * 0.95);
    let nx = L ? 0 : Math.min(c.x - pp, r.x), nr = Rr ? W : Math.max(c.x + c.w + pp, x2), ny = T0 ? 0 : B ? Math.min(Math.max(r.y, c.y - v * 1.5), c.y - v) : c.y - v, nb = B ? H : T0 ? Math.max(c.y + c.h + v, Math.min(y2, c.y + c.h + v * 1.6)) : c.y + c.h + v; if (!L && !Rr && c.w + pp * 2 < r.w * 0.8) { if (p.kids.every((q) => q.g.align === "center")) { nx = c.x - pp * 1.6; nr = c.x + c.w + pp * 1.6; } else nr = Math.max(c.x + c.w + pp * 1.3, nx + r.w * 0.72); }
    p.r = { x: Math.max(0, nx), y: Math.max(0, ny), w: Math.min(W, nr) - Math.max(0, nx), h: Math.min(H, nb) - Math.max(0, ny) }; }

  /* logo: the original file, sized by its artwork */
  let logo = null; const file = logos[0];
  if (file && plan.logo) {
    const ink = await inkOf(file.data), r = px(plan.logo.place), ar = (ink.w * file.w) / (ink.h * file.h); let h = Math.min(r.h, r.w / ar); h = clamp(h, min * (ar > 2.5 ? 0.052 : 0.11), min * (ar > 2.5 ? 0.09 : 0.165)); let w = h * ar; if (w > W * 0.36) { w = W * 0.36; h = w / ar; }
    const cx = r.x + r.w / 2, left = cx < W * 0.4, right = cx > W * 0.6; let x = left ? Math.max(safe.x, r.x) : right ? Math.min(safe.r, r.x + r.w) - w : cx - w / 2; if (left) x = edgeL(x); if (right) x = edgeR(x + w) - w; const y = clamp(r.y + (r.h - h) / 2, safe.y, safe.b - h);
    const fw = w / ink.w, fh = h / ink.h; logo = { badge: ink.badge, el: { id: uid(), type: "logo", name: "Logo", src: file.data, iw: file.w, ih: file.h, x: R(x - ink.x * fw), y: R(y - ink.y * fh), w: R(fw), h: R(fh), brandId: brief.brand.id, assetId: file.id }, b: { x, y, w, h } };
  }
  /* photograph */
  let pr = snap(px(plan.photo.place)); /* behind a solid band there is no photograph: it is framed for the part that is seen */
  for (const p of panels) if (p.opacity >= 0.97) { const q = p.r; if (q.x <= pr.x && q.x + q.w >= pr.x + pr.w) { if (q.y <= pr.y && q.y + q.h > pr.y) pr = { ...pr, y: q.y + q.h, h: pr.y + pr.h - q.y - q.h }; else if (q.y + q.h >= pr.y + pr.h && q.y < pr.y + pr.h) pr = { ...pr, h: q.y - pr.y }; } else if (q.y <= pr.y && q.y + q.h >= pr.y + pr.h) { if (q.x <= pr.x && q.x + q.w > pr.x) pr = { ...pr, x: q.x + q.w, w: pr.x + pr.w - q.x - q.w }; else if (q.x + q.w >= pr.x + pr.w && q.x < pr.x + pr.w) pr = { ...pr, w: q.x - pr.x }; } }
  if (pr.w < W * 0.15 || pr.h < H * 0.15) { pr = snap(px(plan.photo.place)); problems.push("panels hide the photograph; make them smaller"); }
  const busy = [...panels.filter((p) => p.opacity > 0.5).map((p) => p.r), ...groups.map((q) => q.b), ...(logo ? [logo.b] : [])]; const fr = framePhoto({ w: photo.w, h: photo.h, subject: plan.photo.subject, face: plan.photo.face }, pr, busy);
  const bleed = pr.x === 0 || pr.y === 0 || pr.x + pr.w === W || pr.y + pr.h === H;
  const pel = { id: uid(), type: "image", role: "photo", name: "Photograph", src: photo.data, iw: photo.w, ih: photo.h, fit: "cover", assetId: photo.assetId, opacity: 1, ...pr, zoom: fr.zoom, focusX: fr.focusX, focusY: fr.focusY, ...(plan.photo.corner === "soft" && !bleed ? { radius: R(min * 0.028) } : {}) };
  /* fades reach a little past the words they carry */
  const fades = plan.fades.map((f) => { const hor = f.side === "left" || f.side === "right"; let len = f.reach * (hor ? pr.w : pr.h); for (const q of groups) if (q.home < 0 && inter(q.b, pr) > 0) { const need = f.side === "left" ? q.b.x + q.b.w - pr.x : f.side === "right" ? pr.x + pr.w - q.b.x : f.side === "top" ? q.b.y + q.b.h - pr.y : pr.y + pr.h - q.b.y; if (need < (hor ? pr.w : pr.h) * 0.72 && len > need * 0.6) len = Math.max(len, need * 1.55); } len = Math.min(len, hor ? pr.w : pr.h);
    const r = f.side === "left" ? { x: pr.x, y: pr.y, w: len, h: pr.h } : f.side === "right" ? { x: pr.x + pr.w - len, y: pr.y, w: len, h: pr.h } : f.side === "top" ? { x: pr.x, y: pr.y, w: pr.w, h: len } : { x: pr.x, y: pr.y + pr.h - len, w: pr.w, h: len };
    return S("fade", r.x, r.y, r.w, r.h, f.colour, { name: "Fade", gradient: { to: f.colour, direction: { left: "right", right: "left", top: "down", bottom: "up" }[f.side], fromOpacity: f.strength, toOpacity: 0 } }); });
  const corner = { square: 0, soft: 0.018, round: 0.04 };
  const pels = panels.map((p) => S("panel", p.r.x, p.r.y, p.r.w, p.r.h, p.colour, { opacity: p.opacity, radius: (p.r.w >= W || p.r.h >= H) ? 0 : R(corner[p.corner] * min), name: "Panel", ...(p.shadow && p.r.w < W ? { shadow: { y: R(min * 0.01), blur: R(min * 0.035), color: "#000000", opacity: 0.24 } } : {}) }));
  const lels = plan.lines.map((l) => { const r0 = px(l.place), r = l.kind === "rule" ? { ...r0, x: edgeL(r0.x) } : r0, t = Math.max(1.5, +(min * 0.002).toFixed(1)); if (l.kind === "frame") return S("frame", clamp(r.x, M * 0.4, W), clamp(r.y, M * 0.4, H), Math.min(r.w, W - M * 0.8), Math.min(r.h, H - M * 0.8), "none", { stroke: l.colour, strokeWidth: t, opacity: 0.7, name: "Frame" }); return r.w >= r.h ? S("rule", r.x, r.y + r.h / 2, r.w, t, l.colour, { name: "Line" }) : S("rule", r.x + r.w / 2, r.y, t, r.h, l.colour, { name: "Line" }); }).filter((e) => e.role === "frame" || ![...groups, ...(logo ? [logo] : [])].some((q) => inter({ x: e.x, y: e.y - 6, w: Math.max(2, e.w), h: Math.max(12, e.h) }, q.b) > 0));
  const doc = { width: W, height: H, background: plan.background, elements: [pel, ...fades, ...pels, ...lels, ...groups.flatMap((q) => q.els), ...(logo ? [logo.el] : [])] };

  /* what the plan got wrong, in its own terms */
  for (let i = 0; i < groups.length; i++) { for (let j = i + 1; j < groups.length; j++) if (share(groups[i].b, groups[j].b) > 0.01 || share(groups[j].b, groups[i].b) > 0.01) problems.push(`groups ${short(groups[i].g)} and ${short(groups[j].g)} overlap; separate their areas`); if (logo && inter(groups[i].b, logo.b) > 0) problems.push(`the logo overlaps group ${short(groups[i].g)}`); if (groups[i].k < 0.8) problems.push(`group ${short(groups[i].g)} has too little room for its text; give it a larger area`); }
  if (fr.face) { const c = busy.reduce((s, b) => s + share(fr.face, b), 0), cut = 1 - share(fr.face, pr); if (c > 0.05) problems.push(`words, logo or a panel cover ${R(c * 100)}% of the faces; move them, or move the photograph`); if (cut > 0.08) problems.push("the photograph's area cuts off a face; give it another shape"); }
  if (fr.subject) { const c = Math.min(1, busy.reduce((s, b) => s + share(fr.subject, b), 0)); if (c > 0.45) problems.push(`the main subject is ${R(c * 100)}% covered; put words and panels over calm areas`); }
  { const seen = pr.w * pr.h - panels.filter((p) => p.opacity > 0.8).reduce((s, p) => s + inter(p.r, pr), 0); if (seen < W * H * 0.26) problems.push("too little of the photograph is visible; make it larger"); }

  await fixContrast(doc, { pal, on, notes, problems, fades });
  if (logo && !logo.badge) { try { /* a badge (a filled mark) carries its own ground */ let v = await logoVisibility(doc, logo.el, 1.7); if (v.total && (v.all < 0.8 || v.weak.length)) { let best = null; for (const c of pal) { const g = S("panel", logo.b.x - logo.b.h * 0.22, logo.b.y - logo.b.h * 0.18, logo.b.w + logo.b.h * 0.44, logo.b.h * 1.36, c, { radius: R(min * 0.014), name: "Logo ground" }); const t = { ...doc, elements: [...doc.elements.slice(0, -1), g, logo.el] }; const q = await logoVisibility(t, logo.el, 1.7); const s = q.all - q.weak.length * 0.15; if (!best || s > best.s + 0.02) best = { s, g }; } doc.elements.splice(-1, 0, best.g); notes.push("The logo got its own ground so all of its artwork is visible."); if (groups.some((q) => inter(q.b, best.g) > 0)) problems.push("the logo's ground is too busy or too similar in colour there; give it a clear corner"); } } catch (_) { notes.push("The logo's visibility couldn't be measured."); } }
  return { doc, problems: [...new Set(problems)], notes };
}

/* contrast measured on the finished picture. Order of repair: a better brand colour, a stronger fade, a new soft fade */
async function behind(doc, els) { const s = Math.min(1, 640 / Math.max(doc.width, doc.height)), c = document.createElement("canvas"); c.width = R(doc.width * s); c.height = R(doc.height * s); const x = c.getContext("2d", { willReadFrequently: true }); await drawDoc(x, { ...doc, elements: doc.elements.filter((e) => e.type !== "text" && e.shape !== "icon" && e.type !== "logo") }, { scale: s });
  return new Map(els.map((e) => [e.id, lineRects(e).flatMap((r) => { const a = clamp(R(r.x * s), 0, c.width - 1), b = clamp(R(r.y * s), 0, c.height - 1), w = clamp(R(r.w * s), 1, c.width - a), h = clamp(R(r.h * s), 1, c.height - b), d = x.getImageData(a, b, w, h).data, out = []; for (let i = 0; i < d.length; i += 4 * Math.max(1, Math.floor(d.length / 1600))) out.push([d[i], d[i + 1], d[i + 2]]); return out; })])); }
const worst = (fill, pxs) => { const q = pxs.map((p) => ratio(hexRgb(fill), p)).sort((a, b) => a - b); return q[Math.floor(q.length * 0.06)] ?? 21; };
async function fixContrast(doc, { pal, notes, problems }) {
  const u = unitOf(doc.width, doc.height); const texts = doc.elements.filter((e) => e.type === "text" && e.role !== "cta"), need = (e) => (e.fontSize >= u * 0.045 ? 3.2 : 4.5);
  for (let turn = 0; turn < 3; turn++) {
    const m = await behind(doc, texts); let bad = [];
    /* one ink per group: texts of one role keep one colour */
    for (const e of texts) { const q = m.get(e.id); if (e.accent && worst(e.accent.fill, q) < 3) { const c = pal.filter((x) => x !== "#ffffff" && x !== "#111111" && worst(x, q) >= 3 && ratio(hexRgb(x), hexRgb(e.fill)) >= 1.9)[0]; if (c) e.accent.fill = c; else delete e.accent; } if (worst(e.fill, q) >= need(e)) continue; const c = pal.map((x) => ({ x, r: worst(x, q) })).sort((a, b) => b.r - a.r)[0]; if (c.r >= need(e)) { e.fill = c.x; notes.push(`“${e.text.slice(0, 24)}” took the brand colour that reads best there.`); } else bad.push(e); }
    if (!bad.length) return;
    if (turn === 2) { problems.push(`text over the photograph can't be read clearly (${[...new Set(bad.map((e) => e.contentKey))].join(", ")}); use a panel, a stronger fade or a calmer area`); return; }
    const b = bounds(bad.map(elBox)), fs = doc.elements.filter((e) => e.role === "fade" && inter(e, b) > 0); if (fs.length) fs.forEach((f) => { f.gradient.fromOpacity = Math.min(0.97, f.gradient.fromOpacity + 0.22); const g = { right: "w", left: "w", down: "h", up: "h" }[f.gradient.direction], lim = g === "w" ? doc.width : doc.height, n = Math.min(lim, R(f[g] * 1.2)); if (f.gradient.direction === "left") f.x -= n - f.w; if (f.gradient.direction === "up") f.y -= n - f.h; f[g] = n; });
    else { const p = doc.elements.find((e) => e.role === "photo"), light = ratio(hexRgb(bad[0].fill), [0, 0, 0]) > ratio(hexRgb(bad[0].fill), [255, 255, 255]); const colour = [...pal].sort((x, y) => (light ? 1 : -1) * (ratio(hexRgb(y), [255, 255, 255]) - ratio(hexRgb(x), [255, 255, 255])))[0]; const d = { left: b.x + b.w - p.x, right: p.x + p.w - b.x, top: b.y + b.h - p.y, bottom: p.y + p.h - b.y }, side = Object.keys(d).sort((x, y) => d[x] / (x === "left" || x === "right" ? p.w : p.h) - d[y] / (y === "left" || y === "right" ? p.w : p.h))[0], hor = side === "left" || side === "right", len = Math.min(hor ? p.w : p.h, d[side] * 1.6);
      doc.elements.splice(doc.elements.indexOf(p) + 1, 0, S("fade", side === "right" ? p.x + p.w - len : p.x, side === "bottom" ? p.y + p.h - len : p.y, hor ? len : p.w, hor ? p.h : len, colour, { name: "Fade", gradient: { to: colour, direction: { left: "right", right: "left", top: "down", bottom: "up" }[side], fromOpacity: 0.8, toOpacity: 0 } })); notes.push("A soft fade was added so the words read clearly on the photograph."); }
  }
}
