import { useEffect, useState } from "react";
import { MONTRA_API, usdShort, int, date, short, tradeUrl, img, type Meta } from "../api";
import type { Nav } from "../App";
import { Close, Skeleton } from "./WalletPanel";

type Info = { address: string; name: string; symbol: string; imageUrl?: string; marketCapUsd?: number; holders?: number; launchedAt?: number; creator?: string; description?: string; graduation?: { graduatedAt: number | null }; volume24hUsd?: number; change24hPct?: number; metadata?: { description?: string } };
type H = { address: string; pct: number; isCreator?: boolean };

export function TokenPanel({ a, meta, nav, onClose }: { a: string; meta: Meta | null; nav: Nav; onClose: () => void }) {
  const [t, setT] = useState<Info | null>(null);
  const [h, setH] = useState<{ holders: H[]; count: number; top10Pct: number } | null>(null);
  const [err, setErr] = useState(false);
  const c = meta?.constellations.find((x) => x.a === a);
  useEffect(() => {
    fetch(`${MONTRA_API}/api/tokens/${a}`).then((r) => r.json()).then(setT).catch(() => setErr(true));
    fetch(`${MONTRA_API}/api/tokens/${a}/holders?limit=12`).then((r) => r.json()).then(setH).catch(() => {});
  }, [a]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const desc = t?.description || t?.metadata?.description;

  return (
    <aside className="panel" aria-label={`Token ${t?.symbol ?? a}`}>
      <div className="panel-head">
        <div className="tok-head">
          {t?.imageUrl && <img src={img(t.imageUrl)} alt="" width={44} height={44} className="tok-big" />}
          <div>
            <p className="label">{c ? "Constellation" : "Token"}{t?.graduation?.graduatedAt ? " · Graduated" : ""}</p>
            <h2 className="tok-name">{t ? <>{t.name} <span className="dim mono">${t.symbol}</span></> : err ? short(a) : "…"}</h2>
          </div>
        </div>
        <div className="head-actions"><button type="button" className="icon-btn" onClick={onClose} aria-label="Close the token"><Close /></button></div>
      </div>
      <div className="panel-body">
        <dl className="stats">
          <div><dt>Market cap</dt><dd className="mono gold">{t ? usdShort(t.marketCapUsd ?? 0) : "…"}</dd></div>
          <div><dt>Holders</dt><dd className="mono">{t ? int(t.holders ?? 0) : "…"}</dd></div>
          <div><dt>Launched</dt><dd className="mono">{t ? date(t.launchedAt) : "…"}</dd></div>
          <div><dt>Stars at home here</dt><dd className="mono">{c ? int(c.homed) : "—"}</dd></div>
        </dl>
        {desc && <p className="desc">{desc.length > 260 ? desc.slice(0, 257) + "…" : desc}</p>}
        <div className="panel-actions">
          <button type="button" className="btn-gold" onClick={() => nav.bubble(a)}>Open the bubble map</button>
          <a className="btn-ghost" href={tradeUrl(a)} target="_blank" rel="noreferrer">Trade on Montra</a>
        </div>
        <h3 className="sub">Top holders {h && <span className="dim">· top 10 hold {h.top10Pct.toFixed(1)}%</span>}</h3>
        {!h ? <Skeleton n={6} /> : (
          <ol className="rows">
            {h.holders.map((x, k) => (
              <li key={x.address}>
                <button type="button" className="row" onClick={() => nav.openWallet(x.address)}>
                  <span className="mono dim rank">{k + 1}</span>
                  <span className="mono">{short(x.address)}</span>
                  {x.isCreator && <span className="chip warm sm">Creator</span>}
                  <span className="mono r">{x.pct.toFixed(2)}%</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {t?.creator && (<><h3 className="sub">Creator</h3><button type="button" className="row" onClick={() => nav.openWallet(t.creator!)}><span className="dot warm" aria-hidden="true" /><span className="mono">{short(t.creator)}</span><span className="dim r">Trace the creator</span></button></>)}
      </div>
    </aside>
  );
}
