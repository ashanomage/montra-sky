// Bubble map: a token's top 200 holders as bubbles sized by share of supply, with lines where two holders moved Elysium tokens
// between them (directly, or through one quiet in-between wallet). Linked groups are clusters, with their combined share.
import { useEffect, useMemo, useRef, useState } from "react";
import { forceSimulation, forceManyBody, forceCollide, forceLink, forceX, forceY, type SimulationNodeDatum, type SimulationLinkDatum } from "d3-force";
import { bubble as getBubble, short, int, img, type Bubble, type BubbleHolder, type Meta } from "../api";
import type { Nav } from "../App";
import { Close, Skeleton } from "./WalletPanel";

type N = SimulationNodeDatum & { h: BubbleHolder; r: number; cl: number };
type L = SimulationLinkDatum<N> & { via: string | null; n: number; toks: string[] };
// cluster tones: brass, verdigris, slate, copper, oxblood, sand; quiet metals, never neon
const TONES = ["#d6b26a", "#5fa39a", "#7f95b8", "#c27b52", "#a5545a", "#c9b48f", "#6e9a6a", "#9c8466"];

export function Bubblemap({ a, meta, nav, onClose, onPickToken }: { a: string; meta: Meta | null; nav: Nav; onClose: () => void; onPickToken: (a: string) => void }) {
  const [b, setB] = useState<Bubble | null>(null);
  const [err, setErr] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [cl, setCl] = useState<number | null>(null);
  const [hideContracts, setHideContracts] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<N[]>([]);
  const view = useRef({ k: 1, x: 0, y: 0 });
  const selRef = useRef<string | null>(null); selRef.current = sel;
  const clRef = useRef<number | null>(null); clRef.current = cl;

  useEffect(() => { getBubble(a).then(setB).catch(() => setErr(true)); }, [a]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && (sel ? setSel(null) : onClose()); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose, sel]);

  const clusterOf = useMemo(() => {
    const m = new Map<string, number>();
    b?.clusters.forEach((c, i) => c.members.forEach((x) => m.set(x, i)));
    return m;
  }, [b]);
  const flags = useMemo(() => {
    const h = b?.holders ?? [];
    return { snipers: h.filter((x) => x.sniper), fresh: h.filter((x) => x.fresh && x.kind === "wallet"), creator: h.filter((x) => x.creator) };
  }, [b]);

  // ------------------------------------------------------------------ layout + draw
  useEffect(() => {
    if (!b || !canvas.current) return;
    const cv = canvas.current, ctx = cv.getContext("2d")!;
    const dpr = Math.min(devicePixelRatio, 2);
    const size = () => { cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; };
    size();
    const list = b.holders.filter((h) => !(hideContracts && (h.kind !== "wallet")));
    const maxPct = Math.max(...list.map((h) => h.pct), 0.01);
    const base = Math.min(cv.clientWidth, cv.clientHeight);
    const nodes: N[] = list.map((h) => ({ h, r: 3 + Math.sqrt(h.pct / maxPct) * base * 0.075, cl: clusterOf.get(h.a) ?? -1 }));
    const idx = new Map(nodes.map((n) => [n.h.a, n]));
    const links: L[] = b.links.filter((l) => idx.has(l.s) && idx.has(l.t)).map((l) => ({ source: idx.get(l.s)!, target: idx.get(l.t)!, via: l.via, n: l.n, toks: l.toks }));
    nodesRef.current = nodes;
    const sim = forceSimulation(nodes)
      .force("charge", forceManyBody<N>().strength((d) => -8 - d.r * 0.6))
      .force("collide", forceCollide<N>((d) => d.r + 2).strength(0.9))
      .force("link", forceLink<N, L>(links).distance((l) => (l.source as N).r + (l.target as N).r + 14).strength(0.5))
      .force("x", forceX(0).strength(0.045)).force("y", forceY(0).strength(0.06))
      .alphaDecay(0.03);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) { sim.stop(); for (let i = 0; i < 260; i++) sim.tick(); }
    let raf = 0;
    const draw = () => {
      const W = cv.width, H = cv.height, v = view.current, sel = selRef.current, cl = clRef.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.setTransform(dpr * v.k, 0, 0, dpr * v.k, W / 2 + v.x * dpr, H / 2 + v.y * dpr);
      for (const l of links) {
        const s = l.source as N, t = l.target as N;
        const on = (sel && (s.h.a === sel || t.h.a === sel)) || (cl != null && s.cl === cl);
        ctx.strokeStyle = on ? "rgba(240,215,160,0.9)" : "rgba(200,190,170,0.28)";
        ctx.lineWidth = (on ? 1.6 : 1) / v.k;
        ctx.setLineDash(l.via ? [4 / v.k, 4 / v.k] : []);
        ctx.beginPath(); ctx.moveTo(s.x!, s.y!); ctx.lineTo(t.x!, t.y!); ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const n of nodes) {
        const tone = n.cl >= 0 ? TONES[n.cl % TONES.length] : n.h.kind !== "wallet" ? "#3a3632" : "#8b9099";
        const faded = (cl != null && n.cl !== cl) || (sel && n.h.a !== sel && !links.some((l) => ((l.source as N).h.a === sel && l.target === n) || ((l.target as N).h.a === sel && l.source === n)));
        ctx.globalAlpha = faded ? 0.22 : 1;
        ctx.fillStyle = tone + (n.h.kind === "wallet" ? "38" : "22");
        ctx.strokeStyle = tone; ctx.lineWidth = (n.h.a === sel ? 2.4 : 1.2) / v.k;
        ctx.beginPath(); ctx.arc(n.x!, n.y!, n.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (n.h.creator) { ctx.strokeStyle = "#f0c27a"; ctx.lineWidth = 2 / v.k; ctx.setLineDash([3 / v.k, 2 / v.k]); ctx.beginPath(); ctx.arc(n.x!, n.y!, n.r + 4 / v.k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
        if (n.r * v.k > 16) {
          ctx.fillStyle = "#f2f2f2"; ctx.font = `500 ${11 / v.k}px "JetBrains Mono"`; ctx.textAlign = "center";
          ctx.fillText(n.h.pct.toFixed(2) + "%", n.x!, n.y! + 4 / v.k);
          const tag = n.h.creator ? "CREATOR" : n.h.sniper ? "EARLY" : n.h.fresh ? "NEW" : n.h.pool ? "POOL" : n.h.kind === "burn" ? "BURN" : "";
          if (tag && n.r * v.k > 26) { ctx.fillStyle = "#b0a898"; ctx.font = `500 ${9 / v.k}px "JetBrains Mono"`; ctx.fillText(tag, n.x!, n.y! + 16 / v.k); }
        }
      }
      ctx.globalAlpha = 1;
    };
    sim.on("tick", draw);
    const loop = () => { draw(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(size); ro.observe(cv);
    return () => { sim.stop(); cancelAnimationFrame(raf); ro.disconnect(); };
  }, [b, hideContracts, clusterOf]);

  // ------------------------------------------------------------------ pan, zoom, tap
  useEffect(() => {
    const cv = canvas.current; if (!cv) return;
    let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null;
    const toWorld = (cx: number, cy: number) => { const r = cv.getBoundingClientRect(), v = view.current; return [(cx - r.left - r.width / 2 - v.x) / v.k, (cy - r.top - r.height / 2 - v.y) / v.k]; };
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, vx: view.current.x, vy: view.current.y, moved: false }; cv.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 4) drag.moved = true; view.current.x = drag.vx + dx; view.current.y = drag.vy + dy; };
    const up = (e: PointerEvent) => {
      if (drag && !drag.moved) {
        const [x, y] = toWorld(e.clientX, e.clientY);
        const hit = nodesRef.current.find((n) => Math.hypot(n.x! - x, n.y! - y) < n.r + 3);
        setSel(hit ? hit.h.a : null); setCl(null);
      }
      drag = null;
    };
    const wheel = (e: WheelEvent) => { e.preventDefault(); const v = view.current; const k = Math.min(6, Math.max(0.3, v.k * Math.exp(-e.deltaY * 0.0015))); v.x *= k / v.k; v.y *= k / v.k; v.k = k; };
    cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up); cv.addEventListener("wheel", wheel, { passive: false });
    return () => { cv.removeEventListener("pointerdown", down); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerup", up); cv.removeEventListener("wheel", wheel); };
  }, [b]);

  const selH = b?.holders.find((h) => h.a === sel);
  const selLinks = b && sel ? b.links.filter((l) => l.s === sel || l.t === sel) : [];
  const linkedPct = b ? b.clusters.reduce((s, c) => s + c.pct, 0) : 0;
  const options = (meta?.constellations ?? []).slice(0, 60);

  return (
    <section className="bubble" aria-label={`Bubble map of ${b?.meta?.s ?? short(a)} holders`}>
      <div className="bubble-side">
        <div className="panel-head">
          <div>
            <p className="label">Bubble map</p>
            <h2 className="tok-name">{b?.meta?.n ?? (err ? short(a) : "…")} {b?.meta?.s && <span className="dim mono">${b.meta.s}</span>}</h2>
          </div>
          <div className="head-actions"><button type="button" className="icon-btn" onClick={onClose} aria-label="Close the bubble map"><Close /></button></div>
        </div>
        <label className="field">
          <span className="label">Token</span>
          <select value={options.some((o) => o.a === a) ? a : ""} onChange={(e) => e.target.value && onPickToken(e.target.value)}>
            {!options.some((o) => o.a === a) && <option value="">{b?.meta?.s ?? short(a)}</option>}
            {options.map((o) => <option key={o.a} value={o.a}>{o.s}</option>)}
          </select>
        </label>
        {!b ? (err ? <p className="empty">The bubble map service is busy. Try again in a minute.</p> : <><p className="note">Reading the top 200 holders and every transfer between them…</p><Skeleton n={6} /></>) : (
          <div className="bubble-scroll">
            <dl className="stats">
              <div><dt>Holders</dt><dd className="mono">{int(b.count)}</dd></div>
              <div><dt>Top 10 hold</dt><dd className="mono">{b.top10Pct.toFixed(1)}%</dd></div>
              <div><dt>In linked clusters</dt><dd className="mono gold">{linkedPct.toFixed(1)}%</dd></div>
              <div><dt>Early or new wallets</dt><dd className="mono">{flags.snipers.length} · {flags.fresh.length}</dd></div>
            </dl>
            <label className="check"><input type="checkbox" checked={hideContracts} onChange={(e) => setHideContracts(e.target.checked)} /> Hide pools, contracts and burn</label>
            <h3 className="sub">Clusters linked by transfers</h3>
            {b.clusters.length === 0 ? <p className="empty">No two top holders have moved tokens between them.</p> : (
              <ul className="rows">
                {b.clusters.slice(0, 12).map((c, i) => (
                  <li key={i}>
                    <button type="button" className={"row " + (cl === i ? "on" : "")} onClick={() => { setCl(cl === i ? null : i); setSel(null); }} aria-pressed={cl === i}>
                      <span className="swatch" style={{ background: TONES[i % TONES.length] }} aria-hidden="true" />
                      <span>{c.members.length} connected wallets</span>
                      <span className="mono r gold">{c.pct.toFixed(2)}%</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {selH && (
              <div className="pick">
                <h3 className="sub">Selected holder</h3>
                <p className="mono">{short(selH.a)} · {selH.pct.toFixed(3)}%</p>
                <div className="chips">
                  {selH.creator && <span className="chip warm">Creator</span>}
                  {selH.sniper && <span className="chip">Bought {selH.sniperBlocks ?? 0} blocks after launch</span>}
                  {selH.fresh && <span className="chip">New to Elysium: first transfer under an hour before buying</span>}
                  {selH.kind !== "wallet" && <span className="chip">{selH.pool ? "Pool" : selH.kind === "burn" ? "Burn address" : "Contract"}</span>}
                </div>
                {selLinks.length > 0 && <p className="note">Linked to {selLinks.length} holder{selLinks.length > 1 ? "s" : ""}{selLinks.some((l) => l.via) ? " (dashed lines go through one in-between wallet)" : ""}{selLinks.flatMap((l) => l.toks).length ? `, by transfers of ${[...new Set(selLinks.flatMap((l) => l.toks))].slice(0, 4).join(", ")}` : ""}.</p>}
                <button type="button" className="btn-ghost" onClick={() => nav.openWallet(selH.a, selH.star ?? undefined)}>Trace this wallet in the sky</button>
              </div>
            )}
            <h3 className="sub">Holders</h3>
            <ol className="rows">
              {b.holders.slice(0, 60).map((h, k) => (
                <li key={h.a}>
                  <button type="button" className={"row " + (sel === h.a ? "on" : "")} onClick={() => { setSel(h.a); setCl(null); }}>
                    <span className="mono dim rank">{k + 1}</span>
                    <span className="mono">{short(h.a)}</span>
                    {h.creator ? <span className="chip warm sm">Creator</span> : h.sniper ? <span className="chip sm">Early</span> : h.fresh ? <span className="chip sm">New</span> : h.kind !== "wallet" ? <span className="chip sm dimchip">{h.pool ? "Pool" : h.kind === "burn" ? "Burn" : "Contract"}</span> : null}
                    <span className="mono r">{h.pct.toFixed(2)}%</span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="note">Lines are on-chain transfers of Elysium tokens between holders. A cluster is “linked by transfers”, not proof of one owner. Early: got the token within 80 blocks (about 10 s) of launch. New: its first Elysium transfer came less than an hour before it got this token, in the token’s first day, and it holds 0.3% or more.</p>
          </div>
        )}
      </div>
      <canvas ref={canvas} className="bubble-canvas" aria-label="Bubbles sized by share of supply; tap one to see its links" />
      {b?.meta?.i && <img className="bubble-logo" src={img(b.meta.i)} alt="" width={36} height={36} />}
    </section>
  );
}
