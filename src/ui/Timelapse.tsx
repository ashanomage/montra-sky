import { useEffect, useRef, useState, type RefObject } from "react";
import type { Sky } from "../sky/Sky";
import { int, type Meta } from "../api";
import { Close } from "./WalletPanel";

/** The sky growing since the first Elysium launch: each star lights up the hour its wallet first touched an Elysium token. */
export function Timelapse({ meta, sky, onClose }: { meta: Meta; sky: RefObject<Sky | null>; onClose: () => void }) {
  const total = Math.ceil((meta.at - meta.t0) / meta.hourMs);
  const [h, setH] = useState(0);
  const [playing, setPlaying] = useState(true);
  const hRef = useRef(0);
  const days = Object.entries(meta.perDay).sort();
  useEffect(() => {
    sky.current?.overview();
    return () => sky.current?.setCursor(null);
  }, [sky]);
  useEffect(() => {
    hRef.current = h; sky.current?.setCursor(h);
  }, [h, sky]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      const next = Math.min(total, hRef.current + dt * (total / 24)); // the whole history in about 24 seconds
      setH(next);
      if (next >= total) { setPlaying(false); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, total]);
  const now = meta.t0 + h * meta.hourMs;
  const day = new Date(now).toISOString().slice(0, 10);
  const launchesSoFar = days.filter(([d]) => d <= day).reduce((s, [, n]) => s + n, 0);
  const today = meta.perDay[day] ?? 0;
  return (
    <div className="timelapse" role="group" aria-label="Time-lapse of the sky">
      <div className="tl-read">
        <p className="label">The sky on</p>
        <p className="tl-date">{new Date(now).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</p>
        <p className="mono dim">{int(launchesSoFar)} launches so far · {int(today)} that day</p>
      </div>
      <div className="tl-controls">
        <button type="button" className="btn-ghost" onClick={() => { if (h >= total) setH(0); setPlaying(!playing); }} aria-label={playing ? "Pause the time-lapse" : "Play the time-lapse"}>{playing ? "Pause" : h >= total ? "Replay" : "Play"}</button>
        <input type="range" min={0} max={total} step={1} value={Math.round(h)} onChange={(e) => { setPlaying(false); setH(Number(e.target.value)); }} aria-label="Scrub through time" />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close the time-lapse"><Close /></button>
      </div>
    </div>
  );
}
