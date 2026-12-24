import { GOOGLE_FONTS, CUSTOM_FONTS } from "../shared.jsx";
import { buildBrief, kindName } from "./brief.js";
/* The new design core is worked on behind this address only: /?core=next . It is never remembered and never the default. */
export const CORE_NEXT = typeof location !== "undefined" && new URLSearchParams(location.search).get("core") === "next";
const { useState, useEffect } = React;

/* what the studio understood, shown while the person types. No AI call. */
export function BriefPanel({ brand, prompt, copy, sizes, reference, referenceMode, product, getAssets }) {
  const [kit, setKit] = useState(null);
  useEffect(() => { let live = true; setKit(null); if (brand) getAssets(brand.id).then((a) => live && setKit({ id: brand.id, assets: a.filter((x) => x.brandId === brand.id) }), () => live && setKit({ id: brand.id, assets: [] })); return () => { live = false; }; }, [brand && brand.id]);
  if (!brand) return <section className="cbrief"><h3>What the studio understood</h3><p className="muted small">Choose a brand to see it.</p></section>;
  if (!kit || kit.id !== brand.id) return <section className="cbrief"><h3>What the studio understood</h3><p className="muted small">Reading the {brand.name} brand kit…</p></section>;
  if (!(prompt.trim() || copy.trim())) return <section className="cbrief"><h3>What the studio understood</h3><p className="muted small">Add your advertising content or instructions to see it.</p></section>;
  const logos = ["primary", "secondary"].map((slot) => { const a = brand.logos && kit.assets.find((x) => x.id === brand.logos[slot]); return a && { slot, w: a.w || 1, h: a.h || 1 }; }).filter(Boolean);
  const b = buildBrief({ prompt, copy, brand, assets: kit.assets, logos, sizes, reference, referenceMode, product, knownFonts: [...Object.keys(GOOGLE_FONTS), ...Object.keys(CUSTOM_FONTS)] });
  const fix = b.checks.filter((c) => c.level === "fix"), note = b.checks.filter((c) => c.level === "note"); const r = b.brand;
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  return (
    <section className="cbrief" aria-label="What the studio understood">
      <h3>What the studio understood</h3>
      <div className="cbgrid">
        <div>
          <h4>Your words <small>{b.message ? `exact, from the ${b.message.source}` : "to be written"}</small></h4>
          {b.message ? <dl>{b.message.blocks.map((x) => <div key={x.id}><dt>{kindName(x.kind)}</dt><dd>{x.text}</dd></div>)}</dl> : <p className="small">No approved copy found.</p>}
          {b.message && b.message.hidden.length > 0 && <p className="muted small">Labels that won't be printed: {b.message.hidden.join(", ")}</p>}
        </div>
        <div>
          <h4>{r.name} <small>brand kit</small></h4>
          <p className="cbcol">{r.colours.map((c) => <i key={c.hex} style={{ background: c.hex }} title={`${c.hex} ${c.role}`} />)}</p>
          <dl>
            <div><dt>Fonts</dt><dd>{r.fonts.map((f) => f.family).filter((f, i, a) => a.indexOf(f) === i).join(", ")}</dd></div>
            <div><dt>Logo</dt><dd>{r.logos.length ? count(r.logos.length, "original file", "original files") : "None"}</dd></div>
            <div><dt>Visual rules</dt><dd>{r.rules.visual ? "All of them, in full" : "None saved"}</dd></div>
            <div><dt>Logo rules</dt><dd>{r.rules.logo ? "All of them, in full" : "None saved"}</dd></div>
            <div><dt>Restricted words</dt><dd>{r.restricted.length ? count(r.restricted.length, "word checked", "words checked") : "None saved"}</dd></div>
            <div><dt>Approved facts</dt><dd>{r.facts.length ? count(r.facts.length, "fact", "facts") : "None saved"}</dd></div>
            <div><dt>Sizes</dt><dd>{b.sizes.map((z) => `${z.w}×${z.h}`).join(", ")}{b.sizeChosen ? "" : " (none chosen)"}</dd></div>
            <div><dt>Reference</dt><dd>{b.reference ? b.reference.name : "None"}</dd></div>
          </dl>
        </div>
      </div>
      {fix.length > 0 && <div className="warn"><span><b>Check before publishing</b><ul>{fix.map((c) => <li key={c.msg}>{c.msg}</li>)}</ul></span></div>}
      {note.length > 0 && <ul className="cbnote muted small">{note.map((c) => <li key={c.msg}>{c.msg}</li>)}</ul>}
      <p className="muted small">Test view of the new design core. Generate makes an AI-designed creative from the photograph you chose, with at most 2 AI text calls per size and no image calls.</p>
    </section>
  );
}

/* the photograph comes from the brand's own library in this version */
export function PhotoPick({ brand, getAssets, value, onPick, own }) {
  const [list, setList] = useState(null);
  useEffect(() => { let live = true; setList(null); if (brand) getAssets(brand.id).then((a) => live && setList(a.filter((x) => x.brandId === brand.id && !["logo", "font", "reference"].includes(x.category) && x.w > 300)), () => live && setList([])); return () => { live = false; }; }, [brand && brand.id]);
  if (!brand) return null;
  return (
    <section className="cbrief"><h3>Photograph</h3>
      {own ? <p className="small">Using your uploaded image: {own.name}</p> : !list ? <p className="muted small">Loading the saved photographs…</p> : !list.length ? <p className="small">{brand.name} has no saved photographs. Add one with “Product image” above.</p> :
        <div className="cbph" role="listbox" aria-label="Saved photographs">{list.map((a) => <button key={a.id} type="button" role="option" aria-selected={!!value && value.id === a.id} className={value && value.id === a.id ? "on" : ""} onClick={() => onPick(a)} title={a.name}><img src={a.data} alt={a.name} loading="lazy" /></button>)}</div>}
    </section>
  );
}
