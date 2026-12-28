import { json, fail, hmacHex } from '../../_lib/core.js';

export async function onRequestPost({ request, env }) {
  if (!env.ADMIN_TOKEN) return fail('ADMIN_TOKEN is not configured.', 503);
  let b;
  try { b = await request.json(); } catch { return fail('Invalid JSON'); }
  const given = String(b.token || '');
  const want = String(env.ADMIN_TOKEN);
  if (given.length !== want.length) return fail('Wrong token.', 401);
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
  if (diff !== 0) return fail('Wrong token.', 401);

  const exp = Date.now() + 7 * 86400000;
  const sig = await hmacHex('admin.' + exp, want);
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return json({ ok: true }, 200, {
    'Set-Cookie': 'ps_admin=' + exp + '.' + sig + '; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax' + secure
  });
}
