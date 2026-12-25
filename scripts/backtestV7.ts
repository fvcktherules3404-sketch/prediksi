/** Uji ulang rumus v7 (npm run backtest:v7). Tiap laga hanya memakai data SEBELUM laga itu.
 *  A. CSV football-data.co.uk (semua tahun): rating & Pick Terkuat, dinilai di 30% laga terakhir.
 *  B. Prediksi asli situs (public/data/history + data/results.json): rumus lama yang tayang vs mesin v7 pada laga yang sama. */
import fs from 'node:fs';
import { CFG } from './config.ts';
import { scoreMatrix, matrixStats, geoBlend, fitLambdas, MAXG } from './engine.ts';
import { loadFdRows, buildRatings, loadLog, marketLambdas, Ratings } from './ratings.ts';
import { strongPick, strongHit } from '../shared/picks.ts';
import type { Prediction } from '../shared/types.ts';
type T3 = [number, number, number];
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / Math.max(1, x.length), pc = (x: number) => (100 * x).toFixed(1) + '%';
const ll = (p: T3, o: number) => -Math.log(Math.max(p[o], 1e-6)), hit = (p: T3, o: number) => +(p.indexOf(Math.max(...p)) === o), outc = (h: number, a: number) => (h > a ? 0 : h === a ? 1 : 2);
const p3 = (lh: number, la: number): T3 => { const s = matrixStats(scoreMatrix(lh, la)); return [s.ph, s.pd, s.pa]; };
/** Bentuk minimal Prediction untuk strongPick */
function asPred(lh: number, la: number, mk: boolean) {
  const m = scoreMatrix(lh, la), tot = new Array(2 * MAXG + 1).fill(0); m.forEach((r, i) => r.forEach((p, j) => { tot[i + j] += p; })); const ov = (l: number) => tot.reduce((a, p, t) => a + (t > l ? p : 0), 0), q = p3(lh, la);
  return { probs: { home: q[0], draw: q[1], away: q[2] }, ou: [1.5, 2.5, 3.5].map(line => ({ line, over: ov(line), under: 1 - ov(line) })), home: { name: 'K' }, away: { name: 'T' }, market: mk ? {} : undefined } as unknown as Prediction;
}
function strongTable(name: string, mk: boolean, xs: { lh: number; la: number; g: [number, number] }[]) {
  const r = xs.map(x => ({ s: strongPick(asPred(x.lh, x.la, mk)), g: x.g })).filter(x => x.s);
  for (const t of ['S', 'A'] as const) { const y = r.filter(x => x.s!.tier === t), h = y.filter(x => strongHit(x.s!, x.g)).length; if (y.length) console.log(`   Pick Terkuat ${t} ${name}: ${h}/${y.length} benar (${pc(h / Math.max(1, y.length))}), rata-rata peluang ${pc(mean(y.map(x => x.s!.p)))}, dari ${xs.length} laga`); }
}
// ---- A
{ const rows = loadFdRows(CFG.fdCsvDir, new Map(), 0).sort((a, b) => a.t - b.t), R = new Ratings(), ok: any[] = [];
  for (let i = 0; i < rows.length;) { let j = i; while (j < rows.length && rows[j].t === rows[i].t) j++; const d = rows.slice(i, j); i = j;
    for (const m of d) { const q = R.predict(m.lid, m.h, m.a); if (q && q.n >= 20 && m.p) ok.push({ q, m }); } for (const m of d) R.add(m); }
  const te = ok.slice(Math.floor(ok.length * 0.7)), o = (x: any) => outc(x.m.hg, x.m.ag);
  console.log(`A. CSV: ${rows.length} laga, set uji ${te.length}`);
  console.log(`   rating v7 tanpa odds laga itu : log-loss ${mean(te.map(x => ll(p3(x.q.lh, x.q.la), o(x)))).toFixed(4)}, tebakan menang benar ${pc(mean(te.map(x => hit(p3(x.q.lh, x.q.la), o(x)))))}`);
  console.log(`   pasar                         : log-loss ${mean(te.map(x => ll(x.m.p, o(x)))).toFixed(4)}, benar ${pc(mean(te.map(x => hit(x.m.p, o(x)))))}`);
  strongTable('(tanpa odds)', false, te.map(x => ({ ...x.q, g: [x.m.hg, x.m.ag] }))); strongTable('(dengan odds)', true, te.map(x => ({ lh: x.m.ml[0], la: x.m.ml[1], g: [x.m.hg, x.m.ag] }))); }
// ---- B
{ const sc = JSON.parse(fs.readFileSync(CFG.resultsFile, 'utf8')).scores, last = new Map<number, { at: string; p: Prediction }>(), dir = CFG.dataDir + '/history';
  for (const f of fs.readdirSync(dir)) if (/^\d{4}.*\.json$/.test(f)) { const j = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); for (const p of j.matches) { const c = last.get(p.id); if (!c || j.generatedAt >= c.at) last.set(p.id, { at: j.generatedAt, p }); } }
  const S = [...last.values()].map(x => x.p).filter(p => sc[p.id] && p.modelProbs && !p.engine).sort((a, b) => a.timestamp - b.timestamp), book = buildRatings(loadFdRows(), loadLog()), R = new Ratings(), out: any[] = []; let i = 0;
  for (const p of S) {
    const done = (t: number) => t + (t % 864e5 === 0 ? 864e5 : 3 * 36e5) <= p.timestamp * 1000; while (i < book.stream.length && done(book.stream[i].t)) R.add(book.stream[i++]);
    const m: T3 = [p.modelProbs!.home, p.modelProbs!.draw, p.modelProbs!.away], b = fitLambdas(p.xg.home, p.xg.away, { p: m }), q = R.predict(p.league.id, book.key(p.league.id, p.home.id, p.home.name), book.key(p.league.id, p.away.id, p.away.name));
    let lh = b.lh, la = b.la; const n = q?.n ?? 0; if (q && n) { const w = n / (n + CFG.ratingK); lh = Math.exp((1 - w) * Math.log(lh) + w * Math.log(q.lh)); la = Math.exp((1 - w) * Math.log(la) + w * Math.log(q.la)); }
    const mk = p.market; if (mk) { const s = matrixStats(scoreMatrix(lh, la)), W = CFG.marketWeight, f = fitLambdas(lh, la, { p: geoBlend([s.ph, s.pd, s.pa], [mk.home, mk.draw, mk.away], W), o25: mk.over25 === undefined ? undefined : (1 - W) * s.o25 + W * mk.over25 }); lh = f.lh; la = f.la; }
    out.push({ n, mk: !!mk, csv: book.until.has(p.league.id), old: [p.probs.home, p.probs.draw, p.probs.away], oldP: p, lh, la, new: p3(lh, la), g: sc[p.id], o: outc(sc[p.id][0], sc[p.id][1]) });
  }
  const show = (nm: string, X: any[]) => X.length && console.log(`   ${nm.padEnd(38)} ${String(X.length).padStart(5)} laga | menang/seri benar ${pc(mean(X.map(x => hit(x.old, x.o))))} -> ${pc(mean(X.map(x => hit(x.new, x.o))))} | log-loss ${mean(X.map(x => ll(x.old, x.o))).toFixed(4)} -> ${mean(X.map(x => ll(x.new, x.o))).toFixed(4)} | O/U 2.5 benar ${pc(mean(X.map(x => +((x.oldP.ou[1].over >= 0.5) === (x.g[0] + x.g[1] >= 3)))))} -> ${pc(mean(X.map(x => +((matrixStats(scoreMatrix(x.lh, x.la)).o25 >= 0.5) === (x.g[0] + x.g[1] >= 3)))))}`);
  console.log(`\nB. Prediksi asli situs (rumus lama yang tayang -> v7):`);
  show('semua', out); show('ber-odds', out.filter(x => x.mk)); show('tanpa odds', out.filter(x => !x.mk)); show('tanpa odds, rating >= 10 laga', out.filter(x => !x.mk && x.n >= 10)); show('tanpa odds, rating < 10 laga', out.filter(x => !x.mk && x.n < 10));
  strongTable('ber-odds', true, out.filter(x => x.mk)); strongTable('tanpa odds, rating >= 10', false, out.filter(x => !x.mk && x.n >= 10)); strongTable('tanpa odds, rating < 10', false, out.filter(x => !x.mk && x.n < 10));
}
