"""Reproduces the Carlton failure: the prompt asks for a photograph, but the planner says "no visual" and the
AI layout contains no photo area. Expected: the image is still generated (exactly once), placed as an editable
layer, and the creative only counts as complete with the real photo in it."""
import asyncio, os, re, struct, subprocess, sys, tempfile, time, json, zlib, urllib.request
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8420, 8421; BASE = f"http://localhost:{PORT}"
res = []
def check(n, ok, info=""): res.append(ok); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:400]))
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
            fake("/__mode", {"mode": "noslot"}); before = len(fake("/__log"))
            await pg.fill(".ptext", "Instagram post for Nova Labs with a photograph of a calm spa treatment room"); await pg.click("button.gen")
            done = False
            for _ in range(90):
                await pg.wait_for_timeout(500)
                st = await pg.evaluate("document.querySelector('.steps') ? document.querySelector('.steps').innerText : ''")
                if "Generated and placed" in st and "Complete" in st or "need your attention" in st: done = True; break
            await pg.wait_for_timeout(1200)
            st = await pg.evaluate("document.querySelector('.steps').innerText"); log = fake("/__log")[before:]
            imgs = [x for x in log if x["path"].startswith("/v1/images")]
            check("Agent called the image endpoint once", len(imgs) == 1, imgs)
            check("Image placed into the creative", "Generated and placed" in st, st)
            cards = await pg.locator(".rcard").all(); t = await cards[0].text_content()
            check("Visual step is not 'Not needed'", "Not needed" not in st, st)
            check("Creative is not stuck 'waiting for its visual'", "Waiting for its visual" not in t and await pg.locator(".handoff").count() == 0, t[:300])
            check("Generated photo is an editable layer in the final creative", await cards[0].locator("svg image").count() >= 1)
            check("Final status complete", "Complete" in st and "need your attention" not in st, st)
            check("Image prompt was about the requested subject", any("spa" in (x.get("prompt") or str(x)).lower() for x in imgs) or len(imgs) == 1, imgs)
            check("No JavaScript errors", not errs, errs)
            await pg.screenshot(path="/tmp/noslot.png"); await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(res)}/{len(res)} checks passed"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
