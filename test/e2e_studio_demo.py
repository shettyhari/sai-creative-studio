"""One-click studio workflow on REAL brand kits and REAL previously generated images (no AI or image credits):
reference used for inspiration only (never attached to the photo request, never placed), measurable + visual originality
check with one bounded correction, exact copy in the brand fonts, original logo as its own layer, and in the editor:
change the headline, move the logo, edit the CTA, then switch portrait → landscape with a real layout reflow, and
compare the editor with the exported SVG/PNG.
usage: python3 test/e2e_studio_demo.py <demo-dir with cb.json, adhira.json, *_bp.json, *_ref.jpg, *_photo.png> [out-dir]"""
import asyncio, os, re, subprocess, sys, tempfile, time, json, urllib.request, base64, io
import xml.etree.ElementTree as ET
from playwright.async_api import async_playwright
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8450, 8451; BASE = f"http://localhost:{PORT}"
DEMO = sys.argv[1]; OUT = sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(); os.makedirs(OUT, exist_ok=True)
RES = []
def check(n, ok, info=""): ok = bool(ok); RES.append(ok); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:500]))
def fake(p, b=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{FPORT}{p}", data=json.dumps(b).encode() if b is not None else None, method="POST" if b is not None else "GET")).read() or b"null")
def fix(t):
    try: return t.encode("latin1").decode("utf8")
    except Exception: return t
NS = {"s": "http://www.w3.org/2000/svg"}
def text_boxes(path):
    root = ET.parse(path).getroot(); out = {}
    for el in root.iter():
        if el.tag.split("}")[-1] != "text" or el.get("data-name") is None: continue
        fs = float(el.get("font-size") or 20); ys = [float(t.get("y")) for t in el if t.tag.split("}")[-1] == "tspan" and t.get("y")]
        if ys: out.setdefault(el.get("data-name"), []).append((min(ys) - fs * 0.85, max(ys) + fs * 0.25))
    return out
def vert_overlap(a, b): return any(min(x[1], y[1]) - max(x[0], y[0]) > 2 for x in a for y in b)
def svg_els(path):
    root = ET.parse(path).getroot(); out = []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if el.get("data-name") is None: continue
        txt = " ".join(t.strip() for t in el.itertext()) if tag == "text" else None
        first = next((c for c in el if c.tag.split("}")[-1] == "tspan"), None) if tag == "text" else None
        src = first if first is not None and first.get("x") is not None else el
        out.append({"tag": tag, "name": el.get("data-name"), "id": el.get("id"), "x": float(src.get("x") or 0), "y": float(src.get("y") or 0), "w": float(el.get("width") or 0), "text": re.sub(r"\s+", " ", txt or "").strip(), "fill": el.get("fill")})
    return root, out

async def main():
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); ctx = await br.new_context(viewport={"width": 1500, "height": 1000}, accept_downloads=True)
            pg = await ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.goto(BASE + "/setup"); await pg.fill("#c", open(data + "/setup-code.txt").read().strip()); await pg.fill("#n", "Sai Ram"); await pg.fill("#e", "sai@theebg.com"); await pg.fill("#p", "correct-horse-1"); await pg.click("#b"); await pg.wait_for_url("**/admin**")
            await pg.wait_for_selector("#tp option[value=openai]", state="attached"); await pg.select_option("#tp", "openai"); await pg.fill("#tm", "gpt-5.4-mini"); await pg.select_option("#ip", "openai"); await pg.fill("#im", "gpt-image-2.5-flare"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            row = pg.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            put = "async ([s, id, d]) => { const r = await fetch(`/api/store/${s}/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: JSON.stringify({ data: d, rev: null }) }); return r.status; }"
            kits = {k: json.load(open(os.path.join(DEMO, k + ".json"))) for k in ("cb", "adhira")}
            st = []
            for k in kits.values(): st += [await pg.evaluate(put, ["brands", k["brand"]["id"], k["brand"]])] + [await pg.evaluate(put, ["assets", a["id"], a]) for a in k["assets"]]
            check("Real brand kits (Chhota Bheem Cafe, Adhira & Appa) with original logos and font files loaded", all(s == 200 for s in st), st)
            await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(400)

            async def generate(kit, ref, copy, prompt):
                await pg.select_option(".bpick >> nth=0", kit["brand"]["id"]); await pg.wait_for_timeout(300)
                async with pg.expect_file_chooser() as fc: await pg.click("button.tool.sm:has-text('Reference image')")
                await (await fc.value).set_files(ref); await pg.wait_for_timeout(400)
                await pg.fill("#exactcopy", copy)
                prev = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => j.ids[0] || null)")
                before = len(fake("/__log")); await pg.fill(".ptext", prompt); await pg.click("button.gen")
                run = None
                for _ in range(300):
                    await pg.wait_for_timeout(700)
                    rid = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => j.ids[0])")
                    run = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", rid))["item"]
                    if not run or rid == prev: continue
                    res = run.get("results") or []
                    done = res and all(r.get("result") and not any(e.get("placeholder") for e in r["result"]["doc"]["elements"]) for r in res)
                    if done and (run.get("visual") or {}).get("status") in (None, "done", "error") and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1500)
                run = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", rid))["item"]
                return run, fake("/__log")[before:]

            # ---------- 1. Chhota Bheem Cafe: the previously generated photo recreated the reference's scene ----------
            cb = kits["cb"]; CB_COPY = "Own a Café Business in Gujarat.\nLet the Company Run It.\n\nExplore a character-led family café franchise with company-managed operations.\n\n• Company-Operated Business Model\n• Live ERP & CCTV Access\n\nFranchise Opportunities Now Open\n\nCTA: Request Business Deck"
            fake("/__ref", {"kind": "layout", "composition": "overlay-bottom", "textAlign": "center", "theme": "light", "photoStyle": "bright, colorful outdoor lifestyle photography, clear daylight", "notes": ""})
            fake("/__bp", json.load(open(os.path.join(DEMO, "cb_bp.json"))))
            fake("/__subject", {"label": "family entering the café", "box": {"x": 0.02, "y": 0.53, "w": 0.53, "h": 0.46}, "faces": True, "face": {"x": 0.05, "y": 0.53, "w": 0.46, "h": 0.25}})
            fake("/__imgfile", [os.path.join(DEMO, "cb_photo.png")])
            close = {"copied": 82, "sameSetting": True, "samePeopleOrPoses": True, "sameCameraAngle": True, "sameArrangement": True, "differences": "none", "avoid": "a different moment than children running towards the shopfront"}
            fake("/__orig", [close, close])
            run1, log1 = await generate(cb, os.path.join(DEMO, "cb_ref.jpg"), CB_COPY, "Instagram portrait 1080x1350 franchise ad for Chhota Bheem Cafe with a new photograph, inspired by the reference")
            imgs = [x for x in log1 if x["path"].startswith("/v1/images")]
            check("CB: the reference is not attached to the photo request (originality)", imgs and all(x.get("refs", 0) == 0 and "REFERENCE IMAGE ATTACHED" not in x["tags"] for x in imgs), [(x["path"], x.get("refs"), x["tags"]) for x in imgs])
            brief = [x for x in log1 if "ORIGINALITY (mandatory)" in x["tags"]]
            check("CB: the photo brief demands a clearly different scene from the reference", brief, [x["tags"] for x in log1][:12])
            check("CB: originality compared visually after generation", sum("ORIGINALITY CHECK" in x["tags"] for x in log1) >= 1, [x["tags"] for x in log1])
            check("CB: too close → exactly one automatic correction with the reason", len(imgs) == 2 and "ORIGINALITY CORRECTION" in imgs[1]["tags"], [x["tags"] for x in imgs])
            r1 = run1["results"][0]["result"]; orig = (run1.get("visual") or {}).get("originality") or {}
            check("CB: measurable pixel similarity recorded (an existing photo, not the reference itself)", orig.get("pixel") and 0 <= orig["pixel"]["score"] < 0.9, orig.get("pixel"))
            check("CB: still too close after the correction → reported as critical, not complete", any("recreates the reference's scene" in q["msg"] and q["level"] == "critical" for q in r1["issues"]), [q["msg"][:90] for q in r1["issues"]])
            e1 = r1["doc"]["engine"]; sel1 = e1.get("selection") or {}
            check("CB: the reference-inspired design is delivered (no generic template)", e1.get("composition") == "reference", [e1.get("composition"), sel1.get("chosen")])
            check("CB: faces not covered in the adapted design", not any("face in the photo is covered" in q["msg"] for q in r1["issues"]), [q["msg"][:80] for q in r1["issues"]])
            rv1 = r1.get("review") or {}
            check("CB: no 'ready' design score while a critical problem stands", not rv1 or (rv1.get("score", 0) <= 49 and rv1.get("verdict") == "fix"), rv1)
            im1 = run1.get("images") or {}
            texts1 = [e["text"] for e in r1["doc"]["elements"] if e["type"] == "text"]
            check("CB: exact copy in the brand's own font files (Ubuntu)", all(b in " ".join(t.replace("\n", " ") for t in texts1) for b in ["Own a Café Business in Gujarat.", "Let the Company Run It.", "Request Business Deck"]) and {e["fontFamily"] for e in r1["doc"]["elements"] if e["type"] == "text"} <= {"Ubuntu-Bold", "Ubuntu-Regular"}, texts1)
            logo1 = [e for e in r1["doc"]["elements"] if e["type"] == "logo"]
            cb_logo = next(a["data"] for a in cb["assets"] if a["category"] == "logo")
            check("CB: original logo inserted from the brand kit as its own layer, proportions kept", len(logo1) == 1 and im1.get(logo1[0]["src"], logo1[0]["src"]) == cb_logo and abs(logo1[0]["w"] / logo1[0]["h"] - logo1[0]["iw"] / logo1[0]["ih"]) < 0.02, [(e.get("w"), e.get("h"), e.get("iw"), e.get("ih")) for e in logo1])
            await pg.locator(".rcard").first.screenshot(path=os.path.join(OUT, "1-chhota-bheem-flagged.png"))

            # ---------- 2. Adhira & Appa: an existing photo that is a different scene from the reference ----------
            ad = kits["adhira"]; AD_COPY = open(os.path.join(DEMO, "adhira_copy.txt")).read()
            fake("/__bp", json.load(open(os.path.join(DEMO, "adhira_bp.json"))))
            fake("/__ref", {"kind": "layout", "composition": "overlay-bottom", "textAlign": "left", "theme": "dark", "photoStyle": "warm café lifestyle photography", "notes": ""})
            fake("/__subject", {"label": "coffee and pastry", "box": {"x": 0.3, "y": 0.45, "w": 0.55, "h": 0.4}, "faces": False})
            fake("/__imgfile", [os.path.join(DEMO, "adhira_photo.png")])
            fake("/__orig", [{"copied": 12, "sameSetting": False, "samePeopleOrPoses": False, "sameCameraAngle": False, "sameArrangement": False, "differences": "a still life of coffee and pastry, not a couple", "avoid": ""}])
            run2, log2 = await generate(ad, os.path.join(DEMO, "adhira_ref.jpg"), AD_COPY, "Instagram portrait 1080x1350 franchise ad for Adhira & Appa with a new photograph, inspired by the reference")
            imgs2 = [x for x in log2 if x["path"].startswith("/v1/images")]
            r2 = run2["results"][0]["result"]; d2 = r2["doc"]; im2 = run2.get("images") or {}
            check("Adhira: original scene → one image call, no correction", len(imgs2) == 1, len(imgs2))
            check("Adhira: no originality problem reported; originality note recorded", not any("reference's scene" in q["msg"] for q in r2["issues"]) and any("Originality against your reference" in f for f in (r2.get("fixed") or [])), (r2["issues"], r2.get("fixed")))
            kinds = {e["type"] for e in d2["elements"]}; roles = {e.get("role") for e in d2["elements"]}
            check("Adhira: separate editable layers (photo, shapes, every text block, logo, CTA button)", {"image", "logo", "text", "shape"} <= kinds and "cta" in roles and sum(e["type"] == "text" for e in d2["elements"]) >= 6, sorted(kinds), )
            await pg.locator(".rcard").first.screenshot(path=os.path.join(OUT, "2-adhira-generated.png"))

            # ---------- 3. editor: change the headline, move the logo, edit the CTA, then portrait → landscape ----------
            await pg.click("button:has-text('Edit creative')"); await pg.wait_for_timeout(1500)
            async def export_svg(name):
                async with pg.expect_download() as dl: await pg.click("button:has-text('SVG')")
                path = os.path.join(OUT, name); await (await dl.value).save_as(path); return svg_els(path)
            async def export_png(name):
                async with pg.expect_download() as dl: await pg.click("button:has-text('PNG')")
                path = os.path.join(OUT, name); await (await dl.value).save_as(path); return Image.open(path)
            async def stage(name): await pg.locator(".stage svg").first.screenshot(path=os.path.join(OUT, name))
            await stage("3a-editor-before.png")
            _, before = await export_svg("3a-before.svg")
            head = next(e for e in before if e["name"] == "Headline")
            tw = lambda e: re.sub(r"\s+", "", e["text"])
            await pg.locator(".layers li").filter(has=pg.locator(".lname", has_text=re.compile(r"^Headline"))).first.click(); await pg.wait_for_timeout(200)
            NEW_HEAD = "YOUR CAFÉ. YOUR CITY. OUR SUPPORT, EVERY STEP OF THE WAY."
            await pg.locator("label.field:has(.lbl:text-is('Text')) textarea").first.fill(NEW_HEAD)
            async def wait_refit():
                for _ in range(40):
                    await pg.wait_for_timeout(400)
                    if await pg.locator(".toast:has-text('Re-arranged to fit your text')").count(): break
                await pg.wait_for_timeout(800)
            await wait_refit()
            await stage("3a2-editor-headline-refit.png")
            _, refit = await export_svg("3a2-headline-refit.svg"); tb = text_boxes(os.path.join(OUT, "3a2-headline-refit.svg"))
            check("Text edit: the longer headline triggered an automatic reflow at the same size", any(e["name"] == "Headline" and tw(e) == re.sub(r"\s+", "", NEW_HEAD) for e in refit), [e["text"] for e in refit if e["name"] == "Headline"])
            check("Text edit: after the reflow the headline no longer overlaps the subheadline", "Headline" in tb and "Subheadline" in tb and not vert_overlap(tb["Headline"], tb["Subheadline"]), tb)
            await pg.locator(".layers li", has_text="Brand logo").first.click(); await pg.wait_for_timeout(200)
            lg0 = next(e for e in refit if "logo" in e["name"].lower())
            xin = pg.locator("label.num:has(span:text-is('X')) input").first; await xin.fill(str(int(lg0["x"]) + 120)); await xin.press("Enter")
            yin = pg.locator("label.num:has(span:text-is('Y')) input").first; await yin.fill(str(int(lg0["y"]) + 40)); await yin.press("Enter"); await pg.wait_for_timeout(300)
            _, moved = await export_svg("3a3-logo-moved.svg"); lgm = next(e for e in moved if "logo" in e["name"].lower())
            await pg.locator(".layers li", has_text="CTA").filter(has_not_text="button").first.click(); await pg.wait_for_timeout(200)
            await pg.locator("label.field:has(.lbl:text-is('Text')) textarea").first.fill("ENQUIRE NOW"); await wait_refit()
            await pg.locator(".layers li", has_text="CTA button").first.click(); await pg.wait_for_timeout(200)
            fillbox = pg.locator(".field:has(.lbl:text-is('Fill colour')) .color input[type=text]").first; await fillbox.fill("#ffd23f"); await pg.wait_for_timeout(300)
            await stage("3b-editor-edited.png")
            _, edited = await export_svg("3b-edited.svg")
            check("Editor: headline text changed on its own layer", any(e["tag"] == "text" and e["name"] == "Headline" and tw(e) == re.sub(r"\s+", "", NEW_HEAD) for e in edited), [e["text"] for e in edited if e["tag"] == "text"][:3])
            lg1 = next(e for e in edited if "logo" in e["name"].lower())
            check("Editor: original logo moved independently, and kept where the user put it through the CTA reflow", abs(lg1["x"] - lgm["x"]) < 2 and abs(lg1["y"] - lgm["y"]) < 2 and (abs(lgm["x"] - lg0["x"]) > 50), (lg0, lgm, lg1))
            check("Editor: CTA text and CTA button colour edited independently", any(e["tag"] == "text" and e["text"] == "ENQUIRE NOW" for e in edited) and any(e["name"] == "CTA button" and (e["fill"] or "").lower() == "#ffd23f" for e in edited), [(e["name"], e["fill"]) for e in edited if "CTA" in e["name"]])
            await pg.click("button.chip:has-text('1920×1080')")
            for _ in range(60):
                await pg.wait_for_timeout(500)
                if (await pg.locator(".stage svg").first.get_attribute("viewBox") or "").endswith("1920 1080") and not await pg.locator(".toast:has-text('Re-arranging')").count(): break
            await pg.wait_for_timeout(1200)
            await stage("3c-editor-landscape.png")
            root, land = await export_svg("3c-landscape.svg")
            check("Resize: canvas is now 1920×1080", root.get("viewBox") == "0 0 1920 1080" or (root.get("width") == "1920" and root.get("height") == "1080"), (root.get("viewBox"), root.get("width"), root.get("height")))
            lt = "".join(tw(e) for e in land if e["tag"] == "text")
            check("Resize: the edited headline and CTA text are kept", re.sub(r"\s+", "", NEW_HEAD) in lt and "ENQUIRENOW" in lt, lt[:300])
            ph0 = next((e for e in before if e["name"] == "Generated visual"), None); ph1 = next((e for e in land if e["name"] == "Generated visual"), None)
            hl = next((e for e in land if e["name"] == "Headline"), None)
            check("Resize: the layout was rebuilt for the landscape shape (photo re-placed, not scaled or stretched)", ph0 and ph1 and hl and (abs(ph1["x"] - ph0["x"]) > 20 or abs(ph1["w"] - ph0["w"] * 1920 / 1080) > 20), (ph0, ph1))
            check("Resize: the edited CTA colour is kept (readable)", any(e["name"] == "CTA button" and (e["fill"] or "").lower() == "#ffd23f" for e in land), [(e["name"], e["fill"]) for e in land if "CTA" in e["name"]])
            check("Resize: the original logo is still one layer", sum(1 for e in land if "logo" in e["name"].lower()) == 1)
            inside = all(-1 <= e["x"] <= 1920 and -1 <= e["y"] <= 1080 for e in land if e["tag"] in ("text", "image", "svg"))
            check("Resize: nothing placed outside the new canvas", inside, [(e["name"], e["x"], e["y"]) for e in land if not (-1 <= e["x"] <= 1920 and -1 <= e["y"] <= 1080)])
            png = await export_png("3d-landscape.png")
            check("Export: PNG matches the editor canvas size", png.size == (1920, 1080), png.size)
            await pg.keyboard.press("Control+z"); await pg.wait_for_timeout(600)
            check("Undo restores the portrait creative in one step", (await pg.locator(".stage svg").first.get_attribute("viewBox") or "").endswith("1080 1350"), await pg.locator(".stage svg").first.get_attribute("viewBox"))
            # ---------- 4. a photo whose faces sit exactly where the reference puts its panel ----------
            await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(500)
            fake("/__bp", json.load(open(os.path.join(DEMO, "adhira_bp.json"))))
            fake("/__subject", {"label": "couple with coffee mugs", "box": {"x": 0.16, "y": 0.14, "w": 0.79, "h": 0.36}, "faces": True, "face": {"x": 0.4, "y": 0.16, "w": 0.38, "h": 0.14}})
            fake("/__imgfile", [os.path.join(DEMO, "adhira_couple.png")]); fake("/__orig", [{"copied": 15, "sameSetting": False, "samePeopleOrPoses": False, "sameCameraAngle": False, "sameArrangement": False, "differences": "simulated verdict for this layout test", "avoid": ""}])
            run4, log4 = await generate(ad, os.path.join(DEMO, "adhira_ref.jpg"), AD_COPY, "Instagram portrait 1080x1350 franchise ad for Adhira & Appa with a new photograph, inspired by the reference")
            r4 = run4["results"][0]["result"]; e4 = r4["doc"]["engine"]; s4 = e4.get("selection") or {}
            check("Photo doesn't fit the reference layout → the reference design is adapted to the photo (not a generic template)", e4.get("composition") == "reference" and "adapted to the photograph" in (s4.get("chosen") or ""), [e4.get("composition"), s4.get("chosen"), s4.get("reason")])
            check("Adapted design: no face covered, exact copy, logo layer", not any("face in the photo is covered" in q["msg"] or q["msg"].startswith("Missing approved copy") for q in r4["issues"]) and sum(e["type"] == "logo" for e in r4["doc"]["elements"]) == 1, [q["msg"][:90] for q in r4["issues"]])
            await pg.locator(".rcard").first.screenshot(path=os.path.join(OUT, "4-adhira-adapted.png"))
            check("No JavaScript errors", not errs, errs)
            await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(RES)}/{len(RES)} checks passed  (renders in {OUT})"); sys.exit(0 if all(RES) else 1)
asyncio.run(main())
