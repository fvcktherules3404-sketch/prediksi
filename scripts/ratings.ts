import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.ts';
import { devig } from './odds.ts';
import { scoreMatrix, matrixStats, MAXG } from './engine.ts';
import { tokens } from './standings.ts';

/** ===== v7: RATING SERANG/BERTAHAN YANG BELAJAR DARI PASAR =====
 * Tiap tim punya rating serang & bertahan per liga (skala log), diperbarui setelah setiap laga dari DUA sinyal:
 *   1. gol yang tercipta (berisik: skor 1-0 bisa kebetulan), langkah kecil `eta`;
 *   2. xG tersirat dari odds laga itu (jauh lebih bersih), langkah `etaMkt`.
 * Odds laga yang SEDANG diprediksi tidak dipakai di sini; hanya odds laga-laga sebelumnya. Jadi rating tetap berguna untuk laga tanpa odds.
 * Backtest 27.927 laga (uji 8.379 terakhir): log-loss 1,0299 (rumus lama) -> 1,0141; pasar sendiri 1,0053. Lihat docs/MODEL.md bagian v7. */

export interface RMatch { t: number; lid: number; season: number; h: string; a: string; hg: number; ag: number; ml?: [number, number] }
interface Team { att: number; def: number; n: number; last: number }
interface League { mu: number; ha: number; seasons: Set<number>; teams: Map<string, Team> }

// ---------- xG tersirat pasar: pencarian pada grid yang dihitung sekali ----------
let grid: { lh: number; la: number; p: [number, number, number]; o: number; T: number }[] | null = null;
function gridOf() {
  if (grid) return grid; grid = [];
  for (let T = 1.4; T <= 5.001; T += 0.1) for (let d = -3.6; d <= 3.601; d += 0.1) {
    const lh = (T + d) / 2, la = (T - d) / 2; if (Math.min(lh, la) < 0.12) continue;
    const s = matrixStats(scoreMatrix(lh, la)); grid.push({ lh, la, p: [s.ph, s.pd, s.pa], o: s.o25, T });
  }
  return grid;
}
export function marketLambdas(p: [number, number, number], o25?: number): [number, number] {
  let best = Infinity, r: [number, number] = [1.45, 1.2];
  for (const g of gridOf()) {
    let e = (g.p[0] - p[0]) ** 2 + (g.p[1] - p[1]) ** 2 + (g.p[2] - p[2]) ** 2 + 0.01 * Math.log(g.T / 2.65) ** 2;
    if (o25 !== undefined) e += 0.5 * (g.o - o25) ** 2;
    if (e < best) { best = e; r = [g.lh, g.la]; }
  }
  return r;
}

export class Ratings {
  leagues = new Map<number, League>();
  constructor(private P = CFG.rating) {}
  private lg(id: number) { let l = this.leagues.get(id); if (!l) this.leagues.set(id, l = { mu: Math.log(1.3), ha: 0.12, seasons: new Set(), teams: new Map() }); return l; }
  private tm(l: League, k: string) { let t = l.teams.get(k); if (!t) l.teams.set(k, t = { att: 0, def: 0, n: 0, last: 0 }); return t; }
  /** xG laga dari rating; n = jumlah laga minimum kedua tim. null bila salah satu tim belum dikenal di liga itu. */
  predict(lid: number, h: string, a: string, neutral = false): { lh: number; la: number; n: number } | null {
    const l = this.leagues.get(lid), H = l?.teams.get(h), A = l?.teams.get(a); if (!l || !H || !A) return null;
    const ha = neutral ? 0 : l.ha;
    return { lh: Math.exp(l.mu + ha + H.att - A.def), la: Math.exp(l.mu - ha + A.att - H.def), n: Math.min(H.n, A.n) };
  }
  add(m: RMatch) {
    const { eta, etaMkt, k0, keep, etaLeague } = this.P, l = this.lg(m.lid);
    if (!l.seasons.has(m.season)) { l.seasons.add(m.season); for (const t of l.teams.values()) { t.att *= keep; t.def *= keep; } } // musim baru: skuad berubah
    const H = this.tm(l, m.h), A = this.tm(l, m.a), lh = Math.exp(l.mu + l.ha + H.att - A.def), la = Math.exp(l.mu - l.ha + A.att - H.def);
    const eh = Math.min(m.hg, 5) - lh, ea = Math.min(m.ag, 5) - la; // skor > 5 dipotong (pembantaian tidak informatif)
    for (const [t, f, g] of [[H, eh, ea], [A, ea, eh]] as [Team, number, number][]) { const e = eta * (1 + k0 / (1 + t.n)); t.att += e * f; t.def -= e * g; t.n++; t.last = m.t; }
    if (m.ml) {
      const u = etaMkt * Math.log(m.ml[0] / lh), v = etaMkt * Math.log(m.ml[1] / la);
      H.att += u; A.def -= u; A.att += v; H.def -= v;
    }
    l.mu += etaLeague * (eh + ea) / 2; l.ha += etaLeague * (eh - ea) / 2;
  }
}

// ---------- Data 1: CSV football-data.co.uk (hasil + odds, gratis, tanpa kunci) ----------
/** kode football-data.co.uk -> ID liga API-Football */
export const FD_LEAGUE: Record<string, number> = { E0: 39, E1: 40, E2: 41, E3: 42, EC: 43, SC0: 179, SC1: 180, SC2: 183, SC3: 184, D1: 78, D2: 79, I1: 135, I2: 136, SP1: 140, SP2: 141, F1: 61, F2: 62, N1: 88, B1: 144, P1: 94, T1: 203, G1: 197,
  ARG: 128, BRA: 71, JPN: 98, NOR: 103, USA: 253, SWE: 113, DNK: 119, AUT: 218, SWZ: 207, RUS: 235, POL: 106, ROU: 283, IRL: 357, FIN: 244, CHN: 169, MEX: 262 };
const split = (s: string) => { const o: string[] = []; let c = '', q = false; for (const x of s) { if (x === '"') q = !q; else if (x === ',' && !q) { o.push(c.trim()); c = ''; } else c += x; } o.push(c.trim()); return o; };
const day = (s: string) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s ?? ''); return m ? Date.UTC(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]) : NaN; };
const ODDS = [['PSCH', 'PSCD', 'PSCA'], ['AvgCH', 'AvgCD', 'AvgCA'], ['PSH', 'PSD', 'PSA'], ['AvgH', 'AvgD', 'AvgA'], ['B365H', 'B365D', 'B365A']];
const OU = [['PC>2.5', 'PC<2.5'], ['AvgC>2.5', 'AvgC<2.5'], ['P>2.5', 'P<2.5'], ['Avg>2.5', 'Avg<2.5'], ['B365>2.5', 'B365<2.5']];
export interface CsvRow extends RMatch { time?: string; done: boolean; p?: [number, number, number]; o25?: number }
/** Baca satu CSV. Baris tanpa skor (fixtures.csv) dikembalikan dengan done=false. */
export function parseFdCsv(txt: string, code: string | null, seasonHint: number, since = 0): CsvRow[] {
  const lines = txt.replace(/^\uFEFF/, '').replace(/^ï»¿/, '').split(/\r?\n/).filter(l => l.trim()); if (lines.length < 2) return [];
  const head = split(lines[0]), ix = (...n: string[]) => n.map(x => head.indexOf(x)).find(i => i >= 0) ?? -1;
  const iD = ix('Date'), iT = ix('Time'), iH = ix('HomeTeam', 'Home'), iA = ix('AwayTeam', 'Away'), iHG = ix('FTHG', 'HG'), iAG = ix('FTAG', 'AG'), iS = ix('Season'), iDiv = ix('Div');
  if (iD < 0 || iH < 0 || iA < 0) return [];
  const cols = (sets: string[][]) => sets.map(s => s.map(c => head.indexOf(c))).filter(s => s.every(i => i >= 0)), O = cols(ODDS), U = cols(OU), out: CsvRow[] = [];
  for (const line of lines.slice(1)) {
    const c = split(line), t = day(c[iD]), lid = FD_LEAGUE[code ?? c[iDiv]]; if (!lid || !(t >= since) || !c[iH] || !c[iA]) continue;
    const hg = c[iHG] ? Number(c[iHG]) : NaN, ag = c[iAG] ? Number(c[iAG]) : NaN, done = Number.isFinite(hg) && Number.isFinite(ag);
    let p: number[] | null = null, u: number[] | null = null;
    for (const s of O) if ((p = devig(s.map(i => Number(c[i]))))) break;
    for (const s of U) if ((u = devig(s.map(i => Number(c[i])), 1.2))) break;
    const p3 = p ? [p[0], p[1], p[2]] as [number, number, number] : undefined;
    out.push({ t, lid, season: iS >= 0 ? parseInt(c[iS], 10) : seasonHint, h: c[iH], a: c[iA], hg, ag, done, time: iT >= 0 ? c[iT] : undefined, p: p3, o25: u?.[0], ml: p3 && done ? marketLambdas(p3, u?.[0]) : undefined });
  }
  return out;
}
/** Semua CSV di folder repo; `fresh` (kode -> isi CSV terbaru hasil unduhan) menggantikan berkas musim berjalan. Hanya laga sejak `since`. */
export function loadFdRows(dir = CFG.fdCsvDir, fresh: Map<string, string> = new Map(), since = Date.UTC(2024, 0, 1)): CsvRow[] {
  const out: CsvRow[] = [], used = new Set<string>();
  const add = (txt: string, code: string, s: number) => { if (FD_LEAGUE[code]) out.push(...parseFdCsv(txt, code, s, since)); };
  for (const [k, txt] of fresh) { used.add(k); const [s, code] = k.includes('/') ? k.split('/') : ['', k]; add(txt, code, s ? 2000 + Number(s.slice(0, 2)) : 0); }
  const walk = (d: string, s: string) => { try { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    if (f.isDirectory()) { if (/^\d{4}$/.test(f.name)) walk(path.join(d, f.name), f.name); continue; }
    const code = f.name.replace(/\.csv$/, ''), key = s ? `${s}/${code}` : code;
    if (f.name.endsWith('.csv') && FD_LEAGUE[code] && !used.has(key)) add(fs.readFileSync(path.join(d, f.name), 'utf8'), code, s ? 2000 + Number(s.slice(0, 2)) : 0);
  } } catch { /* folder tidak ada */ } };
  walk(dir, '');
  return out.filter(r => r.done);
}

// ---------- Pencocokan nama antar sumber (ketat: ragu = tidak dicocokkan) ----------
const NAME: Record<string, string> = { qpr: 'queens park rangers', 'man united': 'manchester united', 'man utd': 'manchester united', 'man city': 'manchester city', "nott'm forest": 'nottingham forest', 'ath madrid': 'atletico madrid', 'ath bilbao': 'athletic club', 'athletic bilbao': 'athletic club', sociedad: 'real sociedad', betis: 'real betis', 'espanol': 'espanyol', vallecano: 'rayo vallecano', celta: 'celta vigo',
  "m'gladbach": 'borussia monchengladbach', 'ein frankfurt': 'eintracht frankfurt', dortmund: 'borussia dortmund', leverkusen: 'bayer leverkusen', 'fc koln': 'koln', 'fc cologne': 'koln', '1. fc koln': 'koln', 'bayern munchen': 'bayern munich', 'mainz 05': 'mainz', 'paris sg': 'paris saint germain', 'paris saint-germain': 'paris saint germain', 'st etienne': 'saint etienne', 'sp lisbon': 'sporting cp', 'sporting lisbon': 'sporting cp', 'sp braga': 'braga', guimaraes: 'vitoria guimaraes', 'vitoria de guimaraes': 'vitoria guimaraes', internazionale: 'inter', 'inter milan': 'inter', 'ac milan': 'milan', 'as roma': 'roma', 'hellas verona': 'verona',
  'sheffield weds': 'sheffield wednesday', 'west brom': 'west bromwich albion', wolves: 'wolverhampton wanderers', 'psv': 'psv eindhoven', 'for sittard': 'fortuna sittard', nijmegen: 'nec nijmegen', 'nec': 'nec nijmegen', 'den haag': 'ado den haag', 'club brugge': 'club brugge kv', 'st truiden': 'st truiden', 'st. truiden': 'st truiden', 'sint-truiden': 'st truiden', 'sint truidense': 'st truiden', 'st. gilloise': 'union st gilloise', 'union saint-gilloise': 'union st gilloise', 'union st. gilloise': 'union st gilloise', 'bristol rvs': 'bristol rovers', 'oxford': 'oxford united', 'milton keynes dons': 'mk dons', 'milton keynes': 'mk dons', 'la coruna': 'deportivo la coruna', 'sp gijon': 'sporting gijon', buyuksehyr: 'basaksehir', 'istanbul basaksehir': 'basaksehir', 'olympiakos piraeus': 'olympiakos', 'olympiacos': 'olympiakos', 'paok': 'paok', 'aek': 'aek athens', 'aek athens fc': 'aek athens',
  'los angeles galaxy': 'la galaxy', 'los angeles fc': 'lafc', 'dc united': 'dc united', 'd.c. united': 'dc united', 'st. louis city': 'st louis city', 'new york city fc': 'new york city', 'ny red bulls': 'new york red bulls', 'red bull new york': 'new york red bulls', 'athletico-pr': 'atletico paranaense', 'athletico paranaense': 'atletico paranaense', 'atletico-mg': 'atletico mineiro', 'atletico-pr': 'atletico paranaense', 'atletico go': 'atletico goianiense', 'flamengo rj': 'flamengo', 'botafogo rj': 'botafogo', 'vasco': 'vasco da gama', 'bodo/glimt': 'bodo glimt', 'red bull bragantino': 'bragantino', 'rb bragantino': 'bragantino', 'chapecoense-sc': 'chapecoense', 'argentinos jrs': 'argentinos juniors', 'estudiantes l.p.': 'estudiantes la plata', 'gimnasia l.p.': 'gimnasia la plata', 'gimnasia l.p': 'gimnasia la plata', 'estudiantes de la plata': 'estudiantes la plata', 'ath. tucuman': 'atletico tucuman', 'atl. tucuman': 'atletico tucuman',
  'dep. riestra': 'deportivo riestra', 'gimnasia m.': 'gimnasia mendoza', 'independ. rivadavia': 'independiente rivadavia', 'ind. rivadavia': 'independiente rivadavia', 'oud-heverlee leuven': 'oh leuven', 'inverness ct': 'inverness caledonian thistle', 'inverness c': 'inverness caledonian thistle', 'raith rvs': 'raith rovers', levadeiakos: 'levadiakos', 'ofi crete': 'ofi', 'atlanta utd': 'atlanta united' };
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const WEAK = new Set(['united', 'city', 'town', 'real', 'athletic', 'atletico', 'sporting', 'deportivo', 'racing', 'dynamo', 'dinamo', 'union', 'rovers', 'county', 'wanderers', 'albion', 'santa', 'san', 'saint', 'st', 'borussia', 'inter', 'nacional', 'independiente', 'central', 'kv', 'jk', 'if', 'bk', 'ff', 'il', 'sporting', 'olympique', 'stade', 'aek', 'ofi', 'eintracht']);
const canon = (n: string) => tokens(NAME[plain(n)] ?? n);
/** 3 = sama persis; 2 = salah satu termuat penuh di yang lain (dengan minimal satu kata khas); 1 = kata khas berawalan sama; 0 = beda */
export function nameLevel(a: string, b: string): number {
  const A = canon(a), B = canon(b); if (!A.length || !B.length) return 0;
  if (A.join('') === B.join('')) return 3;
  const [S, L] = A.length <= B.length ? [A, B] : [B, A], strong = S.some(x => !WEAK.has(x) && x.length > 2);
  if (strong && S.every(x => L.includes(x))) return 2;
  const pre = (x: string, y: string) => x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x));
  return strong && S.every(x => L.some(y => x === y || (pre(x, y) && !WEAK.has(x) && !WEAK.has(y)))) ? 1 : 0;
}
/** Cocokkan daftar nama `from` ke `to` satu-ke-satu. Hanya bila kandidatnya TUNGGAL pada tingkat itu. */
export function mapNames(from: string[], to: string[], minLevel = 1): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  for (const lv of [3, 2, 1]) { if (lv < minLevel) break;
    const prop = from.filter(f => !out.has(f)).map(f => [f, to.filter(t => !used.has(t) && nameLevel(f, t) === lv)] as const).filter(([, c]) => c.length === 1);
    for (const [f, c] of prop) if (prop.filter(([, d]) => d[0] === c[0]).length === 1) { out.set(f, c[0]); used.add(c[0]); }
  }
  return out;
}

// ---------- Data 2: catatan laga sendiri (data/matches.json) untuk liga yang tidak ada di CSV ----------
/** [id, idLiga, musim, ts(detik), idKandang, idTandang, gK, gT, xGpasarK?, xGpasarT?] */
export type LogRow = [number, number, number, number, number, number, number, number, number?, number?];
export interface MatchLog { version: 1; teams: Record<string, string>; rows: LogRow[] }
export function loadLog(file = CFG.matchLogFile): MatchLog { try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o?.version === 1) return o; } catch { /* baru */ } return { version: 1, teams: {}, rows: [] }; }
export function saveLog(l: MatchLog, file = CFG.matchLogFile, now = Date.now()) {
  const min = now / 1000 - 500 * 86400; l.rows = l.rows.filter(r => r[3] >= min).sort((a, b) => a[3] - b[3]);
  const tmp = file + '.tmp'; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(l)); JSON.parse(fs.readFileSync(tmp, 'utf8')); fs.renameSync(tmp, file);
}

/** Tambahkan laga selesai (bentuk API-Football) ke catatan. mlOf = xG tersirat odds laga itu bila pernah tercatat. */
export function appendLog(log: MatchLog, done: any[], mlOf: (id: number) => [number, number] | undefined): number {
  const seen = new Set(log.rows.map(r => r[0])); let n = 0;
  for (const f of done) {
    const id = f.fixture.id, H = f.teams.home, A = f.teams.away, hg = f.score?.fulltime?.home ?? f.goals.home, ag = f.score?.fulltime?.away ?? f.goals.away;
    if (seen.has(id) || typeof hg !== 'number' || typeof ag !== 'number' || typeof f.fixture.timestamp !== 'number') continue;
    seen.add(id); log.teams[H.id] = H.name; log.teams[A.id] = A.name; n++;
    log.rows.push([id, f.league.id, f.league.season, f.fixture.timestamp, H.id, A.id, hg, ag, ...((mlOf(id) ?? []).map(x => Math.round(x * 100) / 100) as [number, number])] as LogRow);
  }
  return n;
}

export interface RatingBook { r: Ratings; key(lid: number, id: number, name?: string): string; until: Map<number, number>; stream: RMatch[] }
/** Susun rating: CSV dulu (per liga), lalu catatan sendiri yang lebih baru dari akhir CSV liga itu. Urut waktu, `before` = hanya laga sebelum waktu itu (backtest). */
export function buildRatings(csv: RMatch[], log: MatchLog): RatingBook {
  const until = new Map<number, number>(), names = new Map<number, Set<string>>();
  for (const m of csv) { until.set(m.lid, Math.max(until.get(m.lid) ?? 0, m.t)); const s = names.get(m.lid) ?? new Set(); names.set(m.lid, s); s.add(m.h).add(m.a); }
  const ids = new Map<number, Set<number>>(); for (const r of log.rows) if (names.has(r[1])) { const s = ids.get(r[1]) ?? new Set(); ids.set(r[1], s); s.add(r[4]).add(r[5]); }
  const mp = new Map<string, string>();
  for (const [lid, s] of ids) { const own = [...s].filter(i => log.teams[i]), m = mapNames(own.map(i => log.teams[i]), [...names.get(lid)!]); for (const i of own) { const c = m.get(log.teams[i]); if (c) mp.set(`${lid}:${i}`, c); } }
  const key = (lid: number, id: number, name?: string) => {
    const k = `${lid}:${id}`; if (mp.has(k)) return mp.get(k)!;
    if (name && names.has(lid)) { const c = mapNames([name], [...names.get(lid)!]).get(name); if (c) { mp.set(k, c); return c; } }
    return `#${id}`;
  };
  const own: RMatch[] = log.rows.filter(r => r[3] * 1000 >= (until.get(r[1]) ?? -1) + 864e5).map(r => ({ t: r[3] * 1000, lid: r[1], season: r[2], h: key(r[1], r[4]), a: key(r[1], r[5]), hg: r[6], ag: r[7], ml: r[8] && r[9] ? [r[8], r[9]] : undefined }));
  const stream = [...csv, ...own].sort((a, b) => a.t - b.t), r = new Ratings();
  for (const m of stream) r.add(m);
  return { r, key, until, stream };
}
