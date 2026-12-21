import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { rules, update, dir, db, imagePath } from "./store.mjs";
import { Readable } from "node:stream";
import start from "./dist/server/server.js";
const pair = JSON.parse(readFileSync(dir + "/pair.json"));
let lastSync = 0;
const count = () => db.prepare("SELECT count(*) AS n FROM history").get().n;
function serve(host, port, mobile) {
  const origin = "http://" + host + ":" + port;
  const hosts = [host + ":" + port];
  if (!mobile) hosts.push("localhost:" + port);
  const server = createServer(async (req, res) => {
    try {
      if (
        !hosts.includes(req.headers.host) ||
        (req.headers.origin && !hosts.some((h) => req.headers.origin === "http://" + h)) ||
        (mobile &&
          (req.socket.remoteAddress !== pair.phone ||
            req.headers.authorization !== "Bearer " + pair.key))
      ) {
        res.writeHead(403).end();
        return;
      }
      const url = new URL(req.url, origin);
      res.setHeader("Cache-Control", "no-store");
      if (
        url.pathname === "/api" &&
        req.method === "POST" &&
        req.headers["content-type"] === "application/json"
      ) {
        let body = "";
        req.setEncoding("utf8");
        for await (const part of req) {
          body += part;
          if (body.length > 16000000) throw Error();
        }
        const input = JSON.parse(body);
        update(input);
        res.setHeader("Content-Type", "application/json");
        if (mobile) {
          lastSync = Date.now();
          const rows = db
            .prepare("SELECT rowid,data FROM events WHERE rowid>? ORDER BY rowid LIMIT 400")
            .all(input.cursor || 0);
          res.end(
            JSON.stringify({
              rules: rules(),
              events: rows.map((x) => JSON.parse(x.data)),
              cursor: rows.at(-1)?.rowid ?? input.cursor,
              more: rows.length === 400,
              total: count(),
              imagesSaved: true,
            }),
          );
        } else {
          const rows = db
            .prepare(
              "SELECT data FROM history WHERE instr(lower(json_remove(data,'$.avatar','$.image')),lower(?))>0 AND (?=0 OR json_extract(data,'$.matched') IS NOT NULL) AND (?=0 OR json_extract(data,'$.activeKey') IS NOT NULL) ORDER BY (json_extract(data,'$.activeKey') IS NOT NULL) DESC,time DESC,id LIMIT 100 OFFSET ?",
            )
            .all(input.q || "", +!!input.filtered, +!!input.activeOnly, input.offset || 0);
          res.end(
            JSON.stringify({
              rules: rules(),
              events: rows.map((x) => JSON.parse(x.data)),
              lastSync,
              total: count(),
            }),
          );
        }
        return;
      }
      if (mobile || req.method !== "GET") {
        res.writeHead(404).end();
        return;
      }
      if (url.pathname.startsWith("/images/")) {
        const image = imagePath(url.pathname.slice(8));
        if (!image || !existsSync(image)) {
          res.writeHead(404).end();
          return;
        }
        res.setHeader("Content-Type", "image/webp");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.end(readFileSync(image));
        return;
      }
      const path = fileURLToPath(new URL("./dist/client" + url.pathname, import.meta.url));
      if (/^\/assets\/[\w.-]+$/.test(url.pathname) && existsSync(path)) {
        res.setHeader(
          "Content-Type",
          path.endsWith(".css")
            ? "text/css"
            : path.endsWith(".svg")
              ? "image/svg+xml"
              : "application/javascript",
        );
        res.end(readFileSync(path));
        return;
      }
      const response = await start.fetch(new Request(url));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      Readable.fromWeb(response.body).pipe(res);
    } catch {
      res.writeHead(400).end();
    }
  });
  // At login this can start before Tailscale has assigned the Mac's address.
  server.on("error", (error) => {
    if (error.code !== "EADDRNOTAVAIL") throw error;
    setTimeout(() => server.listen(port, host), 5000);
  });
  server.listen(port, host);
}
serve("127.0.0.1", 3019, false);
serve(pair.host, 3018, true);
