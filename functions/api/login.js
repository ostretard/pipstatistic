import { json, fail, isEmail, normEmail, getSub, isActive, b64u, sendMagicLink } from '../_lib/core.js';

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return fail('Invalid JSON'); }

  const email = normEmail(body.email);
  if (!isEmail(email)) return fail('Enter a valid email address.');

  const url = new URL(request.url);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const ip = request.headers.get('cf-connecting-ip') || 'local';

  const perEmail = 'rl:login:' + email;
  const usedEmail = parseInt((await env.SUBS.get(perEmail)) || '0', 10);
  if (usedEmail >= 5) return fail('Too many sign-in requests. Try again in 15 minutes.', 429);

  const perIp = 'rl:loginip:' + ip;
  const usedIp = parseInt((await env.SUBS.get(perIp)) || '0', 10);
  if (usedIp >= 15) return fail('Too many sign-in requests from this connection.', 429);

  const rec = await getSub(env, email);
  if (!isActive(rec)) return json({ ok: true, sent: false, reason: 'no_active_subscription' });

  await env.SUBS.put(perEmail, String(usedEmail + 1), { expirationTtl: 900 });
  await env.SUBS.put(perIp, String(usedIp + 1), { expirationTtl: 3600 });

  const token = b64u(crypto.getRandomValues(new Uint8Array(24)));
  await env.SUBS.put('login:' + token, email, { expirationTtl: 900 });

  const origin = isLocal ? url.origin : (env.SITE_URL || url.origin);
  const link = origin + '/api/redeem?token=' + token;

  const sent = await sendMagicLink(env, email, link);

  if (!sent && isLocal) return json({ ok: true, sent: false, devLink: link });
  if (!sent) return json({ ok: true, sent: false, reason: 'delivery_failed' });
  return json({ ok: true, sent: true });
}

export const onRequestGet = () => fail('Method not allowed', 405);
