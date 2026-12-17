// Montra Sky snapshot: turns the holder index into the star files the browser draws.
// Every wallet holding any Elysium token is a star. It sits around the token it holds the most of (in dollars);
// brightness is its total value; `born` is the first time it touched an Elysium token on-chain.
import { mkdirSync, writeFileSync, renameSync, readdirSync, rmSync, existsSync } from "node:fs";
import { open, kvGet, log, tokenPos, starPos, spreadFor, rnd, R, ZERO, DEAD, PM, MONTRA, DIR, WWW } from "./lib.mjs";

const t00 = Date.now();
const db = open(DIR + "/sky.db", true);
const feed = kvGet(db, "feed", { tokens: {} });
const idOf = (a) => db.prepare("SELECT id FROM addr WHERE a=?").get(a)?.id ?? -1;
const ZERO_ID = idOf(ZERO), DEAD_ID = idOf(DEAD), PM_ID = idOf(PM);

// ------------------------------------------------------------------ tokens
const toks = db.prepare("SELECT id, a, block, ts, creator FROM token").all();
const maxTok = toks.reduce((m, t) => Math.max(m, t.id), 0);
const price = new Float64Array(maxTok + 1), launchTs = new Float64Array(maxTok + 1);
const tokA = new Array(maxTok + 1);
let t0 = Infinity, t1 = 0;
const creators = new Set();
for (const t of toks) {
  tokA[t.id] = t.a; launchTs[t.id] = t.ts; price[t.id] = feed.tokens[t.a]?.p ?? 0;
  if (t.ts) { t0 = Math.min(t0, t.ts); t1 = Math.max(t1, t.ts); }
  creators.add(t.creator);
}
const montraId = toks.find((t) => t.a === MONTRA)?.id ?? -1;

// contracts we know of: the PoolManager, anything the live tail found to have code, and anything holding 2,000+ tokens
const contract = new Set([ZERO_ID, PM_ID]);
for (const r of db.prepare("SELECT id FROM addr WHERE kind=2").all()) contract.add(r.id);

// ------------------------------------------------------------------ wallets
const maxW = db.prepare("SELECT MAX(id) m FROM addr").get().m ?? 0;
const usd = new Float64Array(maxW + 1), best = new Float64Array(maxW + 1), home = new Int32Array(maxW + 1).fill(-1), nTok = new Uint32Array(maxW + 1);
const holders = new Uint32Array(maxTok + 1);
let rows = 0;
for (const r of db.prepare("SELECT tok, w, b FROM bal WHERE b > 1e-6").iterate()) {
  rows++;
  const v = r.b * price[r.tok];
  usd[r.w] += v; nTok[r.w]++; holders[r.tok]++;
  const score = v + r.b * 1e-15; // dollars first; unpriced dust by size
  if (score > best[r.w]) { best[r.w] = score; home[r.w] = r.tok; }
}
log("balances read:", rows);
for (let w = 0; w <= maxW; w++) if (nTok[w] >= 2000) contract.add(w);
const burnUsd = DEAD_ID > 0 ? usd[DEAD_ID] : 0;

// ------------------------------------------------------------------ token centers (every launch on the spiral; MONTRA at the core)
const center = new Float32Array((maxTok + 1) * 3);
for (const t of toks) { const p = tokenPos(t.id, t.ts, t0, t1, t.id === montraId); center.set(p, t.id * 3); }

// stars: rank inside each home community for the radius
const stars = [];
for (let w = 1; w <= maxW; w++) if (nTok[w] && !contract.has(w) && w !== DEAD_ID && home[w] >= 0) stars.push(w);
stars.sort((a, b) => usd[b] - usd[a] || nTok[b] - nTok[a] || a - b);
const N = stars.length;
log("stars:", N);
const homeCount = new Uint32Array(maxTok + 1), homeSeen = new Uint32Array(maxTok + 1);
for (const w of stars) homeCount[home[w]]++;

const firstTs = new Float64Array(maxW + 1);
for (const r of db.prepare("SELECT id, first_ts FROM addr WHERE first_ts IS NOT NULL").iterate()) firstTs[r.id] = r.first_ts;

const SCALE = R * 1.4 / 32767;
const pos = new Int16Array(N * 3), mag = new Uint8Array(N), flags = new Uint8Array(N), born = new Uint16Array(N);
const HOUR = 3600e3;
const posOf = new Float32Array(N * 3);
for (let i = 0; i < N; i++) {
  const w = stars[i], h = home[w];
  const rank01 = homeCount[h] > 1 ? homeSeen[h]++ / (homeCount[h] - 1) : 0.5;
  const c = [center[h * 3], center[h * 3 + 1], center[h * 3 + 2]];
  // dust-only wallets (under $1 held, often one airdrop) would pile onto a single centre and blind the sky:
  // they sit on the spiral arm at the hour they first arrived, scattered across the arm's width
  let p;
  if (usd[w] < 1 && firstTs[w]) {
    const a = tokenPos(w, firstTs[w], t0, t1, false);
    const g = (k) => { const u = rnd(w, k), v = rnd(w, k + 1); return Math.sqrt(-2 * Math.log(u + 1e-9)) * Math.cos(2 * Math.PI * v); };
    p = [a[0] + g(21) * 34, a[1] + g(23) * 9, a[2] + g(25) * 34];
  } else p = starPos(w, c, h === montraId ? 230 : spreadFor(homeCount[h]), rank01);
  posOf.set(p, i * 3);
  for (let k = 0; k < 3; k++) pos[i * 3 + k] = Math.max(-32767, Math.min(32767, Math.round(p[k] / SCALE)));
  mag[i] = Math.max(1, Math.min(255, Math.round((Math.log10(usd[w] + 1) / 7) * 255)));
  flags[i] = (creators.has(w) ? 1 : 0) | (i < N * 0.001 ? 2 : 0) | (nTok[w] >= 25 ? 4 : 0);
  const b = firstTs[w] || launchTs[h] || t0;
  born[i] = Math.max(0, Math.min(65535, Math.round((b - t0) / HOUR)));
}

// ------------------------------------------------------------------ constellations: the biggest communities get a name and lines
const starIdx = new Map(stars.map((w, i) => [w, i]));
const commRank = toks.map((t) => ({ t, h: holders[t.id], m: feed.tokens[t.a]?.m ?? 0 }))
  .filter((x) => x.h >= 15 || x.m >= 50000)
  .sort((a, b) => (b.m + b.h * 50) - (a.m + a.h * 50))
  .slice(0, 260);
const homed = new Map();
for (let i = 0; i < Math.min(N, 400000); i++) { const h = home[stars[i]]; const l = homed.get(h) ?? []; if (l.length < 9) { l.push(i); homed.set(h, l); } }
const constellations = commRank.map(({ t, h }) => {
  const f = feed.tokens[t.a] ?? {};
  // lines: the community's brightest stars joined nearest-first
  const pts = (homed.get(t.id) ?? []).slice();
  const chain = [];
  if (pts.length) {
    let cur = pts.shift(); chain.push(cur);
    while (pts.length) {
      let bi = 0, bd = Infinity;
      for (let k = 0; k < pts.length; k++) { const d = dist(cur, pts[k]); if (d < bd) { bd = d; bi = k; } }
      cur = pts.splice(bi, 1)[0]; chain.push(cur);
    }
  }
  const c = [center[t.id * 3], center[t.id * 3 + 1], center[t.id * 3 + 2]].map((v) => Math.round(v * 10) / 10);
  return { a: t.a, s: f.s ?? null, n: f.n ?? null, i: f.i ?? null, c, h, m: Math.round(f.m ?? 0), p: f.p ?? 0, g: f.g ?? null, l: t.ts, lines: chain, homed: homeCount[t.id] };
});
function dist(i, j) { let s = 0; for (let k = 0; k < 3; k++) { const d = posOf[i * 3 + k] - posOf[j * 3 + k]; s += d * d; } return s; }

// the brightest stars (the observatory's default list)
const addrA = db.prepare("SELECT a FROM addr WHERE id=?");
const top = stars.slice(0, 100).map((w, i) => ({ i, a: addrA.get(w).a, usd: Math.round(usd[w]), home: tokA[home[w]], n: nTok[w], creator: creators.has(w) }));

// launches per day (the time-lapse's clock)
const perDay = {};
for (const t of toks) if (t.ts) { const d = new Date(t.ts).toISOString().slice(0, 10); perDay[d] = (perDay[d] ?? 0) + 1; }

// ------------------------------------------------------------------ write
const ver = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const out = `${WWW}/data/${ver}`;
mkdirSync(out, { recursive: true });
const CH = 131072;
const chunks = [];
for (let s = 0, k = 0; s < N; s += CH, k++) {
  const n = Math.min(CH, N - s);
  const buf = Buffer.concat([
    Buffer.from(pos.buffer, s * 6, n * 6), Buffer.from(mag.buffer, s, n), Buffer.from(flags.buffer, s, n), Buffer.from(born.buffer, s * 2, n * 2),
  ]);
  writeFileSync(`${out}/s${k}.bin`, buf);
  chunks.push(n);
}
const xfers = db.prepare("SELECT COUNT(*) c FROM xfer").get().c;
const meta = {
  ver, at: Date.now(), stars: N, chunks, scale: SCALE, R, t0, t1, hourMs: HOUR,
  tokens: toks.length, transfers: xfers, burnUsd, constellations, perDay, top,
  progress: kvGet(db, "progress", null), backfilled: kvGet(db, "backfilled", false),
};
writeFileSync(`${out}/meta.json`, JSON.stringify(meta));
mkdirSync(`${DIR}/snap`, { recursive: true });
writeFileSync(`${DIR}/snap/${ver}.order`, Buffer.from(new Int32Array(stars).buffer));
writeFileSync(`${DIR}/snap/${ver}.json`, JSON.stringify({ ver, scale: SCALE, centers: "inline" }));
// token centers + spreads for wallets that appear after this snapshot (the API places them the same way)
writeFileSync(`${DIR}/snap/${ver}.centers`, Buffer.from(center.buffer));
writeFileSync(`${DIR}/snap/${ver}.homecount`, Buffer.from(homeCount.buffer));
writeFileSync(`${WWW}/data/latest.json.tmp`, JSON.stringify({ ver }));
renameSync(`${WWW}/data/latest.json.tmp`, `${WWW}/data/latest.json`);
// keep the last 4 star sets served (the Pages copy carries its own)
const vers = readdirSync(`${WWW}/data`).filter((d) => /^\d{12}$/.test(d)).sort();
for (const v of vers.slice(0, -4)) rmSync(`${WWW}/data/${v}`, { recursive: true, force: true });
log(`snapshot ${ver}: ${N} stars, ${chunks.length} chunks, ${constellations.length} constellations, ${Math.round((Date.now() - t00) / 1000)} s`);
