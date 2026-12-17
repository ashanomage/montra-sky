// Montra Sky: shared pieces for the VPS indexer, snapshot builder and API.
import { DatabaseSync } from "node:sqlite";

export const RPC = "https://rpc.montramarkets.xyz";
export const API = "https://api.montramarkets.xyz";
export const FACTORY = "0x38d3ef3a06d18fa3286fb5deafe611be725fcd15";
export const LAUNCH = "0x4961817ce3ab7655aeb0a1693c07f08a5b793c56901461b33bb3753758244c6f";
export const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const PM = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1"; // the v4 PoolManager the Elysium pools live in
export const SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
export const MONTRA = "0x063f7cc5339f92a5fd7baf3d22233044fda1f327";
export const ZERO = "0x0000000000000000000000000000000000000000";
export const DEAD = "0x000000000000000000000000000000000000dead";
export const DIR = process.env.SKY_DIR ?? "/opt/montrasky";
export const WWW = process.env.SKY_WWW ?? "/var/www/montrasky";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (...a) => console.log(new Date().toISOString().slice(5, 19), ...a);

// ------------------------------------------------------------------ RPC: 2 requests in flight at most, honour retry-after
let inflight = 0;
const waiters = [];
async function slot() { if (inflight < 2) { inflight++; return; } await new Promise((r) => waiters.push(r)); inflight++; }
function release() { inflight--; const w = waiters.shift(); if (w) w(); }
export class TooMany extends Error {}

export let rpcCalls = 0;
async function once(method, params) {
  await slot();
  try {
    rpcCalls++;
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(60000) });
    const ra = Number(r.headers.get("retry-after") ?? 0) * 1000;
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { return { err: new Error("http " + r.status), wait: Math.max(ra, 2000) }; }
    if (j.error) {
      const m = String(j.error.message ?? "");
      if (/more than 10000 results|smaller range/i.test(m)) return { err: new TooMany(m) };
      return { err: new Error(m), wait: Math.max(ra, /busy|reached|try again/i.test(m) ? 1500 : 800) };
    }
    if (r.status === 429) return { err: new Error("429"), wait: Math.max(ra, 2000) };
    return { result: j.result };
  } catch (e) { return { err: e, wait: 0 }; } finally { release(); }
}
export async function call(method, params) {
  for (let i = 0; ; i++) {
    const { result, err, wait } = await once(method, params);
    if (!err) return result;
    if (err instanceof TooMany || i >= 14) throw err;
    await sleep(Math.max(wait ?? 0, Math.min(30000, 600 * 2 ** Math.min(i, 5))));
  }
}

/** getLogs over [a, b] (inclusive), halving the range when the node says the answer is too big. */
export async function logs(filter, a, b) {
  try {
    return await call("eth_getLogs", [{ ...filter, fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }]);
  } catch (e) {
    if (!(e instanceof TooMany) || a >= b) throw e;
    const m = (a + b) >> 1;
    return [...(await logs(filter, a, m)), ...(await logs(filter, m + 1, b))];
  }
}
export const head = async () => parseInt(await call("eth_blockNumber", []), 16);

// ------------------------------------------------------------------ Montra API (fast from the VPS)
export async function api(p, tries = 4) {
  let err;
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(API + p, { signal: AbortSignal.timeout(25000) }); if (r.ok) return await r.json(); err = new Error(r.status + " " + p); } catch (e) { err = e; }
    await sleep(500 * (i + 1));
  }
  throw err;
}

// ------------------------------------------------------------------ database
export function open(path = DIR + "/sky.db", readonly = false) {
  const db = new DatabaseSync(path, { readOnly: readonly });
  db.exec("PRAGMA busy_timeout=8000; PRAGMA cache_size=-65536;");
  if (readonly) return db;
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS addr(id INTEGER PRIMARY KEY, a TEXT UNIQUE NOT NULL, first_block INT, first_ts INT, last_block INT, kind INT DEFAULT 0);
    CREATE TABLE IF NOT EXISTS token(id INTEGER PRIMARY KEY, a TEXT UNIQUE NOT NULL, pool TEXT, creator INT, block INT, ts INT, tx TEXT);
    CREATE INDEX IF NOT EXISTS token_pool ON token(pool);
    CREATE INDEX IF NOT EXISTS token_block ON token(block);
    CREATE INDEX IF NOT EXISTS token_creator ON token(creator);
    CREATE TABLE IF NOT EXISTS xfer(tok INT, f INT, t INT, amt REAL, block INT, ts INT, tx BLOB);
    CREATE INDEX IF NOT EXISTS xfer_f ON xfer(f, block);
    CREATE INDEX IF NOT EXISTS xfer_t ON xfer(t, block);
    CREATE INDEX IF NOT EXISTS xfer_tok ON xfer(tok, block);
    CREATE TABLE IF NOT EXISTS bal(tok INT, w INT, b REAL, PRIMARY KEY(tok, w)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS bal_w ON bal(w);
    CREATE TABLE IF NOT EXISTS chunk(s INT PRIMARY KEY, kind TEXT, n INT);
    CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS live(id INTEGER PRIMARY KEY, ts INT, kind TEXT, tok INT, f INT, t INT, amt REAL, usd REAL, tx TEXT);
  `);
  return db;
}
export const kvGet = (db, k, d = null) => { const r = db.prepare("SELECT v FROM kv WHERE k=?").get(k); return r ? JSON.parse(r.v) : d; };
export const kvSet = (db, k, v) => db.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, JSON.stringify(v));

export const topicAddr = (t) => "0x" + t.slice(26).toLowerCase();
export const hexNum = (h) => (h ? parseInt(h, 16) : 0);
/** Raw 18-decimal amount to whole tokens (a float; dust under ~1e-9 is lost, which is fine for a map). */
export const units = (hex) => { try { return Number(BigInt(hex)) / 1e18; } catch { return 0; } };

// ------------------------------------------------------------------ the sky layout (shared by the snapshot and the API)
// A disc galaxy. Every launch sits on one of four spiral arms by launch time (the first launch at the core, the newest at the rim);
// MONTRA owns the core. A wallet's star sits around the token it holds the most of (by dollars).
export const R = 1000; // galaxy radius in scene units
export function hash32(n) { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); return (n ^ (n >>> 16)) >>> 0; }
export const rnd = (seed, k) => hash32(seed * 7919 + k * 104729 + 1) / 4294967296;
export function tokenPos(tokId, launchTs, t0, t1, isMontra) {
  if (isMontra) return [0, 0, 0];
  const u = Math.min(1, Math.max(0, (launchTs - t0) / Math.max(1, t1 - t0)));
  const arm = tokId % 4;
  const r = 90 + Math.pow(u, 0.8) * (R - 120) + (rnd(tokId, 1) - 0.5) * 70;
  const th = arm * (Math.PI / 2) + u * Math.PI * 1.6 + (rnd(tokId, 2) - 0.5) * 0.32;
  const y = (rnd(tokId, 3) - 0.5) * 26 * (1 - u * 0.5);
  return [Math.cos(th) * r, y, Math.sin(th) * r];
}
/** Star position around its home token. `spread` grows with the community; richer wallets sit closer in. */
export function starPos(walletId, center, spread, rank01) {
  const g = (k) => { const a = rnd(walletId, k), b = rnd(walletId, k + 1); return Math.sqrt(-2 * Math.log(a + 1e-9)) * Math.cos(2 * Math.PI * b); };
  const s = spread * (0.35 + 0.9 * rank01);
  return [center[0] + g(11) * s, center[1] + g(13) * s * 0.45, center[2] + g(15) * s];
}
export const spreadFor = (holders) => Math.min(240, 5 + Math.sqrt(holders) * 1.7);
