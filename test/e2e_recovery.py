"""Image generation reliability and recovery, end to end, against the local fake OpenAI server (no API credits).
Scripted image-provider answers reproduce: safety decline, rate limit, server error, network failure, invalid
attachment, exhausted credit — and check the studio's recovery: limited retries, a re-planned compliant concept (the
declined request is never resent), the brand's own library as fallback, a clear limitation when nothing is possible,
and that an incomplete creative is never marked complete.
Uses the real Carlton Wellness Spa brand kit, its library images and its latest saved (failed) run, read-only from a
studio database (argument), plus generated test brands for other categories.
Usage: python3 test/e2e_recovery.py path/to/studio.db"""
import asyncio, os, subprocess, sys, tempfile, time, json, sqlite3, urllib.request, base64, re
from PIL import Image, ImageDraw
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8490, 8491; BASE = f"http://localhost:{PORT}"
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "data", "studio.db")
OUT = os.environ.get("RECOVERY_OUT") or tempfile.mkdtemp()
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:700]))
def fake(p, b=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{FPORT}{p}", data=json.dumps(b).encode() if b is not None else None, method="POST" if b is not None else "GET")).read() or b"null")

src = sqlite3.connect(f"file:{SRC}?mode=ro", uri=True)
CARL = [json.loads(d) for (d,) in src.execute("select data from records where store='brands'") if json.loads(d).get("name") == "Carlton Wellness Spa"][0]
CARL_ASSETS = [json.loads(d) for (d,) in src.execute("select data from records where store='assets' and brand_id=?", (CARL["id"],))]
FAILED = None
for (d,) in src.execute("select data from records where store='runs' order by updated_at desc"):
    rr = json.loads(d)
    if rr.get("brandId") == CARL["id"] and re.search(r"safety (rules|system)", ((rr.get("visual") or {}).get("error") or "")): FAILED = rr; break
assert FAILED, "no failed Carlton run in this database"
FAILED.pop("_rev", None); FAILED.pop("_by", None)
T = tempfile.mkdtemp()
ref = FAILED["attachments"]["reference"]; REF_DATA = (FAILED.get("images") or {}).get(ref["data"], ref["data"])
REF = os.path.join(T, "carlton-reference.jpg"); open(REF, "wb").write(base64.b64decode(REF_DATA.split(",")[1]))
def png(path, draw, size=(800, 240), bg=(0, 0, 0, 0)):
    im = Image.new("RGBA", size, bg); draw(ImageDraw.Draw(im)); im.save(path); return "data:image/png;base64," + base64.b64encode(open(path, "rb").read()).decode()
G = {"headlines": [], "visual": "", "facts": [], "restricted": [], "logoUsage": "", "instructions": ""}
TOY_LOGO = png(os.path.join(T, "toy.png"), lambda d: (d.ellipse((10, 20, 210, 220), fill="#ff5a5f"), d.rectangle((240, 90, 760, 150), fill="#2a3eb1")))
CLINIC_LOGO = png(os.path.join(T, "clinic.png"), lambda d: (d.rectangle((10, 20, 210, 220), fill="#e63946"), d.rectangle((240, 90, 760, 150), fill="#0b6e8a")))
TOY = {"id": "b_toy", "name": "Tinkerbox Toys", "industry": "Educational toys for children", "primaryColor": "#2a3eb1", "secondaryColor": "#ffd23f", "extraColors": ["#ffffff"], "primaryFont": "Nunito", "secondaryFont": "Nunito", "logos": {"primary": "a_toy_logo", "secondary": None}, "guidelines": G}
CLINIC = {"id": "b_clinic", "name": "Arogya Heart Clinic", "industry": "Cardiology clinic and diagnostics", "primaryColor": "#0b6e8a", "secondaryColor": "#e63946", "extraColors": ["#ffffff"], "primaryFont": "Poppins", "secondaryFont": "Poppins", "logos": {"primary": "a_clinic_logo", "secondary": None}, "guidelines": G}
ASSETS = [{"id": "a_toy_logo", "brandId": "b_toy", "category": "logo", "slot": "primary", "name": "toy.png", "type": "image/png", "data": TOY_LOGO, "w": 800, "h": 240, "createdAt": 1},
          {"id": "a_clinic_logo", "brandId": "b_clinic", "category": "logo", "slot": "primary", "name": "clinic.png", "type": "image/png", "data": CLINIC_LOGO, "w": 800, "h": 240, "createdAt": 2}]
SPA_COPY = FAILED["copy"]
TOY_COPY = "PLAY. LEARN. GROW.\n\nBuilding blocks for curious minds aged 3+\n\nShop now"
CLINIC_COPY = "Your heart deserves a check-up\n\nComprehensive cardiac screening by senior cardiologists\n\nBook an appointment"
API = "async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: b ? JSON.stringify(b) : undefined }); let j = {}; try { j = await r.json(); } catch (_) {} return { s: r.status, j }; }"
imgcalls = lambda log: [e for e in log if e["path"].startswith("/v1/images")]

async def main():
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}", "BACKUP_DISABLED": "1"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); errs = []
            pg = await (await br.new_context(viewport={"width": 1440, "height": 1000})).new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.goto(BASE + "/setup"); await pg.fill("#c", open(data + "/setup-code.txt").read().strip()); await pg.fill("#n", "Sai Ram"); await pg.fill("#e", "sai@theebg.com"); await pg.fill("#p", "correct-horse-1"); await pg.click("#b"); await pg.wait_for_url("**/admin**")
            await pg.wait_for_selector("#tp option[value=openai]", state="attached"); await pg.select_option("#tp", "openai"); await pg.fill("#tm", "gpt-5.4-mini"); await pg.select_option("#ip", "openai"); await pg.fill("#im", "gpt-image-2.5-flare"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            row = pg.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            put = lambda s, i, d: pg.evaluate(API, ["PUT", f"/api/store/{s}/{i}", {"data": d, "rev": None}])
            for b in (CARL, TOY, CLINIC): await put("brands", b["id"], b)
            for a in CARL_ASSETS + ASSETS: await put("assets", a["id"], a)
            lib = [a for a in CARL_ASSETS if a["category"] not in ("logo", "font", "reference")]
            check(f"Carlton brand kit, logo and {len(lib)} library images loaded", len(lib) >= 1, [a["name"] for a in CARL_ASSETS])

            async def open_agent():
                await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800); await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(500)
            async def run_of(rid): return (await pg.evaluate(API, ["GET", f"/api/store/runs/{rid}", None]))["j"]["item"]
            async def latest_id(): return (await pg.evaluate(API, ["GET", "/api/store/runs?limit=1", None]))["j"]["ids"][0]
            async def settle(rid, n=240):
                for _ in range(n):
                    await pg.wait_for_timeout(500)
                    r = await run_of(rid)
                    v = r.get("visual") or {}
                    if r.get("status") in ("done", "attention", "error") or (v.get("status") == "waiting" and v.get("error")): break
                await pg.wait_for_timeout(1200); return await run_of(rid)
            async def generate(brand_id, copy, ref=None, size="Portrait"):
                await open_agent(); await pg.select_option("#bpick", brand_id); await pg.fill("#exactcopy", copy); await pg.click(f"button.chip.dim:has-text('{size}')")
                if ref:
                    async with pg.expect_file_chooser() as fc: await pg.click("button.tool.sm:has-text('Reference image')")
                    await (await fc.value).set_files(ref); await pg.wait_for_timeout(400)
                n0 = len(fake("/__log")); await pg.click("button.gen"); await pg.wait_for_timeout(1500)
                rid = await latest_id(); r = await settle(rid)
                return r, fake("/__log")[n0:]
            def placed(r):
                d = r["results"][0]["result"]["doc"]; im = r.get("images") or {}
                return [e for e in d["elements"] if e["type"] == "image" and not e.get("placeholder") and str(im.get(e.get("src"), e.get("src") or "")).startswith("data:image/")]
            def has_placeholder(r): return any(e.get("placeholder") and not e.get("hidden") for e in r["results"][0]["result"]["doc"]["elements"])
            def complete(r): return r.get("status") == "done" and not has_placeholder(r) and (r.get("steps", {}).get("done", {}).get("s") == "done")

            # ---------- 1. the saved Carlton failure: recovered with one click, the declined request is not resent ----------
            fake("/__img", ["ok"])
            await pg.evaluate(API, ["PUT", f"/api/store/runs/{FAILED['id']}", {"data": {**FAILED, "at": int(time.time() * 1000) + 60000}, "rev": None}])
            await open_agent(); await pg.locator(".hitem").nth(0).click(); await pg.wait_for_timeout(800)
            check("Saved Carlton run shows the earlier safety decline and is not complete", "didn't work" in (await pg.locator(".handoff").first.text_content()), (await pg.locator(".handoff").first.text_content())[:300])
            n0 = len(fake("/__log")); await pg.click("button:has-text('Generate the visual again')")
            # wait until the saved run has actually been picked up again (its old safety error cleared), so settle() doesn't return the stale saved state
            for _ in range(60):
                await pg.wait_for_timeout(500)
                if ((await run_of(FAILED["id"])).get("visual") or {}).get("error") != FAILED["visual"].get("error"): break
            r1 = await settle(FAILED["id"]); log1 = fake("/__log")[n0:]; ic = imgcalls(log1)
            check("Saved run: the declined prompt is NOT resent", all(e["prompt"].strip() != FAILED["visual"]["prompt"].strip() for e in ic), [e["prompt"][:120] for e in ic])
            check("Saved run: a different, compliant concept was planned by the text AI", any("SAFE VISUAL CONCEPT" in e["tags"] for e in log1))
            check("Saved run: exactly one image call (no repeated submissions)", len(ic) == 1, len(ic))
            check("Saved run: re-planned photo has category standards and no reference attachment", ic and "VISUAL STANDARDS (wellness and spa)" in ic[0]["prompt"] and not ic[0]["refs"] and "massage table" not in ic[0]["prompt"].split("VISUAL STANDARDS")[0].lower(), ic[0]["prompt"][:800] if ic else None)
            check("Saved run: photo placed automatically, creative complete", complete(r1) and placed(r1), [r1.get("status"), r1["steps"].get("done")])
            check("Saved run: the recovery is explained on the creative", any("re-planned" in f for f in r1["results"][0]["result"].get("fixed", [])), r1["results"][0]["result"].get("fixed"))
            check("Saved run: attempts recorded", len((r1.get("visual") or {}).get("attempts") or []) >= 2, (r1.get("visual") or {}).get("attempts"))
            check("Saved run: exact copy kept", sorted(re.sub(r"\s+", " ", e["text"]).strip() for e in r1["results"][0]["result"]["doc"]["elements"] if e["type"] == "text" and e.get("part") in (None, 0)) and all(t in SPA_COPY for t in [e["text"] for e in r1["results"][0]["result"]["doc"]["elements"] if e["type"] == "text"]))

            # ---------- 2. new Carlton request: decline, re-planned concept declined too -> the brand's own library ----------
            fake("/__img", ["refuse", "refuse"]); r2, log2 = await generate(CARL["id"], SPA_COPY, REF)
            ic = imgcalls(log2)
            check("Decline twice: exactly two image calls, never the same request twice", len(ic) == 2 and ic[0]["prompt"] != ic[1]["prompt"], [len(ic), [e["scripted"] for e in ic]])
            check("Decline twice: no request carried the reference (inspiration only); the declined request was not resent", ic and all(e["refs"] == 0 for e in ic) and len({e.get("prompt") for e in ic}) == len(ic), [e["refs"] for e in ic])
            check("Decline twice: the AI chose from Carlton's own library (images sent)", any("VISUAL LIBRARY PICK" in e["tags"] and len(e["imgs"] or []) >= 1 for e in log2), [(e["tags"], len(e["imgs"] or [])) for e in log2 if e["tags"]])
            lib_srcs = {a["data"] for a in lib}
            pl = placed(r2); im2 = r2.get("images") or {}
            lib_ids = {a["id"] for a in lib}
            used2 = (await pg.evaluate(API, ["GET", f"/api/store/assets/{pl[0].get('assetId')}", None]))["j"].get("item") if pl and pl[0].get("assetId") else None
            check("Decline twice: an image from Carlton's own library was placed and the creative completed", complete(r2) and used2 and used2.get("brandId") == CARL["id"] and used2.get("category") not in ("logo", "reference"), [r2.get("status"), len(pl), used2 and used2.get("name")])
            check("Decline twice: provider categories reached the studio", any("sexual" in (a.get("categories") or []) for a in (r2.get("visual") or {}).get("attempts", [])), (r2.get("visual") or {}).get("attempts"))
            check("Decline twice: explained on the creative", any("library" in f for f in r2["results"][0]["result"].get("fixed", [])), r2["results"][0]["result"].get("fixed"))

            # ---------- 3. temporary server error: one retry, same request, success ----------
            fake("/__img", ["500", "ok"]); r3, log3 = await generate(CARL["id"], SPA_COPY); ic = imgcalls(log3)
            check("Server error: retried once with the same request, then completed", len(ic) == 2 and ic[0]["prompt"] == ic[1]["prompt"] and complete(r3), [len(ic), r3.get("status")])
            check("Server error: no compliant-concept or library step needed", not any(("SAFE VISUAL CONCEPT" in e["tags"] or "VISUAL LIBRARY PICK" in e["tags"]) for e in log3))

            # ---------- 4. rate limit: waits, retries once ----------
            fake("/__img", ["429", "ok"]); r4, log4 = await generate(CARL["id"], SPA_COPY); ic = imgcalls(log4)
            check("Rate limit: waited and retried once, completed", len(ic) == 2 and complete(r4), [len(ic), r4.get("status")])

            # ---------- 5. network failure twice: limited retries, then the library ----------
            fake("/__img", ["net", "net", "ok"]); r5, log5 = await generate(CARL["id"], SPA_COPY); ic = imgcalls(log5)
            check("Network failure: only one retry (2 calls), then the brand library", len(ic) == 2 and complete(r5) and any("VISUAL LIBRARY PICK" in e["tags"] for e in log5), [len(ic), r5.get("status")])
            fake("/__img", [])

            # ---------- 6. invalid attachment: retried once without the reference ----------
            fake("/__img", ["badimage", "ok"]); r6, log6 = await generate(CARL["id"], SPA_COPY, REF); ic = imgcalls(log6)
            check("Image error with a reference uploaded: the reference was never attached, the error was handled, completed", 1 <= len(ic) <= 2 and all(e["refs"] == 0 for e in ic) and complete(r6), [[e["refs"] for e in ic], r6.get("status")])

            # ---------- 7. credit exhausted: no retries at all, library used, admin told ----------
            fake("/__img", ["quota"]); r7, log7 = await generate(CARL["id"], SPA_COPY); ic = imgcalls(log7)
            check("No credit: one image call only (no retries), library image placed", len(ic) == 1 and complete(r7), [len(ic), r7.get("status")])
            check("No credit: the reason is recorded", any(a.get("kind") == "quota" for a in (r7.get("visual") or {}).get("attempts", [])), (r7.get("visual") or {}).get("attempts"))

            # ---------- 8. a brand with no library: declined twice -> clear limitation, never marked complete ----------
            fake("/__img", ["refuse", "refuse"]); r8, log8 = await generate("b_toy", TOY_COPY, size="Square"); ic = imgcalls(log8)
            v8 = r8.get("visual") or {}
            check("No library: two image calls, then stops (no endless retries)", len(ic) == 2, len(ic))
            check("No library: creative NOT marked complete; photo area still waiting", r8.get("status") != "done" and has_placeholder(r8) and r8["steps"].get("done", {}).get("s") != "done", [r8.get("status"), r8["steps"].get("done")])
            check("No library: limitation clearly reported", "library has no approved photos" in (v8.get("error") or "") and "incomplete" in (v8.get("error") or ""), v8.get("error"))
            check("Toys: children/family visual standards in the photo prompt", ic and "VISUAL STANDARDS (toys, children and family)" in ic[0]["prompt"], ic[0]["prompt"][-900:] if ic else None)
            check("Toys: never another brand's image (no Carlton library image used)", not any(e.get("assetId") in lib_ids for e in r8["results"][0]["result"]["doc"]["elements"]))
            # clicking again must not resend either declined request
            n0 = len(fake("/__log")); fake("/__img", ["ok"])
            await open_agent(); await pg.locator(".hitem").nth(0).click(); await pg.wait_for_timeout(600); await pg.click("button:has-text('Generate the visual again')")
            r8b = await settle(r8["id"]); log8b = fake("/__log")[n0:]; ic8b = imgcalls(log8b)
            check("Clicking again: the declined requests are not resent", all(e["prompt"] not in (ic[0]["prompt"], ic[1]["prompt"]) for e in ic8b), [e["prompt"][:80] for e in ic8b])

            # ---------- 9. healthcare category, normal success ----------
            fake("/__img", ["ok"]); r9, log9 = await generate("b_clinic", CLINIC_COPY, size="Square"); ic = imgcalls(log9)
            check("Healthcare: clinical visual standards in the prompt, completed with one image call", len(ic) == 1 and "VISUAL STANDARDS (healthcare)" in ic[0]["prompt"] and complete(r9), [len(ic), r9.get("status")])

            # ---------- server log keeps what the provider said ----------
            fake("/__img", [])
            check("No JavaScript errors", not errs, errs)
            await br.close()
        db = sqlite3.connect(os.path.join(data, "studio.db"))
        rows = [r[0] for r in db.execute("select error from ai_log where kind='image' and ok=0")]
        check("AI log records the provider's decline categories and message", any(r and r.startswith("refused[sexual]:") and "safety system" in r for r in rows), rows[:3])
        check("AI log records quota and network failures by code", any(r and r.startswith("quota_exceeded") for r in rows) and any(r and r.startswith("upstream_unreachable") for r in rows), rows)
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(res)}/{len(res)} checks passed"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
