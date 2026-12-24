import { Icon } from "./shared.jsx";
import { DesignPreview, ensureFonts } from "./layout.jsx";
import { CONCEPTS, PURPOSES, STYLES, conceptOrder, preflight, buildGeneratePrompt, buildRevisionPrompt, validateDesign, aiErrorMessage } from "./ai.js";
import { polish, imageTone } from "./quality.js";
import { generateCreative } from "./agentcore.js";
const { useState, useRef, useEffect } = React;

const FORM_KEY = "ai-creative-studio-ai-form";
const SIZES = [["1080x1080", "Square 1080×1080"], ["1080x1350", "Portrait 1080×1350"], ["1080x1920", "Story 1080×1920"], ["1920x1080", "Landscape 1920×1080"]];
const REVISIONS = ["Make the headline bigger", "Move the logo to the top-right corner", "Make the layout more premium", "Reduce the amount of text", "Give the product image more space", "Create another layout without changing the copy"];
const DEFAULT_FORM = { brief: "", headline: "", subheadline: "", cta: "", purpose: PURPOSES[0], audience: "", style: STYLES[0], size: "current", count: 3, imageId: "", copyMode: "suggest", quality: "best" };
const loadForm = () => { try { return { ...DEFAULT_FORM, ...JSON.parse(localStorage.getItem(FORM_KEY) || "{}") }; } catch (_) { return DEFAULT_FORM; } };
const SENDABLE = /^data:image\/(png|jpeg|webp|gif);base64,/;
const crit = (q) => q.issues.filter((i) => i.level === "critical").length;
const STAGES = { thinking: "Art directing — the AI is planning the layout…", writing: "Writing the layout", checking: "Checking text, contrast and brand rules…", repairing: "Fixing critical problems with a second AI pass…" };

export function AIPanel(p) {
  const { brands, brand, assets, logos, ai } = p;
  const [form, setForm] = useState(loadForm);
  const [vars, setVars] = useState([]);
  const [running, setRunning] = useState(0);
  const [dockOpen, setDockOpen] = useState(false);
  const [rev, setRev] = useState({ text: "", status: "idle", summary: "", fixed: [], issues: [], error: "", chars: 0 });
  const [toned, setToned] = useState([]);
  const ctl = useRef(null); const revCtl = useRef(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  useEffect(() => { try { localStorage.setItem(FORM_KEY, JSON.stringify(form)); } catch (_) {} }, [form]);
  useEffect(() => { if (form.imageId && form.imageId !== "none" && !assets.some((a) => a.id === form.imageId)) set("imageId", ""); }, [assets, brand]);
  useEffect(() => { let live = true; Promise.all(logos.map(async (l) => ({ ...l, tone: (await imageTone(l.data)).tone }))).then((t) => live && setToned(t)); return () => { live = false; }; }, [logos.map((l) => l.data.length + l.slot).join()]);

  const photos = assets.filter((a) => a.category === "product");
  const images = assets.filter((a) => a.category === "product" || a.category === "asset");
  const refsAll = assets.filter((a) => a.category === "reference" && SENDABLE.test(a.data));
  const assetsById = Object.fromEntries(assets.filter((a) => a.category !== "font" && a.category !== "logo").map((a) => [a.id, a]));
  const autoPhoto = photos.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0] || null;
  const photo = form.imageId === "none" ? null : form.imageId ? assets.find((a) => a.id === form.imageId) || null : autoPhoto;
  const checks = preflight(brand, assets, logos);
  const ready = ai.state === "ready";
  const [W, H] = form.size === "current" ? [p.canvas.width, p.canvas.height] : form.size.split("x").map(Number);
  const canGenerate = ready && brand && !running && (form.brief.trim() || form.headline.trim());
  const logoInfo = toned.length === logos.length ? toned : logos;
  const tier = form.quality === "fast" ? "default" : "complex";

  const update = (i, patch) => setVars((v) => v.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const runOne = async (i, key, keys, signal) => {
    update(i, { status: "loading", stage: "thinking", chars: 0, error: "" });
    try {
      const result = await generateCreative({ sample: p.sample(), brand, logos: logoInfo, assets, form, W, H, concept: key, others: keys.filter((k) => k !== key), photo, refs: refsAll, tier, signal,
        onStage: (stage, chars) => update(i, chars != null ? { stage, chars } : { stage }) });
      update(i, { status: "done", stage: "", result: { ...result, placeholder: result.placeholder || (!photo && !result.doc.elements.some((e) => e.type === "image")) } });
    } catch (e) {
      update(i, { status: "error", stage: "", error: aiErrorMessage(e) });
      if (e && ["not_granted", "sampling_disabled", "capability_disabled", "not_declared"].includes(e.code)) p.onAiBlocked(aiErrorMessage(e));
    }
  };
  const generate = async () => {
    if (!canGenerate) return;
    const keys = conceptOrder(form.style, !!photo).slice(0, form.count);
    ctl.current = new AbortController();
    setRunning((n) => n + 1); setDockOpen(true);
    setVars(keys.map((k) => ({ key: k, status: "loading", stage: "thinking", chars: 0, size: [W, H] })));
    await Promise.all(keys.map((k, i) => runOne(i, k, keys, ctl.current.signal)));
    setRunning((n) => n - 1);
  };
  const regenerate = async (i) => {
    const keys = vars.map((v) => v.key);
    if (!ctl.current || ctl.current.signal.aborted) ctl.current = new AbortController();
    setRunning((n) => n + 1);
    await runOne(i, keys[i], keys, ctl.current.signal);
    setRunning((n) => n - 1);
  };

  const revise = async (instruction) => {
    const text = (instruction || rev.text).trim();
    if (!text || !ready || !brand || rev.status === "loading") return;
    const doc = p.getDoc();
    if (!doc.elements.length) { setRev((r) => ({ ...r, status: "error", error: "The canvas is empty — generate or add a design first." })); return; }
    revCtl.current = new AbortController();
    setRev({ text, status: "loading", summary: "", fixed: [], issues: [], error: "", chars: 0 });
    try {
      const prompt = buildRevisionPrompt({ brand, logos: logoInfo, assets, doc, instruction: text, keepCopy: true });
      const spec = await p.sample().json(prompt, { cache: false, signal: revCtl.current.signal, modelTier: tier, onText: ({ text: t }) => setRev((r) => ({ ...r, chars: t.length })) });
      const v = validateDesign(spec, { W: doc.width, H: doc.height, brand, assetsById, logos: logoInfo, prev: doc, form: null, photo: null });
      const q = await polish(v.doc, { brand, logos: logoInfo, form: null, colorFixes: v.colorFixes });
      p.onApplyRevision(q.doc);
      setRev({ text: "", status: "done", summary: typeof spec.summary === "string" ? spec.summary.slice(0, 400) : "Design updated.", fixed: [...v.warnings, ...q.fixed], issues: q.issues, error: "", chars: 0, imagePrompt: typeof spec.imagePrompt === "string" ? spec.imagePrompt.slice(0, 1500) : "" });
    } catch (e) {
      setRev((r) => ({ ...r, status: e && e.code === "cancelled" ? "idle" : "error", error: aiErrorMessage(e) }));
      if (e && ["not_granted", "sampling_disabled"].includes(e.code)) p.onAiBlocked(aiErrorMessage(e));
    }
  };

  if (!brands.length) {
    return (
      <section>
        <div className="bkempty small">
          <div className="bigmark" aria-hidden="true"><i></i><i></i><i></i></div>
          <h3 className="plain">Create a brand kit first</h3>
          <p>The AI designs with your brand's colours, fonts, logos, images and rules, so it needs a brand kit to work from.</p>
          <button className="btn primary" onClick={p.onCreateBrand}><Icon n="plus" s={16} />Create a brand kit</button>
        </div>
      </section>
    );
  }

  const done = vars.filter((v) => v.status === "done").length;
  const dock = dockOpen && vars.length > 0 && p.dockEl ? ReactDOM.createPortal(
    <div className="vdock" role="dialog" aria-label="Generated variations">
      <div className="vdhead">
        <div><b>Variations</b> <span className="muted">{done} of {vars.length} ready · {W}×{H}</span></div>
        <div className="acts">
          {running > 0 && <button className="btn ghost" onClick={() => ctl.current && ctl.current.abort()}><Icon n="close" s={16} />Stop</button>}
          <button className="btn ghost" onClick={() => setDockOpen(false)}><Icon n="layers" s={16} />Back to canvas</button>
        </div>
      </div>
      <div className="vgrid">
        {vars.map((v, i) => <VariationCard key={i} v={v} onUse={() => { p.onLoad(v.result.doc, v.result.issues); setDockOpen(false); }} onRegen={() => regenerate(i)} canRegen={ready && brand} say={p.say} />)}
      </div>
    </div>, p.dockEl) : null;

  return (
    <>
      {dock}
      {ai.state !== "ready" && (
        <div className={"aistate " + ai.state}>
          <Icon n={ai.state === "checking" ? "sparkle" : "warn"} s={16} />
          <span>{ai.state === "checking" ? "Connecting to the AI service…" : ai.message || "AI generation isn't available yet. An admin needs to add the company AI key in Admin → AI settings."}</span>
        </div>
      )}
      <section>
        <h3>AI Generate</h3>
        <label className="field"><span className="lbl">Brand</span>
          <select value={brand ? brand.id : ""} onChange={(e) => p.setBrandId(e.target.value || null)}>
            <option value="">Select a brand…</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name || "Untitled brand"}</option>)}
          </select>
        </label>
        {brand && (
          <ul className="preflight" aria-label="Brand asset check">
            {checks.map((c, i) => <li key={i} className={c.ok ? "ok" : c.level}><Icon n={c.ok ? "check" : "warn"} s={14} /><span>{c.text}</span></li>)}
            {checks.some((c) => !c.ok && c.level !== "info") && <li className="info"><button className="tool sm" onClick={() => p.openManager(brand.id)}><Icon n="edit" s={14} />Fix in Brand Kits</button></li>}
          </ul>
        )}
        <label className="field"><span className="lbl">Creative brief</span>
          <textarea rows={4} value={form.brief} placeholder="What is this creative for, and what should people feel or do?" onChange={(e) => set("brief", e.target.value)} />
        </label>
        <label className="field"><span className="lbl">Headline</span><input type="text" value={form.headline} onChange={(e) => set("headline", e.target.value)} /></label>
        <label className="field"><span className="lbl">Subheadline</span><input type="text" value={form.subheadline} onChange={(e) => set("subheadline", e.target.value)} /></label>
        <label className="field"><span className="lbl">Call to action</span><input type="text" value={form.cta} placeholder="e.g. Book a tour" onChange={(e) => set("cta", e.target.value)} /></label>
        <div className="field"><span className="lbl">Copy</span>
          <div className="seg two">
            <button className={form.copyMode === "exact" ? "on" : ""} onClick={() => set("copyMode", "exact")}>Use my exact copy</button>
            <button className={form.copyMode === "suggest" ? "on" : ""} onClick={() => set("copyMode", "suggest")}>Let AI suggest</button>
          </div>
        </div>
        <label className="field"><span className="lbl">Creative purpose</span>
          <select value={form.purpose} onChange={(e) => set("purpose", e.target.value)}>{PURPOSES.map((x) => <option key={x}>{x}</option>)}</select>
        </label>
        <label className="field"><span className="lbl">Target audience</span><input type="text" value={form.audience} placeholder={brand && brand.audience ? brand.audience : "Who is this for?"} onChange={(e) => set("audience", e.target.value)} /></label>
        <label className="field"><span className="lbl">Design style</span>
          <select value={form.style} onChange={(e) => set("style", e.target.value)}>{STYLES.map((x) => <option key={x}>{x}</option>)}</select>
        </label>
        <label className="field"><span className="lbl">Target dimensions</span>
          <select value={form.size} onChange={(e) => set("size", e.target.value)}>
            <option value="current">Current canvas ({p.canvas.width}×{p.canvas.height})</option>
            {SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <div className="field"><span className="lbl">Number of variations</span>
          <div className="seg">{[1, 3, 5].map((n) => <button key={n} className={form.count === n ? "on" : ""} onClick={() => set("count", n)}>{n}</button>)}</div>
        </div>
        <div className="field"><span className="lbl">Product image</span>
          {brand && (images.length ? (
            <div className="pickgrid">
              <button className={"pick none" + (!form.imageId ? " on" : "")} onClick={() => set("imageId", "")} title="Use the best product photo automatically">Auto{autoPhoto ? "" : " (none)"}</button>
              <button className={"pick none" + (form.imageId === "none" ? " on" : "")} onClick={() => set("imageId", "none")}>No image</button>
              {images.map((a) => <button key={a.id} className={"pick checker" + (form.imageId === a.id || (!form.imageId && autoPhoto && autoPhoto.id === a.id) ? " on" : "")} onClick={() => set("imageId", a.id)} title={`${a.name} · ${a.w}×${a.h}`}><img src={a.data} alt={a.name} /></button>)}
            </div>
          ) : <p className="hint">No product photos yet — layouts will be type-led or clearly marked placeholders.</p>)}
          {photo && <p className="hint">Using “{photo.name}” ({photo.w}×{photo.h}). The AI looks at the photo to crop and place it{refsAll.length ? `, plus ${Math.min(2, refsAll.length)} reference creative${refsAll.length > 1 ? "s" : ""} for style` : ""}.</p>}
        </div>
        <div className="field"><span className="lbl">Design quality</span>
          <div className="seg two">
            <button className={form.quality === "best" ? "on" : ""} onClick={() => set("quality", "best")}>Best (slower)</button>
            <button className={form.quality === "fast" ? "on" : ""} onClick={() => set("quality", "fast")}>Faster</button>
          </div>
        </div>
        {running
          ? <button className="btn primary wide" onClick={() => ctl.current && ctl.current.abort()}><Icon n="close" s={16} />Stop generating</button>
          : <button className="btn primary wide" onClick={generate} disabled={!canGenerate}><Icon n="sparkle" s={16} />Generate {form.count > 1 ? form.count + " variations" : "creative"}</button>}
        {vars.length > 0 && !dockOpen && <button className="btn ghost wide" onClick={() => setDockOpen(true)}><Icon n="eye" s={16} />Show variations ({done}/{vars.length})</button>}
        {!running && ready && brand && !(form.brief.trim() || form.headline.trim()) && <p className="hint">Add a brief or a headline to start.</p>}
        {!brand && <p className="hint">Select a brand to generate.</p>}
      </section>

      <section>
        <h3>AI revision</h3>
        <textarea rows={3} value={rev.text} placeholder="Tell the AI what to change in the current design" onChange={(e) => setRev((r) => ({ ...r, text: e.target.value }))}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) revise(); }} />
        <div className="chips">{REVISIONS.map((r) => <button key={r} className="chip sm" onClick={() => setRev((x) => ({ ...x, text: r }))}>{r}</button>)}</div>
        {rev.status === "loading"
          ? <button className="btn ghost wide" onClick={() => revCtl.current && revCtl.current.abort()}><span className="spin dark" aria-hidden="true"></span>{rev.chars ? "Revising…" : "Thinking…"} Stop</button>
          : <button className="btn primary wide" onClick={() => revise()} disabled={!ready || !brand || !rev.text.trim()}><Icon n="sparkle" s={16} />Apply change</button>}
        {rev.status === "done" && <div className="vnote"><Icon n="check" s={16} /><span>{rev.summary} <em>Ctrl+Z undoes it.</em></span></div>}
        {rev.status === "done" && <QualityReport fixed={rev.fixed} issues={rev.issues} />}
        {rev.status === "done" && rev.imagePrompt && <ImagePrompt text={rev.imagePrompt} say={p.say} />}
        {rev.status === "error" && <div className="verr"><Icon n="warn" s={16} /><span>{rev.error}</span></div>}
      </section>
    </>
  );
}

function VariationCard({ v, onUse, onRegen, canRegen, say }) {
  const r = v.result;
  const art = r && r.art;
  const ART = [["visualHook", "Visual hook"], ["mainSubject", "Main subject"], ["headlineHierarchy", "Headline hierarchy"], ["imageComposition", "Image composition"], ["typographyDirection", "Typography"], ["colourBalance", "Colour balance"], ["logoPlacement", "Logo placement"], ["overall", "Art direction"]];
  return (
    <article className={"vcard " + v.status}>
      <div className="vhead">
        <div><b>{r ? r.conceptName : CONCEPTS[v.key].name}</b><span className="muted">{CONCEPTS[v.key].name}</span></div>
        {r && <span className={"score " + (r.score >= 85 ? "good" : r.score >= 65 ? "mid" : "low")} title="Automatic quality score">{r.score}</span>}
      </div>
      {r && r.placeholder && <div className="phbadge"><Icon n="warn" s={14} />Placeholder layout — no product photography. Replace the hatched area with a real photo.</div>}
      {v.status === "loading" && <div className="vload" style={{ aspectRatio: `${v.size[0]}/${v.size[1]}` }}><span className="spin" aria-hidden="true"></span><span>{v.stage === "writing" ? `${STAGES.writing}… ${Math.round(v.chars / 100) / 10}k characters` : STAGES[v.stage] || STAGES.thinking}</span></div>}
      {v.status === "error" && <div className="verr"><Icon n="warn" s={16} /><span>{v.error}</span></div>}
      {r && v.status === "done" && <button className="vprev" onClick={onUse} title="Load into the editor"><DesignPreview doc={r.doc} /></button>}
      <div className="vacts">
        {r && v.status === "done" && <button className="btn primary" onClick={onUse}><Icon n="check" s={16} />Use this design</button>}
        {v.status !== "loading" && <button className="btn ghost" onClick={onRegen} disabled={!canRegen}><Icon n="redo" s={16} />Regenerate</button>}
      </div>
      {r && v.status === "done" && (
        <>
          {r.rationale && <p className="vrat">{r.rationale}</p>}
          <QualityReport fixed={r.fixed} issues={r.issues} />
          {art && <details className="artdir"><summary>Art direction</summary><dl>{ART.filter(([k]) => typeof art[k] === "string" && art[k]).map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{art[k].slice(0, 400)}</dd></div>)}</dl></details>}
          {r.imagePrompt && <ImagePrompt text={r.imagePrompt} say={say} />}
        </>
      )}
    </article>
  );
}

function QualityReport({ fixed, issues }) {
  if (!fixed.length && !issues.length) return <div className="qok"><Icon n="check" s={14} />Passed all quality checks</div>;
  const att = issues.filter((i) => i.level !== "info"), info = issues.filter((i) => i.level === "info");
  return (
    <details className="qrep" open={att.some((i) => i.level === "critical")}>
      <summary><Icon n={att.length ? "warn" : "check"} s={14} />{att.length ? `${att.length} to review` : "No problems left"}{fixed.length ? ` · ${fixed.length} auto-fixed` : ""}</summary>
      {att.length > 0 && <ul className="qatt">{att.map((x, i) => <li key={i} className={x.level}>{x.msg}</li>)}</ul>}
      {info.length > 0 && <ul className="qinfo">{info.map((x, i) => <li key={i}>{x.msg}</li>)}</ul>}
      {fixed.length > 0 && <><p className="qsub">Corrected automatically</p><ul className="qfix">{fixed.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
    </details>
  );
}

function ImagePrompt({ text, say }) {
  return (
    <details className="iprompt">
      <summary>Suggested image prompt</summary>
      <p>{text}</p>
      <button className="tool sm" onClick={() => navigator.clipboard.writeText(text).then(() => say("Image prompt copied — paste it into ChatGPT"), () => say("Copy was blocked by the browser"))}>Copy prompt</button>
    </details>
  );
}
