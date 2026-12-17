// Deep index: the complete transfer history of the biggest communities, so their bubble maps are whole now rather than
// when the full backfill finishes. Reads every 10k window the backfill has not done yet (one call per window: up to 99
// token addresses), then marks these tokens "deep" so the backfill skips them (no double counting). The live tail keeps
// covering them after tailStart. Stop montrasky-indexer while this runs (2 RPC workers in total).
// Usage: node deep.mjs [count=99]
import { open, kvGet, kvSet, logs, log, topicAddr, hexNum, units, TRANSFER, ZERO, rpcCalls } from "./lib.mjs";

const db = open();
const W = 10000;
const N = Number(process.argv[2] ?? 99);
const { ver } = JSON.parse((await import("node:fs")).readFileSync("/var/www/montrasky/data/latest.json", "utf8"));
const meta = JSON.parse((await import("node:fs")).readFileSync(`/var/www/montrasky/data/${ver}/meta.json`, "utf8"));
const already = new Set(kvGet(db, "deep", []));
const RESUME = process.env.DEEP_RESUME === "1";
const toks = RESUME ? [...already] : meta.constellations.map((c) => c.a).filter((a) => !already.has(a)).slice(0, N);
const rows = toks.map((a) => db.prepare("SELECT id, a, block FROM token WHERE a=?").get(a)).filter(Boolean);
if (!rows.length) { log("nothing to do"); process.exit(0); }
const byAddr = new Map(rows.map((r) => [r.a, r]));
const tail = kvGet(db, "tail");
const done = new Set(db.prepare("SELECT s FROM chunk WHERE kind='x'").all().map((r) => r.s));
const first = Math.floor(Math.min(...rows.map((r) => r.block)) / W) * W;
const todo = [];
const deepDone = new Set(db.prepare("SELECT k FROM kv WHERE k LIKE 'deep:%'").all().map((r) => Number(r.k.split(":").pop())));
for (let s = first; s < Math.floor(tail / W) * W; s += W) if (!done.has(s) && !deepDone.has(s)) todo.push(s);
// mark deep first: from now on the backfill skips these tokens in the windows it has left
if (!RESUME) kvSet(db, "deep", [...already, ...rows.map((r) => r.a)]);
log(`deep index: ${rows.length} tokens, ${todo.length} windows`);

const ids = new Map();
const insAddr = db.prepare("INSERT INTO addr(a) VALUES(?) ON CONFLICT(a) DO NOTHING");
const selAddr = db.prepare("SELECT id FROM addr WHERE a=?");
const idOf = (a) => { let id = ids.get(a); if (id) return id; insAddr.run(a); id = selAddr.get(a).id; ids.set(a, id); return id; };
const ZERO_ID = idOf(ZERO);
const insX = db.prepare("INSERT INTO xfer(tok, f, t, amt, block, ts, tx) VALUES(?,?,?,?,?,?,?)");
const upBal = db.prepare("INSERT INTO bal(tok, w, b) VALUES(?,?,?) ON CONFLICT(tok, w) DO UPDATE SET b = b + excluded.b");
const upSeen = db.prepare(`UPDATE addr SET
  first_ts = CASE WHEN first_block IS NULL OR ? < first_block THEN ? ELSE first_ts END,
  first_block = CASE WHEN first_block IS NULL OR ? < first_block THEN ? ELSE first_block END,
  last_block = CASE WHEN last_block IS NULL OR ? > last_block THEN ? ELSE last_block END WHERE id=?`);
const markD = db.prepare("INSERT OR IGNORE INTO kv(k, v) VALUES(?, ?)");

const addrs = rows.map((r) => r.a);
let n = 0, xs = 0;
const t0 = Date.now();
await Promise.all([0, 1].map(async () => {
  while (todo.length) {
    const s = todo.shift();
    let L;
    try { L = await logs({ address: addrs, topics: [TRANSFER] }, s, s + W - 1); } catch (e) {
      log("window", s, e.message, "- reading it in 1k slices");
      try { L = []; for (let a = s; a < s + W; a += 1000) { L.push(...(await logs({ address: addrs, topics: [TRANSFER] }, a, a + 999))); await new Promise((r) => setTimeout(r, 1500)); } }
      catch (e2) { log("window", s, "slices failed:", e2.message); todo.push(s); await new Promise((r) => setTimeout(r, 30000)); continue; }
    }
    db.exec("BEGIN");
    const seen = new Map();
    for (const l of L) {
      const t = byAddr.get(l.address.toLowerCase());
      if (!t || l.topics.length < 3) continue;
      const amt = units(l.data); if (!amt) continue;
      const f = idOf(topicAddr(l.topics[1])), to = idOf(topicAddr(l.topics[2]));
      const block = hexNum(l.blockNumber), ts = hexNum(l.blockTimestamp) * 1000;
      insX.run(t.id, f, to, amt, block, ts, Buffer.from(l.transactionHash.slice(2), "hex"));
      if (f !== ZERO_ID) upBal.run(t.id, f, -amt);
      upBal.run(t.id, to, amt);
      for (const w of [f, to]) { const q = seen.get(w); if (!q) seen.set(w, [block, ts, block]); else { if (block < q[0]) { q[0] = block; q[1] = ts; } if (block > q[2]) q[2] = block; } }
    }
    for (const [w, q] of seen) upSeen.run(q[0], q[1], q[0], q[0], q[2], q[2], w);
    // remember the window as deep-done in kv (the chunk table's key is the window start, shared with the backfill)
    markD.run(`deep:${ver}:${s}`, "1");
    db.exec("COMMIT");
    n++; xs += L.length;
    if (n % 100 === 0) log(`deep ${n} windows (${todo.length} left, ${Math.round(todo.length / (n / ((Date.now() - t0) / 1000)) / 60)} min), ${xs} transfers, rpc ${rpcCalls}`);
  }
}));
log("deep index done:", n, "windows,", xs, "transfers");
