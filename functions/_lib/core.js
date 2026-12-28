const enc = new TextEncoder();
const dec = new TextDecoder();

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }
  });
export const fail = (msg, status = 400) => json({ error: msg }, status);
export const isEmail = s => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
export const normEmail = s => String(s || '').trim().toLowerCase();

export function b64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const hmacKey = secret =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

export async function hmacHex(msg, secret) {
  const buf = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(msg));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function stripe(env, path, params = null, method = 'POST') {
  const opts = { method, headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY } };
  if (params) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null) body.append(k, String(v));
    opts.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    opts.body = body.toString();
  }
  const res = await fetch('https://api.stripe.com/v1' + path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || ('Stripe ' + res.status));
  return data;
}

export async function verifyWebhook(raw, header, secret, tolerance = 300) {
  if (!header) throw new Error('missing Stripe-Signature');
  let t = null; const sigs = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    if (k === 'v1') sigs.push(v);
  }
  if (!t || !sigs.length) throw new Error('malformed signature header');
  const age = Math.abs(Math.floor(Date.now() / 1000) - parseInt(t, 10));
  if (!Number.isFinite(age) || age > tolerance) throw new Error('timestamp outside tolerance');
  const expected = await hmacHex(t + '.' + raw, secret);
  if (!sigs.some(s => safeEqual(expected, s))) throw new Error('signature mismatch');
  return JSON.parse(raw);
}

const COOKIE = 'ps_sess';

export async function makeSession(email, secret, days = 30) {
  const exp = Date.now() + days * 86400000;
  const payload = b64u(enc.encode(email)) + '.' + exp;
  return payload + '.' + (await hmacHex(payload, secret));
}
export async function readSession(request, secret) {
  const raw = request.headers.get('cookie') || '';
  const m = raw.match(/(?:^|;\s*)ps_sess=([^;]+)/);
  if (!m) return null;
  const p = decodeURIComponent(m[1]).split('.');
  if (p.length !== 3) return null;
  if (!safeEqual(await hmacHex(p[0] + '.' + p[1], secret), p[2])) return null;
  if (Date.now() > Number(p[1])) return null;
  try { return normEmail(dec.decode(unb64u(p[0]))); } catch { return null; }
}
export function sessionCookie(value, request, days = 30) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const max = days ? '; Max-Age=' + days * 86400 : '; Max-Age=0';
  return COOKIE + '=' + value + max + '; Path=/; HttpOnly; SameSite=Lax' + secure;
}

export async function getSub(env, email) {
  const raw = await env.SUBS.get('sub:' + normEmail(email));
  return raw ? JSON.parse(raw) : null;
}
export async function putSub(env, email, rec) {
  await env.SUBS.put('sub:' + normEmail(email), JSON.stringify(rec));
}
export async function linkCustomer(env, cid, email) {
  if (cid) await env.SUBS.put('cust:' + cid, normEmail(email));
}
export async function emailForCustomer(env, cid) {
  if (!cid) return null;
  const hit = await env.SUBS.get('cust:' + cid);
  if (hit) return hit;
  try {
    const c = await stripe(env, '/customers/' + cid, null, 'GET');
    if (c.email) { await linkCustomer(env, cid, c.email); return normEmail(c.email); }
  } catch {}
  return null;
}

const ACTIVE = new Set(['active', 'trialing']);
export const isActive = rec => !!rec && ACTIVE.has(rec.status);

export async function sendMagicLink(a, b, c) {
  let email, link, env;
  if (a && typeof a === 'object') { env = a; email = b; link = c; }
  else { email = a; link = b; env = c; }
  if (!env || typeof env !== 'object') { console.error('sendMagicLink: env was not passed'); return false; }
  if (!email || !link) { console.error('sendMagicLink: email or link missing'); return false; }
  const subject = 'Your PipStatistic sign-in link';
  const text = 'Sign in to PipStatistic:\n\n' + link + '\n\nThe link expires in 15 minutes. If you did not request it, ignore this email.';
  const html = '<div style="font-family:system-ui,sans-serif;max-width:480px">'
    + '<h2 style="font-size:19px;margin:0 0 12px">Sign in to PipStatistic</h2>'
    + '<p style="color:#555;font-size:14px;line-height:1.6">This link signs you in on this device. It expires in 15 minutes.</p>'
    + '<p style="margin:22px 0"><a href="' + link + '" style="background:#2FE38A;color:#04220F;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">Open my workspace</a></p>'
    + '<p style="color:#888;font-size:12px;line-height:1.6">Or paste this into your browser:<br>' + link + '</p>'
    + '<p style="color:#888;font-size:12px">Did not request it? Ignore this email.</p></div>';

  const payload = JSON.stringify({
    to: email,
    replyTo: env.SUPPORT_INBOX || 'hello@pipstatistic.com',
    subject, text, html,
    id: 'login-' + Date.now().toString(36),
    ts: Date.now()
  });
  const headers = {
    'content-type': 'application/json',
    'x-bridge-secret': String(env.BRIDGE_SECRET || '')
  };

  const ownerInbox = String(env.SUPPORT_INBOX || '').toLowerCase();
  const isOwner = !!ownerInbox && String(email).toLowerCase() === ownerInbox;

  if (isOwner && env.MAILER_BRIDGE && typeof env.MAILER_BRIDGE.fetch === 'function') {
    try {
      const r = await env.MAILER_BRIDGE.fetch('https://bridge/send', { method: 'POST', headers, body: payload });
      if (r.ok) return true;
      console.error('magic link bridge failed: ' + r.status + ' ' + await r.text());
    } catch (e) { console.error('magic link bridge error: ' + (e.message || e)); }
  }

  if (isOwner && env.MAIL_BRIDGE_URL) {
    try {
      const r = await fetch(env.MAIL_BRIDGE_URL, { method: 'POST', headers, body: payload });
      if (r.ok) return true;
      console.error('magic link https bridge failed: ' + r.status + ' ' + await r.text());
    } catch (e) { console.error('magic link https error: ' + (e.message || e)); }
  }

  if (env.RESEND_API_KEY) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.MAIL_FROM || 'PipStatistic <hello@pipstatistic.com>',
          to: [email], subject, text, html
        })
      });
      if (r.ok) return true;
      console.error('magic link resend failed: ' + r.status + ' ' + (await r.text()).slice(0, 400));
    } catch (e) { console.error('magic link resend error: ' + (e.message || e)); }
  }

  return false;
}
export const priceId = (env, plan) => plan === 'yearly' ? env.STRIPE_PRICE_YEARLY : env.STRIPE_PRICE_MONTHLY;
export const planName = (id, env) => id === env.STRIPE_PRICE_YEARLY ? 'yearly' : 'monthly';

/* Stripe moved period fields onto subscription items in newer API versions. */
export function periodEndMs(sub) {
  const item = sub?.items?.data?.[0];
  const v = item?.current_period_end ?? sub?.current_period_end ?? null;
  return v ? v * 1000 : null;
}
export function cancelFlag(sub) {
  const item = sub?.items?.data?.[0];
  return !!(item?.cancel_at_period_end ?? sub?.cancel_at_period_end);
}
