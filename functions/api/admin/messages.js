import { json, fail, hmacHex } from '../../_lib/core.js';

async function isAdmin(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const raw = request.headers.get('cookie') || '';
  const m = raw.match(/(?:^|;\s*)ps_admin=([^;]+)/);
  if (!m) return false;
  const parts = decodeURIComponent(m[1]).split('.');
  if (parts.length !== 2) return false;
  const [exp, sig] = parts;
  if (!exp || !sig || Date.now() > Number(exp)) return false;
  const want = await hmacHex('admin.' + exp, env.ADMIN_TOKEN);
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

export async function onRequestGet({ request, env }) {
  if (!(await isAdmin(request, env))) return fail('Not authorised.', 401);
  const url = new URL(request.url);
  const one = url.searchParams.get('key');

  if (one) {
    if (!one.startsWith('msg:')) return fail('Bad key', 400);
    const raw = await env.SUBS.get(one);
    if (!raw) return fail('Message not found.', 404);
    return json({ ok: true, message: JSON.parse(raw) });
  }

  const cursor = url.searchParams.get('cursor') || undefined;
  const page = await env.SUBS.list({ prefix: 'msg:', limit: 200, cursor });
  const items = page.keys.map(k => ({ key: k.name, ...(k.metadata || {}) }));
  const counts = { all: items.length, new: 0, read: 0, archived: 0 };
  items.forEach(i => { counts[i.status] = (counts[i.status] || 0) + 1; });

  return json({
    ok: true,
    items,
    counts,
    cursor: page.list_complete ? null : page.cursor,
    delivery: {
      stored: true,
      transport: env.MAILER ? 'cloudflare' : (env.RESEND_API_KEY ? 'resend' : 'none'),
      forwarding: !!(env.MAILER || env.RESEND_API_KEY),
      inbox: env.SUPPORT_INBOX || 'pipstatistic@gmail.com'
    }
  });
}

export async function onRequestPost({ request, env }) {
  if (!(await isAdmin(request, env))) return fail('Not authorised.', 401);
  let b;
  try { b = await request.json(); } catch { return fail('Invalid JSON'); }

  const keys = Array.isArray(b.keys) ? b.keys.filter(k => typeof k === 'string' && k.startsWith('msg:')) : [];
  if (!keys.length) return fail('No messages selected.');
  const action = String(b.action || '');
  if (!['read', 'unread', 'archive', 'restore', 'delete'].includes(action)) return fail('Unknown action.');

  let done = 0;
  for (const key of keys.slice(0, 50)) {
    if (action === 'delete') { await env.SUBS.delete(key); done++; continue; }
    const raw = await env.SUBS.get(key);
    if (!raw) continue;
    const rec = JSON.parse(raw);
    rec.status = action === 'read' ? 'read'
      : action === 'unread' ? 'new'
      : action === 'archive' ? 'archived'
      : 'read';
    rec.updatedAt = Date.now();
    await env.SUBS.put(key, JSON.stringify(rec), {
      metadata: {
        id: rec.id, email: rec.email, topic: rec.topic, status: rec.status,
        createdAt: rec.createdAt, preview: String(rec.message || '').slice(0, 180),
        forwarded: !!rec.forwarded, plan: rec.plan
      }
    });
    done++;
  }
  return json({ ok: true, done });
}
