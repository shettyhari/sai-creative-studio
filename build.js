/* Builds the browser app (client/*) into one file: public/app.html
   and records exactly which source it was built from: public/build-info.json . Check it any time with: npm run check */
import { build } from "esbuild";
import fs from "node:fs";
import { fingerprint } from "./check-source.js";
const out = await build({ entryPoints: ["client/app.jsx"], bundle: true, format: "iife", write: false, minify: true, target: "es2019", metafile: true,
  loader: { ".jsx": "jsx" }, jsxFactory: "React.createElement", jsxFragment: "React.Fragment" });
const js = out.outputFiles[0].text;
if (js.includes("</script")) throw new Error("bundle contains </script");
const html = fs.readFileSync("client/template.html", "utf8").replace("/*__APP__*/", () => js);
fs.mkdirSync("public", { recursive: true });
fs.writeFileSync("public/app.html", html);
fs.mkdirSync("public/vendor", { recursive: true });
fs.copyFileSync("node_modules/react/umd/react.production.min.js", "public/vendor/react.production.min.js");
fs.copyFileSync("node_modules/react-dom/umd/react-dom.production.min.js", "public/vendor/react-dom.production.min.js");
const files = [...Object.keys(out.metafile.inputs).map((f) => f.replace(/\\/g, "/")), "client/template.html", "build.js"].sort();
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
fs.writeFileSync("public/build-info.json", JSON.stringify({ app: "EBG AI Creative Studio", version, source: fingerprint(files), built: fingerprint(["public/app.html"]), files }, null, 1) + "\n");
console.log("Built public/app.html", (html.length / 1024).toFixed(0) + " KB, version " + version);
