/* Is the installed app the one this source makes? Needs nothing but Node:  node check-source.js */
import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
export const fingerprint = (files) => { const h = createHash("sha256"); for (const f of files) h.update(f + "\n").update(fs.readFileSync(f)); return h.digest("hex"); };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const i = JSON.parse(fs.readFileSync("public/build-info.json", "utf8"));
    const missing = i.files.filter((f) => !fs.existsSync(f));
    const src = !missing.length && fingerprint(i.files) === i.source, app = fingerprint(["public/app.html"]) === i.built;
    console.log(`Version ${i.version}`);
    console.log(missing.length ? `PROBLEM: source files are missing: ${missing.join(", ")}` : src ? "Source: complete, and the same as the app was built from." : "PROBLEM: the source has changed since the app was built. Run: npm run build");
    console.log(app ? "App: unchanged since it was built." : "PROBLEM: public/app.html is not the file this source made.");
    process.exitCode = src && app ? 0 : 1;
  } catch (e) { console.log("PROBLEM: " + e.message); process.exitCode = 1; }
}
