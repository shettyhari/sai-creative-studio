/* Quality engine: checks a design after generation and corrects critical problems automatically. */
import { clamp, uid, closestWeight, findRestricted, loadImg } from "./shared.jsx";
import { textBox, lineRects, drawDoc, measure, ensureFonts } from "./layout.jsx";

export const allowedColors = (b) => [...new Set([b.primaryColor, b.secondaryColor, ...(b.extraColors || []), "#ffffff", "#111111"].map((c) => c.toLowerCase()))];

/* ---- colour maths (WCAG) ---- */
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/* grid + safe zones used by both the prompt and the checks */
/* typographic unit: the short side, grown for story and landscape shapes so type keeps its proportion to the whole
   canvas instead of to its narrow side (4:5 and squarer shapes are unchanged) */
export function typeUnit(W, H) { const a = Math.min(W, H), r = Math.max(W, H) / a; return Math.round(a * (1 + 0.25 * Math.max(0, Math.min(1, (r - 1.3) / 0.5)))); }
export function gridFor(W, H) {
  const m = Math.round(Math.min(W, H) * 0.065);
  const gutter = Math.round(W * 0.02);
  const cols = 12, colW = (W - 2 * m - gutter * (cols - 1)) / cols;
  const story = H / W >= 1.7;
  const safe = { left: m, right: m, top: story ? Math.round(H * 0.13) : m, bottom: story ? Math.round(H * 0.17) : m };
  const starts = Array.from({ length: cols }, (_, i) => Math.round(m + i * (colW + gutter)));
  const ends = starts.map((s) => Math.round(s + colW));
  return { m, gutter, cols, colW, safe, starts, ends, story, minText: Math.max(16, Math.round(Math.min(W, H) * 0.022)) };
}

const overlapArea = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
const rectsOverlap = (as, bs, pad = 0) => as.some((a) => bs.some((b) => overlapArea({ x: a.x - pad, y: a.y - pad, w: a.w + 2 * pad, h: a.h + 2 * pad }, b) > 0));
const textArea = (rs) => rs.reduce((s, r) => s + r.w * r.h, 0);
const label = (e) => (e.type === "logo" ? "Logo" : e.type === "text" ? `"${e.text.length > 26 ? e.text.slice(0, 24) + "…" : e.text}"` : e.name || e.type);

/* shrink then move a text element so it fits fully inside the safe area */
export function fitText(el, W, H, g) {
  const area = { x: g.safe.left, y: g.safe.top, w: W - g.safe.left - g.safe.right, h: H - g.safe.top - g.safe.bottom };
  let changed = false;
  if (el.wrapWidth) {
    const ww = Math.min(el.wrapWidth, area.w);
    if (ww !== el.wrapWidth) { el.wrapWidth = ww; changed = true; }
  }
  /* never chop words while there is another option: shrink a little, then widen the box, then shrink more */
  if (el.wrapWidth) {
    const longestWord = () => Math.max(0, ...String(el.caps ? el.text.toUpperCase() : el.text).split(/\s+/).map((w) => measure(el, w)));
    const floor = Math.max(g.minText, Math.round(el.fontSize * 0.85));
    while (longestWord() > el.wrapWidth && el.fontSize > floor) { el.fontSize = Math.max(floor, Math.floor(el.fontSize * 0.95)); changed = true; }
    if (longestWord() > el.wrapWidth) { const room = area.x + area.w - el.x; const need = Math.ceil(longestWord()) + 2; el.wrapWidth = Math.min(room, Math.max(el.wrapWidth, need)); changed = true; }
    while (longestWord() > el.wrapWidth && el.fontSize > g.minText) { el.fontSize = Math.max(g.minText, Math.floor(el.fontSize * 0.95)); changed = true; }
  }
  for (let i = 0; i < 60; i++) {
    const b = textBox(el);
    const tooWide = !el.wrapWidth && b.w > area.w;
    const lineOver = el.wrapWidth && Math.max(...b.widths) > el.wrapWidth + 0.5;
    if (!tooWide && !lineOver && b.h <= area.h) break;
    if (el.fontSize <= g.minText) break;
    el.fontSize = Math.max(g.minText, Math.floor(el.fontSize * 0.95)); changed = true;
  }
  const b = textBox(el);
  const nx = clamp(el.x, area.x, Math.max(area.x, area.x + area.w - b.w));
  const ny = clamp(el.y, area.y, Math.max(area.y, area.y + area.h - b.h));
  if (nx !== el.x || ny !== el.y) { el.x = Math.round(nx); el.y = Math.round(ny); changed = true; }
  return changed;
}

/* render everything except text at low resolution, then read pixels under each text line */
const toneCache = {};
/* average luminance + tone of a logo's visible pixels */
export async function imageTone(src) {
  if (toneCache[src]) return toneCache[src];
  try {
    const img = await loadImg(src); const s = 64;
    const c = document.createElement("canvas"); c.width = s; c.height = s;
    const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0, s, s);
    const d = ctx.getImageData(0, 0, s, s).data; let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    const rgb = n ? [r / n, g / n, b / n] : [128, 128, 128]; const L = lum(rgb);
    return (toneCache[src] = { rgb, tone: L < 0.2 ? "dark" : L > 0.55 ? "light" : "mid" });
  } catch (_) { return { rgb: [128, 128, 128], tone: "mid" }; }
}
async function backgroundSampler(doc, skip) {
  const s = Math.min(1, 420 / Math.max(doc.width, doc.height));
  const c = document.createElement("canvas"); c.width = Math.ceil(doc.width * s); c.height = Math.ceil(doc.height * s);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  await drawDoc(ctx, doc, { skipText: true, scale: s, skip });
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  return (x, y) => { const px = clamp(Math.floor(x * s), 0, c.width - 1), py = clamp(Math.floor(y * s), 0, c.height - 1); const i = (py * c.width + px) * 4; return [data[i], data[i + 1], data[i + 2]]; };
}
function samplesFor(el, sample) {
  const pts = [];
  for (const r of lineRects(el)) {
    const nx = Math.max(3, Math.min(14, Math.round(r.w / (el.fontSize * 0.8))));
    for (let i = 0; i <= nx; i++) for (const fy of [0.15, 0.5, 0.85]) pts.push(sample(r.x + (r.w * i) / nx, r.y + r.h * fy));
  }
  return pts;
}
const minRatio = (hex, pts) => pts.reduce((m, p) => Math.min(m, ratio(hexRgb(hex), p)), 99);

/**
 * Check and correct a design. Returns { doc, fixed: [...], issues: [{level, msg}], score }.
 * ctx: { brand, logos, form, selectedImageId, colorFixes, mode }
 */
export async function polish(input, ctx) {
  const { brand, logos = [], form, colorFixes = 0 } = ctx;
  const doc = { ...input, elements: input.elements.map((e) => ({ ...e })) };
  const W = doc.width, H = doc.height, g = gridFor(W, H);
  const fixed = [], issues = [];
  const allowed = allowedColors(brand);
  await ensureFonts(doc.elements.filter((e) => e.type === "text").map((e) => [e.fontFamily, e.fontWeight]));
  const texts = () => doc.elements.filter((e) => e.type === "text" && !e.hidden);
  const exact = form && form.copyMode === "exact";

  /* 1. approved copy accuracy */
  if (form) {
    const want = [["headline", form.headline], ["subheadline", form.subheadline], ["cta", form.cta]].filter(([, v]) => v && v.trim());
    for (const [role, v] of want) {
      const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const has = texts().some((t) => norm(t.text) === norm(v));
      if (exact && !has) {
        const same = texts().find((t) => t.role === role);
        if (same) { same.text = v.trim(); fixed.push(`Restored your exact ${role} wording.`); }
        else {
          const size = role === "headline" ? Math.round(Math.min(W, H) * 0.085) : role === "cta" ? Math.round(Math.min(W, H) * 0.035) : Math.round(Math.min(W, H) * 0.04);
          const fam = role === "headline" ? brand.primaryFont : brand.secondaryFont;
          doc.elements.push({ id: uid(), type: "text", role, name: role[0].toUpperCase() + role.slice(1), text: v.trim(), fontFamily: fam, fontWeight: closestWeight(fam, role === "headline" ? 700 : 500), fontSize: size, fill: "#111111", align: "left", x: g.safe.left, y: role === "headline" ? g.safe.top : Math.round(H * 0.6), wrapWidth: W - g.safe.left - g.safe.right, lineHeight: role === "headline" ? 1.05 : 1.3, brandId: brand.id });
          fixed.push(`Added your ${role}, which the AI had left out.`);
        }
      }
    }
  }
  if (!texts().length) issues.push({ level: "critical", msg: "The design has no text at all." });

  /* 2. every text fully inside the safe area, real-font measured */
  for (const t of texts()) if (fitText(t, W, H, g)) fixed.push(`Resized or moved ${label(t)} so no words are clipped.`);

  /* 3. visual hierarchy: one clear headline */
  const ts = texts();
  if (ts.length > 1) {
    const head = ts.find((t) => t.role === "headline") || ts.reduce((a, b) => (b.fontSize > a.fontSize ? b : a));
    for (const t of ts) if (t !== head && t.fontSize > head.fontSize * 0.72) {
      t.fontSize = Math.max(g.minText, Math.floor(head.fontSize * 0.55)); fitText(t, W, H, g);
      fixed.push(`Reduced ${label(t)} so the headline clearly leads.`);
    }
  }
  for (const t of texts()) if (t.fontSize < g.minText) { t.fontSize = g.minText; fitText(t, W, H, g); fixed.push(`Raised ${label(t)} to a readable size.`); }

  /* 4. text must sit above any image/shape it overlaps (otherwise it is hidden) */
  {
    const els = doc.elements; const moveUp = [];
    els.forEach((t, i) => {
      if (t.type !== "text" || t.hidden) return;
      const rs = lineRects(t);
      const cover = els.slice(i + 1).find((o) => (o.type === "image" || o.type === "shape") && !o.hidden && rs.some((r) => overlapArea(r, o) > r.w * r.h * 0.05));
      if (cover) moveUp.push(t);
    });
    if (moveUp.length) {
      doc.elements = [...els.filter((e) => !moveUp.includes(e)), ...moveUp];
      moveUp.forEach((t) => fixed.push(`Brought ${label(t)} in front of the artwork that was hiding it.`));
    }
  }

  /* 5. text must not collide with other text. A text sitting on its own button/panel moves with it. */
  const groupOf = (t) => { const b = textBox(t); const cx = t.x + b.w / 2, cy = t.y + b.h / 2; return doc.elements.filter((s) => s.type === "shape" && !s.hidden && s.w * s.h < W * H * 0.25 && cx > s.x && cx < s.x + s.w && cy > s.y && cy < s.y + s.h); };
  const shift = (t, dy) => { t.y = Math.round(t.y + dy); groupOf(t).forEach((s) => (s.y = Math.round(s.y + dy))); };
  for (let pass = 0; pass < 4; pass++) {
    const list = texts().slice().sort((a, b) => a.y - b.y);
    let changed = false;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!rectsOverlap(lineRects(a), lineRects(b), 2)) continue;
      const gap = Math.round(Math.max(a.fontSize, b.fontSize) * 0.3);
      const over = a.y + textBox(a).h + gap - b.y;
      const anchored = groupOf(b).length > 0 || b.role === "cta";
      if (a.y - over >= g.safe.top) { shift(a, -over); fixed.push(`Moved ${label(a)} up so it no longer overlaps ${label(b)}.`); }
      else if (anchored || b.y + textBox(b).h + over > H - g.safe.bottom) {
        const floor = Math.max(g.minText, Math.round(a.fontSize * 0.6)); const top = a.y;
        while (a.fontSize > floor && a.y + textBox(a).h + gap > b.y) a.fontSize = Math.max(floor, Math.floor(a.fontSize * 0.95));
        if (a.y + textBox(a).h + gap > b.y) { const o2 = a.y + textBox(a).h + gap - b.y; a.y = Math.max(g.safe.top, Math.round(top - o2)); }
        fixed.push(`Made ${label(a)} smaller so it no longer overlaps ${label(b)}.`);
      } else { shift(b, over); fixed.push(`Moved ${label(b)} down so it no longer overlaps ${label(a)}.`); }
      changed = true;
    }
    if (!changed) break;
  }
  for (const a of texts()) for (const b of texts()) if (a !== b && a.id < b.id && rectsOverlap(lineRects(a), lineRects(b))) issues.push({ level: "critical", msg: `${label(a)} still overlaps ${label(b)}.` });

  /* 5b. a call-to-action button always fits its own label; other text keeps clear of the button */
  for (const t of texts().filter((x) => x.role === "cta")) {
    const rs = lineRects(t); if (!rs.length) continue;
    const tx0 = Math.min(...rs.map((r) => r.x)), tx1 = Math.max(...rs.map((r) => r.x + r.w)), ty0 = Math.min(...rs.map((r) => r.y)), ty1 = Math.max(...rs.map((r) => r.y + r.h));
    const cx = (tx0 + tx1) / 2, cy = (ty0 + ty1) / 2;
    const btn = doc.elements.find((s) => s.type === "shape" && s.role === "cta-button" && !s.hidden && cx > s.x - 40 && cx < s.x + s.w + 40 && cy > s.y - 30 && cy < s.y + s.h + 30);
    if (!btn) continue;
    const px = Math.round(t.fontSize * 0.9), py = Math.round(t.fontSize * 0.55);
    const nx0 = Math.min(btn.x, tx0 - px), nx1 = Math.max(btn.x + btn.w, tx1 + px), ny0 = Math.min(btn.y, ty0 - py), ny1 = Math.max(btn.y + btn.h, ty1 + py);
    if (nx0 !== btn.x || nx1 !== btn.x + btn.w || ny0 !== btn.y || ny1 !== btn.y + btn.h) {
      btn.x = Math.round(Math.max(0, nx0)); btn.y = Math.round(Math.max(0, ny0)); btn.w = Math.round(Math.min(W, nx1) - btn.x); btn.h = Math.round(Math.min(H, ny1) - btn.y);
      fixed.push("Made the call-to-action button big enough for its text.");
    }
    for (const o of texts()) {
      if (o === t || o.role === "cta") continue;
      const ors = lineRects(o); const gap = Math.round(t.fontSize * 0.6);
      const ob = Math.max(...ors.map((r) => r.y + r.h));
      if (rectsOverlap(ors, [{ x: btn.x, y: btn.y - gap, w: btn.w, h: btn.h + gap }])) {
        const need = ob - (btn.y - gap);
        const y0 = o.y;
        if (o.y - need >= g.safe.top && o.y < btn.y) { o.y = Math.round(o.y - need); if (texts().some((q) => q !== o && rectsOverlap(lineRects(o), lineRects(q)))) { o.y = y0; issues.push({ level: "critical", msg: `${label(o)} runs into the call-to-action button.` }); } else fixed.push(`Moved ${label(o)} up so it doesn't run into the button.`); }
        else issues.push({ level: "critical", msg: `${label(o)} runs into the call-to-action button.` });
      }
    }
  }

  /* 6. logo: present, inside safe area, clear of text */
  const logoEls = doc.elements.filter((e) => e.type === "logo" && !e.hidden);
  if (!logoEls.length && logos.length) {
    const l = logos[0]; const w = Math.round(Math.min(W * 0.17, (H * 0.08) * (l.w / l.h))); const h = Math.round(w / (l.w / l.h));
    const el = { id: uid(), type: "logo", brandLogo: true, brandId: brand.id, name: `${brand.name} ${l.slot} logo`, src: l.data, iw: l.w, ih: l.h, x: g.safe.left, y: g.safe.top, w, h, lockRatio: true };
    doc.elements.push(el); logoEls.push(el); fixed.push("Added your brand logo, which the AI had left out.");
  }
  if (!logos.length) issues.push({ level: "warn", msg: "This brand has no logo uploaded, so the design has no logo. Add one in Brand Kits." });
  for (const lg of logoEls) {
    const clash = () => texts().some((t) => rectsOverlap(lineRects(t), [lg], Math.round(lg.h * 0.25)));
    if (!clash()) continue;
    const spots = [[g.safe.left, g.safe.top], [W - g.safe.right - lg.w, g.safe.top], [g.safe.left, H - g.safe.bottom - lg.h], [W - g.safe.right - lg.w, H - g.safe.bottom - lg.h]];
    let moved = false;
    for (let shrink = 0; shrink < 3 && !moved; shrink++) {
      for (const [x, y] of spots) { lg.x = Math.round(x); lg.y = Math.round(y); if (!clash()) { moved = true; break; } }
      if (!moved) { const r = lg.w / lg.h; lg.w = Math.round(lg.w * 0.8); lg.h = Math.round(lg.w / r); spots.forEach((s, i) => (spots[i] = [i % 2 ? W - g.safe.right - lg.w : g.safe.left, i < 2 ? g.safe.top : H - g.safe.bottom - lg.h])); }
    }
    if (moved) fixed.push("Moved the logo to a clear corner so it doesn't touch the text.");
    else issues.push({ level: "warn", msg: "The logo is close to text; consider moving it." });
  }

  /* 6b. logo visibility against what is behind it */
  if (logoEls.length) {
    const skip = new Set(logoEls.map((l) => l.id));
    const sample = await backgroundSampler(doc, skip);
    const bgUnder = (r) => { const pts = []; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) pts.push(sample(r.x + (r.w * i) / 4, r.y + (r.h * j) / 4)); return pts.reduce((a, p) => [a[0] + p[0] / 25, a[1] + p[1] / 25, a[2] + p[2] / 25], [0, 0, 0]); };
    for (const lg of logoEls) {
      const tone = await imageTone(lg.src);
      const score = (r, rgb) => ratio(rgb, bgUnder(r));
      if (score(lg, tone.rgb) >= 1.9) continue;
      const alt = logos.find((l) => l.data !== lg.src);
      if (alt) {
        const at = await imageTone(alt.data);
        if (score(lg, at.rgb) >= 1.9) { const w = lg.w; lg.src = alt.data; lg.iw = alt.w; lg.ih = alt.h; lg.h = Math.round(w / (alt.w / alt.h)); lg.name = `${brand.name} ${alt.slot} logo`; fixed.push(`Switched to the ${alt.slot} logo so it stands out from the background.`); continue; }
      }
      const spots = [[g.safe.left, g.safe.top], [W - g.safe.right - lg.w, g.safe.top], [g.safe.left, H - g.safe.bottom - lg.h], [W - g.safe.right - lg.w, H - g.safe.bottom - lg.h]]
        .map(([x, y]) => ({ x: Math.round(x), y: Math.round(y), w: lg.w, h: lg.h }))
        .filter((r) => !texts().some((t) => rectsOverlap(lineRects(t), [r], Math.round(lg.h * 0.25))));
      const best = spots.map((r) => [r, score(r, tone.rgb)]).sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] >= 1.9) { lg.x = best[0].x; lg.y = best[0].y; fixed.push("Moved the logo to a corner where it is clearly visible."); }
      else issues.push({ level: "warn", msg: "The logo has low contrast with the background behind it. Try your other logo version or a plainer area." });
    }
  }

  /* 7. images */
  if (ctx.selectedImageId) {
    const used = doc.elements.some((e) => e.type === "image" && e.assetId === ctx.selectedImageId);
    if (!used) issues.push({ level: "critical", msg: "Your selected product image wasn't used in this layout." });
  }
  for (const im of doc.elements.filter((e) => e.type === "image" && !e.placeholder && e.iw)) {
    const k = im.fit === "cover" ? Math.max(im.w / im.iw, im.h / im.ih) * (im.zoom || 1) : im.fit === "contain" ? Math.min(im.w / im.iw, im.h / im.ih) : Math.max(im.w / im.iw, im.h / im.ih);
    if (k > 1.6) issues.push({ level: "warn", msg: `"${im.name}" is enlarged ${k.toFixed(1)}× beyond its original resolution and may look soft. Upload a larger photo.` });
  }
  if (doc.elements.some((e) => e.placeholder)) issues.push({ level: "info", msg: "Placeholder layout: the hatched box marks where a real product photo should go. Placeholders are not exported." });

  /* 8. text visibility across everything behind it (handles multi-colour backgrounds) */
  for (let pass = 0; pass < 2; pass++) {
    const sample = await backgroundSampler(doc);
    let added = false;
    for (const t of texts()) {
      const big = t.fontSize >= Math.min(W, H) * 0.04 || (t.fontWeight >= 700 && t.fontSize >= Math.min(W, H) * 0.03);
      let need = big ? 3 : 4.5;
      const pts = samplesFor(t, sample); if (!pts.length) continue;
      const Ls = pts.map(lum); const mixed = Math.max(...Ls) - Math.min(...Ls) > 0.3;
      if (mixed) need = 4.5;
      const cur = minRatio(t.fill, pts);
      if (cur >= need) continue;
      const best = allowed.map((c) => [c, minRatio(c, pts)]).sort((a, b) => b[1] - a[1])[0];
      if (best[1] >= need) { t.fill = best[0]; fixed.push(`Changed the colour of ${label(t)} so it stays readable on everything behind it.`); continue; }
      if (pass === 1) { issues.push({ level: "critical", msg: `${label(t)} has low contrast with the background.` }); continue; }
      /* no single colour works over this mixed background: add a backing panel in a brand colour */
      const pairs = [];
      for (const tc of allowed) for (const sc of allowed) if (tc !== sc) pairs.push([tc, sc, ratio(hexRgb(tc), hexRgb(sc)) + (sc === brand.primaryColor.toLowerCase() ? 4 : 0)]);
      const [tc, sc] = pairs.sort((a, b) => b[2] - a[2])[0];
      const rs = lineRects(t); const pad = Math.round(t.fontSize * 0.45);
      let x0 = Math.min(...rs.map((r) => r.x)) - pad, y0 = t.y - pad * 0.6, x1 = Math.max(...rs.map((r) => r.x + r.w)) + pad, y1 = t.y + textBox(t).h + pad * 0.6;
      if (t.align === "right" || x0 > W - x1) x1 = W; else x0 = 0;
      const panel = { id: uid(), type: "shape", shape: "rect", role: "scrim", name: "Text backing", x: Math.round(Math.max(0, x0)), y: Math.round(Math.max(0, y0)), w: Math.round(Math.min(W, x1) - Math.max(0, x0)), h: Math.round(Math.min(H, y1) - Math.max(0, y0)), fill: sc, opacity: 0.94, radius: 0, stroke: sc, strokeWidth: 0, lockRatio: false, brandId: brand.id };
      doc.elements.splice(doc.elements.indexOf(t), 0, panel);
      t.fill = tc; added = true;
      fixed.push(`Added a backing panel behind ${label(t)} because the background behind it changes colour.`);
    }
    if (!added) break;
  }
  /* 8b. a backing panel must never cover another text: keep every text in front of every shape */
  {
    const els = doc.elements; const moveUp = [];
    els.forEach((t, i) => { if (t.type === "text" && !t.hidden && els.slice(i + 1).some((o) => (o.type === "shape" || o.type === "image") && !o.hidden && lineRects(t).some((r) => overlapArea(r, o) > 0))) moveUp.push(t); });
    if (moveUp.length) doc.elements = [...els.filter((e) => !moveUp.includes(e)), ...moveUp];
  }

  /* 9. compliance notes */
  if (colorFixes) fixed.push(`Replaced ${colorFixes} off-brand colour${colorFixes > 1 ? "s" : ""} with the nearest brand colour.`);
  const hits = [...new Set(texts().flatMap((t) => findRestricted(t.text, brand.guidelines.restricted)))];
  if (hits.length) issues.push({ level: "critical", msg: `Restricted word${hits.length > 1 ? "s" : ""}: ${hits.join(", ")}.` });
  for (const t of texts()) if (t.wrapWidth && t.role === "body") { const chars = Math.max(...textBox(t).lines.map((l) => l.length)); if (chars > 75) issues.push({ level: "warn", msg: `${label(t)} has long lines (${chars} characters) — harder to read.` }); }

  const crit = issues.filter((i) => i.level === "critical").length, warn = issues.filter((i) => i.level === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - crit * 18 - warn * 5 - Math.min(15, fixed.length * 1.5)));
  return { doc, fixed: [...new Set(fixed)], issues: dedupe(issues), score: Math.round(score) };
}
const dedupe = (list) => { const s = new Set(); return list.filter((i) => (s.has(i.msg) ? false : s.add(i.msg))); };
