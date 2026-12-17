import { useState } from "react";
import { usdShort, short, ago, type LiveEvent } from "../api";
import type { Nav } from "../App";
import { TokImg } from "./WalletPanel";

/** The last few trades and sends, each one a shooting star across the sky. */
export function LiveFeed({ events, nav }: { events: LiveEvent[]; nav: Nav }) {
  const [open, setOpen] = useState(() => !matchMedia("(max-width: 760px)").matches);
  const list = events.filter((e) => e.usd >= 1 || e.kind === "send").slice(0, 7);
  return (
    <section className={"feed" + (open ? "" : " closed")} aria-label="Live trades">
      <button type="button" className="feed-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="label">Shooting stars</span><span className="mono dim">{events.length ? `${events.length} recent` : "waiting"}</span>
      </button>
      {open && (
        <ul className="rows" aria-live="polite">
          {list.length === 0 && <li className="empty">Trades show up here as they land on-chain.</li>}
          {list.map((e) => {
            const w = e.kind === "sell" ? e.f : e.t;
            const place = e.kind === "sell" ? e.fs : e.ts2;
            return (
              <li key={e.id}>
                <button type="button" className="row" onClick={() => nav.openWallet(w, place ?? undefined)}>
                  <span className={"tag " + (e.kind === "buy" ? "buy" : e.kind === "sell" ? "sell" : "send")}>{e.kind === "buy" ? "Buy" : e.kind === "sell" ? "Sell" : "Send"}</span>
                  <TokImg src={e.i} /><span className="sym">{e.s ?? short(e.tok)}</span>
                  <span className="mono dim">{ago(e.ts)}</span>
                  <span className="mono r">{e.usd >= 1 ? usdShort(e.usd) : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
