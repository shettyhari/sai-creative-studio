"""Engine B (visual-first, beta): opt-in only; plans the design, generates ONE base image for reserved copy areas,
then places the exact copy, original logo and CTA as editable layers. Engine A remains the default.
Old docstring: Reproduces the Carlton failure: the prompt asks for a photograph, but the planner says "no visual" and the
AI layout contains no photo area. Expected: the image is still generated (exactly once), placed as an editable
layer, and the creative only counts as complete with the real photo in it."""
import asyncio, os, re, struct, subprocess, sys, tempfile, time, json, zlib, urllib.request
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8430, 8431; BASE = f"http://localhost:{PORT}"
RES = []
def check(n, ok, info=""): ok = bool(ok); RES.append(ok); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:400]))
def png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h)); c = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + c(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + c(b'IDAT', zlib.compress(raw)) + c(b'IEND', b'')
TMP = tempfile.mkdtemp(); LOGO = os.path.join(TMP, 'logo.png'); open(LOGO, 'wb').write(png(300, 120, (20, 20, 20)))
def fake(p, b=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{FPORT}{p}", data=json.dumps(b).encode() if b else None, method="POST" if b else "GET")).read() or b"null")
async def main():
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); pg = await (await br.new_context(viewport={"width": 1440, "height": 950})).new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.goto(BASE + "/setup"); await pg.fill("#c", open(data + "/setup-code.txt").read().strip()); await pg.fill("#n", "Sai Ram"); await pg.fill("#e", "sai@theebg.com"); await pg.fill("#p", "correct-horse-1"); await pg.click("#b"); await pg.wait_for_url("**/admin**")
            await pg.wait_for_selector("#tp option[value=openai]", state="attached"); await pg.select_option("#tp", "openai"); await pg.fill("#tm", "gpt-5.4-mini"); await pg.select_option("#ip", "openai"); await pg.fill("#im", "gpt-image-2.5-flare"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            row = pg.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800)
            await pg.click(".kitbtn"); await pg.wait_for_timeout(300); await pg.click(".bklist >> text=New brand"); await pg.wait_for_timeout(600); await pg.fill(".bkname", "Nova Labs")
            async with pg.expect_file_chooser() as fc: await pg.click(".logoslot >> nth=0 >> text=Upload")
            await (await fc.value).set_files(LOGO); await pg.wait_for_timeout(700); await pg.click(".bkhead >> text=Back to editor"); await pg.click(".modes >> text=Creative Agent")
            COPY = "MAKE TIME FOR YOURSELF.\nExperience personalised spa therapies in a space designed for relaxation.\nCTA: BOOK YOUR SPA EXPERIENCE."
            async def gen(prompt):
                if await pg.locator("#exactcopy").count(): await pg.fill("#exactcopy", COPY)
                before = len(fake("/__log")); await pg.fill(".ptext", prompt); await pg.click("button.gen")
                for _ in range(160):
                    await pg.wait_for_timeout(500)
                    st = await pg.evaluate("document.querySelector('.steps') ? document.querySelector('.steps').innerText : ''")
                    if re.search(r"Final result\n(Complete|.*need your attention|.*Nothing could)", st) and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1200)
                st = await pg.evaluate("document.querySelector('.steps').innerText"); log = fake("/__log")[before:]
                rid = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => j.ids[0])")
                run = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", rid))["item"]
                return st, log, run
            check("No engine setting for employees to choose", await pg.locator('select[aria-label="Generation engine"]').count() == 0)
            # no layout reference, generated photo: the visual is planned first (visual-first plan), then BOTH engines lay out on it
            st, log, run = await gen("Instagram post for Nova Labs with a photograph of a calm spa treatment room")
            r0 = run["results"][0]["result"]; d = r0["doc"]; eng = d.get("engine") or {}
            imgs = [x for x in log if x["path"].startswith("/v1/images")]
            check("Automatic plan: one art-direction concept call", sum("VISUAL CONCEPT. " in (x.get("tags") or []) for x in log) == 1, [x.get("tags") for x in log])
            check("Exactly one image generation", len(imgs) == 1, imgs)
            check("Image prompt reserves copy areas and forbids text", imgs and "RESERVED COPY AREAS" in (imgs[0].get("prompt") or "") and "NO text" in (imgs[0].get("prompt") or ""), imgs[0].get("prompt", "")[:300] if imgs else "")
            sel = eng.get("selection") or {}
            engines = {k.get("engine") for k in sel.get("considered", [])}
            check("Both engines' layouts were compared on the same image", engines >= {"A", "B"}, sel)
            check("Selection recorded with engine and design-quality score", sel.get("engine") in ("A", "B") and isinstance(sel.get("quality"), (int, float)), sel)
            texts = " ".join(e.get("text", "") for e in d["elements"] if e.get("type") == "text").upper().replace("\n", " ")
            check("Exact copy present, word for word", all(w in texts for w in ["MAKE TIME FOR YOURSELF", "PERSONALISED SPA THERAPIES", "BOOK YOUR SPA EXPERIENCE"]), texts[:300])
            check("Original logo and photo are separate editable layers", any(e.get("type") == "image" for e in d["elements"]) and any(e.get("type") == "logo" for e in d["elements"]), [e.get("type") for e in d["elements"]])
            notes = " ".join(r0.get("fixed") or [])
            check("Comparison summary stated", "Compared" in notes and "same image" in notes, notes[:400])
            if sel.get("engine") == "B": check("Raster limitation stated honestly", "can't be separated" in notes, notes[:400])
            check("Creative finished (complete or clearly flagged)", "Complete" in st or "need your attention" in st, st)
            v1 = (eng.get("composition"), (eng.get("engineB") or {}).get("variant")); img1 = next((e.get("src") for e in d["elements"] if e.get("type") == "image"), None)
            card = pg.locator(".rcard").first; n0 = len(fake("/__log"))
            await card.locator("button:has-text('Regenerate')").click()
            for _ in range(120):
                await pg.wait_for_timeout(500)
                if "Reused the visual" in (await card.text_content()) and not await card.locator(".vnote.busy").count(): break
            await pg.wait_for_timeout(800)
            run2 = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", run["id"]))["item"]
            d2 = run2["results"][0]["result"]["doc"]; e2 = d2.get("engine") or {}
            check("Regenerate: no new image generation", not any(x["path"].startswith("/v1/images") for x in fake("/__log")[n0:]), fake("/__log")[n0:])
            v2 = (e2.get("composition"), (e2.get("engineB") or {}).get("variant"))
            check("Regenerate: a different layout on the same image", v2 != v1 and next((e.get("src") for e in d2["elements"] if e.get("type") == "image"), None) == img1, (v1, v2))
            t2 = " ".join(e.get("text", "") for e in d2["elements"] if e.get("type") == "text").upper().replace("\n", " ")
            check("Regenerate: exact copy kept", all(w in t2 for w in ["MAKE TIME FOR YOURSELF", "PERSONALISED SPA THERAPIES", "BOOK YOUR SPA EXPERIENCE"]), t2[:200])
            check("No JavaScript errors", not errs, errs)
            await pg.screenshot(path="/tmp/visualfirst.png"); await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(RES)}/{len(RES)} checks passed"); sys.exit(0 if all(RES) else 1)
asyncio.run(main())
