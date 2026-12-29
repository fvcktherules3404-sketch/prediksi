import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.ts';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
let resolved: string | null = null;

/** Hitungan panggilan untuk halaman Pemakaian Kuota di admin. Hari = waktu Pasifik, sama dengan jam reset jatah Gemini. */
export const hariPasifik = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
const hitung: Record<string, { n: number; gagal: number }> = {};
function catat(ok: boolean) { const h = (hitung[hariPasifik()] ??= { n: 0, gagal: 0 }); h.n++; if (!ok) h.gagal++; }
/** Tambahkan hitungan run ini ke berkas (hanya hari terakhir yang disimpan). Dipanggil sekali di akhir run.ts, bukan dari tes. */
export function simpanPemakaianGemini(file: string, now = Date.now()) {
  const date = hariPasifik(now), b = hitung[date] ?? { n: 0, gagal: 0 };
  let lama = { n: 0, gagal: 0 };
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o.date === date) lama = { n: Number(o.n) || 0, gagal: Number(o.gagal) || 0 }; } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ date, n: lama.n + b.n, gagal: lama.gagal + b.gagal, waktu: now }));
  for (const k of Object.keys(hitung)) delete hitung[k];
}

/** Daftar model yang mendukung generateContent untuk API key ini. */
async function listModels(key: string): Promise<string[]> {
  try {
    const r = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    if (!r.ok) return [];
    const j: any = await r.json();
    return (j.models ?? []).filter((m: any) => m.supportedGenerationMethods?.includes('generateContent')).map((m: any) => String(m.name).replace(/^models\//, ''));
  } catch { return []; }
}

/** Pilih model Flash yang tersedia. Prioritaskan versi LITE agar mendapat limit 15 RPM. Urutan: lite > versi tertinggi non-preview > preview. */
export function pickModel(names: string[]): string | null {
  const bad = /(image|tts|live|audio|robotics|embedding|computer|native|learnlm|gemma|imagen|veo|exp)/;
  const flash = names.filter(n => /flash/.test(n) && !bad.test(n));
  if (!flash.length) return names.find(n => /gemini/.test(n) && !bad.test(n)) ?? null;
  
  // Penilaian: Versi lebih tinggi dapat skor besar, preview dikurangi 30, versi LITE ditambah 50 (Diprioritaskan)
  const ver = (n: string) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? 0);
  const score = (n: string) => ver(n) * 100 - (/preview/.test(n) ? 30 : 0) + (/lite/.test(n) ? 50 : 0);
  
  return [...flash].sort((a, b) => score(b) - score(a))[0];
}

/** Panggil generateContent. Jika model 404 (dipensiunkan/salah nama) -> cari model yang tersedia di ListModels lalu ulangi. Jika 429 (limit) tunggu 20 detik. */
export async function geminiGenerate(key: string, body: unknown, preferred = CFG.geminiModel): Promise<{ json: any; model: string }> {
  let model = resolved ?? preferred, triedDiscover = false;
  
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${BASE}/models/${model}:generateContent`, {
      method: 'POST', 
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, 
      body: JSON.stringify(body),
    }).catch(e => { catat(false); throw e; });
    catat(res.ok);
    
    if (res.ok) { 
      resolved = model; 
      return { json: await res.json(), model }; 
    }
    
    const txt = (await res.text().catch(() => '')).slice(0, 300);
    
    // Jika Model tidak ditemukan (404/400)
    if ((res.status === 404 || (res.status === 400 && /not found|not supported/i.test(txt))) && !triedDiscover) {
      triedDiscover = true;
      const alt = pickModel(await listModels(key));
      console.warn(`[gemini] model "${model}" tidak tersedia (HTTP ${res.status}). Mengganti ke: ${alt ?? 'tidak ada'}`);
      if (alt && alt !== model) { 
        model = alt; 
        continue; 
      }
    }
    
    // Jika Limit/RPM habis (429) atau server sibuk (503), tunggu 20 detik
    if ((res.status === 503 || res.status === 429) && attempt < 3) { 
      console.warn(`[gemini] Limit API tercapai (HTTP ${res.status}). Menunggu 20 detik sebelum mencoba lagi (Percobaan ke-${attempt + 1})...`);
      await new Promise(r => setTimeout(r, 20000)); 
      continue; 
    }
    
    throw new Error(`HTTP ${res.status} (${model}): ${txt}`);
  }
  throw new Error('Gemini: gagal setelah beberapa percobaan');
}
