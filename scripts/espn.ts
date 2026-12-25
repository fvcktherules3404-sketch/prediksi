import { CFG } from './config.ts';
import type { MarketInfo, Probs3 } from '../shared/types.ts';
import { devig } from './odds.ts';
import { scoreMatrix } from './engine.ts';
import { mapNames, type MatchLog } from './ratings.ts';

/** ===== v7: SUMBER CADANGAN TANPA KUNCI (papan skor publik ESPN) =====
 * Jadwal, hasil, dan odds (pembukaan + terkini) untuk puluhan liga. Dipakai (a) saat API-Football gagal, (b) selalu, untuk odds.
 * Bukan API resmi berdokumen: bentuknya bisa berubah kapan saja, jadi semua pembacaan dibuat toleran dan liga yang gagal dilewati. */
const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
/** slug ESPN -> [ID liga API-Football, nama, negara] */
export const ESPN_LEAGUES: Record<string, [number, string, string]> = {
  'eng.1': [39, 'Premier League', 'England'], 'esp.1': [140, 'La Liga', 'Spain'], 'ita.1': [135, 'Serie A', 'Italy'], 'ger.1': [78, 'Bundesliga', 'Germany'], 'fra.1': [61, 'Ligue 1', 'France'],
  'uefa.champions': [2, 'UEFA Champions League', 'World'], 'uefa.europa': [3, 'UEFA Europa League', 'World'], 'uefa.europa.conf': [848, 'UEFA Europa Conference League', 'World'],
  'ned.1': [88, 'Eredivisie', 'Netherlands'], 'por.1': [94, 'Primeira Liga', 'Portugal'], 'bel.1': [144, 'Jupiler Pro League', 'Belgium'], 'tur.1': [203, 'Süper Lig', 'Turkey'], 'sco.1': [179, 'Premiership', 'Scotland'], 'rus.1': [235, 'Premier League', 'Russia'],
  'eng.2': [40, 'Championship', 'England'], 'eng.3': [41, 'League One', 'England'], 'eng.4': [42, 'League Two', 'England'], 'eng.5': [43, 'National League', 'England'], 'esp.2': [141, 'Segunda División', 'Spain'], 'ita.2': [136, 'Serie B', 'Italy'], 'ger.2': [79, '2. Bundesliga', 'Germany'], 'fra.2': [62, 'Ligue 2', 'France'], 'ned.2': [89, 'Eerste Divisie', 'Netherlands'], 'sco.2': [180, 'Championship', 'Scotland'],
  'gre.1': [197, 'Super League 1', 'Greece'], 'aut.1': [218, 'Bundesliga', 'Austria'], 'den.1': [119, 'Superliga', 'Denmark'], 'swe.1': [113, 'Allsvenskan', 'Sweden'], 'nor.1': [103, 'Eliteserien', 'Norway'],
  'bra.1': [71, 'Serie A', 'Brazil'], 'bra.2': [72, 'Serie B', 'Brazil'], 'arg.1': [128, 'Liga Profesional Argentina', 'Argentina'], 'arg.2': [129, 'Primera Nacional', 'Argentina'], 'usa.1': [253, 'Major League Soccer', 'USA'], 'mex.1': [262, 'Liga MX', 'Mexico'],
  'col.1': [239, 'Primera A', 'Colombia'], 'chi.1': [265, 'Primera División', 'Chile'], 'ecu.1': [242, 'Liga Pro', 'Ecuador'], 'uru.1': [268, 'Primera División - Apertura', 'Uruguay'], 'per.1': [281, 'Primera División', 'Peru'],
  'jpn.1': [98, 'J1 League', 'Japan'], 'aus.1': [188, 'A-League', 'Australia'], 'chn.1': [169, 'Super League', 'China'], 'ksa.1': [307, 'Pro League', 'Saudi-Arabia'], 'idn.1': [274, 'Liga 1', 'Indonesia'], 'tha.1': [296, 'Thai League 1', 'Thailand'], 'mys.1': [278, 'Super League', 'Malaysia'], 'ind.1': [323, 'Indian Super League', 'India'],
  'eng.fa': [45, 'FA Cup', 'England'], 'eng.league_cup': [48, 'League Cup', 'England'], 'esp.copa_del_rey': [143, 'Copa del Rey', 'Spain'], 'ita.coppa_italia': [137, 'Coppa Italia', 'Italy'], 'ger.dfb_pokal': [81, 'DFB Pokal', 'Germany'], 'fra.coupe_de_france': [66, 'Coupe de France', 'France'],
  'conmebol.libertadores': [13, 'CONMEBOL Libertadores', 'World'], 'conmebol.sudamericana': [11, 'CONMEBOL Sudamericana', 'World'], 'afc.champions': [17, 'AFC Champions League Elite', 'World'],
  'fifa.world': [1, 'World Cup', 'World'], 'uefa.euro': [4, 'Euro Championship', 'World'], 'conmebol.america': [9, 'Copa America', 'World'], 'concacaf.gold': [22, 'CONCACAF Gold Cup', 'World'],
  'fifa.worldq.caf': [29, 'World Cup - Qualification Africa', 'World'], 'fifa.worldq.afc': [30, 'World Cup - Qualification Asia', 'World'], 'fifa.worldq.concacaf': [31, 'World Cup - Qualification CONCACAF', 'World'], 'fifa.worldq.ofc': [33, 'World Cup - Qualification Oceania', 'World'], 'fifa.worldq.conmebol': [34, 'World Cup - Qualification South America', 'World'],
  'afc.cupq': [35, 'Asian Cup - Qualification', 'World'], 'caf.nations_qual': [36, 'Africa Cup of Nations - Qualification', 'World'],
  'uefa.nations': [5, 'UEFA Nations League', 'World'], 'fifa.friendly': [10, 'Friendlies', 'World'], 'club.friendly': [667, 'Friendlies Clubs', 'World'], 'caf.nations': [6, 'Africa Cup of Nations', 'World'], 'afc.asian.cup': [7, 'Asian Cup', 'World'], 'fifa.worldq.uefa': [32, 'World Cup - Qualification Europe', 'World'], 'aff.championship': [24, 'ASEAN Championship', 'World'],
};
/** ID buatan untuk laga & tim yang hanya ada di ESPN (tidak bertabrakan dengan ID API-Football). */
export const EV_OFFSET = 5e9, TEAM_OFFSET = 5e7;

/** Odds Amerika -> desimal ("+225" -> 3.25, "-130" -> 1.77, "EVEN" -> 2). */
export function american(x: unknown): number {
  const s = String(x ?? '').trim(); if (/^even$/i.test(s)) return 2;
  const v = Number(s.replace('+', '')); if (!s || !Number.isFinite(v) || Math.abs(v) < 100) return NaN;
  return v > 0 ? 1 + v / 100 : 1 + 100 / -v;
}
/** Peluang Over pada garis apa pun (1.5, 3, 3.5 ...) -> peluang Over 2.5 yang setara. */
export function toOver25(line: number, pOver: number): number {
  const at = (T: number, l: number) => { const m = scoreMatrix(T * 0.55, T * 0.45); let o = 0, u = 0; m.forEach((r, i) => r.forEach((p, j) => { if (i + j > l) o += p; else if (i + j < l) u += p; })); return o / (o + u); };
  if (line === 2.5) return pOver;
  let lo = 0.6, hi = 7; for (let i = 0; i < 25; i++) { const T = (lo + hi) / 2; if (at(T, line) < pOver) lo = T; else hi = T; }
  return at((lo + hi) / 2, 2.5);
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** Odds satu laga ESPN -> peluang pasar terkini + peluang saat odds dibuka. */
export function parseEspnOdds(list: any[]): MarketInfo | null {
  for (const o of list ?? []) {
    const ml = o?.moneyline, tri = (k: 'open' | 'close') => devig([american(ml?.home?.[k]?.odds), american(ml?.draw?.[k]?.odds), american(ml?.away?.[k]?.odds)]);
    const now = tri('close') ?? devig([american(o?.homeTeamOdds?.moneyLine), american(o?.drawOdds?.moneyLine), american(o?.awayTeamOdds?.moneyLine)]) ?? tri('open'); if (!now) continue;
    const op = tri('open'), P = (p: number[]): Probs3 => ({ home: r3(p[0]), draw: r3(p[1]), away: r3(p[2]) });
    const t = o?.total, side = t?.over?.close?.odds ? 'close' : 'open', line = Number(String(t?.over?.[side]?.line ?? '').replace(/^[a-z]/i, '')), q = devig([american(t?.over?.[side]?.odds), american(t?.under?.[side]?.odds)], 1.2);
    return { ...P(now), over25: q && line > 0 ? r3(toOver25(line, q[0])) : undefined, books: 1, src: 'espn', open: op ? P(op) : undefined };
  }
  return null;
}

/** Event ESPN -> bentuk fixture API-Football (yang dibaca seluruh sistem). null bila datanya tidak lengkap. */
export function toFixture(e: any, slug: string, idOf: (lid: number, espnId: number, name: string) => number): { f: any; mk: MarketInfo | null } | null {
  const L = ESPN_LEAGUES[slug], c = e?.competitions?.[0], side = (s: string) => c?.competitors?.find((x: any) => x?.homeAway === s), H = side('home'), A = side('away'), ts = Date.parse(e?.date) / 1000;
  if (!L || !H?.team?.displayName || !A?.team?.displayName || !Number.isFinite(ts) || !Number(e?.id)) return null;
  if (/^(tbd|winner|loser|group [a-z]|.* winner$)/i.test(H.team.displayName) || /^(tbd|winner|loser|group [a-z]|.* winner$)/i.test(A.team.displayName)) return null;
  const st = e.status?.type ?? c.status?.type ?? {}, nm = String(st.name ?? ''), done = st.completed === true && /FULL_TIME|FINAL/i.test(nm);
  const short = done ? (/PEN/i.test(nm) ? 'PEN' : /AET|EXTRA/i.test(nm) ? 'AET' : 'FT') : st.state === 'pre' && !/POSTPON|CANCEL|ABANDON|DELAY/i.test(nm) ? 'NS' : st.state === 'in' ? 'LIVE' : 'PST';
  const goal = (x: any) => (done && x.score !== undefined && x.score !== '' ? Number(x.score?.value ?? x.score) : null);
  // Skor 90 menit: jumlah dua babak pertama. Laga dengan perpanjangan waktu tanpa rincian babak ditandai `no90` (tidak dinilai).
  const reg = (x: any) => { const l = x.linescores; return Array.isArray(l) && l.length >= 2 ? Number(l[0]?.value ?? l[0]?.displayValue) + Number(l[1]?.value ?? l[1]?.displayValue) : NaN; };
  const hg = goal(H), ag = goal(A), r = [reg(H), reg(A)], ok90 = short === 'FT' || r.every(Number.isFinite);
  const ft = !done ? null : short === 'FT' ? { home: hg, away: ag } : ok90 ? { home: r[0], away: r[1] } : null;
  const slugRound = String(e?.season?.slug ?? '').replace(/-/g, ' ').replace(/^\d{4} \d{2,4} .*$/, 'regular season'), team = (x: any) => ({ id: idOf(L[0], Number(x.team.id), x.team.displayName), name: x.team.displayName, logo: x.team.logo });
  return { mk: parseEspnOdds(c.odds), f: { fixture: { id: EV_OFFSET + Number(e.id), timestamp: ts, date: new Date(ts * 1000).toISOString(), status: { short } }, no90: done && !ok90,
    league: { id: L[0], name: L[1], country: L[2], logo: `https://media.api-sports.io/football/leagues/${L[0]}.png`, round: slugRound, season: Number(e?.season?.year) || new Date(ts * 1000).getUTCFullYear() },
    teams: { home: team(H), away: team(A) }, goals: { home: hg, away: ag }, score: { fulltime: ft ?? { home: null, away: null } } } };
}

/** Nama tim ESPN -> ID tim yang sudah dikenal sistem di liga itu (ketat: hanya nama sama / termuat penuh); kalau tidak ada, ID buatan yang stabil. */
export function teamResolver(log: MatchLog, results: { leagues: Record<string, Record<string, { name: string }>> }) {
  const known = new Map<number, Map<string, number>>(), memo = new Map<string, number>();
  const add = (lid: number, id: number, n?: string) => { if (!n || id >= TEAM_OFFSET) return; const m = known.get(lid) ?? new Map(); known.set(lid, m); m.set(n, id); };
  for (const r of log.rows) { add(r[1], r[4], log.teams[r[4]]); add(r[1], r[5], log.teams[r[5]]); }
  for (const [k, t] of Object.entries(results.leagues)) for (const [id, x] of Object.entries(t)) add(Number(k.split(':')[0]), Number(id), x.name);
  return { idOf: (lid: number, e: number, name: string) => memo.get(`${lid}|${name}`) ?? TEAM_OFFSET + e,
    /** daftarkan seluruh nama liga sekaligus agar pencocokan satu-ke-satu (nama persis didahulukan) */
    learn(lid: number, names: string[]) { const k = known.get(lid); if (k) for (const [n, t] of mapNames([...new Set(names)], [...k.keys()], 2)) memo.set(`${lid}|${n}`, k.get(t)!); } };
}

/** ESPN menolak rentang tanggal (HTTP 400) tetapi menerima satu bulan penuh (YYYYMM): satu permintaan per bulan yang tersentuh. */
export function monthsOf(from: number, to: number): string[] {
  const o: string[] = [], d = new Date(from); for (let y = d.getUTCFullYear(), m = d.getUTCMonth(); Date.UTC(y, m, 1) <= to; m === 11 ? (y++, m = 0) : m++) o.push(`${y}${String(m + 1).padStart(2, '0')}`); return o;
}
/** Ambil semua liga untuk rentang waktu [from, to] (ms). Liga yang ditolak ESPN dilewati. */
export async function fetchEspn(from: number, to: number, res: ReturnType<typeof teamResolver>, get: typeof fetch = fetch) {
  const out: { f: any; mk: MarketInfo | null }[] = [], ok: string[] = [], bad: string[] = [], months = monthsOf(from, to), queue = Object.keys(ESPN_LEAGUES).filter(s => CFG.allLeagues || CFG.leagues.includes(ESPN_LEAGUES[s][0]) || ['aff.championship', 'afc.asian.cup'].includes(s));
  const one = async (slug: string) => {
    try {
      const ev: any[] = [], nm = (e: any) => (e?.competitions?.[0]?.competitors ?? []).map((x: any) => x?.team?.displayName).filter(Boolean);
      for (const mo of months) {
        const r = await get(`${BASE}/${slug}/scoreboard?dates=${mo}&limit=500`, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
        for (const e of (await r.json())?.events ?? []) { const t = Date.parse(e?.date); if (t >= from && t <= to) ev.push(e); }
      }
      res.learn(ESPN_LEAGUES[slug][0], ev.flatMap(nm));
      for (const e of ev) { const x = toFixture(e, slug, res.idOf); if (x) out.push(x); } ok.push(slug);
    } catch (e) { bad.push(`${slug}(${(e as Error).message})`); }
  };
  await Promise.all(Array.from({ length: 5 }, async () => { for (let s; (s = queue.shift());) await one(s); }));
  console.log(`[espn] ${out.length} laga dari ${ok.length} liga, ${out.filter(x => x.mk).length} ber-odds${bad.length ? ` | dilewati: ${bad.join(', ')}` : ''}`);
  return { items: out, ok, bad };
}
