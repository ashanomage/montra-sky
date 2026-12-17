// Montra Sky data. Star files come from this site's own /data (the VPS serves fresh ones, the Pages copy carries the
// set it was built with); traces, bubble maps and the live feed come from the Sky API on the VPS; holdings and trades
// come straight from the Montra API (CORS open), so they're always live.

export const SKY_API =
  (import.meta.env.VITE_SKY_API as string) ?? "http://127.0.0.1:8794";
export const MONTRA_API = "https://api.montramarkets.xyz";
export const SITE = "https://montramarkets.xyz";

export type Constellation = { a: string; s: string | null; n: string | null; i: string | null; c: [number, number, number]; h: number; m: number; p: number; g: number | null; l: number; lines: number[]; homed: number };
export type Meta = {
  ver: string; at: number; stars: number; chunks: number[]; scale: number; R: number; t0: number; t1: number; hourMs: number;
  tokens: number; transfers: number; burnUsd: number; constellations: Constellation[]; perDay: Record<string, number>;
  top: { i: number; a: string; usd: number; home: string; n: number; creator: boolean }[];
  progress: { done: number; left: number } | null; backfilled: boolean;
};
export type Chunk = { n: number; pos: Int16Array; mag: Uint8Array; flags: Uint8Array; born: Uint16Array };
export type Place = { ver: string; i: number; pos?: [number, number, number] } | null;

async function getJSON<T>(url: string, tries = 3, timeout = 25000): Promise<T> {
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (r.status === 429) { await new Promise((res) => setTimeout(res, 1500 * (i + 1))); continue; }
      if (!r.ok) throw new Error(r.status + " " + url);
      return (await r.json()) as T;
    } catch (e) { err = e; await new Promise((res) => setTimeout(res, 500 * (i + 1))); }
  }
  throw err;
}

export const VPS_ORIGIN = SKY_API.replace(/\/api$/, "");
/** This site's own star set; a copy deployed before the history was fully read defers to the VPS's newer set. */
export async function loadMeta(): Promise<{ meta: Meta; base: string }> {
  const own = await getJSON<{ ver: string }>("/data/latest.json", 2).catch(() => null);
  const ownMeta = own ? await getJSON<Meta>(`/data/${own.ver}/meta.json`, 2).catch(() => null) : null;
  if (ownMeta?.backfilled || location.origin === VPS_ORIGIN) return { meta: ownMeta!, base: `/data/${own!.ver}` };
  const vps = await getJSON<{ ver: string }>(`${VPS_ORIGIN}/data/latest.json`, 2, 8000).catch(() => null);
  if (vps && (!own || vps.ver > own.ver)) {
    const base = `${VPS_ORIGIN}/data/${vps.ver}`;
    return { meta: await getJSON<Meta>(`${base}/meta.json`), base };
  }
  if (!ownMeta) throw new Error("no star set");
  return { meta: ownMeta, base: `/data/${own!.ver}` };
}
export async function loadChunk(base: string, k: number, n: number): Promise<Chunk> {
  const r = await fetch(`${base}/s${k}.bin`);
  const buf = await r.arrayBuffer();
  return {
    n,
    pos: new Int16Array(buf, 0, n * 3),
    mag: new Uint8Array(buf, n * 6, n),
    flags: new Uint8Array(buf, n * 7, n),
    born: new Uint16Array(buf, n * 8, n),
  };
}

// ------------------------------------------------------------------ Sky API (VPS)
export type Transfer = { dir: "in" | "out"; tok: string; s: string | null; i: string | null; amt: number; usd: number; other: string; otherKind: number; ts: number; tx: string };
export type Linked = { a: string; n: number; sent: number; received: number; first: number; star: Place };
export type Trace = {
  a: string; known: boolean; firstSeen?: number; firstBlock?: number; transfersTotal?: number; star?: Place;
  holdings?: { a: string; b: number; usd: number; s: string | null; n: string | null; i: string | null; l: number }[]; holdingsCount?: number;
  transfers?: Transfer[]; linked?: Linked[]; fundedBy?: { a: string; ts: number; tok: string; star: Place } | null; funded?: { a: string; star: Place }[];
  created?: TokenLite[]; early?: (TokenLite & { blocks: number })[]; progress?: { done: number; left: number } | null;
};
export type TokenLite = { a: string; l?: number; s?: string; n?: string; i?: string; p?: number; m?: number; h?: number; g?: number | null };
export type BubbleHolder = { a: string; pct: number; bal: number; kind: "wallet" | "contract" | "burn"; creator: boolean; sniper: boolean; sniperBlocks: number | null; fresh: boolean; pool: boolean; star: Place };
export type Bubble = {
  a: string; meta: TokenLite | null; launchTs: number | null; center: [number, number, number] | null; count: number; top10Pct: number; inPoolPct: number; creatorPct: number;
  holders: BubbleHolder[]; links: { s: string; t: string; n: number; via: string | null; toks: string[]; first?: number }[];
  clusters: { members: string[]; pct: number }[]; indexed: boolean;
};
export type LiveEvent = { id: number; ts: number; kind: "buy" | "sell" | "send"; tok: string; s: string | null; i: string | null; amt: number; usd: number; tx: string; f: string; t: string; fs: Place; ts2: Place; tc: [number, number, number] | null };
export type World = { buyback?: { burned: number; montraUsd: number | null }; graduations?: { a: string; s: string; n: string; i: string; at: number; m: number }[]; stats?: { holders: number; tokens: number; swaps: number; volumeUsd: number; launched24h: number } };
export type Whale = { ts: number; kind: "buy" | "sell"; a: string; tok: string; s: string; i: string; usd: number; amt: number; tx: string; star: Place };
export type Overlap = { a: string; b: string; ma: TokenLite | null; mb: TokenLite | null; na: number; nb: number; both: number; shared: { a: string; ba: number; bb: number; star: Place }[]; error?: string };
export type Similar = { a: string; mineCount?: number; list: { a: string; shared: number; theirs: number; score: number; star: Place }[] };

export const trace = (a: string) => getJSON<Trace>(`${SKY_API}/wallet/${a}`, 2, 45000);
export const bubble = (a: string) => getJSON<Bubble>(`${SKY_API}/bubble/${a}`, 2, 60000);
export const live = (after: number) => getJSON<{ events: LiveEvent[] }>(`${SKY_API}/live?after=${after}`, 1, 10000);
export const world = () => getJSON<World>(`${SKY_API}/world`, 2);
export const whales = () => getJSON<{ list: Whale[] }>(`${SKY_API}/whales`, 2);
export const overlap = (a: string, b: string) => getJSON<Overlap>(`${SKY_API}/overlap?a=${a}&b=${b}`, 2, 45000);
export const similar = (a: string) => getJSON<Similar>(`${SKY_API}/similar/${a}`, 2, 45000);
export const starAddr = (ver: string, i: number) => getJSON<{ a: string | null }>(`${SKY_API}/star/${ver}/${i}`, 2);
export const search = (q: string) => getJSON<{ tokens: TokenLite[] }>(`${SKY_API}/search?q=${encodeURIComponent(q)}`, 1, 10000);

// ------------------------------------------------------------------ Montra API (browser, live)
export type Holding = { address: string; name: string; symbol: string; imageUrl?: string; balance: string; valueUsd?: number; priceUsd?: number; launchedAt?: number; creator?: string };
export type Swap = { txHash: string; at: number; usd: number; in: { address: string; symbol: string; decimals: number; amount: string }; out: { address: string; symbol: string; decimals: number; amount: string } };
export async function holdings(a: string): Promise<Holding[]> {
  const out: Holding[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await getJSON<{ holdings: Holding[]; pages?: number }>(`${MONTRA_API}/api/wallets/${a}/holdings?page=${page}`, 2);
    out.push(...(r.holdings ?? []));
    if (!r.pages || page >= r.pages) break;
  }
  return out;
}
export async function swaps(a: string, max = 1500): Promise<Swap[]> {
  const out: Swap[] = [];
  let cursor: string | null = null;
  for (let k = 0; k < Math.ceil(max / 100); k++) {
    const r: { swaps: Swap[]; next: string | null } = await getJSON(`${MONTRA_API}/api/wallets/${a}/swaps?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, 2);
    out.push(...(r.swaps ?? []));
    if (!r.next || !r.swaps?.length) break;
    cursor = r.next;
  }
  return out;
}
export const tokenInfo = (a: string) => getJSON<TokenLite & Record<string, unknown>>(`${MONTRA_API}/api/tokens/${a}`, 1, 15000);

/** Per-token P/L from the wallet's swaps: what it paid in, what it took out, what it still holds (at today's price). */
export type Pnl = { a: string; s: string; i?: string; bought: number; sold: number; now: number; pnl: number; buys: number; sells: number; first: number; last: number };
export function pnl(sw: Swap[], hold: Holding[]): { rows: Pnl[]; total: number; invested: number; timeline: { t: number; usd: number; buy: boolean; s: string }[] } {
  const m = new Map<string, Pnl>();
  const QUOTES = new Set(["HYPE", "WHYPE", "KNTQ", "USDT0", "USDC", "USDe", "USDH", "kHYPE", "stHYPE"]);
  const timeline: { t: number; usd: number; buy: boolean; s: string }[] = [];
  for (const x of sw) {
    // a buy: quote in, token out; a sell: token in, quote out. The token is the side that isn't a quote.
    const buy = QUOTES.has(x.in.symbol) && !QUOTES.has(x.out.symbol);
    const tok = buy ? x.out : x.in;
    if (QUOTES.has(tok.symbol)) continue;
    const k = tok.address.toLowerCase();
    const r = m.get(k) ?? { a: k, s: tok.symbol, bought: 0, sold: 0, now: 0, pnl: 0, buys: 0, sells: 0, first: x.at, last: x.at };
    if (buy) { r.bought += x.usd || 0; r.buys++; } else { r.sold += x.usd || 0; r.sells++; }
    r.first = Math.min(r.first, x.at); r.last = Math.max(r.last, x.at);
    m.set(k, r);
    timeline.push({ t: x.at, usd: x.usd || 0, buy, s: tok.symbol });
  }
  for (const h of hold) {
    const r = m.get(h.address.toLowerCase());
    if (r) { r.now = h.valueUsd ?? 0; r.i = h.imageUrl; }
  }
  const rows = [...m.values()].map((r) => ({ ...r, pnl: r.sold + r.now - r.bought })).sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl));
  return { rows, total: rows.reduce((s, r) => s + r.pnl, 0), invested: rows.reduce((s, r) => s + r.bought, 0), timeline: timeline.sort((a, b) => a.t - b.t) };
}

// ------------------------------------------------------------------ formatting
export const usd = (n: number, dp?: number) => {
  if (!isFinite(n)) return "$0";
  const a = Math.abs(n);
  if (dp === undefined) dp = a >= 1000 ? 0 : a >= 1 ? 2 : 4;
  if (a > 0 && a < 0.0001) return "$" + n.toPrecision(2);
  return (n < 0 ? "−$" : "$") + a.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
};
export const usdShort = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? "−$" : "$";
  if (a >= 1e9) return s + (a / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return s + (a / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return s + (a / 1e3).toFixed(1) + "K";
  return usd(n, a >= 100 ? 0 : undefined);
};
export const int = (n: number) => Math.round(n).toLocaleString("en-US");
export const amt = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : n >= 1 ? n.toFixed(1) : n.toPrecision(2));
export const short = (a?: string | null) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export const date = (ms?: number | null) => (ms ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
export const ago = (ms?: number | null) => {
  if (!ms) return "—";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return Math.round(s) + "s ago";
  if (s < 5400) return Math.round(s / 60) + "m ago";
  if (s < 129600) return Math.round(s / 3600) + "h ago";
  return Math.round(s / 86400) + "d ago";
};
export const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s.trim());
export const img = (u?: string | null) => (u ? `/api/img?u=${encodeURIComponent(u)}` : undefined);
export const tradeUrl = (a: string) => `${SITE}/token/${a}`;
export const txUrl = (tx: string) => `https://hyperevmscan.io/tx/${tx}`;
export const addrUrl = (a: string) => `https://hyperevmscan.io/address/${a}`;
