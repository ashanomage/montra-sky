import { useEffect, useRef, useState } from "react";
import { search, isAddr, tokenInfo, img, usdShort, type Constellation, type TokenLite } from "../api";
import type { Nav } from "../App";

/** One field for everything: paste a wallet or token address, or type a ticker. */
export function Search({ nav, constellations, big, autoFocus }: { nav: Nav; constellations: Constellation[]; big?: boolean; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<TokenLite[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (big) return;
    const k = (e: KeyboardEvent) => { if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && document.activeElement?.tagName !== "INPUT")) { e.preventDefault(); input.current?.focus(); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [big]);

  useEffect(() => {
    const s = q.trim();
    if (!s || isAddr(s) || s.startsWith("0x")) { setRes([]); return; }
    const local = constellations.filter((c) => c.s?.toLowerCase().startsWith(s.toLowerCase().replace(/^\$/, ""))).slice(0, 6)
      .map((c) => ({ a: c.a, s: c.s ?? undefined, n: c.n ?? undefined, i: c.i ?? undefined, m: c.m, h: c.h }));
    setRes(local);
    const t = setTimeout(() => { search(s).then((r) => { if (r.tokens.length) setRes(r.tokens); }).catch(() => {}); }, 220);
    return () => clearTimeout(t);
  }, [q, constellations]);

  async function go(raw = q) {
    const s = raw.trim();
    if (isAddr(s)) {
      setBusy(true);
      // a token address opens the token; anything else is a wallet
      const tok = await tokenInfo(s.toLowerCase()).catch(() => null);
      setBusy(false);
      if (tok && (tok as { symbol?: string }).symbol) nav.openToken(s); else nav.openWallet(s);
      setQ(""); setOpen(false); input.current?.blur();
      return;
    }
    const pick = res[hi] ?? res[0];
    if (pick) { nav.openToken(pick.a); setQ(""); setOpen(false); input.current?.blur(); }
  }

  const bad = q.trim().startsWith("0x") && !isAddr(q) && q.trim().length >= 42;
  return (
    <form className={big ? "search big" : "search"} role="search" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <label htmlFor={big ? "q-big" : "q"} className="sr">Find a wallet or token</label>
      <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M13 13l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      <input
        ref={input} id={big ? "q-big" : "q"} value={q} autoFocus={autoFocus} autoComplete="off" spellCheck={false}
        placeholder={big ? "Paste your wallet address (0x…)" : "Wallet or token: 0x… or a ticker"}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 160)}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(res.length - 1, h + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); } if (e.key === "Escape") input.current?.blur(); }}
        aria-autocomplete="list" aria-controls="search-results" aria-invalid={bad}
      />
      {big ? <button className="btn-gold" type="submit" disabled={busy || !q.trim()}>{busy ? "Finding…" : "Find my star"}</button> : !q && <kbd className="kbd" aria-hidden="true">/</kbd>}
      {open && res.length > 0 && (
        <ul className="results" id="search-results" role="listbox">
          {res.map((t, k) => (
            <li key={t.a} role="option" aria-selected={k === hi}>
              <button type="button" className={k === hi ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => { nav.openToken(t.a); setQ(""); setOpen(false); }}>
                {t.i ? <img src={img(t.i)} alt="" width={22} height={22} loading="lazy" /> : <span className="ph" />}
                <span className="sym">{t.s}</span><span className="nm">{t.n}</span>
                <span className="mono dim">{t.m ? usdShort(t.m) : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {bad && <p className="field-err">That doesn't look like a full 0x address.</p>}
    </form>
  );
}
