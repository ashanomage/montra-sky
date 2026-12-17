import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Sky } from "./sky/Sky";
import { loadMeta, loadChunk, live, world, starAddr, int, type Meta, type World, type LiveEvent, type Place, type Constellation } from "./api";
import { Search } from "./ui/Search";
import { WalletPanel } from "./ui/WalletPanel";
import { TokenPanel } from "./ui/TokenPanel";
import { Bubblemap } from "./ui/Bubblemap";
import { Observatory } from "./ui/Observatory";
import { Timelapse } from "./ui/Timelapse";
import { LiveFeed } from "./ui/LiveFeed";
import { Dock, Icons, Ticker, Dial, Minimap } from "./ui/fx";

export type Mode = "sky" | "bubble" | "observatory" | "timelapse";
export type Sel = { kind: "wallet"; a: string } | { kind: "token"; a: string } | null;
export type Nav = {
  openWallet: (a: string, place?: Place) => void;
  openToken: (a: string) => void;
  bubble: (a: string) => void;
  focus: (p: Place | [number, number, number] | null | undefined, dist?: number) => void;
};

const mobile = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
// phones draw the brightest ~260k stars; desktops draw every one
const STAR_BUDGET = mobile ? 262144 : Infinity;

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const sky = useRef<Sky | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("sky");
  const [sel, setSel] = useState<Sel>(null);
  const [bubbleTok, setBubbleTok] = useState<string | null>(null);
  const [intro, setIntro] = useState(() => !new URLSearchParams(location.search).has("film") && !new URLSearchParams(location.search).has("w") && !new URLSearchParams(location.search).has("t"));
  const [w, setW] = useState<World>({});
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const lastId = useRef(0);
  const metaRef = useRef<Meta | null>(null);

  // ------------------------------------------------------------------ boot: the engine, then the star files brightest first
  useEffect(() => {
    const s = new Sky(canvas.current!, labels.current!);
    sky.current = s;
    let dead = false;
    (async () => {
      try {
        const { meta, base } = await loadMeta();
        if (dead) return;
        metaRef.current = meta;
        setMeta(meta);
        s.setMeta(meta);
        let total = 0;
        for (let k = 0; k < meta.chunks.length && total < STAR_BUDGET; k++) {
          const c = await loadChunk(base, k, meta.chunks[k]);
          if (dead) return;
          s.addChunk(c);
          total += c.n;
          setLoaded(total);
        }
        if (s.film) {
          // film mode: a frame-exact capture API for the launch film (no interface is drawn)
          const V = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2]);
          Object.assign(window as unknown as Record<string, unknown>, { __film: {
            ready: () => true, meta,
            frame: (o: Parameters<Sky["filmFrame"]>[0]) => s.filmFrame(o),
            shoot: (a: number[], b: number[], k: "buy" | "sell" | "send", st = 0.6) => s.shoot(V(a), V(b), k, st),
            nova: (p: number[]) => s.supernova(V(p)),
            pulse: () => s.pulseCore(),
            star: (i: number) => s.starPos(i)?.toArray() ?? null,
          } });
        }
      } catch (e) { setErr("The star map could not load. Refresh to try again."); console.error(e); }
    })();
    return () => { dead = true; s.dispose(); };
  }, []);

  const focus = useCallback<Nav["focus"]>((p, dist = 46) => {
    const s = sky.current; if (!s || !p) return;
    let v: THREE.Vector3 | null = null;
    if (Array.isArray(p)) v = new THREE.Vector3(...p);
    else if (p.pos) v = new THREE.Vector3(...p.pos);
    else if (p.i >= 0) v = s.starPos(p.i);
    if (!v) return;
    s.flyTo(v, dist);
    s.mark(v, 2.5);
  }, []);

  const nav: Nav = {
    openWallet: (a, place) => { setIntro(false); setMode((m) => (m === "observatory" ? "sky" : m)); setSel({ kind: "wallet", a: a.toLowerCase() }); setMode((m) => (m === "bubble" ? "sky" : m)); sky.current?.setDim(false); if (place) focus(place); history.replaceState(null, "", `?w=${a.toLowerCase()}`); },
    openToken: (a) => {
      setIntro(false); setMode((m) => (m === "observatory" || m === "bubble" ? "sky" : m)); sky.current?.setDim(false); setSel({ kind: "token", a: a.toLowerCase() });
      const c = metaRef.current?.constellations.find((x) => x.a === a.toLowerCase());
      if (c) focus(c.c, c.c[0] === 0 && c.c[2] === 0 ? 620 : 70 + Math.sqrt(c.homed) * 2.2); // MONTRA: stand back from the core
      history.replaceState(null, "", `?t=${a.toLowerCase()}`);
    },
    bubble: (a) => { setIntro(false); setBubbleTok(a.toLowerCase()); setMode("bubble"); sky.current?.setDim(true); },
    focus,
  };
  const navRef = useRef(nav); navRef.current = nav;

  // star taps and constellation names
  useEffect(() => {
    const s = sky.current; if (!s) return;
    s.onPick = async (i) => {
      const m = metaRef.current; if (!m) return;
      const p = s.starPos(i); if (p) { s.mark(p, 2.5); }
      try { const r = await starAddr(m.ver, i); if (r.a) navRef.current.openWallet(r.a, { ver: m.ver, i }); } catch {}
    };
    s.onLabel = (c: Constellation) => navRef.current.openToken(c.a);
  }, []);

  // deep links: ?w=0x… or ?t=0x…
  useEffect(() => {
    if (!meta || loaded === 0) return;
    const q = new URLSearchParams(location.search);
    const wa = q.get("w"), ta = q.get("t"), b = q.get("b");
    if (wa && /^0x[0-9a-fA-F]{40}$/.test(wa)) navRef.current.openWallet(wa);
    else if (ta && /^0x[0-9a-fA-F]{40}$/.test(ta)) navRef.current.openToken(ta);
    if (b && /^0x[0-9a-fA-F]{40}$/.test(b)) navRef.current.bubble(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, loaded > 0]);

  // ------------------------------------------------------------------ live: trades as shooting stars, graduations as supernovas, buybacks pulse the core
  useEffect(() => {
    let stop = false;
    const seenGrad = new Set<string>();
    let lastBurn = 0;
    const tickWorld = async () => {
      try {
        const x = await world();
        if (stop) return;
        setW(x);
        const s = sky.current, m = metaRef.current;
        for (const g of x.graduations ?? []) {
          if (seenGrad.has(g.a)) continue;
          const fresh = seenGrad.size > 0 && g.at > Date.now() - 15 * 60e3;
          seenGrad.add(g.a);
          const c = m?.constellations.find((k) => k.a === g.a.toLowerCase());
          if (fresh && s && c) s.supernova(new THREE.Vector3(...c.c));
        }
        if (x.buyback?.burned && lastBurn && x.buyback.burned > lastBurn) s?.pulseCore();
        lastBurn = x.buyback?.burned ?? lastBurn;
      } catch {}
    };
    const tickLive = async () => {
      try {
        const r = await live(lastId.current);
        if (stop || !r.events.length) return;
        const first = lastId.current === 0;
        lastId.current = r.events[r.events.length - 1].id;
        setEvents((old) => [...r.events.slice().reverse(), ...old].slice(0, 60));
        const s = sky.current; if (!s || first) return;
        const v = (p: Place | [number, number, number] | null | undefined) => (!p ? null : Array.isArray(p) ? new THREE.Vector3(...p) : p.pos ? new THREE.Vector3(...p.pos) : s.starPos(p.i));
        r.events.slice(-14).forEach((e, k) => setTimeout(() => {
          const strength = Math.min(1, Math.log10(Math.max(1, e.usd)) / 4);
          const a = e.kind === "buy" ? v(e.tc) : v(e.fs), b = e.kind === "sell" ? v(e.tc) : v(e.ts2);
          if (a && b && a.distanceTo(b) > 1) s.shoot(a, b, e.kind, strength);
        }, k * 260));
      } catch {}
    };
    tickWorld(); tickLive();
    const a = setInterval(tickWorld, 60e3), b = setInterval(tickLive, 4000);
    return () => { stop = true; clearInterval(a); clearInterval(b); };
  }, []);

  useEffect(() => { sky.current?.setCursor(null); }, [mode !== "timelapse"]);
  // phones: an open sheet owns the bottom of the screen
  useEffect(() => {
    const open = !!sel || mode === "observatory";
    document.body.classList.toggle("has-panel", open);
    document.body.classList.toggle("in-intro", intro);
    const s = sky.current; if (!s) return;
    if (intro) s.setInset(mobile ? 0 : -innerWidth * 0.36, mobile ? innerHeight * 0.55 : 0);
    else if (!open || mode === "bubble") s.setInset(0, 0);
    else if (mobile) s.setInset(0, innerHeight * 0.72);
    else s.setInset((mode === "observatory" ? 520 : 440) + 28, 0);
  }, [sel, mode, intro]);
  const closeBubble = () => { setMode("sky"); setBubbleTok(null); sky.current?.setDim(false); };

  const pct = meta ? Math.min(100, Math.round((loaded / Math.min(meta.stars, STAR_BUDGET)) * 100)) : 0;
  const holders = w.stats?.holders ?? meta?.stars ?? 0;

  if (new URLSearchParams(location.search).has("film")) return <><canvas ref={canvas} className="stage" /><div ref={labels} className="labels" style={{ display: "none" }} /></>;
  return (
    <>
      <canvas ref={canvas} className="stage" aria-label="A map of every Montra holder wallet as a star. Drag to turn, scroll or pinch to zoom, tap a star to trace it." />
      <div ref={labels} className="labels" />

      <header className="top">
        <button className="brand" type="button" onClick={() => { sky.current?.overview(); setSel(null); history.replaceState(null, "", location.pathname); }} aria-label="Montra Sky: back to the whole sky">
          <img src="/mark-light.svg" alt="" width={22} height={22} />
          <span className="wordmark">Montra <em>Sky</em></span>
        </button>
        {!intro && <Search nav={nav} constellations={meta?.constellations ?? []} />}
        <div className="top-right">
          <span className="live-dot" aria-live="off"><i />Live</span>
        </div>
      </header>

      {!intro && (
        <Dock<Mode>
          value={mode}
          items={[{ id: "sky", label: "Sky", icon: Icons.sky }, { id: "bubble", label: "Bubble map", icon: Icons.bubble }, { id: "observatory", label: "Observatory", icon: Icons.scope }, { id: "timelapse", label: "Time-lapse", icon: Icons.time }]}
          onChange={(m) => {
            if (m === "bubble") { navRef.current.bubble(bubbleTok ?? (sel?.kind === "token" ? sel.a : meta?.constellations[0]?.a ?? "")); return; }
            if (mode === "bubble") closeBubble();
            if (m === "observatory") { setSel(null); sky.current?.mark(null); }
            setMode(m);
          }}
        />
      )}

      {!intro && mode !== "timelapse" && mode !== "bubble" && (
        <aside className="readout" aria-label="The sky in numbers">
          {!mobile && <Minimap sky={sky} meta={meta} />}
          <dl>
            <div><dt>Holder wallets</dt><dd><Ticker value={int(holders)} /></dd></div>
            <div><dt>Launches</dt><dd><Ticker value={int(w.stats?.tokens ?? meta?.tokens ?? 0)} /></dd></div>
            {w.buyback && <div title="MONTRA bought back and burned (automatic buybacks plus treasury buys), from Montra's buyback page"><dt>MONTRA burned by buybacks</dt><dd className="gold"><Ticker value={int(w.buyback.burned)} /></dd></div>}
            {meta && loaded < meta.stars && <div><dt>Stars drawn</dt><dd className="dim"><Ticker value={int(loaded)} />{mobile ? " brightest" : ""}</dd></div>}
          </dl>
        </aside>
      )}

      {!intro && mode === "sky" && <LiveFeed events={events} nav={nav} />}

      {sel?.kind === "wallet" && mode !== "bubble" && <WalletPanel key={sel.a} a={sel.a} meta={meta} sky={sky} nav={nav} onClose={() => { setSel(null); sky.current?.mark(null); }} />}
      {sel?.kind === "token" && mode !== "bubble" && <TokenPanel key={sel.a} a={sel.a} meta={meta} nav={nav} onClose={() => { setSel(null); sky.current?.mark(null); }} />}
      {mode === "bubble" && bubbleTok && <Bubblemap key={bubbleTok} a={bubbleTok} meta={meta} nav={nav} onClose={closeBubble} onPickToken={(a) => setBubbleTok(a)} />}
      {mode === "observatory" && <Observatory meta={meta} world={w} nav={nav} onClose={() => setMode("sky")} />}
      {mode === "timelapse" && meta && <Timelapse meta={meta} sky={sky} onClose={() => setMode("sky")} />}

      {intro && (
        <section className="intro" aria-labelledby="intro-title">
          <Dial meta={meta} />
          <div className="intro-inner">
            <h1 id="intro-title" className="intro-title">Every Montra holder<br />is a star. <em>Find yours.</em></h1>
            <p className="intro-sub">An on-chain map of Montra. Each wallet sits beside the token it holds most. The brighter the star, the more it holds. Launches spiral out from MONTRA at the core, oldest first.</p>
            <dl className="intro-stats">
              <div><dt>Stars</dt><dd><Ticker value={int(holders)} /></dd></div>
              <div><dt>Launches</dt><dd><Ticker value={int(w.stats?.tokens ?? meta?.tokens ?? 0)} /></dd></div>
              <div><dt>MONTRA burned</dt><dd className="gold"><Ticker value={w.buyback ? (w.buyback.burned / 1e6).toFixed(2) + "M" : "0.00M"} /></dd></div>
            </dl>
            <Search nav={nav} constellations={meta?.constellations ?? []} big autoFocus={!mobile} />
            <div className="intro-row">
              <button type="button" className="btn-ghost" onClick={() => { setIntro(false); }}>Explore the sky</button>
              <button type="button" className="link" onClick={() => { setIntro(false); setMode("timelapse"); }}>Watch it grow</button>
            </div>
            <div className="intro-progress" aria-label={`Stars loaded: ${pct}%`}>
              <span className="bar"><i style={{ transform: `scaleX(${pct / 100})` }} /></span>
              <span className="mono">{err ?? (meta ? `${int(loaded)} stars` : "…")}</span>
            </div>
          </div>
          <p className="intro-foot">Wallets are linked by on-chain transfers only. A link is never proof that two wallets share an owner.</p>
        </section>
      )}
    </>
  );
}
