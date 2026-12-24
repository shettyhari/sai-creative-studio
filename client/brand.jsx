import { GOOGLE_FONTS, CUSTOM_FONTS, Icon, ColorField, ListEditor, isHex, fmtSize } from "./shared.jsx";
const { useState, useRef } = React;

export const ASSET_CATS = [
  ["product", "Product images", "Photos of your products, rooms or services."],
  ["reference", "Reference creatives", "Past ads or designs whose style you want to match."],
  ["asset", "Brand assets", "Icons, patterns, badges, stickers and illustrations."],
];
const TONES = ["Professional", "Friendly", "Bold", "Premium", "Playful", "Trustworthy", "Warm", "Energetic"];

export const brandPalette = (b) => (b ? [b.primaryColor, b.secondaryColor, ...(b.extraColors || [])].filter(isHex) : []);

/* font dropdown: Google fonts + uploaded fonts + "upload" action */
function FontSelect({ value, onChange, onUpload, label }) {
  const fileRef = useRef();
  const custom = Object.keys(CUSTOM_FONTS);
  return (
    <div className="field">
      <span className="lbl">{label}</span>
      <select value={value} onChange={(e) => { if (e.target.value === "__upload") fileRef.current.click(); else onChange(e.target.value); }}>
        <optgroup label="Google fonts">{Object.keys(GOOGLE_FONTS).map((f) => <option key={f} value={f}>{f}</option>)}</optgroup>
        {custom.length > 0 && <optgroup label="Uploaded fonts">{custom.map((f) => <option key={f} value={f}>{f}</option>)}</optgroup>}
        <option value="__upload">Upload a font file…</option>
      </select>
      <div className="fontprev" style={{ fontFamily: `"${value}", sans-serif` }}>The quick brown fox — Aa 123</div>
      <input ref={fileRef} type="file" accept=".ttf,.otf,.woff,.woff2" hidden onChange={(e) => { if (e.target.files[0]) onUpload(e.target.files[0]); e.target.value = ""; }} />
    </div>
  );
}

function LogoSlot({ label, asset, onUpload, onRemove }) {
  const ref = useRef();
  return (
    <div className="logoslot">
      <span className="lbl">{label}</span>
      <div className="lsbox checker">{asset ? <img src={asset.data} alt={label} /> : <span className="muted">No logo yet</span>}</div>
      {asset && <small className="muted">{asset.w}×{asset.h}px · {fmtSize(asset.size)} · kept exactly as uploaded</small>}
      <div className="row2">
        <button className="tool" onClick={() => ref.current.click()}><Icon n="upload" s={16} />{asset ? "Replace" : "Upload"}</button>
        <button className="tool" onClick={onRemove} disabled={!asset}><Icon n="trash" s={16} />Remove</button>
      </div>
      <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) onUpload(e.target.files[0]); e.target.value = ""; }} />
    </div>
  );
}

export function AssetGrid({ list, onOpen, onDelete, onAdd }) {
  if (!list.length) return <p className="empty">Nothing here yet.</p>;
  return (
    <ul className="agrid">
      {list.map((a) => (
        <li key={a.id}>
          <button className="athumb checker" onClick={() => (onAdd ? onAdd(a) : onOpen(a))} title={onAdd ? "Add to canvas: " + a.name : "Preview " + a.name}><img src={a.data} alt={a.name} loading="lazy" /></button>
          <span className="aname" title={a.name}>{a.name}</span>
          <div className="aacts">
            <button className="mini" onClick={() => onOpen(a)} title="Preview" aria-label={"Preview " + a.name}><Icon n="eye" s={14} /></button>
            <button className="mini del" onClick={() => onDelete(a)} title="Delete" aria-label={"Delete " + a.name}><Icon n="trash" s={14} /></button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function UploadZone({ label, onFiles }) {
  const ref = useRef(); const [over, setOver] = useState(false);
  return (
    <div className={"drop" + (over ? " over" : "")} onClick={() => ref.current.click()} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") ref.current.click(); }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...e.dataTransfer.files]); }}>
      <Icon n="upload" /> <span>{label}</span><small>Click or drop images (PNG, JPG, WEBP, SVG)</small>
      <input ref={ref} type="file" accept="image/*" multiple hidden onChange={(e) => { onFiles([...e.target.files]); e.target.value = ""; }} />
    </div>
  );
}

/* ================= Brand Kits manager (full screen) ================= */
export function BrandManager(p) {
  const { brands, editingId } = p;
  const b = brands.find((x) => x.id === editingId) || null;
  const [tab, setTab] = useState("identity");
  const importRef = useRef();
  const [newColor, setNewColor] = useState("#ff5a36");
  const assets = p.assets || [];
  const logo = (slot) => (b && b.logos[slot] ? assets.find((a) => a.id === b.logos[slot]) : null);
  const up = (patch) => p.onUpdate(b.id, patch);
  const g = (patch) => up({ guidelines: { ...b.guidelines, ...patch } });

  return (
    <div className="bk" role="dialog" aria-label="Brand Kits">
      <header className="bkhead">
        <div className="brand"><span className="mark" aria-hidden="true"></span><b>Brand Kits</b></div>
        <span className="saved muted">{p.storageNote}</span>
        <div className="acts">
          <button className="btn ghost" onClick={() => importRef.current.click()}><Icon n="upload" s={16} />Import</button>
          <button className="btn ghost" onClick={() => p.onExport(brands.map((x) => x.id))} disabled={!brands.length}><Icon n="download" s={16} />Export all</button>
          <button className="btn primary" onClick={p.onClose}><Icon n="check" s={16} />Back to editor</button>
          <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={(e) => { if (e.target.files[0]) p.onImport(e.target.files[0]); e.target.value = ""; }} />
        </div>
      </header>
      <div className="bkbody">
        <nav className="bklist">
          <button className="tool big" onClick={p.onCreate}><Icon n="plus" />New brand</button>
          <ul>
            {brands.map((x) => (
              <li key={x.id}>
                <button className={x.id === editingId ? "on" : ""} onClick={() => p.setEditingId(x.id)}>
                  <span className="dots"><i style={{ background: x.primaryColor }}></i><i style={{ background: x.secondaryColor }}></i></span>
                  <span className="lname">{x.name || "Untitled brand"}<small>{x.id === p.activeBrandId ? "In use in editor" : x.tagline || "No tagline yet"}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="bkmain">
          {!b ? (
            <div className="bkempty">
              <div className="bigmark" aria-hidden="true"><i></i><i></i><i></i></div>
              <h2>Create your first brand kit</h2>
              <p>A brand kit keeps your logos, colours, fonts, images and rules in one place, ready to use in every design.</p>
              <div className="row2"><button className="btn primary" onClick={p.onCreate}><Icon n="plus" s={16} />New brand</button><button className="btn ghost" onClick={() => importRef.current.click()}><Icon n="upload" s={16} />Import a kit</button></div>
            </div>
          ) : (
            <>
              <div className="bktop">
                <input className="bkname" type="text" value={b.name} onChange={(e) => up({ name: e.target.value })} aria-label="Brand name" placeholder="Brand name" />
                <div className="acts">
                  <button className="btn primary" onClick={() => p.onUse(b.id)}><Icon n="brand" s={16} />{b.id === p.activeBrandId ? "Open in editor" : "Use in editor"}</button>
                  <button className="btn ghost" onClick={() => p.onExport([b.id])}><Icon n="download" s={16} />Export</button>
                  <button className="btn ghost danger" onClick={() => p.onDelete(b.id)}><Icon n="trash" s={16} />Delete</button>
                </div>
              </div>
              <div className="tabs" role="tablist">
                {[["identity", "Identity"], ["assets", `Asset library (${assets.filter((a) => a.category !== "logo" && a.category !== "font").length})`], ["guidelines", "Guidelines"]].map(([k, l]) => (
                  <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
                ))}
              </div>

              {tab === "identity" && (
                <div className="bkgrid">
                  <section className="card2">
                    <h4>About the brand</h4>
                    <label className="field"><span className="lbl">Brand name</span><input type="text" value={b.name} onChange={(e) => up({ name: e.target.value })} /></label>
                    <div className="field"><span className="lbl">Also known as (aliases)</span>
                      <ListEditor tags items={b.aliases || []} onChange={(v) => up({ aliases: v })} placeholder="e.g. short name, old name, abbreviation" addLabel="Add alias" />
                      <small className="muted">The Creative Agent recognises the brand by its name or any of these.</small>
                    </div>
                    <label className="field"><span className="lbl">Industry / category</span><input type="text" value={b.industry || ""} placeholder="e.g. Wellness spa, Packaged food, Coworking" onChange={(e) => up({ industry: e.target.value })} /></label>
                    <label className="field"><span className="lbl">Tagline</span><input type="text" value={b.tagline} placeholder="e.g. Spaces that work for you" onChange={(e) => up({ tagline: e.target.value })} /></label>
                    <label className="field"><span className="lbl">Brand description</span><textarea rows={3} value={b.description} placeholder="What the brand does and what makes it different" onChange={(e) => up({ description: e.target.value })} /></label>
                    <label className="field"><span className="lbl">Target audience</span><textarea rows={2} value={b.audience} placeholder="Who the brand speaks to" onChange={(e) => up({ audience: e.target.value })} /></label>
                    <label className="field"><span className="lbl">Tone of voice</span><textarea rows={2} value={b.tone} placeholder="How the brand sounds" onChange={(e) => up({ tone: e.target.value })} /></label>
                    <div className="chips">{TONES.map((t) => <button key={t} className="chip sm" onClick={() => up({ tone: b.tone ? (b.tone.toLowerCase().includes(t.toLowerCase()) ? b.tone : b.tone.replace(/[\s,.]*$/, "") + ", " + t.toLowerCase()) : t })}>+ {t}</button>)}</div>
                  </section>
                  <section className="card2">
                    <h4>Logos</h4>
                    <div className="row2 alt">
                      <LogoSlot label="Primary logo" asset={logo("primary")} onUpload={(f) => p.onUploadLogo(b.id, "primary", f)} onRemove={() => p.onRemoveLogo(b.id, "primary")} />
                      <LogoSlot label="Secondary logo" asset={logo("secondary")} onUpload={(f) => p.onUploadLogo(b.id, "secondary", f)} onRemove={() => p.onRemoveLogo(b.id, "secondary")} />
                    </div>
                  </section>
                  <section className="card2">
                    <h4>Colours</h4>
                    <div className="row2 alt">
                      <ColorField label="Primary colour" value={b.primaryColor} onChange={(v) => up({ primaryColor: v })} />
                      <ColorField label="Secondary colour" value={b.secondaryColor} onChange={(v) => up({ secondaryColor: v })} />
                    </div>
                    <span className="lbl">Additional brand colours</span>
                    <div className="xcols">
                      {b.extraColors.map((c, i) => (
                        <div key={c + i} className="xcol">
                          <input type="color" value={c} aria-label={"Brand colour " + (i + 3)} onChange={(e) => up({ extraColors: b.extraColors.map((x, j) => (j === i ? e.target.value : x)) })} />
                          <code>{c}</code>
                          <button className="mini" onClick={() => up({ extraColors: b.extraColors.filter((_, j) => j !== i) })} aria-label={"Remove " + c}><Icon n="close" s={14} /></button>
                        </div>
                      ))}
                      <div className="xcol add">
                        <input type="color" value={newColor} onChange={(e) => setNewColor(e.target.value)} aria-label="New colour" />
                        <button className="tool" onClick={() => up({ extraColors: [...b.extraColors, newColor] })}><Icon n="plus" s={16} />Add colour</button>
                      </div>
                    </div>
                  </section>
                  <section className="card2">
                    <h4>Fonts</h4>
                    <FontSelect label="Primary font (headings)" value={b.primaryFont} onChange={(f) => up({ primaryFont: f })} onUpload={(file) => p.onUploadFont(b.id, "primaryFont", file)} />
                    <FontSelect label="Secondary font (body text)" value={b.secondaryFont} onChange={(f) => up({ secondaryFont: f })} onUpload={(file) => p.onUploadFont(b.id, "secondaryFont", file)} />
                  </section>
                </div>
              )}

              {tab === "assets" && (
                <div className="bkassets">
                  {ASSET_CATS.map(([k, l, d]) => {
                    const list = assets.filter((a) => a.category === k);
                    return (
                      <section key={k} className="card2">
                        <h4>{l} <small>{list.length}</small></h4>
                        <p className="hint">{d}</p>
                        <UploadZone label={"Upload " + l.toLowerCase()} onFiles={(files) => p.onUploadAssets(b.id, k, files)} />
                        <AssetGrid list={list} onOpen={p.onPreview} onDelete={p.onDeleteAsset} />
                      </section>
                    );
                  })}
                </div>
              )}

              {tab === "guidelines" && (
                <div className="bkgrid">
                  <section className="card2">
                    <h4>Approved headlines &amp; taglines</h4>
                    <p className="hint">Ready-to-use lines. In the editor, click one to place it on the canvas.</p>
                    <ListEditor items={b.guidelines.headlines} onChange={(v) => g({ headlines: v })} placeholder="Type a headline and press Enter" />
                  </section>
                  <section className="card2">
                    <h4>Restricted words</h4>
                    <p className="hint">Words the brand must never use. The editor warns you if one appears in your text.</p>
                    <ListEditor tags items={b.guidelines.restricted} onChange={(v) => g({ restricted: v })} placeholder="e.g. cheapest" />
                  </section>
                  <section className="card2">
                    <h4>Approved business facts</h4>
                    <p className="hint">Numbers and claims that are confirmed and safe to publish.</p>
                    <ListEditor items={b.guidelines.facts} onChange={(v) => g({ facts: v })} placeholder="e.g. 40+ centres across 12 cities" />
                  </section>
                  <section className="card2">
                    <h4>Visual guidelines</h4>
                    <textarea rows={5} value={b.guidelines.visual} placeholder="Photography style, use of colour, spacing, what to avoid…" onChange={(e) => g({ visual: e.target.value })} />
                    <h4>Logo usage guidelines</h4>
                    <textarea rows={4} value={b.guidelines.logoUsage} placeholder="Minimum size, clear space, which logo on dark backgrounds…" onChange={(e) => g({ logoUsage: e.target.value })} />
                  </section>
                  <section className="card2 wide">
                    <h4>Additional creative instructions</h4>
                    <textarea rows={4} value={b.guidelines.instructions} placeholder="Anything else a designer should know" onChange={(e) => g({ instructions: e.target.value })} />
                  </section>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ================= Brand tab in the editor's left sidebar ================= */
export function BrandPanel(p) {
  const { brands, brand } = p;
  const [cat, setCat] = useState("product");
  const upRef = useRef();
  if (!brands.length) {
    return (
      <section>
        <div className="bkempty small">
          <div className="bigmark" aria-hidden="true"><i></i><i></i><i></i></div>
          <h3 className="plain">No brand kits yet</h3>
          <p>Save your logos, colours, fonts and rules once, then use them in every design.</p>
          <button className="btn primary" onClick={() => p.onCreate()}><Icon n="plus" s={16} />Create a brand kit</button>
        </div>
      </section>
    );
  }
  const list = (p.assets || []).filter((a) => a.category === cat);
  const logo = (slot) => (brand && brand.logos[slot] ? (p.assets || []).find((a) => a.id === brand.logos[slot]) : null);
  const pal = brandPalette(brand);
  return (
    <>
      <section>
        <h3>Active brand</h3>
        <div className="brandpick">
          <select value={brand ? brand.id : ""} onChange={(e) => p.setBrandId(e.target.value || null)} aria-label="Select brand">
            <option value="">No brand selected</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name || "Untitled brand"}</option>)}
          </select>
          <button className="ic bordered" onClick={() => p.openManager(brand ? brand.id : brands[0].id)} title="Edit brand kit" aria-label="Edit brand kit"><Icon n="edit" s={16} /></button>
        </div>
        {!brand && <p className="hint">Choose a brand to load its colours, fonts, logos and assets.</p>}
      </section>
      {brand && (
        <>
          {p.restrictedHits.length > 0 && (
            <div className="warn"><Icon n="warn" s={16} /><span>Restricted words on the canvas: <b>{p.restrictedHits.join(", ")}</b></span></div>
          )}
          <section>
            <h3>Logos</h3>
            <div className="row2">
              {["primary", "secondary"].map((slot) => {
                const a = logo(slot);
                return (
                  <button key={slot} className="logotile checker" disabled={!a} onClick={() => p.onInsertLogo(slot)} title={a ? `Insert ${slot} logo` : `No ${slot} logo — add one in the brand kit`}>
                    {a ? <img src={a.data} alt={slot + " logo"} /> : <span className="muted">No {slot} logo</span>}
                    <small>{slot === "primary" ? "Primary" : "Secondary"}{a ? " · insert" : ""}</small>
                  </button>
                );
              })}
            </div>
          </section>
          <section>
            <h3>Colours</h3>
            <div className="swatches">{pal.map((c, i) => <button key={c + i} className="sw" style={{ background: c }} onClick={() => p.onColor(c)} title={c} aria-label={"Apply brand colour " + c}></button>)}</div>
            <p className="hint">Click a colour to apply it to the selected text, or to the background when nothing is selected.</p>
          </section>
          <section>
            <h3>Fonts</h3>
            {[["primaryFont", "Heading", "heading"], ["secondaryFont", "Body", "body"]].map(([k, l, kind]) => (
              <div key={k} className="fontrow">
                <span className="aa" style={{ fontFamily: `"${brand[k]}", sans-serif` }}>Aa</span>
                <span className="lname">{brand[k]}<small>{l} font</small></span>
                <button className="tool sm" onClick={() => p.onBrandText(kind)}><Icon n="plus" s={14} />Text</button>
              </div>
            ))}
          </section>
          {brand.guidelines.headlines.length > 0 && (
            <section>
              <h3>Approved headlines</h3>
              {brand.guidelines.headlines.map((h, i) => <button key={i} className="hl" onClick={() => p.onBrandText("heading", h)} title="Add to canvas">{h}</button>)}
            </section>
          )}
          <section>
            <h3>Asset library</h3>
            <div className="seg3">
              {ASSET_CATS.map(([k, l]) => <button key={k} className={cat === k ? "on" : ""} onClick={() => setCat(k)}>{l.split(" ")[0] === "Reference" ? "References" : l.split(" ")[0] === "Product" ? "Products" : "Assets"}</button>)}
            </div>
            <AssetGrid list={list} onOpen={p.onPreview} onDelete={p.onDeleteAsset} onAdd={p.onInsertAsset} />
            <button className="tool" onClick={() => upRef.current.click()}><Icon n="upload" s={16} />Upload to {ASSET_CATS.find((c) => c[0] === cat)[1].toLowerCase()}</button>
            <input ref={upRef} type="file" accept="image/*" multiple hidden onChange={(e) => { p.onUploadAssets(brand.id, cat, [...e.target.files]); e.target.value = ""; }} />
            {list.length > 0 && <p className="hint">Click a picture to add it to the canvas.</p>}
          </section>
          <section>
            <h3>Brand elements on canvas <small>{p.lockInfo.count}</small></h3>
            <button className="tool" onClick={p.onToggleLock} disabled={!p.lockInfo.count}><Icon n={p.lockInfo.allLocked ? "unlock" : "lock"} s={16} />{p.lockInfo.allLocked ? "Unlock brand elements" : "Lock brand elements"}</button>
          </section>
          <section>
            <details className="guide">
              <summary>Brand guidelines</summary>
              {[["Tagline", brand.tagline], ["Description", brand.description], ["Audience", brand.audience], ["Tone of voice", brand.tone], ["Visual guidelines", brand.guidelines.visual], ["Logo usage", brand.guidelines.logoUsage], ["Creative instructions", brand.guidelines.instructions]].filter(([, v]) => v).map(([k, v]) => <p key={k}><b>{k}</b>{v}</p>)}
              {brand.guidelines.facts.length > 0 && <p><b>Approved facts</b>{brand.guidelines.facts.map((f, i) => <span key={i} className="fact">{f}</span>)}</p>}
              {brand.guidelines.restricted.length > 0 && <p><b>Restricted words</b>{brand.guidelines.restricted.join(", ")}</p>}
              <button className="tool" onClick={() => p.openManager(brand.id)}><Icon n="edit" s={16} />Edit brand kit</button>
            </details>
          </section>
        </>
      )}
    </>
  );
}
