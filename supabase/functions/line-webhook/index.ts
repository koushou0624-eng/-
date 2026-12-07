// カイタイ事務：LINE 公式アカウントに届いたメッセージを受け取る（Supabase Edge Function）
// ・6桁の連携番号 → その LINE アカウントを会社に結びつける
// ・「ヒラヤマ 住吉区 シバ 3t」のような記録 → 現場（案件）にマニフェストを1枚追加して返事をする
// ・「取消」→ 自分が LINE で入れた直前の記録を消す ／「使い方」→ 送り方を返す
// ・「山田 近隣」のあとに写真 → その現場の写真に入れる（写真が先でも、あとから現場名を送れば入る）
import './core.js';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

// deno-lint-ignore no-explicit-any
const K = (globalThis as any).KJCore;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CHANNEL_SECRET = Deno.env.get('LINE_CHANNEL_SECRET') ?? '';
const CHANNEL_TOKEN = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') ?? '';
const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY') ?? ''; // 伝票の写真を読む AI（Google Gemini）
const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash';
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// Edge Function は UTC で動くので、日本時間の「今日」を UTC の値として扱う（core.js と同じ考え方）
const jstNow = () => new Date(Date.now() + 9 * 60 * 60 * 1000);

async function validSignature(body: string, signature: string | null) {
  if (!CHANNEL_SECRET || !signature) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(CHANNEL_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

const sentReplies: string[] = []; // テストで返事の内容を確かめるため、レスポンスにも入れる
async function reply(replyToken: string, text: string) {
  sentReplies.push(text);
  const r = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CHANNEL_TOKEN}` },
    body: JSON.stringify({ replyToken, messages: [{ type: 'text', text: text.slice(0, 4900) }] }),
  });
  if (!r.ok) console.error('reply failed', r.status, await r.text());
}

async function displayName(lineUserId: string) {
  try {
    const r = await fetch(`https://api.line.me/v2/bot/profile/${lineUserId}`, { headers: { Authorization: `Bearer ${CHANNEL_TOKEN}` } });
    if (r.ok) return (await r.json()).displayName as string;
  } catch (_) { /* 名前が取れなくても続ける */ }
  return null;
}

// deno-lint-ignore no-explicit-any
async function companyState(companyId: string): Promise<any> {
  const { data, error } = await admin.from('kj_docs').select('kind,data').eq('company_id', companyId).eq('deleted', false);
  if (error) throw error;
  const state = { settings: {}, cases: [] as unknown[] };
  // deno-lint-ignore no-explicit-any
  (data ?? []).forEach((r: any) => { if (r.kind === 'settings') state.settings = r.data; else state.cases.push(r.data); });
  return state;
}

// deno-lint-ignore no-explicit-any
async function saveCase(companyId: string, c: any) {
  const { error } = await admin.from('kj_docs').update({ data: c }).eq('company_id', companyId).eq('kind', 'case').eq('id', c.id);
  if (error) throw error;
}

// deno-lint-ignore no-explicit-any
async function addRecord(link: any, r: any, state: any) {
  const m = K.manifestFromRecord(r, state, link.line_user_id);
  const c = r.target;
  c.manifests = Array.isArray(c.manifests) ? c.manifests : [];
  c.manifests.push(m);
  await saveCase(link.company_id, c);
  const keep = keepPhoto(link);
  await admin.from('kj_line_users').update({ pending: keep.photo ? keep : null }).eq('line_user_id', link.line_user_id);
  return K.recordReply(r, state);
}

// ---------- 現場の写真 ----------
// 現場名を送ったら、その日のうち（日本時間の夜12時まで）に届いた写真はその現場に入れる。
// 別の現場名を送ったらそちらに切り替わる。処分の記録を送っても切れない。
const photoUntil = () => { const d = new Date(Date.now() + 9 * 3600 * 1000); d.setUTCHours(24, 0, 0, 0); return new Date(Math.max(d.getTime() - 9 * 3600 * 1000, Date.now() + 2 * 3600 * 1000)).toISOString(); };
// deno-lint-ignore no-explicit-any
const keepPhoto = (link: any) => (link.pending && link.pending.photo && Date.parse(link.pending.photo.until) > Date.now() ? { photo: link.pending.photo } : {});
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// LINE から写真を取ってきて、会社の写真置き場に入れ、現場の写真の一覧に足す。足したあとの枚数を返す
// deno-lint-ignore no-explicit-any
async function savePhoto(link: any, caseId: string, cat: string, messageId: string) {
  const img = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, { headers: { Authorization: `Bearer ${CHANNEL_TOKEN}` } });
  if (!img.ok) throw new Error(`LINE画像 ${img.status}`);
  const type = (img.headers.get('content-type') || 'image/jpeg').split(';')[0];
  const ext = type === 'image/png' ? 'png' : 'jpg';
  const id = newId(), path = `${link.company_id}/${caseId}/${id}.${ext}`;
  const { error } = await admin.storage.from('kj-photos').upload(path, new Uint8Array(await img.arrayBuffer()), { contentType: type, upsert: false });
  if (error) throw error;
  const photo = { id, path, cat, at: new Date().toISOString(), by: link.display_name || '', via: 'line', lineBy: link.line_user_id };
  const { data: n, error: e2 } = await admin.rpc('kj_add_photo', { p_company: link.company_id, p_case: caseId, p_photo: photo });
  if (e2) throw e2;
  if (n < 0) { await admin.storage.from('kj-photos').remove([path]); throw new Error('現場が見つかりません'); }
  return n as number;
}
// 現場が決まったとき：待っていた写真を入れて、今日このあとの写真もその現場に入れる
// deno-lint-ignore no-explicit-any
async function setPhotoTarget(link: any, c: any, cat: string) {
  const until = photoUntil();
  await admin.from('kj_line_users').update({ pending: { photo: { caseId: c.id, cat, until } } }).eq('line_user_id', link.line_user_id);
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: waits } = await admin.from('kj_line_photo_wait').select('message_id').eq('line_user_id', link.line_user_id).gte('created_at', since).order('created_at');
  let added = 0, total = 0, failed = 0;
  for (const w of waits ?? []) {
    try { total = await savePhoto(link, c.id, cat, w.message_id); added++; } catch (e) { console.error('photo wait failed', e); failed++; }
  }
  await admin.from('kj_line_photo_wait').delete().eq('line_user_id', link.line_user_id);
  const name = `${K.caseLabel(c)}の${K.photoCatName(cat)}写真`;
  if (added) return `📷 ${name}に ${added}枚 入れました（この現場の写真 全部で${total}枚）。${failed ? `\n${failed}枚は取り込めませんでした。もう一度送ってください。` : ''}\n今日このあと送る写真も、ここに入ります（別の現場名を送ったら切り替わります）。`;
  return `📷 ${name}を受け付けます。\n今日このあと送る写真は、この現場に入ります（別の現場名を送ったら切り替わります）。続けて写真を送ってください。`;
}
// deno-lint-ignore no-explicit-any
function photoAsk(cands: any[], cat: string) {
  if (!cands.length) return 'どの現場の写真か分かりませんでした。現場の名前（施主の名前や住所）も一緒に送ってください。\n例）山田 近隣';
  return `どの現場の${K.photoCatName(cat)}写真ですか？番号で返事してください。\n${cands.map((c, i) => `${i + 1}. ${K.caseLabel(c)}`).join('\n')}`;
}

// deno-lint-ignore no-explicit-any
async function handleText(ev: any) {
  const uid: string = ev.source?.userId;
  const text: string = String(ev.message?.text ?? '').trim();
  const plain = text.normalize('NFKC').replace(/\s+/g, '');
  const { data: link } = await admin.from('kj_line_users').select('*').eq('line_user_id', uid).maybeSingle();

  // 連携番号（6桁）
  const code = plain.match(/^(?:連携)?(\d{6})$/);
  if (code) {
    const { data: row } = await admin.from('kj_line_codes').select('*').eq('code', code[1]).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (!row) return '連携番号が見つからないか、期限（30分）が切れています。カイタイ事務の「⚙ 会社・単価設定」→「LINEで入力」で、新しい番号を出してもらってください。';
    const name = await displayName(uid);
    await admin.from('kj_line_users').upsert({ line_user_id: uid, company_id: row.company_id, user_id: row.user_id, role: row.role, display_name: row.label || name, pending: null, linked_at: new Date().toISOString() });
    await admin.from('kj_line_codes').delete().eq('code', row.code);
    const { data: co } = await admin.from('kj_companies').select('name').eq('id', row.company_id).maybeSingle();
    return `「${co?.name ?? '会社'}」と連携しました。\nここに捨てた記録を送ると、カイタイ事務に自動で入ります。\n\n${K.LINE_HELP}`;
  }

  if (!link) return 'このLINEはまだ会社と連携していません。\n会社の代表の人から「連携番号（6桁）」をもらって、ここに送ってください。';
  if (/^(使い方|使いかた|ヘルプ|help|\?|？)$/i.test(plain)) return K.LINE_HELP;

  const state = await companyState(link.company_id);

  // 取消：自分が LINE で入れた記録のうち、いちばん新しいもの（24時間以内）を消す
  if (/^(取消|取り消し|取りけし|とりけし|キャンセル)$/.test(plain)) {
    // deno-lint-ignore no-explicit-any
    let last: any = null;
    // deno-lint-ignore no-explicit-any
    state.cases.forEach((c: any) => (c.manifests || []).forEach((m: any) => {
      if (m.lineBy === uid && m.lineAt && Date.now() - Date.parse(m.lineAt) < 24 * 3600 * 1000 && (!last || m.lineAt > last.m.lineAt)) last = { c, m };
    }));
    if (!last) return '取り消せる記録がありません（LINEで送った24時間以内の記録だけ取り消せます）。';
    // deno-lint-ignore no-explicit-any
    last.c.manifests = last.c.manifests.filter((m: any) => m.id !== last.m.id);
    await saveCase(link.company_id, last.c);
    const w = K.WT[last.m.type];
    return `取り消しました：${K.caseLabel(last.c)} ${w ? w.name : ''} ${last.m.qty}t（${last.m.disposer || '処分場未入力'}）`;
  }

  // 写真を入れる現場：「どの現場の写真ですか？」への番号の返事
  const pick = plain.match(/^(\d{1,2})$/);
  if (pick && link.pending && link.pending.photoPick) {
    // deno-lint-ignore no-explicit-any
    const target = state.cases.find((c: any) => c.id === link.pending.photoPick.candidates[Number(pick[1]) - 1]);
    if (!target) return '番号が見つかりませんでした。もう一度、現場の名前を送ってください。例）山田 近隣';
    return await setPhotoTarget(link, target, link.pending.photoPick.cat);
  }
  // 「山田 近隣」「写真 住吉」→ この現場の写真を受け付ける
  const ph = K.parsePhotoText(text, state, jstNow());
  if (ph) {
    if (ph.target) return await setPhotoTarget(link, ph.target, ph.cat);
    // deno-lint-ignore no-explicit-any
    const cands = (ph.candidates || []).slice(0, 9);
    // deno-lint-ignore no-explicit-any
    await admin.from('kj_line_users').update({ pending: { photoPick: { cat: ph.cat, candidates: cands.map((c: any) => c.id) } } }).eq('line_user_id', uid);
    return photoAsk(cands, ph.cat);
  }
  // 写真が先に届いていて、現場名だけ送られてきた（「山田」）
  const { count: waiting } = await admin.from('kj_line_photo_wait').select('message_id', { count: 'exact', head: true }).eq('line_user_id', uid);
  if (waiting) {
    const r0 = K.parseRecord(text, state, jstNow());
    if (r0.missing.includes('type') && r0.missing.includes('qty')) {
      if (r0.target) return await setPhotoTarget(link, r0.target, K.photoCatOf(text));
      const cands = (r0.candidates || []).slice(0, 9);
      // deno-lint-ignore no-explicit-any
      await admin.from('kj_line_users').update({ pending: { photoPick: { cat: K.photoCatOf(text), candidates: cands.map((c: any) => c.id) } } }).eq('line_user_id', uid);
      return photoAsk(cands, K.photoCatOf(text));
    }
  }

  // 「どの現場ですか？」への番号の返事
  if (pick && link.pending && Array.isArray(link.pending.candidates)) {
    const id = link.pending.candidates[Number(pick[1]) - 1];
    // deno-lint-ignore no-explicit-any
    const target = state.cases.find((c: any) => c.id === id);
    if (!target) return '番号が見つかりませんでした。もう一度、記録を全部まとめて送ってください。';
    return await addRecord(link, { ...link.pending.record, target }, state);
  }

  // 前に足りない項目があった記録の続き（例：「シバ」だけ返ってきた）
  // ただし、送られた1行だけで記録が完成するなら、そちらを使う（新しい記録を送り直した場合）
  const alone = K.parseRecord(text, state, jstNow());
  const complete = !alone.missing.includes('type') && !alone.missing.includes('qty');
  const merged = !complete && link.pending && link.pending.text && !link.pending.candidates ? `${link.pending.text} ${text}` : text;
  return await recordFromText(link, merged, state, '');
}

// 1行の記録を読み取って登録する（文章でも、伝票の写真から作った1行でも同じ）
// deno-lint-ignore no-explicit-any
async function recordFromText(link: any, text: string, state: any, prefix: string) {
  const uid = link.line_user_id;
  const r = K.parseRecord(text, state, jstNow());
  if (r.missing.includes('type') || r.missing.includes('qty')) {
    await admin.from('kj_line_users').update({ pending: { text, ...keepPhoto(link) } }).eq('line_user_id', uid);
    const ask = [r.missing.includes('type') && 'ゴミの種類（例：シバ、ガラ、ミンチ）', r.missing.includes('qty') && '重さ（例：3t、3000kg）'].filter(Boolean).join('と');
    return `${prefix}${ask}が分かりませんでした。${ask}だけ送ってください。\n（全部やり直すときは「取消」ではなく、もう一度まとめて送ってください）`;
  }
  if (!r.target) {
    // deno-lint-ignore no-explicit-any
    const candidates = (r.candidates || []).slice(0, 9).map((c: any) => c.id);
    await admin.from('kj_line_users').update({ pending: { record: { ...r, target: null, candidates: null }, candidates, ...keepPhoto(link) } }).eq('line_user_id', uid);
    return prefix + K.askReply(r);
  }
  return prefix + await addRecord(link, r, state);
}

// ---------- 伝票の写真 ----------
function toBase64(buf: Uint8Array) {
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
// deno-lint-ignore no-explicit-any
async function readTicket(messageId: string): Promise<any> {
  const img = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, { headers: { Authorization: `Bearer ${CHANNEL_TOKEN}` } });
  if (!img.ok) throw new Error(`LINE画像 ${img.status}`);
  const mime = img.headers.get('content-type') || 'image/jpeg';
  const data = toBase64(new Uint8Array(await img.arrayBuffer()));
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data } }, { text: K.TICKET_PROMPT }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  });
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const out = await r.json();
  const txt = out?.candidates?.[0]?.content?.parts?.map((x: { text?: string }) => x.text || '').join('') || '';
  const m = txt.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : null;
}
// deno-lint-ignore no-explicit-any
async function handleImage(ev: any) {
  const uid: string = ev.source?.userId;
  const { data: link } = await admin.from('kj_line_users').select('*').eq('line_user_id', uid).maybeSingle();
  if (!link) return 'このLINEはまだ会社と連携していません。\n会社の代表の人から「連携番号（6桁）」をもらって、ここに送ってください。';
  // 何枚かまとめて送られたときは、最後の1枚のときだけ返事をする
  const set = ev.message?.imageSet, last = !set || !set.total || set.index === set.total;
  const ph = link.pending && link.pending.photo;
  if (ph && Date.parse(ph.until) > Date.now()) {
    const n = await savePhoto(link, ph.caseId, ph.cat, ev.message.id);
    if (!last) return '';
    const state = await companyState(link.company_id);
    // deno-lint-ignore no-explicit-any
    const c = state.cases.find((x: any) => x.id === ph.caseId);
    return `📷 ${c ? K.caseLabel(c) : '現場'}の${K.photoCatName(ph.cat)}写真に入れました（この現場の写真 全部で${n}枚）。`;
  }
  if (!GEMINI_KEY) {
    // 現場がまだ決まっていない写真：いったん預かって、現場名を聞く
    await admin.from('kj_line_photo_wait').upsert({ line_user_id: uid, message_id: ev.message.id });
    if (!last) return '';
    return '📷 写真を預かりました。どの現場の写真ですか？\n現場の名前と、写真の種類を送ってください。\n例）山田 近隣 ／ 住吉 範囲 ／ 佐藤 着工前\n（先に「山田 近隣」と送ってから写真を送っても入ります）';
  }
  if (!GEMINI_KEY) return '伝票の写真の読み取りは、まだ準備中です。「処分場 現場 種類 重さ」を文字で送ってください。\n例）ヒラヤマ 伏見 シバ 3t';
  const t = await readTicket(ev.message.id);
  if (!t || t.not_ticket) return '伝票の写真として読み取れませんでした。伝票全体が写るように撮り直すか、文字で送ってください。\n例）ヒラヤマ 伏見 シバ 3t';
  const line = K.ticketToText(t);
  const read = [t.date && `日付 ${t.date}`, t.disposer && `処分場 ${t.disposer}`, t.site && `現場 ${t.site}`, t.waste && `品名 ${t.waste}`,
    (t.net_t || t.net_kg) && `正味 ${t.net_t ? t.net_t + 't' : t.net_kg + 'kg'}`].filter(Boolean).join('・');
  const state = await companyState(link.company_id);
  return await recordFromText(link, line, state, `📷 伝票から読み取りました\n（${read || '読み取れた項目なし'}）\n\n`);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  const body = await req.text();
  if (!(await validSignature(body, req.headers.get('x-line-signature')))) return new Response('bad signature', { status: 401 });
  sentReplies.length = 0;
  let events = [];
  try { events = JSON.parse(body).events ?? []; } catch (_) { return new Response('bad body', { status: 400 }); }
  for (const ev of events) {
    try {
      if (ev.type === 'follow') {
        await reply(ev.replyToken, '友だち追加ありがとうございます。カイタイ事務の公式アカウントです。\n会社の代表の人からもらった「連携番号（6桁）」を、ここに送ってください。');
      } else if (ev.type === 'message' && ev.message?.type === 'text') {
        const text = await handleText(ev);
        if (text) await reply(ev.replyToken, text);
      } else if (ev.type === 'message' && ev.message?.type === 'image') {
        const t = await handleImage(ev);
        if (t) await reply(ev.replyToken, t);
      }
    } catch (e) {
      console.error('event failed', e);
      if (ev.replyToken) await reply(ev.replyToken, 'うまく登録できませんでした。少し時間をおいて、もう一度送ってください。');
    }
  }
  return new Response(JSON.stringify({ ok: true, replies: sentReplies }), { headers: { 'Content-Type': 'application/json' } });
});
