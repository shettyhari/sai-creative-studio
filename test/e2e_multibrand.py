"""Organisation-wide test: two employees, two different brands, Generate clicked at the same moment.
Uses the simplified form only (brand, advertising content, product image, dimensions, Generate — no instructions).
Checks brand isolation (logo, colours, fonts), exact copy, product image unchanged, shared history, per-person usage.
Local fake AI provider: no API credits. Brand kits are generated test brands, not company data."""
import asyncio, os, subprocess, sys, tempfile, time, json, base64, re
from PIL import Image, ImageDraw
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8480, 8481; BASE = f"http://localhost:{PORT}"
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:500]))
T = tempfile.mkdtemp()
def png(path, draw, size=(800, 240), bg=(0, 0, 0, 0)):
    im = Image.new("RGBA", size, bg); draw(ImageDraw.Draw(im)); im.save(path); return "data:image/png;base64," + base64.b64encode(open(path, "rb").read()).decode()
SPICE_LOGO = png(os.path.join(T, "spice.png"), lambda d: (d.ellipse((10, 20, 210, 220), fill="#f2b134"), d.rectangle((240, 90, 780, 150), fill="#7a1f1f")))
OAK_LOGO = png(os.path.join(T, "oak.png"), lambda d: (d.polygon([(110, 10), (210, 230), (10, 230)], fill="#c8a27a"), d.rectangle((240, 90, 700, 150), fill="#2f2a24")))
CHAIR = os.path.join(T, "chair.png"); png(CHAIR, lambda d: (d.rounded_rectangle((300, 420, 700, 520), 24, fill="#8a5a36"), d.rounded_rectangle((320, 200, 680, 430), 30, fill="#a8744a"), d.rectangle((330, 520, 360, 820), fill="#5c3b22"), d.rectangle((640, 520, 670, 820), fill="#5c3b22")), size=(1000, 1000), bg=(247, 243, 238, 255))
G = {"headlines": [], "visual": "", "facts": [], "restricted": [], "logoUsage": "", "instructions": ""}
SPICE = {"id": "b_spice", "name": "Spice Route Kitchen", "industry": "Restaurant", "primaryColor": "#7a1f1f", "secondaryColor": "#f2b134", "extraColors": ["#fff4e0"], "primaryFont": "Playfair Display", "secondaryFont": "Lato", "logos": {"primary": "a_spice_logo", "secondary": None}, "guidelines": G, "aliases": [], "createdAt": 1, "updatedAt": 1}
OAK = {"id": "b_oak", "name": "Oakline Interiors", "industry": "Furniture", "primaryColor": "#2f2a24", "secondaryColor": "#c8a27a", "extraColors": ["#f5efe6"], "primaryFont": "Playfair Display", "secondaryFont": "DM Sans", "logos": {"primary": "a_oak_logo", "secondary": None}, "guidelines": G, "aliases": [], "createdAt": 2, "updatedAt": 2}
ASSETS = [{"id": "a_spice_logo", "brandId": "b_spice", "category": "logo", "slot": "primary", "name": "spice.png", "type": "image/png", "data": SPICE_LOGO, "w": 800, "h": 240, "createdAt": 1},
          {"id": "a_oak_logo", "brandId": "b_oak", "category": "logo", "slot": "primary", "name": "oak.png", "type": "image/png", "data": OAK_LOGO, "w": 800, "h": 240, "createdAt": 2}]
FOOD = "Monsoon Masala Fest\nHot, crispy, made fresh every evening.\nFlat 20% off on all combos\nOrder on Swiggy\n*Offer valid till 31 July. T&C apply."
FURN = "Headline: Crafted for Living\nSubheadline: Solid sheesham wood, built to last\nUSP: 10-year warranty\nUSP: Free installation\nOffer: Up to 40% off this weekend\nCTA: Visit our Experience Centre"
WANT_FOOD = ["Monsoon Masala Fest", "Hot, crispy, made fresh every evening.", "Flat 20% off on all combos", "Order on Swiggy", "*Offer valid till 31 July. T&C apply."]
WANT_FURN = ["Crafted for Living", "Solid sheesham wood, built to last", "10-year warranty", "Free installation", "Up to 40% off this weekend", "Visit our Experience Centre"]
ws = lambda s: re.sub(r"\s+", " ", s).strip()
API = "async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: b ? JSON.stringify(b) : undefined }); let j = {}; try { j = await r.json(); } catch (_) {} return { s: r.status, j }; }"

async def main():
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}", "BACKUP_DISABLED": "1"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); errs = []
            A = await (await br.new_context(viewport={"width": 1440, "height": 1000})).new_page(); A.on("pageerror", lambda e: errs.append("A " + str(e)))
            await A.goto(BASE + "/setup"); await A.fill("#c", open(data + "/setup-code.txt").read().strip()); await A.fill("#n", "Admin Anita"); await A.fill("#e", "anita@theebg.com"); await A.fill("#p", "correct-horse-1"); await A.click("#b"); await A.wait_for_url("**/admin**")
            await A.wait_for_selector("#tp option[value=openai]", state="attached"); await A.select_option("#tp", "openai"); await A.fill("#tm", "gpt-5.4-mini"); await A.select_option("#ip", "openai"); await A.fill("#im", "gpt-image-2.5-flare"); await A.click("#savecfg"); await A.wait_for_timeout(400)
            row = A.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await A.wait_for_timeout(400)
            m = await A.evaluate(API, ["POST", "/api/admin/users", {"name": "Member Manoj", "email": "manoj@theebg.com", "role": "member"}])
            check("Admin created a member account", m["s"] == 200 and m["j"].get("tempPassword"), m)
            for b in (SPICE, OAK): await A.evaluate(API, ["PUT", f"/api/store/brands/{b['id']}", {"data": b, "rev": None}])
            for a in ASSETS: await A.evaluate(API, ["PUT", f"/api/store/assets/{a['id']}", {"data": a, "rev": None}])
            B = await (await br.new_context(viewport={"width": 1440, "height": 1000})).new_page(); B.on("pageerror", lambda e: errs.append("B " + str(e)))
            await B.goto(BASE + "/login"); lg = await B.evaluate(API, ["POST", "/api/auth/login", {"email": "manoj@theebg.com", "password": m["j"]["tempPassword"]}])
            pw = await B.evaluate(API, ["POST", "/api/auth/password", {"current": m["j"]["tempPassword"], "next": "member-horse-2"}])
            check("Member signed in and set a password", lg["s"] == 200 and pw["s"] == 200, [lg, pw])
            adminblocked = await B.evaluate(API, ["GET", "/api/admin/usage", None])
            check("Member can't open admin data", adminblocked["s"] in (401, 403), adminblocked["s"])
            for pg in (A, B):
                await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(900); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(400)
            # the simplified form: brand, content, (product), dimensions — no instructions
            await A.select_option("#bpick", "b_spice"); await A.fill("#exactcopy", FOOD); await A.click("button.chip.dim:has-text('Portrait')")
            await B.select_option("#bpick", "b_oak"); await B.fill("#exactcopy", FURN); await B.click("button.chip.dim:has-text('Square')"); await B.click("button.chip.dim:has-text('LinkedIn')")
            async with B.expect_file_chooser() as fc: await B.click("button.tool.sm:has-text('Product image')")
            await (await fc.value).set_files(CHAIR); await B.wait_for_timeout(400)
            check("Instructions field left empty (optional)", await A.input_value("#ptext") == "" and await B.input_value("#ptext") == "")
            await asyncio.gather(A.click("button.gen"), B.click("button.gen"))   # the same moment
            async def wait(pg, n):
                for _ in range(200):
                    await pg.wait_for_timeout(500)
                    st = await pg.evaluate("document.querySelector('.steps') ? document.querySelector('.steps').innerText : ''")
                    if re.search(r"Final result\n(Complete|\d+ complete|.*need your attention|.*Nothing could)", st) and not await pg.locator(".rcard .vnote.busy").count(): return st
                return st
            stA, stB = await asyncio.gather(wait(A, 1), wait(B, 2))
            check("Employee A finished", re.search(r"Final result\n(Complete|\d+ complete)", stA), stA[-300:]); check("Employee B finished", re.search(r"Final result\n(Complete|\d+ complete)", stB), stB[-300:])
            ids = (await A.evaluate(API, ["GET", "/api/store/runs?limit=10", None]))["j"]["ids"]
            check("Both creatives in the shared history", len(ids) == 2, ids)
            runs = [(await A.evaluate(API, ["GET", f"/api/store/runs/{i}", None]))["j"]["item"] for i in ids]
            byBrand = {r["brandId"]: r for r in runs}
            for bid, brand, logo, want, sizes in (("b_spice", SPICE, SPICE_LOGO, WANT_FOOD, [(1080, 1350)]), ("b_oak", OAK, OAK_LOGO, WANT_FURN, [(1080, 1080), (1200, 627)])):
                r = byBrand.get(bid); check(f"{brand['name']}: run exists", r, list(byBrand));
                if not r: continue
                im = r.get("images") or {}
                docs = [x["result"]["doc"] for x in r["results"] if x.get("result")]
                check(f"{brand['name']}: exactly the chosen sizes", sorted((d["width"], d["height"]) for d in docs) == sorted(sizes), [(d["width"], d["height"]) for d in docs])
                allowed = {c.lower() for c in [brand["primaryColor"], brand["secondaryColor"], *brand["extraColors"], "#ffffff", "#111111"]}
                for d in docs:
                    for e in d["elements"]:
                        if e.get("src") in im: e["src"] = im[e["src"]]
                    tag = f"{brand['name']} {d['width']}x{d['height']}"
                    texts = [e for e in d["elements"] if e["type"] == "text"]
                    check(f"{tag}: exact copy, each once", sorted(ws(t["text"]) for t in texts) == sorted(ws(w) for w in want), [t["text"] for t in texts])
                    logos = [e for e in d["elements"] if e["type"] == "logo"]
                    check(f"{tag}: only its own logo", logos and all(l["src"] == logo for l in logos), [l["src"][:40] for l in logos])
                    cols = {str(e.get("fill", "")).lower() for e in d["elements"] if e["type"] in ("text", "shape") and e.get("fill") not in (None, "none")}
                    check(f"{tag}: only its own colours", cols <= allowed, cols - allowed)
                    fonts = {e["fontFamily"] for e in texts}
                    check(f"{tag}: only its own fonts", fonts <= {brand["primaryFont"], brand["secondaryFont"]}, fonts)
                    other = OAK_LOGO if bid == "b_spice" else SPICE_LOGO
                    check(f"{tag}: nothing from the other brand", other not in json.dumps(d))
                    if bid == "b_oak":
                        prod = [e for e in d["elements"] if e["type"] == "image" and e.get("name") == "Product image"]
                        check(f"{tag}: product image used unchanged and shown whole", prod and prod[0]["fit"] == "contain" and prod[0]["src"] == "data:image/png;base64," + base64.b64encode(open(CHAIR, "rb").read()).decode(), [(e["type"], e.get("name"), e.get("fit")) for e in d["elements"] if e["type"] == "image"])
            u = (await A.evaluate(API, ["GET", "/api/admin/usage", None]))["j"]
            people = {r["email"]: r for r in u["people"]}
            check("Usage counted per person", people["anita@theebg.com"]["txtToday"] > 0 and people["manoj@theebg.com"]["txtToday"] > 0, {k: (v["txtToday"], v["imgToday"]) for k, v in people.items()})
            check("Only A's run generated an image (B used the product photo)", people["anita@theebg.com"]["imgToday"] == 1 and people["manoj@theebg.com"]["imgToday"] == 0, {k: v["imgToday"] for k, v in people.items()})
            check("No JavaScript errors", not errs, errs)
            await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(res)}/{len(res)} checks passed"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
