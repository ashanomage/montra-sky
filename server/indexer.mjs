// Montra Sky indexer (pm2 montrasky-indexer on the VPS).
// 1. every Elysium launch, from the factory's logs (10k-block windows)
// 2. every transfer of every Elysium token: for each 10k window, the PoolManager's Swap events say which pools traded,
//    then those tokens' Transfer logs are read (99 addresses a call). Tokens launched in the window and the big communities
//    are always read, so wallet-to-wallet sends of the big tokens are never missed.
// 3. then it follows the chain head and writes the live feed (buys, sells, sends) for the shooting stars.
import { spawn } from "node:child_process";
import { open, kvGet, kvSet, call, logs, head, api, log, sleep, topicAddr, hexNum, units, rpcCalls,
  FACTORY, LAUNCH, TRANSFER, PM, SWAP, ZERO, DIR } from "./lib.mjs";

const db = open();
const W = 10000;

// ------------------------------------------------------------------ address ids (memory cache over the addr table)
const ids = new Map();
const insAddr = db.prepare("INSERT INTO addr(a) VALUES(?) ON CONFLICT(a) DO NOTHING");
const selAddr = db.prepare("SELECT id FROM addr WHERE a=?");
function idOf(a) {
  let id = ids.get(a);
  if (id) return id;
  insAddr.run(a);
  id = selAddr.get(a).id;
  if (ids.size > 1_500_000) ids.clear();
  ids.set(a, id);
  return id;
}
const ZERO_ID = idOf(ZERO);

// ------------------------------------------------------------------ tokens
const tokByAddr = new Map(), tokByPool = new Map(), tokById = new Map();
function loadTokens() {
  for (const t of db.prepare("SELECT id, a, pool, block FROM token").all()) remember(t);
}
function remember(t) { tokByAddr.set(t.a, t); if (t.pool) tokByPool.set(t.pool, t); tokById.set(t.id, t); }
const insTok = db.prepare("INSERT INTO token(a, pool, creator, block, ts, tx) VALUES(?,?,?,?,?,?) ON CONFLICT(a) DO NOTHING");
const selTok = db.prepare("SELECT id, a, pool, block FROM token WHERE a=?");
function addLaunch(l) {
  const a = topicAddr(l.topics[1]);
  if (tokByAddr.has(a)) return;
  insTok.run(a, (l.topics[3] ?? "").toLowerCase(), idOf(topicAddr(l.topics[2])), hexNum(l.blockNumber), hexNum(l.blockTimestamp) * 1000, l.transactionHash);
  remember(selTok.get(a));
}

// ------------------------------------------------------------------ phase 1: launches
async function scanLaunches(hi) {
  const lo = kvGet(db, "launch_lo"); // lowest window start done (scanning backwards from the head)
  let s = lo ?? Math.floor(hi / W) * W;
  let empty = kvGet(db, "launch_empty", 0);
  const top = kvGet(db, "launch_hi", s);
  // first catch up anything above the old top (restart after downtime)
  for (let a = top; a <= hi; a += W) {
    for (const l of await logs({ address: FACTORY, topics: [LAUNCH] }, a, Math.min(hi, a + W - 1))) addLaunch(l);
  }
  kvSet(db, "launch_hi", Math.floor(hi / W) * W);
  if (kvGet(db, "launch_done")) return;
  log("launch scan from", s, "down");
  while (empty < 300 && s > 0) {
    const batch = [s - W, s - 2 * W].filter((x) => x >= 0);
    const got = await Promise.all(batch.map((a) => logs({ address: FACTORY, topics: [LAUNCH] }, a, a + W - 1)));
    db.exec("BEGIN");
    for (const L of got) { for (const l of L) addLaunch(l); empty = L.length ? 0 : empty + 1; }
    s = batch.at(-1);
    kvSet(db, "launch_lo", s); kvSet(db, "launch_empty", empty);
    db.exec("COMMIT");
    if ((s / W) % 50 === 0) log("launches: window", s, "tokens", tokByAddr.size, "empty run", empty, "rpc", rpcCalls);
  }
  kvSet(db, "launch_done", true);
  log("launch scan done:", tokByAddr.size, "tokens");
}

// ------------------------------------------------------------------ the feed: prices, and the communities read in every window
let feed = kvGet(db, "feed", { at: 0, tokens: {} });
let always = new Set(kvGet(db, "always", []));
async function refreshFeed() {
  const tokens = {};
  for (const sort of ["mcap", "holders"]) {
    for (let page = 1; page <= 24; page++) {
      let r; try { r = await api(`/api/tokens?sort=${sort}&limit=100&page=${page}`); } catch { break; }
      for (const t of r.tokens ?? []) tokens[t.address.toLowerCase()] = { s: t.symbol, n: t.name, i: t.imageUrl, p: t.priceUsd ?? 0, m: t.marketCapUsd ?? 0, h: t.holders ?? 0, g: t.graduation?.graduatedAt ?? null, l: t.launchedAt, q: t.quote?.symbol, sup: t.supply, bu: t.burned, c: t.creator };
      if (!r.tokens?.length || page >= (r.pages ?? 24)) break;
    }
  }
  if (Object.keys(tokens).length < 100) return;
  feed = { at: Date.now(), tokens };
  kvSet(db, "feed", feed);
  const ranked = Object.entries(tokens).filter(([a]) => tokByAddr.has(a));
  const byH = ranked.slice().sort((a, b) => b[1].h - a[1].h).slice(0, 220).map((x) => x[0]);
  const byM = ranked.slice().sort((a, b) => b[1].m - a[1].m).slice(0, 120).map((x) => x[0]);
  always = new Set([...byH, ...byM]);
  kvSet(db, "always", [...always]);
  log("feed:", Object.keys(tokens).length, "tokens priced;", always.size, "always read");
}

// tokens sorted by launch block, for "launched inside this window"
let sorted = [], sortedSize = -1;
function launchedIn(a, b) {
  if (sortedSize !== tokByAddr.size) { sorted = [...tokByAddr.values()].sort((x, y) => x.block - y.block); sortedSize = tokByAddr.size; }
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m].block < a) lo = m + 1; else hi = m; }
  const out = [];
  for (let i = lo; i < sorted.length && sorted[i].block <= b; i++) out.push(sorted[i]);
  return out;
}

// ------------------------------------------------------------------ phase 2: transfers of one window
const insX = db.prepare("INSERT INTO xfer(tok, f, t, amt, block, ts, tx) VALUES(?,?,?,?,?,?,?)");
const upBal = db.prepare("INSERT INTO bal(tok, w, b) VALUES(?,?,?) ON CONFLICT(tok, w) DO UPDATE SET b = b + excluded.b");
const upSeen = db.prepare(`UPDATE addr SET
  first_ts = CASE WHEN first_block IS NULL OR ? < first_block THEN ? ELSE first_ts END,
  first_block = CASE WHEN first_block IS NULL OR ? < first_block THEN ? ELSE first_block END,
  last_block = CASE WHEN last_block IS NULL OR ? > last_block THEN ? ELSE last_block END WHERE id=?`);

// tokens whose whole history below the tail was read by deep.mjs: the backfill must not count them again
const deep = new Set(kvGet(db, "deep", []));
async function windowLogs(a, b, backfilling = false) {
  const swaps = await logs({ address: PM, topics: [SWAP] }, a, b);
  const act = new Set();
  for (const l of swaps) { const t = tokByPool.get(l.topics[1].toLowerCase()); if (t) act.add(t.a); }
  for (const t of launchedIn(a, b)) act.add(t.a);
  for (const x of always) { const t = tokByAddr.get(x); if (t && t.block <= b) act.add(x); }
  const list = [...act].filter((x) => !(backfilling && deep.has(x)));
  const out = [];
  for (let i = 0; i < list.length; i += 99) {
    out.push(...(await logs({ address: list.slice(i, i + 99), topics: [TRANSFER] }, a, b)));
  }
  return { transfers: out, tokens: list.length, swaps: swaps.length };
}

function writeTransfers(L, live) {
  const seen = new Map();
  const events = [];
  for (const l of L) {
    const t = tokByAddr.get(l.address.toLowerCase());
    if (!t || l.topics.length < 3) continue;
    const amt = units(l.data);
    if (!amt) continue;
    const fa = topicAddr(l.topics[1]), ta = topicAddr(l.topics[2]);
    const f = idOf(fa), to = idOf(ta);
    const block = hexNum(l.blockNumber), ts = hexNum(l.blockTimestamp) * 1000;
    insX.run(t.id, f, to, amt, block, ts, Buffer.from(l.transactionHash.slice(2), "hex"));
    if (f !== ZERO_ID) upBal.run(t.id, f, -amt);
    upBal.run(t.id, to, amt);
    for (const w of [f, to]) { const s = seen.get(w); if (!s) seen.set(w, [block, ts, block]); else { if (block < s[0]) { s[0] = block; s[1] = ts; } if (block > s[2]) s[2] = block; } }
    if (live) events.push({ t, fa, ta, f, to, amt, ts, tx: l.transactionHash });
  }
  for (const [w, s] of seen) upSeen.run(s[0], s[1], s[0], s[0], s[2], s[2], w);
  return events;
}

async function backfill(hiWindow) {
  const first = db.prepare("SELECT MIN(block) m FROM token").get().m;
  if (first == null) return;
  const done = new Set(db.prepare("SELECT s FROM chunk WHERE kind='x'").all().map((r) => r.s));
  const todo = [];
  for (let s = Math.floor(first / W) * W; s < hiWindow; s += W) if (!done.has(s)) todo.push(s);
  log("backfill:", todo.length, "windows to read");
  let n = 0, xs = 0;
  const t0 = Date.now();
  const markChunk = db.prepare("INSERT INTO chunk(s, kind, n) VALUES(?, 'x', ?) ON CONFLICT(s) DO NOTHING");
  await Promise.all([0, 1].map(async (lane) => {
    while (todo.length) {
      const s = todo.shift();
      let r;
      try { r = await windowLogs(s, s + W - 1, true); } catch (e) { log("window", s, "failed:", e.message); todo.push(s); await sleep(5000); continue; }
      db.exec("BEGIN");
      try { writeTransfers(r.transfers, false); markChunk.run(s, r.transfers.length); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
      n++; xs += r.transfers.length;
      if (n % 25 === 0) {
        const rate = n / ((Date.now() - t0) / 1000);
        log(`backfill ${n} windows (${todo.length} left, ~${Math.round(todo.length / rate / 60)} min), ${xs} transfers, rpc ${rpcCalls}`);
        kvSet(db, "progress", { done: done.size + n, left: todo.length, transfers: xs, at: Date.now() });
      }
    }
  }));
  kvSet(db, "progress", { done: done.size + n, left: 0, at: Date.now() });
  log("backfill done");
}

// ------------------------------------------------------------------ live tail: what kind of address is this? (contract or wallet)
const kindStmt = db.prepare("SELECT kind FROM addr WHERE id=?");
const setKind = db.prepare("UPDATE addr SET kind=? WHERE id=?");
async function kindOf(id, a) {
  const k = kindStmt.get(id)?.kind ?? 0;
  if (k) return k;
  if (a === ZERO) return 2;
  let code = "0x";
  try { code = await call("eth_getCode", [a, "latest"]); } catch { return 0; }
  const kind = code && code !== "0x" && !/^0xef0100[0-9a-f]{40}$/i.test(code) ? 2 : 1; // EIP-7702 wallets are wallets
  setKind.run(kind, id);
  return kind;
}
const insLive = db.prepare("INSERT INTO live(ts, kind, tok, f, t, amt, usd, tx) VALUES(?,?,?,?,?,?,?,?)");
async function emit(events) {
  // collapse each tx to one event per (token, wallet): the router hop in the middle is not a trade
  for (const e of events) {
    const kf = e.fa === ZERO ? 2 : await kindOf(e.f, e.fa);
    const kt = await kindOf(e.to, e.ta);
    let kind = null;
    if (kf === 2 && kt === 1) kind = e.fa === ZERO ? "mint" : "buy";
    else if (kf === 1 && kt === 2) kind = "sell";
    else if (kf === 1 && kt === 1) kind = "send";
    if (!kind || kind === "mint") continue;
    const p = feed.tokens[e.t.a]?.p ?? 0;
    insLive.run(e.ts || Date.now(), kind, e.t.id, e.f, e.to, e.amt, e.amt * p, e.tx);
  }
  db.prepare("DELETE FROM live WHERE id < (SELECT MAX(id) - 5000 FROM live)").run();
}

async function tail() {
  let next = kvGet(db, "tail");
  for (;;) {
    try {
      const h = (await head()) - 2;
      if (next == null) next = h - 50;
      if (h >= next) {
        const b = Math.min(h, next + 2000);
        const launches = await logs({ address: FACTORY, topics: [LAUNCH] }, next, b);
        db.exec("BEGIN"); for (const l of launches) addLaunch(l); db.exec("COMMIT");
        const r = await windowLogs(next, b);
        db.exec("BEGIN");
        let ev;
        try { ev = writeTransfers(r.transfers, true); kvSet(db, "tail", b + 1); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
        next = b + 1;
        if (ev.length) await emit(ev.slice(-400));
      }
    } catch (e) { log("tail:", e.message); }
    await sleep(2500);
  }
}

// ------------------------------------------------------------------ snapshots (a separate process: heavy reads, no writes here)
let snapping = false;
function snapshot() {
  if (snapping) return;
  snapping = true;
  const p = spawn(process.execPath, [new URL("./snapshot.mjs", import.meta.url).pathname], { stdio: "inherit" });
  p.on("exit", (c) => { snapping = false; log("snapshot exit", c); });
}

// ------------------------------------------------------------------ main
loadTokens();
log("tokens known:", tokByAddr.size);
const h0 = await head();
await scanLaunches(h0);
await refreshFeed().catch((e) => log("feed:", e.message));
setInterval(() => refreshFeed().catch((e) => log("feed:", e.message)), 15 * 60e3);
// windows below the live tail's start are backfilled; the tail takes it from there
if (kvGet(db, "tail") == null) kvSet(db, "tail", Math.floor(h0 / W) * W);
const tailStart = kvGet(db, "tail");
const tailing = tail();
// star sets every 30 minutes from the start: the sky fills in while the history is read
setTimeout(snapshot, 60e3);
setInterval(snapshot, 30 * 60e3);
await backfill(Math.floor(tailStart / W) * W);
kvSet(db, "backfilled", true);
snapshot();
await tailing;
