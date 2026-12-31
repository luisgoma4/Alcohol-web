// Packs site/ into one Worker, for places where wrangler cannot upload static assets
// (Claude cloud sessions: the proxy replaces the temporary key that upload uses).
//   node tools/build_worker.mjs && npx wrangler deploy -c .wrangler/packed/wrangler.json
// Everywhere else, plain `npx wrangler deploy` does the same job.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const files = {};
for (const name of readdirSync("site").filter((f) => !f.startsWith("_"))) {
  const type = TYPES[name.split(".").pop()];
  if (!type) throw new Error(`Unknown file type: ${name}`);
  const body = readFileSync(`site/${name}`, "utf8");
  files[`/${name}`] = { body, type: `${type}; charset=utf-8`, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"` };
}
const headers = Object.fromEntries(readFileSync("site/_headers", "utf8").split("\n")
  .filter((l) => /^\s+\S/.test(l)).map((l) => l.trim().split(/:\s(.*)/).slice(0, 2)));

const worker = `const files = ${JSON.stringify(files)};
const common = ${JSON.stringify(headers)};
export default {
  fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const url = new URL(request.url);
    // One https address: the browser keeps the user's data per domain
    if (url.protocol === "http:" || url.hostname.startsWith("www.")) {
      url.protocol = "https:";
      url.hostname = url.hostname.replace(/^www\\./, "");
      return Response.redirect(url.href, 301);
    }
    const { pathname } = url;
    const file = files[pathname === "/" ? "/index.html" : pathname];
    if (!file) return new Response("404", { status: 404, headers: common });
    const headers = { ...common, "content-type": file.type, etag: file.etag, "cache-control": "public, max-age=0, must-revalidate" };
    if ((request.headers.get("if-none-match") || "").includes(file.etag)) return new Response(null, { status: 304, headers });
    return new Response(request.method === "HEAD" ? null : file.body, { headers });
  },
};
`;
const { assets, ...config } = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\/\/.*$/gm, ""));
mkdirSync(".wrangler/packed", { recursive: true });
writeFileSync(".wrangler/packed/worker.js", worker);
writeFileSync(".wrangler/packed/wrangler.json", JSON.stringify({ ...config, main: "worker.js", workers_dev: false, preview_urls: false }));
