import type { AnomalyInfo, Prediction, Probs3 } from '../shared/types.ts';
import { CFG } from './config.ts';

/** ===== v7: DETEKTOR ANOMALI PASAR ("bau-bau mafia") =====
 * TIDAK bisa dan TIDAK menuduh pengaturan skor. Yang dideteksi hanya pola angka yang membuat laga lebih berisiko ditebak:
 *  1. odds bergerak menjauhi unggulan sejak dibuka. Backtest 8.953 laga Eropa: turun >= 5 poin -> unggulan menang 45% (saat dibuka dinilai 52%); turun >= 8 poin -> 39%;
 *  2. pasar menilai unggulan jauh lebih rendah daripada rating (>= 12 poin). Backtest 251 laga: unggulan pasar menang 35%, padahal rating menilai 60% dan pasar 45%;
 *  3. laga tanpa taruhan di akhir musim / persahabatan: belum teruji, hanya menambah catatan.
 * Penyebab wajar jauh lebih sering: cedera mendadak, rotasi, cuaca. Laga bertanda dikeluarkan dari "Pick Terkuat" dan keyakinannya dipotong. */
const top = (p: Probs3): keyof Probs3 => (p.home >= p.draw && p.home >= p.away ? 'home' : p.away >= p.draw ? 'away' : 'draw');
const pp = (x: number) => Math.round(Math.abs(x) * 100);
export function detectAnomaly(p: Pick<Prediction, 'market' | 'modelProbs' | 'ratingN' | 'stakes' | 'home' | 'away' | 'league'>): AnomalyInfo | undefined {
  const why: string[] = []; let score = 0, drift: number | undefined;
  const name = (k: keyof Probs3) => (k === 'home' ? p.home.name : k === 'away' ? p.away.name : 'seri');
  if (p.market?.open) {
    const f = top(p.market.open); drift = Math.round((p.market[f] - p.market.open[f]) * 1000) / 1000;
    if (drift <= -0.05) { score += drift <= -0.08 ? 2 : 1; why.push(`Peluang ${name(f)} turun ${pp(drift)} poin sejak odds dibuka`); }
  }
  if (p.market && p.modelProbs && (p.ratingN ?? 0) >= 15) {
    const f = top(p.market), gap = p.market[f] - p.modelProbs[f];
    if (gap <= -0.12) { score += 1; why.push(`Pasar menilai ${name(f)} ${pp(gap)} poin lebih rendah daripada rating`); }
  }
  if (score && p.stakes && p.stakes.phase >= 0.85 && p.stakes.home.need < 0.2 && p.stakes.away.need < 0.2) why.push('Akhir musim, kedua tim sudah tanpa target');
  if (score && CFG.friendlyLeagues.has(p.league.id)) why.push('Laga persahabatan');
  return score ? { level: score >= 2 ? 'tinggi' : 'waspada', why, drift } : undefined;
}
/** Potongan keyakinan akibat anomali. */
export const anomalyFactor = (a?: AnomalyInfo) => (!a ? 1 : a.level === 'tinggi' ? 0.7 : 0.85);
