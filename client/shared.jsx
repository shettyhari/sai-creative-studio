const { useState, useEffect } = React;

/* ---------- fonts ---------- */
export const GOOGLE_FONTS = {
  Inter: [300, 400, 500, 600, 700, 800],
  Poppins: [300, 400, 500, 600, 700, 800],
  Montserrat: [300, 400, 500, 600, 700, 800],
  "Playfair Display": [400, 500, 600, 700, 800],
  Oswald: [300, 400, 500, 600, 700],
  Lora: [400, 500, 600, 700],
  Roboto: [300, 400, 500, 700],
  "Open Sans": [300, 400, 500, 600, 700, 800],
  Lato: [300, 400, 700],
  Raleway: [300, 400, 500, 600, 700, 800],
  "DM Sans": [300, 400, 500, 600, 700, 800],
  "Work Sans": [300, 400, 500, 600, 700, 800],
  Nunito: [300, 400, 500, 600, 700, 800],
  Merriweather: [300, 400, 700],
  "Libre Baskerville": [400, 700],
  "Bebas Neue": [400],
};
/* fonts uploaded inside brand kits: family -> data URL */
export const CUSTOM_FONTS = {};
export const weightsFor = (f) => GOOGLE_FONTS[f] || [400, 700];
export const closestWeight = (f, w) => weightsFor(f).reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
export const WEIGHT_NAME = { 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra bold" };
export function fontsURL(families) {
  const g = families.filter((f) => GOOGLE_FONTS[f]);
  if (!g.length) return "";
  return "https://fonts.googleapis.com/css2?" + g.map((f) => "family=" + f.replace(/ /g, "+") + ":wght@" + GOOGLE_FONTS[f].join(";")).join("&") + "&display=swap";
}
export async function registerFont(family, data) {
  if (CUSTOM_FONTS[family] === data) return;
  const ff = new FontFace(family, `url(${data})`);
  await ff.load();
  document.fonts.add(ff);
  CUSTOM_FONTS[family] = data;
}
export const fontFormat = (data) => { const m = /^data:([^;,]*)/.exec(data || ""); const t = (m && m[1]) || ""; return t.includes("woff2") ? "woff2" : t.includes("woff") ? "woff" : t.includes("otf") || t.includes("opentype") ? "opentype" : "truetype"; };

/* ---------- helpers ---------- */
export const uid = (p = "el") => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export const r1 = (n) => Math.round(n);
export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
export const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || "");
export function isDark(hex) {
  if (!isHex(hex)) return false;
  const n = parseInt(hex.slice(1), 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}
export const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
export function findRestricted(text, words) {
  const t = String(text || "");
  return (words || []).filter((w) => w && new RegExp("(^|[^\\p{L}\\p{N}])" + w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=$|[^\\p{L}\\p{N}])", "iu").test(t));
}

/* ---------- images ---------- */
const imgCache = {};
export const loadImg = (src) => imgCache[src] || (imgCache[src] = new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = (e) => { delete imgCache[src]; rej(e); }; i.src = src; }));
export const fileToURL = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
/* keepOriginal: logos are never resized or re-encoded */
export async function readImage(file, keepOriginal) {
  if (!file || !file.type.startsWith("image/")) throw new Error("not-image");
  let src = await fileToURL(file);
  const img = await loadImg(src);
  let w = img.naturalWidth || 600, h = img.naturalHeight || 600;
  if (!keepOriginal && file.type !== "image/svg+xml" && Math.max(w, h) > 2400) {
    const k = 2400 / Math.max(w, h); w = r1(w * k); h = r1(h * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    src = file.type === "image/png" || file.type === "image/webp" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.9);
  }
  return { src, w, h };
}

/* ---------- icons ---------- */
const P = {
  text: "M5 6h14M12 6v13M9 19h6", image: "M3 5h18v14H3zM21 16l-5-5-9 8", logo: "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", eyeOff: "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4", unlock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.8-1.2",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3", up: "M12 19V5M5 12l7-7 7 7", down: "M12 5v14M19 12l-7 7-7-7",
  top: "M5 4h14M12 20V8M6 14l6-6 6 6", bottom: "M5 20h14M12 4v12M6 10l6 6 6-6",
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3", redo: "M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16", download: "M12 4v12M7 11l5 5 5-5M4 20h16", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  alignL: "M4 6h16M4 10h10M4 14h16M4 18h10", alignC: "M4 6h16M7 10h10M4 14h16M7 18h10", alignR: "M4 6h16M10 10h10M4 14h16M10 18h10",
  close: "M6 6l12 12M18 6L6 18", brand: "M3 12l9-9h8v8l-9 9zM16 8h.01", warn: "M12 4l9 16H3zM12 10v4M12 17h.01",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5", palette: "M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8zM7.5 11h.01M10 7h.01M15 7.5h.01",
  font: "M4 20L10 4h1l6 16M6.5 14h8", sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z", rect: "M4 6h16v12H4z", circle: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z", replace: "M4 7h11l-3-3M20 17H9l3 3", check: "M5 12l5 5 9-10", edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
};
export const Icon = ({ n, s = 18 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
);

/* ---------- inputs ---------- */
export function Num({ label, value, onChange, min = -99999, max = 99999, lazy = false, dec = 0 }) {
  const [s, setS] = useState(String(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setS(String(value)); }, [value, focus]);
  const apply = (str) => { const n = parseFloat(str); const k = 10 ** dec; if (Number.isFinite(n)) onChange(clamp(Math.round(n * k) / k, min, max)); };
  return (
    <label className="num">
      <span>{label}</span>
      <input type="number" inputMode={dec ? "decimal" : "numeric"} step={dec ? 1 / 10 ** dec : 1} value={focus ? s : String(value)}
        onFocus={() => { setFocus(true); setS(String(value)); }}
        onBlur={() => { setFocus(false); if (lazy) apply(s); }}
        onKeyDown={(e) => { if (e.key === "Enter") { apply(s); e.currentTarget.blur(); } }}
        onChange={(e) => { setS(e.target.value); if (!lazy) apply(e.target.value); }} />
    </label>
  );
}
export function ColorField({ label, value, onChange, palette }) {
  const [s, setS] = useState(value);
  useEffect(() => setS(value), [value]);
  return (
    <div className="field">
      <span className="lbl">{label}</span>
      {palette && palette.length > 0 && (
        <div className="bpal" aria-label="Brand colours">
          {palette.map((c, i) => <button key={c + i} className={"bsw" + ((value || "").toLowerCase() === c.toLowerCase() ? " on" : "")} style={{ background: c }} title={"Brand colour " + c} aria-label={"Brand colour " + c} onClick={() => onChange(c.toLowerCase())}></button>)}
        </div>
      )}
      <div className="color">
        <input type="color" value={isHex(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <input type="text" value={s} spellCheck="false" onChange={(e) => { setS(e.target.value); if (isHex(e.target.value)) onChange(e.target.value.toLowerCase()); }} />
      </div>
    </div>
  );
}
/* a list of short entries (headlines, restricted words, facts) */
export function ListEditor({ items, onChange, placeholder, tags, addLabel = "Add" }) {
  const [v, setV] = useState("");
  const add = () => { const t = v.trim(); if (!t) return; if (!items.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...items, t]); setV(""); };
  return (
    <div className="list">
      <div className="addrow">
        <input type="text" value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button className="tool" onClick={add} disabled={!v.trim()}><Icon n="plus" s={16} />{addLabel}</button>
      </div>
      {items.length > 0 && (
        <ul className={tags ? "tags" : "items"}>
          {items.map((t, i) => (
            <li key={t + i}><span>{t}</span><button className="mini" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={"Remove " + t} title="Remove"><Icon n="close" s={14} /></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
