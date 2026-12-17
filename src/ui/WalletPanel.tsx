import { useEffect, useMemo, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { Sky } from "../sky/Sky";
import { trace, holdings as getHoldings, swaps as getSwaps, similar as getSimilar, pnl, usd, usdShort, int, amt, short, date, ago, img, txUrl, addrUrl,
  type Meta, type Trace, type Holding, type Swap, type Similar, type Place } from "../api";
import type { Nav } from "../App";
import { shareCard } from "./share";
import { Scramble } from "./fx";

type Tab = "overview" | "trades" | "trace" | "like";

export function WalletPanel({ a, meta, sky, nav, onClose }: { a: string; meta: Meta | null; sky: RefObject<Sky | null>; nav: Nav; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [tr, setTr] = useState<Trace | null>(null);
  const [trErr, setTrErr] = useState(false);
  const [hold, setHold] = useState<Holding[] | null>(null);
  const [sw, setSw] = useState<Swap[] | null>(null);
  const [sim, setSim] = useState<Similar | null>(null);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState<string | null>(null);

  useEffect(() => {
    trace(a).then((t) => { setTr(t); if (t.star) nav.focus(t.star); }).catch(() => setTrErr(true));
    getHoldings(a).then(setHold).catch(() => setHold([]));
    getSwaps(a).then(setSw).catch(() => setSw([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a]);
  useEffect(() => { if (tab === "like" && !sim) getSimilar(a).then(setSim).catch(() => setSim({ a, list: [] })); }, [tab, a, sim]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);

  const value = useMemo(() => (hold ?? []).reduce((s, h) => s + (h.valueUsd ?? 0), 0), [hold]);
  const P = useMemo(() => (sw && hold ? pnl(sw, hold) : null), [sw, hold]);
  const star = tr?.star && tr.star.i >= 0 ? tr.star : null;
  const brighter = star && meta ? (1 - star.i / meta.stars) * 100 : null;
  const homeTok = (hold ?? []).slice().sort((x, y) => (y.valueUsd ?? 0) - (x.valueUsd ?? 0))[0];

  async function share() {
    const s = sky.current; if (!s || !meta) return;
    const pos = star?.pos ? new THREE.Vector3(...star.pos) : star ? s.starPos(star.i) : null;
    const url = await shareCard({ sky: s, pos, a, rank: star ? star.i + 1 : null, brighter, stars: meta.stars, home: homeTok?.symbol ?? null, firstSeen: tr?.firstSeen ?? null, value, tokens: hold?.length ?? 0, pnl: P?.total ?? null });
    setSharing(url);
  }
  const shareText = `My wallet is a star in the Montra Sky${brighter != null ? `, brighter than ${brighter.toFixed(1)}% of ${int(meta?.stars ?? 0)} holders` : ""}. Find yours:`;

  return (
    <aside className="panel" aria-label={`Wallet ${a}`}>
      <div className="panel-head">
        <div>
          <p className="label">Wallet{tr?.created?.length ? " · Launch creator" : ""}</p>
          <h2 className="addr mono" title={a}><Scramble text={short(a)} /></h2>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn" onClick={() => { navigator.clipboard?.writeText(a); setCopied(true); setTimeout(() => setCopied(false), 1400); }} aria-label="Copy the address">
            {copied ? <Check /> : <CopyIcon />}
          </button>
          <a className="icon-btn" href={addrUrl(a)} target="_blank" rel="noreferrer" aria-label="Open in the HyperEVM explorer"><Ext /></a>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close the wallet"><Close /></button>
        </div>
      </div>

      <p className="star-line">
        {star && star.i === 0 ? <>The <b className="gold">brightest star</b> of {int(meta!.stars)}</> : star && brighter != null ? <>Brighter than <b className="gold">{brighter >= 99.95 ? brighter.toFixed(2) : brighter.toFixed(1)}%</b> of {int(meta!.stars)} stars</>
          : tr && !tr.known ? "This wallet has never held an Elysium token." : tr ? "Not in the sky yet: it appears in the next star set." : trErr ? "The trace service is busy. Holdings and trades below are live." : "Finding its star…"}
      </p>

      <div className="tabs" role="tablist">
        {([["overview", "Overview"], ["trades", "Trades & P/L"], ["trace", "Trace"], ["like", "Wallets like it"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      <div className="panel-body">
        {tab === "overview" && (
          <>
            <dl className="stats">
              <div><dt>Held now</dt><dd className="mono gold">{hold ? usdShort(value) : "…"}</dd></div>
              <div><dt>Trading P/L</dt><dd className={"mono " + (P ? (P.total >= 0 ? "pos" : "neg") : "")}>{P ? (P.total >= 0 ? "+" : "") + usdShort(P.total) : "…"}</dd></div>
              <div><dt>First seen</dt><dd className="mono">{tr?.firstSeen ? date(tr.firstSeen) : tr ? "—" : "…"}</dd></div>
              <div><dt>Tokens held</dt><dd className="mono">{hold ? int(hold.length) : "…"}</dd></div>
            </dl>
            {(tr?.created?.length || tr?.early?.length) ? (
              <div className="chips">
                {!!tr?.created?.length && <span className="chip warm">Created {tr.created.length} launch{tr.created.length > 1 ? "es" : ""}</span>}
                {!!tr?.early?.length && <span className="chip">Bought {tr.early.length} launch{tr.early.length > 1 ? "es" : ""} in their first seconds</span>}
              </div>
            ) : null}
            {P && P.timeline.length > 1 && <Timeline t={P.timeline} />}
            <h3 className="sub">Holdings</h3>
            {hold === null ? <Skeleton n={5} /> : hold.length === 0 ? <p className="empty">Holds no Montra tokens right now.</p> : (
              <ul className="rows">
                {hold.slice().sort((x, y) => (y.valueUsd ?? 0) - (x.valueUsd ?? 0)).slice(0, 12).map((h) => (
                  <li key={h.address}>
                    <button type="button" className="row" onClick={() => nav.openToken(h.address)}>
                      <TokImg src={h.imageUrl} />
                      <span className="sym">{h.symbol}</span>
                      <span className="mono dim">{amt(Number(BigInt(h.balance)) / 1e18)}</span>
                      <span className="mono r">{usdShort(h.valueUsd ?? 0)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="panel-actions">
              <button type="button" className="btn-gold" onClick={share} disabled={!meta}>Make my star card</button>
              <button type="button" className="btn-ghost" onClick={() => setTab("like")}>Find wallets like it</button>
            </div>
          </>
        )}

        {tab === "trades" && (
          <>
            {sw === null ? <Skeleton n={6} /> : sw.length === 0 ? <p className="empty">No trades on Montra from this wallet.</p> : (
              <>
                <dl className="stats">
                  <div><dt>Put in</dt><dd className="mono">{usdShort(P!.invested)}</dd></div>
                  <div><dt>P/L, sold + held</dt><dd className={"mono " + (P!.total >= 0 ? "pos" : "neg")}>{(P!.total >= 0 ? "+" : "") + usdShort(P!.total)}</dd></div>
                  <div><dt>Trades</dt><dd className="mono">{int(sw.length)}{sw.length >= 1500 ? "+" : ""}</dd></div>
                  <div><dt>First trade</dt><dd className="mono">{date(sw[sw.length - 1]?.at)}</dd></div>
                </dl>
                <h3 className="sub">By token</h3>
                <table className="tbl">
                  <thead><tr><th>Token</th><th className="r">In</th><th className="r">Out + held</th><th className="r">P/L</th></tr></thead>
                  <tbody>
                    {P!.rows.slice(0, 25).map((r) => (
                      <tr key={r.a} onClick={() => nav.openToken(r.a)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && nav.openToken(r.a)}>
                        <td><span className="sym">{r.s}</span></td>
                        <td className="mono r">{usdShort(r.bought)}</td>
                        <td className="mono r">{usdShort(r.sold + r.now)}</td>
                        <td className={"mono r " + (r.pnl >= 0 ? "pos" : "neg")}>{(r.pnl >= 0 ? "+" : "") + usdShort(r.pnl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <h3 className="sub">Latest trades</h3>
                <ul className="rows">
                  {sw.slice(0, 30).map((x) => {
                    const buy = x.out.symbol !== "HYPE" && x.in.symbol !== x.out.symbol && ["HYPE", "WHYPE", "KNTQ", "USDT0", "USDC"].includes(x.in.symbol);
                    const tok = buy ? x.out : x.in;
                    return (
                      <li key={x.txHash + tok.address}>
                        <a className="row" href={txUrl(x.txHash)} target="_blank" rel="noreferrer">
                          <span className={"tag " + (buy ? "buy" : "sell")}>{buy ? "Buy" : "Sell"}</span>
                          <span className="sym">{tok.symbol}</span>
                          <span className="mono dim">{ago(x.at)}</span>
                          <span className="mono r">{usd(x.usd ?? 0, 0)}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}

        {tab === "trace" && (
          <>
            <p className="note">Links come from on-chain transfers of Elysium tokens between wallets. They show who sent what to whom, never who owns what.</p>
            {!tr ? (trErr ? <p className="empty">The trace service is busy. Try again in a minute.</p> : <Skeleton n={6} />) : !tr.known ? <p className="empty">No Elysium transfers for this wallet yet.</p> : (
              <>
                <dl className="stats">
                  <div><dt>First seen</dt><dd className="mono">{date(tr.firstSeen)}</dd></div>
                  <div><dt>Token transfers</dt><dd className="mono">{int(tr.transfersTotal ?? 0)}</dd></div>
                </dl>
                <h3 className="sub">First tokens came from</h3>
                {tr.fundedBy ? <WalletRow a={tr.fundedBy.a} star={tr.fundedBy.star} nav={nav} right={date(tr.fundedBy.ts)} /> : <p className="empty">Its first tokens came from a pool or contract (a buy), not another wallet.</p>}
                <h3 className="sub">Linked by transfers <span className="dim">({tr.linked?.length ?? 0})</span></h3>
                {tr.linked?.length ? <ul className="rows">{tr.linked.map((l) => <li key={l.a}><WalletRow a={l.a} star={l.star} nav={nav} right={`${l.sent ? `${l.sent} sent` : ""}${l.sent && l.received ? " · " : ""}${l.received ? `${l.received} received` : ""}`} /></li>)}</ul> : <p className="empty">No direct transfers with other wallets.</p>}
                {!!tr.funded?.length && (<>
                  <h3 className="sub">Wallets whose first tokens came from here <span className="dim">({tr.funded.length})</span></h3>
                  <ul className="rows">{tr.funded.map((f) => <li key={f.a}><WalletRow a={f.a} star={f.star} nav={nav} /></li>)}</ul>
                </>)}
                {!!tr.created?.length && (<>
                  <h3 className="sub">Launches it created</h3>
                  <ul className="rows">{tr.created.slice(0, 20).map((t) => <li key={t.a}><TokRow t={t} nav={nav} right={date(t.l)} /></li>)}</ul>
                </>)}
                {!!tr.early?.length && (<>
                  <h3 className="sub">Bought in the first seconds after launch</h3>
                  <ul className="rows">{tr.early.slice(0, 20).map((t) => <li key={t.a}><TokRow t={t} nav={nav} right={`${Math.max(0, t.blocks)} blocks in`} /></li>)}</ul>
                </>)}
                <h3 className="sub">Transfers in and out</h3>
                <ul className="rows">
                  {(tr.transfers ?? []).slice(0, 80).map((x, k) => (
                    <li key={k}>
                      <a className="row" href={txUrl(x.tx)} target="_blank" rel="noreferrer">
                        <span className={"tag " + (x.dir === "in" ? "buy" : "sell")}>{x.dir === "in" ? "In" : "Out"}</span>
                        <span className="sym">{x.s ?? short(x.tok)}</span>
                        <span className="mono dim">{x.otherKind === 2 ? "pool / contract" : x.otherKind === 3 ? "burn" : short(x.other)}</span>
                        <span className="mono r">{x.usd >= 0.01 ? usdShort(x.usd) : amt(x.amt)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
                {tr.progress && tr.progress.left > 0 && <p className="note">Still reading older history: {int(tr.progress.left)} block windows to go.</p>}
              </>
            )}
          </>
        )}

        {tab === "like" && (
          <>
            <p className="note">Wallets holding the same tokens. Rare tokens count for more than popular ones.</p>
            {!sim ? <Skeleton n={6} /> : sim.list.length === 0 ? <p className="empty">No close matches yet.</p> : (
              <ul className="rows">{sim.list.map((s) => <li key={s.a}><WalletRow a={s.a} star={s.star} nav={nav} right={`${s.shared} shared of ${s.theirs}`} /></li>)}</ul>
            )}
          </>
        )}
      </div>

      {sharing && createPortal(
        <div className="modal" role="dialog" aria-modal="true" aria-label="Your star card" onClick={() => setSharing(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <img src={sharing} alt="Your star card: your wallet's place in the Montra Sky" />
            <div className="panel-actions">
              <a className="btn-gold" href={sharing} download={`montra-sky-${a.slice(2, 8)}.png`}>Download the card</a>
              <a className="btn-ghost" target="_blank" rel="noreferrer" href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(location.origin + "/?w=" + a)}`}>Post on X</a>
              <button type="button" className="link" onClick={() => setSharing(null)}>Close</button>
            </div>
          </div>
        </div>, document.body
      )}
    </aside>
  );
}

function Timeline({ t }: { t: { t: number; usd: number; buy: boolean }[] }) {
  const W = 360, H = 78, t0 = t[0].t, t1 = t[t.length - 1].t || t0 + 1;
  const max = Math.max(...t.map((x) => x.usd), 1);
  return (
    <figure className="timeline" aria-label={`${t.length} trades from ${date(t0)} to ${date(t1)}: buys above the line, sells below`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--line)" />
        {t.slice(-600).map((x, k) => {
          const px = ((x.t - t0) / Math.max(1, t1 - t0)) * (W - 8) + 4;
          const h = 3 + Math.sqrt(x.usd / max) * (H / 2 - 6);
          return <line key={k} x1={px} x2={px} y1={H / 2} y2={x.buy ? H / 2 - h : H / 2 + h} stroke={x.buy ? "var(--gold)" : "var(--neg)"} strokeWidth="1.4" strokeOpacity="0.85" />;
        })}
      </svg>
      <div className="tl-axis mono"><span>{date(t0)}</span><span>buys ↑ sells ↓</span><span>{date(t1)}</span></div>
    </figure>
  );
}

export function WalletRow({ a, star, nav, right }: { a: string; star?: Place; nav: Nav; right?: string }) {
  return (
    <button type="button" className="row" onClick={() => nav.openWallet(a, star ?? undefined)}>
      <span className="dot" aria-hidden="true" />
      <span className="mono">{short(a)}</span>
      <span className="mono dim r">{right}</span>
    </button>
  );
}
function TokRow({ t, nav, right }: { t: { a: string; s?: string; i?: string; n?: string }; nav: Nav; right?: string }) {
  return (
    <button type="button" className="row" onClick={() => nav.openToken(t.a)}>
      <TokImg src={t.i} />
      <span className="sym">{t.s ?? short(t.a)}</span>
      <span className="dim nm">{t.n}</span>
      <span className="mono dim r">{right}</span>
    </button>
  );
}
export function TokImg({ src }: { src?: string | null }) {
  const [bad, setBad] = useState(false);
  return src && !bad ? <img className="tok" src={img(src)} alt="" width={22} height={22} loading="lazy" onError={() => setBad(true)} /> : <span className="tok ph" aria-hidden="true" />;
}
export function Skeleton({ n }: { n: number }) {
  return <ul className="rows skel" aria-label="Loading">{Array.from({ length: n }, (_, k) => <li key={k}><span /></li>)}</ul>;
}
const CopyIcon = () => <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><rect x="6.5" y="6.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M4.5 12.5v-7a1 1 0 0 1 1-1h7" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>;
const Check = () => <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
const Ext = () => <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M8 4.5H4.5v11h11V12M11 4.5h4.5V9M15.5 4.5L9 11" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>;
export const Close = () => <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
