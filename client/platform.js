/* Connects the studio to the EBG company server.
   The studio was written against a small platform interface (window.claude.use("sample"|"downloads")).
   This file provides that same interface, backed by the company server, so the editor, agent logic,
   brand detection, rendering and quality checks run unchanged. AI requests go to /api/ai/* where the
   server holds the company API keys; nothing is generated in the browser and nothing is simulated. */

const HEADERS = { "content-type": "application/json", "x-studio": "1" };
let signedOutShown = false;

export async function api(method, url, body, signal) {
  let r;
  try { r = await fetch(url, { method, headers: HEADERS, body: body === undefined ? undefined : JSON.stringify(body), signal, credentials: "same-origin" }); }
  catch (e) {
    if (signal && signal.aborted) throw { code: "cancelled", message: "Stopped." };
    throw { code: "offline", message: "The studio server can't be reached. Check your connection and try again." };
  }
  let j = {};
  try { j = await r.json(); } catch (_) {}
  if (r.status === 401) { showSignedOut(); throw { code: "session_expired", message: "Your sign-in has expired. Sign in again to continue." }; }
  if (!r.ok) throw { code: j.code || "server_error", message: j.message || `The server answered with an error (${r.status}).`, status: r.status, detail: j.detail, categories: j.categories, retryAfterMs: j.retryAfterMs };
  return j;
}

function showSignedOut() {
  if (signedOutShown) return; signedOutShown = true;
  const d = document.createElement("div");
  d.className = "signedout";
  d.setAttribute("role", "alert");
  const t = document.createElement("span"); t.textContent = "You've been signed out. Your unsaved changes on this screen are still here.";
  const a = document.createElement("a"); a.href = "/login?next=/"; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Sign in again (opens a new tab)";
  const b = document.createElement("button"); b.textContent = "Done — retry"; b.onclick = () => { signedOutShown = false; d.remove(); };
  d.append(t, a, b); document.body.append(d);
}

/* ---------- who is signed in, and what the server can do ---------- */
let statusP = null, meP = null;
export const serverStatus = (force) => { if (!statusP || force) statusP = api("GET", "/api/status").catch(() => null); return statusP; };
export const currentUser = () => { if (!meP) meP = api("GET", "/api/me").then((r) => r.user, () => null); return meP; };
export async function aiOffReason() {
  const st = await serverStatus();
  if (!st) return "The studio server can't be reached right now. Reload the page to try again.";
  return st.ai.text.reason || "AI isn't available right now.";
}
export async function signOut() { try { await api("POST", "/api/auth/logout"); } catch (_) {} location.href = "/login"; }

/* ---------- helpers ---------- */
export const blobToDataURL = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
export function dataURLToFile(data, name) {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(data);
  const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new File([u], name, { type: m[1] });
}
export function parseJSONReply(text, truncated) {
  let s = String(text || "").trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s); if (fence) s = fence[1].trim();
  try { return JSON.parse(s); } catch (_) {}
  const starts = [s.indexOf("{"), s.indexOf("[")].filter((i) => i >= 0);
  if (starts.length) {
    const i = Math.min(...starts), close = s[i] === "{" ? "}" : "]";
    const j = s.lastIndexOf(close);
    if (j > i) { try { return JSON.parse(s.slice(i, j + 1)); } catch (_) {} }
  }
  throw { code: truncated ? "prompt_too_large" : "invalid_json", message: truncated ? "The AI's answer was cut off because it was too long. Try a shorter brief." : "The AI's reply wasn't valid design data. Please try again." };
}

import { prepareAiImage } from "./aiimage.js";
/* ---------- "sample": the AI text call ---------- */
function makeSample(ai) {
  const sample = async (input, opts = {}) => {
    const labels = opts.imageLabels || [];
    /* every image gets an AI-safe copy (format, size, compression); errors name the exact image */
    const images = opts.images && opts.images.length ? await Promise.all(opts.images.map((b, i) => prepareAiImage(b, labels[i] || `attached image ${i + 1}`))) : [];
    if (opts.onText) opts.onText({ text: "", delta: "" });
    const r = await api("POST", "/api/ai/text", { input, images, imageLabels: labels.slice(0, images.length), tier: opts.modelTier || "default" }, opts.signal);
    if (opts.onText) opts.onText({ text: r.text, delta: r.text });
    return { text: r.text, truncated: !!r.truncated, provider: r.provider, model: r.model };
  };
  sample.json = async (input, opts) => { const r = await sample(input, opts); return parseJSONReply(r.text, r.truncated); };
  sample.limits = async () => ({ maxPromptBytes: 400000, images: { maxCount: ai.maxImagesIn || 4, maxInputBytes: 8e6, mediaTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"] } });
  return sample;
}

/* ---------- "downloads": ordinary browser downloads ---------- */
const downloads = {
  async save({ filename, data }) {
    const blob = typeof data === "string" ? new Blob([data], { type: /\.svg$/i.test(filename) ? "image/svg+xml" : "text/plain" }) : data;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.rel = "noopener";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    return { status: "saved" };
  },
};

if (!window.claude) {
  window.claude = {
    use(name) {
      if (name === "sample") return serverStatus().then((st) => (st && st.ai.text.ready ? makeSample(st.ai) : null));
      if (name === "downloads") return Promise.resolve(downloads);
      return Promise.resolve(null);
    },
  };
}
