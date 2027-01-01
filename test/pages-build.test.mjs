import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const expectedBase = process.env.EXPECTED_BASE_PATH || "/monarch/";
const [html, manifest, registerWorker] = await Promise.all([
  readFile(new URL("../dist/index.html", import.meta.url), "utf8"),
  readFile(new URL("../dist/manifest.webmanifest", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../dist/registerSW.js", import.meta.url), "utf8"),
]);

assert.ok(html.includes(`href="${expectedBase}icon-180.png"`), "apple icon must use the Pages base path");
assert.ok(html.includes(`src="${expectedBase}assets/`), "entry script must use the Pages base path");
assert.equal(manifest.start_url, "./", "PWA start URL must be relative to the deployed manifest");
assert.equal(manifest.scope, "./", "PWA scope must be relative to the deployed manifest");
assert.ok(
  manifest.icons.every(({ src }) => !src.startsWith("/")),
  "PWA icons must resolve relative to the deployed manifest",
);
assert.ok(registerWorker.includes(`'${expectedBase}sw.js'`), "service worker must use the Pages base path");
assert.ok(registerWorker.includes(`scope: '${expectedBase}'`), "service worker scope must use the Pages base path");

const [worker, pushWorker] = await Promise.all([
  readFile(new URL("../dist/sw.js",import.meta.url),"utf8"),
  readFile(new URL("../dist/push-sw.js",import.meta.url),"utf8"),
]);
assert.ok(worker.includes("push-sw.js"),"generated service worker imports background push handler");
assert.ok(pushWorker.includes('addEventListener("push"'),"push event handler shipped");
assert.ok(pushWorker.includes("showNotification"),"visible alert handler shipped");
console.log(`Pages build paths and push handler verified for ${expectedBase}`);
