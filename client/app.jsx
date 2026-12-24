import { aiOffReason, currentUser, signOut } from "./platform.js";
import { canReflow, reflowDoc, textChanged } from "./reflow.js";
import { db, storage } from "./storage.js";
import {
  GOOGLE_FONTS, CUSTOM_FONTS, weightsFor, closestWeight, WEIGHT_NAME, fontsURL, registerFont, fontFormat,
  uid, clamp, r1, esc, isHex, isDark, findRestricted, loadImg, fileToURL, readImage, Icon, Num, ColorField,
} from "./shared.jsx";
import { BrandManager, BrandPanel, brandPalette, ASSET_CATS } from "./brand.jsx";
import { textBox, box, buildSVG, buildPNG, ElementSVG, coverCrop } from "./layout.jsx";
import { AIPanel } from "./aipanel.jsx";
import { AgentHome } from "./agent.jsx";
const { useState, useRef, useEffect } = React;

/* load every Google font used in the app (font files download only when used) */
(() => { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = fontsURL(Object.keys(GOOGLE_FONTS)); document.head.appendChild(l); })();

/* ---------- constants ---------- */
const PRESETS = [
  { w: 1080, h: 1080, label: "Square", ratio: "1:1" },
  { w: 1080, h: 1350, label: "Portrait", ratio: "4:5" },
  { w: 1080, h: 1920, label: "Story", ratio: "9:16" },
  { w: 1920, h: 1080, label: "Landscape", ratio: "16:9" },
];
const SWATCHES = ["#ffffff", "#f4f1ea", "#111318", "#1f3a5f", "#0f6e5c", "#ff5a36", "#ffd23f", "#7cc6fe", "#f7c6d9", "#6b3fa0"];
const LH = 1.2;
const STORE = "ai-creative-studio-v1";

const DEFAULT_DOC = {
  width: 1080, height: 1080, background: "#1f3a5f",
  elements: [
    { id: uid(), type: "text", name: "Headline", text: "Your big idea\ngoes right here", fontSize: 96, fontWeight: 800, fontFamily: "Poppins", fill: "#ffffff", align: "left", x: 90, y: 380 },
    { id: uid(), type: "text", name: "Subtext", text: "Add your offer, date or call to action", fontSize: 40, fontWeight: 400, fontFamily: "Inter", fill: "#ffd23f", align: "left", x: 90, y: 640 },
  ],
};
const BRAND_DEFAULTS = {
  name: "Untitled brand", aliases: [], industry: "", tagline: "", description: "", audience: "", tone: "",
  primaryColor: "#1f3a5f", secondaryColor: "#ffd23f", extraColors: [], primaryFont: "Poppins", secondaryFont: "Inter",
  logos: { primary: null, secondary: null },
  guidelines: { headlines: [], visual: "", logoUsage: "", restricted: [], facts: [], instructions: "" },
};
const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
function normalizeBrand(b) {
  const g = (b && b.guidelines) || {};
  const s = (v, d = "") => (typeof v === "string" ? v : d);
  return {
    ...BRAND_DEFAULTS, id: b.id, createdAt: +b.createdAt || Date.now(), updatedAt: +b.updatedAt || Date.now(),
    name: s(b.name, "Untitled brand"), aliases: strList(b.aliases).slice(0, 12), industry: s(b.industry), tagline: s(b.tagline), description: s(b.description), audience: s(b.audience), tone: s(b.tone),
    primaryColor: isHex(b.primaryColor) ? b.primaryColor : BRAND_DEFAULTS.primaryColor,
    secondaryColor: isHex(b.secondaryColor) ? b.secondaryColor : BRAND_DEFAULTS.secondaryColor,
    extraColors: strList(b.extraColors).filter(isHex),
    primaryFont: s(b.primaryFont, "Poppins") || "Poppins", secondaryFont: s(b.secondaryFont, "Inter") || "Inter",
    logos: { primary: (b.logos && b.logos.primary) || null, secondary: (b.logos && b.logos.secondary) || null },
    guidelines: { headlines: strList(g.headlines), visual: s(g.visual), logoUsage: s(g.logoUsage), restricted: strList(g.restricted), facts: strList(g.facts), instructions: s(g.instructions) },
  };
}

/* logos are always drawn undistorted inside their box */
const keepsRatio = (e) => e.type === "logo";
/* images whose W/H inputs should move together */
const ratioLocked = (e) => e.type === "logo" || (e.type === "image" && !e.fit && e.lockRatio !== false);

function load() { try { const d = JSON.parse(localStorage.getItem(STORE)); return d && d.elements ? d : null; } catch (_) { return null; } }

/* ================= app ================= */
function App() {
  const [doc, setDoc] = useState(() => load() || DEFAULT_DOC);
  const [sel, setSel] = useState(null);
  const [zoom, setZoom] = useState("fit");
  const [stage, setStage] = useState({ w: 800, h: 600 });
  const [, setTick] = useState(0);
  const [toast, setToast] = useState(null);
  const [guides, setGuides] = useState({ v: false, h: false });
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  /* Phase 2 state */
  const [loaded, setLoaded] = useState(false);
  const [brands, setBrands] = useState([]);
  const [brandId, setBrandId] = useState(null);
  const [assets, setAssets] = useState({});
  const [leftTab, setLeftTab] = useState("design");
  const [manager, setManager] = useState(null);
  const [confirmBox, setConfirmBox] = useState(null);
  const [preview, setPreview] = useState(null);
  /* Phase 3 state */
  const [ai, setAi] = useState({ state: "checking" });
  const sampleRef = useRef(null);
  const replaceIn = useRef();
  const [dockEl, setDockEl] = useState(null);
  /* Phase 4: Creative Agent is the home screen */
  const [mode, setMode] = useState("agent");
  const modeRef = useRef(mode); modeRef.current = mode;

  const docRef = useRef(doc); docRef.current = doc;
  const selRef = useRef(sel); selRef.current = sel;
  const brandsRef = useRef(brands); brandsRef.current = brands;
  const hist = useRef({ past: [], future: [], key: null, t: 0 });
  const drag = useRef(null);
  const stageRef = useRef(); const svgRef = useRef(); const textRef = useRef();
  const imgIn = useRef(); const logoIn = useRef();
  const dlRef = useRef(undefined);
  const toastT = useRef();
  const saveT = useRef({});

  const W = doc.width, H = doc.height;
  const fit = Math.max(0.02, Math.min((stage.w - 4) / W, (stage.h - 4) / H));
  const scale = zoom === "fit" ? fit : zoom;
  const scaleRef = useRef(scale); scaleRef.current = scale;
  const selected = doc.elements.find((e) => e.id === sel) || null;
  const brand = brands.find((b) => b.id === brandId) || null;
  const brandAssets = brand ? assets[brand.id] || [] : [];
  const pal = brandPalette(brand);

  const say = (m) => { setToast(m); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(null), 2800); };
  const bump = () => setTick((t) => t + 1);
  const storageErr = (e) => say(e && e.message ? "Couldn't save: " + e.message : "Couldn't save — the studio server didn't answer");

  /* history */
  const commit = (next, key) => {
    const h = hist.current, now = Date.now();
    if (!(key && key === h.key && now - h.t < 1000)) { h.past.push(docRef.current); if (h.past.length > 100) h.past.shift(); }
    h.future = []; h.key = key || null; h.t = now;
    docRef.current = next; setDoc(next);
  };
  const undo = () => { const h = hist.current; if (!h.past.length) return; h.future.push(docRef.current); const p = h.past.pop(); h.key = null; docRef.current = p; setDoc(p); if (!p.elements.some((e) => e.id === selRef.current)) setSel(null); };
  const redo = () => { const h = hist.current; if (!h.future.length) return; h.past.push(docRef.current); const n = h.future.pop(); h.key = null; docRef.current = n; setDoc(n); };
  const setD = (patch, key) => commit({ ...docRef.current, ...patch }, key);
  /* resizing a studio-made creative rebuilds its composition for the new shape (text edits, photo and logo kept);
     any other design keeps the plain canvas resize. One undo step either way. */
  /* editing the copy of a studio-made creative re-fits the whole composition at the current size, automatically:
     a short pause after typing (or leaving the text box) triggers it; one undo step returns to the unfitted edit */
  const reflowT = useRef({ t: null, busy: false, again: false, key: null });
  const scheduleReflow = (el) => { const R = reflowT.current; R.key = el.contentKey; clearTimeout(R.t); R.t = setTimeout(() => runReflow(), 900); };
  const flushReflow = () => { const R = reflowT.current; if (R.t) { clearTimeout(R.t); R.t = null; runReflow(); } };
  const runReflow = async () => {
    const R = reflowT.current; R.t = null;
    if (R.busy) { R.again = true; return; }
    const d = docRef.current; if (!canReflow(d) || !textChanged(d)) return;
    const bid = (d.elements.find((e) => e.brandId) || {}).brandId; const b = brandsRef.current.find((x) => x.id === bid) || brand; if (!b) return;
    R.busy = true;
    try {
      const r = await reflowDoc(d, d.width, d.height, { brand: b, keepDesign: true });
      if (docRef.current === d) {
        const content = { ...r.doc.engine.content };
        commit({ ...r.doc, engine: { ...r.doc.engine, content } });
        const again = r.doc.elements.find((e) => e.contentKey === R.key); if (again) setSel(again.id);
        say(r.note);
      } else R.again = true;
    } catch (e) { say("Couldn't re-fit the layout automatically (" + (e && e.message ? e.message : "layout error") + ")."); }
    R.busy = false;
    if (R.again) { R.again = false; scheduleReflow({ contentKey: R.key }); }
  };
  const resizeTo = async (w, h) => {
    const d = docRef.current; if (w === d.width && h === d.height) return;
    if (canReflow(d)) {
      const bid = (d.elements.find((e) => e.brandId) || {}).brandId; const b = brandsRef.current.find((x) => x.id === bid) || brand;
      if (b) {
        say(`Re-arranging the layout for ${w}×${h}…`);
        try { const r = await reflowDoc(d, w, h, { brand: b }); commit(r.doc); setSel(null); say(r.note); return; }
        catch (e) { say("Couldn't re-arrange automatically (" + (e && e.message ? e.message : "layout error") + ") — resized the canvas only."); }
      }
    }
    setD({ width: w, height: h });
  };
  /* hand-made changes are remembered so an automatic reflow keeps them (positions of logo/photo, colours and fonts) */
  const handFlags = (patch) => ({ ...(["x", "y", "w", "h"].some((k) => k in patch) ? { userPlaced: true } : {}), ...(["fill", "stroke", "fontFamily", "fontWeight"].some((k) => k in patch) ? { userStyled: true } : {}) });
  const updateEl = (id, patch, key) => commit({ ...docRef.current, elements: docRef.current.elements.map((e) => (e.id === id ? { ...e, ...patch, ...handFlags(patch) } : e)) }, key);
  const addEl = (el) => { commit({ ...docRef.current, elements: [...docRef.current.elements, el] }); setSel(el.id); };
  const removeEl = (id) => { const el = docRef.current.elements.find((e) => e.id === id); if (!el) return; commit({ ...docRef.current, elements: docRef.current.elements.filter((e) => e.id !== id) }); if (selRef.current === id) setSel(null); say(`Deleted "${el.name}" — Ctrl+Z to undo`); };
  const reorder = (id, how) => {
    const els = [...docRef.current.elements]; const i = els.findIndex((e) => e.id === id); if (i < 0) return;
    const [el] = els.splice(i, 1);
    const j = how === "up" ? Math.min(els.length, i + 1) : how === "down" ? Math.max(0, i - 1) : how === "top" ? els.length : 0;
    els.splice(j, 0, el); commit({ ...docRef.current, elements: els });
  };
  const nameFor = (type) => { const base = type === "text" ? "Text" : type === "logo" ? "Logo" : type === "shape" ? "Shape" : "Image"; return `${base} ${docRef.current.elements.filter((e) => e.type === type).length + 1}`; };

  /* adding things */
  const makeText = (text, size, weight, family, extra = {}) => {
    const bg = docRef.current.background;
    const el = { id: uid(), type: "text", name: nameFor("text"), text, fontSize: size, fontWeight: closestWeight(family, weight), fontFamily: family, fill: isDark(bg) ? "#ffffff" : "#111318", align: "left", x: 0, y: 0, ...extra };
    const b = textBox(el); el.x = r1((docRef.current.width - b.w) / 2); el.y = r1((docRef.current.height - b.h) / 2);
    return el;
  };
  const addText = (kind) => {
    const spec = { heading: [96, 800, "Add a heading"], sub: [56, 600, "Add a subheading"], body: [36, 400, "Add a little body text"] }[kind];
    const fam = brand ? (kind === "body" ? brand.secondaryFont : brand.primaryFont) : kind === "body" ? "Inter" : "Poppins";
    addEl(makeText(spec[2], spec[0], spec[1], fam));
  };
  const placeImage = (src, w, h, type, extra = {}) => {
    const D = docRef.current; let k, x, y;
    if (type === "logo") { k = (Math.min(D.width, D.height) * 0.2) / Math.max(w, h); x = r1(D.width * 0.05); y = r1(D.width * 0.05); }
    else { k = Math.min((D.width * 0.7) / w, (D.height * 0.7) / h); }
    const ew = Math.max(8, r1(w * k)), eh = Math.max(8, r1(h * k));
    if (type !== "logo") { x = r1((D.width - ew) / 2); y = r1((D.height - eh) / 2); }
    addEl({ id: uid(), type, name: nameFor(type), src, iw: w, ih: h, x, y, w: ew, h: eh, lockRatio: true, ...extra });
  };
  const addImage = async (file, type) => {
    try {
      const { src, w, h } = await readImage(file, type === "logo");
      placeImage(src, w, h, type);
      say(type === "logo" ? "Logo added to the top-left corner" : "Image added — use Layers to send it behind text");
    } catch (_) { say("That file isn't an image. Try a PNG, JPG, WEBP or SVG."); }
  };

  const addShape = (shape) => {
    const D = docRef.current; const s = Math.round(Math.min(D.width, D.height) * 0.3);
    const fill = pal[0] || "#ff5a36";
    addEl({ id: uid(), type: "shape", shape, name: shape === "ellipse" ? `Circle ${D.elements.filter((e) => e.type === "shape").length + 1}` : nameFor("shape"), x: r1((D.width - s) / 2), y: r1((D.height - s) / 2), w: s, h: s, fill, opacity: 1, radius: 0, stroke: "#111111", strokeWidth: 0, lockRatio: false });
  };
  const replaceSrc = (el, src, iw, ih, assetId) => {
    const patch = { src, assetId, iw, ih, placeholder: false };
    if (el.placeholder) { patch.fit = "cover"; patch.focusX = 0.5; patch.focusY = 0.5; patch.zoom = 1; patch.name = "Product photo"; }
    else if (el.type === "logo" || (el.type === "image" && !el.fit && el.lockRatio !== false)) patch.h = Math.max(1, r1((el.w * ih) / iw));
    updateEl(el.id, patch); say("Image replaced");
  };
  const replaceFromFile = async (file) => {
    const el = docRef.current.elements.find((e) => e.id === selRef.current); if (!el) return;
    try { const { src, w, h } = await readImage(file, el.type === "logo"); replaceSrc(el, src, w, h, undefined); } catch (_) { say("That file isn't an image. Try a PNG, JPG, WEBP or SVG."); }
  };

  /* ---------- AI ---------- */
  const loadDesign = (d, issues) => {
    commit({ ...d, elements: d.elements.map((e) => ({ ...e })) }); setSel(null); setZoom("fit"); setLeftTab("design");
    const n = (issues || []).filter((i) => i.level !== "info").length;
    say(n ? `Design loaded — ${n} quality note${n > 1 ? "s" : ""} to review in the AI tab` : "Design loaded — every element is editable");
  };
  const applyRevision = (d) => { commit({ ...docRef.current, background: d.background, elements: d.elements }); if (!d.elements.some((e) => e.id === selRef.current)) setSel(null); };
  const brandLogos = brand ? ["primary", "secondary"].map((slot) => { const a = brand.logos[slot] && brandAssets.find((x) => x.id === brand.logos[slot]); return a ? { slot, data: a.data, w: a.w || 1, h: a.h || 1 } : null; }).filter(Boolean) : [];

  /* ---------- brand → canvas ---------- */
  const findAsset = (b, id) => (assets[b.id] || []).find((a) => a.id === id);
  const insertLogo = (slot) => {
    if (!brand) return; const a = findAsset(brand, brand.logos[slot]); if (!a) return;
    placeImage(a.data, a.w || 600, a.h || 600, "logo", { brandId: brand.id, brandLogo: true, name: `${brand.name} ${slot} logo` });
    say("Brand logo inserted — it keeps its original shape and colours");
  };
  const insertAsset = (a) => {
    placeImage(a.data, a.w || 600, a.h || 600, "image", { brandId: a.brandId, name: a.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 40) || "Brand image" });
    setPreview(null); say("Added to the canvas");
  };
  const brandText = (kind, text) => {
    if (!brand) return;
    const heading = kind === "heading";
    const el = makeText(text || (heading ? brand.tagline || "Your headline" : "Body text in your brand font"), heading ? 80 : 36, heading ? 700 : 400, heading ? brand.primaryFont : brand.secondaryFont, { brandId: brand.id });
    const bgDark = isDark(docRef.current.background);
    const cand = [brand.primaryColor, brand.secondaryColor, ...brand.extraColors].find((c) => isDark(c) !== bgDark);
    if (cand) el.fill = cand;
    addEl(el);
  };
  const applyColor = (c) => {
    const el = docRef.current.elements.find((e) => e.id === selRef.current);
    if (el && el.type === "text") updateEl(el.id, { fill: c }); else setD({ background: c });
  };
  const brandEls = brand ? doc.elements.filter((e) => e.brandId === brand.id) : [];
  const lockInfo = { count: brandEls.length, allLocked: brandEls.length > 0 && brandEls.every((e) => e.locked) };
  const toggleBrandLock = () => {
    const lock = !lockInfo.allLocked;
    commit({ ...docRef.current, elements: docRef.current.elements.map((e) => (e.brandId === brand.id ? { ...e, locked: lock } : e)) });
    say(lock ? `Locked ${lockInfo.count} brand element${lockInfo.count > 1 ? "s" : ""}` : "Brand elements unlocked");
  };
  const restrictedHits = brand ? [...new Set(doc.elements.filter((e) => e.type === "text" && !e.hidden).flatMap((e) => findRestricted(e.text, brand.guidelines.restricted)))] : [];

  /* ---------- brand kit data ---------- */
  const loadAssets = async (id, force) => {
    if (!id || (!force && assets[id])) return;
    try { const list = await db.byIndex("assets", "brandId", id); list.sort((a, b) => a.createdAt - b.createdAt); setAssets((m) => ({ ...m, [id]: list })); } catch (_) {}
  };
  const writeBrand = (id) => { clearTimeout(saveT.current[id]); saveT.current[id] = setTimeout(() => { const b = brandsRef.current.find((x) => x.id === id); if (b) db.put("brands", b).catch(storageErr); }, 300); };
  const updateBrand = (id, patch) => { setBrands((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch, updatedAt: Date.now() } : b))); writeBrand(id); };
  const createBrand = async (name) => {
    const b = normalizeBrand({ id: uid("br"), name: typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : `Brand ${brandsRef.current.length + 1}` });
    setBrands((bs) => [...bs, b]); setAssets((m) => ({ ...m, [b.id]: [] }));
    try { await db.put("brands", b); } catch (_) { storageErr(); }
    setManager({ id: b.id }); if (!brandId) setBrandId(b.id);
  };
  const deleteBrand = (id) => {
    const b = brandsRef.current.find((x) => x.id === id); if (!b) return;
    setConfirmBox({
      title: `Delete "${b.name}"?`, body: "This removes the brand kit and all of its uploaded logos, fonts and assets from this browser. Designs already on the canvas are not affected. This can't be undone.", ok: "Delete brand",
      run: async () => {
        try { const list = await db.byIndex("assets", "brandId", id); for (const a of list) await db.del("assets", a.id); await db.del("brands", id); } catch (_) {}
        const rest = brandsRef.current.filter((x) => x.id !== id);
        setBrands(rest); setAssets((m) => { const n = { ...m }; delete n[id]; return n; });
        if (brandId === id) setBrandId(null);
        setManager((m) => (m ? { id: rest[0] ? rest[0].id : null } : m));
        say(`Deleted brand "${b.name}"`);
      },
    });
  };
  const saveAsset = async (brandId_, category, file, data, extra = {}) => {
    let w = 0, h = 0;
    if (category !== "font") { const img = await loadImg(data); w = img.naturalWidth || 0; h = img.naturalHeight || 0; }
    const a = { id: uid("as"), brandId: brandId_, category, name: file.name, type: file.type, size: file.size, data, w, h, createdAt: Date.now(), ...extra };
    await db.put("assets", a);
    setAssets((m) => ({ ...m, [brandId_]: [...(m[brandId_] || []), a] }));
    return a;
  };
  const dropAsset = async (a) => { try { await db.del("assets", a.id); } catch (_) {} setAssets((m) => ({ ...m, [a.brandId]: (m[a.brandId] || []).filter((x) => x.id !== a.id) })); };
  const uploadAssets = async (bid, category, files) => {
    let n = 0, bad = 0;
    for (const f of files) {
      if (!f.type.startsWith("image/")) { bad++; continue; }
      try { await saveAsset(bid, category, f, await fileToURL(f)); n++; } catch (_) { bad++; }
    }
    say(n ? `Uploaded ${n} file${n > 1 ? "s" : ""}${bad ? ` · ${bad} skipped (not images)` : ""}` : "No images found in that selection");
  };
  const uploadLogo = async (bid, slot, file) => {
    if (!file.type.startsWith("image/")) { say("Logos must be image files (PNG, SVG, JPG, WEBP)"); return; }
    try {
      const b = brandsRef.current.find((x) => x.id === bid);
      const old = b.logos[slot] && (assets[bid] || []).find((a) => a.id === b.logos[slot]);
      const a = await saveAsset(bid, "logo", file, await fileToURL(file), { slot });
      if (old) await dropAsset(old);
      updateBrand(bid, { logos: { ...brandsRef.current.find((x) => x.id === bid).logos, [slot]: a.id } });
      say(`${slot === "primary" ? "Primary" : "Secondary"} logo saved`);
    } catch (_) { say("That logo couldn't be read or saved"); }
  };
  const removeLogo = async (bid, slot) => {
    const b = brandsRef.current.find((x) => x.id === bid); const a = (assets[bid] || []).find((x) => x.id === b.logos[slot]);
    if (a) await dropAsset(a);
    updateBrand(bid, { logos: { ...b.logos, [slot]: null } });
  };
  const uploadFont = async (bid, field, file) => {
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) { say("Fonts must be .ttf, .otf, .woff or .woff2 files"); return; }
    const family = file.name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} _-]/gu, " ").replace(/\s+/g, " ").trim() || "Brand Font";
    try {
      const data = await fileToURL(file);
      await registerFont(family, data);
      if (!(assets[bid] || []).some((a) => a.category === "font" && a.family === family)) await saveAsset(bid, "font", file, data, { family });
      updateBrand(bid, { [field]: family }); bump();
      say(`Font "${family}" added`);
    } catch (_) { say("That font file couldn't be loaded"); }
  };
  const askDeleteAsset = (a) => setConfirmBox({
    title: `Delete "${a.name}"?`, body: "It will be removed from this brand's asset library. Copies already placed on the canvas stay.", ok: "Delete asset",
    run: async () => { await dropAsset(a); setPreview(null); say("Asset deleted"); },
  });
  const exportBrands = async (ids) => {
    const list = brandsRef.current.filter((b) => ids.includes(b.id)); if (!list.length) return;
    const as = (await Promise.all(list.map((b) => db.byIndex("assets", "brandId", b.id)))).flat();
    const json = JSON.stringify({ app: "AI Creative Studio", kind: "brand-kit", version: 1, exportedAt: new Date().toISOString(), brands: list, assets: as });
    const slug = list.length === 1 ? (list[0].name || "brand").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand" : "all";
    await deliver(`brand-kit-${slug}.json`, json, "json");
  };
  const importBrands = async (file) => {
    try {
      const j = JSON.parse(await file.text());
      if (!j || !Array.isArray(j.brands) || !j.brands.length) throw new Error("bad");
      const idMap = {}, aMap = {};
      const names = new Set(brandsRef.current.map((b) => b.name));
      const nb = j.brands.filter((b) => b && typeof b === "object").map((b) => { const id = uid("br"); idMap[b.id] = id; const n = normalizeBrand({ ...b, id }); if (names.has(n.name)) n.name += " (imported)"; return n; });
      const na = (Array.isArray(j.assets) ? j.assets : []).filter((a) => a && idMap[a.brandId] && typeof a.data === "string" && a.data.startsWith("data:") && ["logo", "font", ...ASSET_CATS.map((c) => c[0])].includes(a.category))
        .map((a) => { const id = uid("as"); aMap[a.id] = id; return { id, brandId: idMap[a.brandId], category: a.category, name: String(a.name || "asset"), type: String(a.type || ""), size: +a.size || 0, data: a.data, w: +a.w || 0, h: +a.h || 0, createdAt: +a.createdAt || Date.now(), slot: a.slot, family: typeof a.family === "string" ? a.family : undefined }; });
      nb.forEach((b) => { b.logos = { primary: aMap[b.logos.primary] || null, secondary: aMap[b.logos.secondary] || null }; });
      for (const a of na) { await db.put("assets", a); if (a.category === "font" && a.family) { try { await registerFont(a.family, a.data); } catch (_) {} } }
      for (const b of nb) await db.put("brands", b);
      setBrands((bs) => [...bs, ...nb]);
      setAssets((m) => { const n = { ...m }; nb.forEach((b) => (n[b.id] = na.filter((a) => a.brandId === b.id))); return n; });
      if (!brandId) setBrandId(nb[0].id);
      setManager({ id: nb[0].id }); bump();
      say(`Imported ${nb.length} brand${nb.length > 1 ? "s" : ""} with ${na.length} file${na.length === 1 ? "" : "s"}`);
    } catch (_) { say("That file isn't a valid brand kit export"); }
  };

  /* ---------- pointer interactions ---------- */
  const toSvg = (ev) => { const r = svgRef.current.getBoundingClientRect(); return { x: ((ev.clientX - r.left) / r.width) * docRef.current.width, y: ((ev.clientY - r.top) / r.height) * docRef.current.height }; };
  const onMove = (ev) => {
    const d = drag.current; if (!d) return;
    const p = toSvg(ev), s = scaleRef.current; let dx = p.x - d.p0.x, dy = p.y - d.p0.y;
    if (!d.moved && Math.hypot(dx, dy) * s < 3) return; d.moved = true;
    const D = docRef.current, e0 = d.el0, b0 = d.b0; let patch;
    if (d.mode === "move") {
      let nx = b0.x + dx, ny = b0.y + dy; const tol = 8 / s; let gv = false, gh = false;
      if (Math.abs(nx + b0.w / 2 - D.width / 2) < tol) { nx = D.width / 2 - b0.w / 2; gv = true; }
      if (Math.abs(ny + b0.h / 2 - D.height / 2) < tol) { ny = D.height / 2 - b0.h / 2; gh = true; }
      setGuides({ v: gv, h: gh }); patch = { x: r1(nx), y: r1(ny) };
    } else {
      const hd = d.handle; let w = b0.w, h = b0.h;
      if (hd.includes("e")) w = b0.w + dx; if (hd.includes("w")) w = b0.w - dx;
      if (hd.includes("s")) h = b0.h + dy; if (hd.includes("n")) h = b0.h - dy;
      w = Math.max(8, w); h = Math.max(8, h);
      let lock;
      if (e0.type === "text" || keepsRatio(e0)) lock = true;
      else if (e0.type === "shape") lock = ev.shiftKey;
      else lock = (e0.fit ? false : e0.lockRatio !== false) !== ev.shiftKey;
      if (lock && hd.length === 2) { const r = b0.w / b0.h; if (w / h > r) h = w / r; else w = h * r; }
      if (e0.type === "text" && hd.length === 1) {
        const ww = Math.max(20, r1(w));
        patch = { wrapWidth: ww, x: hd === "w" ? r1(b0.x + b0.w - ww) : b0.x };
      } else if (e0.type === "text") {
        const k = w / b0.w;
        const fs = clamp(Math.round(e0.fontSize * k), 6, 1000);
        const ww = e0.wrapWidth ? Math.max(20, r1(e0.wrapWidth * k)) : undefined;
        const nb = textBox({ ...e0, fontSize: fs, wrapWidth: ww });
        patch = { fontSize: fs, ...(ww ? { wrapWidth: ww } : {}), x: hd.includes("w") ? r1(b0.x + b0.w - nb.w) : b0.x, y: hd.includes("n") ? r1(b0.y + b0.h - nb.h) : b0.y };
      } else {
        patch = { w: r1(w), h: r1(h), x: hd.includes("w") ? r1(b0.x + b0.w - w) : b0.x, y: hd.includes("n") ? r1(b0.y + b0.h - h) : b0.y };
      }
    }
    const next = { ...D, elements: D.elements.map((e) => (e.id === d.id ? { ...e, ...patch, userPlaced: true } : e)) };
    docRef.current = next; setDoc(next);
  };
  const onUp = () => {
    const d = drag.current; drag.current = null;
    window.removeEventListener("pointermove", onMove);
    setGuides({ v: false, h: false });
    if (d && d.moved) { const h = hist.current; h.past.push(d.start); if (h.past.length > 100) h.past.shift(); h.future = []; h.key = null; }
  };
  const startDrag = (ev, mode, el, handle) => {
    ev.preventDefault();
    drag.current = { mode, handle, id: el.id, el0: el, b0: box(el), p0: toSvg(ev), start: docRef.current, moved: false };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  };
  const onElDown = (ev, el) => { ev.stopPropagation(); setSel(el.id); if (!el.locked) startDrag(ev, "move", el); };

  /* ---------- effects ---------- */
  useEffect(() => {
    const ro = new ResizeObserver(([en]) => setStage({ w: en.contentRect.width, h: en.contentRect.height }));
    ro.observe(stageRef.current);
    Promise.all(["Inter", "Poppins"].flatMap((f) => GOOGLE_FONTS[f].map((w) => document.fonts.load(`${w} 40px "${f}"`).catch(() => {})))).then(bump);
    document.fonts.ready.then(bump);
    const onFonts = () => bump();
    try { document.fonts.addEventListener("loadingdone", onFonts); } catch (_) {}
    try { const p = window.claude && window.claude.use && window.claude.use("downloads"); if (p) p.then((d) => (dlRef.current = d), () => (dlRef.current = null)); else dlRef.current = null; } catch (_) { dlRef.current = null; }
    try {
      const sp = window.claude && window.claude.use && window.claude.use("sample");
      const off = () => aiOffReason().then((message) => setAi({ state: "off", message }));
      if (!sp) off();
      else sp.then((fn) => { sampleRef.current = fn; if (fn) setAi({ state: "ready" }); else off(); }, off);
    } catch (_) { setAi({ state: "off" }); }
    (async () => {
      try {
        await db.ready();
        const [bs, saved, bid, fonts] = await Promise.all([db.all("brands"), db.get("kv", "doc"), db.get("kv", "brandId"), db.byIndex("assets", "category", "font")]);
        for (const f of fonts || []) { try { await registerFont(f.family, f.data); } catch (_) {} }
        const list = (bs || []).map(normalizeBrand).sort((a, b) => a.createdAt - b.createdAt);
        setBrands(list);
        if (saved && saved.elements) { docRef.current = saved; setDoc(saved); hist.current = { past: [], future: [], key: null, t: 0 }; }
        if (bid && list.some((b) => b.id === bid)) setBrandId(bid);
      } catch (_) {}
      setLoaded(true); bump();
      if (!storage.persistent) say("Storage is blocked in this browser — changes won't be kept after refresh");
    })();
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => {
      db.put("kv", doc, "doc").catch(storageErr);
      try { const s = JSON.stringify(doc); if (s.length < 2e6) localStorage.setItem(STORE, s); else localStorage.removeItem(STORE); } catch (_) {}
    }, 400);
    return () => clearTimeout(t);
  }, [doc, loaded]);
  useEffect(() => { if (loaded) db.put("kv", brandId, "brandId").catch(() => {}); if (brandId) loadAssets(brandId); }, [brandId, loaded]);
  useEffect(() => { if (manager && manager.id) loadAssets(manager.id); }, [manager]);
  useEffect(() => {
    const onKey = (e) => {
      if (document.querySelector(".bk, .modal") || modeRef.current === "agent") return;
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === "y" && !typing) { e.preventDefault(); redo(); return; }
      if (typing) return;
      const id = selRef.current; if (!id) return;
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeEl(id); }
      else if (e.key === "Escape") setSel(null);
      else if (e.key.startsWith("Arrow")) {
        const el = docRef.current.elements.find((x) => x.id === id); if (!el || el.locked) return;
        e.preventDefault(); const st = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0, dy = e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0;
        updateEl(id, { x: el.x + dx, y: el.y + dy }, "nudge:" + id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------- export ---------- */
  const getDownloads = async () => {
    if (dlRef.current !== undefined) return dlRef.current;
    try { const p = window.claude && window.claude.use && window.claude.use("downloads"); if (!p) return null; return await Promise.race([p, new Promise((r) => setTimeout(() => r(null), 4000))]); } catch (_) { return null; }
  };
  const deliver = async (filename, data, kind) => {
    const dl = await getDownloads();
    if (dl) {
      try { await dl.save({ filename, data }); say(`Exported ${filename}`); return; }
      catch (err) {
        if (err && err.code === "declined") { say("Export cancelled"); return; }
        if (err && err.code === "rate_limited") { say("Please wait a moment, then try again"); return; }
      }
    }
    const url = kind === "svg" ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(data) : kind === "png" ? URL.createObjectURL(data) : null;
    setModal({ filename, url, kind, text: kind === "png" ? null : data });
  };
  const phWarn = () => { if (docRef.current.elements.some((e) => e.placeholder && !e.hidden)) say("Photo placeholders aren't exported — replace them with a real photo first"); };
  const exportSVG = async () => { setSel(null); phWarn(); await deliver(`ai-creative-${W}x${H}.svg`, buildSVG(docRef.current), "svg"); };
  const exportPNG = async () => {
    setSel(null); setBusy(true); phWarn();
    try { const blob = await buildPNG(docRef.current); await deliver(`ai-creative-${W}x${H}.png`, blob, "png"); }
    catch (_) { say("PNG export failed — try removing the last image you added"); }
    finally { setBusy(false); }
  };

  const getAssets = async (id) => {
    if (assets[id]) return assets[id].filter((a) => a.brandId === id);
    try { const list = (await db.byIndex("assets", "brandId", id)).filter((a) => a.brandId === id); list.sort((x, y) => x.createdAt - y.createdAt); setAssets((m) => ({ ...m, [id]: list })); return list; } catch (_) { return []; }
  };
  const exportDoc = async (d, kind) => {
    if (d.elements.some((e) => e.placeholder && !e.hidden)) say("This creative is incomplete — the photo placeholder isn't exported");
    if (kind === "svg") { await deliver(`ai-creative-${d.width}x${d.height}.svg`, buildSVG(d), "svg"); return; }
    setBusy(true);
    try { await deliver(`ai-creative-${d.width}x${d.height}.png`, await buildPNG(d), "png"); } catch (_) { say("PNG export failed"); } finally { setBusy(false); }
  };
  const editCreative = (d) => { loadDesign(d, []); setMode("editor"); };

  const activePreset = PRESETS.find((p) => p.w === W && p.h === H);
  const layers = [...doc.elements].reverse();
  const hs = 11 / scale;
  const zoomBy = (k) => setZoom(clamp(+(scale * k).toFixed(3), 0.05, 4));
  const selHits = selected && selected.type === "text" && brand ? findRestricted(selected.text, brand.guidelines.restricted) : [];
  const brandFonts = brand ? [...new Set([brand.primaryFont, brand.secondaryFont])] : [];

  return (
    <div className={"app" + (mode === "agent" ? " mode-agent" : "")}>
      {/* ===== top bar ===== */}
      <header className="top">
        <div className="brand"><span className="mark" aria-hidden="true"></span><b>AI Creative Studio</b></div>
        <div className="modes" role="tablist" aria-label="Workspace">
          <button role="tab" aria-selected={mode === "agent"} className={mode === "agent" ? "on" : ""} onClick={() => setMode("agent")}><Icon n="sparkle" s={16} />Creative Agent</button>
          <button role="tab" aria-selected={mode === "editor"} className={mode === "editor" ? "on" : ""} onClick={() => setMode("editor")}><Icon n="edit" s={16} />Editor</button>
        </div>
        <div className="sizes" role="group" aria-label="Canvas size">
          {PRESETS.map((p) => (
            <button key={p.ratio} className={"chip" + (activePreset === p ? " on" : "")} onClick={() => resizeTo(p.w, p.h)} title={`${p.label} ${p.w}×${p.h}`}>
              <i style={{ width: Math.round(16 * Math.min(1.8, p.w / p.h)), height: Math.round(16 * Math.min(1.8, p.h / p.w)) }} aria-hidden="true"></i>{p.w}×{p.h}
            </button>
          ))}
          <div className="custom">
            <Num label="W" value={W} min={50} max={5000} lazy onChange={(v) => resizeTo(v, H)} />
            <span className="x">×</span>
            <Num label="H" value={H} min={50} max={5000} lazy onChange={(v) => resizeTo(W, v)} />
          </div>
        </div>
        <div className="acts">
          <button className="btn ghost kitbtn" onClick={() => setManager({ id: brand ? brand.id : brands[0] ? brands[0].id : null })} title="Manage brand kits">
            {brand ? <span className="dots"><i style={{ background: brand.primaryColor }}></i><i style={{ background: brand.secondaryColor }}></i></span> : <Icon n="brand" s={16} />}
            <span className="kitname">{brand ? brand.name : "Brand Kits"}</span>
          </button>
          <button className="ic" onClick={undo} disabled={!hist.current.past.length} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon n="undo" /></button>
          <button className="ic" onClick={redo} disabled={!hist.current.future.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Icon n="redo" /></button>
          <button className="btn ghost" onClick={exportSVG}><Icon n="download" s={16} />SVG</button>
          <button className="btn primary" onClick={exportPNG} disabled={busy}><Icon n="download" s={16} />{busy ? "Rendering…" : "PNG"}</button>
          <AccountMenu />
        </div>
      </header>

      {/* ===== left sidebar ===== */}
      <aside className="left">
        <div className="ltabs" role="tablist">
          <button role="tab" aria-selected={leftTab === "design"} className={leftTab === "design" ? "on" : ""} onClick={() => setLeftTab("design")}><Icon n="layers" s={16} />Design</button>
          <button role="tab" aria-selected={leftTab === "brand"} className={leftTab === "brand" ? "on" : ""} onClick={() => setLeftTab("brand")}><Icon n="brand" s={16} />Brand{brand ? <i className="bdot" style={{ background: brand.primaryColor }}></i> : null}</button>
          <button role="tab" aria-selected={leftTab === "ai"} className={leftTab === "ai" ? "on" : ""} onClick={() => setLeftTab("ai")}><Icon n="sparkle" s={16} />AI</button>
        </div>
        <div hidden={leftTab !== "ai"}>
          <AIPanel brands={brands} brand={brand} setBrandId={setBrandId} assets={brandAssets} logos={brandLogos} ai={ai}
            sample={() => sampleRef.current} canvas={{ width: W, height: H }} getDoc={() => docRef.current} dockEl={dockEl} openManager={(id) => setManager({ id })}
            onLoad={loadDesign} onApplyRevision={applyRevision} onCreateBrand={createBrand} say={say}
            onAiBlocked={(m) => setAi({ state: "off", message: m })} />
        </div>
        {leftTab === "ai" ? null : leftTab === "design" ? (
          <>
            <section>
              <h3>Add</h3>
              <button className="tool big" onClick={() => addText("heading")}><Icon n="text" />Add heading</button>
              <div className="row2">
                <button className="tool" onClick={() => addText("sub")}>Subheading</button>
                <button className="tool" onClick={() => addText("body")}>Body text</button>
              </div>
              <button className="tool" onClick={() => imgIn.current.click()}><Icon n="image" />Upload image</button>
              <button className="tool" onClick={() => logoIn.current.click()}><Icon n="logo" />Upload brand logo</button>
              <div className="row2">
                <button className="tool" onClick={() => addShape("rect")}><Icon n="rect" s={16} />Rectangle</button>
                <button className="tool" onClick={() => addShape("ellipse")}><Icon n="circle" s={16} />Circle</button>
              </div>
              <input ref={imgIn} type="file" accept="image/*" hidden onChange={(e) => { addImage(e.target.files[0], "image"); e.target.value = ""; }} />
              <input ref={logoIn} type="file" accept="image/*" hidden onChange={(e) => { addImage(e.target.files[0], "logo"); e.target.value = ""; }} />
            </section>
            <section>
              <h3>Background</h3>
              {pal.length > 0 && <><span className="lbl">{brand.name} colours</span><div className="swatches">{pal.map((c, i) => <button key={"b" + c + i} className={"sw" + (doc.background.toLowerCase() === c.toLowerCase() ? " on" : "")} style={{ background: c }} onClick={() => setD({ background: c.toLowerCase() })} aria-label={"Background brand colour " + c} title={c}></button>)}</div></>}
              <div className="swatches">
                {SWATCHES.map((c) => (
                  <button key={c} className={"sw" + (doc.background.toLowerCase() === c ? " on" : "")} style={{ background: c }} onClick={() => setD({ background: c })} aria-label={"Background " + c} title={c}></button>
                ))}
              </div>
              <ColorField label="Custom colour" value={doc.background} onChange={(v) => setD({ background: v }, "bg")} />
            </section>
            <section className="layers">
              <h3>Layers <small>{doc.elements.length}</small></h3>
              {!layers.length && <p className="empty">No layers yet. Add text or upload an image to start.</p>}
              <ul>
                {layers.map((e) => (
                  <li key={e.id} className={(e.id === sel ? "on " : "") + (e.hidden ? "dim" : "")} onClick={() => setSel(e.id)}>
                    <span className="thumb">{e.type === "text" ? <Icon n="text" s={16} /> : e.type === "shape" ? <i className="shthumb" style={{ background: e.fill === "none" ? "transparent" : e.fill, borderColor: e.strokeWidth > 0 ? e.stroke : "var(--line)", borderRadius: e.shape === "ellipse" ? "50%" : 4 }}></i> : <img src={e.src} alt="" />}</span>
                    <span className="lname">{e.name}<small>{e.brandId ? <em className="btag">Brand</em> : null}{e.type === "text" ? String(e.text).split("\n")[0] : e.type === "logo" ? "Brand logo" : e.type === "shape" ? (e.shape === "ellipse" ? "Circle" : "Rectangle") : "Image"}</small></span>
                    <button className="mini" onClick={(ev) => { ev.stopPropagation(); updateEl(e.id, { hidden: !e.hidden }); }} title={e.hidden ? "Show" : "Hide"} aria-label={e.hidden ? "Show layer" : "Hide layer"}><Icon n={e.hidden ? "eyeOff" : "eye"} s={15} /></button>
                    <button className="mini" onClick={(ev) => { ev.stopPropagation(); updateEl(e.id, { locked: !e.locked }); }} title={e.locked ? "Unlock" : "Lock"} aria-label={e.locked ? "Unlock layer" : "Lock layer"}><Icon n={e.locked ? "lock" : "unlock"} s={15} /></button>
                    <button className="mini del" onClick={(ev) => { ev.stopPropagation(); removeEl(e.id); }} title="Delete" aria-label="Delete layer"><Icon n="trash" s={15} /></button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <BrandPanel brands={brands} brand={brand} setBrandId={setBrandId} assets={brandAssets}
            onCreate={createBrand} openManager={(id) => setManager({ id })}
            onInsertLogo={insertLogo} onColor={applyColor} onBrandText={brandText}
            onInsertAsset={insertAsset} onPreview={setPreview} onDeleteAsset={askDeleteAsset} onUploadAssets={uploadAssets}
            lockInfo={lockInfo} onToggleLock={toggleBrandLock} restrictedHits={restrictedHits} />
        )}
      </aside>

      {/* ===== stage ===== */}
      <main className="stage" ref={setDockEl}>
        <div className="scroller" ref={stageRef}
          onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target.dataset && e.target.dataset.bg)) setSel(null); }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) addImage(f, "image"); }}>
          <div className="paper" style={{ width: W * scale, height: H * scale }}>
            <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width={W * scale} height={H * scale} style={{ overflow: "visible", touchAction: "none" }}>
              <defs><clipPath id="pageclip"><rect width={W} height={H} /></clipPath></defs>
              <rect data-bg="1" width={W} height={H} fill={doc.background} />
              <g clipPath="url(#pageclip)">
                {doc.elements.map((e) => e.hidden ? null : (
                  <ElementSVG key={e.id} e={e} onPointerDown={(ev) => onElDown(ev, e)} onDoubleClick={e.type === "text" ? () => textRef.current && textRef.current.focus() : undefined} />
                ))}
              </g>
              {guides.v && <line x1={W / 2} x2={W / 2} y1={0} y2={H} stroke="#ff3d8b" strokeWidth={1.5 / scale} strokeDasharray={`${6 / scale} ${4 / scale}`} pointerEvents="none" />}
              {guides.h && <line y1={H / 2} y2={H / 2} x1={0} x2={W} stroke="#ff3d8b" strokeWidth={1.5 / scale} strokeDasharray={`${6 / scale} ${4 / scale}`} pointerEvents="none" />}
              {selected && !selected.hidden && (() => {
                const b = box(selected);
                const corners = ["nw", "ne", "sw", "se"];
                const edges = selected.type === "shape" || (selected.type === "image" && (selected.fit || selected.lockRatio === false)) ? ["n", "s", "e", "w"] : selected.type === "text" && selected.wrapWidth ? ["e", "w"] : [];
                const pos = { nw: [b.x, b.y], ne: [b.x + b.w, b.y], sw: [b.x, b.y + b.h], se: [b.x + b.w, b.y + b.h], n: [b.x + b.w / 2, b.y], s: [b.x + b.w / 2, b.y + b.h], e: [b.x + b.w, b.y + b.h / 2], w: [b.x, b.y + b.h / 2] };
                const curs = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
                return (
                  <g>
                    <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="var(--acc)" strokeWidth={2 / scale} strokeDasharray={selected.locked ? `${6 / scale} ${4 / scale}` : "none"} pointerEvents="none" />
                    {!selected.locked && [...corners, ...edges].map((k) => (
                      <rect key={k} x={pos[k][0] - hs / 2} y={pos[k][1] - hs / 2} width={hs} height={hs} rx={2 / scale} fill="#fff" stroke="var(--acc)" strokeWidth={1.6 / scale} style={{ cursor: curs[k] }}
                        onPointerDown={(ev) => { ev.stopPropagation(); startDrag(ev, "resize", selected, k); }} />
                    ))}
                  </g>
                );
              })()}
            </svg>
          </div>
        </div>
        <div className="zoom">
          <button className="ic" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out"><Icon n="minus" s={16} /></button>
          <button className="pct" onClick={() => setZoom("fit")} title="Fit to screen">{Math.round(scale * 100)}%{zoom === "fit" ? " · Fit" : ""}</button>
          <button className="ic" onClick={() => zoomBy(1.25)} aria-label="Zoom in"><Icon n="plus" s={16} /></button>
        </div>
      </main>

      {/* ===== right sidebar ===== */}
      <aside className="right">
        {!selected ? (
          <section>
            <h3>Canvas</h3>
            <div className="grid2">
              <Num label="Width" value={W} min={50} max={5000} lazy onChange={(v) => setD({ width: v })} />
              <Num label="Height" value={H} min={50} max={5000} lazy onChange={(v) => setD({ height: v })} />
            </div>
            <ColorField label="Background" value={doc.background} palette={pal} onChange={(v) => setD({ background: v }, "bg")} />
            <p className="hint">Click any element on the canvas, or a row in Layers, to edit it here.</p>
          </section>
        ) : (
          <>
            <section>
              <h3>{selected.type === "text" ? "Text" : selected.type === "logo" ? "Brand logo" : selected.type === "shape" ? (selected.shape === "ellipse" ? "Circle" : "Rectangle") : "Image"}{selected.brandId ? <em className="btag">Brand</em> : null}</h3>
              <label className="field"><span className="lbl">Layer name</span>
                <input type="text" value={selected.name} onChange={(e) => updateEl(selected.id, { name: e.target.value }, "name:" + selected.id)} />
              </label>
              {selected.type === "text" && (
                <>
                  <label className="field"><span className="lbl">Text</span>
                    <textarea ref={textRef} rows={3} value={selected.text} onChange={(e) => { updateEl(selected.id, { text: e.target.value }, "text:" + selected.id); if (selected.contentKey) scheduleReflow(selected); }} onBlur={() => flushReflow()} />
                  </label>
                  {selHits.length > 0 && <div className="warn"><Icon n="warn" s={16} /><span>Restricted for {brand.name}: <b>{selHits.join(", ")}</b></span></div>}
                  <label className="field"><span className="lbl">Font</span>
                    <select value={selected.fontFamily} onChange={(e) => { const f = e.target.value; updateEl(selected.id, { fontFamily: f, fontWeight: closestWeight(f, selected.fontWeight) }); }}>
                      {brandFonts.length > 0 && <optgroup label={`${brand.name} fonts`}>{brandFonts.map((f) => <option key={"b" + f} value={f}>{f}</option>)}</optgroup>}
                      <optgroup label="All fonts">
                        {[...Object.keys(GOOGLE_FONTS), ...Object.keys(CUSTOM_FONTS)].map((f) => <option key={f} value={f}>{f}</option>)}
                        {!GOOGLE_FONTS[selected.fontFamily] && !CUSTOM_FONTS[selected.fontFamily] && <option value={selected.fontFamily}>{selected.fontFamily}</option>}
                      </optgroup>
                    </select>
                  </label>
                  <div className="grid2">
                    <Num label="Font size" value={selected.fontSize} min={6} max={1000} onChange={(v) => updateEl(selected.id, { fontSize: v }, "fs:" + selected.id)} />
                    <label className="field"><span className="lbl">Weight</span>
                      <select value={selected.fontWeight} onChange={(e) => updateEl(selected.id, { fontWeight: +e.target.value })}>
                        {weightsFor(selected.fontFamily).map((w) => <option key={w} value={w}>{WEIGHT_NAME[w] || w}</option>)}
                      </select>
                    </label>
                  </div>
                  <input className="range" type="range" min="8" max="300" value={Math.min(300, selected.fontSize)} onChange={(e) => updateEl(selected.id, { fontSize: +e.target.value }, "fs:" + selected.id)} aria-label="Font size slider" />
                  <ColorField label="Font colour" value={selected.fill} palette={pal} onChange={(v) => updateEl(selected.id, { fill: v }, "fill:" + selected.id)} />
                  <div className="field"><span className="lbl">Alignment</span>
                    <div className="seg">
                      {[["left", "alignL"], ["center", "alignC"], ["right", "alignR"]].map(([a, n]) => (
                        <button key={a} className={selected.align === a ? "on" : ""} onClick={() => updateEl(selected.id, { align: a })} aria-label={"Align " + a}><Icon n={n} s={16} /></button>
                      ))}
                    </div>
                  </div>
                  <label className="check"><input type="checkbox" checked={!!selected.wrapWidth} onChange={(e) => updateEl(selected.id, { wrapWidth: e.target.checked ? textBox(selected).w : undefined })} />Wrap text in a fixed-width box</label>
                  {selected.wrapWidth ? <Num label="Text box width" value={selected.wrapWidth} min={20} max={10000} onChange={(v) => updateEl(selected.id, { wrapWidth: v }, "ww:" + selected.id)} /> : null}
                  <div className="grid2">
                    <Num label="Line height" dec={2} value={selected.lineHeight || 1.2} min={0.7} max={3} onChange={(v) => updateEl(selected.id, { lineHeight: v }, "lh:" + selected.id)} />
                    <Num label="Letter spacing (px)" dec={1} value={selected.letterSpacing || 0} min={-50} max={200} onChange={(v) => updateEl(selected.id, { letterSpacing: v }, "ls:" + selected.id)} />
                  </div>
                  <label className="check"><input type="checkbox" checked={!!selected.caps} onChange={(e) => updateEl(selected.id, { caps: e.target.checked })} />ALL CAPS (wording is kept as typed)</label>
                </>
              )}
              {selected.type === "shape" && (
                <>
                  <ColorField label="Fill colour" value={selected.fill === "none" ? "#ffffff" : selected.fill} palette={pal} onChange={(v) => updateEl(selected.id, { fill: v }, "fill:" + selected.id)} />
                  <label className="check"><input type="checkbox" checked={selected.fill === "none"} onChange={(e) => updateEl(selected.id, { fill: e.target.checked ? "none" : pal[0] || "#ff5a36" })} />No fill (outline only)</label>
                  <div className="field"><span className="lbl">Opacity {Math.round((selected.opacity ?? 1) * 100)}%</span>
                    <input className="range" type="range" min="0" max="100" value={Math.round((selected.opacity ?? 1) * 100)} onChange={(e) => updateEl(selected.id, { opacity: +e.target.value / 100 }, "op:" + selected.id)} aria-label="Opacity" />
                  </div>
                  <div className="grid2">
                    {selected.shape !== "ellipse" && <Num label="Corner radius" value={selected.radius || 0} min={0} max={5000} onChange={(v) => updateEl(selected.id, { radius: v }, "rad:" + selected.id)} />}
                    <Num label="Outline width" value={selected.strokeWidth || 0} min={0} max={200} onChange={(v) => updateEl(selected.id, { strokeWidth: v }, "sw:" + selected.id)} />
                  </div>
                  {selected.strokeWidth > 0 && <ColorField label="Outline colour" value={selected.stroke || "#111111"} palette={pal} onChange={(v) => updateEl(selected.id, { stroke: v }, "st:" + selected.id)} />}
                  <label className="check"><input type="checkbox" checked={!!selected.gradient} onChange={(e) => updateEl(selected.id, { gradient: e.target.checked ? { to: selected.fill === "none" ? "#111111" : selected.fill, direction: "down", fromOpacity: 0, toOpacity: 0.85 } : undefined, fill: selected.fill === "none" ? "#111111" : selected.fill })} />Gradient fade</label>
                  {selected.gradient && (
                    <>
                      <ColorField label="Gradient end colour" value={selected.gradient.to} palette={pal} onChange={(v) => updateEl(selected.id, { gradient: { ...selected.gradient, to: v } }, "gt:" + selected.id)} />
                      <label className="field"><span className="lbl">Direction</span>
                        <select value={selected.gradient.direction} onChange={(e) => updateEl(selected.id, { gradient: { ...selected.gradient, direction: e.target.value } })}>
                          <option value="down">Top → bottom</option><option value="up">Bottom → top</option><option value="right">Left → right</option><option value="left">Right → left</option>
                        </select>
                      </label>
                      <div className="grid2">
                        <label className="field"><span className="lbl">Start {Math.round((selected.gradient.fromOpacity ?? 1) * 100)}%</span><input className="range" type="range" min="0" max="100" value={Math.round((selected.gradient.fromOpacity ?? 1) * 100)} onChange={(e) => updateEl(selected.id, { gradient: { ...selected.gradient, fromOpacity: +e.target.value / 100 } }, "gf:" + selected.id)} /></label>
                        <label className="field"><span className="lbl">End {Math.round((selected.gradient.toOpacity ?? 1) * 100)}%</span><input className="range" type="range" min="0" max="100" value={Math.round((selected.gradient.toOpacity ?? 1) * 100)} onChange={(e) => updateEl(selected.id, { gradient: { ...selected.gradient, toOpacity: +e.target.value / 100 } }, "gto:" + selected.id)} /></label>
                      </div>
                    </>
                  )}
                </>
              )}
              {(selected.type === "image" || selected.type === "logo") && (
                <>
                  {selected.type === "image" && (
                    <label className="field"><span className="lbl">Image fit</span>
                      <select value={selected.fit || "stretch"} onChange={(e) => updateEl(selected.id, { fit: e.target.value === "stretch" ? undefined : e.target.value })}>
                        <option value="stretch">Stretch to box</option>
                        <option value="cover">Fill box (crop edges, no distortion)</option>
                        <option value="contain">Fit inside box (no crop, no distortion)</option>
                      </select>
                    </label>
                  )}
                  {selected.placeholder && <div className="warn"><Icon n="warn" s={16} /><span>This is a <b>photo placeholder</b>. Replace it with a real product photo — placeholders are not exported.</span></div>}
                  {selected.type === "image" && selected.fit === "cover" && selected.iw && !selected.placeholder && <FocusPicker el={selected} onChange={(patch, key) => updateEl(selected.id, patch, key)} />}
                  <button className="tool" onClick={() => replaceIn.current.click()}><Icon n="replace" s={16} />Replace with a file…</button>
                  <input ref={replaceIn} type="file" accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) replaceFromFile(e.target.files[0]); e.target.value = ""; }} />
                  {brand && (() => {
                    const opts = selected.type === "logo" ? brandLogos.map((l) => ({ id: "logo-" + l.slot, data: l.data, w: l.w, h: l.h, name: l.slot + " logo" })) : brandAssets.filter((x) => x.category === "product" || x.category === "asset");
                    return opts.length ? (
                      <div className="field"><span className="lbl">Or replace from {brand.name}</span>
                        <div className="pickgrid">{opts.map((o) => <button key={o.id} className={"pick checker" + (selected.src === o.data ? " on" : "")} title={o.name} onClick={() => replaceSrc(selected, o.data, o.w || 1, o.h || 1, o.id)}><img src={o.data} alt={o.name} /></button>)}</div>
                      </div>
                    ) : null;
                  })()}
                </>
              )}
            </section>
            <section>
              <h3>Position &amp; size</h3>
              <div className="grid2">
                <Num label="X" value={selected.x} onChange={(v) => updateEl(selected.id, { x: v }, "x:" + selected.id)} />
                <Num label="Y" value={selected.y} onChange={(v) => updateEl(selected.id, { y: v }, "y:" + selected.id)} />
                {selected.type !== "text" && (
                  <>
                    <Num label="Width" value={selected.w} min={1} onChange={(v) => updateEl(selected.id, ratioLocked(selected) ? { w: v, h: Math.max(1, r1((v * selected.h) / selected.w)) } : { w: v }, "w:" + selected.id)} />
                    <Num label="Height" value={selected.h} min={1} onChange={(v) => updateEl(selected.id, ratioLocked(selected) ? { h: v, w: Math.max(1, r1((v * selected.w) / selected.h)) } : { h: v }, "h:" + selected.id)} />
                  </>
                )}
              </div>
              {selected.type === "image" && !selected.fit && (
                <label className="check"><input type="checkbox" checked={selected.lockRatio !== false} onChange={(e) => updateEl(selected.id, { lockRatio: e.target.checked })} />Keep proportions <small>(hold Shift while dragging to switch)</small></label>
              )}
              {selected.type === "logo" && <p className="hint"><Icon n="check" s={14} /> Logos always keep their original proportions and colours — they can be resized but never stretched or altered.</p>}
              <div className="quick">
                <button className="tool" onClick={() => { const b = box(selected); updateEl(selected.id, { x: r1((W - b.w) / 2) }); }}>Centre horizontally</button>
                <button className="tool" onClick={() => { const b = box(selected); updateEl(selected.id, { y: r1((H - b.h) / 2) }); }}>Centre vertically</button>
              </div>
            </section>
            <section>
              <h3>Layer</h3>
              <div className="order">
                <button className="tool" onClick={() => reorder(selected.id, "top")} title="Bring to front"><Icon n="top" s={16} />Front</button>
                <button className="tool" onClick={() => reorder(selected.id, "up")} title="Bring forward"><Icon n="up" s={16} />Forward</button>
                <button className="tool" onClick={() => reorder(selected.id, "down")} title="Send backward"><Icon n="down" s={16} />Backward</button>
                <button className="tool" onClick={() => reorder(selected.id, "bottom")} title="Send to back"><Icon n="bottom" s={16} />Back</button>
              </div>
              <div className="row2">
                <button className="tool" onClick={() => updateEl(selected.id, { locked: !selected.locked })}><Icon n={selected.locked ? "lock" : "unlock"} s={16} />{selected.locked ? "Unlock" : "Lock"}</button>
                <button className="tool" onClick={() => updateEl(selected.id, { hidden: !selected.hidden })}><Icon n={selected.hidden ? "eyeOff" : "eye"} s={16} />{selected.hidden ? "Show" : "Hide"}</button>
              </div>
              <button className="tool danger" onClick={() => removeEl(selected.id)}><Icon n="trash" s={16} />Delete element</button>
            </section>
          </>
        )}
      </aside>

      <div className="agentwrap" hidden={mode !== "agent"}>
        <AgentHome brands={brands} brandId={brandId} setBrandId={setBrandId} ai={ai} sample={() => sampleRef.current}
          getAssets={getAssets} getCanvasDoc={() => docRef.current} onEdit={editCreative} exportDoc={exportDoc}
          say={say} onCreateBrand={createBrand} openManager={(id) => setManager({ id })} onAiBlocked={(m) => setAi({ state: "off", message: m })}
          onSaveVisual={(bid, name, data) => saveAsset(bid, "asset", { name, type: (data.match(/^data:([^;]+)/) || [])[1] || "image/png", size: Math.round(data.length * 0.75) }, data)} />
      </div>

      {manager && (
        <BrandManager brands={brands} editingId={manager.id} setEditingId={(id) => setManager({ id })} activeBrandId={brandId}
          assets={manager.id ? assets[manager.id] : []} onClose={() => setManager(null)}
          onCreate={createBrand} onUpdate={updateBrand} onDelete={deleteBrand}
          onUploadLogo={uploadLogo} onRemoveLogo={removeLogo} onUploadFont={uploadFont}
          onUploadAssets={uploadAssets} onPreview={setPreview} onDeleteAsset={askDeleteAsset}
          onExport={exportBrands} onImport={importBrands}
          onUse={(id) => { setBrandId(id); setLeftTab("brand"); setManager(null); say("Brand loaded into the editor"); }}
          storageNote={storage.persistent ? "Shared with your team — changes save to the EBG studio automatically" : "Storage blocked — changes won't survive a refresh"} />
      )}

      {preview && (
        <div className="modal" onClick={() => setPreview(null)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <h3>{preview.name}</h3>
            <p>{ASSET_CATS.find((c) => c[0] === preview.category) ? ASSET_CATS.find((c) => c[0] === preview.category)[1] : "Asset"} · {preview.w}×{preview.h}px</p>
            <img src={preview.data} alt={preview.name} className="checker" />
            <div className="row3">
              <button className="btn ghost danger" onClick={() => askDeleteAsset(preview)}><Icon n="trash" s={16} />Delete</button>
              <button className="btn ghost" onClick={() => setPreview(null)}>Close</button>
              <button className="btn primary" onClick={() => { insertAsset(preview); setManager(null); }}><Icon n="plus" s={16} />Add to canvas</button>
            </div>
          </div>
        </div>
      )}

      {confirmBox && (
        <div className="modal" onClick={() => setConfirmBox(null)}>
          <div className="card narrow" role="alertdialog" onClick={(e) => e.stopPropagation()}>
            <h3>{confirmBox.title}</h3>
            <p>{confirmBox.body}</p>
            <div className="row2">
              <button className="btn ghost" onClick={() => setConfirmBox(null)}>Cancel</button>
              <button className="btn danger-fill" onClick={() => { const c = confirmBox; setConfirmBox(null); c.run(); }}>{confirmBox.ok}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast" role="status">{toast}</div>}
      {modal && (
        <div className="modal" onClick={() => setModal(null)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <h3>Your {modal.kind.toUpperCase()} is ready</h3>
            {modal.url
              ? <p>Direct download isn't available in this view. Right-click (or long-press) the preview and choose “Save image as…” to keep <b>{modal.filename}</b>.</p>
              : <p>Direct download isn't available in this view. Copy the data below and save it in a text file named <b>{modal.filename}</b>.</p>}
            {modal.url && <img src={modal.url} alt="Exported design preview" />}
            <div className="row2">
              {modal.text && <button className="btn ghost" onClick={() => navigator.clipboard.writeText(modal.text).then(() => say("Copied"), () => say("Copy was blocked by the browser"))}>Copy {modal.kind === "svg" ? "SVG code" : "data"}</button>}
              <button className="btn primary" onClick={() => setModal(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* click the photo to choose what stays in frame; zoom crops tighter */
function FocusPicker({ el, onChange }) {
  const c = coverCrop(el, el.iw, el.ih);
  const pick = (ev) => {
    const r = ev.currentTarget.getBoundingClientRect();
    onChange({ focusX: clamp((ev.clientX - r.left) / r.width, 0, 1), focusY: clamp((ev.clientY - r.top) / r.height, 0, 1) }, "focus:" + el.id);
  };
  const up = c.k > 1.01;
  return (
    <div className="field">
      <span className="lbl">Focal point &amp; crop — click the photo on what must stay in frame</span>
      <div className="focus checker" style={{ aspectRatio: `${el.iw}/${el.ih}` }} onPointerDown={pick} role="button" aria-label="Set focal point">
        <img src={el.src} alt="" draggable="false" />
        <i className="crop" style={{ left: `${(c.sx / el.iw) * 100}%`, top: `${(c.sy / el.ih) * 100}%`, width: `${(c.sw / el.iw) * 100}%`, height: `${(c.sh / el.ih) * 100}%` }}></i>
        <i className="dot" style={{ left: `${(el.focusX ?? 0.5) * 100}%`, top: `${(el.focusY ?? 0.5) * 100}%` }}></i>
      </div>
      <label className="field"><span className="lbl">Zoom {Math.round((el.zoom || 1) * 100)}%</span>
        <input className="range" type="range" min="100" max="300" value={Math.round((el.zoom || 1) * 100)} onChange={(e) => onChange({ zoom: +e.target.value / 100 }, "zoom:" + el.id)} aria-label="Image zoom" />
      </label>
      <small className={up ? "softwarn" : "muted"}>Original {el.iw}×{el.ih}px · shown at {Math.round(c.k * 100)}%{up ? " — enlarged beyond the original, may look soft" : " — full quality"}</small>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);

/* signed-in person: name, admin link, password, sign out */
function AccountMenu() {
  const [me, setMe] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { currentUser().then(setMe); }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!e.target.closest || !e.target.closest(".acct")) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  if (!me) return null;
  const initials = me.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="acct">
      <button className="avatar" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} title={`${me.name} (${me.email})`}>{initials}</button>
      {open && (
        <div className="acctmenu" role="menu">
          <div className="who"><b>{me.name}</b><small>{me.email}</small></div>
          {me.role === "admin" && <a role="menuitem" href="/admin">Admin: people &amp; AI settings</a>}
          <a role="menuitem" href="/account">Change password</a>
          <button role="menuitem" onClick={signOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}
