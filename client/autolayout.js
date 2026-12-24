/* Deterministic auto-layout engine.
   The AI decides WHAT the creative should feel like (reference analysis, photo brief, design review);
   this engine decides WHERE everything goes. It measures every text block with the real loaded brand
   fonts, allocates canvas space by content length, builds a typography hierarchy, and never drops,
   shortens or rewrites a word. Several composition structures are supported; if content genuinely
   cannot fit at a readable size it says so instead of hiding anything. */
import { uid, closestWeight as cw0, GOOGLE_FONTS } from "./shared.jsx";
/* uploaded brand fonts usually have one real weight: use it, never a browser-faked bold */
const closestWeight = (f, w) => (GOOGLE_FONTS[f] ? cw0(f, w) : 400);
import { textBox, lineRects, ensureFonts, drawDoc, measure, shown, plateRect } from "./layout.jsx";
import { allowedColors, ratio, hexRgb, gridFor, typeUnit } from "./quality.js";
import { normWS, BULLET } from "./content.js";

export const COMPOSITIONS = {
  "split-left": "Text column left, photograph right",
  "split-right": "Photograph left, text column right",
  "photo-top": "Photograph on top, text panel below",
  "photo-bottom": "Text panel on top, photograph below",
  "overlay-bottom": "Full-bleed photograph, text on a gradient at the bottom",
  "card": "Brand-colour poster with an inset photograph",
  "type": "Typographic poster on the brand colour (no photograph)",
  "product-hero": "Product-led: the exact product shown whole on a clean ground",
  "editorial": "Editorial: headline above an inset photograph, details below",
};
export const ENGINE_VERSION = 5; /* 5: reference designs repaired instead of discarded, faces protected, review findings applied */ /* 4 */ /* 4: reference-derived designs (blueprint), kicker, document titles and SUBLINE labels never printed */ /* 3 */ /* 3: subheadline/offer/disclaimer, product-led + editorial, subject-aware candidates */ /* 2: CTA buttons for punctuated CTAs, CTA validation, overlay logo in a corner */

const lumOf = (hex) => { const [r, g, b] = hexRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const R = Math.round;

/* composition order for a canvas shape and amount of copy (a reference choice is put first by the caller) */
export function rankCompositions(W, H, content, preferred, noPhoto, { product = false } = {}) {
  if (noPhoto) return ["type"];
  if (product) {
    const ar0 = H / W; const base = ar0 <= 0.83 ? ["product-hero", "split-left", "split-right", "editorial"] : ["product-hero", "editorial", "split-left", "photo-top", "card"];
    return preferred && COMPOSITIONS[preferred] && preferred !== "type" ? [preferred, ...base.filter((c) => c !== preferred)] : base;
  }
  const ar = H / W; const chars = content.blocks.reduce((n, b) => n + b.text.length, 0);
  let list = ar >= 1.6 ? ["photo-top", "overlay-bottom", "card", "photo-bottom"]
    : ar >= 1.12 ? ["photo-top", "editorial", "card", "split-left", "overlay-bottom", "photo-bottom", "split-right"]
    : ar <= 0.83 ? ["split-left", "split-right", "overlay-bottom", "card"]
    : ["split-left", "photo-top", "editorial", "card", "overlay-bottom", "split-right", "photo-bottom"];
  if (chars > 260) list = list.filter((c) => c !== "overlay-bottom").concat(list.includes("overlay-bottom") ? ["overlay-bottom"] : []);
  if (preferred && ar <= 0.83) preferred = { "photo-top": "split-right", "photo-bottom": "split-left" }[preferred] || preferred;
  if (preferred && ar >= 1.6) preferred = { "split-right": "photo-top", "split-left": "photo-bottom" }[preferred] || preferred;
  if (preferred && COMPOSITIONS[preferred] && preferred !== "type") list = [preferred, ...list.filter((c) => c !== preferred)];
  return list;
}

/* colours from the brand kit only */
export function palette(brand, theme = "dark") {
  const all = allowedColors(brand);
  const brandCols = [brand.primaryColor, brand.secondaryColor, ...(brand.extraColors || [])].map((c) => c.toLowerCase());
  const byLum = brandCols.slice().sort((a, b) => lumOf(a) - lumOf(b));
  /* the brand's own colours for grounds whenever text on them reaches 7:1; neutral black/white only as a fallback */
  const darkest = ratio(hexRgb(byLum[0]), [255, 255, 255]) >= 7 ? byLum[0] : "#111111";
  const lightest = ratio(hexRgb(byLum[byLum.length - 1]), hexRgb("#111111")) >= 7 ? byLum[byLum.length - 1] : "#ffffff";
  const panel = theme === "light" ? lightest : darkest;
  const text = theme === "light" ? (ratio(hexRgb(darkest), hexRgb(panel)) >= 7 ? darkest : "#111111") : "#ffffff";
  const best = (bg, list, min) => list.map((c) => [c, ratio(hexRgb(c), hexRgb(bg))]).filter(([, r]) => r >= min).sort((a, b) => b[1] - a[1])[0];
  /* accent: the brand's secondary colour when it reads on the panel, else another brand colour */
  const accentPick = [brand.secondaryColor.toLowerCase(), ...brandCols].find((c) => c !== panel && ratio(hexRgb(c), hexRgb(panel)) >= 4.5) || text;
  /* CTA button: the brand's secondary colour first, then the other approved colours; it must stand out from the
     panel and carry a text colour with at least 4.5:1 contrast (brand's darkest colour preferred over black/white) */
  const ctaCands = [brand.secondaryColor.toLowerCase(), ...(brand.extraColors || []).map((c) => c.toLowerCase()), brand.primaryColor.toLowerCase()].filter((c, i, a) => a.indexOf(c) === i);
  let cta = null, ctaText = null;
  for (const c of ctaCands) {
    if (c === panel || ratio(hexRgb(c), hexRgb(panel)) < 1.5) continue;
    const t = [darkest, ...brandCols, "#ffffff", "#111111"].filter((x, i, a) => x !== c && a.indexOf(x) === i).find((x) => ratio(hexRgb(x), hexRgb(c)) >= 4.5);
    if (t) { cta = c; ctaText = t; break; }
  }
  if (!cta) { cta = text; ctaText = panel; } /* last resort: an inverted button in the panel's own colours */
  return { panel, text, accent: accentPick, cta, ctaText, darkest, lightest, all };
}

/* ---------- typography ---------- */
function roleStyle(kind, brand, size) {
  const head = brand.primaryFont, body = brand.secondaryFont || brand.primaryFont;
  switch (kind) {
    case "headline": return { fontFamily: head, fontWeight: closestWeight(head, 800), fontSize: size, lineHeight: 1.0, letterSpacing: 0 };
    case "subhead": return { fontFamily: body, fontWeight: closestWeight(body, 500), fontSize: size, lineHeight: 1.25, letterSpacing: 0 };
    case "offer": return { fontFamily: body, fontWeight: closestWeight(body, 700), fontSize: size, lineHeight: 1.2, letterSpacing: 0 };
    case "urgency": return { fontFamily: body, fontWeight: closestWeight(body, 700), fontSize: size, lineHeight: 1.2, letterSpacing: R(size * 0.03) };
    case "disclaimer": return { fontFamily: body, fontWeight: closestWeight(body, 400), fontSize: size, lineHeight: 1.3, letterSpacing: 0 };
    case "finance": return { fontFamily: body, fontWeight: closestWeight(body, 600), fontSize: size, lineHeight: 1.25, letterSpacing: 0 };
    case "usp": return { fontFamily: body, fontWeight: closestWeight(body, 500), fontSize: size, lineHeight: 1.25, letterSpacing: 0 };
    case "kicker": return { fontFamily: body, fontWeight: closestWeight(body, 600), fontSize: size, lineHeight: 1.2, letterSpacing: R(size * 0.06) };
    case "label": return { fontFamily: body, fontWeight: closestWeight(body, 600), fontSize: size, lineHeight: 1.2, letterSpacing: R(size * 0.12) };
    case "cta": return { fontFamily: body, fontWeight: closestWeight(body, 700), fontSize: size, lineHeight: 1.1, letterSpacing: R(size * 0.04) };
    default: return { fontFamily: body, fontWeight: closestWeight(body, 400), fontSize: size, lineHeight: 1.3, letterSpacing: 0 };
  }
}
/* never split a word across lines: shrink the text until its longest word fits the column */
/* a line may break after a hyphen ("Company-" / "Operated"), never inside a word */
const longestWord = (e) => Math.max(0, ...shown(e).split(/\s+|(?<=-)(?=\S)/).filter(Boolean).map((w) => measure(e, w)));
function fitWords(e, minSize) {
  if (!e.wrapWidth) return;
  let guard = 0;
  while (longestWord(e) > e.wrapWidth && e.fontSize > minSize && guard++ < 40) e.fontSize = Math.max(minSize, Math.floor(e.fontSize * 0.94));
}
/* balanced wrapping for display lines: same number of lines, but no lonely short word on a line */
function balance(e) {
  if (!e.wrapWidth) return;
  const n = textBox(e).lines.length; if (n < 2) return;
  const full = e.wrapWidth; let lo = Math.max(longestWord(e), full * 0.5), hi = full;
  for (let k = 0; k < 12; k++) { const mid = (lo + hi) / 2; e.wrapWidth = mid; if (textBox(e).lines.length <= n) hi = mid; else lo = mid; }
  e.wrapWidth = Math.ceil(hi) + 1;
  if (e.align === "center") e.x = R(e.x + (full - e.wrapWidth) / 2); else if (e.align === "right") e.x = R(e.x + (full - e.wrapWidth));
}
/* sizes at scale s (1 = generous, 0 = smallest readable) */
function sizesAt(s, W, H) {
  const u = typeUnit(W, H); const floor = gridFor(W, H).minText;
  const lerp = (a, b) => R(b + (a - b) * s);
  /* generous but never oversized: extra space becomes breathing room, not bigger type */
  const body = Math.max(floor, lerp(u * 0.036, u * 0.025));
  return { headline: Math.max(R(body * 1.9), lerp(u * 0.125, u * 0.06)), subhead: Math.max(floor, R(body * 1.22)), kicker: Math.max(floor, R(body * 0.95)), support: body, usp: Math.max(floor, R(body * 1.0)), finance: Math.max(floor, R(body * 1.08)), offer: Math.max(floor, R(body * 1.18)), urgency: Math.max(floor, R(body * 1.08)), cta: Math.max(floor, R(body * 1.0)), label: Math.max(floor, R(body * 0.72)), disclaimer: Math.max(floor, R(body * 0.72)) };
}
const fontsFor = (brand) => [brand.primaryFont, brand.secondaryFont].filter(Boolean).flatMap((f) => [300, 400, 500, 600, 700, 800].map((w) => [f, closestWeight(f, w)]));

/* ---------- stacking a column of content into a rectangle ---------- */
function buildStack({ content, brand, col, sizes, align, pal, logo, brandId, allowTwoCol }) {
  const items = []; const { x, w } = col; let y = 0;
  const b = sizes.support;
  const gap = { afterLogo: R(b * 1.3), afterHeadline: R(sizes.headline * 0.3 + b * 0.5), section: R(b * 1.05), item: R(b * 0.5), beforeCta: R(b * 1.3) };
  const T = (kind, text, extra = {}) => ({ id: uid(), type: "text", role: { support: "body", subhead: "subheadline" }[kind] || kind, name: { headline: "Headline", subhead: "Subheadline", support: "Supporting copy", usp: "USP", finance: "Financial highlight", offer: "Offer", urgency: "Urgency line", cta: "CTA", label: "Label", kicker: "Kicker", disclaimer: "Disclaimer" }[kind] || "Text", text, ...roleStyle(kind, brand, sizes[kind] || b), fill: kind === "kicker" ? pal.accent : pal.text, align, x, y: 0, wrapWidth: w, brandId, ...extra });
  if (logo) {
    const inkH = Math.max(0.35, Math.min(1, (logo.ink && logo.ink.h) || 1)), inkW = Math.max(0.35, Math.min(1, (logo.ink && logo.ink.w) || 1));
    const lh = R(Math.min(Math.min(col.W, col.H) * 0.13, Math.max(sizes.headline * 0.95, b * 3.2)) / inkH);
    let lw = R(lh * (logo.w / logo.h)); let lh2 = lh; if (lw * inkW > w * 0.45) { lw = R((w * 0.45) / inkW); lh2 = R(lw / (logo.w / logo.h)); }
    const lx = align === "center" ? R(x + (w - lw) / 2) : align === "right" ? R(x + w - lw) : x;
    items.push({ el: { id: uid(), type: "logo", brandLogo: true, brandId, name: `${brand.name} logo`, src: logo.data, iw: logo.w, ih: logo.h, x: lx, y: 0, w: lw, h: lh2, lockRatio: true }, h: lh2, gapAfter: gap.afterLogo });
  }
  const blocks = content.blocks; let prevKind = null;
  const listKinds = (k) => k === "usp" || k === "finance";
  const listCount = blocks.filter((k) => listKinds(k.kind)).length;
  const gut = R(b * 1.6); const twoCol = !!allowTwoCol && w >= 700 && listCount >= 4;
  const half = R((w - gut) / 2);
  blocks.forEach((bk, i) => {
    if (bk.kind === "cta" || bk.kind === "disclaimer") return;
    const next = blocks[i + 1]; const sameNext = next && next.kind === bk.kind && next.kind !== "headline";
    if (bk.kind === "usp" && content.showLabels && bk.label) {
      const le = T("label", bk.label, { fill: pal.accent, caps: false, contentKey: "label:" + bk.label });
      items.push({ el: le, h: textBox(le).h, gapAfter: R(b * 0.2) });
    }
    let indent = 0; const extra = [];
    if ((bk.kind === "usp") && align !== "center" && !BULLET.test(bk.text)) {
      const d = R(b * 0.42); indent = R(b * 1.05);
      extra.push({ id: uid(), type: "shape", shape: "rect", role: "rule", name: "USP marker", x: align === "right" ? x + w - d : x, y: 0, w: d, h: d, fill: pal.accent, opacity: 1, radius: 0, stroke: pal.accent, strokeWidth: 0, lockRatio: false, brandId, _dy: R(sizes.usp * 1.25 * 0.5 - d / 2) });
    }
    const cw = twoCol && listKinds(bk.kind) ? half : w;
    const el = T(bk.kind, bk.text, { contentKey: bk.kind + ":" + i, wrapWidth: cw - indent, ...(indent ? { x: align === "right" ? x : x + indent } : {}) });
    if (bk.kind === "headline" && (/\n/.test(bk.text) || bk.text.trim().split(/\s+/).length <= 3)) {
      /* keep the writer's own headline line breaks: shrink (within the hierarchy) before breaking a line */
      const probe = { ...el, wrapWidth: 0 }; const widest = textBox(probe).widest;
      if (widest > el.wrapWidth) { const fit = Math.floor(el.fontSize * (el.wrapWidth / widest) * 0.98); el.fontSize = Math.max(R(b * 1.6), fit); }
    }
    if (twoCol && listKinds(bk.kind)) extra.forEach((q) => { q._col = true; });
    if (bk.kind === "finance" || bk.kind === "offer" || bk.kind === "urgency") el.fill = pal.accent;
    fitWords(el, bk.kind === "headline" ? Math.max(sizes.support + 4, R(sizes.support * 1.4)) : sizes.label);
    if ((bk.kind === "headline" || bk.kind === "subhead") && !/\n/.test(bk.text)) {
      /* no line that is just one short word ("a", "of", "&"): shrink a little until it joins a neighbour */
      const lonely = () => textBox(el).lines.slice(0, -1).some((l) => l.trim().split(/\s+/).length === 1 && l.trim().length <= 3);
      const minH = bk.kind === "headline" ? Math.max(sizes.support + 4, R(sizes.support * 1.4)) : sizes.label;
      let g2 = 0; while (lonely() && el.fontSize > minH && g2++ < 20) el.fontSize = Math.max(minH, Math.floor(el.fontSize * 0.96));
      balance(el);
    }
    const h = textBox(el).h;
    const gapAfter = bk.kind === "headline" ? gap.afterHeadline : sameNext ? gap.item : gap.section;
    items.push({ el, h, gapAfter, extra, list: twoCol && listKinds(bk.kind) });
    prevKind = bk.kind;
  });
  /* pair list items into rows of two columns (same y, right column offset) */
  if (twoCol) {
    const out = [];
    for (let k = 0; k < items.length; k++) {
      const a = items[k], b2 = items[k + 1];
      if (a.list && b2 && b2.list) {
        const dx = half + gut;
        const shiftEl = (e) => ({ ...e, x: e.x + dx });
        out.push({ el: a.el, h: Math.max(a.h, b2.h), gapAfter: b2.gapAfter, extra: [...(a.extra || []), shiftEl(b2.el), ...(b2.extra || []).map(shiftEl)] });
        k++;
      } else out.push(a);
    }
    items.length = 0; items.push(...out);
  }
  const ctaB = blocks.find((k) => k.kind === "cta");
  if (ctaB) {
    const te = T("cta", ctaB.text, { fill: pal.ctaText, align: "center", contentKey: "cta:" + blocks.indexOf(ctaB) });
    te.wrapWidth = 0; let tb = textBox(te);
    const floorSize = sizes.label;
    if (tb.widest + te.fontSize * 2.3 > w) { te.fontSize = Math.max(floorSize, Math.floor(te.fontSize * (w / (tb.widest + te.fontSize * 2.3)))); te.letterSpacing = R(te.fontSize * 0.04); tb = textBox(te); }
    const padX = R(te.fontSize * 1.15), padY = R(te.fontSize * 0.6);
    const minH = Math.max(R(Math.min(col.W, col.H) * 0.045), R(te.fontSize * 1.9));
    const bw = Math.min(w, Math.max(Math.ceil(tb.widest) + padX * 2 + 4, R(minH * 2.6)));
    te.wrapWidth = bw - padX * 2; /* wraps inside the button if the wording is long; never outside it */
    const tb2 = textBox(te); const bh = Math.max(minH, R(tb2.h + padY * 2));
    const bx = align === "center" ? R(x + (w - bw) / 2) : align === "right" ? R(x + w - bw) : x;
    te.x = bx + padX; te.align = "center";
    const ctaPadY = R((bh - tb2.h) / 2);
    const btn = { id: uid(), type: "shape", shape: "rect", role: "cta-button", name: "CTA button", x: bx, y: 0, w: bw, h: bh, fill: pal.cta, opacity: 1, radius: R(bh / 2), stroke: pal.cta, strokeWidth: 0, lockRatio: false, brandId };
    items.push({ el: btn, h: bh, gapAfter: 0, cta: te, ctaPadY, beforeGap: gap.beforeCta });
  }
  /* small print goes last, under the call to action */
  blocks.forEach((bk, i) => {
    if (bk.kind !== "disclaimer") return;
    const el = T("disclaimer", bk.text, { contentKey: "disclaimer:" + i });
    items.push({ el, h: textBox(el).h, gapAfter: R(b * 0.4), beforeGap: R(b * 1.1) });
  });
  /* total height */
  let total = 0; items.forEach((it, i) => { if (it.beforeGap && i) total += it.beforeGap - (items[i - 1].gapAfter || 0); total += it.h + (i < items.length - 1 ? it.gapAfter : 0); });
  return { items, total };
}

/* place a stack inside region (vertical rhythm: extra space goes to the gaps, then centring) */
function placeStack(stack, region, valign = "center") {
  const { items } = stack; const els = [];
  const n = items.length; const slack = region.h - stack.total;
  const gapsN = Math.max(1, n - 1); const extraGap = slack > 0 ? Math.min(slack * 0.5 / gapsN, region.h * 0.035) : 0;
  const used = stack.total + extraGap * gapsN;
  let y = valign === "top" ? region.y : valign === "bottom" ? region.y + region.h - used : region.y + Math.max(0, (region.h - used) / 2);
  items.forEach((it, i) => {
    if (it.beforeGap && i) y += it.beforeGap - (items[i - 1].gapAfter || 0);
    it.el.y = R(y); els.push(it.el);
    (it.extra || []).forEach((x) => { const { _dy, ...rest } = x; els.push({ ...rest, y: R(y + (_dy || 0)) }); });
    if (it.cta) { it.cta.y = R(y + it.ctaPadY); els.push(it.cta); }
    y += it.h + (i < n - 1 ? it.gapAfter + extraGap : 0);
  });
  return els;
}

/* fit: the largest scale whose stack fits the region (never below the readable minimum) */
function fitStack(args, region) {
  /* one column first; two columns for USPs/financials only when one column would be cramped */
  const one = fitStack1({ ...args, allowTwoCol: false }, region);
  if (one.fits && one.s >= 0.45) return one;
  const two = fitStack1({ ...args, allowTwoCol: true }, region);
  return (two.fits && !one.fits) || (two.fits === one.fits && two.s > one.s + 0.08) ? two : one;
}
function fitStack1(args, region) {
  let lo = 0, hi = 1, best = null;
  const at = (s) => buildStack({ ...args, sizes: sizesAt(s, args.W, args.H), col: { x: region.x, w: region.w, W: args.W, H: args.H } });
  const top = at(1); if (top.total <= region.h) return { stack: top, s: 1, fits: true };
  for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; const st = at(mid); if (st.total <= region.h) { best = { stack: st, s: mid }; lo = mid; } else hi = mid; }
  if (best) return { ...best, fits: true };
  const min = at(0); return { stack: min, s: 0, fits: min.total <= region.h };
}

/* ---------- compositions ---------- */
export async function layoutCreative({ W, H, brand, content, logo, photo, composition = "photo-top", align, theme = "dark", photoFocus }) {
  if (composition === "product-hero" || composition === "editorial") theme = composition === "product-hero" ? "light" : theme;
  await ensureFonts(fontsFor(brand));
  /* load the exact glyphs that will be measured (₹, accents, emoji fall in other font subsets) */
  const sample = content.blocks.map((b) => b.text).join(" ");
  await Promise.race([Promise.all(fontsFor(brand).map(([f, w]) => document.fonts.load(`${w} 40px "${f}"`, sample).catch(() => {}))), new Promise((r) => setTimeout(r, 4000))]);
  const g = gridFor(W, H); const m = Math.max(g.m, R(Math.min(W, H) * 0.07));
  const pal = palette(brand, theme); const brandId = brand.id;
  const overlayComp = composition === "overlay-bottom";
  const args = { content, brand, pal, logo: overlayComp ? null : logo, brandId, W, H };
  const photoEl = (r) => photo && photo.data
    ? { id: uid(), type: "image", role: "photo", name: photo.product ? "Product image" : "Generated visual", src: photo.data, assetId: photo.assetId, iw: photo.w, ih: photo.h, x: r.x, y: r.y, w: r.w, h: r.h, fit: r.contain ? "contain" : "cover", focusX: (photoFocus && photoFocus.x) ?? 0.5, focusY: (photoFocus && photoFocus.y) ?? 0.5, zoom: 1, lockRatio: false, opacity: 1, radius: r.radius || 0, brandId }
    : { id: uid(), type: "image", role: "photo", placeholder: true, src: "", name: "Photo placeholder", x: r.x, y: r.y, w: r.w, h: r.h, fit: "cover", lockRatio: false, radius: r.radius || 0, brandId };
  const field = (r, fill, name = "Colour field") => ({ id: uid(), type: "shape", shape: "rect", role: "field", name, x: R(r.x), y: R(r.y), w: R(r.w), h: R(r.h), fill, opacity: 1, radius: 0, stroke: fill, strokeWidth: 0, lockRatio: false, brandId });
  let best = null;
  const tryLayout = (spec) => {
    const a = { ...args, align: spec.align };
    const fit = fitStack(a, spec.text);
    /* readable text first (up to a comfortable size), then the biggest photograph */
    const head = fit.stack.items.find((it) => it.el.role === "headline"); const body = fit.stack.items.find((it) => it.el.role === "subheadline" || it.el.role === "body" || it.el.role === "usp" || it.el.role === "finance");
    const hier = head && body ? head.el.fontSize / body.el.fontSize : 2.6;
    const score = (fit.fits ? 1 : 0) * 10 + Math.min(fit.s, 0.55) * 10 + (spec.photoShare || 0) * 3 + Math.min(hier, 2.6) * 2.5;
    if (!best || score > best.score) best = { ...spec, fit, score };
  };
  const al = align || (composition === "card" || composition === "photo-top" || composition === "photo-bottom" ? "left" : "left");
  if (composition === "split-left" || composition === "split-right") {
    for (const f of [0.46, 0.5, 0.54, 0.58, 0.62]) {
      const tw = R(W * f); const tx = composition === "split-left" ? 0 : W - tw;
      tryLayout({ align: al, photo: { x: composition === "split-left" ? tw : 0, y: 0, w: W - tw, h: H }, panel: { x: tx, y: 0, w: tw, h: H }, text: { x: tx + m, y: m, w: tw - 2 * m, h: H - 2 * m }, photoShare: 1 - f });
    }
  } else if (composition === "photo-top" || composition === "photo-bottom") {
    for (const p of [0.52, 0.46, 0.42, 0.38, 0.34, 0.3]) {
      const ph = R(H * p); const top = composition === "photo-top";
      tryLayout({ align: al, photo: { x: 0, y: top ? 0 : H - ph, w: W, h: ph }, panel: { x: 0, y: top ? ph : 0, w: W, h: H - ph }, text: { x: m, y: top ? ph + R(m * 0.8) : m, w: W - 2 * m, h: H - ph - R(m * 1.8) }, photoShare: p });
    }
  } else if (composition === "overlay-bottom") {
    for (const t of [0.5, 0.56, 0.62, 0.68]) {
      const th = R(H * t);
      const tw = W / H > 1.2 ? R(W * 0.58) : W - 2 * m;
      tryLayout({ align: al, photo: { x: 0, y: 0, w: W, h: H }, scrim: { x: 0, y: H - th - R(H * 0.14), w: W, h: th + R(H * 0.14) }, text: { x: m, y: H - th, w: tw, h: th - m }, photoShare: 1 - t * 0.6, overlay: true });
    }
  } else if (composition === "product-hero") {
    const land = W / H > 1.2;
    for (const p of land ? [0.5, 0.46, 0.42] : [0.52, 0.46, 0.4, 0.34]) {
      if (land) { const pw = R(W * p); tryLayout({ align: al, background: true, photo: { x: m, y: m, w: pw - m, h: H - 2 * m, contain: true }, text: { x: pw + m, y: m, w: W - pw - 2 * m, h: H - 2 * m }, photoShare: p }); }
      else { const ph = R(H * p); tryLayout({ align: al, background: true, photo: { x: m, y: m, w: W - 2 * m, h: ph - m, contain: true }, text: { x: m, y: ph + R(m * 0.6), w: W - 2 * m, h: H - ph - R(m * 1.6) }, photoShare: p }); }
    }
  } else if (composition === "editorial") {
    { const ed = layoutEditorial({ W, H, brand, content, logo, photo, photoEl, field, pal, m, al, theme, brandId }); await ensureLogoVisible(ed.doc, brand); return ed; }
  } else if (composition === "type") {
    tryLayout({ align: al, background: true, text: { x: m, y: m, w: W - 2 * m, h: H - 2 * m }, photoShare: 0, noPhoto: true });
  } else { /* card */
    for (const p of [0.48, 0.42, 0.38, 0.34, 0.3]) {
      const ph = R(H * p);
      tryLayout({ align: al, background: true, photo: { x: m, y: m, w: W - 2 * m, h: ph, radius: R(Math.min(W, H) * 0.025) }, text: { x: m, y: m + ph + R(m * 0.9), w: W - 2 * m, h: H - ph - R(m * 2.9) }, photoShare: p * 0.85 });
    }
  }
  /* assemble the layers: background → photo → scrim/panel → logo/text (text always on top) */
  const els = [];
  const bgFill = pal.panel;
  if (best.background || best.panel) els.push(field({ x: 0, y: 0, w: W, h: H }, bgFill, "Background"));
  if (!best.noPhoto) els.push(photoEl(best.photo));
  if (best.panel && !best.background) els.push(field(best.panel, pal.panel, "Text panel"));
  if (best.scrim) els.push({ id: uid(), type: "shape", shape: "rect", role: "scrim", name: "Scrim", x: best.scrim.x, y: best.scrim.y, w: best.scrim.w, h: best.scrim.h, fill: pal.darkest, gradient: { to: pal.darkest, direction: "down", fromOpacity: 0, toOpacity: 0.94 }, opacity: 1, radius: 0, stroke: pal.darkest, strokeWidth: 0, lockRatio: false, brandId });
  const placed = placeStack(best.fit.stack, best.text, best.overlay ? "bottom" : "center");
  const shapes = placed.filter((e) => e.type !== "text"), texts = placed.filter((e) => e.type === "text");
  if (overlayComp && logo) {
    /* the logo sits on the photo: a soft brand-dark fade at the top keeps it readable (transparent logos included) */
    els.splice(els.findIndex((e) => e.role === "scrim") + 1 || els.length, 0, { id: uid(), type: "shape", shape: "rect", role: "scrim", name: "Top fade", x: 0, y: 0, w: W, h: R(H * 0.24), fill: pal.darkest, gradient: { to: pal.darkest, direction: "up", fromOpacity: 0, toOpacity: 0.75 }, opacity: 1, radius: 0, stroke: pal.darkest, strokeWidth: 0, lockRatio: false, brandId });
    const inkH = Math.max(0.35, Math.min(1, (logo.ink && logo.ink.h) || 1));
    const lh = R((typeUnit(W, H) * 0.11) / inkH); let lw = R(lh * (logo.w / logo.h)); let lh2 = lh; if (lw > W * 0.42) { lw = R(W * 0.42); lh2 = R(lw / (logo.w / logo.h)); }
    shapes.push({ id: uid(), type: "logo", brandLogo: true, brandId, name: `${brand.name} logo`, src: logo.data, iw: logo.w, ih: logo.h, x: best.align === "center" ? R((W - lw) / 2) : m, y: m, w: lw, h: lh2, lockRatio: true });
  }
  els.push(...shapes, ...texts);
  if (best.overlay) texts.forEach((t) => { if (t.role !== "cta") t.fill = "#ffffff"; });
  const doc = { width: W, height: H, background: bgFill, elements: els, engine: { version: ENGINE_VERSION, composition, align: best.align, theme, scale: R(best.fit.s * 100) / 100, content } };
  const notes = [];
  if (!best.fit.fits) notes.push(`All of the copy can't fit in ${W}×${H} at a readable size with the "${COMPOSITIONS[composition]}" structure.`);
  await ensureLogoVisible(doc, brand);
  return { doc, fits: best.fit.fits, scale: best.fit.s, composition, notes };
}

/* editorial: logo + headline + subheadline on top, an inset photograph, the rest and the CTA below — one shared type scale */
function layoutEditorial({ W, H, brand, content, logo, photo, photoEl, field, pal, m, al, theme, brandId }) {
  const topKinds = new Set(["kicker", "headline", "subhead"]);
  const topC = { ...content, blocks: content.blocks.filter((b) => topKinds.has(b.kind)) };
  const botC = { ...content, blocks: content.blocks.filter((b) => !topKinds.has(b.kind)) };
  const base = { brand, pal, brandId, W, H, align: al };
  let best = null;
  for (const p of [0.4, 0.36, 0.32, 0.28, 0.24]) {
    const ph = R(H * p);
    const build = (s, twoCol) => {
      const sizes = sizesAt(s, W, H);
      const top = buildStack({ ...base, content: topC, logo, sizes, col: { x: m, w: W - 2 * m, W, H } });
      const bot = buildStack({ ...base, content: botC, logo: null, sizes, allowTwoCol: twoCol, col: { x: m, w: W - 2 * m, W, H } });
      return { top, bot };
    };
    const avail = H - ph - 2 * m - R(m * 1.2);
    const ok = (st) => st.top.total + st.bot.total <= avail;
    let lo = 0, hi = 1, got = null, twoCol = false;
    for (const tc of [false, true]) {
      lo = 0; hi = 1; let g2 = null;
      if (ok(build(1, tc))) g2 = { st: build(1, tc), s: 1 };
      else for (let k = 0; k < 12; k++) { const mid = (lo + hi) / 2; const st = build(mid, tc); if (ok(st)) { g2 = { st, s: mid }; lo = mid; } else hi = mid; }
      if (g2 && (!got || g2.s > got.s + 0.08)) { got = g2; twoCol = tc; }
      if (got && got.s >= 0.45) break;
    }
    const fits = !!got; if (!got) got = { st: build(0, true), s: 0 };
    const score = (fits ? 10 : 0) + Math.min(got.s, 0.55) * 10 + p * 3;
    if (!best || score > best.score) best = { p, ph, got, fits, score, avail };
  }
  const { ph, got } = best;
  const topH = got.st.top.total, botH = got.st.bot.total;
  const gap = Math.max(0, R((best.avail - topH - botH) / 4));
  const yTop = m + gap * 0.5, yPhoto = R(yTop + topH + R(m * 0.6) + gap);
  const els = [field({ x: 0, y: 0, w: W, h: H }, pal.panel, "Background")];
  els.push(photoEl({ x: m, y: yPhoto, w: W - 2 * m, h: ph, radius: R(Math.min(W, H) * 0.02) }));
  const topEls = placeStack(got.st.top, { x: m, y: yTop, w: W - 2 * m, h: topH }, "top");
  const botEls = placeStack(got.st.bot, { x: m, y: yPhoto + ph + R(m * 0.6) + gap, w: W - 2 * m, h: botH }, "top");
  const placed = [...topEls, ...botEls];
  els.push(...placed.filter((e) => e.type !== "text"), ...placed.filter((e) => e.type === "text"));
  const doc = { width: W, height: H, background: pal.panel, elements: els, engine: { version: ENGINE_VERSION, composition: "editorial", align: al, theme, scale: R(got.s * 100) / 100, content } };
  return { doc, fits: best.fits, scale: got.s, composition: "editorial", notes: best.fits ? [] : [`All of the copy can't fit in ${W}×${H} at a readable size with the "${COMPOSITIONS.editorial}" structure.`] };
}

/* how much of a logo file is actual mark (not transparent or white padding), as fractions of width/height */
const inkCache = new Map();
/* how much of the logo's ink stands out from what is really behind it (its own backing plate included), in 8 vertical
   slices so a bright icon can't hide an invisible wordmark next to it; also the ink's average colour */
export async function logoVisibility(doc, l, need = 1.45) {
  const s2 = Math.min(1, 240 / Math.max(l.w, l.h)); const cw = Math.max(4, R(l.w * s2)), ch = Math.max(4, R(l.h * s2));
  const ca = document.createElement("canvas"); ca.width = cw; ca.height = ch; const ga = ca.getContext("2d", { willReadFrequently: true });
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = l.src; });
  /* the artwork drawn as it is placed ("meet": centred inside its box) */
  const k = Math.min(cw / img.naturalWidth, ch / img.naturalHeight); ga.drawImage(img, (cw - img.naturalWidth * k) / 2, (ch - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k); const lp = ga.getImageData(0, 0, cw, ch).data;
  const cb = document.createElement("canvas"); cb.width = cw; cb.height = ch; const gb = cb.getContext("2d", { willReadFrequently: true });
  gb.translate(-l.x * s2, -l.y * s2); await drawDoc(gb, { ...doc, elements: [...doc.elements.slice(0, doc.elements.indexOf(l)), ...(l.plate ? [(() => { const q = plateRect(l); return { id: "plate", type: "shape", shape: "rect", x: q.x, y: q.y, w: q.w, h: q.h, radius: q.r, fill: l.plate.fill, opacity: (l.opacity ?? 1) * (l.plate.opacity ?? 1), strokeWidth: 0 }; })()] : [])] }, { scale: s2 });
  const bp = gb.getImageData(0, 0, cw, ch).data;
  /* measured in a 6×3 grid of cells: a bright icon must not hide an invisible wordmark beside or below it */
  const NC = 6, NR = 3, NB = NC * NR; const good = new Array(NB).fill(0), inkN = new Array(NB).fill(0); let total = 0; const ink = [0, 0, 0];
  for (let i = 0; i < lp.length; i += 4) {
    const a = lp[i + 3] / 255; if (a < 0.5) continue;
    if (lp[i] > 240 && lp[i + 1] > 240 && lp[i + 2] > 240 && a > 0.98 && bp[i] > 200 && bp[i + 1] > 200 && bp[i + 2] > 200) continue; /* a white logo box on a light ground is not ink */
    const fg = [lp[i] * a + bp[i] * (1 - a), lp[i + 1] * a + bp[i + 1] * (1 - a), lp[i + 2] * a + bp[i + 2] * (1 - a)];
    const px = (i / 4) % cw, py = Math.floor(i / 4 / cw); const bin = Math.min(NC - 1, Math.floor((px / cw) * NC)) + NC * Math.min(NR - 1, Math.floor((py / ch) * NR)); inkN[bin]++; total++; ink[0] += lp[i]; ink[1] += lp[i + 1]; ink[2] += lp[i + 2];
    if (ratio(fg, [bp[i], bp[i + 1], bp[i + 2]]) >= need) good[bin]++;
  }
  const all = total ? good.reduce((x, y) => x + y, 0) / total : 1;
  const weak = inkN.map((n, j) => (n > total * 0.05 && good[j] / n < 0.35 ? j : -1)).filter((j) => j >= 0);
  return { all, weak, total, ink: total ? ink.map((v) => v / total) : [128, 128, 128], slices: inkN.map((n, j) => (n > total * 0.03 ? good[j] / n : 1)) };
}
const TRANSPARENT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";
/* universal logo legibility: when the original logo would not read clearly on what is behind it (photo, panel or brand
   colour), it gets a backing plate in the brand colour (or white/dark) that contrasts best with the logo's own ink.
   The artwork itself is never recoloured or altered. */
export async function ensureLogoVisible(doc, brand) {
  const fixed = [];
  for (const l of doc.elements.filter((e) => e.type === "logo" && !e.hidden && e.src)) {
    try {
      if (l.userStyled && l.plate === null) continue; /* the user removed the backing themselves */
      const m = await logoVisibility(doc, { ...l, plate: null }, 1.45);
      const ok = (q) => q.total && q.all >= 0.6 && !q.weak.length && Math.min(...q.slices) >= 0.45;
      if (!m.total || ok(m)) { if (l.plate && l.plate.auto) delete l.plate; continue; }
      /* try the brand's own colours first, then white and near-black; keep the one the whole logo reads best on */
      const pal = [...new Set([...(brand && brand.extraColors || []), brand && brand.primaryColor, brand && brand.secondaryColor, "#ffffff", "#111111"].filter((c) => /^#[0-9a-f]{6}$/i.test(c || "")).map((c) => c.toLowerCase()))];
      let best = null;
      for (const c of pal) {
        l.plate = { fill: c, opacity: 1, pad: 0.16, radius: 0.18, auto: true };
        const q = await logoVisibility(doc, l, 1.45);
        const sc = q.all + Math.min(...q.slices) + (c === "#ffffff" || c === "#111111" ? 0 : 0.05);
        if (!best || sc > best.sc) best = { c, sc, q };
        if (ok(q) && c !== "#ffffff" && c !== "#111111") { best = { c, sc, q }; break; }
      }
      /* a backing only when it really makes the logo read better */
      if (best.q.all - m.all < 0.12 && !(m.weak.length && !best.q.weak.length) && Math.min(...best.q.slices) - Math.min(...m.slices) < 0.2) { delete l.plate; continue; }
      l.plate = { fill: best.c, opacity: 1, pad: 0.16, radius: 0.18, auto: true };
      fixed.push(`Gave the logo a ${l.plate.fill === "#ffffff" ? "white" : "contrasting"} backing so it stays clearly visible on what's behind it.`);
    } catch (_) {}
  }
  return fixed;
}
export async function logoInk(data) {
  if (!data) return null; const key = data.length + ":" + data.slice(-48);
  if (inkCache.has(key)) return inkCache.get(key);
  let out = { w: 1, h: 1 };
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = data; });
    const k = Math.min(1, 300 / Math.max(img.naturalWidth, img.naturalHeight)); const w = Math.max(2, R(img.naturalWidth * k)), h = Math.max(2, R(img.naturalHeight * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i + 3] > 30 && !(d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (x1 >= x0) out = { w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
  } catch (_) {}
  inkCache.set(key, out); return out;
}

/* where the photo's main subject ends up on the canvas (subject = {x,y,w,h} 0–1 inside the image) */
export function subjectRect(el, subject) {
  if (!el || !subject || !el.iw || !el.ih) return null;
  const iw = el.iw, ih = el.ih; const bx = subject.x * iw, by = subject.y * ih, bw = subject.w * iw, bh = subject.h * ih;
  let k, sx, sy, ox = el.x, oy = el.y;
  if (el.fit === "contain") { k = Math.min(el.w / iw, el.h / ih); sx = 0; sy = 0; ox = el.x + (el.w - iw * k) / 2; oy = el.y + (el.h - ih * k) / 2; }
  else { k = Math.max(el.w / iw, el.h / ih) * Math.max(1, Math.min(4, el.zoom || 1)); const sw = el.w / k, sh = el.h / k; const fx = el.focusX ?? 0.5, fy = el.focusY ?? 0.5; sx = clamp(fx * iw - sw / 2, 0, iw - sw); sy = clamp(fy * ih - sh / 2, 0, ih - sh); }
  const r = { x: ox + (bx - sx) * k, y: oy + (by - sy) * k, w: bw * k, h: bh * k };
  const vis = { x: Math.max(r.x, el.x), y: Math.max(r.y, el.y) }; vis.w = Math.min(r.x + r.w, el.x + el.w) - vis.x; vis.h = Math.min(r.y + r.h, el.y + el.h) - vis.y;
  return { full: r, visible: vis.w > 0 && vis.h > 0 ? vis : null, shown: vis.w > 0 && vis.h > 0 ? (vis.w * vis.h) / Math.max(1, r.w * r.h) : 0 };
}

/* ---------- validation of the RENDERED creative ---------- */
const ov = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
// Area of the union of clipped rectangles, so nested cards and text aren't counted twice.
export function coveredArea(target, blockers) {
  const rs = blockers.map(b=>({x:Math.max(target.x,b.x), y:Math.max(target.y,b.y), r:Math.min(target.x+target.w,b.x+b.w), t:Math.min(target.y+target.h,b.y+b.h)})).filter(b=>b.r>b.x && b.t>b.y);
  const xs=[...new Set(rs.flatMap(b=>[b.x,b.r]))].sort((a,b)=>a-b); let area=0;
  for(let i=1;i<xs.length;i++){const x=xs[i-1],r=xs[i];const spans=rs.filter(b=>b.x<r&&b.r>x).map(b=>[b.y,b.t]).sort((a,b)=>a[0]-b[0]);let end=-Infinity,h=0;for(const [lo,hi] of spans){if(hi>end){h+=hi-Math.max(lo,end);end=hi;}}area+=(r-x)*h;} return area;
}
export async function validateCreative(doc, { content, brand, requireImage, logoData, W, H, subject }) {
  /* a list marker moved out of the visible text (benefit cards show the card, not the bullet) still counts as written */
  const full = (t) => (t.marker || "") + shown(t);
  const issues = []; const crit = (msg) => issues.push({ level: "critical", msg }); const warn = (msg) => issues.push({ level: "warn", msg });
  if (doc.width !== W || doc.height !== H) crit(`Wrong size: ${doc.width}×${doc.height} instead of ${W}×${H}.`);
  const texts = doc.elements.filter((e) => e.type === "text");
  const visible = texts.filter((e) => !e.hidden && (e.opacity == null || e.opacity >= 0.9));
  /* one approved block may be set as several layers (e.g. a small label + a big figure): join them back */
  const merged = (() => { const out = []; const groups = new Map(); for (const t of visible) { if (t.part != null && t.contentKey) { if (!groups.has(t.contentKey)) { groups.set(t.contentKey, []); out.push({ _g: t.contentKey }); } groups.get(t.contentKey).push(t); } else out.push(t); } return out.map((o) => (o._g ? { text: groups.get(o._g).sort((a, b) => a.part - b.part).map((t) => full(t)).join(" "), parts: groups.get(o._g) } : o)); })();
  /* exact copy, once each */
  if (content) {
    const want = content.blocks.map((b) => b.text).concat(content.showLabels ? content.blocks.filter((b) => b.kind === "usp" && b.label).map((b) => b.label) : []);
    for (const s of new Set(want.map(normWS))) {
      const count = want.filter(v=>normWS(v)===s).length;
      const n = merged.filter(t=>normWS(full(t))===s).length;
      if (n < count) crit(`Missing approved copy: "${s.slice(0, 60)}" (expected ${count}, found ${n}).`);
      else if (n > count) crit(`Approved copy appears ${n} times instead of ${count}: "${s.slice(0, 60)}".`);
    }
    const extra = merged.filter((t) => !want.some((s) => normWS(s) === normWS(full(t))));
    extra.forEach((t) => crit(`Text that isn't in the approved copy: "${normWS(t.text).slice(0, 50)}".`));
  }
  /* CTA: a real button, exact wording once, readable, clear of everything else */
  const ctaBlock = content && content.blocks.find((b) => b.kind === "cta"); const ctaBtns = [];
  if (ctaBlock) {
    const loose = (s) => normWS(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const ctaTexts = visible.filter((t) => normWS(t.text) === normWS(ctaBlock.text));
    const dupes = merged.filter((t) => !ctaTexts.includes(t) && loose(t.text).includes(loose(ctaBlock.text)));
    dupes.forEach((t) => crit(`The call to action is repeated as ordinary text ("${normWS(t.text).slice(0, 40)}").`));
    const ct = ctaTexts[0];
    const btns = doc.elements.filter((e) => e.type === "shape" && e.role === "cta-button" && !e.hidden);
    if (ct) {
      const rs = lineRects(ct); const cx = rs.reduce((s, r) => s + r.x + r.w / 2, 0) / rs.length, cy = rs.reduce((s, r) => s + r.y + r.h / 2, 0) / rs.length;
      const btn = btns.find((b) => cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h);
      if (!btn) crit(`The call to action "${normWS(ct.text)}" is plain text, not a button.`);
      else {
        const pad = Math.round(ct.fontSize * 0.3);
        if (rs.some((r) => r.x < btn.x + pad || r.x + r.w > btn.x + btn.w - pad || r.y < btn.y + 1 || r.y + r.h > btn.y + btn.h - 1)) crit("The call-to-action text doesn't fit inside its button with padding.");
        if (doc.elements.indexOf(ct) < doc.elements.indexOf(btn)) crit("The call-to-action button covers its own text.");
        if (btn.fill && ct.fill && ratio(hexRgb(ct.fill), hexRgb(btn.fill)) < 4.5) crit(`The call-to-action text has low contrast with its button (${ratio(hexRgb(ct.fill), hexRgb(btn.fill)).toFixed(1)}:1).`);
        if (btn.h < Math.min(W, H) * 0.04) warn("The call-to-action button is small.");
        if (btn.x < 2 || btn.y < 2 || btn.x + btn.w > W - 2 || btn.y + btn.h > H - 2) crit("The call-to-action button is cut off by the canvas edge.");
        const clear = Math.round(ct.fontSize * 0.5);
        const zone = { x: btn.x - clear, y: btn.y - clear, w: btn.w + 2 * clear, h: btn.h + 2 * clear };
        for (const t of visible) if (t !== ct && lineRects(t).some((r) => ov(r, zone) > 0)) crit(`"${normWS(t.text).slice(0, 24)}" is too close to or overlaps the call-to-action button.`);
        for (const l of doc.elements.filter((e) => e.type === "logo" && !e.hidden)) if (ov(l, zone) > 0) crit("The logo overlaps the call-to-action button.");
        ctaBtns.push(btn);
      }
    }
  }
  /* readable, inside the canvas, no collisions */
  const g = gridFor(W, H);
  const rects = visible.map((t) => ({ t, rs: lineRects(t) }));
  for (const { t } of rects) if (t.wrapWidth && longestWord(t) > t.wrapWidth + 0.5) crit(`A word in "${normWS(t.text).slice(0, 30)}" is split across two lines.`);
  for (const { t, rs } of rects) {
    if (t.fontSize < g.minText) crit(`"${normWS(t.text).slice(0, 30)}" is too small to read (${t.fontSize}px).`);
    if (rs.some((r) => r.x < 2 || r.y < 2 || r.x + r.w > W - 2 || r.y + r.h > H - 2)) crit(`"${normWS(t.text).slice(0, 30)}" is clipped by the canvas edge.`);
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (rects[i].rs.some((a) => rects[j].rs.some((b) => ov(a, b) > 0))) crit(`"${normWS(rects[i].t.text).slice(0, 24)}" overlaps "${normWS(rects[j].t.text).slice(0, 24)}".`);
  const logos = doc.elements.filter((e) => e.type === "logo" && !e.hidden);
  if (logoData && !logos.some((l) => l.src === logoData)) crit("The brand logo is missing or isn't the original logo.");
  for (const l of logos) for (const { t, rs } of rects) if (rs.some((r) => ov(r, l) > 0)) crit(`"${normWS(t.text).slice(0, 24)}" overlaps the logo.`);
  const head = visible.find((t) => t.role === "headline"); const bodyMax = Math.max(0, ...visible.filter((t) => t !== head && t.role !== "cta").map((t) => t.fontSize));
  if (head && bodyMax && head.fontSize < bodyMax * 1.5) warn("The headline doesn't lead clearly over the other text.");
  /* text must sit above every shape/image it overlaps */
  doc.elements.forEach((t, i) => { if (t.type === "text" && !t.hidden) { const rs = lineRects(t); if (doc.elements.slice(i + 1).some((o) => o.type !== "text" && !o.hidden && rs.some((r) => ov(r, o) > 0))) crit(`"${normWS(t.text).slice(0, 24)}" is hidden behind a shape or image.`); } });
  /* colours */
  const ok = new Set(allowedColors(brand));
  doc.elements.forEach((e) => { const c = e.type === "text" ? e.fill : e.type === "shape" && e.role !== "photo-ground" ? e.fill : null; if (c && c !== "none" && !ok.has(String(c).toLowerCase())) warn(`Off-brand colour ${c} on ${e.name || e.type}.`); });
  /* required image visible */
  const photos = doc.elements.filter((e) => e.type === "image" && !e.hidden);
  const real = photos.filter((e) => !e.placeholder && e.src && (e.opacity??1)>=0.9 && e.w>0 && e.h>0);
  if (requireImage) {
    if (!real.length) crit("The required photograph is missing.");
    for (const p of real) {
      const idx = doc.elements.indexOf(p);
      const covered = coveredArea(p, doc.elements.slice(idx + 1).filter((o) => o.type === "shape" && !o.hidden && !o.gradient && o.fill !== "none" && (o.opacity == null || o.opacity >= 0.85)));
      if (p.w * p.h < W * H * 0.12) crit("The photograph is too small to work as the main visual.");
      if (p.w * p.h - covered < W * H * 0.12) crit("Too little of the photograph remains visible after panels are drawn.");
      else if (covered > p.w * p.h * 0.6) warn("Most of the photograph is covered by panels.");
    }
  }
  /* the photograph's main subject (person, face, product) must stay visible and free of text, logo and button */
  const photoEl = doc.elements.find((e) => e.type === "image" && !e.placeholder && !e.hidden && e.role === "photo");
  let subjectCover = 0, subjectShown = 1, faceCover = 0;
  if (subject && photoEl) {
    const sr = subjectRect(photoEl, subject);
    if (sr) {
      subjectShown = sr.shown;
      if (sr.shown < 0.7) crit(`The photo's main subject (${subject.label || "subject"}) is cropped — only ${Math.round(sr.shown * 100)}% is visible.`);
      else if (sr.shown < 0.88) warn(`The photo's main subject (${subject.label || "subject"}) is slightly cropped.`);
      if (sr.visible) {
        const area = sr.visible.w * sr.visible.h; let cover = 0;
        /* two different things are measured (union areas, nothing counted twice):
           - obstruction: text, logo and buttons on the subject — a critical problem beyond 12 %
           - layering: design panels and cards over the subject — intended in layered reference designs, so a warning,
             critical only when the subject is mostly hidden. Faces are checked separately and strictly below. */
        const after = (x) => !x.hidden && doc.elements.indexOf(x) > doc.elements.indexOf(photoEl);
        const textRs = rects.filter(({ t }) => doc.elements.indexOf(t) > doc.elements.indexOf(photoEl)).flatMap(({ rs }) => rs);
        const marks = doc.elements.filter((x) => after(x) && (x.type === "logo" || (x.type === "shape" && (x.role === "cta-button" || (x.role === "field" && !x.gradient)))));
        const panelsOn = doc.elements.filter((x) => after(x) && x.type === "shape" && !x.gradient && x.role !== "cta-button" && x.role !== "field" && x.role !== "photo-ground" && x.fill !== "none" && (x.opacity ?? 1) >= 0.65);
        cover = coveredArea(sr.visible, [...textRs, ...marks]);
        subjectCover = cover / Math.max(1, area);
        const layered = coveredArea(sr.visible, [...textRs, ...marks, ...panelsOn]) / Math.max(1, area);
        if (layered > 0.6) crit(`The photo's main subject (${subject.label || "subject"}) is mostly hidden behind the design (${Math.round(layered * 100)}%).`);
        else if (layered > 0.3) warn(`Design panels overlap much of the photo's main subject (${subject.label || "subject"}, ${Math.round(layered * 100)}%).`);
        const textCover = subjectCover; subjectCover = Math.max(subjectCover, layered > 0.6 ? layered : layered * 0.25);
        /* faces: nothing opaque may sit on a face — panels and cards included */
        if (subject.face) {
          const fr = subjectRect(photoEl, subject.face);
          if (fr && fr.visible) {
            const fa = fr.visible.w * fr.visible.h; let fc = 0;
            for (const { rs } of rects) for (const r of rs) fc += ov(r, fr.visible);
            for (const e of doc.elements.filter((x) => !x.hidden && doc.elements.indexOf(x) > doc.elements.indexOf(photoEl) && (x.type === "logo" || (x.type === "shape" && !x.gradient && (x.opacity == null || x.opacity >= 0.5) && x.role !== "photo-ground")))) fc += ov(e, fr.visible);
            faceCover = Math.min(1, fc / Math.max(1, fa));
            if (faceCover > 0.08) crit(`A face in the photo is covered by the design (${Math.round(faceCover * 100)}%).`);
          }
          if (!fr || fr.shown < 0.85) crit(`A face in the photo is cut off by the crop.`);
        }
        if (textCover > 0.12) crit(`Text or graphics cover the photo's main subject (${subject.label || "subject"}, ${Math.round(textCover * 100)}% covered).`);
        else if (textCover > 0.04) warn(`Some text touches the photo's main subject (${subject.label || "subject"}).`);
      }
    }
  }
  /* the logo must be clearly visible against what is behind it (measured on the render, logo pixels vs background) */
  const logoEls = doc.elements.filter((e) => e.type === "logo" && !e.hidden);
  let logoLow = null;
  try {
    for (const l of logoEls) {
      const m = await logoVisibility(doc, l);
      if (m.total && (m.all < 0.45 || m.weak.length)) { logoLow = m.all; crit(`The logo is hard to see against its background (${m.weak.length ? "part of it disappears" : Math.round(m.all * 100) + "% of it stands out"}).`); }
    }
  } catch (_) { crit("Logo visibility could not be verified on the rendered image."); }
  /* rendered contrast: draw everything except text, then measure what is really behind each line */
  try {
    const s = Math.min(1, 700 / Math.max(W, H)); const c = document.createElement("canvas"); c.width = R(W * s); c.height = R(H * s);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    await drawDoc(ctx, { ...doc, elements: doc.elements.filter((e) => e.type !== "text") }, { scale: s });
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const at = (x, y) => { const i = (clamp(R(y * s), 0, c.height - 1) * c.width + clamp(R(x * s), 0, c.width - 1)) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    const phs = photos.filter((e) => e.placeholder);
    for (const { t, rs } of rects) {
      const pts = []; for (const r of rs) for (let i = 0; i <= 6; i++) for (let j = 0; j <= 2; j++) { const x = r.x + (r.w * i) / 6, y = r.y + (r.h * j) / 2; if (!phs.some((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)) pts.push(at(x, y)); }
      if (!pts.length) continue;
      const fg = hexRgb(t.fill); const rs2 = pts.map((p) => ratio(fg, p)).sort((a, b) => a - b);
      const low = rs2[Math.floor(rs2.length * 0.1)]; const need = t.fontSize >= Math.min(W, H) * 0.045 ? 3 : 4.5;
      if (low < need) crit(`"${normWS(t.text).slice(0, 24)}" has low contrast with what's behind it (${low.toFixed(1)}:1).`);
    }
    for (const b of ctaBtns) {
      const ring = []; const d = Math.max(6, Math.round(b.h * 0.25));
      for (let i = 0; i <= 10; i++) { const x = b.x + (b.w * i) / 10; ring.push(at(x, b.y - d), at(x, b.y + b.h + d)); }
      for (let j = 0; j <= 4; j++) { const y = b.y + (b.h * j) / 4; ring.push(at(b.x - d, y), at(b.x + b.w + d, y)); }
      const rr = ring.map((p) => ratio(hexRgb(b.fill), p)).sort((a, c) => a - c); const med = rr[Math.floor(rr.length / 2)];
      if (med < 1.4) crit(`The call-to-action button doesn't stand out from the background around it (${med.toFixed(1)}:1).`);
    }
  } catch (_) { crit("The rendered contrast check could not be verified."); }
  const unique = []; const seen = new Set(); for (const i of issues) if (!seen.has(i.msg)) { seen.add(i.msg); unique.push(i); }
  return { issues: unique, critical: unique.filter((i) => i.level === "critical").length, subjectCover, subjectShown, faceCover };
}

/* design score of a validated candidate (higher is better): correctness first, then reference, hierarchy, balance */
export function scoreCandidate(out, v, { preferred, avoid, rankIndex = 0 }) {
  const warns = v.issues.filter((i) => i.level === "warn").length;
  const texts = out.doc.elements.filter((e) => e.type === "text");
  const head = texts.find((t) => t.role === "headline"); const bodyMax = Math.max(1, ...texts.filter((t) => t !== head && t.role !== "cta" && t.role !== "disclaimer").map((t) => t.fontSize));
  const hier = head ? head.fontSize / bodyMax : 1;
  const photo = out.doc.elements.find((e) => e.type === "image" && e.role === "photo");
  const share = photo ? (photo.w * photo.h) / (out.doc.width * out.doc.height) : 0;
  let score = 100 - v.critical * 40 - warns * 4 - (out.fits ? 0 : 30);
  score += Math.min(out.scale, 0.6) * 15;                       /* comfortable reading size */
  score += Math.min(hier, 2.8) * 4;                             /* clear hierarchy */
  score += photo ? 10 - Math.abs(share - 0.5) * 16 : 0;         /* text-to-image balance */
  score -= (v.subjectCover || 0) * 40 + (1 - (v.subjectShown ?? 1)) * 20; /* subject visibility */
  if (preferred && out.composition === preferred) score += 18;  /* reference adherence */
  if (avoid && out.composition === avoid) score -= 8;           /* don't repeat the brand's last composition */
  score -= rankIndex * 1.5;
  return Math.round(score * 10) / 10;
}

/* lay out every candidate structure with the SAME photograph, validate each rendered result, rank them */
export async function evaluateCandidates(opts, order, validateOpts, { preferred, avoid } = {}) {
  const list = [];
  for (const [i, comp] of order.entries()) {
    const out = await layoutCreative({ ...opts, composition: comp });
    const v = await validateCreative(out.doc, validateOpts);
    list.push({ ...out, validation: v, score: scoreCandidate(out, v, { preferred, avoid, rankIndex: i }) });
    if (v.issues.some((x) => /logo is hard to see/.test(x.msg)) && comp !== "product-hero") {
      const alt = await layoutCreative({ ...opts, composition: comp, theme: opts.theme === "light" ? "dark" : "light" });
      const v2 = await validateCreative(alt.doc, validateOpts);
      list.push({ ...alt, validation: v2, score: scoreCandidate(alt, v2, { preferred, avoid, rankIndex: i }) - 2 });
    }
  }
  return list.sort((a, b) => b.score - a.score);
}

/* deterministic self-correction: try the compositions in order with the SAME photo and keep the best valid one */
export async function bestLayout(opts, order, validateOpts, { keepFirst = false } = {}) {
  let best = null;
  for (const comp of order) {
    const out = await layoutCreative({ ...opts, composition: comp });
    const v = await validateCreative(out.doc, validateOpts);
    /* a structure the reference (or the user) asked for wins whenever it passes every check at a readable size */
    if (keepFirst && comp === order[0] && !v.critical && out.fits) return { ...out, validation: v, rank: -1e9 };
    const rank = v.critical * 100 + (out.fits ? 0 : 50) - out.scale * 10 + order.indexOf(comp) * 2;
    if (!best || rank < best.rank) best = { ...out, validation: v, rank };
    if (!v.critical && out.fits && out.scale >= 0.35) break;
  }
  return best;
}
