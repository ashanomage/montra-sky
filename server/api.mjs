// Montra Sky API (pm2 montrasky-api, 127.0.0.1:8794, behind Caddy at /api/*).
// Reads the index the indexer writes. Everything here is an on-chain heuristic: wallets are "linked by transfers", never "the same person".
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { open, kvGet, call, api as montra, log, starPos, spreadFor, ZERO, DEAD, PM, DIR, WWW } from "./lib.mjs";

const PORT = 8794;
const db = open(DIR + "/sky.db", true);
const q = (sql) => db.prepare(sql);
const isAddr = (s) => /^0x[0-9a-f]{40}$/.test(s);

// ------------------------------------------------------------------ the current star set (reverse map: wallet id -> star index)
let snap = { ver: null, order: null, rev: null, centers: null, homecount: null, meta: null };
function loadSnap() {
  try {
    const { ver } = JSON.parse(readFileSync(`${WWW}/data/latest.json`, "utf8"));
    if (ver === snap.ver) return;
    const ob = readFileSync(`${DIR}/snap/${ver}.order`);
    const order = new Int32Array(ob.buffer, ob.byteOffset, ob.length / 4);
    let max = 0; for (const w of order) if (w > max) max = w;
    const rev = new Int32Array(max + 1).fill(-1);
    order.forEach((w, i) => (rev[w] = i));
    const cb = readFileSync(`${DIR}/snap/${ver}.centers`), hb = readFileSync(`${DIR}/snap/${ver}.homecount`);
    const meta = JSON.parse(readFileSync(`${WWW}/data/${ver}/meta.json`, "utf8"));
    const pos = new Int16Array(order.length * 3);
    let at = 0;
    meta.chunks.forEach((n, k) => { const b = readFileSync(`${WWW}/data/${ver}/s${k}.bin`); pos.set(new Int16Array(b.buffer, b.byteOffset, n * 3), at * 3); at += n; });
    snap = { ver, order, rev, pos, centers: new Float32Array(cb.buffer, cb.byteOffset, cb.length / 4), homecount: new Uint32Array(hb.buffer, hb.byteOffset, hb.length / 4), meta };
    log("star set", ver, order.length);
  } catch (e) { if (snap.ver == null) log("no star set yet:", e.message); }
}
const orders = new Map(); // older sets, for pages still showing them (the Pages build carries its own)
function orderFor(ver) {
  if (ver === snap.ver) return snap.order;
  if (orders.has(ver)) return orders.get(ver);
  const p = `${DIR}/snap/${ver}.order`;
  if (!/^\d{12}$/.test(ver) || !existsSync(p)) return null;
  const b = readFileSync(p); const o = new Int32Array(b.buffer, b.byteOffset, b.length / 4);
  if (orders.size > 6) orders.delete(orders.keys().next().value);
  orders.set(ver, o); return o;
}
loadSnap(); setInterval(loadSnap, 60e3);

// ------------------------------------------------------------------ helpers
const feed = () => kvGet(db, "feed", { tokens: {} }).tokens;
let feedCache = { at: 0, v: {} };
const F = () => { if (Date.now() - feedCache.at > 60e3) feedCache = { at: Date.now(), v: feed() }; return feedCache.v; };
const addrId = (a) => q("SELECT id, a, first_block, first_ts, last_block, kind FROM addr WHERE a=?").get(a);
const addrOf = (id) => q("SELECT a, kind FROM addr WHERE id=?").get(id);
const tokRow = (id) => q("SELECT id, a, block, ts, creator FROM token WHERE id=?").get(id);
const tokMeta = (a) => { const f = F()[a]; return f ? { s: f.s, n: f.n, i: f.i, p: f.p, m: f.m, h: f.h, g: f.g } : null; };
const hex = (b) => (b ? "0x" + Buffer.from(b).toString("hex") : null);
const PM_ID = q("SELECT id FROM addr WHERE a=?").get(PM)?.id ?? -1;
const NOT_STARS = [PM_ID, q("SELECT id FROM addr WHERE a=?").get(ZERO)?.id ?? -1, q("SELECT id FROM addr WHERE a=?").get(DEAD)?.id ?? -1].join(",");

/** Wallet or contract? eth_getCode in one batch for the unknown ones; cached in memory (the indexer owns the table). */
const kinds = new Map();
let kindsPausedUntil = 0;
async function kindsOf(list) {
  const need = list.filter((x) => !kinds.has(x.a) && !(x.kind > 0));
  for (const x of list) if (x.kind > 0) kinds.set(x.a, x.kind);
  // small batches; the RPC rate-limits per client, so stop at the first 429 and leave the rest unknown (unknown = wallet)
  if (Date.now() < kindsPausedUntil) return (a) => (a === ZERO || a === DEAD ? 3 : kinds.get(a) ?? 0);
  for (let i = 0; i < need.length; i += 20) {
    const part = need.slice(i, i + 20);
    try {
      const r = await fetch("https://rpc.montramarkets.xyz", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(part.map((x, k) => ({ jsonrpc: "2.0", id: k, method: "eth_getCode", params: [x.a, "latest"] }))), signal: AbortSignal.timeout(20000) });
      const j = await r.json();
      if (r.status === 429 || !Array.isArray(j)) { kindsPausedUntil = Date.now() + 1000 * (Number(j?.retryAfter ?? j?.error?.data?.retryAfter) || 30); break; }
      for (const res of Array.isArray(j) ? j : []) { const x = part[res.id]; if (x && typeof res.result === "string") kinds.set(x.a, isContractCode(res.result) ? 2 : 1); }
    } catch {}
  }
  if (kinds.size > 300000) kinds.clear();
  return (a) => (a === ZERO || a === DEAD ? 3 : kinds.get(a) ?? 0);
}

// EIP-7702 wallets carry a 23-byte delegation designator (0xef0100 + address): they are people, not contracts
const isContractCode = (c) => !!c && c !== "0x" && !/^0xef0100[0-9a-f]{40}$/i.test(c);
// unknown kind (getCode not answered yet): a wallet unless it is a hub (routers and pools touch hundreds of wallets)
const degStmt = () => q("SELECT COUNT(*) d FROM (SELECT DISTINCT t o FROM xfer WHERE f=? LIMIT 201)");
const isPersonish = (kindFn, a, id) => { const k = kindFn(a); if (k === 1) return true; if (k !== 0 || a === PM) return false; return degStmt().get(id).d <= 200; };
const cache = new Map();
async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 3000) cache.delete(cache.keys().next().value);
  return v;
}

// ------------------------------------------------------------------ a wallet, traced
const placeCache = new Map();
function placeOf(id) {
  if (!snap.ver || id == null || id === PM_ID) return null;
  if (id < snap.rev.length && snap.rev[id] >= 0) {
    const i = snap.rev[id], k = snap.meta.scale;
    return { ver: snap.ver, i, pos: [snap.pos[i * 3] * k, snap.pos[i * 3 + 1] * k, snap.pos[i * 3 + 2] * k].map((v) => Math.round(v * 100) / 100) };
  }
  const key = snap.ver + ":" + id;
  if (placeCache.has(key)) return placeCache.get(key);
  // not in the star set yet: place it the way the snapshot would (contracts holding thousands of tokens are not stars)
  const rows = q("SELECT b.tok, b.b, t.a FROM bal b JOIN token t ON t.id=b.tok WHERE b.w=? AND b.b > 1e-6 LIMIT 2001").all(id);
  let out = null;
  if (rows.length && rows.length <= 2000) {
    const toks = F();
    let best = -1, home = -1;
    for (const r of rows) { const v = r.b * (toks[r.a]?.p ?? 0) + r.b * 1e-15; if (v > best) { best = v; home = r.tok; } }
    if (home >= 0 && home * 3 + 2 < snap.centers.length) {
      const c = [snap.centers[home * 3], snap.centers[home * 3 + 1], snap.centers[home * 3 + 2]];
      out = { ver: snap.ver, i: -1, pos: starPos(id, c, spreadFor(snap.homecount[home] ?? 1), 1).map((v) => Math.round(v * 100) / 100) };
    }
  }
  if (placeCache.size > 50000) placeCache.clear();
  placeCache.set(key, out);
  return out;
}

function centerOf(tok) {
  if (!snap.centers || tok * 3 + 2 >= snap.centers.length) return null;
  return [snap.centers[tok * 3], snap.centers[tok * 3 + 1], snap.centers[tok * 3 + 2]].map((v) => Math.round(v * 10) / 10);
}

async function wallet(a) {
  const me = addrId(a);
  if (!me) return { a, known: false, progress: kvGet(db, "progress", null) };
  const toks = F();
  const holdings = q("SELECT b.tok, b.b, t.a, t.ts FROM bal b JOIN token t ON t.id=b.tok WHERE b.w=? AND b.b > 1e-6").all(me.id)
    .map((r) => { const m = toks[r.a]; return { a: r.a, b: r.b, usd: r.b * (m?.p ?? 0), s: m?.s ?? null, n: m?.n ?? null, i: m?.i ?? null, l: r.ts }; })
    .sort((x, y) => y.usd - x.usd || y.b - x.b);
  const xs = q(`SELECT x.tok, x.f, x.t, x.amt, x.block, x.ts, x.tx, t.a ta FROM xfer x JOIN token t ON t.id=x.tok WHERE x.f=? OR x.t=? ORDER BY x.block DESC LIMIT 400`).all(me.id, me.id);
  const ids = new Set(); for (const x of xs) { ids.add(x.f); ids.add(x.t); }
  const A = new Map([...ids].map((i) => [i, addrOf(i)]));
  const kind = await kindsOf([...A.values()].filter(Boolean).slice(0, 240));
  const transfers = xs.map((x) => {
    const out = x.f === me.id, other = A.get(out ? x.t : x.f)?.a;
    const m = toks[x.ta];
    return { dir: out ? "out" : "in", tok: x.ta, s: m?.s ?? null, i: m?.i ?? null, amt: x.amt, usd: x.amt * (m?.p ?? 0), other, otherKind: kind(other), ts: x.ts, tx: hex(x.tx) };
  });
  // counterparts that are wallets (not pools, routers or contracts): who it trades tokens with directly
  const cp = q(`SELECT o, SUM(n) n, SUM(outn) outn, MIN(first) first FROM (
      SELECT t o, COUNT(*) n, COUNT(*) outn, MIN(ts) first FROM xfer WHERE f=? GROUP BY t
      UNION ALL SELECT f o, COUNT(*) n, 0 outn, MIN(ts) first FROM xfer WHERE t=? GROUP BY f) GROUP BY o ORDER BY n DESC LIMIT 60`).all(me.id, me.id);
  const cpA = cp.map((r) => ({ ...r, a: addrOf(r.o)?.a })).filter((r) => r.a && r.a !== a);
  const k2 = await kindsOf(cpA.map((r) => ({ a: r.a, kind: 0 })));
  const linked = cpA.filter((r) => isPersonish(k2, r.a, r.o)).slice(0, 24).map((r) => ({ a: r.a, n: r.n, sent: r.outn, received: r.n - r.outn, first: r.first, star: placeOf(r.o) }));
  // first wallet that sent it Elysium tokens (an on-chain hint of who set it up), and the wallets whose first tokens came from it
  const firstIn = q("SELECT f, ts, tok FROM xfer WHERE t=? ORDER BY block ASC LIMIT 40").all(me.id);
  let fundedBy = null;
  if (firstIn.length) {
    const cand = firstIn.map((r) => ({ ...r, a: addrOf(r.f)?.a })).filter((r) => r.a);
    const k3 = await kindsOf(cand.map((r) => ({ a: r.a, kind: 0 })));
    const r = cand.find((c) => isPersonish(k3, c.a, c.f));
    if (r) fundedBy = { a: r.a, ts: r.ts, tok: tokRow(r.tok)?.a, star: placeOf(r.f) };
  }
  const outs = q("SELECT t, MIN(block) b FROM xfer WHERE f=? GROUP BY t ORDER BY b ASC LIMIT 300").all(me.id);
  const funded = [];
  for (const o of outs) {
    const first = q("SELECT f FROM xfer WHERE t=? ORDER BY block ASC LIMIT 1").get(o.t);
    if (first?.f === me.id) funded.push(o.t);
    if (funded.length >= 40) break;
  }
  const fA = funded.map((id) => ({ id, a: addrOf(id)?.a })).filter((x) => x.a);
  const k4 = await kindsOf(fA.map((x) => ({ a: x.a, kind: 0 })));
  const fundedList = fA.filter((x) => isPersonish(k4, x.a, x.id)).map((x) => ({ a: x.a, star: placeOf(x.id) }));
  // launches it created, and launches it bought inside the first ~10 seconds
  const created = q("SELECT a, ts FROM token WHERE creator=? ORDER BY ts DESC LIMIT 60").all(me.id).map((t) => ({ a: t.a, l: t.ts, ...(tokMeta(t.a) ?? {}) }));
  const early = q(`SELECT t.a, t.ts l, MIN(x.block) - t.block d FROM xfer x JOIN token t ON t.id=x.tok WHERE x.t=? AND x.block <= t.block + 80 GROUP BY x.tok ORDER BY t.ts DESC LIMIT 60`).all(me.id)
    .map((r) => ({ a: r.a, l: r.l, blocks: r.d, ...(tokMeta(r.a) ?? {}) }));
  const tok = q("SELECT COUNT(*) c FROM xfer WHERE f=? OR t=?").get(me.id, me.id).c;
  return {
    a, known: true, firstSeen: me.first_ts, firstBlock: me.first_block, lastBlock: me.last_block, transfersTotal: tok,
    star: placeOf(me.id), holdings: holdings.slice(0, 150), holdingsCount: holdings.length,
    transfers, linked, fundedBy, funded: fundedList, created, early, progress: kvGet(db, "progress", null),
  };
}

// ------------------------------------------------------------------ bubble map for a token
async function bubble(a) {
  const t = q("SELECT id, a, block, ts, creator FROM token WHERE a=?").get(a);
  const h = await montra(`/api/tokens/${a}/holders?limit=200`);
  const list = (h.holders ?? []).map((x) => ({ a: x.address.toLowerCase(), pct: x.pct, bal: Number(BigInt(x.balance)) / 1e18, creator: !!x.isCreator }));
  const kind = await kindsOf(list.map((x) => ({ a: x.a, kind: 0 })));
  const rows = list.map((x) => ({ ...x, id: addrId(x.a)?.id ?? null }));
  const byId = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));
  const idList = [...byId.keys()];
  const links = [];
  const parent = new Map(idList.map((i) => [i, i]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const unite = (x, y) => { const a1 = find(x), b1 = find(y); if (a1 !== b1) parent.set(a1, b1); };
  const isWallet = (r) => r.a !== PM && kind(r.a) !== 2 && kind(r.a) !== 3;
  if (idList.length) {
    const inList = idList.join(",");
    // direct transfers between two holders (any Elysium token)
    const direct = q(`SELECT f, t, COUNT(*) n, SUM(amt) amt, MIN(ts) first, GROUP_CONCAT(DISTINCT tok) toks FROM xfer WHERE f IN (${inList}) AND t IN (${inList}) AND f != t GROUP BY f, t`).all();
    for (const d of direct) {
      const A = byId.get(d.f), B = byId.get(d.t);
      if (!isWallet(A) || !isWallet(B)) continue;
      const toks = String(d.toks).split(",").slice(0, 6).map((x) => tokRow(Number(x))?.a).filter(Boolean).map((x) => F()[x]?.s ?? x.slice(0, 8));
      links.push({ s: A.a, t: B.a, n: d.n, first: d.first, via: null, toks });
      unite(d.f, d.t);
    }
    // one hop through a quiet wallet that is not a holder (sent to or received from 2+ holders, and touches few wallets overall)
    const hops = q(`SELECT o, GROUP_CONCAT(DISTINCT h) hs, COUNT(DISTINCT h) k FROM (
        SELECT t o, f h FROM xfer WHERE f IN (${inList}) AND t NOT IN (${inList})
        UNION ALL SELECT f o, t h FROM xfer WHERE t IN (${inList}) AND f NOT IN (${inList})) GROUP BY o HAVING k >= 2 ORDER BY k DESC LIMIT 120`).all();
    const mids = hops.map((r) => ({ ...r, a: addrOf(r.o)?.a })).filter((r) => r.a && r.o !== PM_ID);
    const k2 = await kindsOf(mids.map((r) => ({ a: r.a, kind: 0 })));
    for (const m of mids) {
      if (k2(m.a) === 2 || k2(m.a) === 3) continue;
      const deg = q("SELECT COUNT(DISTINCT o) d FROM (SELECT t o FROM xfer WHERE f=? UNION SELECT f o FROM xfer WHERE t=?)").get(m.o, m.o).d;
      if (deg > 40) continue; // a busy hub (exchange-like) proves nothing
      const hs = String(m.hs).split(",").map(Number).filter((x) => byId.has(x) && isWallet(byId.get(x)));
      for (let i = 1; i < hs.length; i++) { links.push({ s: byId.get(hs[0]).a, t: byId.get(hs[i]).a, n: 1, via: m.a, toks: [] }); unite(hs[0], hs[i]); }
    }
  }
  // clusters of 2+ linked wallets and their combined share
  const groups = new Map();
  for (const id of idList) { if (!isWallet(byId.get(id))) continue; const r = find(id); const g = groups.get(r) ?? []; g.push(byId.get(id).a); groups.set(r, g); }
  const pctOf = new Map(rows.map((r) => [r.a, r.pct]));
  const clusters = [...groups.values()].filter((g) => g.length >= 2).map((g) => ({ members: g, pct: g.reduce((s, x) => s + (pctOf.get(x) ?? 0), 0) })).sort((x, y) => y.pct - x.pct);
  // launch-window buyers and fresh wallets
  const early = new Map(), firstGet = new Map();
  if (t && idList.length) {
    for (const r of q(`SELECT t w, MIN(block) b FROM xfer WHERE tok=? AND t IN (${idList.join(",")}) GROUP BY t`).all(t.id)) firstGet.set(r.w, r.b);
    for (const [w, b] of firstGet) if (b <= t.block + 80) early.set(w, b - t.block);
  }
  const holders = rows.map((r) => {
    const k = kind(r.a);
    const fs = r.id ? q("SELECT first_block FROM addr WHERE id=?").get(r.id)?.first_block : null;
    const fg = r.id ? firstGet.get(r.id) : null;
    return {
      a: r.a, pct: r.pct, bal: r.bal, kind: k === 2 ? "contract" : k === 3 ? "burn" : "wallet", creator: r.creator || (t && r.id === t.creator),
      sniper: r.id != null && early.has(r.id), sniperBlocks: r.id != null ? early.get(r.id) ?? null : null,
      // new to Elysium: its first Elysium transfer came <~1 h before it got this token, inside the token's first day, and it holds 0.3%+
      fresh: fs != null && fg != null && t != null && fg - fs < 27000 && fg - t.block < 660000 && r.pct >= 0.3,
      pool: r.a === PM, star: r.id ? placeOf(r.id) : null,
    };
  });
  return {
    a, meta: tokMeta(a), launchTs: t?.ts ?? null, center: t ? centerOf(t.id) : null, count: h.count, top10Pct: h.top10Pct, inPoolPct: h.inPoolPct, creatorPct: h.creatorPct,
    holders, links, clusters, indexed: !!t, progress: kvGet(db, "progress", null),
  };
}

// ------------------------------------------------------------------ overlap of two communities
function overlap(a, b) {
  const ta = q("SELECT id FROM token WHERE a=?").get(a), tb = q("SELECT id FROM token WHERE a=?").get(b);
  if (!ta || !tb) return { a, b, error: "not indexed" };
  const na = q("SELECT COUNT(*) c FROM bal WHERE tok=? AND b > 1e-6").get(ta.id).c;
  const nb = q("SELECT COUNT(*) c FROM bal WHERE tok=? AND b > 1e-6").get(tb.id).c;
  const both = q("SELECT COUNT(*) c FROM bal x JOIN bal y ON y.w=x.w AND y.tok=? AND y.b > 1e-6 WHERE x.tok=? AND x.b > 1e-6").get(tb.id, ta.id).c;
  const sharedTop = q(`SELECT x.w, x.b ba, y.b bb FROM bal x JOIN bal y ON y.w=x.w AND y.tok=? AND y.b > 1e-6 WHERE x.tok=? AND x.b > 1e-6 AND x.w NOT IN (${NOT_STARS}) ORDER BY x.b DESC LIMIT 12`).all(tb.id, ta.id)
    .map((r) => ({ a: addrOf(r.w)?.a, ba: r.ba, bb: r.bb, star: placeOf(r.w) }));
  return { a, b, ma: tokMeta(a), mb: tokMeta(b), na, nb, both, shared: sharedTop };
}

// ------------------------------------------------------------------ wallets like mine: shared holdings, rare tokens count more
function similar(a) {
  const me = addrId(a);
  if (!me) return { a, list: [] };
  const mine = q("SELECT tok FROM bal WHERE w=? AND b > 1e-6").all(me.id).map((r) => r.tok);
  if (!mine.length) return { a, list: [] };
  const score = new Map(), shared = new Map();
  const toks = mine.map((tok) => ({ tok, n: q("SELECT COUNT(*) c FROM bal WHERE tok=? AND b > 1e-6").get(tok).c })).sort((x, y) => x.n - y.n).slice(0, 40);
  for (const { tok, n } of toks) {
    if (n > 25000 || n < 2) continue;
    const idf = Math.log(1 + 200000 / n);
    for (const r of q("SELECT w FROM bal WHERE tok=? AND b > 1e-6 LIMIT 25000").all(tok)) {
      if (r.w === me.id) continue;
      score.set(r.w, (score.get(r.w) ?? 0) + idf);
      shared.set(r.w, (shared.get(r.w) ?? 0) + 1);
    }
  }
  const top = [...score.entries()].sort((x, y) => y[1] - x[1]).slice(0, 60);
  const skip = new Set(NOT_STARS.split(",").map(Number));
  const list = top.map(([w, s]) => ({ w, s, a: addrOf(w)?.a, shared: shared.get(w) })).filter((x) => x.a && !skip.has(x.w));
  return { a, mineCount: mine.length, list: list.slice(0, 16).map((x) => {
    const total = q("SELECT COUNT(*) c FROM bal WHERE w=? AND b > 1e-6").get(x.w).c;
    return { a: x.a, shared: x.shared, theirs: total, score: Math.round(x.s * 10) / 10, star: placeOf(x.w) };
  }) };
}

// ------------------------------------------------------------------ live: buys, sells and sends for the shooting stars
function live(after) {
  const rows = q("SELECT l.id, l.ts, l.kind, l.f, l.t, l.amt, l.usd, l.tx, l.tok, t.a ta FROM live l JOIN token t ON t.id=l.tok WHERE l.id > ? ORDER BY l.id DESC LIMIT 120").all(after);
  return rows.reverse().map((r) => {
    const m = F()[r.ta];
    return { id: r.id, ts: r.ts, kind: r.kind, tok: r.ta, s: m?.s ?? null, i: m?.i ?? null, amt: r.amt, usd: r.usd, tx: r.tx,
      f: addrOf(r.f)?.a, t: addrOf(r.t)?.a, fs: r.kind === "buy" ? null : placeOf(r.f), ts2: r.kind === "sell" ? null : placeOf(r.t), tc: centerOf(r.tok) };
  });
}
function whales() {
  const day = Date.now() - 864e5;
  const rows = q("SELECT l.ts, l.kind, l.t, l.f, l.usd, l.amt, l.tx, t.a ta FROM live l JOIN token t ON t.id=l.tok WHERE l.ts > ? AND l.kind IN ('buy','sell') ORDER BY l.usd DESC LIMIT 25").all(day);
  return rows.map((r) => { const w = r.kind === "buy" ? r.t : r.f; const m = F()[r.ta]; return { ts: r.ts, kind: r.kind, a: addrOf(w)?.a, tok: r.ta, s: m?.s, i: m?.i, usd: r.usd, amt: r.amt, tx: r.tx, star: placeOf(w) }; });
}

// ------------------------------------------------------------------ Montra-wide: buybacks and graduations (polled, cached)
let world = { at: 0 };
async function refreshWorld() {
  try {
    const [bb, grads, stats] = await Promise.all([montra("/api/buyback"), montra("/api/tokens?sort=graduated&limit=24"), montra("/api/stats")]);
    const big = (s) => { try { return BigInt(s ?? "0"); } catch { return 0n; } };
    const burned = big(bb.totals?.bought) + big(bb.treasury?.burned);
    world = {
      at: Date.now(),
      buyback: { burned: Number(burned / 10n ** 15n) / 1e3, montraUsd: bb.token?.priceUsd ?? null, status: bb.status },
      graduations: (grads.tokens ?? []).map((t) => ({ a: t.address, s: t.symbol, n: t.name, i: t.imageUrl, at: t.graduation?.graduatedAt, m: t.marketCapUsd })),
      stats: { holders: stats.holders, tokens: stats.tokensLaunched, swaps: stats.swaps, volumeUsd: stats.volumeUsd, launched24h: stats.launched24h },
    };
  } catch (e) { log("world:", e.message); }
}
refreshWorld(); setInterval(refreshWorld, 120e3);

// ------------------------------------------------------------------ http
const hits = new Map();
function limited(ip, cost) {
  const now = Date.now(); const b = hits.get(ip) ?? { t: now, n: 0 };
  b.n = Math.max(0, b.n - ((now - b.t) / 1000) * 2); b.t = now; b.n += cost; hits.set(ip, b);
  if (hits.size > 50000) hits.clear();
  return b.n > 90;
}
function send(res, code, body, maxAge = 0) {
  res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" });
  res.end(JSON.stringify(body));
}
createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const p = u.pathname.replace(/^\/api/, "");
  const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ?? req.socket.remoteAddress;
  try {
    if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }).end(); return; }
    let m;
    if (p === "/health") return send(res, 200, { ok: true, ver: snap.ver, progress: kvGet(db, "progress", null), backfilled: kvGet(db, "backfilled", false), tail: kvGet(db, "tail", null) });
    if (p === "/live") { const after = Number(u.searchParams.get("after") ?? 0) || 0; return send(res, 200, await cached("l" + after, 3000, async () => ({ events: live(after) }))); }
    if (p === "/world") return send(res, 200, world, 30);
    if (p === "/search") {
      const s = (u.searchParams.get("q") ?? "").trim().toLowerCase().replace(/^\$/, "");
      if (s.length < 1) return send(res, 200, { tokens: [] });
      const list = Object.entries(F()).filter(([, t]) => t.s?.toLowerCase().startsWith(s) || t.n?.toLowerCase().includes(s))
        .sort((x, y) => (x[1].s?.toLowerCase() === s ? -1 : 0) - (y[1].s?.toLowerCase() === s ? -1 : 0) || y[1].m - x[1].m).slice(0, 8)
        .map(([a, t]) => ({ a, s: t.s, n: t.n, i: t.i, m: t.m, h: t.h, p: t.p, g: t.g, l: t.l }));
      return send(res, 200, { tokens: list }, 60);
    }
    if (p === "/whales") return send(res, 200, await cached("whales", 30e3, async () => ({ list: whales() })), 30);
    if ((m = p.match(/^\/star\/(\d{12})\/(\d+)$/))) {
      const o = orderFor(m[1]); const i = Number(m[2]);
      if (!o || i >= o.length) return send(res, 404, { error: "unknown star" });
      return send(res, 200, { a: addrOf(o[i])?.a ?? null }, 3600);
    }
    const local = !req.headers["x-forwarded-for"] && /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress ?? "");
    if (!local && limited(ip, p.startsWith("/wallet") || p.startsWith("/bubble") || p.startsWith("/similar") || p.startsWith("/overlap") ? 6 : 1)) return send(res, 429, { error: "slow down a little" });
    if ((m = p.match(/^\/wallet\/(0x[0-9a-fA-F]{40})$/))) { const a = m[1].toLowerCase(); return send(res, 200, await cached("w" + a, 60e3, () => wallet(a)), 30); }
    if ((m = p.match(/^\/bubble\/(0x[0-9a-fA-F]{40})$/))) { const a = m[1].toLowerCase(); return send(res, 200, await cached("b" + a, 120e3, () => bubble(a)), 60); }
    if ((m = p.match(/^\/similar\/(0x[0-9a-fA-F]{40})$/))) { const a = m[1].toLowerCase(); return send(res, 200, await cached("s" + a, 600e3, async () => similar(a)), 300); }
    if (p === "/overlap") {
      const a = (u.searchParams.get("a") ?? "").toLowerCase(), b = (u.searchParams.get("b") ?? "").toLowerCase();
      if (!isAddr(a) || !isAddr(b)) return send(res, 400, { error: "two token addresses" });
      return send(res, 200, await cached("o" + a + b, 600e3, async () => overlap(a, b)), 300);
    }
    send(res, 404, { error: "not found" });
  } catch (e) { log("err", p, e.message); if (!res.headersSent) send(res, 500, { error: "something went wrong" }); }
}).listen(PORT, "127.0.0.1", () => log("montrasky api on", PORT));
