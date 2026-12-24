"""Finished-advertisement generation (the default output): ONE image call designs the whole ad from the brand kit,
exact copy, reference and original logo; the result is trimmed to the exact canvas, proofread against the approved
copy / logo / edges, corrected at most once, and never presented as layer-editable. The editable layout engine stays
available as the other output."""
import asyncio, os, re, struct, subprocess, sys, tempfile, time, json, zlib, urllib.request
EDITABLE_JS = "try{const k='ai-creative-studio-agent-settings';const s=JSON.parse(localStorage.getItem(k)||'{}');if(!s.output){s.output='editable';localStorage.setItem(k,JSON.stringify(s));}}catch(e){}"  # these suites test the editable layout engine
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8440, 8441; BASE = f"http://localhost:{PORT}"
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
            COPY = "Own a Café Business in Gujarat.\nLet the Company Run It.\nExplore a character-led family café franchise with company-managed operations.\nUSP 1\nCompany-Operated Business Model\nUSP 2\nLive ERP & CCTV Access\nFranchise Opportunities Now Open\nCTA: Request Business Deck"
            async def gen(prompt):
                if await pg.locator("#exactcopy").count(): await pg.fill("#exactcopy", COPY)
                before = len(fake("/__log")); await pg.fill(".ptext", prompt); await pg.click("button.gen")
                for _ in range(160):
                    await pg.wait_for_timeout(500)
                    st = await pg.evaluate("document.querySelector('.steps') ? document.querySelector('.steps').innerText : ''")
                    if re.search(r"Final result\n(Complete|.*need your attention|.*checks passed|.*Nothing could)", st) and not await pg.locator(".rcard .vnote.busy").count(): break
                await pg.wait_for_timeout(1200)
                st = await pg.evaluate("document.querySelector('.steps').innerText"); log = fake("/__log")[before:]
                rid = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => j.ids[0])")
                run = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", rid))["item"]
                return st, log, run
            OK = {"texts": ["Own a Café Business in Gujarat.", "Let the Company Run It.", "Explore a character-led family café franchise with company-managed operations.", "Company-Operated Business Model", "Live ERP & CCTV Access", "Franchise Opportunities Now Open", "Request Business Deck"], "logo": {"visible": True, "matchesOriginal": True, "inFrame": True}, "cut": [], "overFaces": False, "signage": ["NOVA LABS CAFE"]}
            BAD = {**OK, "texts": ["Own a Cafe Busines in Gujarat.", "Let the Company Run It.", "Explore a character-led family café franchise with company-managed operations.", "Company-Operated Business Model", "Live ERP & CCTV Access", "₹70 LAKHS investment", "Request Business Deck"]}
            def fix(t):
                try: return t.encode("latin1").decode("utf8")
                except Exception: return t
            def imgs(log): return [{**x, "prompt": fix(x.get("prompt") or "")} for x in log if x["path"].startswith("/v1/images")]
            sel = 'select[aria-label="Creative output"]'
            check("Output choice present; default is the finished advertisement", await pg.locator(sel).count() == 1 and await pg.eval_on_selector(sel, "e => e.value") == "ad")
            # 1. first attempt passes proofreading
            fake("/__adcheck", [OK])
            st, log, run = await gen("Instagram post 1080x1350 for Nova Labs: café franchise opportunity")
            r0 = run["results"][0]["result"]; d = r0["doc"]; ims = imgs(log)
            check("Exactly one image call for the whole advertisement", len(ims) == 1, [x["path"] for x in ims])
            pr = ims[0].get("prompt", "") if ims else ""
            check("Original logo attached to the image request", ims and ims[0]["path"].endswith("/edits") and ims[0].get("refs", 0) >= 1, ims[0] if ims else None)
            check("Brief asks for the complete advertisement, not a background photo", "complete, finished, professional" in pr and "not a background photo" in pr, pr[:300])
            check("Brief contains every approved line exactly", all("«" + t + "»" in pr for t in OK["texts"]), pr[:1500])
            check("Brief forbids invented text, numbers and reference claims", "Do not add ANY other text" in pr and "show none" in pr, pr[:1500])
            check("Brief uses the brand kit (name, colours)", "Nova Labs" in pr and "BRAND COLOURS" in pr, pr[:600])
            W, H = d["width"], d["height"]
            check("Brief states the exact format and edge margins", f"FINAL FORMAT {W}×{H}" in pr and ("will be trimmed" in pr if W != H else "4% away from every edge" in pr), pr[-700:])
            el = d["elements"]
            check("Result is one finished image at exactly the requested size", len(el) == 1 and el[0]["type"] == "image" and not el[0].get("placeholder") and el[0]["iw"] == W and el[0]["ih"] == H, [(e["type"], e.get("iw"), e.get("ih")) for e in el])
            check("No editable text layers are claimed", not any(e["type"] == "text" for e in el))
            notes = " ".join(r0.get("fixed") or [])
            check("Flattened-image limitation stated", "single flattened image" in notes and "can't be edited layer by layer" in notes, notes)
            check("Proofreading passed and recorded", "everything matches" in notes and not [q for q in r0["issues"] if q["level"] == "critical"], r0["issues"])
            check("Creative complete", "Complete" in st, st)
            # 2. proofreading finds a misspelling and an invented figure: one automatic correction
            fake("/__adcheck", [BAD, OK])
            st, log, run = await gen("Another one: Instagram post for Nova Labs café franchise")
            ims = imgs(log); r0 = run["results"][0]["result"]
            check("One automatic correction (two image calls in total)", len(ims) == 2, len(ims))
            p2 = ims[1].get("prompt", "") if len(ims) > 1 else ""
            check("Correction brief names the exact problems", "CORRECTIONS FROM THE PREVIOUS ATTEMPT" in p2 and "Own a Café Business in Gujarat." in p2 and "70" in p2, p2[-600:])
            check("Corrected advertisement passes", not [q for q in r0["issues"] if q["level"] == "critical"] and "Complete" in st, (r0["issues"], st))
            # 3. persistent problems: stops after the bounded correction and says exactly what is wrong
            fake("/__adcheck", [BAD, BAD])
            st, log, run = await gen("One more: Instagram post for Nova Labs café franchise")
            ims = imgs(log); r0 = run["results"][0]["result"]; msgs = " ".join(q["msg"] for q in r0["issues"])
            check("Bounded: no more than two image calls", len(ims) == 2, len(ims))
            check("Wrong copy reported", "Copy not rendered exactly" in msgs and "Own a Café Business in Gujarat." in msgs, msgs)
            check("Invented figure reported", "Numbers or figures that are not in the approved copy" in msgs and "70" in msgs, msgs)
            check("Shown as needing attention, not complete", "need your attention" in st, st)
            # 4. provider safety decline: never resent, nothing faked
            fake("/__adcheck", [OK]); fake("/__img", ["refuse"])
            st, log, run = await gen("Again: Instagram post for Nova Labs café franchise")
            ims = imgs(log); r0 = run["results"][0]["result"]
            check("Safety decline: the same request is not resent", len(ims) == 1, [x.get("scripted") for x in ims])
            check("Safety decline: clear message, placeholder not faked", any("couldn't be generated" in q["msg"] for q in r0["issues"]) and r0["doc"]["elements"][0].get("placeholder"), r0["issues"])
            # 5. regenerate a finished ad: one new generation
            fake("/__adcheck", [OK]); n0 = len(fake("/__log"))
            card = pg.locator(".rcard").first
            await card.locator("button:has-text('Regenerate')").click()
            for _ in range(120):
                await pg.wait_for_timeout(500)
                rid = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => j.ids[0])")
                rr = (await pg.evaluate("(id) => fetch('/api/store/runs/' + id, { headers: { 'x-studio': '1' } }).then(r => r.json())", rid))["item"]
                if not rr["results"][0]["result"]["doc"]["elements"][0].get("placeholder") and not await card.locator(".vnote.busy").count(): break
            ims = imgs(fake("/__log")[n0:])
            check("Regenerate designs the advertisement again (one image call)", len(ims) == 1 and not rr["results"][0]["result"]["doc"]["elements"][0].get("placeholder"), len(ims))
            # 6. the editable layout engine remains available
            await pg.select_option(sel, "editable"); await pg.wait_for_timeout(300)
            fake("/__adcheck", [OK])
            st, log, run = await gen("Editable: Instagram post for Nova Labs café franchise with a photo of a family café")
            d = run["results"][0]["result"]["doc"]
            check("Editable layout still produces separate text layers", sum(1 for e in d["elements"] if e["type"] == "text") >= 5 and not d.get("fullAd"), [e["type"] for e in d["elements"]])
            check("No JavaScript errors", not errs, errs)
            await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(RES)}/{len(RES)} checks passed"); sys.exit(0 if all(RES) else 1)
asyncio.run(main())
