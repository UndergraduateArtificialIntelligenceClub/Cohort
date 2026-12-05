// Runs at the end of `npm run build`. The Content-Security-Policy in vercel.json only lets an inline
// <script> run if its exact text's SHA-256 is listed in script-src. Change the theme script in index.html without
// updating that hash and production would silently skip it (dark mode would flash light on every load). This
// fails the build instead, and prints the hash to paste into vercel.json.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const csp = vercel.headers
  .flatMap((rule) => rule.headers)
  .find((h) => h.key.toLowerCase() === "content-security-policy").value;
const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";

let ok = true;
// Inline scripts only: ones with src= are files from our own site, which 'self' already allows
for (const [, body] of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
  const hash = `'sha256-${createHash("sha256").update(body).digest("base64")}'`;
  if (!scriptSrc.includes(hash)) {
    console.error(`An inline <script> in index.html isn't allowed by the Content-Security-Policy in vercel.json.`);
    console.error(`Put ${hash} in script-src there, in place of the old hash.`);
    ok = false;
  }
}
if (!ok) process.exit(1);
