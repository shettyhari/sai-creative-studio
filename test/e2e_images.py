"""Image attachments reach the AI reliably (no API credits: uses the local fake OpenAI server).
Part A: every supported upload format is turned into an AI-safe copy (type, size, compression); unsupported ones
        give a specific message naming the image.
Part B: reproduces the Adhira & Appa failure: a 5304x7952, ~16 MB JPEG in the brand kit's reference creatives.
        Before the fix every generation failed with "One of the images couldn't be sent to the AI".
Part C: server checks, OpenAI's own image error, and the server log entry."""
import asyncio, os, subprocess, sys, tempfile, time, json, sqlite3, urllib.request
import numpy as np
from PIL import Image
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT, FPORT = 8430, 8431; BASE = f"http://localhost:{PORT}"
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else "  ->  " + str(info)[:500]))
def fake(p, b=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{FPORT}{p}", data=json.dumps(b).encode() if b else None, method="POST" if b else "GET")).read() or b"null")

T = tempfile.mkdtemp(); F = {}
def photo(w, h, seed=1):
    rng = np.random.default_rng(seed); small = rng.integers(0, 255, (h // 16 + 1, w // 16 + 1, 3), dtype=np.uint8)
    im = Image.fromarray(small).resize((w, h), Image.BILINEAR); a = np.asarray(im).astype(np.int16)
    a += rng.integers(-40, 40, a.shape, dtype=np.int16); return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
base = photo(1366, 2048)
def save(name, fn): p = os.path.join(T, name); fn(p); F[name] = p
save("ref.png", lambda p: base.save(p))                                   # the user's converted reference
save("product.webp", lambda p: base.save(p, "WEBP", quality=90))
save("photo.jpg", lambda p: base.save(p, "JPEG", quality=90))
save("anim.gif", lambda p: base.resize((400, 600)).convert("P").save(p))
save("scan.bmp", lambda p: base.resize((800, 1200)).save(p))
save("modern.avif", lambda p: base.save(p, "AVIF"))
save("icon.ico", lambda p: base.resize((64, 64)).save(p))
save("logo.svg", lambda p: open(p, "w").write('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><text x="40" y="130" font-size="90" fill="#f4c26b">Adhira</text></svg>'))
save("transparent-big.png", lambda p: Image.fromarray(np.dstack([np.asarray(photo(2600, 2600, 3)), np.full((2600, 2600), 180, np.uint8)]), "RGBA").save(p))
save("mislabelled.jpg", lambda p: base.resize((300, 450)).save(p, "PNG"))                    # PNG bytes with a .jpg name
save("DSC06159.JPG", lambda p: photo(5304, 7952, 7).save(p, "JPEG", quality=80))  # the Adhira & Appa brand reference
save("scan.tiff", lambda p: base.resize((300, 450)).save(p, "TIFF"))
save("iphone.heic", lambda p: open(p, "wb").write(b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + os.urandom(4000)))
save("broken.png", lambda p: open(p, "wb").write(b"\x89PNG\r\n\x1a\n" + os.urandom(3000)))
LOGO = os.path.join(T, "logo.png"); Image.new("RGB", (300, 120), (20, 20, 20)).save(LOGO)
print("fixture DSC06159.JPG = %.1f MB, transparent-big.png = %.1f MB" % (os.path.getsize(F["DSC06159.JPG"]) / 1e6, os.path.getsize(F["transparent-big.png"]) / 1e6))
OK_FILES = ["ref.png", "product.webp", "photo.jpg", "anim.gif", "scan.bmp", "modern.avif", "icon.ico", "logo.svg", "transparent-big.png", "mislabelled.jpg", "DSC06159.JPG"]
BAD_FILES = {"scan.tiff": "TIFF", "iphone.heic": "HEIC", "broken.png": "can't open"}

async def main():
    bundle = subprocess.run(["npx", "esbuild", "client/aiimage.js", "--bundle", "--format=iife", "--global-name=AIIMG"], cwd=ROOT, capture_output=True, text=True).stdout
    data = tempfile.mkdtemp(); env = {**os.environ, "PORT": str(PORT), "DATA_DIR": data, "OPENAI_BASE_URL": f"http://127.0.0.1:{FPORT}"}
    fk = subprocess.Popen(["node", "test/fake-providers.js", str(FPORT)], cwd=ROOT, stdout=subprocess.DEVNULL)
    sv = subprocess.Popen(["node", "--disable-warning=ExperimentalWarning", "server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL); time.sleep(1.5)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch()
            # ---------- A. format handling ----------
            pa = await br.new_page()
            await pa.set_content('<input type="file" id="f" multiple>'); await pa.add_script_tag(content=bundle)
            await pa.set_input_files("#f", [F[n] for n in OK_FILES + list(BAD_FILES)])
            out = await pa.evaluate("""async () => { const r = {};
              for (const f of document.querySelector('#f').files) {
                try { const d = await AIIMG.prepareAiImage(f, 'test image "' + f.name + '"');
                      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = d; });
                      const b64 = d.split(',')[1]; const head = atob(b64.slice(0, 16));
                      r[f.name] = { ok: true, mime: d.slice(5, d.indexOf(';')), real: AIIMG.sniffType(b64), bytes: Math.floor(b64.length * 0.75), w: img.naturalWidth, h: img.naturalHeight, inBytes: f.size };
                } catch (e) { r[f.name] = { ok: false, code: e.code, msg: e.message }; } }
              return r; }""")
            for n in OK_FILES:
                o = out[n]
                check(f"{n}: converted to an AI-safe copy", o["ok"] and o["mime"] in ("image/png", "image/jpeg", "image/webp") and o["mime"] == o["real"] and o["bytes"] <= 4e6 and max(o["w"], o["h"]) <= 2048, o)
            check("Big JPEG (5304x7952) resized to 2048px and compressed under 4 MB", out["DSC06159.JPG"].get("h") == 2048 and out["DSC06159.JPG"].get("mime") == "image/jpeg", out["DSC06159.JPG"])
            check("Transparent PNG keeps transparency (stays PNG)", out["transparent-big.png"].get("mime") == "image/png", out["transparent-big.png"])
            check("Transparent SVG logo rasterised to PNG for the AI", out["logo.svg"].get("mime") == "image/png" and out["logo.svg"].get("w") == 600, out["logo.svg"])
            check("Mislabelled file sent with its real type", out["mislabelled.jpg"].get("mime") == "image/png", out["mislabelled.jpg"])
            check("Small compatible files sent unchanged", abs(out["photo.jpg"].get("bytes", 0) - out["photo.jpg"].get("inBytes", -9)) <= 2, out["photo.jpg"])
            for n, word in BAD_FILES.items():
                o = out[n]
                check(f"{n}: specific error naming the image", not o["ok"] and o["code"] == "image_rejected" and n in o["msg"] and word in o["msg"], o)

            # ---------- B. Adhira & Appa reproduction, end to end ----------
            pg = await (await br.new_context(viewport={"width": 1440, "height": 950})).new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.goto(BASE + "/setup"); await pg.fill("#c", open(data + "/setup-code.txt").read().strip()); await pg.fill("#n", "Sai Ram"); await pg.fill("#e", "sai@theebg.com"); await pg.fill("#p", "correct-horse-1"); await pg.click("#b"); await pg.wait_for_url("**/admin**")
            await pg.wait_for_selector("#tp option[value=openai]", state="attached"); await pg.select_option("#tp", "openai"); await pg.fill("#tm", "gpt-5.4-mini"); await pg.select_option("#ip", "openai"); await pg.fill("#im", "gpt-image-2.5-flare"); await pg.click("#savecfg"); await pg.wait_for_timeout(400)
            row = pg.locator(".keyrow", has_text="OpenAI"); await row.locator("input").fill("sk-proj-test-0000000000000000"); await row.locator("button", has_text="Save").click(); await pg.wait_for_timeout(400)
            await pg.goto(BASE + "/"); await pg.wait_for_selector("button.gen"); await pg.wait_for_timeout(800)
            await pg.click(".kitbtn"); await pg.wait_for_timeout(300); await pg.click(".bklist >> text=New brand"); await pg.wait_for_timeout(600); await pg.fill(".bkname", "Nova Labs")
            async with pg.expect_file_chooser() as fc: await pg.click(".logoslot >> nth=0 >> text=Upload")
            await (await fc.value).set_files(LOGO); await pg.wait_for_timeout(700)
            await pg.click("text=Asset library"); await pg.wait_for_timeout(300)
            async with pg.expect_file_chooser() as fc: await pg.click(".card2:has(h4:has-text('Reference creatives')) .drop")
            await (await fc.value).set_files(F["DSC06159.JPG"]); await pg.wait_for_timeout(3000)
            check("16 MB brand reference stored in the brand kit (original kept)", "Uploaded 1 file" in await pg.evaluate("document.body.innerText") or await pg.locator(".card2:has(h4:has-text('Reference creatives')) h4 small").inner_text() == "1")
            await pg.click(".bkhead >> text=Back to editor"); await pg.click(".modes >> text=Creative Agent")

            async def run(prompt, attach):
                for kind, path in attach:
                    async with pg.expect_file_chooser() as fc: await pg.click(f"button.tool.sm:has-text(\"{kind}\")")
                    await (await fc.value).set_files(path); await pg.wait_for_timeout(500)
                before = len(fake("/__log")); await pg.fill(".ptext", prompt); await pg.click("button.gen")
                for _ in range(150):
                    await pg.wait_for_timeout(500)
                    st = await pg.evaluate("document.querySelector('.steps') ? document.querySelector('.steps').innerText : ''")
                    if "Generated and placed" in st or "need your attention" in st or ("Final result" in st and "complete" in st.lower() and "Generate visual" not in st) or "couldn't be sent" in st: break
                await pg.wait_for_timeout(1000)
                return await pg.evaluate("document.querySelector('.steps').innerText"), fake("/__log")[before:], await pg.evaluate("document.body.innerText")

            st, log, body = await run("Product ad for Nova Labs showing our new headphones", [("Product image", F["product.webp"])])
            sent = [i for x in log for i in (x["imgs"] or [])]
            check("Run 1 (brand-kit 16 MB reference + WEBP product): no image error", "couldn't be sent" not in body and "Failed" not in st, st)
            check("Run 1: product image AND the 16 MB brand reference reached the AI in one request", any(len(x["imgs"] or []) >= 2 for x in log if x["path"] == "/v1/chat/completions"), [(x["path"], x["imgs"]) for x in log])
            check("Run 1: every image sent is a real PNG/JPEG/WEBP, labelled correctly, under 4 MB", sent and all(i["real"] in ("image/png", "image/jpeg", "image/webp") and i["real"] == i["mime"] and i["bytes"] <= 4e6 for i in sent), sent)

            st, log, body = await run("Instagram post for Nova Labs with a photograph of a calm spa room in the style of the attached reference", [("Reference image", F["ref.png"])])
            img_calls = [x for x in log if x["path"].startswith("/v1/images")]
            sent = [i for x in log for i in (x["imgs"] or [])]
            check("Run 2 (attached PNG reference): no image error", "couldn't be sent" not in body, st)
            check("Run 2: reference NOT sent to OpenAI Images (inspiration only) and the visual placed", img_calls and img_calls[0]["refs"] == 0 and not img_calls[0]["imgs"] and "Generated and placed" in st, [img_calls, st])
            check("Run 2: every image sent is valid and under 4 MB", sent and all(i["real"] == i["mime"] and i["bytes"] <= 4e6 for i in sent), sent)

            # ---------- C. server checks, OpenAI's own error, log ----------
            tiff = "data:image/tiff;base64," + __import__("base64").b64encode(open(F["scan.tiff"], "rb").read()).decode()
            r = await pg.evaluate("""async (d) => { const x = await fetch('/api/ai/text', { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: JSON.stringify({ input: 'hi', images: [d], imageLabels: ['brand reference image "scan.tiff"'] }) }); return { s: x.status, j: await x.json() }; }""", tiff)
            check("Server rejects a TIFF with a message naming the image and type", r["s"] == 400 and 'scan.tiff' in r["j"]["message"] and "TIFF" in r["j"]["message"], r)
            fake("/__mode", {"mode": "badimage"})
            r = await pg.evaluate("""async () => { const x = await fetch('/api/ai/text', { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: JSON.stringify({ input: 'hi', images: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='] }) }); return { s: x.status, j: await x.json() }; }""")
            fake("/__mode", {"mode": "ok"})
            check("OpenAI's own image error is shown, not a generic message", r["j"].get("code") == "image_rejected" and "Invalid image file" in r["j"]["message"], r)
            time.sleep(0.3)
            rows = sqlite3.connect(os.path.join(data, "studio.db")).execute("select error from ai_log where error like 'image_rejected%'").fetchall()
            check("Rejected images are recorded in the server log with the reason", any("scan.tiff" in (x[0] or "") for x in rows), rows)
            check("No JavaScript errors", not errs, errs)
            await br.close()
    finally: sv.terminate(); fk.terminate()
    print(f"{sum(res)}/{len(res)} checks passed"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
