/* FPL Signals server - gate. Run: node server/test_gate.mjs
   No network needed: a fixture state dir is built from scratch, a stub
   upstream (local http server) stands in for GitHub, the FPL API, the
   news feeds and odds-api.io, and the real server is started as
   a child process pointed at both. Prints PASS/FAIL per check and ends
   with "All checks passed." only when everything passed. */

import { createServer } from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { lateFeeds, serverHealth } from "./lib/health.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "server.mjs");
/* the season from the date, the app's rule: a season starts in August;
   the feeds name a season by the year it ends */
const SEASON_Y = (d => d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1)(new Date());
const SEASON = `${SEASON_Y}-${SEASON_Y + 1}`, LAST = `${SEASON_Y - 1}-${SEASON_Y}`, FEED_SEASON = String(SEASON_Y + 1);
const GOOD_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TRUNC_SHA = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ODDS_KEY = "TESTKEY-9f3a77-SECRETVALUE";

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? " -- " + detail : "")); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(name, fn, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e.message; }
    await sleep(150);
  }
  throw new Error(`timeout waiting for ${name} (last: ${JSON.stringify(last)})`);
}

/* ------------- synthetic dataset generator for the stub ------------- */

function csv(header, rows) {
  return header.join(",") + "\n" + rows.map(r => r.join(",")).join("\n") + "\n";
}
function genPlayers(n) {
  const rows = [];
  for (let i = 1; i <= n; i++) rows.push([i, 1000 + i, "First" + i, "Last" + i, "P" + i, (i % 20) + 1, "MID"]);
  return csv(["player_id", "player_code", "first_name", "second_name", "web_name", "team_code", "position"], rows);
}
function genPlayerstats(n) {
  const rows = [];
  for (let i = 1; i <= n; i++) rows.push([i, 5, 55, "4.2", "a"]);
  return csv(["id", "gw", "now_cost", "form", "status"], rows);
}
function genTeams() {
  const rows = [];
  for (let i = 1; i <= 20; i++) rows.push([i, i, "Team " + i, "T" + i]);
  return csv(["id", "code", "name", "short_name"], rows);
}
function genSummaries() {
  const rows = [];
  for (let i = 1; i <= 38; i++) {
    rows.push([i, "Gameweek " + i, `2026-0${(i % 9) + 1}-01T10:00:00Z`, i <= 5 ? "True" : "False"]);
  }
  return csv(["id", "name", "deadline_time", "finished"], rows);
}
function genFixtures(gw) {
  return csv(["gameweek", "home_team", "away_team", "kickoff_time", "finished", "home_score", "away_score", "match_id"],
    [[gw, 1, 2, `2026-01-01T15:00:00Z`, gw <= 5 ? "True" : "False", gw <= 5 ? 1 : "", gw <= 5 ? 0 : "", `m${gw}-prem-1`]]);
}
const genSmall = () => csv(["id", "gw", "minutes"], [[1, 1, 90], [2, 1, 45]]);

function datasetFile(path, truncated) {
  if (path === `${SEASON}/players.csv`) return genPlayers(610);
  if (path === `${SEASON}/playerstats.csv`) {
    const full = genPlayerstats(615);
    return truncated ? full.slice(0, Math.floor(full.length * 0.45)) : full;
  }
  if (path === `${SEASON}/teams.csv`) return genTeams();
  if (path === `${SEASON}/gameweek_summaries.csv`) return genSummaries();
  let m = path.match(new RegExp(`^${SEASON}/By Gameweek/GW(\\d+)/fixtures\\.csv$`));
  if (m) return genFixtures(Number(m[1]));
  if (path === `${SEASON}/By Tournament/Friendlies/GW0/playermatchstats.csv`) return genSmall();
  if (new RegExp(`^${SEASON}/By Gameweek/GW\\d+/(playermatchstats|matches)\\.csv$`).test(path)) return genSmall();
  if (path === `${LAST}/players.csv`) return genPlayers(50);
  if (path === `${LAST}/playerstats.csv`) return genPlayerstats(50);
  if (path === `${LAST}/teams.csv`) return genTeams();
  m = path.match(new RegExp(`^${LAST}/By Gameweek/GW(\\d+)/fixtures\\.csv$`));
  if (m) return genFixtures(Number(m[1]));
  return null;
}

/* ----------------------------- stub ----------------------------- */

let mode = "good";   // good | truncated | down
const deadline = new Date(Date.now() + 2 * 24 * 3600000).toISOString().replace(/\.\d+Z$/, "Z");

/* dates relative to now: the news job keeps eight days (22 Nov 2026) */
const HOSTILE_RSS = `<?xml version="1.0"?><rss><channel>
<item><title>Breaking &lt;img src=x onerror=alert(1)&gt; transfer news &amp; prices</title>
<link>https://example.com/story-one</link><pubDate>${new Date(Date.now() - 1 * 3600000).toUTCString()}</pubDate></item>
<item><title>Evil link headline about the gameweek</title>
<link>javascript:alert(document.cookie)</link><pubDate>${new Date(Date.now() - 2 * 3600000).toUTCString()}</pubDate></item>
<item><title><![CDATA[Plain captain pick headline]]></title>
<link>https://example.com/story-two</link><pubDate>${new Date(Date.now() - 3 * 3600000).toUTCString()}</pubDate></item>
</channel></rss>`;

function stubHandler(req, res) {
  const u = new URL(req.url, "http://localhost");
  const p = decodeURIComponent(u.pathname);
  const json = o => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  const text = (s, t = "text/plain") => { res.writeHead(200, { "Content-Type": t }); res.end(s); };

  if (p.startsWith("/gh/repos/")) {
    if (mode === "down") { res.writeHead(500); res.end("nope"); return; }
    const sha = mode === "truncated" ? TRUNC_SHA : GOOD_SHA;
    res.writeHead(200, { "Content-Type": "application/json", ETag: '"' + sha + '"' });
    /* a recent commit time, so the server's 12-hour staleness rule
       cannot trip during the gate run itself */
    res.end(JSON.stringify([{ sha, commit: { committer: { date: new Date(Date.now() - 3600000).toISOString() } } }]));
    return;
  }
  let m = p.match(/^\/raw\/olbauday\/FPL-Core-Insights\/([0-9a-f]{40})\/data\/(.+)$/);
  if (m) {
    const body = datasetFile(m[2], m[1] === TRUNC_SHA);
    if (body == null) { res.writeHead(404); res.end("missing"); return; }
    text(body, "text/csv");
    return;
  }
  if (p === "/fplapi/bootstrap-static/") {
    return json({
      events: [
        { id: 5, is_current: true, is_next: false, finished: true, deadline_time: "2026-10-01T10:00:00Z" },
        { id: 6, is_current: false, is_next: true, finished: false, deadline_time: deadline }
      ],
      elements: [], total_players: 11000000
    });
  }
  if (/^\/fplapi\/event\/\d+\/live\/$/.test(p)) return json({ elements: [] });
  if (p === "/feed1") return text(HOSTILE_RSS, "application/rss+xml");
  if (p.startsWith("/gnews")) return text(HOSTILE_RSS, "application/rss+xml");
  if (p === "/v3odds/leagues") return json([{ name: "Premier League", slug: "england-premier-league", country: "England" }]);
  if (p === "/v3odds/bookmakers/selected") return json(["Bet365"]);
  /* kick-off two days ahead: the server now ignores matches already started */
  if (p === "/v3odds/events") return json([{ id: "e1", home: "Team 1", away: "Team 2", date: new Date(Date.now() + 2 * 86400000).toISOString() },
    { id: "e0", home: "Team 3", away: "Team 4", date: new Date(Date.now() - 86400000).toISOString() }]);
  if (p === "/v3odds/odds/multi") {
    return json([{ eventId: "e1", home: "Team 1", away: "Team 2", bookmakers: { Bet365: [{ name: "ML", odds: [{ home: "2.10", draw: "3.40", away: "3.30" }] }] } }]);
  }
  res.writeHead(404); res.end("stub: no route " + p);
}

function freePort() {
  return new Promise(r => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => r(port)); });
  });
}

/* ----------------------------- fixture state ----------------------------- */

async function buildFixture(root) {
  const cur = join(root, "dataset", "current");
  const put = async (rel, body) => {
    const f = join(cur, rel);
    await mkdir(dirname(f), { recursive: true });
    await writeFile(f, body);
  };
  await put(`${SEASON}/players.csv`, genPlayers(610));
  await put(`${SEASON}/playerstats.csv`, genPlayerstats(615));
  await put(`${SEASON}/teams.csv`, genTeams());
  await put(`${SEASON}/gameweek_summaries.csv`, genSummaries());
  for (let gw = 1; gw <= 38; gw++) {
    await put(`${SEASON}/By Gameweek/GW${gw}/fixtures.csv`, genFixtures(gw));
    await put(`${LAST}/By Gameweek/GW${gw}/fixtures.csv`, genFixtures(gw));
  }
  await put(`${SEASON}/By Tournament/Friendlies/GW0/playermatchstats.csv`, genSmall());
  await put(`${LAST}/players.csv`, genPlayers(50));
  await put(`${LAST}/playerstats.csv`, genPlayerstats(50));
  await put(`${LAST}/teams.csv`, genTeams());
  await writeFile(join(cur, ".signals-meta.json"), JSON.stringify({
    commit: "f1x7ure0000000000000000000000000000000000",
    committedAt: "2026-10-10T03:00:00Z",
    fetchedAt: "2026-10-10T03:05:00Z"
  }));
  const feeds = join(root, "feeds");
  await mkdir(feeds, { recursive: true });
  await writeFile(join(feeds, "actuals.json"), JSON.stringify({
    season: FEED_SEASON, team: { totalPlayers: 11000000, gw: [{ event: 5, points: 52, orRank: 300000 }], chips: {} }, players: { 1: { 5: 6 } }
  }));
  await writeFile(join(feeds, "rivals.json"), JSON.stringify({
    season: FEED_SEASON, leagueId: "391690", lastEvent: 5, updated: "2026-10-10T07:22:00Z", standings: [], entries: {}
  }));
}

/* ----------------------------- run ----------------------------- */

/* ------------- the server's own health (1 Jan 2027) ------------- */
/* Each late rule from the change card, with invented status objects and
   times relative to now. Expectations come from the card's rules, not
   from the code. */
function healthChecks() {
  const now = Date.now(), ago = h => new Date(now - h * 3600000).toISOString();
  const fresh = () => ({
    dataset: { stale: false, committedAt: ago(2) },
    fpl: { fetchedAt: ago(0.2), error: null, nextDeadline: ago(-48), currentGw: 19, currentSince: ago(72) },
    odds: { state: "ok", fetchedAt: ago(1), error: null },
    news: { fetchedAt: ago(0.2), perSource: { "Good Feed": { ok: true, fetchedAt: ago(0.2), failingSince: null }, "Flaky Feed": { ok: false, fetchedAt: ago(2), failingSince: ago(2) } } },
    feeds: { lastOk: ago(0.3), error: null },
    snapshots: { result: { ok: true, at: ago(24 * 6) } },
    field: { field: { gw: 19, final: false, lastOk: ago(30), error: null } },
    tv: { fetchedAt: ago(24 * 4) }
  });
  const names = st => lateFeeds(st, now).map(x => x.feed);
  check("health: fresh status has no late feeds (a source failing 2 hours is not yet late)", names(fresh()).length === 0, JSON.stringify(names(fresh())));
  const one = (label, change, feed) => { const st = fresh(); change(st); const n = names(st); check("health: " + label, n.length === 1 && n[0] === feed, JSON.stringify(n)); };
  one("stale stats dataset is late", s => { s.dataset.stale = true; s.dataset.staleReason = "poll failed"; }, "dataset");
  one("FPL over 3 hours old is late", s => { s.fpl.fetchedAt = ago(3.5); }, "fpl");
  one("odds over 6 hours old with a match this week are late", s => { s.odds.fetchedAt = ago(7); }, "odds");
  { const st = fresh(); st.odds.fetchedAt = ago(30); st.fpl.nextDeadline = ago(-24 * 10);
    check("health: old odds with no match for 10 days are not late", !names(st).includes("odds"), JSON.stringify(names(st))); }
  { const st = fresh(); st.odds = { state: "nokey", fetchedAt: null };
    check("health: no odds key is not a late feed", !names(st).includes("odds")); }
  one("no news pass for over 3 hours is late", s => { s.news.fetchedAt = ago(4); }, "news");
  one("a news source failing over a day is late, by name", s => { s.news.perSource["Flaky Feed"].failingSince = ago(25); }, "news:Flaky Feed");
  one("TV listings over 9 days old are late", s => { s.tv.fetchedAt = ago(24 * 9.5); }, "tv");
  one("TV listings never pushed are late", s => { s.tv = { fetchedAt: null }; }, "tv");
  one("his team and rivals over 12 hours old are late", s => { s.feeds.lastOk = ago(13); }, "feeds");
  one("a failed deadline snapshot is late", s => { s.snapshots.result = { ok: false, at: ago(5) }; }, "snapshots");
  one("no snapshot for over two weeks is late", s => { s.snapshots.result.at = ago(24 * 17); }, "snapshots");
  one("the field not sampled 12 hours after the deadline is late", s => { s.field.field.gw = 18; s.fpl.currentSince = ago(13); }, "field");
  { const st = fresh(); st.field.field.gw = 18; st.fpl.currentSince = ago(2);
    check("health: the field 2 hours after the deadline is not yet late", !names(st).includes("field")); }
  one("the field failing for two days is late", s => { s.field.field.error = "FPL 503"; s.field.field.lastOk = ago(50); }, "field");
  { const l = lateFeeds({ ...fresh(), fpl: { ...fresh().fpl, fetchedAt: ago(5) } }, now)[0] || {};
    check("health: a late feed carries a label, a time and a reason", l.label && l.since && l.why, JSON.stringify(l)); }
  check("health: a scheduler that ticked a minute ago is healthy", serverHealth({ lastTick: now - 60000, startedAt: now - 3600000 }, now).ok === true);
  check("health: a scheduler stopped 10 minutes is unhealthy", serverHealth({ lastTick: now - 600000, startedAt: now - 3600000 }, now).ok === false);
  check("health: a server up 2 minutes, before its first tick, is healthy", serverHealth({ lastTick: null, startedAt: now - 120000 }, now).ok === true);
  check("health: a test state that never ticks is healthy", serverHealth({ lastTick: null, startedAt: now - 3600000, held: true }, now).ok === true);
}

async function main() {
  healthChecks();
  const root = await mkdtemp(join(tmpdir(), "fpl-signals-gate-"));
  await buildFixture(root);

  const stub = createServer(stubHandler);
  await new Promise(r => stub.listen(0, "127.0.0.1", r));
  const sp = stub.address().port;
  const S = `http://127.0.0.1:${sp}`;

  const port = await freePort();
  const B = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      PORT: String(port),
      STATE_DIR: root,
      ODDS_API_KEY: ODDS_KEY,
      GITHUB_API_BASE: `${S}/gh`,
      RAW_BASE: `${S}/raw`,
      FPL_API_BASE: `${S}/fplapi`,
      ODDS_API_BASE: `${S}/v3odds`,
      NEWS_FEEDS: JSON.stringify([["Hostile Feed", `${S}/feed1`]]),
      GOOGLE_NEWS_BASE: `${S}/gnews`,
      SIGNALS_TICK_MS: "150",
      SIGNALS_JITTER_MS: "0",
      DATASET_POLL_MS: "300",
      FPL_POLL_MS: "300",
      NEWS_POLL_MS: "300",
      ODDS_POLL_MS: "300",
      FEEDS_POLL_MS: "0"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let childLog = "";
  child.stdout.on("data", d => { childLog += d; });
  child.stderr.on("data", d => { childLog += d; });

  const get = async (path, opts) => {
    const r = await fetch(B + path, opts);
    const body = await r.text();
    return { status: r.status, body, headers: Object.fromEntries(r.headers.entries()) };
  };
  const status = async () => JSON.parse((await get("/api/status")).body);

  try {
    /* server comes up and reports the fixture's season and gameweek */
    await waitFor("server up", async () => (await get("/api/status")).status === 200);
    let st = await status();
    check("status: fixture season", st.dataset.season === SEASON, JSON.stringify(st.dataset));
    check("status: fixture gameweek 6 (GW1-5 finished)", st.dataset.gw === 6, "gw=" + st.dataset.gw);

    /* fpl poller read the stub bootstrap */
    st = await waitFor("fpl gw", async () => { const s = await status(); return s.fpl.gw === 6 ? s : null; });
    check("status: fpl gw and deadline from bootstrap", st.fpl.gw === 6 && st.fpl.nextDeadline === deadline);

    /* a good pull lands and is served with provenance headers */
    st = await waitFor("good pull", async () => { const s = await status(); return s.dataset.commit === GOOD_SHA ? s : null; });
    check("dataset: good commit pulled, not stale", st.dataset.commit === GOOD_SHA && st.dataset.stale === false, JSON.stringify(st.dataset));
    let r = await get(`/data/insights/${SEASON}/players.csv`);
    const lines = r.body.trim().split("\n").length;
    check("insights: players.csv served, 610 rows", r.status === 200 && lines === 611, "lines=" + lines);
    check("insights: X-Source-Time and X-Fetched-At set", !!r.headers["x-source-time"] && !!r.headers["x-fetched-at"]);
    r = await get("/data/feeds/actuals.json");
    check("feeds: actuals.json parses", r.status === 200 && JSON.parse(r.body).season === FEED_SEASON);
    r = await get("/data/feeds/rivals.json");
    check("feeds: rivals.json parses", r.status === 200 && JSON.parse(r.body).lastEvent === 5);

    /* a truncated CSV is rejected; the old copy keeps being served */
    mode = "truncated";
    st = await waitFor("truncated rejected", async () => {
      const s = await status();
      return s.dataset.stale && /rejected/.test(s.dataset.staleReason || "") ? s : null;
    });
    check("dataset: truncated playerstats rejected, stale:true", st.dataset.stale === true && /rejected/.test(st.dataset.staleReason));
    check("dataset: old commit still current after rejection", st.dataset.commit === GOOD_SHA, st.dataset.commit);
    r = await get(`/data/insights/${SEASON}/players.csv`);
    check("insights: old copy still served after rejection", r.status === 200 && r.body.trim().split("\n").length === 611);

    /* upstream down: old copy served, stale with a reason */
    mode = "down";
    st = await waitFor("poll failure noted", async () => {
      const s = await status();
      return /poll failed/.test(s.dataset.staleReason || "") ? s : null;
    });
    check("dataset: upstream 500 leaves old copy served, stale:true",
      st.dataset.stale === true && st.dataset.commit === GOOD_SHA);
    r = await get(`/data/insights/${SEASON}/playerstats.csv`);
    check("insights: playerstats still the good copy", r.status === 200 && r.body.includes("now_cost"));

    /* news sanitisation */
    await waitFor("news fetched", async () => {
      const s = await status();
      return s.news.perSource["Hostile Feed"] && s.news.perSource["Hostile Feed"].ok ? s : null;
    });
    r = await get("/api/news");
    const news = JSON.parse(r.body);
    const all = [...news.news, ...(news.social || [])];
    check("news: items present", all.length >= 2, "items=" + all.length);
    check("news: hostile markup stripped from titles",
      all.every(i => !/[<>]/.test(i.title) && !/onerror/i.test(i.title)),
      JSON.stringify(all.map(i => i.title)));
    check("news: javascript: url dropped, all urls http(s)",
      all.every(i => /^https?:\/\//.test(i.url)) && !all.some(i => /Evil link/.test(i.title)));
    check("news: every item has a category and a player list", news.news.every(i => typeof i.cat === "string" && Array.isArray(i.ids)), JSON.stringify(news.news[0]));
    check("news: failed source would stay listed (perSource present)", !!news.perSource["Hostile Feed"]);

    /* odds: stub answered, and the key never leaks anywhere */
    await waitFor("odds fetched", async () => {
      const s = await status();
      return s.odds.state === "ok" ? s : null;
    });
    r = await get("/api/odds");
    const odds = JSON.parse(r.body);
    check("odds: state ok with rows", odds.state === "ok" && odds.rows.length === 1, JSON.stringify(odds).slice(0, 120));
    for (const path of ["/api/status", "/api/odds", "/api/news", `/data/insights/${SEASON}/players.csv`, "/"]) {
      const rr = await get(path);
      const hay = rr.body + JSON.stringify(rr.headers);
      check(`no key leak in ${path}`, !hay.includes(ODDS_KEY));
    }

    /* the server's own health over HTTP (1 Jan 2027) */
    r = await get("/api/health");
    let h = {}; try { h = JSON.parse(r.body); } catch { /* checked below */ }
    check("health: /api/health answers 200 with the scheduler running", r.status === 200 && h.ok === true && h.scheduler === "running", r.status + " " + r.body.slice(0, 120));
    check("health: /api/health names the app version", /^[0-9]+\.[0-9]+\.[0-9]+$/.test(h.version || ""), h.version);
    check("health: /api/health lists late feeds (the stub's TV was never pushed)", Array.isArray(h.late) && h.late.some(x => x.feed === "tv"), JSON.stringify(h.late));
    check("health: /api/status carries the same late list", Array.isArray((await status()).late));
    check("no key leak in /api/health", !(r.body + JSON.stringify(r.headers)).includes(ODDS_KEY));
    check("health: PUT /api/health is 405", (await get("/api/health", { method: "PUT" })).status === 405);

    /* TV channels: empty until the PC pushes, then served as pushed */
    r = await get("/api/tv");
    check("tv: none before the first push", r.status === 200 && JSON.parse(r.body).state === "none");
    await writeFile(join(root, "tv.json"), JSON.stringify({ fetchedAt: "2026-11-12T21:00:00Z", country: "IE", from: 11, to: 11,
      matches: [{ gw: 11, kickoff: "2026-11-21 12:30:00", home: { abbr: "MCI", name: "Man City" }, away: { abbr: "FUL", name: "Fulham" }, channels: [{ abbr: "tnt", name: "TNT Sports" }] }] }));
    r = await get("/api/tv");
    check("tv: pushed file served", r.status === 200 && JSON.parse(r.body).matches[0].channels[0].abbr === "tnt");
    check("tv: status reports the push", (await status()).tv.withChannels === 1);
    r = await get("/img/tv/..%2fx.png");
    check("tv: logo path refuses anything but a short name", r.status === 404);

    /* methods, 404, traversal */
    r = await get("/", { method: "POST", body: "x" });
    check("POST / is 405", r.status === 405);
    r = await get("/api/status", { method: "PUT" });
    check("PUT /api/status is 405", r.status === 405);
    r = await get("/definitely-not-a-page");
    check("unknown path is 404", r.status === 404);
    r = await get("/data/insights/../../server/server.mjs");
    check("traversal (plain ..) refused", r.status >= 400 && !r.body.includes("createServer"), "status=" + r.status);
    r = await get("/data/insights/..%2f..%2fserver%2fserver.mjs");
    check("traversal (encoded ..) refused", r.status >= 400 && !r.body.includes("createServer"), "status=" + r.status);
    r = await get(`/data/insights/${SEASON}/%2e%2e/%2e%2e/.signals-meta.json`);
    check("traversal (encoded dots) refused", r.status >= 400, "status=" + r.status);
    r = await get("/data/feeds/other.json");
    check("feeds route only serves the two feed files", r.status === 404);
  } catch (e) {
    check("gate run completed", false, e.message);
    console.log("--- server log tail ---\n" + childLog.split("\n").slice(-25).join("\n"));
  } finally {
    child.kill();
    stub.close();
    await sleep(300);
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail === 0) console.log("All checks passed.");
  else process.exit(1);
}

main();
