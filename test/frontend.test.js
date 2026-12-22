import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { mountFrontend } from "../server/frontend.js";

test("a rolling release never serves the SPA document for a missing asset", async (t) => {
  const dist = await mkdtemp(path.join(tmpdir(), "dataocean-static-"));
  t.after(() => rm(dist, { recursive: true }));
  await mkdir(path.join(dist, "assets/ui"), { recursive: true });
  await writeFile(path.join(dist, "index.html"), "<title>DataOcean</title>");
  await writeFile(path.join(dist, "assets/ui/current.js"), "export {}");
  const app = express();
  mountFrontend(app, dist);
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const get = (url, options) => fetch("http://127.0.0.1:" + server.address().port + url, options);
  for (const url of ["/", "/overview"]) {
    const page = await get(url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-cache");
    assert.equal(await page.text(), "<title>DataOcean</title>");
  }
  const js = await get("/assets/ui/current.js");
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type"), /javascript/);
  assert.equal(await js.text(), "export {}");
  for (const url of [
    "/assets/old.js",
    "/assets/ui/new.js?v=1",
    "/assets/ui/style.css",
    "/assets/missing",
    "/old.webp",
  ]) {
    const missing = await get(url);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(missing.headers.get("content-type"), /html/);
  }
  assert.equal((await get("/assets/ui/new.js", { method: "HEAD" })).status, 404);
  assert.equal((await get("/overview", { method: "POST" })).status, 404);
  assert.deepEqual(await (await get("/api/missing")).json(), { error: "Not found" });
});
