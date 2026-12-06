// send-alerts: emails the daily stock summary (out, low, expired, expiring) through Brevo.
//
// Two ways in:
//   1. The daily schedule (pg_cron) sends the header x-cron-secret. Every business is checked and each person
//      who has alerts turned on gets an email, but only when something needs attention.
//   2. The owner's "Send test email" button sends { action: 'test' } with their login. Only that owner gets the
//      email, and it is sent even when everything is fine.
//
// Secrets to add in Supabase (Edge Functions -> Secrets): BREVO_API_KEY and ALERT_FROM_EMAIL
// (a sender you verified in Brevo). ALERT_FROM_NAME is optional.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Problem extends Error { constructor(message: string, public status = 400) { super(message); } }

const url = Deno.env.get('SUPABASE_URL')!;
const secretKey = (() => {
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default; } catch { return undefined; }
})() || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (n: number) => String(Math.round(n * 1000) / 1000);

// Today's date in the business's time zone, as YYYY-MM-DD.
const todayIn = (zone: string) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
};
const dayNumber = (iso: string) => Math.round(Date.parse(iso + 'T00:00:00Z') / 864e5);

type Item = { name: string; unit: string; stock: number; reorder_level: number; expiry: string | null };
type Group = { title: string; lines: string[] };

// Same rules as the app: out = 0 or less, low = at or under the reorder level, expiring = within 3 days.
function groups(items: Item[], today: string): Group[] {
  const out: string[] = [], low: string[] = [], expired: string[] = [], expiring: string[] = [];
  for (const i of items) {
    const stock = Number(i.stock), reorder = Number(i.reorder_level);
    if (stock <= 0) out.push(i.name);
    else if (stock <= reorder) low.push(`${i.name}: ${num(stock)} ${i.unit} left (reorder level ${num(reorder)})`);
    if (i.expiry) {
      const left = dayNumber(i.expiry) - dayNumber(today);
      const [y, m, d] = i.expiry.split('-').map(Number);
      const on = `${d} ${MONTHS[m - 1]} ${y}`;
      if (left < 0) expired.push(`${i.name}: expired on ${on}`);
      else if (left <= 3) expiring.push(`${i.name}: ${left === 0 ? 'expires today' : `expires in ${left} day${left === 1 ? '' : 's'}`} (${on})`);
    }
  }
  return [
    { title: 'Out of stock', lines: out }, { title: 'Low stock', lines: low },
    { title: 'Expired', lines: expired }, { title: 'Expiring soon', lines: expiring },
  ].filter(g => g.lines.length);
}

function message(business: string, name: string, list: Group[], today: string) {
  const total = list.reduce((n, g) => n + g.lines.length, 0);
  const [y, m, d] = today.split('-').map(Number);
  const when = `${d} ${MONTHS[m - 1]} ${y}`;
  const first = name.split(/\s+/)[0] || 'there';
  const subject = total ? `${business}: ${total} item alert${total === 1 ? '' : 's'} for ${when}` : `${business}: stock check for ${when}`;
  const text = [`Hi ${first},`, '', total ? `Here is what needs attention at ${business} today (${when}):` : `Everything is in order at ${business} today (${when}).`, '',
    ...list.flatMap(g => [`${g.title.toUpperCase()}`, ...g.lines.map(l => `- ${l}`), '']), 'AE Inventory'].join('\n');
  const tone: Record<string, [string, string]> = {   // title -> [colour, soft background]
    'Out of stock': ['#c62828', '#fdecea'], 'Low stock': ['#d27d2d', '#fcf1e4'],
    'Expired': ['#8e1b1b', '#f8e3e3'], 'Expiring soon': ['#b8860b', '#fdf6dc'],
  };
  const box = (g: Group) => {
    const [color, tint] = tone[g.title] || ['#d27d2d', '#fcf1e4'];
    return `<div style="margin:0 0 14px;padding:14px 16px;background:${tint};border:1px solid ${color}33;border-left:5px solid ${color};border-radius:12px">
      <div style="font-size:15px;font-weight:bold;color:${color};margin:0 0 6px">${esc(g.title)} <span style="display:inline-block;margin-left:6px;padding:1px 9px;background:${color};color:#fff;border-radius:10px;font-size:12px">${g.lines.length}</span></div>
      <ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.5;color:#333">${g.lines.map(l => `<li style="margin:3px 0">${esc(l)}</li>`).join('')}</ul></div>`;
  };
  const html = `<div style="background:#eeeeee;padding:28px 12px;font-family:Roboto,Arial,sans-serif">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e3d2bf;border-radius:18px;box-shadow:0 6px 18px rgba(0,0,0,0.18);overflow:hidden;color:#222">
      <div style="background:#d27d2d;padding:22px 26px;color:#ffffff">
        <div style="font-size:22px;font-weight:bold;line-height:1.25">${esc(business)}</div>
        <div style="font-size:13px;margin-top:4px;opacity:0.9">${total ? 'Daily stock alert' : 'Stock check'} &middot; ${esc(when)}</div>
      </div>
      <div style="padding:24px 26px 8px">
        <p style="margin:0 0 6px;font-size:16px">Hi ${esc(first)},</p>
        <p style="margin:0 0 20px;font-size:14px;color:#555">${total ? 'Here is what needs attention today:' : 'Everything is in order today. Nothing needs attention.'}</p>
        ${list.map(box).join('')}
      </div>
      <div style="padding:14px 26px 20px;border-top:1px solid #eee;text-align:center;color:#8a8a8a;font-size:12px;line-height:1.5">
        Sent by AE Inventory<br>The owner can change who gets these emails on the Employees screen.
      </div>
    </div></div>`;
  return { subject, text, html };
}

async function send(to: { email: string; name: string }, mail: { subject: string; text: string; html: string }) {
  const key = Deno.env.get('BREVO_API_KEY'), from = Deno.env.get('ALERT_FROM_EMAIL');
  if (!key || !from) throw new Problem('Email is not set up yet. Add BREVO_API_KEY and ALERT_FROM_EMAIL in Supabase.', 503);
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: from, name: Deno.env.get('ALERT_FROM_NAME') || 'AE Inventory' },
      to: [{ email: to.email, name: to.name }], subject: mail.subject, htmlContent: mail.html, textContent: mail.text,
    }),
  });
  if (!res.ok) {
    console.error('Brevo', res.status, await res.text());
    throw new Problem(res.status === 401 ? 'Brevo rejected the API key.' : 'Brevo could not send the email.', 502);
  }
}

// People of one business who should get the email.
async function recipients(businessId: string, only?: string) {
  let q = admin.from('profiles').select('id, full_name').eq('business_id', businessId).eq('active', true);
  q = only ? q.eq('id', only) : q.eq('email_alerts', true);
  const { data, error } = await q;
  if (error) throw error;
  const out = [];
  for (const p of data) {
    const { data: u } = await admin.auth.admin.getUserById(p.id);
    if (u?.user?.email) out.push({ email: u.user.email, name: p.full_name as string });
  }
  return out;
}

async function runBusiness(b: { id: string; name: string; time_zone: string }, only?: string) {
  const { data: items, error } = await admin.from('items').select('name, unit, stock, reorder_level, expiry').eq('business_id', b.id);
  if (error) throw error;
  const today = todayIn(b.time_zone), list = groups(items as Item[], today);
  if (!list.length && !only) return 0;   // nothing to report, so the daily run stays quiet
  let sent = 0;
  for (const to of await recipients(b.id, only)) { await send(to, message(b.name, to.name, list, today)); sent++; }
  return sent;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  try {
    const cron = req.headers.get('x-cron-secret');
    if (cron) {
      const { data: ok } = await admin.rpc('check_cron_secret', { p_secret: cron });
      if (ok !== true) throw new Problem('Not allowed.', 403);
      const { data: businesses, error } = await admin.from('businesses').select('id, name, time_zone');
      if (error) throw error;
      let sent = 0; const failed: string[] = [];
      for (const b of businesses) {
        try { sent += await runBusiness(b); } catch (e) { console.error(b.id, e); failed.push(b.name); }
      }
      return reply({ sent, failed });
    }

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } };
    if (!auth.user) throw new Problem('Please log in again.', 401);
    const { data: me } = await admin.from('profiles').select('id, business_id, role, active').eq('id', auth.user.id).maybeSingle();
    if (!me || !me.active || me.role !== 'owner') throw new Problem('Only the owner can send a test email.', 403);
    const body = await req.json().catch(() => ({}));
    if (body.action !== 'test') throw new Problem('Unknown action.');
    const { data: b } = await admin.from('businesses').select('id, name, time_zone').eq('id', me.business_id).single();
    const sent = await runBusiness(b!, me.id);
    return reply({ sent, to: auth.user.email });
  } catch (error) {
    if (error instanceof Problem) return reply({ error: error.message }, error.status);
    console.error(error);
    return reply({ error: 'Something went wrong. Please try again.' }, 500);
  }
});
