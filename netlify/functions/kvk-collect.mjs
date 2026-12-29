/* ============================================================================
   Server 75 City Register — weekly KvK collector (k11)

   A Netlify scheduled function. Once a week, after Saturday's KvK, it reads a
   few public lastasylum.gg pages and records, per alliance on server 75:
   members, power, and each player's total kills. The difference between two
   weekly readings is "kills gained that week" — a stand-in for who fought in
   KvK. It is NOT KvK points; the site does not publish those.

   It writes exactly one file: data/kvk.json in this repo, through the GitHub
   token the register already uses. Every write is a commit, so the KvK record
   has the same audit trail as the register itself.

   HOW IT BEHAVES, and why:
   - It runs every hour and almost always does nothing. A reading is due once
     per week: from Sunday 05:00 (Berlin) after a KvK Saturday, or straight
     away if there has never been one, so the first reading becomes the
     baseline for the next KvK.
   - A reading is about 15 pages. Scheduled functions get 30 seconds, so the
     pages are read a few per run, one at a time with a pause, and the reading
     finishes over several hourly runs. Progress is kept in the file.
   - It reads robots.txt before fetching anything and obeys it. Today the site
     keeps scripts out of /api/ and allows the pages read here. If that
     changes, the page is skipped and the status says so. Nothing tries a way
     around it.
   - It refuses rather than guesses. A page whose table does not look the way
     this was written for is not used, and the reason is kept in the file's
     status. The page parser is the dashboard collector's (c4), which was
     checked against the real pages.
   - Kills are counted per player, then summed by the alliance the player is
     in at the second reading. A player needs both readings to count, so a
     player who joins an alliance never brings their career kills with them.
     A total that went down is left out. Absence is "not known", never zero.
   - k4: lastasylum.gg redesigned its Kingdom War week page (Oct 2026). The
     capture table now has "Attacker → city", "Result (UTC), losses attack /
     defense" and "City held by". parseCaptures reads the new table (and the
     old one if it returns), keeps each capture in the old shape plus the time
     and both sides' power losses, puts cities that were attacked and held in
     a separate "held" list, and skips the rows of servers without a battle.
     Same reader as the dashboard collector's c13.
   - k6 (8 Nov 2026): a column header may carry a qualifier ("Activity / week");
     an exact header is still preferred.
   - k7 (8 Nov 2026): a member shown with rank "-" no longer refuses the page
     (rank is not stored).
   - k8 (16 Nov 2026): a bigger member-count gap no longer drops the alliance.
     The page is read again GAP_RETRY_HOURS later; if the gap is still there,
     the member table is kept with a warning. The summary above the table is
     the part that lags (15 Nov: ZfP's said 61 while its table, rightly, held
     13; RAE and NEXT a few behind), and a member missing from a table only
     means that member is not counted — the both-readings rule covers it.
   - k9 (21 Nov 2026): the alliance page summary may show "-" for Kills; the
     member-count cross-check and the page's power figure are read again.
   - k13 (29 Dec 2026): alliances are matched by the id in the dashboard's
     sweep, so an alliance that changes its tag keeps its history.
   - k12 (11 Dec 2026): the dashboard's sweep fails over between the tracker
     API and lastasylum.gg's alliance pages; an alliance it read from
     lastasylum.gg carries src, and the reading's source says how many. The
     Kingdom War week page exists only on lastasylum.gg: no stand-in.
   - k10 (1 Dec 2026): from 29 Nov lastasylum.gg answers the alliance pages
     with a browser check ("Verify your browser", HTTP 403 or 429). The
     reading of 29 Nov skipped 12 of 14 alliances, still called itself a
     finished week, and made the two alliances it had the only baseline, so
     the next week would have been just as empty. Now:
       · a browser check, a 403 or a 429 on an alliance page counts as a
         block. It is respected: no other alliance page is asked in that
         reading, nothing tries a way around it.
       · every reading also takes the alliance dashboard's nightly sweep of
         every #75 player (api.lastasylumtracker.com, read by the dashboard,
         public at KVK_TRACKER_URL) for the same alliances, if it is at most
         TRACKER_MAX_AGE_HOURS old. Same player ids as lastasylum.gg.
       · the two sources are never mixed in one figure: an alliance's week is
         site→site or tracker→tracker, the pair covering the fewest KvKs,
         the site on a tie. The tracker's kill counts differ from the site's by
         a few thousand per player, which would be noise in a difference.
       · an alliance that could not be read keeps its last site reading as
         its baseline (marked "carried", for up to CARRY_MAX_DAYS), so the
         next week can still be counted; that week then says it covers more
         than one KvK.
       · the week lists the alliances it has no figures for ("missing"), the
         status says so, and the commit says "partial".
   - k11 (1 Dec 2026): the weekly reading comes from the tracker sweep alone.
     Olli has an api.lastasylumtracker.com account; the alliance dashboard
     already reads every #75 alliance from it each night (regn:watch_srv:75,
     public). The reading now takes that sweep: every alliance in it read
     after the KvK (Saturday 17:00 Berlin) and at most TRACKER_MAX_AGE_HOURS
     old, with at least MIN_ALLIANCE_KILLS kills, up to MAX_ALLIANCES. No
     lastasylum.gg alliance page or alliance list is asked any more; the one
     page still read there is the Kingdom War week (captures), best effort.
       · A reading is dated by the sweep (at) and remembers when it was taken
         (readAt); "due" goes by readAt. A sweep already used is not used
         again: the run waits and tries later.
       · Alliances are keyed by their lastasylum.gg id where one is known from
         an earlier reading (same tag), otherwise by "t:<tag>".
       · An alliance missing from a fresh sweep keeps its last reading as
         baseline (carried, up to CARRY_MAX_DAYS), as k10 does for the site.
       · A week counted from the tracker at both ends says so once (src:
         "tracker"), not on every row. k10's site/tracker pairing still
         handles the change-over week.
   - k5: an alliance whose page summary names up to two more or fewer members
     than the table holds is kept, with a warning; before, a gap of one dropped
     the whole alliance from that week's reading (and so from two weeks of the
     contribution standing). A bigger gap is still refused.
   - k3: each member's castle level is kept too, so a week also says how many
     members of an alliance upgraded their castle and by how many levels —
     counted on the same both-readings rule, so a high-castle joiner never
     counts as an upgrade. lastasylum.gg no longer shows an alliance level;
     if it comes back it is kept, never required.

   ENVIRONMENT (already set for the register):
     GITHUB_TOKEN, GITHUB_REPO, GITHUB_BRANCH (default main)
   Optional:
     KVK_TRACKER_URL   k10: where the dashboard's nightly sweep is read
                       (default: the dashboard's public store, key regn:watch_srv:75)
     KVK_DRY_RUN=1     fetch and parse, log what would be written, write nothing
     KVK_CONTACT       an email or Discord handle, sent in the User-Agent so the
                       site owner can reach whoever runs this
   ========================================================================= */

export const VERSION = "k13";
const BASE = "https://lastasylum.gg";
const LANG = "/en";
export const SERVER = 75;
const DATA_PATH = "data/kvk.json";
const UA_TOKEN = "Server75CityRegister";
const TZ = "Europe/Berlin";

const MEMBER_SLACK = 2;           // k5: page member count may differ from the rows by this much
const MAX_ALLIANCES = 20;          // top alliances by kills on the server (k11: no page budget any more)
const MIN_ALLIANCE_KILLS = 1000000; // smaller tags are left out
const FETCH_TIMEOUT_MS = 7000;
const MAX_BYTES = 3000000;
const RETRY_AFTER_HOURS = 3;
const GAP_RETRY_HOURS = 2;        // k8: a page whose member count is off is read again this much later
const KEEP_WEEKS = 104;
const KEEP_ERRORS = 20;
const TRACKER_URL = "https://regn-9mrtv4.netlify.app/api?keys=regn:watch_srv:75";
const TRACKER_KEY = "regn:watch_srv:75";
const TRACKER_MAX_AGE_HOURS = 26;  // k10: an older sweep is not used for an alliance
const TRACKER_TIMEOUT_MS = 12000;
const CARRY_MAX_DAYS = 21;         // k10: how long a site reading may stand in as a baseline

/* ═══════════════════════════════ clock ════════════════════════════════════ */

/* The Berlin wall clock for an instant. */
export function berlin(ms) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23"
  }).formatToParts(new Date(ms));
  const g = (t) => (parts.find((p) => p.type === t) || {}).value;
  const dow = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[g("weekday")];
  return { date: g("year") + "-" + g("month") + "-" + g("day"), dow, hour: Number(g("hour")), minute: Number(g("minute")) };
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * 86400000).toISOString().slice(0, 10);
}

/* The instant a Berlin wall-clock time happens (handles summer time). */
export function berlinInstant(isoDate, hour, minute) {
  const [y, m, d] = isoDate.split("-").map(Number);
  let guess = Date.UTC(y, m - 1, d, hour, minute || 0);
  for (let i = 0; i < 3; i++) {
    const b = berlin(guess);
    const shown = Date.UTC(...b.date.split("-").map((v, k) => (k === 1 ? Number(v) - 1 : Number(v))), b.hour, b.minute);
    const want = Date.UTC(y, m - 1, d, hour, minute || 0);
    if (shown === want) break;
    guess += want - shown;
  }
  return guess;
}

/* The most recent KvK Saturday at or before this instant (Berlin). */
export function lastSaturday(ms) {
  const b = berlin(ms);
  const back = b.dow === 6 ? 0 : b.dow === 7 ? 1 : b.dow + 1;
  return addDays(b.date, -back);
}

/* KvK starts Saturday 16:00 Berlin. Every KvK that started after `fromMs` and
   by `toMs`: those are the matches a reading pair covers. */
export function kvkBetween(fromMs, toMs) {
  const out = [];
  let sat = lastSaturday(toMs);
  for (let i = 0; i < 60; i++) {
    const start = berlinInstant(sat, 16, 0);
    if (start <= fromMs) break;
    if (start <= toMs) out.unshift(sat);
    sat = addDays(sat, -7);
  }
  return out;
}

/* Is a reading due? Once there is a reading, the next is due from Sunday
   05:00 after a KvK that the latest reading does not yet cover. */
export function readingDue(data, nowMs) {
  const fail = data.collector && data.collector.failAt ? Date.parse(data.collector.failAt) : NaN;
  if (isFinite(fail) && nowMs - fail < RETRY_AFTER_HOURS * 3600000) return { due: false, why: "waiting after a failed run" };
  if (data.pending) return { due: true, why: "a reading is in progress" };
  // k11: a tracker reading is dated by its sweep (night before); when it was taken is readAt.
  const last = data.latest ? Date.parse(data.latest.readAt || data.latest.at) : NaN;
  if (!isFinite(last)) return { due: true, why: "no reading yet — this one becomes the baseline" };
  const sat = lastSaturday(nowMs);
  const after = berlinInstant(addDays(sat, 1), 5, 0);
  if (nowMs >= after && last < after) return { due: true, why: "the KvK of " + sat + " is not covered yet" };
  return { due: false, why: "nothing due" };
}

/* ═══════════════════════════════ robots.txt ═══════════════════════════════ */

export function parseRobots(text) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  String(text || "").split(/\r?\n/).forEach((line) => {
    const l = line.replace(/#.*$/, "").trim();
    if (!l) return;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(l);
    if (!m) return;
    const field = m[1].toLowerCase(), value = m[2].trim();
    if (field === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      return;
    }
    lastWasAgent = false;
    if (!cur) return;
    if ((field === "allow" || field === "disallow") && value) cur.rules.push({ allow: field === "allow", path: value });
  });
  return groups;
}

function robotsMatch(pattern, path) {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = "^" + body.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : "");
  return new RegExp(re).test(path);
}

/* Stricter than the standard on purpose: a path closed in ANY group that
   applies to us (the "*" group or one naming us) counts as closed. */
export function robotsAllows(groups, agents, path) {
  const mine = agents.map((a) => a.toLowerCase());
  const applicable = groups.filter((g) => g.agents.some((a) => a === "*" || mine.some((m) => m.includes(a) || a.includes(m))));
  for (const g of applicable) {
    let best = null;
    g.rules.forEach((r) => {
      if (!robotsMatch(r.path, path)) return;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    });
    if (best && !best.allow) return false;
  }
  return true;
}

/* ═══════════════════════════════ HTML ═════════════════════════════════════
   Ported unchanged in behaviour from the dashboard collector (c4). */

function chr(code) {
  if (!isFinite(code) || code < 0 || code > 0x10ffff) return "";
  return String.fromCodePoint(code);
}
function decode(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => chr(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => chr(parseInt(d, 10)))
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function textOf(html) {
  return decode(String(html)
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, ""))
    .replace(/[ \t\r\n\f ]+/g, " ").trim();
}
function hrefsOf(html) {
  const out = [], re = /href\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = re.exec(html))) out.push(decode(m[2] !== undefined ? m[2] : m[3]));
  return out;
}
function header(text) {
  return String(text).replace(/[▲▼↑↓⇅]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
export function tables(html) {
  html = String(html).replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const out = [];
  const tre = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let t;
  while ((t = tre.exec(html))) {
    const rows = [];
    const rre = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let r;
    while ((r = rre.exec(t[1]))) {
      const cells = [];
      const cre = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
      let c;
      while ((c = cre.exec(r[1]))) cells.push({ th: c[1].toLowerCase() === "th", text: textOf(c[2]), hrefs: hrefsOf(c[2]) });
      if (cells.length) rows.push(cells);
    }
    let headers = null;
    const body = [];
    rows.forEach((row) => {
      if (!headers && row.every((c) => c.th)) headers = row.map((c) => header(c.text));
      else body.push(row);
    });
    out.push({ headers: headers || [], rows: body });
  }
  return out;
}
function findTable(ts, required) {
  for (const t of ts) {
    const col = {};
    /* k6: a header may carry a qualifier after the name ("activity / week",
       "kills (total)"); an exact match is still preferred. 8 Nov 2026 the site
       renamed "Activity" to "Activity / week" and every alliance was refused. */
    const find = (name) => {
      const exact = t.headers.indexOf(name);
      if (exact !== -1) return exact;
      return t.headers.findIndex((h) => h.indexOf(name + " /") === 0 || h.indexOf(name + " (") === 0);
    };
    if (required.every((name) => { const at = find(name); if (at === -1) return false; col[name] = at; return true; })) return { table: t, col };
  }
  return null;
}
/* A castle level: a whole number from 1 to 99, or null. An odd cell is not a
   reason to drop the alliance — castles are extra, kills are what it is for. */
export function castleOf(text) {
  const m = /^\D*(\d{1,2})\D*$/.exec(String(text || "").trim());
  const n = m ? Number(m[1]) : 0;
  return n >= 1 ? n : null;
}
export function int(text) {
  const t = String(text || "").replace(/[\s  ]/g, "");
  if (!/^\d+$/.test(t) && !/^\d{1,3}(,\d{3})+$/.test(t)) return null;
  const n = Number(t.replace(/,/g, ""));
  return isFinite(n) ? n : null;
}
function count(text) {
  const t = String(text || "").trim();
  if (t === "-" || t === "–" || t === "—" || t === "") return { value: null, ok: true };
  const n = int(t);
  return n === null ? { value: null, ok: false } : { value: n, ok: true };
}
function idFrom(hrefs, kind) {
  const re = new RegExp("/leaderboard/" + kind + "/(\\d+)");
  for (const h of hrefs) { const m = re.exec(h); if (m) return m[1]; }
  return null;
}
function tagName(text) {
  const m = /^\[([^\]]*)\]\s*([\s\S]*)$/.exec(String(text || "").trim());
  return m ? { tag: m[1].trim(), name: m[2].trim() } : { tag: "", name: String(text || "").trim() };
}
function title(html) {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? textOf(m[1]) : "";
}
function refuse(error) { return { ok: false, error }; }
function serverInTitle(html, server) {
  const m = /server\s*#(\d+)/i.exec(title(html));
  if (m && Number(m[1]) !== Number(server)) return "the page is for server #" + m[1] + ", not #" + server;
  return null;
}

/* Server 75's alliances by kills: which alliance pages to read. */
export function parseAllianceList(html) {
  const wrong = serverInTitle(html, SERVER);
  if (wrong) return refuse(wrong);
  const found = findTable(tables(html), ["#", "alliance", "kills"]);
  if (!found) return refuse("no table with the columns #, alliance, kills — the page layout has changed");
  const { col } = found;
  const rows = [], bad = [];
  found.table.rows.forEach((cells, i) => {
    const rank = int(cells[col["#"]] && cells[col["#"]].text);
    const ac = cells[col.alliance];
    const aid = ac ? idFrom(ac.hrefs, "alliance") : null;
    const tn = tagName(ac ? ac.text : "");
    const kills = int(cells[col.kills] && cells[col.kills].text);
    if (!rank || !aid || kills === null) { bad.push(i + 1); return; }
    rows.push({ rank, aid, tag: tn.tag, name: tn.name, kills });
  });
  if (bad.length) return refuse(bad.length + " row(s) could not be read (rows " + bad.slice(0, 5).join(", ") + ")");
  if (!rows.length) return refuse("the alliance list is empty");
  for (let i = 0; i < rows.length; i++) if (rows[i].rank !== i + 1) return refuse("rank " + (i + 1) + " is missing or out of place");
  return { ok: true, rows };
}

const ALLIANCE_COLS = ["#", "player", "rank", "power", "kills", "castle", "activity", "joined"];

/* One alliance page: every member with id, power and kills. */
export function parseAlliance(html) {
  const found = findTable(tables(html), ALLIANCE_COLS);
  if (!found) return refuse("no member table with the columns " + ALLIANCE_COLS.join(", ") + " — the page layout has changed");
  const { col } = found;
  const rows = [], bad = [];
  found.table.rows.forEach((cells, i) => {
    if (cells.length < ALLIANCE_COLS.length) return;
    const pc = cells[col.player];
    const name = pc.text, pid = idFrom(pc.hrefs, "player");
    const rank = String(cells[col.rank].text).trim().toUpperCase();
    const power = int(cells[col.power].text);
    const kills = count(cells[col.kills].text);
    const problems = [];
    if (!name) problems.push("no name");
    if (!pid) problems.push("no player link");
    // k7: rank is not stored; "-" (a member the site shows without a rank, ZfP
    // 8 Nov 2026) is accepted, anything else odd still marks a misread page.
    if (!/^(R[1-5]|-|–|—)$/.test(rank)) problems.push('rank "' + cells[col.rank].text + '"');
    if (!power || power <= 0) problems.push('power "' + cells[col.power].text + '"');
    if (!kills.ok) problems.push('kills "' + cells[col.kills].text + '"');
    if (problems.length) { bad.push("row " + (i + 1) + (name ? " (" + name + ")" : "") + ": " + problems.join(", ")); return; }
    rows.push({ pid, name, power, kills: kills.value, castle: castleOf(cells[col.castle].text) });
  });
  if (bad.length) return refuse(bad.length + " row(s) could not be read — " + bad.slice(0, 3).join("; "));
  if (!rows.length) return refuse("the member table is empty");
  if (rows.length > 100) return refuse(rows.length + " members is more than an alliance can hold");
  const seen = new Set();
  for (const r of rows) { if (seen.has(r.pid)) return refuse("player id " + r.pid + " is listed twice"); seen.add(r.pid); }
  const ttl = title(html);
  const srv = /server\s*#(\d+)/i.exec(ttl);
  if (srv && Number(srv[1]) !== SERVER) return refuse("this alliance is now on server #" + srv[1] + ", not #" + SERVER);
  const tn = tagName((/^(\[[^\]]*\][^·]*)/.exec(ttl) || [])[1] || "");
  const text = textOf(html);
  // The site dropped "Alliance level" from this summary in October 2026; it is
  // optional here so the member-count cross-check keeps working either way.
  // k9: since 21 Nov 2026 the Kills figure may be a placeholder ("-").
  const sm = /(\d[\d,]*)\s*Power\s*(\d[\d,]*)\s*Members\s*(?:(\d[\d,]*)\s*Alliance level\s*)?(\d[\d,]*|[-–—])\s*Kills/i.exec(text);
  const summary = sm ? { power: int(sm[1]), members: int(sm[2]), level: sm[3] ? int(sm[3]) : null, kills: int(sm[4]) } : null;
  // k5: the summary and the table are not always in step on the site (a member
  // who just joined or left). A gap of up to MEMBER_SLACK is kept with a
  // warning; skipping the whole alliance cost it two weeks of the standing
  // (ĚØN, 25 Oct 2026: 88 on the page, 87 rows). A bigger gap is still refused.
  const gap = summary && summary.members !== null ? summary.members - rows.length : 0;
  const big = Math.abs(gap) > MEMBER_SLACK;
  const result = {
    ok: true, rows, tag: tn.tag, name: tn.name, level: summary ? summary.level : null,
    power: summary && summary.power !== null ? summary.power : rows.reduce((s, r) => s + r.power, 0),
    warnings: [srv ? null : "the page title does not name the server", summary ? null : "no summary above the table to cross-check the member count",
      gap ? "the page says " + summary.members + " members, " + rows.length + " rows were read — kept (" + (big ? "still off when read again; the table is used" : "within " + MEMBER_SLACK) + ")" : null].filter(Boolean)
  };
  // k8: a bigger gap is not used straight away; the caller reads the page again
  // later and, if the gap is still there, keeps `kept` (the table) instead.
  if (big) return Object.assign(refuse("the page says " + summary.members + " members but " + rows.length + " rows were read"), { countGap: true, kept: result });
  return result;
}

/* One Saturday's Royal City captures, kept only where #75 is involved.
   k4: the new layout first; the old one if the site ever brings it back. */
export function parseCaptures(html) {
  const ts = tables(html);
  let found = null;
  for (const t0 of ts) {
    // A header row drawn with <td> instead of <th> is taken as the first body row.
    const t = !t0.headers.length && t0.rows.length ? { headers: t0.rows[0].map((c) => header(c.text)), rows: t0.rows.slice(1) } : t0;
    const col = {};
    t.headers.forEach((name, j) => {
      if (col.pair === undefined && /attacker/.test(name) && /city/.test(name)) col.pair = j;
      else if (col.result === undefined && /^result/.test(name)) col.result = j;
      else if (col.held === undefined && /held by/.test(name)) col.held = j;
    });
    if (col.pair !== undefined && col.result !== undefined && col.held !== undefined) { found = { table: t, col }; break; }
  }
  if (found) return parseCapturesNew(found);
  const old = findTable(ts, ["royal city", "taken by", "alliance", "king of battle"]);
  if (!old) return refuse("no capture table with the expected columns — the page layout has changed");
  const { col } = old;
  const rows = [];
  let bad = 0;
  old.table.rows.forEach((cells) => {
    const city = /#(\d+)/.exec(cells[col["royal city"]].text);
    const by = /#(\d+)/.exec(cells[col["taken by"]].text);
    if (!city || !by) { bad++; return; }
    const tn = tagName(cells[col.alliance].text);
    rows.push({ city: Number(city[1]), takenBy: Number(by[1]), tag: tn.tag, alliance: tn.name, king: cells[col["king of battle"]].text });
  });
  if (bad) return refuse(bad + " row(s) could not be read");
  return { ok: true, rows: rows.filter((r) => r.city === SERVER || r.takenBy === SERVER), held: [], total: rows.length };
}

/* k4: "-2.3B" -> 2300000000, "-850M" -> 850000000. A loss is kept as a positive number. */
function loss(text) {
  const m = /^-?\s*(\d+(?:[.,]\d+)?)\s*([KMB])?$/i.exec(String(text || "").trim());
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1;
  return Number.isFinite(n) ? Math.round(n * mult) : null;
}

/* k4: one row per attack:
     "#67 → #75" | "Taken 15:35, -2.3B / -4B" | "[AEAS] AssEatersAnonymous, king Anjutka"
   Rows without "taken" or "held" are servers with no battle and are skipped. */
function parseCapturesNew({ table, col }) {
  const rows = [], held = [];
  let bad = 0;
  table.rows.forEach((cells) => {
    const pc = cells[col.pair], rc = cells[col.result], hc = cells[col.held];
    const r = rc ? rc.text : "";
    if (!/taken|held/i.test(r)) return;
    if (!pc || !hc) { bad++; return; }
    let nums = (pc.text.match(/#\d+/g) || []).map((x) => Number(x.slice(1)));
    if (nums.length < 2) {
      nums = [];
      pc.hrefs.forEach((h) => { const m = /\/leaderboard\/servers\/(\d+)/.exec(h); if (m) nums.push(Number(m[1])); });
    }
    if (nums.length < 2) { bad++; return; }
    const lm = /(-?\s*\d+(?:[.,]\d+)?\s*[KMB]?)\s*\/\s*(-?\s*\d+(?:[.,]\d+)?\s*[KMB]?)/i.exec(r);
    const tm = /(\d{1,2}):(\d{2})/.exec(r);
    // "[WOE] Wrath of Erevos, king Motorhead" — the comma is not always in the text.
    const km = /^([\s\S]*)[,\s]+king\s+([\s\S]+)$/i.exec(hc.text);
    const tn = tagName(km ? km[1].replace(/[,\s]+$/, "") : hc.text);
    const row = {
      city: nums[1], attacker: nums[0],
      timeUtc: tm ? tm[1].padStart(2, "0") + ":" + tm[2] : null,
      lossAttack: lm ? loss(lm[1]) : null, lossDefense: lm ? loss(lm[2]) : null,
      tag: tn.tag, alliance: tn.name, king: km ? km[2].trim() : ""
    };
    if (/taken/i.test(r)) rows.push(Object.assign({ takenBy: nums[0] }, row));
    else held.push(row);
  });
  if (bad) return refuse(bad + " battle row(s) could not be read");
  const ours = (x) => x.city === SERVER || x.takenBy === SERVER || x.attacker === SERVER;
  return { ok: true, rows: rows.filter(ours), held: held.filter(ours), total: rows.length };
}

/* ═══════════════════════════════ the record ═══════════════════════════════ */

/* Which alliance pages a reading covers: the server's biggest by kills. */
export function chooseAlliances(list) {
  return list.filter((r) => r.kills >= MIN_ALLIANCE_KILLS).slice(0, MAX_ALLIANCES)
    .map((r) => ({ aid: r.aid, tag: r.tag, name: r.name }));
}

/* A finished reading compared with the one before it: per alliance, kills
   gained by players read both times, summed by the alliance they are in now.
   k2: killsBefore is those same players' kill total at the first reading, so
   kills / killsBefore is the alliance's kill growth over the week, counted on
   exactly the players it is measured on.
   k10: a reading may hold two sources, the site (alliances/players) and the
   dashboard's tracker sweep (trk). Each alliance is counted on one pair of the
   same source: the pair covering the fewest KvKs, then the site, then the
   newer start. A row whose pair
   does not start at the week's start says so (from, to, kvk). An alliance read
   now with no earlier reading of the same source gets members and power only
   (noBase). Skipped alliances read by neither source are listed in missing. */
function countPair(row, aid, nowP, wasP) {
  Object.keys(nowP).forEach((pid) => {
    const p = nowP[pid];
    if (p[0] !== aid) return;
    const kNow = p[1];
    const before = wasP[pid];
    // Castles: the whole alliance as it is now, and the upgrades of members
    // read both times. A castle cannot go down, so one that did is left out.
    const cNow = p[3], cWas = before ? before[3] : undefined;
    if (typeof cNow === "number") row.castles[cNow] = (row.castles[cNow] || 0) + 1;
    if (typeof cNow === "number" && typeof cWas === "number" && cNow >= cWas) {
      row.castleRead++;
      row.castleBefore += cWas;
      if (cNow > cWas) { row.castleUp++; row.castleLevels += cNow - cWas; }
    }
    if (!before || typeof before[1] !== "number" || typeof kNow !== "number") return;
    const d = kNow - before[1];
    if (d < 0) { row.odd++; return; }
    row.readBoth++;
    row.kills += d;
    row.killsBefore += before[1];
    if (d > 0) row.fighters++;
  });
}

/* k11: the site part and the tracker part of a reading. A k11 reading (src
   "tracker") is a tracker reading through and through; a k10 reading may
   carry the sweep alongside (trk). */
function partOf(r, kind) {
  if (!r) return null;
  const whole = { at: r.at, alliances: r.alliances || {}, players: r.players || {} };
  if (kind === "site") return r.src === "tracker" ? null : whole;
  if (r.src === "tracker") return whole;
  return r.trk && r.trk.alliances ? { at: r.trk.at, alliances: r.trk.alliances, players: r.trk.players || {} } : null;
}

export function weekFrom(prev, cur) {
  const kvk = kvkBetween(Date.parse(prev.at), Date.parse(cur.at));
  const alliances = {};
  const PS = partOf(prev, "site"), CS = partOf(cur, "site"), PT = partOf(prev, "tracker");
  let CT = partOf(cur, "tracker");
  // A sweep carried over unchanged is not a new reading.
  if (CT && PT && CT.at === PT.at) CT = null;
  const ids = [];
  [CS, CT].forEach((x) => { if (x) Object.keys(x.alliances).forEach((aid) => { if (ids.indexOf(aid) === -1) ids.push(aid); }); });
  const tracker = [];
  let siteRows = 0;
  ids.forEach((aid) => {
    const site = CS && CS.alliances[aid] && !CS.alliances[aid].carried ? CS.alliances[aid] : null;
    const trk = CT && CT.alliances[aid] && !CT.alliances[aid].carried ? CT.alliances[aid] : null;
    if (!site && !trk) return;
    const pairs = [];
    if (site && PS && PS.alliances[aid]) pairs.push({ src: "site", now: site, was: PS.alliances[aid], from: PS.alliances[aid].carried || PS.at, to: CS.at, nowP: CS.players, wasP: PS.players });
    if (trk && PT && PT.alliances[aid]) pairs.push({ src: "tracker", now: trk, was: PT.alliances[aid], from: PT.alliances[aid].carried || PT.at, to: CT.at, nowP: CT.players, wasP: PT.players });
    // The pair covering the fewest KvKs (just this week's), then the site, then the newer start.
    pairs.forEach((x) => { x.kvk = kvkBetween(Date.parse(x.from), Date.parse(x.to)); });
    pairs.sort((x, y) => (x.kvk.length - y.kvk.length) || (x.src === "site" ? -1 : y.src === "site" ? 1 : 0) || (Date.parse(y.from) - Date.parse(x.from)));
    const pick = pairs[0] || null;
    const a = pick ? pick.now : (site || trk);
    const row = { tag: a.tag, name: a.name, members: a.members, power: a.power,
      powerBefore: pick && pick.was ? pick.was.power : null, kills: 0, killsBefore: 0, fighters: 0, readBoth: 0, odd: 0,
      castleRead: 0, castleUp: 0, castleLevels: 0, castleBefore: 0, castles: {} };
    if (a.level != null) row.level = a.level;
    if (pick && pick.was && pick.was.level != null) row.levelBefore = pick.was.level;
    const src = pick ? pick.src : (site ? "site" : "tracker");
    if (src === "tracker") { row.src = "tracker"; tracker.push(a.tag); } else siteRows++;
    if (!pick) { row.noBase = true; alliances[aid] = row; return; }
    if (pick.from !== prev.at || pick.to !== cur.at) {
      row.from = pick.from; row.to = pick.to;
      row.kvk = pick.kvk;
    }
    countPair(row, aid, pick.nowP, pick.wasP);
    alliances[aid] = row;
  });
  const week = { from: prev.at, to: cur.at, kvk, alliances };
  const missing = (cur.skipped || []).filter((x) => !alliances[x.aid]).map((x) => ({ aid: x.aid, tag: x.tag, why: x.why }));
  if (missing.length) week.missing = missing;
  if (tracker.length && !siteRows) week.src = "tracker";        // k11: said once, not on every row
  else if (tracker.length) week.tracker = tracker;
  return week;
}

/* k10: is this answer the site keeping us out? A browser check page (any HTTP
   code), a 403 or a 429. Returns the reason, or null. */
export function blockedWhy(r) {
  if (!r || r.closed || r.error) return null;
  const body = String(r.body || "");
  if (/verify your browser/i.test(title(body)) || /la-verify|verify your browser/i.test(body.slice(0, 20000)))
    return "lastasylum.gg showed a browser check instead of the page (HTTP " + r.code + ")";
  if (r.code === 403 || r.code === 429) return "lastasylum.gg refused the page (HTTP " + r.code + ")";
  return null;
}

/* k10: the dashboard's nightly sweep, for the alliances a reading covers.
   raw: the store's answer ({values: {key: value}}, the value a JSON string or
   an object) or the sweep itself. An alliance is used only if the sweep read
   it at most TRACKER_MAX_AGE_HOURS before nowMs, and only the players read in
   that alliance's newest sweep day. Matched by tag, exactly as the site's
   alliance list writes it. Players: [aid, kills, power, castle], as the site's. */
export function trackerReading(raw, items, nowMs, minAtMs) {
  let x = raw;
  try {
    if (x && x.values) x = x.values[TRACKER_KEY];
    if (typeof x === "string") x = JSON.parse(x);
  } catch (e) { return { ok: false, error: "the sweep could not be read as JSON" }; }
  if (!x || typeof x !== "object" || !x.al || !x.pl) return { ok: false, error: "no sweep in the answer" };
  if (Number(x.server) !== SERVER) return { ok: false, error: "the sweep is for server " + x.server };
  const out = { at: null, source: "api.lastasylumtracker.com via the alliance dashboard", alliances: {}, players: {}, stale: [], absent: [] };
  const byTag = {};
  Object.keys(x.pl).forEach((pid) => {
    const p = x.pl[pid];
    if (!p || !p.t || !/^\d+$/.test(pid)) return;
    (byTag[p.t] = byTag[p.t] || []).push([pid, p]);
  });
  let newest = 0;
  const viaSite = [];
  items.forEach((it0) => {
    // k13: a list that still carries an old tag means the alliance's current one.
    const it = !x.al[it0.tag] && x.tags && Object.hasOwn(x.tags, it0.tag) && x.al[x.tags[it0.tag]] ? { ...it0, tag: x.tags[it0.tag] } : it0;
    const al = x.al[it.tag];
    const at = al && Date.parse(al.lastAt);
    if (!al || !isFinite(at)) { out.absent.push(it.tag); return; }
    if (nowMs - at > TRACKER_MAX_AGE_HOURS * 3600000 || at > nowMs + 600000 || (minAtMs && at < minAtMs)) { out.stale.push(it.tag); return; }
    const rows = byTag[it.tag] || [];
    const day = rows.reduce((m, r) => (r[1].d && r[1].d > m ? r[1].d : m), "");
    const mine = rows.filter((r) => r[1].d === day);
    if (!mine.length) { out.absent.push(it.tag); return; }
    let power = 0;
    mine.forEach(([pid, p]) => {
      out.players[pid] = [it.aid, typeof p.k === "number" ? p.k : null, typeof p.p === "number" ? p.p : null, typeof p.lv === "number" ? p.lv : null];
      if (typeof p.p === "number") power += p.p;
    });
    out.alliances[it.aid] = { tag: it.tag, name: al.name || it.name, members: mine.length, power };
    // k12: the dashboard's failover read this alliance from lastasylum.gg, not the tracker.
    if (al.src) { out.alliances[it.aid].src = String(al.src); viaSite.push(it.tag); }
    if (at > newest) newest = at;
  });
  if (!Object.keys(out.alliances).length) return { ok: false, error: "none of the alliances is in a sweep of the last " + TRACKER_MAX_AGE_HOURS + " hours" + (out.stale.length ? " (stale: " + out.stale.join(", ") + ")" : "") };
  out.at = new Date(newest).toISOString();
  if (viaSite.length) out.source += "; " + viaSite.length + " alliance(s) read from lastasylum.gg by the dashboard's failover (" + viaSite.slice(0, 8).join(", ") + ")";
  return Object.assign({ ok: true }, out);
}

/* k11: the sweep as a whole reading. Every alliance swept after minAtMs and at
   most TRACKER_MAX_AGE_HOURS before nowMs, whose players (newest sweep day)
   hold at least MIN_ALLIANCE_KILLS kills, up to MAX_ALLIANCES by kills. Keyed
   by the lastasylum.gg id an earlier reading gave that tag, else "t:<tag>". */
export function sweepReading(raw, nowMs, minAtMs, known) {
  let x = raw;
  try {
    if (x && x.values) x = x.values[TRACKER_KEY];
    if (typeof x === "string") x = JSON.parse(x);
  } catch (e) { return { ok: false, error: "the sweep could not be read as JSON" }; }
  if (!x || typeof x !== "object" || !x.al || !x.pl) return { ok: false, error: "no sweep in the answer" };
  const day = {}, kills = {};
  Object.keys(x.pl).forEach((pid) => { const p = x.pl[pid]; if (p && p.t && p.d && (!day[p.t] || p.d > day[p.t])) day[p.t] = p.d; });
  Object.keys(x.pl).forEach((pid) => { const p = x.pl[pid]; if (p && p.t && p.d === day[p.t] && typeof p.k === "number") kills[p.t] = (kills[p.t] || 0) + p.k; });
  const tags = Object.keys(x.al).filter((t) => (kills[t] || 0) >= MIN_ALLIANCE_KILLS)
    .sort((a, b) => (kills[b] || 0) - (kills[a] || 0)).slice(0, MAX_ALLIANCES);
  if (!tags.length) return { ok: false, error: "no alliance in the sweep" };
  // k13: the sweep carries the alliance id, so a new tag keeps its week-to-week line; known[] for older sweeps.
  // An alliance kept as "t:<tag>" so far stays under that key: its earlier readings are there.
  const seen = new Set(Object.values(known || {}));
  const aidOf = (t) => {
    const id = /^\d{4,}$/.test(String(x.al[t].id || "")) ? String(x.al[t].id) : null;
    const k = (known && known[t]) || null;
    if (id && (seen.has(id) || /^\d+$/.test(k || ""))) return id; // a freed tag taken by another alliance is that other alliance
    return k || id || "t:" + t;
  };
  const items = tags.map((t) => ({ aid: aidOf(t), tag: t, name: x.al[t].name }));
  const r = trackerReading(x, items, nowMs, minAtMs);
  if (!r.ok) return { ok: false, error: r.error + " — not after the KvK yet, or the nightly sweep did not run" };
  if (r.stale.length > tags.length / 2) return { ok: false, error: "the sweep is not fresh for " + r.stale.length + " of " + tags.length + " alliances (" + r.stale.slice(0, 5).join(", ") + ") — not after the KvK yet, or the nightly sweep did not run" };
  return r;
}

/* k11: tag -> lastasylum.gg alliance id, from the readings kept (newest wins). */
export function knownAids(data) {
  const out = {};
  const take = (als) => Object.keys(als || {}).forEach((aid) => { const a = als[aid]; if (a && a.tag && (/^\d+$/.test(aid) || (/^t:/.test(aid) && !/^\d+$/.test(out[a.tag] || "")))) out[a.tag] = aid; });
  (data.weeks || []).forEach((w) => take(w.alliances));
  if (data.latest) { take(data.latest.alliances); if (data.latest.trk) take(data.latest.trk.alliances); }
  return out;
}

async function fetchTracker(fetchImpl) {
  const url = (env("KVK_TRACKER_URL") || "").trim() || TRACKER_URL;
  const res = await fetchImpl(url, { headers: { accept: "application/json", "user-agent": userAgent() }, signal: AbortSignal.timeout(TRACKER_TIMEOUT_MS) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return JSON.parse(await res.text());
}

export function emptyData() {
  return { v: 1, server: SERVER, matches: [], weeks: [], latest: null, pending: null, captures: {}, collector: {} };
}

/* ═══════════════════════════════ one run ══════════════════════════════════ */

function env(name) {
  try { if (typeof Netlify !== "undefined" && Netlify.env) { const v = Netlify.env.get(name); if (v !== undefined) return v; } } catch (e) { /* not on Netlify */ }
  return typeof process !== "undefined" && process.env ? process.env[name] : undefined;
}

function userAgent() {
  const contact = (env("KVK_CONTACT") || "").trim();
  return UA_TOKEN + "/1.0 (server " + SERVER + " city register; weekly script, about 15 pages a week" + (contact ? "; contact: " + contact : "") + ")";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(path, fetchImpl) {
  const res = await fetchImpl(BASE + path, {
    headers: { "user-agent": userAgent(), accept: "text/html,text/plain" },
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  const body = await res.text();
  return { code: res.status, body: body.length > MAX_BYTES ? "" : body, tooBig: body.length > MAX_BYTES };
}

/* Does the work for one run against `data` (changed in place) and says what
   happened. Pure apart from fetchImpl and the clock, so tests can drive it. */
export async function runOnce(data, opts) {
  const nowMs = opts.now;
  const fetchImpl = opts.fetch;
  const report = { at: new Date(nowMs).toISOString(), version: VERSION, pages: [], notes: [], changed: false };
  data.collector = data.collector || {};
  data.captures = data.captures || {};
  data.weeks = data.weeks || [];

  const due = readingDue(data, nowMs);
  report.due = due.why;
  if (!due.due) return report;

  const fail = (msg) => {
    report.ok = false;
    report.notes.push(msg);
    data.collector.failAt = report.at;
    const errs = (data.collector.errors || []).concat([{ at: report.at, error: msg }]);
    data.collector.errors = errs.slice(-KEEP_ERRORS);
    data.collector.lastRun = { at: report.at, ok: false, note: msg };
    report.changed = true;
    return report;
  };
  if (data.pending) { data.pending = null; report.notes.push("an unfinished k10 reading was dropped"); }

  // 1. The tracker sweep: the whole reading.
  const sat = lastSaturday(nowMs);
  const minAt = berlinInstant(sat, 17, 0);
  let raw;
  try { raw = await fetchTracker(fetchImpl); }
  catch (e) {
    report.pages.push({ path: "tracker sweep", ok: false, error: String(e).slice(0, 140) });
    return fail("tracker sweep could not be fetched (" + String(e).slice(0, 120) + ") — nothing was read");
  }
  const t = sweepReading(raw, nowMs, nowMs >= minAt ? minAt : 0, knownAids(data));
  if (!t.ok) { report.pages.push({ path: "tracker sweep", ok: false, error: t.error }); return fail("tracker sweep: " + t.error); }
  const prevSweep = data.latest ? (data.latest.src === "tracker" ? data.latest.at : data.latest.trk && data.latest.trk.at) : null;
  if (prevSweep && Date.parse(t.at) <= Date.parse(prevSweep)) return fail("tracker sweep: no sweep newer than the last reading's (" + prevSweep + ")");
  report.pages.push({ path: "tracker sweep", ok: true, rows: Object.keys(t.players).length,
    warnings: t.stale.length || t.absent.length ? ["not in a fresh sweep: " + t.stale.concat(t.absent).join(", ")] : undefined });

  // 2. The Kingdom War week: the one lastasylum.gg page left. Best effort.
  if (data.latest && !data.captures[sat] && nowMs >= minAt) await readCaptures(data, sat, fetchImpl, report);

  // 3. The reading, the week, the status.
  report.changed = true;
  const cur = { at: t.at, readAt: report.at, src: "tracker", source: t.source, alliances: t.alliances, players: t.players, skipped: [] };
  carryTracker(data.latest, cur, nowMs);
  let missing = [];
  if (data.latest && (data.latest.players || data.latest.trk)) {
    const w = weekFrom(data.latest, cur);
    missing = w.missing || [];
    data.weeks.push(w);
    data.weeks = data.weeks.slice(-KEEP_WEEKS);
    report.notes.push("week recorded: " + w.kvk.join(", ") + (missing.length ? " — partial, no figures for " + missing.map((m) => m.tag).join(", ") : ""));
  } else {
    report.notes.push("baseline reading stored; the first week appears after the next KvK");
  }
  data.latest = cur;
  delete data.collector.failAt;
  const n = Object.keys(t.alliances).length;
  data.collector.lastRun = { at: report.at, ok: true, partial: missing.length ? true : undefined,
    note: "reading finished: " + n + " alliances from the tracker sweep of " + t.at +
      (missing.length ? "; no figures for " + missing.map((m) => m.tag).join(", ") : "") +
      (report.capturesNote ? "; Kingdom War page: " + report.capturesNote : "") };
  data.collector.lastOkAt = report.at;
  report.ok = true;
  return report;
}

/* k11: the Kingdom War week page, robots.txt first. A failure is noted, never
   fatal: the reading does not depend on it. */
async function readCaptures(data, sat, fetchImpl, report) {
  const path = LANG + "/leaderboard/kings/kvk?w=" + sat;
  let rules;
  try {
    const r = await fetchPage("/robots.txt", fetchImpl);
    rules = r.code === 200 ? parseRobots(r.body) : r.code === 404 ? [] : null;
  } catch (e) { rules = null; }
  if (rules === null) { report.capturesNote = "robots.txt could not be read — not asked"; return; }
  if (!robotsAllows(rules, [UA_TOKEN], path)) { report.capturesNote = "closed to scripts by robots.txt"; return; }
  let r;
  try { r = await fetchPage(path, fetchImpl); } catch (e) { report.capturesNote = "could not be fetched"; report.pages.push({ path, ok: false, error: report.capturesNote }); return; }
  const why = blockedWhy(r) || (r.code !== 200 ? "HTTP " + r.code : r.tooBig ? "page too large" : null);
  if (why) { report.capturesNote = why; report.pages.push({ path, ok: false, error: why }); return; }
  const out = parseCaptures(r.body);
  if (!out.ok) { report.capturesNote = out.error; report.pages.push({ path, ok: false, error: out.error }); return; }
  data.captures[sat] = { readAt: report.at, rows: out.rows, held: out.held || [] };
  report.pages.push({ path, ok: true, rows: out.rows.length });
}

/* k11: an alliance in the last reading's sweep but not in this one keeps that
   reading as baseline (carried, up to CARRY_MAX_DAYS) and is named as skipped. */
export function carryTracker(prev, cur, nowMs) {
  const PT = partOf(prev, "tracker");
  if (!PT) return cur;
  Object.keys(PT.alliances).forEach((aid) => {
    if (cur.alliances[aid]) return;
    const was = PT.alliances[aid];
    const since = was.carried || PT.at;
    if (nowMs - Date.parse(since) > CARRY_MAX_DAYS * 86400000) return;
    cur.alliances[aid] = Object.assign({}, was, { carried: since });
    cur.skipped.push({ aid, tag: was.tag, why: "not in a fresh tracker sweep" });
    Object.keys(PT.players).forEach((pid) => { const x = PT.players[pid]; if (x[0] === aid && !cur.players[pid]) cur.players[pid] = x; });
  });
  return cur;
}

/* ═══════════════════════════════ GitHub ═══════════════════════════════════ */

async function gh(path, init) {
  const res = await fetch("https://api.github.com/repos/" + env("GITHUB_REPO") + path, {
    ...init,
    headers: {
      authorization: "Bearer " + env("GITHUB_TOKEN"),
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "server75-city-register-kvk"
    }
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch (e) { /* leave null */ }
  return { ok: res.ok, status: res.status, body };
}

async function readData(branch) {
  const r = await gh("/contents/" + DATA_PATH + "?ref=" + encodeURIComponent(branch));
  if (r.status === 404) return { data: emptyData(), sha: null };
  if (!r.ok) throw new Error("GitHub read failed: HTTP " + r.status);
  const raw = Buffer.from(String(r.body.content || "").replace(/\n/g, ""), "base64").toString("utf8");
  return { data: JSON.parse(raw), sha: r.body.sha };
}

async function writeData(data, sha, branch, message) {
  const content = Buffer.from(JSON.stringify(data, null, 1) + "\n", "utf8").toString("base64");
  const r = await gh("/contents/" + DATA_PATH, {
    method: "PUT",
    body: JSON.stringify({ message, content, branch, ...(sha ? { sha } : {}) })
  });
  if (!r.ok) throw new Error("GitHub write failed: HTTP " + r.status + (r.body && r.body.message ? " — " + r.body.message : ""));
}

export function commitMessage(report, data) {
  if (data.pending) return "KvK data: reading in progress (" + data.pending.queue.length + " pages left)";
  if (report.ok === false) return "KvK data: collector run failed — " + (report.notes[0] || "see status");
  const w = data.weeks[data.weeks.length - 1];
  if (!(w && w.to === (data.latest && data.latest.at))) return "KvK data: baseline reading stored";
  return "KvK data: week recorded (" + (w.kvk.join(", ") || "no KvK in range") + ")" +
    (w.missing && w.missing.length ? " — partial, " + w.missing.length + " alliance" + (w.missing.length === 1 ? "" : "s") + " not read" : "");
}

export default async function kvkCollect() {
  const branch = env("GITHUB_BRANCH") || "main";
  const dry = env("KVK_DRY_RUN") === "1";
  if (!env("GITHUB_TOKEN") || !env("GITHUB_REPO")) {
    console.log("kvk-collect: GITHUB_TOKEN or GITHUB_REPO is not set — nothing done");
    return new Response("not configured", { status: 500 });
  }
  let file;
  try { file = await readData(branch); }
  catch (e) { console.log("kvk-collect: " + e.message); return new Response(e.message, { status: 502 }); }

  const report = await runOnce(file.data, { now: Date.now(), fetch });
  console.log("kvk-collect " + VERSION + (dry ? " DRY RUN" : "") + ": " + report.due);
  report.pages.forEach((pg) => console.log("  " + (pg.ok ? "ok   " : "FAIL ") + pg.path + (pg.rows !== undefined ? " — " + pg.rows + " rows" : "") + (pg.error ? " — " + pg.error : "") + (pg.warnings ? " — note: " + pg.warnings.join("; ") : "")));
  report.notes.forEach((n) => console.log("  note: " + n));

  if (!report.changed) return new Response("nothing due", { status: 200 });
  if (dry) {
    const w = file.data.weeks[file.data.weeks.length - 1];
    if (file.data.latest && !file.data.pending) {
      Object.values(file.data.latest.alliances).slice(0, 14).forEach((a) => console.log("  [" + a.tag + "] " + a.members + " members, power " + a.power));
    }
    if (w) console.log("  latest week: " + JSON.stringify(w).slice(0, 600));
    console.log("DRY RUN — nothing was written.");
    return new Response("dry run", { status: 200 });
  }
  try {
    await writeData(file.data, file.sha, branch, commitMessage(report, file.data));
    console.log("  written: " + DATA_PATH);
  } catch (e) {
    console.log("kvk-collect: " + e.message + " — this run's reading is lost and will be repeated");
    return new Response(e.message, { status: 502 });
  }
  return new Response("ok", { status: 200 });
}

/* Every hour at :17. Almost every run returns at once; see readingDue. */
export const config = { schedule: "17 * * * *" };
