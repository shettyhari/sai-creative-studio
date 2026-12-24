/* Rendering engine shared by the canvas, previews, exporters and the quality checker.
   Text is measured with the real loaded font (canvas metrics), including letter spacing,
   line height, ALL CAPS and word breaking, so what is measured is exactly what is drawn. */
import { GOOGLE_FONTS, CUSTOM_FONTS, fontsURL, fontFormat, esc, loadImg, clamp } from "./shared.jsx";

export const LH = 1.2;
const mctx = document.createElement("canvas").getContext("2d");
const HAS_LS = "letterSpacing" in mctx;
export const fontStr = (e) => `${e.fontWeight} ${e.fontSize}px "${e.fontFamily}", sans-serif`;
export const shown = (e) => (e.caps ? String(e.text).toUpperCase() : String(e.text));
export const lineH = (e) => (e.lineHeight > 0 ? e.lineHeight : LH);

function setFont(e) { mctx.font = fontStr(e); if (HAS_LS) mctx.letterSpacing = (e.letterSpacing || 0) + "px"; }
export function measure(e, s) {
  setFont(e);
  const w = mctx.measureText(s).width;
  return HAS_LS ? w : w + (e.letterSpacing || 0) * s.length;
}
const metricCache = {};
function metrics(e) {
  const k = fontStr(e);
  if (metricCache[k]) return metricCache[k];
  setFont(e); const m = mctx.measureText("Hg");
  const asc = m.fontBoundingBoxAscent || e.fontSize * 0.8, desc = m.fontBoundingBoxDescent || e.fontSize * 0.2;
  const r = { asc, desc };
  if (document.fonts && document.fonts.check && document.fonts.check(k)) metricCache[k] = r;
  return r;
}

/* split a word that is wider than the box into pieces that fit */
function breakWord(e, word, max) {
  const parts = []; let cur = "";
  for (const ch of word) { if (cur && measure(e, cur + ch) > max) { parts.push(cur); cur = ch; } else cur += ch; }
  if (cur) parts.push(cur);
  return parts;
}
/* typographic rule for every brand: a figure is never separated from its unit or currency word
   ("₹70 Lakhs", "18 minutes", "30% off", "₹ 499") — the pair moves to the next line together when it fits there */
const UNIT = /^(lakhs?|lacs?|crores?|cr|k|mn|million|billion|bn|%|percent|km|kms|km\/h|kmph|kg|g|ml|l|litres?|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|years?|yrs?|sq\.?\s?ft|sqft|ft|m|cm|mm|inch(es)?|pieces?|pcs|seats?|people|guests|off|onwards|only)[.,;:!*)]*$/i;
function keepTogether(e, words) {
  const out = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    const joinable = prev && (( /\d[\d,.]*[*]?$/.test(prev) && UNIT.test(w)) || /^[₹$€£¥]$/.test(prev));
    if (joinable && (!e.wrapWidth || measure(e, prev + " " + w) <= e.wrapWidth)) out[out.length - 1] = prev + " " + w; else out.push(w);
  }
  return out;
}
export function wrapLines(e) {
  const raw = shown(e).split("\n");
  if (!e.wrapWidth) return raw;
  const out = [];
  for (const para of raw) {
    let line = "";
    for (const w0 of keepTogether(e, para.split(" "))) {
      /* too wide for the line: break after a hyphen if it has one, otherwise (last resort) inside the word */
      const hy = w0.split(/(?<=-)(?=\S)/);
      const pieces = measure(e, w0) <= e.wrapWidth ? [w0] : hy.length > 1 && hy.every((q) => measure(e, q) <= e.wrapWidth) ? hy : breakWord(e, w0, e.wrapWidth);
      pieces.forEach((w, k) => {
        const t = line ? line + (k > 0 ? "" : " ") + w : w;
        if (!line || measure(e, t) <= e.wrapWidth) line = t;
        else { out.push(line); line = w; }
      });
    }
    out.push(line);
  }
  return out;
}
export function textBox(e) {
  const lines = wrapLines(e);
  const widths = lines.map((l) => measure(e, l));
  const widest = Math.max(10, ...widths);
  return { w: Math.ceil(e.wrapWidth ? e.wrapWidth : widest), h: Math.ceil(lines.length * e.fontSize * lineH(e)), lines, widths, widest };
}
export const box = (e) => (e.type === "text" ? { x: e.x, y: e.y, ...textBox(e) } : { x: e.x, y: e.y, w: e.w, h: e.h });
export const anchorOf = (e, w) => (e.align === "center" ? ["middle", e.x + w / 2] : e.align === "right" ? ["end", e.x + w] : ["start", e.x]);
/* baseline that centres the font's real ascent+descent inside each line box */
export function baseline(e, i) {
  const { asc, desc } = metrics(e); const lh = e.fontSize * lineH(e);
  return e.y + i * lh + (lh - (asc + desc)) / 2 + asc;
}
/* exact rectangles of each drawn line (for contrast sampling and overlap checks) */
export function lineRects(e) {
  const b = textBox(e); const lh = e.fontSize * lineH(e);
  return b.lines.map((l, i) => {
    const w = b.widths[i];
    const x = e.align === "center" ? e.x + (b.w - w) / 2 : e.align === "right" ? e.x + b.w - w : e.x;
    return { x, y: e.y + i * lh + lh * 0.12, w, h: lh * 0.76 };
  }).filter((r) => r.w > 1);
}

/* ---------- images ---------- */
export const aspectMode = (e) => (e.type === "logo" || e.fit === "contain" ? "xMidYMid meet" : e.fit === "cover" ? "xMidYMid slice" : "none");
/* cover crop using focal point (0..1) and zoom (>=1) */
export function coverCrop(e, iw, ih) {
  const k = Math.max(e.w / iw, e.h / ih) * clamp(e.zoom || 1, 1, 4);
  const sw = e.w / k, sh = e.h / k;
  const fx = e.focusX ?? 0.5, fy = e.focusY ?? 0.5;
  return { sx: clamp(fx * iw - sw / 2, 0, iw - sw), sy: clamp(fy * ih - sh / 2, 0, ih - sh), sw, sh, k };
}
const hexA = (hex, a) => { const n = parseInt((hex || "#000000").slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
const GDIR = { down: [0, 0, 0, 1], up: [0, 1, 0, 0], right: [0, 0, 1, 0], left: [1, 0, 0, 0] };
/* a logo layer may carry its own backing plate (drawn behind the original artwork, moves and resizes with it) */
export const plateRect = (e) => { const p = Math.round(Math.min(e.w, e.h) * (e.plate.pad ?? 0.16)); return { x: e.x - p, y: e.y - p, w: e.w + p * 2, h: e.h + p * 2, r: Math.round((Math.min(e.w, e.h) + p * 2) * (e.plate.radius ?? 0.18)) }; };
/* a benefit check-mark icon: a stroked tick inside the element's box */
export const TICK = [[0.24, 0.53], [0.43, 0.71], [0.77, 0.32]];
const tickD = (e) => TICK.map(([a, b], i) => `${i ? "L" : "M"}${+(e.x + a * e.w).toFixed(2)} ${+(e.y + b * e.h).toFixed(2)}`).join(" ");

/* a line icon: strokes on a 24×24 grid, scaled to the element's box */
const iconT = (e) => `translate(${+e.x.toFixed(2)} ${+e.y.toFixed(2)}) scale(${+(e.w / 24).toFixed(4)} ${+(e.h / 24).toFixed(4)})`;
/* some words of a text layer in another colour (e.accent = {text, fill}); the layer stays one editable text */
export function lineRuns(e, lines) {
  const strip = (v) => v.replace(/\s+/g, ""), ph = e.accent && e.accent.text ? strip(e.caps ? e.accent.text.toUpperCase() : e.accent.text) : "";
  const a = ph ? strip(shown(e)).toLowerCase().indexOf(ph.toLowerCase()) : -1; const b = a + ph.length; let at = 0;
  return lines.map((l) => { const out = []; for (const ch of l) { const sp = /\s/.test(ch); const hit = a >= 0 && at >= a && at < b && !(sp && !out.length); const fill = hit ? e.accent.fill : null; if (out.length && (sp || out[out.length - 1].fill === fill)) out[out.length - 1].s += ch; else out.push({ s: ch, fill }); if (!sp) at++; } return out; });
}

/* ---------- React SVG ---------- */
export function ElementSVG({ e, onPointerDown, onDoubleClick, idp = "c" }) {
  const cur = onPointerDown ? (e.locked ? "default" : "move") : undefined;
  if (e.type === "text") {
    const b = textBox(e); const [anchor, ax] = anchorOf(e, b.w);
    return (
      <g onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} style={{ cursor: cur }} opacity={e.opacity ?? 1}>
        <rect x={e.x} y={e.y} width={b.w} height={b.h} fill="transparent" />
        <text fill={e.fill} fontFamily={`"${e.fontFamily}", sans-serif`} fontSize={e.fontSize} fontWeight={e.fontWeight} letterSpacing={e.letterSpacing || 0} textAnchor={anchor} style={{ whiteSpace: "pre", userSelect: "none" }}>
          {e.accent ? lineRuns(e, b.lines).map((rs, i) => <tspan key={i} x={ax} y={baseline(e, i)}>{rs.length ? rs.map((q, j) => <tspan key={j} fill={q.fill || e.fill}>{q.s}</tspan>) : " "}</tspan>) : b.lines.map((l, i) => <tspan key={i} x={ax} y={baseline(e, i)}>{l || " "}</tspan>)}
        </text>
      </g>
    );
  }
  if (e.type === "shape") {
    const gid = `${idp}-g-${e.id}`;
    const g = e.gradient;
    const fill = g ? `url(#${gid})` : e.fill === "none" ? "none" : e.fill;
    const common = { fill, stroke: e.strokeWidth > 0 ? e.stroke : "none", strokeWidth: e.strokeWidth || 0, opacity: e.opacity ?? 1 };
    const d = GDIR[g && g.direction] || GDIR.down;
    return (
      <g onPointerDown={onPointerDown} style={{ cursor: cur }}>
        {g && <defs><linearGradient id={gid} x1={d[0]} y1={d[1]} x2={d[2]} y2={d[3]}><stop offset="0" stopColor={e.fill === "none" ? "#000000" : e.fill} stopOpacity={g.fromOpacity ?? 1} /><stop offset="1" stopColor={g.to} stopOpacity={g.toOpacity ?? 1} /></linearGradient></defs>}
        {e.shadow && <defs><filter id={gid + "s"} x="-25%" y="-25%" width="150%" height="170%"><feDropShadow dx="0" dy={e.shadow.y || 0} stdDeviation={(e.shadow.blur || 0) / 2} floodColor={e.shadow.color || "#000000"} floodOpacity={e.shadow.opacity ?? 0.25} /></filter></defs>}
        <rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />
        {e.shape === "tick"
          ? <path d={tickD(e)} fill="none" stroke={e.stroke || e.fill} strokeWidth={e.strokeWidth || Math.max(2, e.w * 0.11)} strokeLinecap="round" strokeLinejoin="round" opacity={e.opacity ?? 1} />
          : e.shape === "icon"
          ? <path d={e.d} transform={iconT(e)} fill="none" stroke={e.stroke || e.fill} strokeWidth={e.strokeWidth || 1.7} strokeLinecap="round" strokeLinejoin="round" opacity={e.opacity ?? 1} />
          : e.shape === "ellipse"
          ? <ellipse cx={e.x + e.w / 2} cy={e.y + e.h / 2} rx={e.w / 2} ry={e.h / 2} {...common} />
          : <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={Math.min(e.radius || 0, e.w / 2, e.h / 2)} {...common} filter={e.shadow ? `url(#${gid}s)` : undefined} />}
      </g>
    );
  }
  if (e.placeholder) {
    const pid = `${idp}-p-${e.id}`; const fs = Math.max(14, Math.min(e.w, e.h) * 0.06);
    return (
      <g onPointerDown={onPointerDown} style={{ cursor: cur }}>
        <defs><pattern id={pid} width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="24" height="24" fill="#e9ebef" /><rect width="12" height="24" fill="#dfe2e7" /></pattern></defs>
        <rect x={e.x} y={e.y} width={e.w} height={e.h} fill={`url(#${pid})`} stroke="#9aa0ab" strokeWidth={Math.max(2, fs * 0.12)} strokeDasharray={`${fs * 0.6} ${fs * 0.4}`} />
        <text x={e.x + e.w / 2} y={e.y + e.h / 2} textAnchor="middle" fontFamily="Inter, sans-serif" fontWeight="600" fontSize={fs} fill="#5b616e" style={{ userSelect: "none" }}>PRODUCT PHOTO PLACEHOLDER</text>
        <text x={e.x + e.w / 2} y={e.y + e.h / 2 + fs * 1.4} textAnchor="middle" fontFamily="Inter, sans-serif" fontSize={fs * 0.7} fill="#5b616e" style={{ userSelect: "none" }}>Select it, then “Replace image”</text>
      </g>
    );
  }
  const crop = e.fit === "cover" && e.iw && e.ih && e.type !== "logo" ? coverCrop(e, e.iw, e.ih) : null;
  return (
    <g onPointerDown={onPointerDown} style={{ cursor: cur }} opacity={e.opacity ?? 1}>
      <rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />
      {e.type === "logo" && e.plate && (() => { const p = plateRect(e); return <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={p.r} fill={e.plate.fill} opacity={e.plate.opacity ?? 1} />; })()}
      {crop && e.radius > 0 && <defs><clipPath id={`${idp}-r-${e.id}`}><rect x={e.x} y={e.y} width={e.w} height={e.h} rx={e.radius} /></clipPath></defs>}
      {crop
        ? <svg clipPath={e.radius > 0 ? `url(#${idp}-r-${e.id})` : undefined} x={e.x} y={e.y} width={e.w} height={e.h} viewBox={`${crop.sx} ${crop.sy} ${crop.sw} ${crop.sh}`} preserveAspectRatio="none"><image href={e.src} width={e.iw} height={e.ih} /></svg>
        : <image href={e.src} x={e.x} y={e.y} width={e.w} height={e.h} preserveAspectRatio={aspectMode(e)} />}
    </g>
  );
}

let pvSeq = 0;
export function DesignPreview({ doc }) {
  const [idp] = React.useState(() => "pv" + ++pvSeq);
  return (
    <svg viewBox={`0 0 ${doc.width} ${doc.height}`} className="dprev" role="img" aria-label="Design preview">
      <defs><clipPath id={idp + "clip"}><rect width={doc.width} height={doc.height} /></clipPath></defs>
      <rect width={doc.width} height={doc.height} fill={doc.background} />
      <g clipPath={`url(#${idp}clip)`}>{doc.elements.filter((e) => !e.hidden).map((e) => <ElementSVG key={e.id} e={e} idp={idp} />)}</g>
    </svg>
  );
}

/* ---------- exporters ---------- */
const exportable = (D) => D.elements.filter((e) => !e.hidden && !e.placeholder);
export function buildSVG(D) {
  const vis = exportable(D);
  const fams = [...new Set(vis.filter((e) => e.type === "text").map((e) => e.fontFamily))];
  const custom = fams.filter((f) => !GOOGLE_FONTS[f] && CUSTOM_FONTS[f]);
  const gurl = fontsURL(fams);
  const out = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${D.width}" height="${D.height}" viewBox="0 0 ${D.width} ${D.height}">`);
  out.push(`<title>AI Creative Studio design</title>`);
  const grads = vis.filter((e) => e.type === "shape" && e.gradient).map((e) => { const d = GDIR[e.gradient.direction] || GDIR.down; return `<linearGradient id="g-${esc(e.id)}" x1="${d[0]}" y1="${d[1]}" x2="${d[2]}" y2="${d[3]}"><stop offset="0" stop-color="${esc(e.fill === "none" ? "#000000" : e.fill)}" stop-opacity="${e.gradient.fromOpacity ?? 1}"/><stop offset="1" stop-color="${esc(e.gradient.to)}" stop-opacity="${e.gradient.toOpacity ?? 1}"/></linearGradient>`; });
  const style = gurl || custom.length ? `<style>${gurl ? `@import url('${esc(gurl)}');` : ""}${custom.map((f) => `@font-face{font-family:'${esc(f)}';src:url(${CUSTOM_FONTS[f]}) format('${fontFormat(CUSTOM_FONTS[f])}');}`).join("")}</style>` : "";
  if (style || grads.length) out.push(`<defs>${style}${grads.join("")}</defs>`);
  out.push(`<rect id="background" width="${D.width}" height="${D.height}" fill="${esc(D.background)}"/>`);
  for (const e of vis) {
    const meta = `id="${esc(e.id)}" data-name="${esc(e.name)}"`;
    const op = e.opacity != null && e.opacity < 1 ? ` opacity="${e.opacity}"` : "";
    if (e.type === "text") {
      const b = textBox(e); const [anchor, ax] = anchorOf(e, b.w);
      out.push(`<text ${meta} font-family="'${esc(e.fontFamily)}', sans-serif" font-size="${e.fontSize}" font-weight="${e.fontWeight}"${e.letterSpacing ? ` letter-spacing="${e.letterSpacing}"` : ""} fill="${esc(e.fill)}" text-anchor="${anchor}"${op} xml:space="preserve">` +
        lineRuns(e, b.lines).map((rs, i) => `<tspan x="${+ax.toFixed(2)}" y="${+baseline(e, i).toFixed(2)}">${rs.map((q) => (q.fill ? `<tspan fill="${esc(q.fill)}">${esc(q.s)}</tspan>` : esc(q.s))).join("")}</tspan>`).join("") + `</text>`);
    } else if (e.type === "shape") {
      const fill = e.gradient ? `url(#g-${esc(e.id)})` : esc(e.fill || "none");
      const sh = e.shadow ? `<filter id="s-${esc(e.id)}" x="-25%" y="-25%" width="150%" height="170%"><feDropShadow dx="0" dy="${+(e.shadow.y || 0)}" stdDeviation="${+((e.shadow.blur || 0) / 2)}" flood-color="${esc(e.shadow.color || "#000000")}" flood-opacity="${+(e.shadow.opacity ?? 0.25)}"/></filter>` : "";
      if (sh) out.push(`<defs>${sh}</defs>`);
      const paint = `fill="${fill}"${e.strokeWidth > 0 ? ` stroke="${esc(e.stroke)}" stroke-width="${e.strokeWidth}"` : ""}${op}${sh ? ` filter="url(#s-${esc(e.id)})"` : ""}`;
      out.push(e.shape === "tick"
        ? `<path ${meta} d="${tickD(e)}" fill="none" stroke="${esc(e.stroke || e.fill)}" stroke-width="${e.strokeWidth || Math.max(2, e.w * 0.11)}" stroke-linecap="round" stroke-linejoin="round"${op}/>`
        : e.shape === "icon"
        ? `<path ${meta} d="${esc(e.d)}" transform="${iconT(e)}" fill="none" stroke="${esc(e.stroke || e.fill)}" stroke-width="${e.strokeWidth || 1.7}" stroke-linecap="round" stroke-linejoin="round"${op}/>`
        : e.shape === "ellipse"
        ? `<ellipse ${meta} cx="${e.x + e.w / 2}" cy="${e.y + e.h / 2}" rx="${e.w / 2}" ry="${e.h / 2}" ${paint}/>`
        : `<rect ${meta} x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="${Math.min(e.radius || 0, e.w / 2, e.h / 2)}" ${paint}/>`);
    } else if (e.fit === "cover" && e.iw && e.ih && e.type !== "logo") {
      const c = coverCrop(e, e.iw, e.ih);
      if (e.radius > 0) out.push(`<defs><clipPath id="r-${esc(e.id)}"><rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="${e.radius}"/></clipPath></defs>`);
      if (e.radius > 0) out.push(`<g clip-path="url(#r-${esc(e.id)})">`);
      out.push(`<svg ${meta} x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" viewBox="${+c.sx.toFixed(2)} ${+c.sy.toFixed(2)} ${+c.sw.toFixed(2)} ${+c.sh.toFixed(2)}" preserveAspectRatio="none"${op}><image width="${e.iw}" height="${e.ih}" href="${esc(e.src)}" xlink:href="${esc(e.src)}"/></svg>${e.radius > 0 ? "</g>" : ""}`);
    } else {
      /* the backing plate is drawn just behind the logo; the logo stays one named, positioned layer (the original artwork) */
      if (e.type === "logo" && e.plate) { const p = plateRect(e); out.push(`<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.r}" fill="${esc(e.plate.fill)}"${(e.opacity ?? 1) * (e.plate.opacity ?? 1) < 1 ? ` opacity="${(e.opacity ?? 1) * (e.plate.opacity ?? 1)}"` : ""}/>`); }
      out.push(`<image ${meta} x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" preserveAspectRatio="${aspectMode(e)}"${op} href="${esc(e.src)}" xlink:href="${esc(e.src)}"/>`);
    }
  }
  out.push(`</svg>`);
  return out.join("\n");
}

/* draw a design onto a 2D canvas (PNG export and contrast analysis) */
export async function drawDoc(ctx, D, opt = {}) {
  ctx.save(); ctx.scale(opt.scale || 1, opt.scale || 1);
  ctx.fillStyle = D.background; ctx.fillRect(0, 0, D.width, D.height);
  for (const e of D.elements) {
    if (e.hidden || (opt.exportOnly && e.placeholder)) continue;
    if (opt.skipText && e.type === "text") continue;
    if (opt.skip && opt.skip.has(e.id)) continue;
    if (opt.until && e.id === opt.until) break;
    ctx.save(); ctx.globalAlpha = e.opacity ?? 1;
    if (e.type === "text") {
      const b = textBox(e); const [anchor, ax] = anchorOf(e, b.w);
      ctx.font = fontStr(e); if (HAS_LS) ctx.letterSpacing = (e.letterSpacing || 0) + "px";
      ctx.fillStyle = e.fill; ctx.textBaseline = "alphabetic";
      ctx.textAlign = anchor === "middle" ? "center" : anchor === "end" ? "right" : "left";
      if (!e.accent) b.lines.forEach((l, i) => ctx.fillText(l, ax, baseline(e, i)));
      else { ctx.textAlign = "left"; lineRuns(e, b.lines).forEach((rs, i) => { let x = anchor === "middle" ? ax - b.widths[i] / 2 : anchor === "end" ? ax - b.widths[i] : ax; for (const q of rs) { ctx.fillStyle = q.fill || e.fill; ctx.fillText(q.s, x, baseline(e, i)); x += ctx.measureText(q.s).width; } }); }
    } else if (e.type === "shape") {
      if (e.shape === "tick") { ctx.beginPath(); TICK.forEach(([a, b], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, e.x + a * e.w, e.y + b * e.h)); ctx.strokeStyle = e.stroke || e.fill; ctx.lineWidth = e.strokeWidth || Math.max(2, e.w * 0.11); ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke(); ctx.restore(); continue; }
      if (e.shape === "icon") { ctx.translate(e.x, e.y); ctx.scale(e.w / 24, e.h / 24); ctx.strokeStyle = e.stroke || e.fill; ctx.lineWidth = e.strokeWidth || 1.7; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke(new Path2D(e.d)); ctx.restore(); continue; }
      ctx.beginPath();
      if (e.shape === "ellipse") ctx.ellipse(e.x + e.w / 2, e.y + e.h / 2, e.w / 2, e.h / 2, 0, 0, Math.PI * 2);
      else { const r = Math.min(e.radius || 0, e.w / 2, e.h / 2); if (ctx.roundRect) ctx.roundRect(e.x, e.y, e.w, e.h, r); else ctx.rect(e.x, e.y, e.w, e.h); }
      if (e.shadow) { ctx.save(); ctx.shadowColor = hexA(e.shadow.color || "#000000", e.shadow.opacity ?? 0.25); ctx.shadowBlur = (e.shadow.blur || 0) * (opt.scale || 1); ctx.shadowOffsetY = (e.shadow.y || 0) * (opt.scale || 1); }
      if (e.gradient) {
        const d = GDIR[e.gradient.direction] || GDIR.down;
        const gr = ctx.createLinearGradient(e.x + d[0] * e.w, e.y + d[1] * e.h, e.x + d[2] * e.w, e.y + d[3] * e.h);
        gr.addColorStop(0, hexA(e.fill === "none" ? "#000000" : e.fill, e.gradient.fromOpacity ?? 1)); gr.addColorStop(1, hexA(e.gradient.to, e.gradient.toOpacity ?? 1));
        ctx.fillStyle = gr; ctx.fill();
      } else if (e.fill && e.fill !== "none") { ctx.fillStyle = e.fill; ctx.fill(); }
      if (e.shadow) ctx.restore();
      if (e.strokeWidth > 0) { ctx.strokeStyle = e.stroke; ctx.lineWidth = e.strokeWidth; ctx.stroke(); }
    } else if (e.placeholder) {
      ctx.fillStyle = "#e4e7eb"; ctx.fillRect(e.x, e.y, e.w, e.h);
    } else {
      if (e.type === "logo" && e.plate) { const p = plateRect(e); ctx.save(); ctx.globalAlpha *= e.plate.opacity ?? 1; ctx.fillStyle = e.plate.fill; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(p.x, p.y, p.w, p.h, p.r); else ctx.rect(p.x, p.y, p.w, p.h); ctx.fill(); ctx.restore(); }
      const img = await loadImg(e.src); const iw = img.naturalWidth || e.iw || e.w, ih = img.naturalHeight || e.ih || e.h;
      const mode = aspectMode(e);
      if (mode === "none") ctx.drawImage(img, e.x, e.y, e.w, e.h);
      else if (mode.endsWith("meet")) { const k = Math.min(e.w / iw, e.h / ih); ctx.drawImage(img, e.x + (e.w - iw * k) / 2, e.y + (e.h - ih * k) / 2, iw * k, ih * k); }
      else { const c = coverCrop(e, iw, ih); if (e.radius > 0 && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(e.x, e.y, e.w, e.h, e.radius); ctx.clip(); } ctx.drawImage(img, c.sx, c.sy, c.sw, c.sh, e.x, e.y, e.w, e.h); }
    }
    ctx.restore();
  }
  ctx.restore();
}
export async function buildPNG(D) {
  const c = document.createElement("canvas"); c.width = D.width; c.height = D.height;
  const ctx = c.getContext("2d");
  for (const e of D.elements) if (e.type === "text" && !e.hidden) { try { await document.fonts.load(fontStr(e)); } catch (_) {} }
  await drawDoc(ctx, D, { exportOnly: true });
  return new Promise((res) => c.toBlob(res, "image/png"));
}
/* make sure every font a design (or a brand) uses has loaded before measuring */
export async function ensureFonts(list) {
  const jobs = list.map(([f, w]) => document.fonts.load(`${w} 40px "${f}"`).catch(() => {}));
  await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 4000))]);
}
