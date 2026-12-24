"""Auto-layout engine, end to end, with the real Adhira & Appa brand kit, logo and reference (read-only from a
studio database: data/studio.db or the path given), against the local fake OpenAI server (no API credits).
One prompt + one Generate click must give a complete creative that contains every approved line exactly once,
as separate editable layers, with the generated photo visible — verified on the RENDERED output:
  - every text element really shows up in the PNG (pixels change where it is drawn), nothing overlaps or is clipped
  - preview, editor, SVG export and PNG export agree
  - Regenerate gives a different composition with the same photo (no new image call); resize keeps copy + photo
  - short copy, long copy, a layout reference, and several sizes
Optional: FONTS_CSS=/path/fonts.css serves the brand fonts locally (the sandbox can't reach Google Fonts)."""
import asyncio, os, subprocess, sys, tempfile, time, json, sqlite3, urllib.request, io, base64, re
import numpy as np
from PIL import Image
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8450, 8451; BASE = f"http://localhost:{PORT}"
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "data", "studio.db")
OUT = os.environ.get("ENGINE_OUT") or tempfile.mkdtemp()
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:600]))
def fake(p, b=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{FPORT}{p}", data=json.dumps(b).encode() if b else None, method="POST" if b else "GET")).read() or b"null")

src = sqlite3.connect(f"file:{SRC}?mode=ro", uri=True)
brand = [json.loads(d) for (d,) in src.execute("select data from records where store='brands'") if json.loads(d).get("name") == "Adhira & Appa"][0]
assets = [json.loads(d) for (d,) in src.execute("select data from records where store='assets' and brand_id=? and category='logo'", (brand["id"],))]
fonts = [json.loads(d) for (d,) in src.execute("select data from records where store='assets' and brand_id=? and category='font'", (brand["id"],))]
assets = [a for a in assets if a["id"] == brand["logos"]["primary"]] or assets
run0 = json.loads(src.execute("select data from records where store='runs' and id='runmxha0a3j6z2t4'").fetchone()[0])
PROMPT = run0["prompt"]
LATEST = None
for (d,) in src.execute("select data from records where store='runs' order by updated_at desc"):
    rr = json.loads(d)
    if rr.get("copy") and "ENQUIRE TODAY" in rr["copy"] and not (rr.get("refStyle") or {}).get("blueprint") and rr.get("brandId") == brand["id"] and any((x.get("result") or {}).get("doc", {}).get("engine") for x in rr.get("results", [])): LATEST = rr; break
if LATEST: LATEST.pop("_rev", None); LATEST.pop("_by", None)
NEWEST = None  # the newest creative made from a finished-ad reference before blueprints existed (e.g. with a document title and SUBLINE label)
for (d,) in src.execute("select data from records where store='runs' order by updated_at desc"):
    rr = json.loads(d)
    if rr.get("copy") and rr.get("brandId") == brand["id"] and (rr.get("refStyle") or {}).get("kind") == "layout" and not (rr.get("refStyle") or {}).get("blueprint") and (LATEST is None or rr["id"] != LATEST["id"]) and any((x.get("result") or {}).get("doc", {}).get("engine") for x in rr.get("results", [])): NEWEST = rr; break
if NEWEST: NEWEST.pop("_rev", None); NEWEST.pop("_by", None)
LIVE = None  # the newest creative that already used a reference blueprint (the live run that fell back to a split layout)
for (d,) in src.execute("select data from records where store='runs' order by updated_at desc"):
    rr = json.loads(d)
    if rr.get("copy") and rr.get("brandId") == brand["id"] and (rr.get("refStyle") or {}).get("blueprint") and any(((x.get("result") or {}).get("doc", {}).get("engine") or {}).get("composition") not in (None, "reference") for x in rr.get("results", [])): LIVE = rr; break
if LIVE: LIVE.pop("_rev", None); LIVE.pop("_by", None)
BP_AD3 = json.load(open(os.environ["BP_JSON"]))["ad3"] if os.environ.get("BP_JSON") else None
BP_AD11 = json.load(open(os.environ["BP_JSON"]))["ad11"] if os.environ.get("BP_JSON") else None
ref = run0["attachments"]["reference"]; REF_DATA = run0["images"][ref["data"]] if ref["data"].startswith("img:") else ref["data"]
T = tempfile.mkdtemp(); REF = os.path.join(T, "Adhira-Appa-reference.png"); open(REF, "wb").write(base64.b64decode(REF_DATA.split(",")[1]))
APPROVED = ["START YOUR OWN\nCAFÉ BUSINESS.", "Partner with Adhira & Appa to build and grow.", "Proven Café Business Model", "End-to-End Business Support",
            "📍 Capital Commitment Starts from ₹70 Lakhs", "🛡️ ₹1.05 Lakhs Monthly Minimum Payout Protection*", "ENQUIRE TODAY"]
ws = lambda s: re.sub(r"\s+", " ", s).strip()

ENTRY = os.path.join(T, "entry.js")
open(ENTRY, "w").write(f'import {{ drawDoc, buildPNG, lineRects, textBox }} from "{ROOT}/client/layout.jsx"; import {{ validateCreative }} from "{ROOT}/client/autolayout.js"; import {{ parseContent }} from "{ROOT}/client/content.js"; window.L = {{ drawDoc, buildPNG, lineRects, textBox }}; window.AL = {{ validateCreative }}; window.CT = {{ parseContent }};')
BUNDLE = subprocess.run(["npx", "esbuild", ENTRY, "--bundle", "--format=iife", "--loader:.jsx=jsx", "--jsx-factory=React.createElement", "--jsx-fragment=React.Fragment"], cwd=ROOT, capture_output=True, text=True).stdout
FONTS_CSS = os.environ.get("FONTS_CSS")

async def route_fonts(ctx):
    if FONTS_CSS: await ctx.route(re.compile(r"https://fonts\.googleapis\.com/.*"), lambda r: r.fulfill(status=200, content_type="text/css", body=open(FONTS_CSS).read()))

async def main():
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); ctx = await br.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True); await route_fonts(ctx)
            pg = await ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
            # independent renderer page (same drawing code as the exporters, separate from the app state)
            rp = await ctx.new_page(); await rp.set_content("<html><body></body></html>")
            if FONTS_CSS: await rp.add_style_tag(path=FONTS_CSS)
            await rp.add_script_tag(path=os.path.join(ROOT, "public/vendor/react.production.min.js")); await rp.add_script_tag(content=BUNDLE)

            await pg.goto(BASE + "/setup"); await pg.fill("#c", open(data + "/setup-code.txt").read().strip()); await pg.fill("#n", "Sai Ram"); await pg.fill("#e", "sai@theebg.com"); await pg.fill("#p", "correct-horse-1"); await pg.click("#b"); await pg.wait_for_url("**/admin**")
            await pg.wait_for_selector("#tp option[value=openai]", state="attached"); await pg.select_option("#tp", "openai"); await pg.fill("#tm", "gpt-5.4-mini"); await pg.select_option("#ip", "openai"); await pg.fill("#im", "gpt-image-2.5-flare"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            row = pg.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            put = "async ([s, id, d]) => { const r = await fetch(`/api/store/${s}/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: JSON.stringify({ data: d, rev: null }) }); return r.status; }"
            st = [await pg.evaluate(put, ["brands", brand["id"], brand])] + [await pg.evaluate(put, ["assets", a["id"], a]) for a in assets + fonts]
            for f in fonts: await rp.evaluate("async ([fam, d]) => { const ff = new FontFace(fam, `url(${d})`); await ff.load(); document.fonts.add(ff); }", [f["family"], f["data"]])
            check("Adhira & Appa brand kit and original logo loaded", all(s == 200 for s in st), st)
            await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(400)
            await pg.select_option(".bpick >> nth=0", brand["id"])

            async def generate(prompt, ref_path=None, copy=None, n_expected=1):
                if ref_path:
                    async with pg.expect_file_chooser() as fc: await pg.click("button.tool.sm:has-text('Reference image')")
                    await (await fc.value).set_files(ref_path); await pg.wait_for_timeout(400)
                if copy is not None:
                    await pg.fill("#exactcopy", copy)
                before = len(fake("/__log")); await pg.fill(".ptext", prompt); await pg.click("button.gen")
                for _ in range(200):
                    await pg.wait_for_timeout(500)
                    stp = await pg.evaluate("document.querySelector('.steps') ? document.querySelector('.steps').innerText : ''")
                    if re.search(r"Final result\n(Complete|.*need your attention|.*Nothing could)", stp) and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1000)
                stp = await pg.evaluate("document.querySelector('.steps').innerText")
                rid = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => j.ids[0])")
                run = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", rid))["item"]
                im = run.get("images") or {}
                for r in run["results"]:
                    if r.get("result"):
                        for e in r["result"]["doc"]["elements"]:
                            if e.get("src") in im: e["src"] = im[e["src"]]
                return stp, run, fake("/__log")[before:]

            def lum(h):
                v = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]; v = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in v]
                return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
            def contrast(a, b): x, y = lum(a), lum(b); return (max(x, y) + 0.05) / (min(x, y) + 0.05)
            def cta_checks(tag, doc, cta_text):
                texts = [e for e in doc["elements"] if e["type"] == "text"]
                ct = [t for t in texts if ws(t["text"]) == ws(cta_text)]
                btns = [e for e in doc["elements"] if e["type"] == "shape" and e.get("role") == "cta-button"]
                check(f"{tag}: CTA wording exact and shown once", len(ct) == 1 and not any(t is not ct[0] and re.sub(r"\W", "", cta_text.lower()) in re.sub(r"\W", "", t["text"].lower()) for t in texts), [t["text"] for t in texts])
                if not ct or not btns: check(f"{tag}: CTA is a button", False, [(e["type"], e.get("role")) for e in doc["elements"]]); return
                t = ct[0]; b = btns[0]
                check(f"{tag}: CTA is a button in the brand secondary colour with readable text", b["fill"].lower() == brand["secondaryColor"].lower() and contrast(t["fill"], b["fill"]) >= 4.5 and doc["elements"].index(t) > doc["elements"].index(b), (b["fill"], t["fill"]))
                return t, b
            async def rendered_checks(tag, doc, approved):
                texts = [e for e in doc["elements"] if e["type"] == "text"]
                cta_word = [a for a in approved if a.upper().startswith("ENQUIRE") or a in ("Visit us today",)]
                if cta_word: cta_checks(tag, doc, cta_word[0])
                got = [t["text"] for t in texts]
                check(f"{tag}: every approved line present exactly once, nothing else", sorted(ws(x) for x in got) == sorted(ws(x) for x in approved), got)
                check(f"{tag}: each approved block is its own text layer", len(texts) == len(approved))
                check(f"{tag}: exact dimensions", (doc["width"], doc["height"]) in [(1080, 1350), (1080, 1080), (1920, 1080), (1200, 627), (1080, 1920)], (doc["width"], doc["height"]))
                photos = [e for e in doc["elements"] if e["type"] == "image" and not e.get("placeholder") and str(e.get("src", "")).startswith("data:image/")]
                check(f"{tag}: generated photo is a real, editable image layer", len(photos) >= 1 and photos[0]["w"] * photos[0]["h"] >= doc["width"] * doc["height"] * 0.12, [(e["type"], e.get("placeholder")) for e in doc["elements"]])
                check(f"{tag}: original logo used", any(e["type"] == "logo" and e["src"] == assets[0]["data"] for e in doc["elements"]))
                r = await rp.evaluate("""async (D) => {
                  await Promise.all(D.elements.filter(e => e.type === 'text').map(t => document.fonts.load(`${t.fontWeight} ${t.fontSize}px "${t.fontFamily}"`, t.text).catch(() => {}))); await document.fonts.ready;
                  const draw = async (els) => { const c = document.createElement('canvas'); c.width = D.width; c.height = D.height; await L.drawDoc(c.getContext('2d', { willReadFrequently: true }), { ...D, elements: els }, {}); return c.getContext('2d').getImageData(0, 0, D.width, D.height).data; };
                  const full = await draw(D.elements); const out = { vis: [], overlaps: [], clipped: [] };
                  const rects = D.elements.filter(e => e.type === 'text').map(t => ({ t, rs: L.lineRects(t) }));
                  for (const { t, rs } of rects) {
                    const without = await draw(D.elements.filter(e => e !== t)); let changed = 0, total = 0;
                    for (const q of rs) for (let y = Math.max(0, q.y|0); y < Math.min(D.height, q.y + q.h); y += 2) for (let x = Math.max(0, q.x|0); x < Math.min(D.width, q.x + q.w); x += 2) { const i = (y * D.width + x) * 4; total++; if (Math.abs(full[i] - without[i]) + Math.abs(full[i+1] - without[i+1]) + Math.abs(full[i+2] - without[i+2]) > 60) changed++; }
                    out.vis.push([t.text.slice(0, 30), total ? changed / total : 0]);
                    if (rs.some(q => q.x < 0 || q.y < 0 || q.x + q.w > D.width || q.y + q.h > D.height)) out.clipped.push(t.text.slice(0, 30));
                  }
                  const ov = (a, b) => Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y);
                  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (rects[i].rs.some(a => rects[j].rs.some(b => ov(a, b)))) out.overlaps.push([rects[i].t.text.slice(0, 20), rects[j].t.text.slice(0, 20)]);
                  const logos = D.elements.filter(e => e.type === 'logo'); for (const { t, rs } of rects) for (const l of logos) if (rs.some(a => ov(a, l))) out.overlaps.push([t.text.slice(0, 20), 'logo']);
                  const ct = D.elements.find(e => e.type === 'text' && e.role === 'cta'), b = D.elements.find(e => e.type === 'shape' && e.role === 'cta-button');
                  if (ct && b) {
                    const rs = L.lineRects(ct); out.ctaInside = rs.every(q => q.x >= b.x + ct.fontSize * 0.3 && q.x + q.w <= b.x + b.w - ct.fontSize * 0.3 && q.y >= b.y && q.y + q.h <= b.y + b.h);
                    const g = ct.fontSize * 0.5, z = { x: b.x - g, y: b.y - g, w: b.w + 2 * g, h: b.h + 2 * g };
                    out.ctaClear = !rects.some(({ t, rs }) => t !== ct && rs.some(a => ov(a, z))) && !logos.some(l => ov(l, z));
                    out.ctaOneLine = rs.length === 1;
                    let n = 0, m = 0; for (let y = b.y + 2; y < b.y + b.h - 2; y += 3) for (let x = b.x + 2; x < b.x + b.w - 2; x += 3) { const i = (Math.round(y) * D.width + Math.round(x)) * 4; m++; const hex = '#' + [full[i], full[i+1], full[i+2]].map(v => v.toString(16).padStart(2, '0')).join(''); if (hex === b.fill.toLowerCase() || Math.abs(full[i] - parseInt(b.fill.slice(1,3),16)) + Math.abs(full[i+1] - parseInt(b.fill.slice(3,5),16)) + Math.abs(full[i+2] - parseInt(b.fill.slice(5,7),16)) < 30) n++; }
                    out.ctaPainted = m ? n / m : 0;
                  }
                  return out; }""", doc)
                if any(e.get("role") == "cta" for e in doc["elements"]):
                    check(f"{tag}: rendered CTA text sits inside its button on one line, button clear of other text and the logo", r.get("ctaInside") and r.get("ctaClear") and r.get("ctaOneLine"), {k: r.get(k) for k in ("ctaInside", "ctaClear", "ctaOneLine")})
                    check(f"{tag}: rendered button really shows the brand colour", r.get("ctaPainted", 0) > 0.5, r.get("ctaPainted"))
                check(f"{tag}: every text line actually visible in the rendered image", all(v > 0.03 for _, v in r["vis"]), r["vis"])
                check(f"{tag}: no text collides with other text or the logo", not r["overlaps"], r["overlaps"])
                check(f"{tag}: no text clipped by the canvas edge", not r["clipped"], r["clipped"])
                return r

            # ---------- 1. the original Adhira & Appa prompt + reference, ONE click ----------
            stp, run, log = await generate(PROMPT, REF)
            x = run["results"][0]; doc = x["result"]["doc"]
            check("One click: finished without manual steps", "Complete" in stp and "Waiting for your visual" not in stp, stp)
            check("Exact copy locked from the CONTENT section (7 blocks)", "exact copy locked (7 blocks)" in stp, stp)
            check("Latest reference analysed and used", "Reference:" in stp and any("REFERENCE LAYOUT ANALYSIS" in json.dumps(e) or e["imgs"] for e in log if e["path"] == "/v1/chat/completions"), stp)
            check("Planner's rewritten copy ignored ('START A CAFE TODAY' not used)", "START A CAFE TODAY" not in json.dumps(doc), "")
            check("Exactly one image generation call", sum(1 for e in log if e["path"].startswith("/v1/images")) == 1, [e["path"] for e in log])
            check("Auto-layout engine produced it", bool(doc.get("engine")) and doc["engine"]["composition"], doc.get("engine", {}).get("composition"))
            await rendered_checks("Adhira 1080x1350", doc, APPROVED)
            comp1 = doc["engine"]["composition"]
            card = pg.locator(".rcard").first
            # preview vs editor vs exports
            prev_t = await card.locator(".vprev > svg").evaluate("(s) => [...s.querySelectorAll('text')].map(t => t.textContent).join('|')")
            async with pg.expect_download() as d: await card.locator("button:has-text('PNG')").click()
            png = np.asarray(Image.open(await (await d.value).path()).convert("RGB")).astype(int)
            ref_png = await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", doc)
            mine = np.asarray(Image.open(io.BytesIO(base64.b64decode(ref_png.split(",")[1]))).convert("RGB")).astype(int)
            Image.fromarray(png.astype(np.uint8)).save(os.path.join(OUT, "adhira-1080x1350.png"))
            check("PNG export matches an independent render of the saved design", png.shape == mine.shape and np.abs(png - mine).mean() < 2.0, (png.shape, mine.shape, np.abs(png - mine).mean() if png.shape == mine.shape else None))
            async with pg.expect_download() as d: await card.locator("button:has-text('SVG')").click()
            svg = open(await (await d.value).path(), encoding="utf8").read()
            svg_text = re.sub(r"<[^>]+>", " ", svg).replace("&amp;", "&")
            check("SVG export contains every approved line and the photo", all(all(w in svg_text for w in ws(a).split(" ")) for a in APPROVED) and svg.count("data:image/") >= 2)
            await card.locator("button:has-text('Edit creative')").click(); await pg.wait_for_timeout(1200)
            ed_t = await pg.locator(".stage .paper > svg").first.evaluate("(s) => [...s.querySelectorAll('text')].map(t => t.textContent).join('|')")
            check("Editor shows the same design as the preview", ed_t == prev_t and await pg.locator(".stage .paper > svg image").count() >= 2, [ed_t[:200], prev_t[:200]])
            layers = await pg.locator(".layers li, .layer, [class*=layer] .lname").count()
            await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(500)

            # ---------- 2. Regenerate: fresh composition, same photo, no image credits ----------
            card = pg.locator(".rcard").first; n0 = len(fake("/__log"))
            await card.locator("button:has-text('Regenerate')").click()
            for _ in range(120):
                await pg.wait_for_timeout(500)
                if "Reused the visual" in (await card.text_content()) and not await card.locator(".vnote.busy").count(): break
            await pg.wait_for_timeout(800)
            run2 = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", run["id"]))["item"]
            im = run2.get("images") or {}; d2 = run2["results"][0]["result"]["doc"]
            for e in d2["elements"]:
                if e.get("src") in im: e["src"] = im[e["src"]]
            check("Regenerate: a different composition", d2["engine"]["composition"] != comp1, (comp1, d2["engine"]["composition"]))
            check("Regenerate: no image generation call", not any(e["path"].startswith("/v1/images") for e in fake("/__log")[n0:]))
            await rendered_checks("Regenerated", d2, APPROVED)

            # ---------- 3. resize to LinkedIn: same copy + photo, new layout, no AI image ----------
            n0 = len(fake("/__log"))
            stp3, run3, log3 = await generate("Adhira LinkedIn 1200x627 version of this")
            d3 = run3["results"][0]["result"]["doc"]
            check("Resize: no image generation call", not any(e["path"].startswith("/v1/images") for e in log3))
            await rendered_checks("Resized 1200x627", d3, APPROVED)
            Image.open(io.BytesIO(base64.b64decode((await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", d3)).split(",")[1]))).save(os.path.join(OUT, "adhira-1200x627.png"))

            # ---------- 4. short copy via the Exact copy field, square ----------
            short = "FRESHLY BREWED.\nEvery cup, every morning.\nVisit us today"
            stp4, run4, _ = await generate("Adhira square post for our cafe, photograph of a latte", copy=short)
            d4 = run4["results"][0]["result"]["doc"]
            check("Short copy: complete", "Complete" in stp4, stp4)
            await rendered_checks("Short copy 1080x1080", d4, ["FRESHLY BREWED.", "Every cup, every morning.", "Visit us today"])

            # ---------- 5. long copy, two sizes, a LAYOUT reference (overlay) ----------
            fake("/__ref", {"kind": "layout", "composition": "photo-top", "textAlign": "left", "theme": "dark", "photoStyle": "bright daylight cafe", "notes": ""})
            longc = PROMPT.split("**CONTENT:**")[1].split("**BRAND GUIDELINES:**")[0].strip() + "\n\nUSP 3\nSite Selection, Interiors & Staff Training\n\nUSP 4\nCentralised Supply Chain & Marketing Support\nOpen in Bengaluru, Chennai, Hyderabad, Pune and Mumbai — limited franchise slots available in 2027."
            stp5, run5, log5 = await generate("Adhira franchise ad in two sizes, photograph of a cafe counter", REF, copy=longc)
            want5 = APPROVED + ["Site Selection, Interiors & Staff Training", "Centralised Supply Chain & Marketing Support", "Open in Bengaluru, Chennai, Hyderabad, Pune and Mumbai — limited franchise slots available in 2027."]
            check("Long copy: two creatives, one shared generated photo (one image call)", len(run5["results"]) == 2 and sum(1 for e in log5 if e["path"].startswith("/v1/images")) == 1, [len(run5["results"]), [e["path"] for e in log5]])
            check("Layout reference drives the composition (photo-top first)", run5["results"][0]["result"]["doc"]["engine"]["composition"] == "photo-top", [run5.get("refStyle"), run5["results"][0]["result"]["doc"]["engine"]["composition"], stp5[:400]])
            for k, r5 in enumerate(run5["results"]):
                dd = r5["result"]["doc"]; im = run5.get("images") or {}
                for e in dd["elements"]:
                    if e.get("src") in im: e["src"] = im[e["src"]]
                await rendered_checks(f"Long copy {dd['width']}x{dd['height']}", dd, want5)
                b = await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", dd)
                Image.open(io.BytesIO(base64.b64decode(b.split(",")[1]))).save(os.path.join(OUT, f"long-{dd['width']}x{dd['height']}.png"))
            # ---------- 6. Exact copy ending "ENQUIRE TODAY." → a button with the exact wording ----------
            user_copy = "START YOUR OWN\nCAFÉ BUSINESS.\n\nPartner with Adhira & Appa to build and grow.\n\nUSP 1\nProven Café Business Model\n\nUSP 2\nEnd-to-End Business Support\n\n📍 Capital Commitment Starts from ₹70 Lakhs\n\n🛡️ ₹1.05 Lakhs Monthly Minimum Payout Protection*\n\nENQUIRE TODAY."
            stp6, run6, _ = await generate("Adhira premium post, photograph of a cafe", REF, copy=user_copy)
            d6 = run6["results"][0]["result"]["doc"]; im = run6.get("images") or {}
            for e in d6["elements"]:
                if e.get("src") in im: e["src"] = im[e["src"]]
            await rendered_checks("Exact copy 'ENQUIRE TODAY.'", d6, APPROVED[:-1] + ["ENQUIRE TODAY."])
            check("'ENQUIRE TODAY.' complete", "Complete" in stp6, stp6)

            # ---------- 7. the user's real latest creative from history (CTA as plain text) is upgraded automatically ----------
            if LATEST:
                st7 = await pg.evaluate(put, ["runs", LATEST["id"], {**LATEST, "at": int(time.time() * 1000) + 5000}])
                await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(600)
                n0 = len(fake("/__log"))
                await pg.locator(".hitem").nth(0).click()
                for _ in range(80):
                    await pg.wait_for_timeout(500)
                    if "Updated to the latest layout engine" in (await pg.locator(".rcard").first.text_content()) and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1500)
                up = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", LATEST["id"]))["item"]
                im = up.get("images") or {}; d7 = up["results"][0]["result"]["doc"]
                for e in d7["elements"]:
                    if e.get("src") in im: e["src"] = im[e["src"]]
                old_photo = [e for e in LATEST["results"][0]["result"]["doc"]["elements"] if e["type"] == "image" and not e.get("placeholder")][0]["src"]
                old_photo = (LATEST.get("images") or {}).get(old_photo, old_photo)
                new_photo = [e for e in d7["elements"] if e["type"] == "image" and not e.get("placeholder")]
                check("Your latest creative: upgraded on open (current layout engine)", d7.get("engine", {}).get("version", 0) >= 3, d7.get("engine", {}).get("version"))
                check("Your latest creative: same photograph reused, no image generation", new_photo and new_photo[0]["src"] == old_photo and not any(e["path"].startswith("/v1/images") for e in fake("/__log")[n0:]))
                await rendered_checks("Your latest creative (upgraded)", d7, APPROVED[:-1] + ["ENQUIRE TODAY."])
                b = await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", d7)
                Image.open(io.BytesIO(base64.b64decode(b.split(",")[1]))).save(os.path.join(OUT, "your-latest-upgraded.png"))
            else: print("SKIP section 7: no engine run with exact copy in this database")

            # ---------- 8. reference-derived design: the newest creative is rebuilt from its reference's blueprint, same photo ----------
            if NEWEST and BP_AD3:
                # the subject-location answer must describe THIS photograph (the saved couple photo: faces near the top),
                # not the generic fake image used elsewhere, so face and subject protection are tested on the real image
                fake("/__subject", {"label": "couple with coffee mugs", "box": {"x": 0.15, "y": 0.14, "w": 0.8, "h": 0.35}, "faces": True, "face": {"x": 0.37, "y": 0.15, "w": 0.37, "h": 0.12}})
                fake("/__bp", BP_AD3); fake("/__cmp", {"scores": {k: 82 for k in ["composition", "typography", "imageIntegration", "sophistication", "subjectVisibility", "information", "graphics", "logo", "readability"]}, "overall": 82, "generic": False, "critical": []})
                await pg.evaluate(put, ["runs", NEWEST["id"], {**NEWEST, "at": int(time.time() * 1000) + 9000}])
                await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(600)
                n0 = len(fake("/__log"))
                await pg.locator(".hitem").nth(0).click()
                for _ in range(90):
                    await pg.wait_for_timeout(500)
                    if "rebuilt from your reference" in (await pg.locator(".rcard").first.text_content()) and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1500)
                card = await pg.locator(".rcard").first.text_content()
                up = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", NEWEST["id"]))["item"]
                im = up.get("images") or {}; d8 = up["results"][0]["result"]["doc"]
                for e in d8["elements"]:
                    if e.get("src") in im: e["src"] = im[e["src"]]
                log8 = fake("/__log")[n0:]
                old_photo = [e for e in NEWEST["results"][0]["result"]["doc"]["elements"] if e["type"] == "image" and not e.get("placeholder")][0]["src"]
                old_photo = (NEWEST.get("images") or {}).get(old_photo, old_photo)
                new_photo = [e for e in d8["elements"] if e["type"] == "image" and not e.get("placeholder")]
                texts8 = [e["text"] for e in d8["elements"] if e["type"] == "text"]
                check("Reference design: blueprint read from the creative's own reference (text model, image attached)", any("REFERENCE DESIGN BLUEPRINT" in e.get("tags", []) and e["imgs"] for e in log8), [e["path"] for e in log8])
                check("Reference design: rebuilt as a reference-derived layout", d8.get("engine", {}).get("composition") == "reference" and d8["engine"].get("blueprint"), d8.get("engine", {}).get("composition"))
                check("Reference design: panels and cards rebuilt", sum(1 for e in d8["elements"] if e.get("role") in ("panel", "card")) >= 2, [e.get("role") for e in d8["elements"]])
                check("Reference design: document title and 'SUBLINE' label not printed", not any("Creative 1" in t or t.strip().upper() == "SUBLINE" for t in texts8), texts8)
                check("Reference design: every approved line once", sorted(ws(t) for t in texts8) == sorted(ws(t) for t in ["OWN & OPERATE YOUR PREMIUM CAFÉ FRANCHISE", "Build your café business with a trusted brand and structured franchise support.", "✔ Outlet Setup & Training Support", "✔ Supply Chain & Brand Marketing Support"]), texts8)
                check("Reference design: same photograph, no image generation", new_photo and new_photo[0]["src"] == old_photo and not any(e["path"].startswith("/v1/images") for e in log8))
                check("Reference design: compared directly with the reference (two images)", any("REFERENCE COMPARISON" in e.get("tags", []) and len(e["imgs"]) >= 2 for e in log8), [len(e["imgs"]) for e in log8 if e["imgs"]])
                check("Reference design: per-dimension scores shown", "Against your reference" in card, card[:300])
                b = await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", d8)
                Image.open(io.BytesIO(base64.b64decode(b.split(",")[1]))).save(os.path.join(OUT, "your-newest-reference-design.png"))
            else: print("SKIP section 8: no pre-blueprint reference creative in this database (or BP_JSON not set)")

            # ---------- 9. a NEW creative from a finished-ad reference: blueprint → layout-aware photo brief → reference-derived design ----------
            if BP_AD11:
                fake("/__ref", {"kind": "layout", "composition": "overlay-bottom", "textAlign": "left", "theme": "dark", "photoStyle": "warm cafe", "notes": ""}); fake("/__bp", BP_AD11)
                copy9 = "START YOUR OWN\nCAFÉ BUSINESS.\n\nPartner with Adhira & Appa to build and grow.\n\nUSP 1\nProven Café Business Model\n\nUSP 2\nEnd-to-End Business Support\n\n📍 Capital Commitment Starts from ₹70 Lakhs\n\n🛡️ ₹1.05 Lakhs Monthly Minimum Payout Protection*\n\nENQUIRE TODAY."
                await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(600)
                stp9, run9, log9 = await generate("Adhira franchise square post following the reference", REF, copy=copy9)
                d9 = run9["results"][0]["result"]["doc"]; im = run9.get("images") or {}
                for e in d9["elements"]:
                    if e.get("src") in im: e["src"] = im[e["src"]]
                check("New reference creative: complete", run9.get("status") in ("done", "complete") and all(r.get("status") == "done" for r in run9["results"]), [run9.get("status"), [(r.get("result") or {}).get("issues") for r in run9["results"]], [(r.get("result") or {}).get("review") for r in run9["results"]], stp9[-600:]])
                check("New reference creative: blueprint read once", sum(1 for e in log9 if "REFERENCE DESIGN BLUEPRINT" in e.get("tags", [])) == 1)
                check("New reference creative: photo brief planned for the layout (subject position, calm areas)", any("COMPOSITION FOR THIS LAYOUT" in e.get("tags", []) for e in log9 if e["path"].startswith("/v1/images")), [e.get("tags") for e in log9 if e["path"].startswith("/v1/images")])
                check("New reference creative: one image call", sum(1 for e in log9 if e["path"].startswith("/v1/images")) == 1)
                check("New reference creative: reference-derived design delivered", d9["engine"]["composition"] == "reference", d9["engine"]["composition"])
                groups = {}
                for e in d9["elements"]:
                    if e["type"] == "text": groups.setdefault(e.get("contentKey") or e["id"], []).append(e)
                joined = [" ".join(t["text"] for t in sorted(g, key=lambda t: t.get("part") or 0)) for g in groups.values()]
                check("New reference creative: every approved line once (split headline/figures rejoin exactly)", sorted(ws(x) for x in joined) == sorted(ws(x) for x in APPROVED[:-1] + ["ENQUIRE TODAY."]), joined)
                check("New reference creative: CTA is a button", any(e.get("role") == "cta-button" for e in d9["elements"]))
                check("New reference creative: generated photo placed", any(e["type"] == "image" and not e.get("placeholder") and str(e.get("src", "")).startswith("data:image/") for e in d9["elements"]))
                v9 = await rp.evaluate("async ([D, C, B]) => { const content = CT.parseContent(C); const v = await AL.validateCreative(D, { content, brand: B, W: D.width, H: D.height }); return v.issues.filter(i => i.level === 'critical').map(i => i.msg); }", [d9, copy9, brand])
                check("New reference creative: no critical layout problems", not v9, v9)
                b = await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", d9)
                Image.open(io.BytesIO(base64.b64decode(b.split(",")[1]))).save(os.path.join(OUT, "new-reference-design.png"))

            # ---------- 10. the live failed creative: Close mode keeps (and repairs) the reference design; review findings are applied ----------
            if LIVE:
                fake("/__subject", {"label": "man drinking coffee", "box": {"x": 0.32, "y": 0.3, "w": 0.66, "h": 0.62}, "faces": True, "face": {"x": 0.6, "y": 0.31, "w": 0.22, "h": 0.15}})
                low = {"scores": {"composition": 70, "typography": 58, "imageIntegration": 62, "sophistication": 61, "subjectVisibility": 80, "information": 66, "graphics": 56, "logo": 68, "readability": 66}, "overall": 64, "generic": False, "critical": ["Typography is less refined: weak hierarchy.", "Feels flatter, fewer layered cards and shadows."]}
                high = {"scores": {k: 81 for k in ["composition", "typography", "imageIntegration", "sophistication", "subjectVisibility", "information", "graphics", "logo", "readability"]}, "overall": 81, "generic": False, "critical": []}
                fake("/__cmp", [low, high])
                await pg.evaluate(put, ["runs", LIVE["id"], {**LIVE, "at": int(time.time() * 1000) + 15000}])
                await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(600)
                n0 = len(fake("/__log"))
                await pg.locator(".hitem", has_text=LIVE["prompt"][:40]).first.click()
                for _ in range(90):
                    await pg.wait_for_timeout(500)
                    t = await pg.locator(".rcard").first.text_content()
                    if "Updated to the latest layout engine" in t and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1500)
                card = await pg.locator(".rcard").first.text_content()
                up = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", LIVE["id"]))["item"]
                im = up.get("images") or {}; d10 = up["results"][0]["result"]["doc"]; rv10 = up["results"][0]["result"].get("review") or {}
                for e in d10["elements"]:
                    if e.get("src") in im: e["src"] = im[e["src"]]
                log10 = fake("/__log")[n0:]
                check("Live creative: Close mode delivers the reference design (no generic fallback)", d10["engine"]["composition"] == "reference", [d10["engine"]["composition"], d10["engine"].get("selection", {}).get("reason")])
                check("Live creative: selection reason recorded", bool(d10["engine"].get("selection", {}).get("reason")), d10["engine"].get("selection"))
                check("Live creative: review findings turned into corrections and the better version kept", (rv10.get("corrections") or {}).get("kept") is True and rv10.get("score") == 81, rv10.get("corrections"))
                check("Live creative: correction shown on the card", "Review findings applied automatically" in card, card[:400])
                check("Live creative: at most 3 comparisons, no image generation", sum(1 for e in log10 if "REFERENCE COMPARISON" in e.get("tags", [])) <= 3 and not any(e["path"].startswith("/v1/images") for e in log10))
                groups = {}
                for e in d10["elements"]:
                    if e["type"] == "text": groups.setdefault(e.get("contentKey") or e["id"], []).append(e)
                joined = [" ".join(t["text"] for t in sorted(g, key=lambda t: t.get("part") or 0)) for g in groups.values()]
                check("Live creative: exact copy (all 7 blocks once)", sorted(ws(x) for x in joined) == sorted(ws(x) for x in APPROVED[:-1] + ["ENQUIRE TODAY."]), joined)
                v10 = await rp.evaluate("async ([D, C, B, S]) => { const content = CT.parseContent(C); const v = await AL.validateCreative(D, { content, brand: B, W: D.width, H: D.height, subject: S }); return v.issues.filter(i => i.level === 'critical').map(i => i.msg); }", [d10, LIVE["copy"], brand, {"label": "man", "x": 0.32, "y": 0.3, "w": 0.66, "h": 0.62, "face": {"x": 0.6, "y": 0.31, "w": 0.22, "h": 0.15}}])
                check("Live creative: no critical problems (face clear, nothing clipped)", not v10, v10)
                check("Live creative: same photograph", any(e["type"] == "image" and e.get("src") == ((LIVE.get("images") or {}).get(x["src"], x["src"])) for e in d10["elements"] for x in LIVE["results"][0]["result"]["doc"]["elements"] if x["type"] == "image" and not x.get("placeholder")))
                b = await rp.evaluate("async (D) => { const b = await L.buildPNG(D); return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); }", d10)
                Image.open(io.BytesIO(base64.b64decode(b.split(",")[1]))).save(os.path.join(OUT, "live-after.png"))
            else: print("SKIP section 10: no blueprint run with a structural layout in this database")
            check("No JavaScript errors", not errs, errs)
            await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"renders in {OUT}"); print(f"{sum(res)}/{len(res)} checks passed"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
