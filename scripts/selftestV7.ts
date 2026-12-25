/** Tes v7: sumber ESPN, football-data, rating, anomali, Pick Terkuat, dan satu putaran run.ts penuh saat API-Football mati. */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { monthsOf, american, parseEspnOdds, toOver25, toFixture, teamResolver, TEAM_OFFSET, EV_OFFSET } from './espn.ts';
import { mapNames, marketLambdas, parseFdCsv, Ratings, buildRatings, appendLog } from './ratings.ts';
import { espnOdds, fdOdds } from './freeData.ts';
import { detectAnomaly } from './anomaly.ts';
import { learnAi } from './evaluate.ts';
import { CFG } from './config.ts';
import { strongPick, strongHit } from '../shared/picks.ts';
import { buildPrediction, matrixStats, scoreMatrix } from './engine.ts';
import { addFixture, emptyResults } from './results.ts';
const near = (a: number, b: number, e: number) => assert(Math.abs(a - b) < e, `${a} != ${b}`);
// odds
near(american('+225'), 3.25, 1e-9); near(american('-130'), 1.769, 1e-3); assert.equal(american('EVEN'), 2); assert(Number.isNaN(american('OFF')) && Number.isNaN(american('')));
const O = (h: string, d: string, a: string) => ({ home: { odds: h }, draw: { odds: d }, away: { odds: a } });
const mkOdds = (o: string[], c: string[], line = 'o2.5') => [{ moneyline: { home: { open: { odds: o[0] }, close: { odds: c[0] } }, draw: { open: { odds: o[1] }, close: { odds: c[1] } }, away: { open: { odds: o[2] }, close: { odds: c[2] } } }, total: { over: { close: { line, odds: '-125' } }, under: { close: { line, odds: '-120' } } } }]; void O;
const m1 = parseEspnOdds(mkOdds(['+225', '+255', '+105'], ['+205', '+250', '+115']))!; near(m1.home + m1.draw + m1.away, 1, 0.003); assert(m1.open && m1.home > m1.open.home, 'odds kandang mengecil -> peluang naik'); near(m1.over25!, 0.505, 0.02);
assert(parseEspnOdds([]) === null && parseEspnOdds([{ moneyline: {} }]) === null); assert(toOver25(3.5, 0.5) > 0.65 && toOver25(1.5, 0.7) < 0.55, 'garis lain dikonversi');
const [lh, la] = marketLambdas([0.6, 0.23, 0.17], 0.55), s = matrixStats(scoreMatrix(lh, la)); near(s.ph, 0.6, 0.03); near(s.o25, 0.55, 0.05);
assert.deepEqual(monthsOf(Date.UTC(2026, 10, 30), Date.UTC(2027, 0, 2)), ['202611', '202612', '202701']);
// nama: ketat
const mp = mapNames(['Manchester City', 'Manchester United', 'Dundee Utd', 'Real Madrid'], ['Man City', 'Man United', 'Dundee', 'Dundee United', 'Real Sociedad']);
assert.equal(mp.get('Manchester City'), 'Man City'); assert.equal(mp.get('Manchester United'), 'Man United'); assert.equal(mp.get('Dundee Utd'), 'Dundee United'); assert(!mp.has('Real Madrid'), 'Real Madrid bukan Real Sociedad');
// ESPN -> fixture
const ev = (id: number, h: string, a: string, o: any = {}) => ({ id: String(id), date: o.date ?? '2026-12-26T15:00Z', season: { year: 2026, slug: 'regular-season' }, status: { type: o.done ? { name: o.nm ?? 'STATUS_FULL_TIME', state: 'post', completed: true } : { name: 'STATUS_SCHEDULED', state: 'pre', completed: false } },
  competitions: [{ odds: o.odds, competitors: [{ homeAway: 'home', score: o.done ? String(o.done[0]) : '0', linescores: o.ls?.[0], team: { id: '11', displayName: h, logo: 'x' } }, { homeAway: 'away', score: o.done ? String(o.done[1]) : '0', linescores: o.ls?.[1], team: { id: '12', displayName: a, logo: 'y' } }] }] });
const rs: any = { leagues: { '41:2026': { 1355: { name: 'Bradford' }, 1301: { name: 'Stockport County' } } } }, R0 = teamResolver({ version: 1, teams: {}, rows: [] }, rs); R0.learn(41, ['Bradford City', 'Stockport County']);
const f1 = toFixture(ev(7, 'Bradford City', 'Stockport County', { odds: mkOdds(['+225', '+255', '+105'], ['+205', '+250', '+115']) }), 'eng.3', R0.idOf)!; assert.equal(f1.f.teams.home.id, 1355); assert.equal(f1.f.fixture.id, EV_OFFSET + 7); assert.equal(f1.f.fixture.status.short, 'NS'); assert(f1.mk);
assert.equal(toFixture(ev(8, 'Klub Baru', 'Stockport County'), 'eng.3', R0.idOf)!.f.teams.home.id, TEAM_OFFSET + 11, 'tim tak dikenal -> ID buatan');
const aet = toFixture(ev(9, 'A FC', 'B FC', { done: [2, 1], nm: 'STATUS_FINAL_AET', ls: [[{ value: 0 }, { value: 1 }, { value: 1 }], [{ value: 1 }, { value: 0 }, { value: 0 }]] }), 'eng.fa', R0.idOf)!; assert.deepEqual(aet.f.score.fulltime, { home: 1, away: 1 }, 'skor 90 menit, bukan perpanjangan');
assert.equal(toFixture(ev(9, 'A FC', 'B FC', { done: [2, 1], nm: 'STATUS_FINAL_AET' }), 'eng.fa', R0.idOf)!.f.no90, true);
// hasil: laga sama dari dua sumber tidak dihitung dua kali
{ const r = emptyResults(), a = toFixture(ev(20, 'Bradford City', 'Stockport County', { done: [1, 0] }), 'eng.3', R0.idOf)!.f; assert(addFixture(r, a)); assert(!addFixture(r, { ...a, fixture: { ...a.fixture, id: 123, timestamp: a.fixture.timestamp + 600 } })); assert.equal(r.fresh!.length, 1);
  const log = { version: 1 as const, teams: {}, rows: [] as any[] }; assert.equal(appendLog(log, r.fresh!, () => [1.5, 1]), 1); assert.equal(appendLog(log, r.fresh!, () => undefined), 0); assert.equal(log.rows[0][8], 1.5); }
// CSV + odds fixtures.csv
const csv = 'Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,AvgH,AvgD,AvgA,Avg>2.5,Avg<2.5\nE2,26/12/2026,15:00,Bradford,Stockport,,,3.1,3.4,2.2,1.8,2.0\nE2,19/12/2026,15:00,Bradford,Wigan,2,0,2.1,3.3,3.5,1.9,1.9', rows = parseFdCsv(csv, null, 2026); assert(rows.length === 2 && !rows[0].done && rows[1].done && rows[1].ml);
{ const into = new Map(); assert.equal(fdOdds([f1.f], rows.filter(r => !r.done), into), 1); assert.equal(into.get(f1.f.fixture.id).src, 'fd'); const i2 = new Map(); assert.equal(espnOdds([{ ...f1.f, fixture: { ...f1.f.fixture, id: 55 } }], [f1], i2), 1); assert(i2.has(55)); }
// rating: tim kuat naik; belajar dari odds; musim baru ditarik ke rata-rata
{ const T = 864e5, ms: any[] = []; for (let k = 0; k < 30; k++) ms.push({ t: k * T, lid: 1, season: 2026, h: k % 2 ? 'Kuat' : 'Lemah', a: k % 2 ? 'Lemah' : 'Kuat', hg: k % 2 ? 3 : 0, ag: k % 2 ? 0 : 2 }); const r = new Ratings(); ms.forEach(m => r.add(m)); const a = r.predict(1, 'Kuat', 'Lemah')!, b = r.predict(1, 'Lemah', 'Kuat')!; assert(a.lh > 1.8 && a.lh > a.la * 2 && b.la > b.lh && a.n === 30); assert(r.predict(1, 'Kuat', 'X') === null);
  const q = new Ratings(); for (let k = 0; k < 10; k++) q.add({ t: k * T, lid: 1, season: 2026, h: 'P', a: 'Q', hg: 1, ag: 1, ml: [2.4, 0.7] }); const z = q.predict(1, 'P', 'Q')!; assert(z.lh > 2 && z.la < 0.9, 'odds lebih dipercaya daripada skor seri');
  const bk = buildRatings(rows.filter(x => x.done), { version: 1, teams: { 1355: 'Bradford City', 9: 'Lincoln City' }, rows: [[1, 41, 2026, Date.UTC(2026, 11, 23) / 1000, 1355, 9, 1, 1]] }); assert.equal(bk.key(41, 1355), 'Bradford'); assert.equal(bk.stream.length, 2); assert.equal(bk.key(41, 777, 'Wigan Athletic'), 'Wigan'); }
// mesin: hanya rating
const fx = { fixture: { id: 1, date: '2026-12-26T15:00Z', timestamp: 1 }, league: { id: 41, name: 'L1', season: 2026 }, teams: { home: { id: 1, name: 'H' }, away: { id: 2, name: 'A' } } }, lg = { home: 1.45, away: 1.15 };
{ const p = buildPrediction(fx, null, null, lg, null, null, { rating: { lh: 2.4, la: 0.7, n: 25 } }); assert(p.probs.home > 0.7 && p.engine === 'v7' && p.ratingN === 25); }
// anomali & Pick Terkuat
const mk = (h: number, d: number, a: number, open?: any) => ({ home: h, draw: d, away: a, books: 1, open }), base = { home: { name: 'H' }, away: { name: 'A' }, league: { id: 41 }, ratingN: 30 } as any;
assert.equal(detectAnomaly({ ...base, market: mk(0.5, 0.27, 0.23, { home: 0.51, draw: 0.27, away: 0.22 }), modelProbs: { home: 0.52, draw: 0.26, away: 0.22 } }), undefined);
assert.equal(detectAnomaly({ ...base, market: mk(0.45, 0.28, 0.27, { home: 0.51, draw: 0.27, away: 0.22 }), modelProbs: { home: 0.48, draw: 0.28, away: 0.24 } })!.level, 'waspada');
assert.equal(detectAnomaly({ ...base, market: mk(0.42, 0.29, 0.29, { home: 0.55, draw: 0.25, away: 0.2 }), modelProbs: { home: 0.58, draw: 0.25, away: 0.17 } })!.level, 'tinggi');
{ const p = buildPrediction(fx, null, null, lg, null, null, { rating: { lh: 3, la: 0.5, n: 25 }, market: { ...mk(0.86, 0.09, 0.05), over25: 0.7 } }), sp = strongPick(p)!; assert(sp && sp.p >= 0.85); assert.equal(strongPick({ ...p, anomaly: { level: 'waspada', why: [] } }), undefined, 'anomali tidak pernah jadi Pick Terkuat'); assert.notEqual(strongPick({ ...p, market: undefined })?.tier, 'S', 'S butuh odds'); }
assert(strongHit({ tier: 'S', kind: 'dc', label: '', p: 1, side: '2' }, [1, 1]) && !strongHit({ tier: 'S', kind: 'win', label: '', p: 1, side: '1' }, [1, 1]) && !strongHit({ tier: 'A', kind: 'u35', label: '', p: 1 }, [2, 2]));
// v8: suara AI & belajar
{ const e = { rating: { lh: 1.5, la: 1.3, n: 25 } }, a = buildPrediction(fx, null, null, lg, null, null, e), b = buildPrediction(fx, null, null, lg, null, null, { ...e, ai: { pick: '2', k: 0.3 } });
  assert(b.probs.away > a.probs.away + 0.04 && b.xg.away > a.xg.away, 'suara AI menaikkan pilihannya'); assert.deepEqual(b.rawProbs, a.rawProbs, 'peluang untuk belajar tidak tercampur suara AI');
  const mkS = (good: boolean, n: number) => Array.from({ length: n }, (_, i) => ({ id: i, engine: 'v7', aiPick: '1', out: (good ? i % 10 < 7 : i % 10 < 2) ? '1' : '2', goals: [1, 0], raw: { home: 0.45, draw: 0.25, away: 0.3 } })) as any;
  const g = learnAi(mkS(true, 400)), j = learnAi(mkS(false, 400)), z = learnAi([]); assert(g.none.k > 0.4 && j.none.k < 0.05 && z.none.k === CFG.aiPriorK.none && z.odds.k === 0, JSON.stringify([g.none, j.none, z.none])); assert(/pilih kandang benar 70%/.test(g.lesson)); }
console.log('v7 satuan OK');

// ---------- putaran penuh: API-Football di-suspend, hanya ESPN + football-data (jaringan palsu, folder sementara) ----------
const root = process.cwd(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-')); fs.mkdirSync(path.join(tmp, 'data/cache'), { recursive: true }); fs.mkdirSync(path.join(tmp, 'public/data/history'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'data/results.json'), JSON.stringify({ ...emptyResults(), lastDate: '2026-12-20', leagues: { '41:2026': { 1355: { name: 'Bradford', pts: 9, all: { p: 5, gf: 8, ga: 5 }, home: { p: 3, gf: 5, ga: 2 }, away: { p: 2, gf: 3, ga: 3 }, form: 'WWDLW' }, 1301: { name: 'Stockport County', pts: 7, all: { p: 5, gf: 6, ga: 6 }, home: { p: 2, gf: 3, ga: 2 }, away: { p: 3, gf: 3, ga: 4 }, form: 'LWDDW' } } } }));
for (const k of ['GEMINI_API_KEY', 'TAVILY_API_KEY', 'FOOTBALL_DATA_KEY', 'FOOTBALL_API_KEY_2', 'FOOTBALL_API_KEY_3']) delete process.env[k];
process.env.FOOTBALL_API_KEY = 'x'; process.env.FOOTBALL_MIN_GAP_MS = '0'; process.chdir(tmp);
const now = Date.UTC(2026, 11, 26, 3, 0), t0 = Date.now(), real = Date.now.bind(Date); Date.now = () => now + (real() - t0);
globalThis.fetch = (async (u: any) => { const x = String(u);
  if (x.includes('api-sports.io')) return new Response(JSON.stringify({ errors: { access: 'Your account is suspended' }, response: [] }));
  if (x.includes('espn.com') && x.includes('/eng.3/')) return new Response(JSON.stringify({ events: [ev(30, 'Bradford City', 'Stockport County', { date: '2026-12-26T12:30Z', odds: mkOdds(['-130', '+255', '+330'], ['+205', '+250', '+115']) }), ev(31, 'Stockport County', 'Bradford City', { date: '2026-12-22T15:00Z', done: [2, 1] })] }));
  if (x.includes('espn.com') && x.includes('/eng.1/')) return new Response(JSON.stringify({ events: [ev(40, 'Kuat FC', 'Lemah FC', { date: '2026-12-26T12:30Z', odds: mkOdds(['-900', '+900', '+1800'], ['-1000', '+950', '+2000']) })] }));
  return new Response('', { status: 404 }); }) as any;
process.env.FORCE_RUN = '1'; await import('./run.ts');
for (let i = 0; i < 100 && !fs.existsSync(path.join(tmp, 'public/data/metadata.json')); i++) await new Promise(r => setTimeout(r, 100));
const P = JSON.parse(fs.readFileSync(path.join(tmp, 'public/data/predictions.json'), 'utf8')), M = JSON.parse(fs.readFileSync(path.join(tmp, 'public/data/metadata.json'), 'utf8')), RS = JSON.parse(fs.readFileSync(path.join(tmp, 'data/results.json'), 'utf8')), LG = JSON.parse(fs.readFileSync(path.join(tmp, 'data/matches.json'), 'utf8'));
process.chdir(root); fs.rmSync(tmp, { recursive: true, force: true });
assert.equal(M.status, 'ok'); assert.equal(M.api.fixturesSource, 'espn'); assert.equal(P.matches.length, 2, 'dua laga diprediksi tanpa API-Football');
const br = P.matches.find((m: any) => m.home.id === 1355); assert(br.market.src === 'espn' && br.anomaly?.level === 'tinggi', 'odds berbalik -> anomali'); const kt = P.matches.find((m: any) => m.home.name === 'Kuat FC'); assert.equal(strongPick(kt)?.tier, 'S');
assert(RS.leagues['41:2026'][1355].all.p === 6 && RS.lastDate === '2026-12-25' && !('fresh' in RS) && LG.rows.length === 1, 'hasil hari bolong terkumpul');
console.log('v7 putaran penuh tanpa API-Football OK'); process.exit(0);
