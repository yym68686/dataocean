import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function mountFrontend(app, dist = fileURLToPath(new URL("../dist/", import.meta.url))) {
  app.use(express.static(dist, { index: false, redirect: false }));
  app.get("*", (req, res, next) => {
    if (req.path === "/api" || req.path.startsWith("/api/")) return next();
    // A rolling deployment may route a chunk URL to the previous replica.
    // The edge treats a successful asset response as immutable for a year.
    if (req.path.startsWith("/assets/") || path.extname(req.path)) {
      return res.set("Cache-Control", "no-store").sendStatus(404);
    }
    res.set("Cache-Control", "no-cache").sendFile(path.join(dist, "index.html"));
  });
}
