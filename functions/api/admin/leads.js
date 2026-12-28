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
  const one = url.searchParams.get('email');

  if (one) {
    const raw = await env.SUBS.get('lead:' + one.toLowerCase());
    if (!raw) return fail('Lead not found.', 404);
    return json({ ok: true, lead: JSON.parse(raw) });
  }

  const page = await env.SUBS.list({
    prefix: 'lead:',
    limit: 500,
    cursor: url.searchParams.get('cursor') || undefined
  });
  const items = page.keys.map(k => ({ key: k.name, ...(k.metadata || {}) }));
  items.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

  return json({
    ok: true,
    items,
    total: items.length,
    optedIn: items.filter(i => i.optIn).length,
    customers: items.filter(i => i.plan).length,
    cursor: page.list_complete ? null : page.cursor
  });
}

export async function onRequestPost({ request, env }) {
  if (!(await isAdmin(request, env))) return fail('Not authorised.', 401);
  let b;
  try { b = await request.json(); } catch { return fail('Invalid JSON'); }
  if (String(b.action || '') !== 'delete') return fail('Unknown action.');

  const emails = Array.isArray(b.emails) ? b.emails : [];
  let done = 0;
  for (const e of emails.slice(0, 100)) {
    const clean = String(e || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) continue;
    await env.SUBS.delete('lead:' + clean);
    done++;
  }
  return json({ ok: true, done });
}
