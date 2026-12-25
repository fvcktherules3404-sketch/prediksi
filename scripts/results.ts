import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.ts';
import type { FootballApi } from './footballApi.ts';
import type { Row } from './standings.ts';
import { isSeniorMen } from './filter.ts';
import { isKnockoutRound, legKey, type Leg } from './context.ts';

/** ===== Klasemen buatan sendiri dari hasil pertandingan (fixture berstatus selesai) =====
 * 1 request/hari (fixture kemarin). Disimpan di data/results.json dan di-commit oleh workflow. */
export interface S { p: number; gf: number; ga: number }
export interface TeamRec { name: string; pts: number; all: S; home: S; away: S; form: string }
/** scores: skor 90 menit per fixture id [kandang, tandang] -> bahan evaluate.ts untuk menilai prediksi. */
export interface ResultsFile { version: 1; lastDate: string | null; seenIds: number[]; leagues: Record<string, Record<string, TeamRec>>; scores?: Record<string, [number, number]>;
  /** v5: waktu (detik) beberapa laga terakhir per tim (semua kompetisi) -> jeda antar-laga / kelelahan. */
  recent?: Record<string, number[]>;
  /** v7: laga baru untuk catatan rating (tidak disimpan di berkas ini) */
  fresh?: any[];
  /** v5: leg pertama laga gugur (kunci = liga:musim:babak:idkecil-idbesar) -> agregat di leg kedua. */
  legs?: Record<string, Leg> }

export const emptyResults = (): ResultsFile => ({ version: 1, lastDate: null, seenIds: [], leagues: {}, scores: {} });
export function loadResults(file: string): ResultsFile {
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o?.version === 1 && o.leagues) { o.scores ??= {}; o.recent ??= {}; o.legs ??= {}; return o; } } catch {}
  return emptyResults();
}
export function saveResults(file: string, r: ResultsFile) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file.replace('.json', '.tmp.json');
  const seenIds = r.seenIds.slice(-12000), keep = new Set(seenIds.map(String));
  const scores = Object.fromEntries(Object.entries(r.scores ?? {}).filter(([k]) => keep.has(k)));
  // buang riwayat tim yang laga terakhirnya sudah lama, dan leg pertama yang sudah kedaluwarsa (> 60 hari): file tidak membengkak
  const nowS = Date.now() / 1000, recent = Object.fromEntries(Object.entries(r.recent ?? {}).filter(([, v]) => v.length && nowS - v[v.length - 1] <= CFG.recentMaxAgeDays * 86400));
  const legs = Object.fromEntries(Object.entries(r.legs ?? {}).filter(([, l]) => nowS - l.ts <= 60 * 86400));
  fs.writeFileSync(tmp, JSON.stringify({ ...r, fresh: undefined, seenIds, scores, recent, legs }));
  JSON.parse(fs.readFileSync(tmp, 'utf8')); fs.renameSync(tmp, file);
}

const DONE = new Set(['FT', 'AET', 'PEN']);
const blank = (name: string): TeamRec => ({ name, pts: 0, all: { p: 0, gf: 0, ga: 0 }, home: { p: 0, gf: 0, ga: 0 }, away: { p: 0, gf: 0, ga: 0 }, form: '' });
function apply(t: TeamRec, side: 'home' | 'away', gf: number, ga: number) {
  for (const s of [t.all, t[side]]) { s.p++; s.gf += gf; s.ga += ga; }
  const r = gf > ga ? 'W' : gf === ga ? 'D' : 'L';
  t.pts += r === 'W' ? 3 : r === 'D' ? 1 : 0; t.form = (t.form + r).slice(-5);
}

/** Tambahkan satu fixture selesai. Return false bila dilewati (belum selesai / duplikat / skor kosong). */
export function addFixture(res: ResultsFile, f: any): boolean {
  const id = f?.fixture?.id, hg = f?.goals?.home, ag = f?.goals?.away;
  if (!DONE.has(f?.fixture?.status?.short) || typeof hg !== 'number' || typeof ag !== 'number') return false;
  if (res.seenIds.includes(id)) return false;
  const ts0 = f?.fixture?.timestamp; // v7: laga yang sama dari sumber lain (ID berbeda): tim yang sama tidak mungkin main dua kali dalam 6 jam
  if (typeof ts0 === 'number' && [f.teams.home.id, f.teams.away.id].some(t => (res.recent?.[t] ?? []).some(x => Math.abs(x - ts0) < 6 * 3600))) return false;
  const k = `${f.league.id}:${f.league.season}`, lg = (res.leagues[k] ??= {});
  const H = (lg[f.teams.home.id] ??= blank(f.teams.home.name)), A = (lg[f.teams.away.id] ??= blank(f.teams.away.name));
  apply(H, 'home', hg, ag); apply(A, 'away', ag, hg); res.seenIds.push(id);
  const ts = f?.fixture?.timestamp;
  if (typeof ts === 'number') { // v5: jeda antar-laga (semua kompetisi) dan leg pertama laga gugur
    const rc = (res.recent ??= {});
    for (const tid of [f.teams.home.id, f.teams.away.id]) rc[tid] = [...(rc[tid] ?? []), ts].sort((a, b) => a - b).slice(-CFG.recentKeep);
    if (isKnockoutRound(f.league.round)) { const key = legKey(f.league.id, f.league.season, String(f.league.round), f.teams.home.id, f.teams.away.id); (res.legs ??= {})[key] ??= { h: f.teams.home.id, a: f.teams.away.id, hg, ag, ts }; }
  }
  if (f.no90) return true; // perpanjangan waktu tanpa rincian babak: skor 90 menit tidak diketahui -> tidak dinilai
  (res.fresh ??= []).push(f);
  const ft = f?.score?.fulltime; // hasil 90 menit (prediksi dinilai pada 90 menit, bukan perpanjangan waktu/penalti)
  (res.scores ??= {})[String(id)] = [typeof ft?.home === 'number' ? ft.home : hg, typeof ft?.away === 'number' ? ft.away : ag];
  return true;
}

export function addDays(date: string, n: number) { return new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

/** Ambil hasil untuk tanggal (lastDate+1 .. dateA-1). Berhenti di kegagalan pertama (mis. paket gratis menolak tanggal lampau) tanpa memajukan lastDate. */
export async function collectResults(api: FootballApi, res: ResultsFile, dateA: string) {
  const last = addDays(dateA, -1);
  const earliest = addDays(dateA, -Math.max(1, CFG.resultLookbackDays)); // batas paket API
  let from = res.lastDate ? addDays(res.lastDate, 1) : addDays(dateA, -Math.min(CFG.backfillDays, CFG.resultLookbackDays));
  // Selalu ambil ulang `resultRefetchDays` hari terakhir (aman: duplikat dilewati lewat seenIds). Tanpa ini, satu run lebih awal /
  // laga yang belum selesai saat pengambilan pertama membuat lastDate maju dan hasil hari itu hilang selamanya.
  const refetchFrom = addDays(dateA, -Math.max(1, CFG.resultRefetchDays));
  if (from > refetchFrom) from = refetchFrom;
  if (from < earliest) from = earliest; // tanggal lebih lama ditolak paket gratis -> jangan dicoba
  const out = { added: 0, days: 0, stoppedEarly: false };
  while (from <= last && out.days < CFG.maxResultDaysPerRun) {
    // BUG LAMA: memakai cache fixture tanggal itu (dibuat saat laga masih NS/berjalan, TTL 1 tahun) -> hasil tak pernah terkumpul.
    // Sekarang: filter status selesai + tanpa cache file (persist=false) -> selalu data segar, payload lebih kecil.
    const r = await api.get('fixtures', { date: from, timezone: 'Asia/Jakarta', status: 'FT-AET-PEN' }, 0, false);
    if (!r) { out.stoppedEarly = true; break; }
    const fin = r.data.filter((f: any) => (CFG.allLeagues || CFG.leagues.includes(f.league.id)) && isSeniorMen(f)).sort((a: any, b: any) => a.fixture.timestamp - b.fixture.timestamp);
    for (const f of fin) if (addFixture(res, f)) out.added++;
    res.lastDate = from; out.days++; from = addDays(from, 1);
  }
  return out;
}

/** Ubah catatan tim -> baris berformat klasemen. Peringkat dihitung dari poin, selisih gol, gol. */
export function ownRows(recs: Record<string, TeamRec> | undefined): Map<number, Row> {
  const list = Object.entries(recs ?? {}).map(([id, t]) => ({ id: Number(id), t }));
  list.sort((a, b) => b.t.pts - a.t.pts || (b.t.all.gf - b.t.all.ga) - (a.t.all.gf - a.t.all.ga) || b.t.all.gf - a.t.all.gf);
  const sp = (s: S) => ({ played: s.p, goals: { for: s.gf, against: s.ga } });
  return new Map(list.map(({ id, t }, i) => [id, { team: { id, name: t.name }, rank: i + 1, points: t.pts, form: t.form || null, all: sp(t.all), home: sp(t.home), away: sp(t.away), source: 'own' as const }]));
}
