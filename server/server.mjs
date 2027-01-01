/* FPL Signals server - one process that serves the app, mirrors the
   FPL Core Insights dataset, builds the private feeds, and caches news
   and odds. Node 24, no npm dependencies.

   ENV: PORT (8090), STATE_DIR (./state), ODDS_API_KEY, FPL_LEAGUE_ID,
   FPL_TEAM_ID. GET and HEAD only; anything else is 405.

   Routes:
     /                      the app (repo root static files, no-cache)
     /data/insights/<path>  mirrored dataset files
     /data/feeds/*.json     locally built actuals.json / rivals.json
     /api/status            everything the header chip and footer need, with late
     /api/health            200 while the scheduler runs, else 503; late feeds
     /api/news              merged sanitised items + per-source status
     /api/player-news       ?ids=1,2  Google News per player, tagged
     /api/flags             FPL flag changes per player (the one flag log)
     /api/odds              odds-api.io cache, { state:"nokey" } without a key
     /api/tv                TV channels per match, pushed weekly from Andy's PC
                            (scripts/fetch-tv.mjs), { state:"none" } until then
     /img/tv/<abbr>.png     broadcaster logos, fetched once and cached */

import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { readFile, stat, mkdir, writeFile, rename } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname, resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "./lib/config.mjs";
import { log } from "./lib/util.mjs";
import { pngHalf } from "./lib/png.mjs";
import { initDataset, pollDataset, datasetStatus, datasetGW, currentDir } from "./lib/dataset.mjs";
import { fetchBootstrap, fetchLive, nearDeadline, withinHoursOfDeadline, anyFixtureLive, priceFetchDue, fplStatus, fplPlayersPayload, fplWeekPayload, currentGw } from "./lib/fpl.mjs";
import { buildField, buildRankBands, recordPrices, fieldStatus } from "./lib/field.mjs";
import { refreshNews, newsPayload, newsStatus, playerNews } from "./lib/news.mjs";
import { initOdds, refreshOdds, oddsPayload, oddsStatus } from "./lib/odds.mjs";
import { buildFeeds, feedsStatus, FEEDS_DIR, SNAP_DIR } from "./lib/feeds.mjs";
import { snapshotTick, snapshotStatus } from "./lib/snapshot.mjs";
import { finalRowsFile } from "./lib/trim.mjs";
import { handleMcp, mcpAllowed, scoutModel } from "./lib/scout-mcp.mjs";
import { ask as scoutAsk, history as scoutHistory, newThread as scoutNew, ready as scoutReady } from "./lib/scout-ask.mjs";
import { recordInjuries, flagsPayload } from "./lib/scout-news.mjs";
import { lateFeeds, serverHealth } from "./lib/health.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/* ---------------- content types and static serving ---------------- */

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".csv": "text/csv; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8"
};

/* S9 (audit, 22 Nov 2026): security headers on every response. The policy
   allows only this server (the LP solver is served from here), Google Fonts and the
   Premier League's images; the app's inline handlers need 'unsafe-inline'. */
const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
};
function send(res, method, status, headers, body) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(method === "HEAD" ? undefined : body);
}

function sendJson(res, method, status, obj, extra = {}) {
  let body = Buffer.from(JSON.stringify(obj));
  const head = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache", ...extra };
  /* S10 (audit): the API's JSON went out uncompressed (the player list is
     217 KB, the news 102 KB); compress it when the browser accepts gzip */
  const req = res.req;
  if (body.length > 1024 && /\bgzip\b/.test((req && req.headers["accept-encoding"]) || "")) {
    body = gzipSync(body, { level: 6 });
    head["Content-Encoding"] = "gzip";
    head["Vary"] = "Accept-Encoding";
  }
  head["Content-Length"] = body.length;
  send(res, method, status, head, body);
}

/* Decode and reject anything that could escape a base directory. */
function safeJoin(base, rawPath) {
  let p;
  try { p = decodeURIComponent(rawPath); } catch { return null; }
  if (p.includes("\0") || p.includes("\\")) return null;
  const segs = p.split("/").filter(Boolean);
  if (segs.some(s => s === "." || s === "..")) return null;
  const full = resolve(base, segs.join("/"));
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}

async function serveFile(res, method, fullPath, extraHeaders = {}) {
  let body, s;
  try {
    s = await stat(fullPath);
    if (!s.isFile()) throw new Error("not a file");
    body = await readFile(fullPath);
  } catch {
    sendJson(res, method, 404, { error: "not found" });
    return;
  }
  const ext = extname(fullPath).toLowerCase();
  const type = TYPES[ext] || "application/octet-stream";
  /* the service worker handles caching; HTML and JS stay no-cache so a
     deploy is picked up on the next online load */
  const cache = (ext === ".html" || ext === ".js" || ext === ".mjs")
    ? "no-cache" : "public, max-age=300";
  /* F81 (bundle 9, 13 Oct 2026): "no-cache" now costs a 304 instead of a
     full download (ETag from size and modified time), and text goes out
     gzipped (the app's scripts ~4x smaller, the dataset CSVs more). */
  const req = res.req;
  const etag = `W/"${s.size.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`;
  const head = { "Content-Type": type, "Cache-Control": cache, "ETag": etag, ...extraHeaders };
  if (req && req.headers["if-none-match"] === etag) { send(res, method, 304, head); return; }
  let out = body;
  if (s.size > 1024 && /^(text\/|application\/(json|javascript|manifest))/.test(type)
      && /\bgzip\b/.test((req && req.headers["accept-encoding"]) || "")) {
    out = gzipFor(fullPath, s, body);
    head["Content-Encoding"] = "gzip";
    head["Vary"] = "Accept-Encoding";
  }
  head["Content-Length"] = out.length;
  send(res, method, 200, head, out);
}
/* compressed copies, kept until the file changes */
const _gz = new Map();
function gzipFor(path, st, body) {
  const hit = _gz.get(path);
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.buf;
  const buf = gzipSync(body, { level: 6 });
  _gz.set(path, { size: st.size, mtime: st.mtimeMs, buf });
  return buf;
}

/* ---------------- request handling ---------------- */

/* The Scout (12 Nov 2026): the request body, capped */
function readBody(req, max = 64 * 1024) {
  return new Promise((ok, bad) => {
    const parts = []; let n = 0;
    req.on("data", c => { n += c.length; if (n > max) { bad(new Error("too long")); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts).toString("utf8")));
    req.on("error", bad);
  });
}
/* the pop-up's own requests: same origin, and the header a cross-site form cannot send */
function sameOrigin(req) {
  if (req.headers["x-scout"] !== "1") return false;
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === String(req.headers.host || ""); } catch { return false; }
}
async function handleScout(req, res, path) {
  const method = req.method;
  if (path === "/mcp") {
    if (method !== "POST" || !mcpAllowed(req)) { sendJson(res, "GET", 404, { error: "not found" }); return; }
    let msg; try { msg = JSON.parse(await readBody(req, 64 * 1024)); } catch { sendJson(res, "GET", 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON." } }); return; }
    const out = await handleMcp(msg, log);
    if (out === null) { send(res, "GET", 202, { "Content-Length": 0 }); return; }
    sendJson(res, "GET", 200, out, { "Cache-Control": "no-store" });
    return;
  }
  if (!sameOrigin(req)) { sendJson(res, "GET", 403, { ok: false, error: "Not from this page." }); return; }
  if (path === "/api/scout/ask" && method === "POST") {
    let body; try { body = JSON.parse(await readBody(req, 96 * 1024)); } catch { sendJson(res, "GET", 400, { ok: false, error: "Not JSON." }); return; }
    sendJson(res, "GET", 200, await scoutAsk(body && typeof body === "object" ? body : {}, log), { "Cache-Control": "no-store" });
    return;
  }
  if (path === "/api/scout/new" && method === "POST") { sendJson(res, "GET", 200, await scoutNew(), { "Cache-Control": "no-store" }); return; }
  if (path === "/api/scout/history" && method === "GET") { sendJson(res, "GET", 200, await scoutHistory(), { "Cache-Control": "no-store" }); return; }
  if (path === "/api/scout/status" && method === "GET") { sendJson(res, "GET", 200, { ok: true, connected: scoutReady() }, { "Cache-Control": "no-store" }); return; }
  sendJson(res, "GET", 404, { error: "not found" });
}

async function handle(req, res) {
  const method = req.method;
  const scoutPath = new URL(req.url, "http://localhost").pathname;
  if (scoutPath === "/mcp" || scoutPath.startsWith("/api/scout/")) {
    try { await handleScout(req, res, scoutPath); }
    catch (e) { sendJson(res, "GET", 500, { ok: false, error: "server error" }); log("scout", "error " + e.message); }
    return;
  }
  if (method !== "GET" && method !== "HEAD") {
    sendJson(res, "GET", 405, { error: "method not allowed" }, { Allow: "GET, HEAD" });
    return;
  }
  const u = new URL(req.url, "http://localhost");
  const path = u.pathname;

  try {
    if (path === "/api/status") {
      const st = await statusNow();
      st.late = lateFeeds(st, Date.now(), { feedsOn: CONFIG.FEEDS_POLL_MS > 0 });
      sendJson(res, method, 200, st);
      return;
    }
    /* 1 Jan 2027: the server's own health. 200 while the scheduler runs,
       503 when it has stopped (Docker's health check and the watchdog read
       the code); late lists each outside feed that is late, for the morning
       alert in Jeevs. Names, times and reasons only. */
    if (path === "/api/health") {
      const h = serverHealth({ lastTick, startedAt, held: schedulerHeld });
      const late = lateFeeds(await statusNow(), Date.now(), { feedsOn: CONFIG.FEEDS_POLL_MS > 0 });
      sendJson(res, method, h.ok ? 200 : 503, { ...h, version: appVersion(), late }, { "Cache-Control": "no-store" });
      return;
    }
    if (path === "/api/news") { sendJson(res, method, 200, newsPayload()); return; }
    if (path === "/api/player-news") {
      sendJson(res, method, 200, await playerNews(u.searchParams.get("names"), u.searchParams.get("ids")));
      return;
    }
    if (path === "/api/flags") { sendJson(res, method, 200, await flagsPayload()); return; }
    if (path === "/api/odds") { sendJson(res, method, 200, oddsPayload()); return; }
    if (path === "/api/fpl-players") { sendJson(res, method, 200, await fplPlayersPayload()); return; }
    { const wk = /^\/api\/fpl-week\/(\d{1,2})$/.exec(path); if (wk) { sendJson(res, method, 200, await fplWeekPayload(wk[1])); return; } }
    /* TV channels (12 Nov 2026): the Premier League lists them by the
       caller's country and the server is in the Netherlands, so Andy's PC
       fetches the Irish listings weekly and pushes them into STATE_DIR */
    if (path === "/api/tv") {
      const full = join(CONFIG.STATE_DIR, "tv.json");
      let have = false;
      try { have = (await stat(full)).isFile(); } catch { /* not pushed yet */ }
      if (!have) { sendJson(res, method, 200, { state: "none", matches: [] }); return; }
      await serveFile(res, method, full, { "Cache-Control": "no-cache" });
      return;
    }
    const tvl = /^\/img\/tv\/([a-z0-9]{2,12})\.png$/.exec(path);
    if (tvl) {
      const dir = join(CONFIG.STATE_DIR, "img", "tv"), full = join(dir, tvl[1] + ".png");
      let have = false;
      try { have = (await stat(full)).isFile(); } catch { /* not cached yet */ }
      if (!have) {
        try {
          const r = await fetch(`https://resources.premierleague.com/premierleague25/broadcasters/large/${tvl[1]}@x2.png`, { signal: AbortSignal.timeout(8000) });
          if (!r.ok) { sendJson(res, method, 404, { error: "not found" }); return; }
          await mkdir(dir, { recursive: true });
          await writeFile(full + ".tmp", Buffer.from(await r.arrayBuffer()));
          await rename(full + ".tmp", full);
        } catch { sendJson(res, method, 502, { error: "image source unavailable" }); return; }
      }
      await serveFile(res, method, full, { "Cache-Control": "public, max-age=604800" });
      return;
    }

    if (path.startsWith("/data/insights/")) {
      const full = safeJoin(currentDir(), path.slice("/data/insights/".length));
      if (!full) { sendJson(res, method, 400, { error: "bad path" }); return; }
      const ds = datasetStatus();
      /* F79: a finished season's playerstats.csv goes out as each player's
         final row only (the only row the app reads) */
      const rel = path.slice("/data/insights/".length);
      let file = full;
      /* SERVE_FULL_LAST=1 sends the whole file (old-versus-new tests: the
         old app read every row) */
      if (process.env.SERVE_FULL_LAST !== "1" && ds.season && /^\d{4}-\d{4}\/playerstats\.csv$/.test(rel) && !rel.startsWith(ds.season + "/")) {
        try { file = await finalRowsFile(full); } catch { file = full; }
      }
      await serveFile(res, method, file, {
        "X-Source-Time": ds.committedAt || "",
        "X-Fetched-At": ds.fetchedAt || ""
      });
      return;
    }

    /* F107 (bundle 8, 13 Oct 2026): club badges and player photos are fetched
       from the Premier League once, kept in STATE_DIR/img and served from
       here, instead of 20+ hot-linked images per visit. A missing image is a
       404 and the page falls back to its shirt drawing as before. */
    const im = /^\/img\/(badge|player|shirt|shirtgk)\/(\d{1,7})\.png$/.exec(path);
    if (im) {
      /* 21 Nov 2026: current photos (premierleague25) cached apart from the old set */
      const dir = join(CONFIG.STATE_DIR, "img", im[1] === "player" ? "player25" : im[1]);
      const full = join(dir, im[2] + ".png");
      let have = false;
      try { have = (await stat(full)).isFile(); } catch { /* not cached yet */ }
      if (!have) {
        /* 21 Nov 2026: FPL's own kit pictures for the Planner (shirt_<club>, keepers _1) */
        const url = im[1] === "badge"
          ? `https://resources.premierleague.com/premierleague/badges/50/t${im[2]}.png`
          : im[1] === "player"
            ? `https://resources.premierleague.com/premierleague25/photos/players/110x140/${im[2]}.png`
            : `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${im[2]}${im[1] === "shirtgk" ? "_1" : ""}-220.png`;
        try {
          let r = await fetch(url, { signal: AbortSignal.timeout(8000) });
          if (!r.ok && im[1] === "player") r = await fetch(`https://resources.premierleague.com/premierleague/photos/players/110x140/p${im[2]}.png`, { signal: AbortSignal.timeout(8000) });
          if (!r.ok) { sendJson(res, method, 404, { error: "not found" }); return; }
          await mkdir(dir, { recursive: true });
          await writeFile(full + ".tmp", Buffer.from(await r.arrayBuffer()));
          await rename(full + ".tmp", full);
        } catch { sendJson(res, method, 502, { error: "image source unavailable" }); return; }
      }
      /* audit follow-up (22 Nov 2026): ?w=110 serves a half-size photo for the
         small faces (about a quarter of the bytes), made once and kept */
      if (im[1] === "player" && u.searchParams.get("w") === "110") {
        const sdir = join(CONFIG.STATE_DIR, "img", "player25-110"), small = join(sdir, im[2] + ".png");
        let ok = false;
        try { ok = (await stat(small)).isFile(); } catch { /* not made yet */ }
        if (!ok) {
          try {
            const half = pngHalf(await readFile(full), 200); /* an old 110px photo is already small */
            if (half) { await mkdir(sdir, { recursive: true }); await writeFile(small + ".tmp", half); await rename(small + ".tmp", small); ok = true; }
          } catch { /* fall back to the full photo */ }
        }
        if (ok) { await serveFile(res, method, small, { "Cache-Control": "public, max-age=604800" }); return; }
      }
      await serveFile(res, method, full, { "Cache-Control": "public, max-age=604800" });
      return;
    }

    if (path.startsWith("/data/feeds/")) {
      const name = path.slice("/data/feeds/".length);
      /* predictions.json (live pre-deadline snapshots) and backtest.json (the
         labelled GW1-6 backtest series) live in the snapshot dir */
      if (!/^(actuals|rivals|predictions|backtest|neighbours|field|rankbands|pricelog|dc-doubles)\.json$/.test(name)) { sendJson(res, method, 404, { error: "not found" }); return; }
      const full = join(/^(predictions|backtest)/.test(name) ? SNAP_DIR() : FEEDS_DIR(), name);
      let mtime = "";
      try { mtime = (await stat(full)).mtime.toISOString(); } catch { /* 404s below */ }
      await serveFile(res, method, full, {
        "X-Source-Time": mtime,
        "X-Fetched-At": mtime,
        "Cache-Control": "no-cache"
      });
      return;
    }

    /* static app shell: only files sitting in the repo root */
    const name = path === "/" ? "index.html" : path.slice(1);
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) {
      sendJson(res, method, 404, { error: "not found" });
      return;
    }
    const ext = extname(name).toLowerCase();
    /* S9 (audit): the repo's README files are not part of the app */
    if (!TYPES[ext] || ext === ".md") { sendJson(res, method, 404, { error: "not found" }); return; }
    await serveFile(res, method, join(REPO_ROOT, name));
  } catch (e) {
    sendJson(res, method, 500, { error: "server error" });
    log("http", "error " + e.message);
  }
}

/* everything /api/status serves, also read by /api/health */
async function statusNow() {
  const ds = datasetStatus();
  ds.gw = await datasetGW();
  return {
    now: new Date().toISOString(),
    dataset: ds,
    fpl: fplStatus(),
    feeds: await feedsStatus(),
    news: newsStatus(),
    odds: oddsStatus(),
    snapshots: snapshotStatus(),
    field: fieldStatus(),
    tv: await tvStatus()
  };
}
let _ver = null;
function appVersion() {
  if (_ver == null) { try { _ver = (/APP_VERSION="([0-9.]+)"/.exec(readFileSync(join(REPO_ROOT, "app-core.js"), "utf8")) || [])[1] || ""; } catch { _ver = ""; } }
  return _ver;
}

/* when the weekly TV push last arrived, for the Status page */
async function tvStatus() {
  try {
    const t = JSON.parse(await readFile(join(CONFIG.STATE_DIR, "tv.json"), "utf8"));
    return { fetchedAt: t.fetchedAt || null, country: t.country || "", from: t.from || null, to: t.to || null,
      matches: (t.matches || []).length, withChannels: (t.matches || []).filter(m => (m.channels || []).length).length };
  } catch { return { fetchedAt: null, matches: 0 }; }
}

/* ---------------- scheduler ---------------- */
/* One 60-second tick decides what is due. Each job keeps an in-flight
   flag so a slow run is never overlapped by the next one. */

const jobs = {};
/* the health check's view of the scheduler (1 Jan 2027) */
const startedAt = Date.now();
let lastTick = null, schedulerHeld = false;
function job(name, fn) { jobs[name] = { fn, due: 0, busy: false }; }

job("dataset", pollDataset);
job("fpl", async () => { await fetchBootstrap(); await recordPrices().catch(() => {}); });
job("news", refreshNews);
job("odds", refreshOdds);
job("feeds", buildFeeds);
/* This Week batch 1 (22 Nov 2026): the field sample (near you and the top
   10k: ownership, effective ownership, captains, chips, transfers, averages)
   replaces the old neighbours job and still writes neighbours.json; rank
   bands give the points needed for each overall-rank milestone. */
job("field", () => buildField(currentGw()));
job("rankbands", () => buildRankBands(currentGw()));
/* The Scout: every change to a player's FPL injury note, so "how long has he
   been out" has an answer (FPL keeps only the latest note) */
job("injuries", async () => { const d = await fplPlayersPayload(); const n = await recordInjuries(d && d.players); if (n) log("scout", `injury log: ${n} changes`); });

async function runJob(name, nextMs) {
  const j = jobs[name];
  if (j.busy) return;
  j.busy = true;
  j.due = Date.now() + nextMs;
  try { await j.fn(); } catch (e) { log(name, "error " + e.message); }
  j.busy = false;
}

async function tick() {
  const now = Date.now();
  lastTick = now;
  if (jobs.dataset.due <= now) runJob("dataset", CONFIG.DATASET_POLL_MS);
  const fplEvery = nearDeadline() ? CONFIG.FPL_POLL_NEAR_MS : CONFIG.FPL_POLL_MS;
  if (jobs.fpl.due <= now || priceFetchDue()) runJob("fpl", fplEvery);
  if (jobs.news.due <= now) runJob("news", CONFIG.NEWS_POLL_MS);
  if (CONFIG.ODDS_API_KEY && jobs.odds.due <= now)
    runJob("odds", withinHoursOfDeadline(48) ? Math.min(CONFIG.ODDS_POLL_MS, 3600000) : CONFIG.ODDS_POLL_MS);
  if (CONFIG.FEEDS_POLL_MS > 0 && jobs.feeds.due <= now) runJob("feeds", CONFIG.FEEDS_POLL_MS);
  /* once an hour it checks; it only fetches when the gameweek has moved on */
  if (CONFIG.FEEDS_POLL_MS > 0 && jobs.field.due <= now && currentGw()) runJob("field", 3600000);
  if (CONFIG.FEEDS_POLL_MS > 0 && jobs.rankbands.due <= now && currentGw()) runJob("rankbands", 3600000);
  if (jobs.injuries.due <= now) runJob("injuries", 15 * 60000);
  if (await anyFixtureLive().catch(() => false)) {
    if (!jobs.live) job("live", fetchLive);
    if (jobs.live.due <= now) runJob("live", CONFIG.FPL_LIVE_MS);
  }
  snapshotTick();
}

/* ---------------- boot ---------------- */

async function main() {
  await mkdir(CONFIG.STATE_DIR, { recursive: true });
  await initDataset();
  await initOdds();

  const server = createServer(handle);
  server.listen(CONFIG.PORT, () => {
    log("server", `listening on ${CONFIG.PORT}, state ${CONFIG.STATE_DIR}`);
  });

  /* jittered start so a fleet of restarts does not hit upstreams in step */
  const jitter = Math.floor(Math.random() * Math.max(CONFIG.JITTER_MS, 1));
  /* A test run sets SIGNALS_TICK_MS to hold the scheduler still. That must
     include the start-up pass too, or a new upstream commit can be pulled into
     the state dir mid-test (seen 12 Oct 2026). */
  const frozen = CONFIG.TICK_MS >= 3600000;
  /* A state dir holding a .frozen file is a test fixture: no server, however
     started, may refresh it. On 12 Nov 2026 a server started on the shared
     test state without SIGNALS_TICK_MS replaced its dataset, bootstrap and
     feeds with live data, and test_rules began failing on unchanged code. */
  if (existsSync(join(CONFIG.STATE_DIR, ".frozen"))) {
    log("server", "state dir is marked .frozen: no upstream fetches");
    schedulerHeld = true;
    return;
  }
  if (frozen) schedulerHeld = true;
  setTimeout(() => {
    if (!frozen) tick();
    setInterval(tick, CONFIG.TICK_MS);
  }, jitter);
  /* The Scout: build the warm model once the server is up, so the first
     question is not kept waiting (only where The Scout is switched on) */
  if (!frozen && process.env.FPL_SCOUT_MCP_TOKEN) setTimeout(() => scoutModel(log).ready().catch(e => log("scout", "model " + e.message)), 90000);
}

main().catch(e => { console.error(e); process.exit(1); });
