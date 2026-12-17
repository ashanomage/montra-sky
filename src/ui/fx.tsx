// Instrument parts. Patterns adapted (not copied) from the design library: a slot-machine number ticker (beui/magicui),
// a decoding text scramble (magicui hyper-text), a gliding-pill dock (beui dock), plus an astrolabe dial and a galaxy minimap.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Sky } from "../sky/Sky";
import type { Meta } from "../api";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Rolling digits: every digit is a column that slides to its value. */
export function Ticker({ value, className }: { value: string; className?: string }) {
  return (
    <span className={"ticker " + (className ?? "")} aria-label={value}>
      {value.split("").map((ch, i) => /\d/.test(ch)
        ? <span key={value.length - i} className="tk-col" aria-hidden="true"><span className="tk-strip" style={{ transform: `translateY(${-Number(ch) * 10}%)` }}>{"0123456789".split("").map((d) => <span key={d}>{d}</span>)}</span></span>
        : <span key={"s" + (value.length - i)} aria-hidden="true">{ch}</span>)}
    </span>
  );
}

/** Text that decodes from random glyphs into its value (once per change). */
export function Scramble({ text, className }: { text: string; className?: string }) {
  const [out, setOut] = useState(text);
  useEffect(() => {
    if (reduced()) { setOut(text); return; }
    const glyphs = "0123456789abcdef";
    let f = 0; const total = 22;
    const id = setInterval(() => {
      f++;
      setOut(text.split("").map((c, i) => (i < 2 || c === "…" || i / text.length < f / total) ? c : glyphs[(Math.random() * 16) | 0]).join(""));
      if (f >= total) { clearInterval(id); setOut(text); }
    }, 32);
    return () => clearInterval(id);
  }, [text]);
  return <span className={className} aria-label={text}><span aria-hidden="true">{out}</span></span>;
}

/** The dock: one gliding brass pill under the active view. */
export function Dock<T extends string>({ items, value, onChange }: { items: { id: T; label: string; icon: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-id="${value}"]`);
    if (el) setPill({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value]);
  return (
    <nav className="dock" aria-label="Views" ref={ref}>
      {pill && <span className="dock-pill" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} aria-hidden="true" />}
      {items.map((it) => (
        <button key={it.id} type="button" data-id={it.id} className={value === it.id ? "on" : ""} aria-pressed={value === it.id} onClick={() => onChange(it.id)}>
          {it.icon}<span>{it.label}</span>
        </button>
      ))}
    </nav>
  );
}
export const Icons = {
  sky: <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 10m-1.6 0a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M10 3.2c3.6 0 6.6 2.1 6.6 4.6S12.9 12 10 12 4.3 9.6 6 7.4M10 16.8c-3.6 0-6.6-2.1-6.6-4.6S7.1 8 10 8s5.7 2.4 4 4.6" /></svg>,
  bubble: <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="7" cy="8" r="4" /><circle cx="14" cy="12.5" r="3" /><circle cx="6.5" cy="15.5" r="1.6" /><path d="M10.6 9.6l1.4 1.2" /></svg>,
  scope: <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 11.5l9.5-5.5 1.8 3.1L4.8 14.6zM12.5 6l2.3-1.3 1.8 3.1-2.3 1.3M8.4 12.2L6 17.5M9.6 11.5l2.6 6" /></svg>,
  time: <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.6" /><path d="M10 6v4.2l2.8 1.8" /></svg>,
};

/** The astrolabe: rings and degree ticks around the galaxy, with the arms named by what they mean (time). */
export function Dial({ meta }: { meta: Meta | null }) {
  const ticks = Array.from({ length: 120 }, (_, i) => i);
  const first = meta ? new Date(meta.t0).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).toUpperCase() : "";
  return (
    <svg className="dial" viewBox="-500 -500 1000 1000" aria-hidden="true">
      <defs>
        <path id="dial-arc-top" d="M -410 0 A 410 410 0 0 1 410 0" />
        <path id="dial-arc-bot" d="M -436 0 A 436 436 0 0 0 436 0" />
      </defs>
      <g className="dial-spin">
        <circle r="470" className="d-ring" />
        <circle r="452" className="d-ring faint" />
        {ticks.map((i) => { const a = (i / 120) * Math.PI * 2, L = i % 10 === 0 ? 22 : i % 5 === 0 ? 14 : 7; return <line key={i} x1={Math.cos(a) * 470} y1={Math.sin(a) * 470} x2={Math.cos(a) * (470 - L)} y2={Math.sin(a) * (470 - L)} className={i % 10 === 0 ? "d-tick major" : "d-tick"} />; })}
      </g>
      {[[0, -488], [492, 4], [0, 500], [-492, 4]].map(([x, y], k) => <text key={k} className="d-num" x={x} y={y} textAnchor="middle">{["ARM I", "ARM II", "ARM III", "ARM IV"][k]}</text>)}
      <circle r="410" className="d-ring faint dash" />
      <text className="d-cap"><textPath href="#dial-arc-top" startOffset="50%" textAnchor="middle">RIM · NEWEST LAUNCHES · TODAY</textPath></text>
      <text className="d-cap"><textPath href="#dial-arc-bot" startOffset="50%" textAnchor="middle">{`CORE · MONTRA · FIRST LAUNCH ${first}`}</textPath></text>
      <g className="d-cross"><line x1="-30" x2="-12" /><line x1="12" x2="30" /><line y1="-30" y2="-12" /><line y1="12" y2="30" /></g>
    </svg>
  );
}

/** Where you are in the galaxy: a top-down disc of the arms and the brightest stars, with your view. Tap to go there. */
export function Minimap({ sky, meta }: { sky: RefObject<Sky | null>; meta: Meta | null }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current; if (!c || !meta) return;
    const S = 148, dpr = Math.min(devicePixelRatio, 2);
    c.width = S * dpr; c.height = S * dpr;
    const ctx = c.getContext("2d")!;
    const R = meta.R * 1.08, k = (S / 2 - 6) / R;
    // the static layer: arms and the brightest stars, drawn once
    const base = document.createElement("canvas"); base.width = c.width; base.height = c.height;
    const b = base.getContext("2d")!; b.scale(dpr, dpr); b.translate(S / 2, S / 2);
    for (let arm = 0; arm < 4; arm++) {
      b.beginPath();
      for (let u = 0; u <= 1; u += 0.01) { const r = (90 + Math.pow(u, 0.8) * (meta.R - 120)) * k, th = arm * Math.PI / 2 + u * Math.PI * 1.6; const x = Math.cos(th) * r, y = Math.sin(th) * r; u === 0 ? b.moveTo(x, y) : b.lineTo(x, y); }
      b.strokeStyle = "rgba(184,151,90,0.32)"; b.lineWidth = 6; b.stroke();
      b.strokeStyle = "rgba(230,200,140,0.25)"; b.lineWidth = 1; b.stroke();
    }
    let drawnStars = false;
    let raf = 0, last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 120) return; last = now;
      const s = sky.current; if (!s) return;
      if (!drawnStars && s.chunks.length) {
        drawnStars = true;
        const ch = s.chunks[0], sc = meta.scale;
        for (let j = 0; j < Math.min(ch.n, 6000); j++) { const m = ch.mag[j] / 255; b.fillStyle = m > 0.6 ? "rgba(240,200,130,0.9)" : "rgba(200,210,225,0.55)"; b.fillRect(ch.pos[j * 3] * sc * k, ch.pos[j * 3 + 2] * sc * k, m > 0.6 ? 1.6 : 0.8, m > 0.6 ? 1.6 : 0.8); }
      }
      const nav = s.nav();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.save(); ctx.translate(c.width / 2, c.height / 2); ctx.rotate(-nav.rot); ctx.drawImage(base, -c.width / 2, -c.height / 2); ctx.restore();
      ctx.setTransform(dpr, 0, 0, dpr, S / 2, S / 2);
      const tx = nav.target.x * k, ty = nav.target.z * k, cx = nav.cam.x * k, cy = nav.cam.z * k;
      const ang = Math.atan2(ty - cy, tx - cx), fov = 0.5;
      const g = ctx.createRadialGradient(tx, ty, 0, tx, ty, 26);
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.arc(tx, ty, 26, ang + Math.PI - fov, ang + Math.PI + fov); ctx.closePath();
      g.addColorStop(0, "rgba(214,178,106,0.0)"); g.addColorStop(1, "rgba(214,178,106,0.35)");
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = "#e7c98c"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(tx, ty, 4, 0, Math.PI * 2); ctx.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [meta, sky]);
  const go = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const s = sky.current; if (!s || !meta) return;
    const r = e.currentTarget.getBoundingClientRect(), S = r.width;
    const k = (S / 2 - 6) / (meta.R * 1.08);
    const x = (e.clientX - r.left - S / 2) / k, z = (e.clientY - r.top - S / 2) / k;
    s.flyToWorldXZ(x, z);
  };
  return (
    <div className="minimap">
      <canvas ref={cv} style={{ width: 148, height: 148 }} onClick={go} aria-label="Galaxy map: tap to fly there" role="button" tabIndex={0} />
      <span className="mm-n">N</span>
    </div>
  );
}
