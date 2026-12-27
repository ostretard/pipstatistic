import { json, fail, isEmail, normEmail, getSub, isActive, b64u, sendMagicLink } from '../_lib/core.js';

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return fail('Invalid JSON'); }
  const email = normEmail(body.email);
  if (!isEmail(email)) return fail('Enter a valid email address.');
  const rec = await getSub(env, email);
  if (!isActive(rec)) return json({ ok: true, sent: false, reason: 'no_active_subscription' });
  const token = b64u(crypto.getRandomValues(new Uint8Array(24)));
  await env.SUBS.put('login:' + token, email, { expirationTtl: 900 });
  const origin = env.SITE_URL || new URL(request.url).origin;
  const link = origin + '/api/redeem?token=' + token;
  const sent = await sendMagicLink(env, email, link);
  const testMode = String(env.STRIPE_SECRET_KEY || '').includes('_test_');
  if (!sent && testMode) return json({ ok: true, sent: false, devLink: link });
  return json({ ok: true, sent });
}
