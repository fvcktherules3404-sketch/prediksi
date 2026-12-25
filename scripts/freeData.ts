import type { MarketInfo } from '../shared/types.ts';
import { FD_LEAGUE, parseFdCsv, mapNames, type CsvRow } from './ratings.ts';

/** ===== v7: unduhan gratis football-data.co.uk (hasil + odds banyak bandar) =====
 * Gagal unduh -> berkas CSV yang tersimpan di repo dipakai. Tidak ada kunci, tidak ada kuota. */
const FD = 'https://www.football-data.co.uk';
const NEW = ['ARG', 'BRA', 'JPN', 'NOR', 'USA', 'SWE', 'DNK', 'AUT', 'SWZ', 'RUS', 'POL', 'ROU', 'IRL', 'FIN', 'CHN', 'MEX'];
async function text(u: string, get: typeof fetch) { try { const r = await get(u, { signal: AbortSignal.timeout(20000) }); const t = r.ok ? await r.text() : ''; return /^\W{0,3}(Div|Country),/.test(t) ? t : null; } catch { return null; } }
export async function downloadFd(now = Date.now(), get: typeof fetch = fetch) {
  const d = new Date(now), y = d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0), s = `${String(y).slice(2)}${String(y + 1).slice(2)}`, out = new Map<string, string>();
  const jobs = [...Object.keys(FD_LEAGUE).filter(c => !NEW.includes(c)).map(c => [`${s}/${c}`, `${FD}/mmz4281/${s}/${c}.csv`]), ...NEW.map(c => [c, `${FD}/new/${c}.csv`])];
  let fixtures: CsvRow[] = [];
  await Promise.all([...Array.from({ length: 4 }, async () => { for (let j; (j = jobs.shift());) { const t = await text(j[1], get); if (t) out.set(j[0], t); } }),
    (async () => { for (const f of ['fixtures.csv', 'new_league_fixtures.csv']) { const t = await text(`${FD}/${f}`, get); if (!t) continue; if (f === 'fixtures.csv') fixtures.push(...parseFdCsv(t, null, y)); else { // berkas ini memakai nama negara, bukan kode
      const C: Record<string, string> = { Argentina: 'ARG', Brazil: 'BRA', Japan: 'JPN', Norway: 'NOR', USA: 'USA', Sweden: 'SWE', Denmark: 'DNK', Austria: 'AUT', Switzerland: 'SWZ', Russia: 'RUS', Poland: 'POL', Romania: 'ROU', Ireland: 'IRL', Finland: 'FIN', China: 'CHN', Mexico: 'MEX' };
      const L = t.split(/\r?\n/); for (const l of L.slice(1)) { const code = C[l.split(',')[0].trim()]; if (code) fixtures.push(...parseFdCsv(`${L[0]}\n${l}`, code, y)); } } } })()]);
  fixtures = fixtures.filter(r => !r.done && r.p);
  console.log(`[football-data] ${out.size} berkas CSV terbaru, ${fixtures.length} laga mendatang ber-odds`);
  return { csv: out, fixtures };
}
/** Odds dari fixtures.csv untuk laga yang belum punya odds. Cocok = liga sama, tanggal +-1 hari, KEDUA nama tim cocok. */
export function fdOdds(fixtures: any[], rows: CsvRow[], into: Map<number, MarketInfo>): number {
  let n = 0; const r3 = (x: number) => Math.round(x * 1000) / 1000;
  for (const f of fixtures) {
    if (into.has(f.fixture.id)) continue; const t = f.fixture.timestamp * 1000, c = rows.filter(r => r.lid === f.league.id && t >= r.t - 864e5 && t < r.t + 2 * 864e5);
    const hit = c.filter(r => mapNames([f.teams.home.name], [r.h]).size && mapNames([f.teams.away.name], [r.a]).size);
    if (hit.length !== 1 || !hit[0].p) continue; const p = hit[0].p;
    into.set(f.fixture.id, { home: r3(p[0]), draw: r3(p[1]), away: r3(p[2]), over25: hit[0].o25 !== undefined ? r3(hit[0].o25) : undefined, books: 3, src: 'fd' }); n++;
  }
  return n;
}
/** Odds ESPN untuk fixture dari API-Football (ID berbeda): liga sama, kickoff +-3 jam, ID tim sama atau kedua nama cocok. */
export function espnOdds(fixtures: any[], items: { f: any; mk: MarketInfo | null }[], into: Map<number, MarketInfo>): number {
  let n = 0;
  for (const f of fixtures) { const c = items.filter(x => x.mk && (x.f.fixture.id === f.fixture.id || (x.f.league.id === f.league.id && Math.abs(x.f.fixture.timestamp - f.fixture.timestamp) <= 3 * 3600 && (['home', 'away'] as const).every(s => x.f.teams[s].id === f.teams[s].id || mapNames([f.teams[s].name], [x.f.teams[s].name], 2).size)))); if (c.length === 1) { into.set(f.fixture.id, c[0].mk!); n++; } }
  return n;
}
