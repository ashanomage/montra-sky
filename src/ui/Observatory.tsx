import { useEffect, useState } from "react";
import { whales as getWhales, overlap as getOverlap, usdShort, int, short, ago, img, txUrl, type Meta, type World, type Whale, type Overlap } from "../api";
import type { Nav } from "../App";
import { Close, Skeleton, WalletRow, TokImg } from "./WalletPanel";

type Tab = "brightest" | "whales" | "overlap" | "novas" | "burn";

export function Observatory({ meta, world, nav, onClose }: { meta: Meta | null; world: World; nav: Nav; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("brightest");
  const [wh, setWh] = useState<Whale[] | null>(null);
  useEffect(() => { if (tab === "whales") { getWhales().then((r) => setWh(r.list)).catch(() => setWh([])); const t = setInterval(() => getWhales().then((r) => setWh(r.list)).catch(() => {}), 30e3); return () => clearInterval(t); } }, [tab]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const sym = (a: string) => meta?.constellations.find((c) => c.a === a)?.s ?? short(a);

  return (
    <aside className="panel wide" aria-label="Observatory">
      <div className="panel-head">
        <div><p className="label">Observatory</p><h2 className="tok-name">What the sky is doing</h2></div>
        <div className="head-actions"><button type="button" className="icon-btn" onClick={onClose} aria-label="Close the observatory"><Close /></button></div>
      </div>
      <div className="tabs" role="tablist">
        {([["brightest", "Brightest"], ["whales", "Whale radar"], ["overlap", "Overlap"], ["novas", "Supernovas"], ["burn", "Burn core"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="panel-body">
        {tab === "brightest" && (
          <>
            <p className="note">The wallets holding the most value across every Elysium token, at the last star count. Pools and contracts are left out.</p>
            {!meta ? <Skeleton n={8} /> : (
              <ol className="rows">
                {meta.top.map((t) => (
                  <li key={t.a}>
                    <button type="button" className="row" onClick={() => nav.openWallet(t.a, { ver: meta.ver, i: t.i })}>
                      <span className="mono dim rank">{t.i + 1}</span>
                      <span className="mono">{short(t.a)}</span>
                      <span className="dim">{t.creator ? "creator · " : ""}home ${sym(t.home)}</span>
                      <span className="mono r gold">{usdShort(t.usd)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        {tab === "whales" && (
          <>
            <p className="note">The biggest buys and sells of the last 24 hours, read from the chain as they land. Refreshes every 30 seconds.</p>
            {!wh ? <Skeleton n={8} /> : wh.length === 0 ? <p className="empty">The radar is quiet. Big trades show up here as they happen.</p> : (
              <ul className="rows">
                {wh.map((w, k) => (
                  <li key={k}>
                    <button type="button" className="row" onClick={() => nav.openWallet(w.a, w.star ?? undefined)}>
                      <span className={"tag " + (w.kind === "buy" ? "buy" : "sell")}>{w.kind === "buy" ? "Buy" : "Sell"}</span>
                      <TokImg src={w.i} /><span className="sym">{w.s}</span>
                      <span className="mono dim">{short(w.a)} · {ago(w.ts)}</span>
                      <span className="mono r gold">{usdShort(w.usd)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {tab === "overlap" && <OverlapTool meta={meta} nav={nav} />}
        {tab === "novas" && (
          <>
            <p className="note">Launches that graduated, newest first. Each one flashes as a supernova in the sky when it happens.</p>
            {!world.graduations ? <Skeleton n={8} /> : (
              <ul className="rows">
                {world.graduations.map((g) => (
                  <li key={g.a}>
                    <button type="button" className="row" onClick={() => nav.openToken(g.a)}>
                      <TokImg src={g.i} /><span className="sym">{g.s}</span><span className="dim nm">{g.n}</span>
                      <span className="mono dim">{ago(g.at)}</span><span className="mono r">{usdShort(g.m ?? 0)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {tab === "burn" && (
          <>
            <p className="note">The ring at the centre of the sky is MONTRA’s burn core. It brightens whenever a new buyback lands.</p>
            <dl className="stats">
              <div><dt>MONTRA burned by buybacks</dt><dd className="mono gold">{world.buyback ? int(world.buyback.burned) : "…"}</dd></div>
              <div><dt>At today’s price</dt><dd className="mono gold">{world.buyback?.montraUsd ? usdShort(world.buyback.burned * world.buyback.montraUsd) : "…"}</dd></div>
            </dl>
            <p className="note">Counts automatic buybacks plus treasury buys, the same total Montra’s buyback page shows. The supply burned at launch is not included.</p>
            <a className="btn-ghost" href="https://montramarkets.xyz/buyback" target="_blank" rel="noreferrer">Open Montra’s buyback page</a>
          </>
        )}
      </div>
    </aside>
  );
}

function OverlapTool({ meta, nav }: { meta: Meta | null; nav: Nav }) {
  const opts = (meta?.constellations ?? []).slice(0, 80);
  const [a, setA] = useState(opts[0]?.a ?? "");
  const [b, setB] = useState(opts[1]?.a ?? "");
  const [r, setR] = useState<Overlap | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!a && opts[0]) setA(opts[0].a); if (!b && opts[1]) setB(opts[1].a); }, [opts.length]);
  const run = () => { if (!a || !b || a === b) return; setBusy(true); getOverlap(a, b).then(setR).catch(() => setR(null)).finally(() => setBusy(false)); };
  useEffect(run, [a, b]);
  // Venn: circle areas follow community sizes, the overlap distance solved roughly from the shared count
  const venn = r && !r.error ? vennGeom(r.na, r.nb, r.both) : null;
  return (
    <>
      <p className="note">Pick two communities to see how many wallets hold both.</p>
      <div className="pair">
        <label className="field"><span className="label">First</span>
          <select value={a} onChange={(e) => setA(e.target.value)}>{opts.map((o) => <option key={o.a} value={o.a}>{o.s}</option>)}</select></label>
        <label className="field"><span className="label">Second</span>
          <select value={b} onChange={(e) => setB(e.target.value)}>{opts.map((o) => <option key={o.a} value={o.a}>{o.s}</option>)}</select></label>
      </div>
      {busy && <Skeleton n={3} />}
      {r && !busy && (r.error ? <p className="empty">One of these isn't indexed yet.</p> : (
        <>
          {venn && (
            <svg className="venn" viewBox="0 0 400 220" role="img" aria-label={`${int(r.na)} hold ${r.ma?.s}, ${int(r.nb)} hold ${r.mb?.s}, ${int(r.both)} hold both`}>
              <circle cx={venn.x1} cy="110" r={venn.r1} fill="rgba(214,178,106,0.10)" stroke="#d6b26a" />
              <circle cx={venn.x2} cy="110" r={venn.r2} fill="rgba(127,149,184,0.10)" stroke="#7f95b8" />
              <text x={venn.x1 - venn.r1 * 0.45} y="114" textAnchor="middle" className="vt">{int(r.na - r.both)}</text>
              <text x={venn.x2 + venn.r2 * 0.45} y="114" textAnchor="middle" className="vt">{int(r.nb - r.both)}</text>
              <text x={(venn.x1 + venn.r1 + venn.x2 - venn.r2) / 2} y="114" textAnchor="middle" className="vt gold">{int(r.both)}</text>
              <text x={venn.x1} y={110 - venn.r1 - 8} textAnchor="middle" className="vl">${r.ma?.s}</text>
              <text x={venn.x2} y={110 - venn.r2 - 8} textAnchor="middle" className="vl">${r.mb?.s}</text>
            </svg>
          )}
          <dl className="stats">
            <div><dt>Hold both</dt><dd className="mono gold">{int(r.both)}</dd></div>
            <div><dt>Share of {r.ma?.s}</dt><dd className="mono">{r.na ? ((r.both / r.na) * 100).toFixed(1) : 0}%</dd></div>
            <div><dt>Share of {r.mb?.s}</dt><dd className="mono">{r.nb ? ((r.both / r.nb) * 100).toFixed(1) : 0}%</dd></div>
            <div><dt>Hold either</dt><dd className="mono">{int(r.na + r.nb - r.both)}</dd></div>
          </dl>
          <h3 className="sub">Biggest wallets in both</h3>
          <ul className="rows">{r.shared.filter((s) => s.a).map((s) => <li key={s.a}><WalletRow a={s.a} star={s.star} nav={nav} /></li>)}</ul>
        </>
      ))}
    </>
  );
}
function vennGeom(na: number, nb: number, both: number) {
  const max = Math.max(na, nb, 1);
  const r1 = 20 + 70 * Math.sqrt(na / max), r2 = 20 + 70 * Math.sqrt(nb / max);
  const f = Math.min(1, both / Math.max(1, Math.min(na, nb)));
  const d = (r1 + r2) - f * Math.min(r1, r2) * 1.6 - 4;
  const cx = 200;
  return { r1, r2, x1: cx - d / 2, x2: cx + d / 2 };
}
// re-export for the token image in rows
export { img };
