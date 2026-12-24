/* Originality against the uploaded reference.
   1. pixelSimilarity — measurable, deterministic: structure (normalised cross-correlation of a blurred 32×32 luminance
      map), edge layout (4×4 cells × 8 orientation bins) and colour layout (8×8). Detects a reused or lightly altered
      reference image (the reference itself scores ≈1.0; unrelated photos ≈0.0–0.5).
   2. originalityPrompt — visual comparison by the vision model: whether the new photograph replicates the reference's
      specific scene (setting, people, poses, camera angle, arrangement). Pixel statistics cannot see "the same family in
      front of the same shopfront", so both are used. Intentionally preserved logos and supplied products don't count.
   Brand-agnostic. */

const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("image could not be read")); i.src = src; });

function grab(img, rect, w, h) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d");
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const r = rect || { x: 0, y: 0, w: 1, h: 1 };
  x.drawImage(img, r.x * iw, r.y * ih, r.w * iw, r.h * ih, 0, 0, w, h);
  return x.getImageData(0, 0, w, h).data;
}
/* centre crop of the image that has the aspect ratio `ar` (fractions of the image) */
const cropTo = (img, ar) => { const iar = img.naturalWidth / img.naturalHeight; return iar > ar ? { x: (1 - ar / iar) / 2, y: 0, w: ar / iar, h: 1 } : { x: 0, y: (1 - iar / ar) / 2, w: 1, h: iar / ar }; };

function features(img, rect) {
  const L = (d, n) => { const o = new Float32Array(n * n); for (let i = 0; i < n * n; i++) o[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255; return o; };
  const g = L(grab(img, rect, 32, 32), 32);
  /* 3×3 box blur */
  const b = new Float32Array(1024);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < 32 && xx >= 0 && xx < 32) { s += g[yy * 32 + xx]; n++; } } b[y * 32 + x] = s / n; }
  const e = L(grab(img, rect, 64, 64), 64); const hog = new Float32Array(128);
  for (let y = 1; y < 63; y++) for (let x = 1; x < 63; x++) {
    const gx = e[y * 64 + x + 1] - e[y * 64 + x - 1], gy = e[(y + 1) * 64 + x] - e[(y - 1) * 64 + x];
    const m = Math.hypot(gx, gy); if (!m) continue; const a = ((Math.atan2(gy, gx) % Math.PI) + Math.PI) % Math.PI;
    hog[((y >> 4) * 4 + (x >> 4)) * 8 + Math.min(7, Math.floor(a / Math.PI * 8))] += m;
  }
  for (let c = 0; c < 16; c++) { let n = 0; for (let k = 0; k < 8; k++) n += hog[c * 8 + k] ** 2; n = Math.sqrt(n) || 1; for (let k = 0; k < 8; k++) hog[c * 8 + k] /= n; }
  const col = grab(img, rect, 8, 8);
  return { b, hog, col };
}
function ncc(a, b) { let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length; let s = 0, sa = 0, sb = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; } return s / (Math.sqrt(sa * sb) || 1); }

/* 0–1; refRect: the photograph's area inside the reference advertisement (fractions), when known */
export async function pixelSimilarity(refSrc, imgSrc, refRect) {
  const [r, g] = await Promise.all([loadImg(refSrc), loadImg(imgSrc)]);
  const rr = refRect && refRect.w > 0.2 && refRect.h > 0.2 ? refRect : null;
  const ar = (rr ? rr.w * r.naturalWidth : r.naturalWidth) / (rr ? rr.h * r.naturalHeight : r.naturalHeight);
  const A = features(r, rr), B = features(g, cropTo(g, ar));
  const structure = Math.max(0, ncc(A.b, B.b));
  let edges = 0; for (let c = 0; c < 16; c++) { let s = 0; for (let k = 0; k < 8; k++) s += A.hog[c * 8 + k] * B.hog[c * 8 + k]; edges += s / 16; }
  let dc = 0; for (let i = 0; i < 64; i++) for (let k = 0; k < 3; k++) dc += Math.abs(A.col[i * 4 + k] - B.col[i * 4 + k]) / 255;
  const colour = Math.max(0, 1 - (dc / 192) * 3);
  /* a re-used image matches on all three; any one alone is common between unrelated photos */
  const score = Math.min(structure, edges, colour * 1.1);
  return { score: Math.round(score * 1000) / 1000, structure: Math.round(structure * 1000) / 1000, edges: Math.round(edges * 1000) / 1000, colour: Math.round(colour * 1000) / 1000 };
}
export const REUSED = 0.9; /* the reference itself, re-encoded, resized or lightly edited */

export function originalityPrompt({ preserved = [] } = {}) {
  return `ORIGINALITY CHECK. Image 1 is a reference advertisement a designer was inspired by. Image 2 is a NEW photograph made for a different advertisement.
It is GOOD if image 2 shares the reference's mood, lighting, colour feel, quality and general genre (e.g. "a family at a café").
It is BAD if image 2 replicates the reference's SPECIFIC scene: the same building/shopfront/room and its layout, the same group of people in the same arrangement, the same poses or action, the same camera angle and framing, or the same overall arrangement of the picture.${preserved.length ? ` Ignore these intentionally preserved items: ${preserved.join(", ")}.` : ""}
Ignore any text, logos and graphic panels in image 1.
Reply with ONLY JSON: {"copied":0-100 (0 = clearly a different scene, 100 = the same scene recreated),"sameSetting":true|false,"samePeopleOrPoses":true|false,"sameCameraAngle":true|false,"sameArrangement":true|false,"differences":"one short sentence","avoid":"one short sentence naming what to change to make it clearly different"}`;
}
export const COPIED = 60;
export function readOriginality(raw) {
  if (!raw || typeof raw !== "object") return null;
  const n = Math.max(0, Math.min(100, Math.round(Number(raw.copied))));
  if (!Number.isFinite(n)) return null;
  const flags = ["sameSetting", "samePeopleOrPoses", "sameCameraAngle", "sameArrangement"].filter((k) => raw[k] === true);
  return { copied: n, flags, avoid: String(raw.avoid || "").slice(0, 240), differences: String(raw.differences || "").slice(0, 240), tooClose: n >= COPIED || flags.length >= 3 };
}
