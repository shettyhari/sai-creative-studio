"""End-to-end browser test of the standalone EBG AI Creative Studio.
Runs the real server and the real app in Chromium. Only the AI providers are replaced by the
TEST-ONLY stand-in (test/fake-providers.js), which speaks the Anthropic / OpenAI API formats.
Usage: python3 test/e2e.py"""
import asyncio, json, os, re, shutil, struct, subprocess, sys, tempfile, time, urllib.request, zlib
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT, FPORT = 8310, 8311
BASE = f"http://localhost:{PORT}"
results = []
def check(name, ok, info=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  ->  {str(info)[:300]}"))

def png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    c = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + c(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + c(b'IDAT', zlib.compress(raw)) + c(b'IEND', b'')
TMP = tempfile.mkdtemp()
LOGO, REF = os.path.join(TMP, 'nova_logo.png'), os.path.join(TMP, 'moodboard.png')
open(LOGO, 'wb').write(png(300, 120, (20, 20, 20))); open(REF, 'wb').write(png(800, 1000, (180, 150, 120)))

def fake(path, body=None):
    req = urllib.request.Request(f"http://127.0.0.1:{FPORT}{path}", data=json.dumps(body).encode() if body else None, method="POST" if body else "GET")
    return json.loads(urllib.request.urlopen(req).read() or b"null")

async def steps_of(page):
    try: return await page.locator(".steps").inner_text(timeout=1500)
    except Exception: return ""

async def main():
    data = tempfile.mkdtemp()
    env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "ALLOWED_EMAIL_DOMAINS": "theebg.com",
           "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{FPORT}", "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}", "GEMINI_BASE_URL": f"http://127.0.0.1:{FPORT}"}
    for k in ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "AI_TEXT_PROVIDER", "AI_IMAGE_PROVIDER"]: env.pop(k, None)
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=open(os.path.join(TMP, "server.err"), "w"))
    time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch()
            A = await br.new_context(viewport={"width": 1440, "height": 950}, accept_downloads=True)
            pg = await A.new_page()
            errors = []
            pg.on("pageerror", lambda e: (errors.append(str(e)), print("PAGEERROR", str(e)[:400], (e.stack or "")[:600])))

            # ---------- 1. first-time setup ----------
            await pg.goto(BASE + "/")
            check("Unconfigured studio sends you to setup", pg.url.endswith("/setup"))
            code = open(os.path.join(data, "setup-code.txt")).read().strip()
            await pg.fill("#c", code); await pg.fill("#n", "Asha Admin"); await pg.fill("#e", "asha@theebg.com"); await pg.fill("#p", "correct-horse-battery")
            await pg.click("#b"); await pg.wait_for_url("**/admin?welcome=1")
            check("Admin created and taken to Admin with next steps", await pg.locator("#welcome").is_visible())

            # ---------- 2. honest 'not set up' state before keys exist ----------
            st = await A.new_page(); await st.goto(BASE + "/"); await st.wait_for_timeout(1500)
            t = await st.locator(".aistate").first.text_content()
            check("Studio says plainly that AI isn't set up (no fake generation)", "No AI text provider is selected" in t, t)
            await st.close()

            # ---------- 3. AI settings ----------
            await pg.wait_for_selector("#tp option[value=anthropic]", state="attached")
            await pg.select_option("#tp", "anthropic"); await pg.select_option("#ip", "openai"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            for prov, key in [("Anthropic", "sk-ant-api03-companykey-000000ABCD"), ("OpenAI", "sk-proj-companykey-0000000000WXYZ")]:
                row = pg.locator(".keyrow", has_text=prov)
                await row.locator("input").fill(key); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            pills = await pg.locator("#aistatus").inner_text()
            check("Both providers report ready after keys are added", "Creative brain ready" in pills and "Image generation ready" in pills, pills)
            check("Saved keys are masked, never shown", "ABCD" in (await pg.locator(".keyrow", has_text="Anthropic").locator("input").get_attribute("placeholder")) and "companykey" not in await pg.content())
            await pg.click("#testi"); await pg.wait_for_selector("img.test", timeout=20000)
            await pg.screenshot(path="/tmp/shot_admin.png", full_page=True)
            check("Admin 'Test image generation' returns a real image", (await pg.locator("img.test").get_attribute("src")).startswith("data:image/png"))

            # ---------- 4. add a colleague ----------
            await pg.fill("#an", "Ravi Kumar"); await pg.fill("#ae", "ravi@theebg.com"); await pg.click("#add button"); await pg.wait_for_selector(".secret")
            temp = re.search(r"Temporary password: (\S+)", await pg.locator(".secret").inner_text()).group(1)
            check("Colleague added with a one-time temporary password", len(temp) >= 10)

            # ---------- 5. the studio ----------
            await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800)
            check("Studio opens at the common URL with AI ready", await pg.locator(".agentwrap .aistate").count() == 0)
            check("Signed-in person shown in the top bar", (await pg.locator(".avatar").text_content()) == "AA")

            # brand kit (shared)
            await pg.click(".kitbtn"); await pg.wait_for_timeout(300)
            await pg.click(".bklist >> text=New brand"); await pg.wait_for_timeout(700)
            await pg.fill(".bkname", "Nova Labs"); await pg.wait_for_timeout(200)
            await pg.fill('input[placeholder="e.g. Wellness spa, Packaged food, Coworking"]', "Consumer audio")
            async with pg.expect_file_chooser() as fc: await pg.click(".logoslot >> nth=0 >> text=Upload")
            await (await fc.value).set_files(LOGO); await pg.wait_for_timeout(800)
            await pg.click(".bkhead >> text=Back to editor"); await pg.wait_for_timeout(500)
            await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(300)

            # ---------- 6. ONE prompt + reference -> complete creatives, no manual steps ----------
            async with pg.expect_file_chooser() as fc: await pg.click("text=Reference image")
            await (await fc.value).set_files(REF); await pg.wait_for_timeout(500)
            before = len(fake("/__log"))
            await pg.fill(".ptext", "Product ad for Nova Labs showing our new headphones"); await pg.click("button.gen")
            done = False
            for _ in range(80):
                await pg.wait_for_timeout(500)
                steps = await steps_of(pg)
                if "Generated and placed" in steps: done = True; break
            check("One prompt -> visual generated and placed automatically", done, steps or (await pg.evaluate("document.body.innerText"))[:1500])
            await pg.wait_for_timeout(600); await pg.screenshot(path="/tmp/shot_result.png")
            await pg.wait_for_timeout(800)
            steps = await steps_of(pg)
            check("Route shows the automatic image provider", "generated by OpenAI Images" in steps, steps)
            log = fake("/__log")[before:]
            img_calls = [x for x in log if x["path"].startswith("/v1/images")]
            check("Exactly one image generated for both layouts (no wasted calls)", len(img_calls) == 1, img_calls)
            check("Reference used for inspiration only: never attached to the image request; the brief demands an original scene", img_calls and img_calls[0]["refs"] == 0 and not img_calls[0]["imgs"] and any("ORIGINALITY (mandatory)" in e["tags"] for e in log), img_calls)
            check("Image size follows the layout's photo area", img_calls and img_calls[0]["size"] in ("1024x1024", "1024x1536", "1536x1024"), img_calls)
            check("Creative brain was sent the rendered layout and reference to plan the photo", any(x["path"] == "/v1/messages" and x["images"] >= 1 for x in log))
            cards = pg.locator(".rcard")
            texts = [await c.inner_text() for c in await cards.all()]
            check("Two creatives, none left incomplete", len(texts) == 2 and not any("Incomplete" in t for t in texts), texts)
            check("No placeholder left in any creative", await pg.locator('.rcard svg text:has-text("PLACEHOLDER")').count() == 0)
            check("Each creative contains the generated photo as an image layer", all([await c.locator("svg image").count() >= 1 for c in await cards.all()]))
            check("No handoff / paste step shown", await pg.locator(".handoff").count() == 0)
            ctext = await cards.first.text_content()
            check("Card explains what happened", "Generated a new" in ctext and "OpenAI Images" in ctext and "inspired by your reference" in ctext, ctext[:600])

            # ---------- 7. exports ----------
            async with pg.expect_download() as dl: await cards.first.locator("button", has_text="SVG").click()
            d = await dl.value; svg = open(await d.path(), encoding="utf-8").read()
            check("SVG export downloads an editable vector file with the photo", d.suggested_filename.endswith(".svg") and "<svg" in svg[:400] and "<image" in svg and "<text" in svg, (d.suggested_filename, svg[:300], "<image" in svg, "<text" in svg))
            async with pg.expect_download() as dl: await cards.first.locator("button", has_text="PNG").click()
            d = await dl.value; b = open(await d.path(), "rb").read()
            check("PNG export downloads a real PNG", d.suggested_filename.endswith(".png") and b[:8] == b"\x89PNG\r\n\x1a\n" and len(b) > 20000, (d.suggested_filename, len(b)))

            # ---------- 8. editable in the editor ----------
            await cards.first.locator("text=Edit creative").click(); await pg.wait_for_timeout(800)
            layers = await pg.locator(".layers").inner_text()
            check("Opens in the editor with independent layers incl. the generated visual", await pg.locator(".app.mode-agent").count() == 0 and "Generated visual" in layers and await pg.locator(".layers li").count() >= 3, layers[:300])
            await pg.click(".modes >> text=Creative Agent"); await pg.wait_for_timeout(300)

            # ---------- 9. automatic dimension adaptation ----------
            await pg.fill(".ptext", "Make a 1200x627 version for LinkedIn"); await pg.click("button.gen")
            for _ in range(40):
                await pg.wait_for_timeout(500)
                if await pg.locator(".rcard svg[viewBox='0 0 1200 627']").count(): break
            check("Adapts the creative to a new size (1200x627)", await pg.locator(".rcard svg[viewBox='0 0 1200 627']").count() == 1)

            # ---------- 10. failure is honest, retry works ----------
            fake("/__mode", {"mode": "img500"})
            await pg.click(".ahhead button"); await pg.wait_for_timeout(300)
            await pg.fill(".ptext", "Product ad for Nova Labs showing our new headphones"); await pg.click("button.gen")
            lib_used = False
            for _ in range(90):
                await pg.wait_for_timeout(500)
                if await pg.locator(".hauto").count(): break
                lr = await pg.evaluate("fetch('/api/store/runs?limit=1', { headers: { 'x-studio': '1' } }).then(r => r.json()).then(j => fetch('/api/store/runs/' + j.ids[0], { headers: { 'x-studio': '1' } })).then(r => r.json()).then(j => j.item)")
                if ((lr.get("visual") or {}).get("recovered") or {}).get("kind") == "library" and lr.get("status") in ("done", "attention"): lib_used = True; break
            await pg.screenshot(path="/tmp/shot_fail.png")
            ht = await pg.locator(".handoff").inner_text() if await pg.locator(".handoff").count() else ""
            if lib_used:
                # this brand already has approved images (saved by earlier sections): after one retry the studio uses one of them and says so
                fx = " ".join(" ".join(x["result"].get("fixed", [])) for x in lr["results"] if x.get("result"))
                att = (lr.get("visual") or {}).get("attempts") or []
                check("If the image provider fails, the studio retries once, then uses the brand's own library and says so (no fake image)", "library" in fx and await pg.locator('.rcard svg text:has-text("PLACEHOLDER")').count() == 0, fx[:300])
                check("Server error: exactly one retry recorded before the library", sum(1 for a in att if a.get("outcome") == "failed") == 2, att)
            else:
                check("If the image provider fails, the studio says so (no fake image)", "Automatic image generation didn't work" in ht and await pg.locator('.rcard svg text:has-text("PLACEHOLDER")').count() >= 1, ht[:300])
                fake("/__mode", {"mode": "ok"})
                await pg.click("text=Generate the visual again")
                ok = False
                for _ in range(60):
                    await pg.wait_for_timeout(500)
                    if "Generated and placed" in await steps_of(pg): ok = True; break
                check("'Generate the visual again' completes the creatives", ok and await pg.locator(".handoff").count() == 0)
            fake("/__mode", {"mode": "ok"})

            # ---------- 11. history is kept on the server ----------
            await pg.reload(); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(1500)
            n_hist = await pg.locator(".ahist li").count()
            check("Creative history survives a reload (stored on the server)", n_hist >= 3, n_hist)

            # ---------- 12. second person, own laptop ----------
            B = await br.new_context(viewport={"width": 1440, "height": 950}, accept_downloads=True)
            pb = await B.new_page()
            pb.on("pageerror", lambda e: errors.append("B: " + str(e)))
            await pb.goto(BASE + "/"); check("Colleague is asked to sign in", "/login" in pb.url)
            await pb.fill("#e", "ravi@theebg.com"); await pb.fill("#p", temp); await pb.click("#b"); await pb.wait_for_url("**/account?first=1")
            await pb.fill("#c", temp); await pb.fill("#n", "ravi-own-password-1"); await pb.click("#b"); await pb.wait_for_url(BASE + "/")
            await pb.wait_for_selector("button.gen"); await pb.wait_for_timeout(1500)
            check("Colleague sets their own password, then reaches the studio", await pb.locator(".avatar").text_content() == "RK")
            check("Colleague sees the shared creative history", await pb.locator(".ahist li").count() == n_hist, await pb.locator(".ahist li").count())
            await pb.click(".kitbtn"); await pb.wait_for_timeout(500)
            check("Colleague sees the shared Nova Labs brand kit and logo", await pb.locator(".bklist li", has_text="Nova Labs").count() == 1)
            await pb.click(".bkhead >> text=Back to editor"); await pb.click(".modes >> text=Creative Agent")
            await pb.click(".avatar"); await pb.wait_for_timeout(200); await pb.screenshot(path="/tmp/shot_member.png"); await pb.click(".avatar")
            check("Colleague has no Admin access", (await (await B.request.get(BASE + "/api/admin/users")).json())["code"] == "forbidden")

            # ---------- 13. simultaneous use ----------
            if await pg.locator(".ahhead button").count(): await pg.click(".ahhead button")
            await pb.wait_for_timeout(200)
            await pg.fill(".ptext", "Product ad for Nova Labs showing our new headphones")
            await pb.fill(".ptext", "Product ad for Nova Labs showing our new headphones")
            fake("/__mode", {"mode": "slow"})
            await asyncio.gather(pg.click("button.gen"), pb.click("button.gen"))
            async def wait_done(page):
                for _ in range(90):
                    await page.wait_for_timeout(500)
                    if "Generated and placed" in await steps_of(page): return True
                return False
            both = await asyncio.gather(wait_done(pg), wait_done(pb))
            fake("/__mode", {"mode": "ok"})
            check("Two people generate at the same time; both get complete creatives", all(both), both)
            await pb.reload(); await pb.wait_for_selector("button.gen"); await pb.wait_for_timeout(1500)
            check("Both people's new creatives appear in the shared history", await pb.locator(".ahist li").count() == n_hist + 2, await pb.locator(".ahist li").count())

            check("No JavaScript errors in either browser", not errors, errors)
            await br.close()
    finally:
        sv.terminate(); fk.terminate()
        err = open(os.path.join(TMP, "server.err")).read().strip()
        if err: print("server stderr:", err[:1500])
    passed = sum(1 for _, ok in results if ok)
    print(f"\n{passed}/{len(results)} checks passed")
    sys.exit(0 if passed == len(results) else 1)

asyncio.run(main())
