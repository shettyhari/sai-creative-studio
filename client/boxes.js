/* Reads the boxes an AI model reports for things in an image. Brand- and provider-agnostic.
   The studio always asks for fractions (0–1), but vision models are trained on different scales and some answer in
   their own: 0–1000, percentages or pixels, sometimes as corners. The scale is worked out ONCE from the whole reply
   and every box is converted to fractions. A box that can't be trusted is returned as null ("position unknown"):
   it is never squeezed into the frame, which used to turn an off-scale answer into a zero-size box in the corner. */
const num = (v) => (v === null || v === undefined || v === "" || typeof v === "boolean" ? NaN : Number(typeof v === "string" ? v.replace("%", "") : v));
const KEYS = ["x", "y", "w", "h"];
/* any accepted spelling -> {a:[x, y, third, fourth], corners} in the reply's own scale */
function parts(b) {
  if (!b || typeof b !== "object") return null;
  if (Array.isArray(b)) return null; /* a bare list doesn't say whether x or y comes first: not guessed */
  const native = b.box_2d; /* documented order: [ymin, xmin, ymax, xmax] */
  if (Array.isArray(native) && native.length === 4) { const [y0, x0, y1, x1] = native.map(num); return ok([x0, y0, x1, y1], true); }
  const pick = (...names) => { for (const n of names) if (b[n] !== undefined) return num(b[n]); return NaN; };
  const x1 = pick("x2", "xmax", "x_max", "right"), y1 = pick("y2", "ymax", "y_max", "bottom");
  if (Number.isFinite(x1) && Number.isFinite(y1)) return ok([pick("x", "x1", "xmin", "x_min", "left"), pick("y", "y1", "ymin", "y_min", "top"), x1, y1], true);
  return ok([num(b.x), num(b.y), pick("w", "width"), pick("h", "height")], false);
}
const ok = (a, corners) => (a.every(Number.isFinite) && a.every((v) => v >= -0.5) ? { a, corners } : null);

/* the reply's scale as {sx, sy}: what one full image width / height measures; null when it can't be known */
export function boxScale(boxes, size) {
  const ps = boxes.map(parts).filter(Boolean); if (!ps.length) return null;
  const m = Math.max(...ps.flatMap((p) => p.a));
  if (m <= 1.5) return { sx: 1, sy: 1 };
  if (m <= 2) return null;
  const g = m <= 100 ? 100 : m <= 1000 ? 1000 : 0;
  if (g) {
    const over = ps.some((p) => !p.corners && (p.a[0] + p.a[2] > g * 1.02 || p.a[1] + p.a[3] > g * 1.02));
    if (!over) return { sx: g, sy: g };
    /* a left edge plus a width can't pass the far side: either w/h really hold the opposite corner (then that is true of
       every box in the reply), or the numbers are pixels of a larger picture */
    if (ps.every((p) => p.a[2] > p.a[0] && p.a[3] > p.a[1])) return { sx: g, sy: g, corners: true };
  }
  if (size && size.w > 0 && size.h > 0 && ps.every((p) => (p.corners ? p.a[2] : p.a[0] + p.a[2]) <= size.w * 1.02 && (p.corners ? p.a[3] : p.a[1] + p.a[3]) <= size.h * 1.02)) return { sx: size.w, sy: size.h };
  return null;
}
/* one box as fractions, or null when it isn't believable */
export function toFraction(b, scale, { minW = 0.01, minH = 0.005 } = {}) {
  const p = parts(b); if (!p || !scale) return null;
  let [x, y, c, d] = [p.a[0] / scale.sx, p.a[1] / scale.sy, p.a[2] / scale.sx, p.a[3] / scale.sy];
  const asCorners = p.corners || !!scale.corners;
  let w = asCorners ? c - x : c, h = asCorners ? d - y : d;
  if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; }
  if (x >= 1 || y >= 1) return null;
  w = Math.min(w, 1 - x); h = Math.min(h, 1 - y);
  return w > minW && h > minH ? { x, y, w, h } : null;
}
/* the main subject (and faces) of a photograph; null = unknown */
export function readSubject(raw, size) {
  if (!raw || typeof raw !== "object") return null;
  const scale = boxScale([raw.box || raw, raw.face], size);
  const box = toFraction(raw.box || raw, scale, { minW: 0.03, minH: 0.03 }); if (!box) return null;
  const out = { label: String(raw.label || "subject").slice(0, 40), ...box, faces: !!raw.faces };
  const face = toFraction(raw.face, scale, { minW: 0.01, minH: 0.01 }); if (face) out.face = face;
  return out;
}
/* rewrites the x/y/w/h of every listed object to fractions, leaving replies that already use fractions untouched */
export function rescaleBoxes(raw, list, size) {
  const items = list.filter((b) => b && typeof b === "object"); const scale = boxScale(items, size);
  if (!scale || scale.sx === 1) return raw;
  for (const b of items) { const f = toFraction(b, scale, { minW: 0, minH: 0 }); KEYS.forEach((k) => { b[k] = f ? f[k] : 0; }); }
  return raw;
}
/* a saved subject from an earlier creative: one without an area was a misread position, so it counts as unknown */
export const knownSubject = (s) => (s && s.w > 0.01 && s.h > 0.01 ? s : null);
/* the picture's own size, needed when a model answers in pixels */
export const imageSize = (data) => new Promise((ok) => { const i = new Image(); i.onload = () => ok({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => ok(null); i.src = data; });
