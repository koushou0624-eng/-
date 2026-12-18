// カイタイ事務：Stripe からのお支払いの知らせを受け取る（Supabase Edge Function）
// ・支払いページ（Stripe の Payment Link）で払った → その会社を「支払い中」にする
//   （支払いページのアドレスに ?client_reference_id=会社ID を付けて開くので、どの会社が払ったか分かる）
// ・毎月／毎年の引き落としが済んだ → 「いつまで使えるか」を次の区切り＋3日に延ばす
// ・解約された → 「解約」にする（払った期間の終わりまでは使える）
// 署名（Stripe-Signature）が合わない知らせは無視する
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '';
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const GRACE_DAYS = 3; // 引き落としが少し遅れても止めない日数
const DAY = 86400 * 1000;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function validSignature(body: string, header: string | null) {
  if (!WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2 && p[0] !== 'v1'));
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 600) return false; // 10分より古い知らせは受けない
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
  return sigs.some((s) => {
    if (s.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < s.length; i++) diff |= s.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  });
}

const iso = (ms: number) => new Date(ms).toISOString();
// deno-lint-ignore no-explicit-any
const planOf = (interval: any) => (interval === 'year' ? 'yearly' : interval === 'month' ? 'monthly' : null);

// deno-lint-ignore no-explicit-any
async function handle(ev: any): Promise<{ status: number; note: string }> {
  const o = ev.data && ev.data.object;
  if (ev.type === 'checkout.session.completed') {
    const cid = o.client_reference_id;
    if (!cid || !/^[0-9a-f-]{36}$/.test(cid)) return { status: 200, note: 'no company' };
    const { data: co } = await admin.from('kj_companies').select('id, paid_until').eq('id', cid).maybeSingle();
    if (!co) return { status: 200, note: 'unknown company' };
    // 引き落としの知らせ（invoice.paid）が来るまでの仮の期限：月払いなら35日、年払いなら370日
    const yearly = Number(o.amount_total || 0) >= 20000;
    const until = Math.max(Date.now() + (yearly ? 370 : 35) * DAY, co.paid_until ? Date.parse(co.paid_until) : 0);
    const { error } = await admin.from('kj_companies').update({
      billing_status: 'active', paid_until: iso(until), billing_plan: yearly ? 'yearly' : 'monthly',
      stripe_customer_id: o.customer || null, stripe_subscription_id: o.subscription || null,
    }).eq('id', cid).neq('billing_status', 'free');
    if (error) throw error;
    return { status: 200, note: 'activated' };
  }
  if (ev.type === 'invoice.paid' || ev.type === 'invoice.payment_succeeded') {
    if (!o.customer) return { status: 200, note: 'no customer' };
    const { data: co } = await admin.from('kj_companies').select('id, paid_until').eq('stripe_customer_id', o.customer).maybeSingle();
    // まだ会社と結びついていない（支払い完了の知らせが後から来る）→ Stripe にもう一度送ってもらう
    if (!co) return { status: 409, note: 'customer not linked yet' };
    const lines = (o.lines && o.lines.data) || [];
    const end = Math.max(0, ...lines.map((l: { period?: { end?: number } }) => Number(l.period && l.period.end) || 0)) * 1000;
    if (!end) return { status: 200, note: 'no period' };
    const until = Math.max(end + GRACE_DAYS * DAY, co.paid_until ? Date.parse(co.paid_until) : 0);
    const plan = planOf(lines[0] && lines[0].price && lines[0].price.recurring && lines[0].price.recurring.interval);
    const patch: Record<string, unknown> = { billing_status: 'active', paid_until: iso(until) };
    if (plan) patch.billing_plan = plan;
    if (o.subscription) patch.stripe_subscription_id = o.subscription;
    const { error } = await admin.from('kj_companies').update(patch).eq('id', co.id).neq('billing_status', 'free');
    if (error) throw error;
    return { status: 200, note: 'extended' };
  }
  if (ev.type === 'customer.subscription.deleted') {
    const { error } = await admin.from('kj_companies').update({ billing_status: 'canceled' })
      .eq('stripe_subscription_id', o.id).neq('billing_status', 'free');
    if (error) throw error;
    return { status: 200, note: 'canceled' };
  }
  return { status: 200, note: 'ignored' };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  const body = await req.text();
  if (!(await validSignature(body, req.headers.get('stripe-signature')))) return new Response('bad signature', { status: 400 });
  try {
    const r = await handle(JSON.parse(body));
    return new Response(JSON.stringify({ note: r.note }), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('stripe-webhook failed', e);
    return new Response('error', { status: 500 });
  }
});
