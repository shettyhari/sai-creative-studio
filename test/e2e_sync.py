"""Preview ↔ editor ↔ history ↔ export use the same final design, with the real Adhira & Appa data.
Reads the Adhira & Appa brand kit, its generated photos and its two saved runs READ-ONLY from a studio database
(default: data/studio.db, or pass a path), loads them into a throwaway test server, and checks — without any
image-generation call (the local fake OpenAI server counts them):
  1. the run whose photo was lost after Regenerate gets its already-generated photo back automatically
  2. Edit creative opens exactly the previewed design (photo, not PRODUCT PHOTO PLACEHOLDER)
  3. the photo survives a browser refresh and reopening the run from history
  4. SVG and PNG exports contain the photo
  5. Regenerate keeps the photo (reused, not regenerated) and Undo never brings the placeholder back
  6. copy: no "USP 1/2" labels, no repeated headline or CTA"""
import asyncio, os, subprocess, sys, tempfile, time, json, sqlite3, urllib.request, io
import numpy as np
from PIL import Image
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8440, 8441; BASE = f"http://localhost:{PORT}"
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "data", "studio.db")
BROKEN, COMPLETE = "runmxhbytr1k21ow", "runmxha0a3j6z2t4"
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:500]))
def fake(p, b=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{FPORT}{p}", data=json.dumps(b).encode() if b else None, method="POST" if b else "GET")).read() or b"null")

src = sqlite3.connect(f"file:{SRC}?mode=ro", uri=True)
brand = [json.loads(d) for (d,) in src.execute("select data from records where store='brands'") if json.loads(d).get("name") == "Adhira & Appa"][0]
assets = [json.loads(d) for (d,) in src.execute("select data from records where store='assets' and brand_id=? and category in ('logo','asset')", (brand["id"],))]
runs = {rid: json.loads(src.execute("select data from records where store='runs' and id=?", (rid,)).fetchone()[0]) for rid in (BROKEN, COMPLETE)}
for r in runs.values(): r.pop("_rev", None); r.pop("_by", None)
# Newer databases hold this run AFTER the studio repaired it on the laptop (its photo re-attached). Put it back into the
# broken state it was saved in (photo lost, placeholder shown), so the repair and the ambiguity rule are really exercised
# on every database instead of passing or failing on whatever state the run happened to be saved in.
def unrepair(r):
    r = json.loads(json.dumps(r)); v = r.get("visual") or {}
    if not v.get("assetId"): return r, False
    for res in r.get("results", []):
        for e in res["result"]["doc"]["elements"]:
            if e["type"] == "image" and e.get("role") == "photo":
                (r.get("images") or {}).pop(e.get("src"), None); e["src"] = ""; e["placeholder"] = True
        res["result"]["fixed"] = [f for f in res["result"].get("fixed", []) if not f.startswith("Reused the visual")]
    v.pop("assetId", None); return r, True
runs[BROKEN], was_repaired = unrepair(runs[BROKEN])
if was_repaired: print("Note: this database holds the run after its repair; restored its broken (photo-lost) state for the test")
print(f"Loaded from {SRC}: brand {brand['name']}, {len(assets)} assets, runs {list(runs)}")

TEXT_JS = "(el) => [...el.querySelectorAll('text')].map(t => t.textContent).join(' | ')"
IMG_JS = "(el) => [...el.querySelectorAll('image')].map(i => (i.getAttribute('href') || i.getAttribute('xlink:href') || '')).filter(h => h.startsWith('data:image/')).map(h => h.length)"

async def main():
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    dl = tempfile.mkdtemp()
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); ctx = await br.new_context(viewport={"width": 1440, "height": 950}, accept_downloads=True); pg = await ctx.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.goto(BASE + "/setup"); await pg.fill("#c", open(data + "/setup-code.txt").read().strip()); await pg.fill("#n", "Sai Ram"); await pg.fill("#e", "sai@theebg.com"); await pg.fill("#p", "correct-horse-1"); await pg.click("#b"); await pg.wait_for_url("**/admin**")
            await pg.wait_for_selector("#tp option[value=openai]", state="attached"); await pg.select_option("#tp", "openai"); await pg.fill("#tm", "gpt-5.4-mini"); await pg.select_option("#ip", "openai"); await pg.fill("#im", "gpt-image-2.5-flare"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            row = pg.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            put = "async ([s, id, d]) => { const r = await fetch(`/api/store/${s}/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: JSON.stringify({ data: d, rev: null }) }); return r.status; }"
            st = [await pg.evaluate(put, ["brands", brand["id"], brand])] + [await pg.evaluate(put, ["assets", a["id"], a]) for a in assets] + [await pg.evaluate(put, ["runs", rid, runs[rid]]) for rid in (COMPLETE, BROKEN)]
            check("Real Adhira & Appa brand, assets and runs loaded into the test server", all(s == 200 for s in st), st)

            await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800)
            await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(800)
            img_calls = lambda: [x for x in fake("/__log") if x["path"].startswith("/v1/images")]

            async def open_run(n):  # history is newest first: 0 = BROKEN, 1 = COMPLETE
                await pg.locator(".hitem").nth(n).click()
                for _ in range(60):
                    await pg.wait_for_timeout(500)
                    busy = await pg.locator(".rcard .vnote.busy, .handoff .spin").count()
                    if not busy and await pg.locator(".rcard .vprev > svg").count(): break
                await pg.wait_for_timeout(800)

            # 1. the broken run (photo lost after Regenerate) is repaired from the photo already generated
            await open_run(0)
            card = pg.locator(".rcard").first
            prev_imgs = await card.locator(".vprev > svg").evaluate(IMG_JS); prev_text = await card.locator(".vprev > svg").evaluate(TEXT_JS)
            ctext = await card.text_content()
            check("Broken run: preview now shows the generated photo", len(prev_imgs) >= 2 and max(prev_imgs) > 500000, prev_imgs)
            check("Broken run: no placeholder in the preview", "PLACEHOLDER" not in prev_text.upper(), prev_text)
            check("Broken run: photo reused — no image generation call", len(img_calls()) == 0, img_calls())
            check("Broken run: card explains the photo was reused", "Reused the visual already generated" in ctext, ctext[:500])
            check("Broken run: content labels and the repeated CTA removed from its copy", "USP 1" not in prev_text.upper() and prev_text.upper().count("ENQUIRE TODAY") <= 1 and "70 LAKHS" in prev_text.upper(), prev_text)
            check("Broken run: not reported incomplete", "Incomplete — needs its visual" not in ctext, ctext[:300])

            # 2. Edit creative opens exactly what the preview shows
            await card.locator("button:has-text('Edit creative')").click(); await pg.wait_for_timeout(1200)
            canvas = pg.locator(".stage .paper > svg").first
            ed_imgs = await canvas.evaluate(IMG_JS); ed_text = await canvas.evaluate(TEXT_JS)
            check("Editor shows the same photo as the preview", sorted(ed_imgs) == sorted(prev_imgs), [ed_imgs, prev_imgs])
            check("Editor has no PRODUCT PHOTO PLACEHOLDER", "PLACEHOLDER" not in (await pg.locator("body").inner_text()).upper().replace("PHOTO PLACEHOLDERS AREN", ""), ed_text)
            check("Editor shows the same text as the preview", ed_text == prev_text, [ed_text, prev_text])
            await pg.screenshot(path="/tmp/sync-editor.png")

            # 3. survives a refresh and reopening from history
            await pg.wait_for_timeout(1500); await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800)
            ed2 = await pg.locator(".stage .paper > svg").first.evaluate(IMG_JS)
            check("After refresh the editor canvas still has the photo", sorted(ed2) == sorted(prev_imgs), ed2)
            await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(500); await open_run(0)
            again = await pg.locator(".rcard").first.locator(".vprev > svg").evaluate(IMG_JS)
            check("After refresh, reopening the run from history shows the photo", sorted(again) == sorted(prev_imgs), again)
            check("Still no image generation call", len(img_calls()) == 0)

            # 4. exports
            async with pg.expect_download() as d: await pg.locator(".rcard").first.locator("button:has-text('SVG')").click()
            svg = open(await (await d.value).path(), encoding="utf8").read()
            check("SVG export contains the photo", svg.count("data:image/") >= 2 and max(len(x) for x in svg.split("data:image/")) > 500000 and "PLACEHOLDER" not in svg.upper())
            async with pg.expect_download() as d: await pg.locator(".rcard").first.locator("button:has-text('PNG')").click()
            im = np.asarray(Image.open(await (await d.value).path()).convert("RGB")).astype(float)
            right = im[int(im.shape[0] * .45):int(im.shape[0] * .85), int(im.shape[1] * .6):int(im.shape[1] * .95)]
            check("PNG export contains the photo (detailed image area, not a flat/hatched box)", im.shape[:2] == (1350, 1080) and right.std() > 25, (im.shape, right.std()))

            # 5. Regenerate keeps the photo; Undo never restores the placeholder
            await open_run(1)
            card = pg.locator(".rcard").first
            before_imgs = await card.locator(".vprev > svg").evaluate(IMG_JS)
            await card.locator("button:has-text('Regenerate')").click()
            for _ in range(120):
                await pg.wait_for_timeout(500)
                t = await card.text_content()
                if "Reused the visual" in t and not await card.locator(".vnote.busy").count(): break
            await pg.wait_for_timeout(800)
            after_imgs = await card.locator(".vprev > svg").evaluate(IMG_JS); t = await card.text_content(); after_text = await card.locator(".vprev > svg").evaluate(TEXT_JS)
            check("Regenerate: new layout keeps the same generated photo", after_imgs and max(after_imgs) == max(before_imgs), [before_imgs, after_imgs])
            check("Regenerate: no image generation call", len(img_calls()) == 0, img_calls())
            check("Regenerate: not left incomplete", "Incomplete — needs its visual" not in t, t[:300])
            if await card.locator("button.linkbtn:has-text('Undo')").count():
                await card.locator("button.linkbtn:has-text('Undo')").click(); await pg.wait_for_timeout(800)
                u = await card.locator(".vprev > svg").evaluate(IMG_JS)
                check("Undo returns to the previous version WITH its photo", u and max(u) == max(before_imgs) and "PLACEHOLDER" not in (await card.locator(".vprev > svg").evaluate(TEXT_JS)).upper(), u)
            else: check("Undo is available after Regenerate", False, t[:300])

            # 6. copy accuracy on the regenerated (cleaned) creative
            up = after_text.upper()
            check("No content labels (USP 1 / USP 2) printed as copy", "USP 1" not in up and "USP 2" not in up, after_text)
            check("CTA appears once", up.count("ENQUIRE TODAY") <= 1, after_text)
            check("Approved facts kept (₹70 Lakhs, ₹1.05 Lakhs)", "70 LAKHS" in up and "1.05 LAKHS" in up, after_text)
            # 6. legacy recovery must not guess: the same broken creative, but now TWO AI visuals of this brand were saved in
            #    its time window — the studio places neither and says why (no image call either)
            amb = json.loads(json.dumps(runs[BROKEN])); amb["id"] = "run_ambiguous_test"; amb["at"] = runs[BROKEN]["at"]
            ai_vis = [a for a in assets if a.get("category") != "logo" and str(a.get("name", "")).startswith("AI visual") and runs[BROKEN]["at"] <= a.get("createdAt", 0) <= runs[BROKEN]["at"] + 30 * 60e3]
            if ai_vis:
                twin = {**ai_vis[0], "id": "as_twin_test", "createdAt": ai_vis[0]["createdAt"] + 1000}
                await pg.evaluate(put, ["assets", twin["id"], twin]); await pg.evaluate(put, ["runs", amb["id"], {**amb, "at": amb["at"]}])
                # the ambiguity test runs on its own: the already-repaired original run is removed from this test server's history
                await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { method: 'DELETE', headers: { 'x-studio': '1' } })", BROKEN)
                n_img = len(img_calls())
                await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(500)
                await pg.locator(".hitem").nth(0).click(); await pg.wait_for_timeout(4000)
                card = pg.locator(".rcard").first; ctext = await card.text_content(); ptxt = await card.locator(".vprev > svg").evaluate(TEXT_JS)
                check("Ambiguous legacy photo: none placed automatically (placeholder kept)", "PLACEHOLDER" in ptxt.upper(), ptxt[:200])
                check("Ambiguous legacy photo: the reason is shown on the creative", "couldn't be identified unambiguously" in ctext, ctext[:400])
                check("Ambiguous legacy photo: no image generation call", len(img_calls()) == n_img)
            else: print("SKIP section 6: no AI visual saved in the broken run's window")
            check("No JavaScript errors", not errs, errs)
            await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(res)}/{len(res)} checks passed"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
