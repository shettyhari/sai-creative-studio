/* TEST ONLY — never used by the app.
   A local stand-in that speaks the same HTTP formats as the Anthropic Messages API, the OpenAI
   Chat Completions and Images APIs, and the Gemini generateContent API. The studio server is
   pointed at it with ANTHROPIC_BASE_URL / OPENAI_BASE_URL / GEMINI_BASE_URL during tests, so we can
   verify the exact requests the server sends and how it handles real response and error shapes.
   Text answers come from the same scripted design responses used by the Phase 5.1 test suite. */
import http from "node:http";
import fs from "node:fs";
import vm from "node:vm";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ctx = vm.createContext({ window: {}, JSON, Math, Date, String, Number, Array, Object, RegExp });
vm.runInContext(fs.readFileSync(path.join(here, "mock-design.js"), "utf8") + "\nthis.__design = __design;", ctx);

function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(t, d) { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); }
export function makePNG(w, h, at = null) { /* a soft two-colour studio-style gradient with a darker "subject" circle (at: {x,y,r} fractions) */
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3); row[0] = 0;
    for (let x = 0; x < w; x++) {
      const dx = x - w * (at ? at.x : 0.6), dy = y - h * (at ? at.y : 0.4), inC = dx * dx + dy * dy < (Math.min(w, h) * (at ? at.r : 0.22)) ** 2;
      const g = Math.round(200 - (y / h) * 90);
      row[1 + x * 3] = inC ? 40 : g; row[2 + x * 3] = inC ? 44 : g - 10; row[3 + x * 3] = inC ? 52 : g - 25;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

let badfix = false; /* reproduces a real failure: review says "fix" (41), the AI correction drops the photo and scores 24 */
let noslot = false; /* reproduces the Carlton failure: planner says "no visual" and the layout has no photo area */
function answer(prompt) {
  if (/Reply with exactly this JSON/.test(prompt)) return '{"ok":true}';
  if (noslot) {
    try {
      const o = ctx.__design(prompt);
      if (o && o.task) { o.visual = "none"; o.needsProductPhoto = false; }
      else if (o && Array.isArray(o.elements)) o.elements = o.elements.filter((e) => !(e.type === "photo-placeholder" || e.placeholder || e.type === "image"));
      return JSON.stringify(o);
    } catch (_) { return '{"reply":"plain prompt"}'; }
  }
  if (badfix && prompt.includes("\nINSTRUCTION: ")) {
    const o = ctx.__design(prompt);
    o.elements = o.elements.filter((e) => !(e.placeholder || e.type === "image" || e.type === "placeholder"));
    o.elements.unshift({ id: "hero", type: "image", asset: "hero-photo-that-does-not-exist", x: 0, y: 0, w: 1080, h: 700, fit: "cover" });
    return JSON.stringify(o);
  }
  try { return JSON.stringify(ctx.__design(prompt)); } catch (_) { return '{"reply":"plain prompt"}'; }
}

export function startFake(port = 0) {
  const log = [];
  let mode = "ok";
  let imgFiles = []; /* existing image files to return for the next image calls (regression tests reuse real generated assets) */
  let imgScript = []; /* scripted answers for the next image calls: "refuse" | "429" | "500" | "net" | "quota" | "badimage" | "ok" */
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__ref") { ctx.window.__refScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__bp") { ctx.window.__bpScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__img") { imgScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__imgfile") { imgFiles = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__orig") { ctx.window.__origScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__concept") { ctx.window.__conceptScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__subject") { ctx.window.__subjectScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__cmp") { ctx.window.__cmpScript = JSON.parse(raw.toString()); res.end("{}"); return; }
    if (url.pathname === "/__mode") { mode = JSON.parse(raw.toString()).mode; badfix = mode === "badfix"; noslot = mode === "noslot"; if (noslot) mode = "ok"; if (badfix) { mode = "ok"; ctx.window.__reviewScript = [{ score: 41, verdict: "fix", critical: ["Hierarchy is weak"], minor: [], fixInstruction: "Make it more editorial with a visible hero image." }, { score: 24, verdict: "fix", critical: ["Dark bars overpower the layout"], minor: [], fixInstruction: "Remove the bars." }]; } res.end("{}"); return; }
    if (url.pathname === "/__log") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(log.map((e) => ({ tags: ["REFERENCE DESIGN BLUEPRINT", "REFERENCE COMPARISON", "REFERENCE LAYOUT ANALYSIS", "SUBJECT LOCATION", "COMPOSITION FOR THIS LAYOUT", "SAFE VISUAL CONCEPT", "VISUAL LIBRARY PICK", "VISUAL STANDARDS", "VISUAL CONCEPT. ", "RESERVED COPY AREAS", "ORIGINALITY CHECK", "ORIGINALITY (mandatory)", "ORIGINALITY CORRECTION", "REFERENCE IMAGE ATTACHED"].filter((t) => JSON.stringify(e.body || "").includes(t) || JSON.stringify(e.multipart || "").includes(t)), imgs: e.imgs, path: e.path, model: e.body && e.body.model, size: (e.body && e.body.size) || (e.multipart && e.multipart.size), refs: e.multipart ? e.multipart.images : 0, scripted: e.scripted || null, prompt: e.path.startsWith("/v1/images") ? String((e.body && e.body.prompt) || (e.multipart && e.multipart.prompt) || "") : "",  images: e.body && e.body.messages ? JSON.stringify(e.body.messages).split('"type":"image"').length - 1 : 0 })))); return; }
    const isJSON = String(req.headers["content-type"] || "").includes("json");
    const body = isJSON && raw.length ? JSON.parse(raw.toString()) : null;
    const entry = { path: url.pathname, headers: req.headers, body, bytes: raw.length };
    if (!isJSON) { const t = raw.toString("latin1"); entry.multipart = { images: (t.match(/name="image\[\]"/g) || []).length, size: (/name="size"\r\n\r\n([^\r]+)/.exec(t) || [])[1], prompt: (/name="prompt"\r\n\r\n([\s\S]*?)\r\n--/.exec(t) || [])[1] }; }
    /* every image the studio sent: real type (from bytes) and size — lets tests prove what would reach OpenAI */
    entry.imgs = [];
    const sniffB = (b) => b[0] === 0x89 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : b.toString("latin1", 0, 3) === "GIF" ? "image/gif" : "other";
    if (body) JSON.stringify(body).replace(/data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]+)/g, (_, mime, b64) => { const buf = Buffer.from(b64, "base64"); entry.imgs.push({ mime, real: sniffB(buf), bytes: buf.length }); return ""; });
    if (body && body.contents) JSON.stringify(body.contents).replace(/"mime_type":"([^"]+)","data":"([A-Za-z0-9+/=]+)"/g, (_, mime, b64) => { const buf = Buffer.from(b64, "base64"); entry.imgs.push({ mime, real: sniffB(buf), bytes: buf.length }); return ""; });
    if (!isJSON) { const parts = raw.toString("latin1").split(/\r\n--/); for (const pt of parts) { const mm = /name="image\[\]"[^\r]*\r\nContent-Type: ([^\r]+)\r\n\r\n/.exec(pt); if (mm) { const bin = Buffer.from(pt.slice(mm.index + mm[0].length), "latin1"); entry.imgs.push({ mime: mm[1], real: sniffB(bin), bytes: bin.length }); } } }
    log.push(entry);
    const send = (s, o) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (mode === "401") return send(401, { error: { type: "authentication_error", message: "invalid x-api-key" } });
    if (mode === "quota") return send(429, { error: { code: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." } });
    if (mode === "500") return send(500, { error: { message: "boom" } });
    if (mode === "badimage" && entry.imgs.length) return send(400, { error: { code: "invalid_image", type: "invalid_request_error", param: null, message: "Invalid image file or mode for image 1, please check your image file." } });
    if (mode === "img500" && url.pathname.startsWith("/v1/images")) return send(500, { error: { message: "image backend down" } });
    if (mode === "slow") await new Promise((r) => setTimeout(r, 1500));
    if (url.pathname.startsWith("/v1/images") && imgScript.length) {
      const k = imgScript.shift(); entry.scripted = k;
      if (k === "refuse") return send(400, { error: { code: "moderation_blocked", type: "image_generation_user_error", param: null, message: "Your request was rejected by the safety system. If you believe this is an error, contact us at help.openai.com and include the request ID req_test123. safety_violations=[sexual]." } });
      if (k === "429") return send(429, { error: { code: "rate_limit_exceeded", type: "requests", message: "Rate limit reached for images per minute. Please try again in 2s." } });
      if (k === "500") return send(500, { error: { message: "image backend down" } });
      if (k === "quota") return send(429, { error: { code: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." } });
      if (k === "badimage") return send(400, { error: { code: "invalid_image", type: "invalid_request_error", param: null, message: "Invalid image file or mode for image 1, please check your image file." } });
      if (k === "net") { req.socket.destroy(); return; }
    }
    try {
      /* Gemini behaviours seen with real keys (test-only reproductions) */
      if (url.pathname === "/v1beta/models" && req.method === "GET") {
        const ids = ["gemini-2.5-flash", "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-pro-preview", "gemini-3.1-flash-image", "gemini-zero-image", "text-embedding-004", "imagen-4.0-generate-001"];
        return send(200, { models: ids.map((id) => ({ name: "models/" + id, displayName: id, supportedGenerationMethods: id.startsWith("imagen") ? ["predict"] : id.includes("embedding") ? ["embedContent"] : ["generateContent", "countTokens"] })) });
      }
      const gm = /^\/v1beta\/models\/([^:]+):/.exec(url.pathname);
      if (gm && gm[1] === "gemini-2.5-flash") return send(404, { error: { code: 404, status: "NOT_FOUND", message: "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use a newer model for the latest features and improvements." } });
      if (gm && gm[1] === "gemini-3.5-flash") return send(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.5-flash", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }] } });
      if (gm && gm[1] === "gemini-zero-image") return send(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-zero-image" } });
      if (gm && body && body.generationConfig && body.generationConfig.responseModalities && !/image/.test(gm[1])) return send(400, { error: { code: 400, status: "INVALID_ARGUMENT", message: body.generationConfig.imageConfig ? "Aspect ratio is not enabled for this model." : "Model does not support the requested response modalities: image" } });
      if (gm && gm[1] === "gemini-3.1-flash-image" && body.generationConfig.imageConfig) return send(400, { error: { code: 400, status: "INVALID_ARGUMENT", message: "Aspect ratio is not enabled for this model." } });
      if (gm && mode === "gem429once") { mode = "ok"; return send(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota, please check your plan and billing details.", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1s" }] } }); }
      if (url.pathname === "/v1/messages") {
        const last = body.messages[body.messages.length - 1];
        const text = typeof last.content === "string" ? last.content : last.content.filter((c) => c.type === "text").map((c) => c.text).join("");
        return send(200, { id: "msg_test", type: "message", role: "assistant", content: [{ type: "text", text: answer(text) }], stop_reason: "end_turn" });
      }
      if (url.pathname === "/v1/chat/completions") {
        const last = body.messages[body.messages.length - 1];
        const text = typeof last.content === "string" ? last.content : last.content.filter((c) => c.type === "text").map((c) => c.text).join("");
        return send(200, { choices: [{ index: 0, message: { role: "assistant", content: answer(text) }, finish_reason: "stop" }] });
      }
      let m = /^\/v1beta\/models\/([^:]+):generateContent$/.exec(url.pathname);
      if (m && body.generationConfig && body.generationConfig.responseModalities) {
        const r = ((body.generationConfig.imageConfig || {}).aspectRatio || "1:1").split(":").map(Number);
        const w = r[0] >= r[1] ? 1024 : Math.round(1024 * r[0] / r[1]), h = r[0] >= r[1] ? Math.round(1024 * r[1] / r[0]) : 1024;
        return send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: makePNG(w, h).toString("base64") } }] }, finishReason: "STOP" }] });
      }
      if (m) {
        const parts = body.contents[body.contents.length - 1].parts;
        return send(200, { candidates: [{ content: { role: "model", parts: [{ text: answer(parts.filter((p) => p.text).map((p) => p.text).join("")) }] }, finishReason: "STOP" }] });
      }
      if (url.pathname === "/v1/images/generations" || url.pathname === "/v1/images/edits") {
        /* a real, previously generated image: its subject is described by the test (/__subject), not re-drawn */
        if (imgFiles.length) { const f = imgFiles.length > 1 ? imgFiles.shift() : imgFiles[0]; entry.file = f; return send(200, { created: 1, output_format: "png", data: [{ b64_json: fs.readFileSync(f).toString("base64") }] }); }
        const size = (body && body.size) || entry.multipart.size || "1024x1024";
        const [w, h] = size.split("x").map(Number);
        /* like a cooperative image model: when the brief names a subject region, the subject is drawn inside it and the
           subject-location answer for this image reports it */
        const pr = body && body.prompt ? String(body.prompt) : (/name="prompt"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw.toString("utf8")) || [])[1] || ""; /* multipart text is UTF-8 */
        const m = /(?:fully inside|fully within|entirely inside) (\d+)[–-](\d+)% across (?:and|×) (\d+)[–-](\d+)% down/.exec(pr);
        let at = null;
        if (m) {
          const [x0, x1, y0, y1] = m.slice(1).map((v) => Number(v) / 100);
          const r = Math.max(0.05, Math.min((x1 - x0) * w, (y1 - y0) * h) / Math.min(w, h) * 0.38);
          at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r };
          const rw = r * Math.min(w, h) / w, rh = r * Math.min(w, h) / h;
          ctx.window.__subjectScript = { label: "round subject", box: { x: at.x - rw, y: at.y - rh, w: rw * 2, h: rh * 2 }, faces: false };
        }
        return send(200, { created: 1, output_format: "png", data: [{ b64_json: makePNG(w, h, at).toString("base64") }] });
      }
      send(404, { error: { message: "unknown path " + url.pathname } });
    } catch (e) { send(500, { error: { message: String(e && e.message || e) } }); }
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r({ server, log, port: server.address().port, setMode: (x) => { mode = x; } })));
}

if (process.argv[1] && process.argv[1].endsWith("fake-providers.js")) {
  const port = Number(process.argv[2] || 8099);
  startFake(port).then((f) => console.log("TEST-ONLY fake AI providers on port " + f.port));
}
