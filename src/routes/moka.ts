// Moka POS: tarik nota yang berisi item DTF (hanya baca) untuk dicocokkan dengan pembayaran.
// Environment server: MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS (ID outlet dipisah koma). Sama dengan Code.gs.
import { Hono } from 'hono';
import { allow, authn, conflict, HttpError, now, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';

const MOKA_API = 'https://api.mokapos.com';
const LOOKBACK_S = 2 * 86400;

type Line = { item_name?: string; category_name?: string; quantity?: number; net_sales?: number; refunded_quantity?: number };

export function isDtfLine(c: Line) {
  const name = String(c.item_name ?? ''), cat = String(c.category_name ?? '');
  if (/DEFECT|BUNDLING|REJECT/i.test(name + ' ' + cat)) return false;
  return /MAKLON DTF/i.test(cat) || /\bDTF\b/i.test(name);
}

/** Ringkas satu nota Moka: hanya baris DTF. null = nota tanpa item DTF. */
export function mokaNote(p: any, outlet: string) {
  const lines: Line[] = (p.checkouts ?? []).filter(isDtfLine);
  if (!lines.length) return null;
  const items = lines.map((c) => ({ name: c.item_name, qty: Number(c.quantity) || 0, net: Number(c.net_sales) || 0, refunded: Number(c.refunded_quantity) || 0 }));
  return {
    payment_no: String(p.payment_no ?? '').toUpperCase(), outlet_id: String(p.outlet_id ?? ''), outlet,
    created_at: Date.parse(p.created_at) || now(), customer: String(p.customer_name ?? '').slice(0, 150),
    total: Number(p.total_collected) || 0, dtf_total: items.reduce((a, i) => a + i.net, 0),
    items: JSON.stringify(items), refunded: p.is_refunded ? 1 : 0,
  };
}

function config() {
  const token = process.env.MOKA_ACCESS_TOKEN;
  const outlets = String(process.env.MOKA_OUTLET_IDS ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
  return { token, outlets, ok: !!token && outlets.length > 0 };
}

async function mokaGet(token: string, url: string) {
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) throw new HttpError(502, `Moka menolak permintaan (${res.status}). Cek token dan ID outlet.`);
  return (await res.json()) as any;
}

export async function mokaSync(db: Db) {
  const cfg = config();
  if (!cfg.ok) throw conflict('Sambungan Moka belum diatur: isi MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS');
  const t = Math.floor(now() / 1000);
  const last = Number((await db.prepare("SELECT value FROM settings WHERE key = 'moka_synced_at'").first<{ value: string }>())?.value) || 0;
  const since = last ? last - 3600 : t - LOOKBACK_S;
  let added = 0, seen = 0;
  for (const oid of cfg.outlets) {
    let name = '';
    try { name = (await mokaGet(cfg.token!, `${MOKA_API}/v1/outlets/${oid}`)).data?.name ?? ''; } catch { name = ''; }
    let url: string | null = `${MOKA_API}/v2/outlets/${oid}/reports/get_latest_transactions?per_page=100&since=${since}&until=${t}`;
    for (let page = 0; url && page < 30; page++) {
      const data: any = (await mokaGet(cfg.token!, url)).data ?? {};
      for (const p of data.payments ?? []) {
        seen++;
        const v = mokaNote(p, name);
        if (!v || !v.payment_no) continue;
        const r = await db.prepare(
          `INSERT INTO moka_notes (payment_no, outlet_id, outlet, created_at, customer, total, dtf_total, items, refunded, synced_at) VALUES (?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (payment_no) DO UPDATE SET total = excluded.total, dtf_total = excluded.dtf_total, items = excluded.items, refunded = excluded.refunded, customer = excluded.customer, synced_at = excluded.synced_at
           RETURNING (xmax = 0) AS inserted`,
        ).bind(v.payment_no, v.outlet_id, v.outlet, v.created_at, v.customer, v.total, v.dtf_total, v.items, v.refunded, now()).first<{ inserted: boolean }>();
        if (r?.inserted) added++;
      }
      url = data.completed === false && data.next_url ? String(data.next_url).replace(/access_token=[^&]*&?/, '') : null;
    }
  }
  await db.prepare("INSERT INTO settings (key, value) VALUES ('moka_synced_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(t)).run();
  await db.prepare('UPDATE moka_notes n SET payment_id = p.id FROM payments p WHERE p.moka_ref = n.payment_no AND n.payment_id IS NULL').run();
  return { ok: true, added, seen, at: t * 1000 };
}

export async function mokaState(db: Db) {
  const since = now() - 14 * 864e5;
  const rows = (await db.prepare(
    'SELECT n.*, EXISTS (SELECT 1 FROM payments p WHERE p.moka_ref = n.payment_no) AS used FROM moka_notes n WHERE n.created_at >= ? ORDER BY n.created_at DESC',
  ).bind(since).all<any>()).results;
  const synced = Number((await db.prepare("SELECT value FROM settings WHERE key = 'moka_synced_at'").first<{ value: string }>())?.value) || 0;
  return {
    configured: config().ok, synced: synced * 1000,
    notes: rows.map((n) => ({ no: n.payment_no, outlet: n.outlet, at: n.created_at, customer: n.customer, total: n.total, dtf: n.dtf_total, items: JSON.parse(n.items || '[]'), refunded: !!n.refunded, matched: !!n.used })),
  };
}

export const mokaRoutes = new Hono<AppEnv>();
mokaRoutes.use('*', authn);
mokaRoutes.post('/sync', async (c) => {
  await allow(c, ['cs', 'fat', 'spv', 'manager'], 'bayar');
  return c.json(await mokaSync(c.env.DB));
});
