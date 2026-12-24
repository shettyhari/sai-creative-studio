/* AI-safe image copies.
   Brand kits keep every upload exactly as uploaded (full-size photos, SVG logos) for editing and export.
   Before an image is sent to the AI, this makes a compatible copy:
   - any format the browser can open (PNG, JPG, WEBP, GIF, SVG, AVIF, BMP, ICO…) → PNG or JPEG
   - longest side at most 2048px, file at most ~4 MB (compressed step by step if needed)
   - real file type checked from its bytes, not trusted from the name or label
   The original is never changed. Errors name the exact image and the reason. */
export const AI_MAX_SIDE = 2048;
export const AI_MAX_BYTES = 4e6;
const DIRECT = ["image/png", "image/jpeg", "image/webp"];

const mb = (n) => (n / 1e6).toFixed(n < 1e6 ? 2 : 1) + " MB";
export const blobToDataURL = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

/* the real type, from the first bytes */
export function sniffType(b64head) {
  let s = ""; try { s = atob(String(b64head).slice(0, 64).replace(/[^A-Za-z0-9+/]/g, "").slice(0, 48)); } catch (_) { return ""; }
  const at = (i) => s.charCodeAt(i);
  if (at(0) === 0x89 && s.slice(1, 4) === "PNG") return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (s.slice(0, 4) === "RIFF" && s.slice(8, 12) === "WEBP") return "image/webp";
  if (s.slice(0, 4) === "GIF8") return "image/gif";
  if (s.slice(0, 2) === "BM") return "image/bmp";
  if (s.slice(4, 8) === "ftyp") return /avif|avis/.test(s.slice(8, 12)) ? "image/avif" : /hei|mif1|msf1/.test(s.slice(8, 12)) ? "image/heic" : "";
  if (s.slice(0, 4) === "II*\u0000" || s.slice(0, 4) === "MM\u0000*") return "image/tiff";
  if (/^\s*(<\?xml|<svg|<!--)/i.test(s)) return "image/svg+xml";
  return "";
}

function aiImageError(label, reason) {
  return { code: "image_rejected", message: `The ${label} couldn't be sent to the AI: ${reason}`, label };
}

const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("decode")); i.src = src; });
const canvasBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));

function hasAlpha(img, w, h) {
  const s = Math.min(1, 256 / Math.max(w, h)); const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext("2d"); g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

const cache = new Map();
const keyOf = (s) => s.length + ":" + s.slice(0, 80) + s.slice(-80);

/* input: data URL string or Blob. label: e.g. 'brand reference image "DSC06159.JPG"'. Returns a data URL. */
export async function prepareAiImage(input, label = "image") {
  let data;
  if (typeof input === "string") data = input;
  else if (input && typeof input.size === "number") data = await blobToDataURL(input);
  else throw aiImageError(label, "it isn't an image file.");
  const k = keyOf(data); if (cache.has(k)) return cache.get(k);

  const m = /^data:([^;,]*)((?:;[^;,]*)*),/.exec(data);
  if (!m) throw aiImageError(label, "it isn't stored as an image.");
  const isB64 = /;base64/i.test(m[2]);
  const body = data.slice(m[0].length);
  const declared = m[1].toLowerCase().replace("image/jpg", "image/jpeg");
  const real = isB64 ? sniffType(body) || declared : declared;
  const bytes = isB64 ? Math.floor(body.replace(/\s/g, "").length * 0.75) : body.length;
  if (!bytes) throw aiImageError(label, "the file is empty.");
  if (!/^image\//.test(real) && !/^image\//.test(declared)) throw aiImageError(label, `it is a ${declared || "non-image"} file, not an image.`);

  /* open it (browser decodes PNG, JPG, WEBP, GIF, SVG, AVIF, BMP, ICO) */
  let src = data;
  if (isB64 && real && real !== declared) src = `data:${real};base64,${body.replace(/\s/g, "")}`; /* fix a wrong label */
  let img;
  try { img = await load(src); }
  catch (_) {
    const kind = { "image/heic": "HEIC (iPhone)", "image/tiff": "TIFF" }[real] || (real || declared || "unknown").replace("image/", "").toUpperCase();
    throw aiImageError(label, `it is a ${kind} file (${mb(bytes)}) that the browser can't open. Save it as JPG or PNG and upload it again.`);
  }
  let w = img.naturalWidth || 0, h = img.naturalHeight || 0;
  if (real === "image/svg+xml" && (!w || !h)) { w = 1024; h = 1024; }
  if (!w || !h) throw aiImageError(label, "it has no visible size.");

  /* already compatible and small enough: send as is (clean base64, correct type) */
  if (isB64 && DIRECT.includes(real) && bytes <= AI_MAX_BYTES && Math.max(w, h) <= AI_MAX_SIDE) {
    const out = `data:${real};base64,${body.replace(/\s/g, "")}`;
    cache.set(k, out); return out;
  }

  /* convert: resize to ≤2048px, PNG if transparent, otherwise JPEG; compress until ≤4 MB */
  let s = Math.min(1, AI_MAX_SIDE / Math.max(w, h));
  const alpha = (() => { try { return hasAlpha(img, w, h); } catch (_) { return false; } })();
  for (let step = 0; step < 8; step++) {
    const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    const g = c.getContext("2d");
    if (!alpha) { g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height); }
    g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, c.width, c.height);
    const q = [0.9, 0.85, 0.8, 0.75, 0.7, 0.7, 0.65, 0.6][step];
    const blob = await canvasBlob(c, alpha ? "image/png" : "image/jpeg", alpha ? undefined : q);
    if (!blob) throw aiImageError(label, "it couldn't be converted.");
    if (blob.size <= AI_MAX_BYTES) { const out = await blobToDataURL(blob); if (cache.size > 30) cache.clear(); cache.set(k, out); return out; }
    s *= alpha ? 0.75 : 0.85;
  }
  throw aiImageError(label, `it is still larger than ${mb(AI_MAX_BYTES)} after compression.`);
}

export function dataToBlob(d) {
  const [hd, b] = d.split(","); const mime = (hd.match(/data:([^;]+)/) || [])[1] || "image/png";
  const bin = atob(b); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: mime });
}
