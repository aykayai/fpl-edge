/* FPL Signals server - its own health (Andy, 1 Jan 2027: "start doing this",
   the checks list from the Jeevs Security & Checks session).

   Two questions, kept apart on purpose:
   1. Is the server working? It answers, and its one-minute scheduler has
      run lately. Docker's health check and the watchdog's restart hang on
      this alone: a restart can cure a stuck scheduler, never a late feed.
   2. Is each outside feed still arriving? lateFeeds() reads the same
      status object /api/status serves and names every feed that is late,
      by the rules agreed on the change card. The Status page and the
      morning alert in Jeevs show the list.

   Pure functions of (status, now): the gate tests each rule with invented
   status objects. Only names, times and reasons; never his data. */

const H = 3600000, D = 24 * H;
const age = (at, now) => { const t = Date.parse(at || ""); return Number.isFinite(t) ? now - t : null; };
const old = (at, now, ms) => { const a = age(at, now); return a == null || a > ms; };

/* The rules (change card, 1 Jan 2027). Each entry: feed key, label for the
   Status page and the alert, the time it last arrived, and why it is late. */
export const RULES = {
  FPL_MS: 3 * H,          /* FPL's bootstrap refreshes every 15 minutes */
  ODDS_MS: 6 * H,         /* odds refresh every 4 hours, hourly near a deadline */
  ODDS_AHEAD_MS: 7 * D,   /* ... and only matter while a match is within a week */
  NEWS_ALL_MS: 3 * H,     /* the news pass runs every 15 minutes */
  NEWS_SOURCE_MS: D,      /* one source failing a whole day */
  TV_MS: 9 * D,           /* pushed weekly from Andy's PC */
  FEEDS_MS: 12 * H,       /* his team and rivals, built every 15 minutes */
  SNAP_MS: 16 * D,        /* no snapshot in over two weeks, past any break */
  FIELD_AFTER_MS: 12 * H, /* the field sample, built after each deadline */
  FIELD_FAIL_MS: 2 * D    /* or failing for two days */
};

export function lateFeeds(st, now = Date.now(), opt = {}) {
  const out = [];
  const add = (feed, label, since, why) => out.push({ feed, label, since: since || null, why });
  const ds = st.dataset || {}, fpl = st.fpl || {}, odds = st.odds || {}, news = st.news || {};
  const feeds = st.feeds || {}, snap = st.snapshots || {}, fld = (st.field || {}).field || {}, tv = st.tv || {};

  if (ds.stale) add("dataset", "FPL Core Insights", ds.committedAt, ds.staleReason || "the stats dataset is stale");

  if (old(fpl.fetchedAt, now, RULES.FPL_MS))
    add("fpl", "FPL prices and flags", fpl.fetchedAt, fpl.error ? "FPL is not answering: " + String(fpl.error).slice(0, 80) : "not refreshed for over 3 hours");

  if (odds.state && odds.state !== "nokey" && odds.state !== "loading") {
    const dl = age(fpl.nextDeadline, now);   /* negative: the deadline is ahead */
    const matchSoon = dl != null && -dl < RULES.ODDS_AHEAD_MS;
    if (matchSoon && old(odds.fetchedAt, now, RULES.ODDS_MS))
      add("odds", "Odds", odds.fetchedAt, odds.error ? "odds are not refreshing: " + String(odds.error).slice(0, 80) : "not refreshed for over 6 hours");
  }

  if (old(news.fetchedAt, now, RULES.NEWS_ALL_MS)) add("news", "News", news.fetchedAt, "no news pass for over 3 hours");
  for (const [name, s] of Object.entries(news.perSource || {})) {
    if (s && s.ok === false && s.failingSince && age(s.failingSince, now) > RULES.NEWS_SOURCE_MS)
      add("news:" + name, name, s.fetchedAt, "failing since " + s.failingSince.slice(0, 10));
  }

  if (old(tv.fetchedAt, now, RULES.TV_MS))
    add("tv", "TV channels", tv.fetchedAt, tv.fetchedAt ? "not pushed from the PC for over 9 days" : "never pushed from the PC");

  if (opt.feedsOn !== false && old(feeds.lastOk, now, RULES.FEEDS_MS))
    add("feeds", "Your team and rivals", feeds.lastOk, feeds.error ? "the feed build fails: " + String(feeds.error).slice(0, 80) : "not built for over 12 hours");

  const r = snap.result;
  if (r && r.ok === false) add("snapshots", "Snapshots", r.at, "the last deadline snapshot failed");
  else if (!r || old(r.at, now, RULES.SNAP_MS)) add("snapshots", "Snapshots", r && r.at, "no deadline snapshot for over two weeks");

  if (opt.feedsOn !== false && fpl.currentGw) {
    const behind = (fld.gw || 0) < fpl.currentGw && age(fpl.currentSince, now) > RULES.FIELD_AFTER_MS;
    const failing = fld.error && old(fld.lastOk, now, RULES.FIELD_FAIL_MS);
    if (behind) add("field", "Field sample", fld.lastOk, `GW${fpl.currentGw} not sampled 12 hours after its deadline`);
    else if (failing) add("field", "Field sample", fld.lastOk, "failing for two days: " + String(fld.error).slice(0, 80));
  }
  return out;
}

/* Is the server itself working? held: a test state that never ticks. */
export function serverHealth({ lastTick, startedAt, held }, now = Date.now()) {
  if (held) return { ok: true, scheduler: "held" };
  const since = lastTick || startedAt;
  const ok = since != null && now - since < 5 * 60000;
  return { ok, scheduler: lastTick ? (ok ? "running" : "stopped") : (ok ? "starting" : "never ran"), lastTick: lastTick ? new Date(lastTick).toISOString() : null };
}
