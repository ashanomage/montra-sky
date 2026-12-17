// The star card: drawn on the visitor's own device (no server), 1600x900, from the stars already loaded.
import type * as THREE from "three";
import type { Sky } from "../sky/Sky";
import { short, int, date, usdShort } from "../api";

async function fonts() {
  try { await Promise.all([document.fonts.load('64px "Instrument Serif"'), document.fonts.load('italic 64px "Instrument Serif"'), document.fonts.load('20px "JetBrains Mono"'), document.fonts.load('20px "Inter"')]); } catch {}
}

export async function shareCard(o: { sky: Sky; pos: THREE.Vector3 | null; a: string; rank: number | null; brighter: number | null; stars: number; home: string | null; firstSeen: number | null; value: number; tokens: number; pnl: number | null }) {
  await fonts();
  const W = 1600, H = 900;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d")!;
  x.fillStyle = "#030303"; x.fillRect(0, 0, W, H);
  // the sky around the star, seen from above, on the right
  const S = 820, cx = W - S / 2 - 40, cy = H / 2;
  x.save();
  x.beginPath(); x.rect(W - S - 40, 40, S, S); x.clip();
  if (o.pos) o.sky.drawCrop(x, cx, cy, S, o.pos, 120);
  x.restore();
  if (o.pos) {
    x.strokeStyle = "#d6b26a"; x.lineWidth = 2;
    x.beginPath(); x.arc(cx, cy, 26, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.moveTo(cx + 26, cy); x.lineTo(cx + 120, cy); x.stroke();
    x.fillStyle = "#f6e2b0"; x.beginPath(); x.arc(cx, cy, 5, 0, Math.PI * 2); x.fill();
  }
  // a hairline frame
  x.strokeStyle = "rgba(214,178,106,0.35)"; x.lineWidth = 1; x.strokeRect(24.5, 24.5, W - 49, H - 49);
  // words on the left
  const L = 80;
  x.fillStyle = "#8a837b"; x.font = '500 18px "JetBrains Mono"'; x.fillText("MONTRA SKY", L, 110);
  x.fillStyle = "#f2f2f2"; x.font = '84px "Instrument Serif"'; x.fillText("My star", L, 220);
  x.fillStyle = "#d6b26a"; x.font = 'italic 84px "Instrument Serif"'; x.fillText("on Montra.", L, 300);
  x.fillStyle = "#f2f2f2"; x.font = '500 28px "JetBrains Mono"'; x.fillText(short(o.a), L, 372);
  const lines: [string, string, boolean?][] = [];
  if (o.rank != null) lines.push(o.brighter != null && o.brighter < 99.5 ? ["Brighter than", `${o.brighter.toFixed(1)}% of ${int(o.stars)} wallets`, true] : ["Rank by value held", `#${int(o.rank)} of ${int(o.stars)} wallets`, true]);
  if (o.home) lines.push(["Constellation", "$" + o.home]);
  lines.push(["Held now", usdShort(o.value), true]);
  if (o.pnl != null) lines.push(["Trading P/L", (o.pnl >= 0 ? "+" : "") + usdShort(o.pnl)]);
  if (o.firstSeen) lines.push(["First seen", date(o.firstSeen)]);
  let y = 440;
  for (const [k, v, money] of lines.slice(0, 5)) {
    x.fillStyle = "#8a837b"; x.font = '500 16px "JetBrains Mono"'; x.fillText(k.toUpperCase(), L, y);
    x.fillStyle = money ? "#d6b26a" : "#f2f2f2"; x.font = '400 30px "Inter"'; x.fillText(v, L, y + 38);
    y += 74;
  }
  x.fillStyle = "#8a837b"; x.font = '500 16px "JetBrains Mono"'; x.fillText(location.host.toUpperCase(), L, H - 60);
  return c.toDataURL("image/png");
}
