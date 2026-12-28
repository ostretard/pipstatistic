import { json, fail, readSession, getSub, normEmail } from '../_lib/core.js';

const TOPICS = new Set(['billing', 'refund', 'parsing', 'bug', 'feature', 'access', 'other']);
const LABEL = {
  billing: 'Billing & charges', refund: 'Refund request', parsing: 'Parsing accuracy',
  bug: 'Bug report', feature: 'Feature request', access: 'Account access', other: 'Something else'
};

function rand(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}

export async function onRequestPost({ request, env }) {
  let b;
  try { b = await request.json(); } catch { return fail('Invalid JSON'); }

  /* honeypot — silently accept so bots do not retry */
  if (b.website) return json({ ok: true, id: 'ps-ignored', forwarded: false });

  const topic = TOPICS.has(b.topic) ? b.topic : 'other';
  const message = String(b.message || '').trim();
  if (message.length < 10) return fail('Tell us a bit more — at least 10 characters.');
  if (message.length > 5000) return fail('Message is too long. 5000 characters max.');

  const sessionEmail = await readSession(request, env.SESSION_SECRET);
  const email = sessionEmail ? normEmail(sessionEmail) : null;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';

  const rlKey = 'rl:support:' + (email || ip);
  const used = parseInt((await env.SUBS.get(rlKey)) || '0', 10);
  if (used >= 5) return fail('Too many messages from this account. Try again in an hour.', 429);
  await env.SUBS.put(rlKey, String(used + 1), { expirationTtl: 3600 });

  const sub = email ? await getSub(env, email) : null;
  const ts = Date.now();
  const suffix = rand(3);
  const id = 'ps-' + ts.toString(36) + '-' + suffix;
  const key = 'msg:' + String(9999999999999 - ts).padStart(13, '0') + ':' + suffix;

  const rec = {
    id, key, email, topic, message,
    page: String(b.page || '').slice(0, 300),
    viewport: String(b.viewport || '').slice(0, 40),
    ua: String(b.ua || request.headers.get('user-agent') || '').slice(0, 300),
    plan: sub?.plan || null,
    subStatus: sub?.status || null,
    customerId: sub?.customerId || null,
    status: 'new',
    createdAt: ts,
    forwarded: false
  };

  if (env.RESEND_API_KEY && env.SUPPORT_INBOX) {
    try {
      const body = [
        'Ticket: ' + id,
        'Topic: ' + LABEL[topic],
        'From: ' + (email || 'anonymous — no reply address'),
        'Plan: ' + (rec.plan || 'none') + '  Status: ' + (rec.subStatus || 'none'),
        'Page: ' + (rec.page || '—'),
        'Viewport: ' + (rec.viewport || '—'),
        '',
        message
      ].join('\n');
      const payload = {
        from: env.MAIL_FROM || 'PipStatistic <hello@pipstatistic.com>',
        to: [env.SUPPORT_INBOX],
        subject: '[PipStatistic] ' + LABEL[topic] + ' — ' + id,
        text: body
      };
      if (email) payload.reply_to = email;
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      rec.forwarded = r.ok;
    } catch { rec.forwarded = false; }
  }

  await env.SUBS.put(key, JSON.stringify(rec), {
    metadata: {
      id, email, topic, status: 'new', createdAt: ts,
      preview: message.slice(0, 180), forwarded: rec.forwarded, plan: rec.plan
    }
  });

  return json({ ok: true, id, forwarded: rec.forwarded, replyTo: email });
}

export const onRequestGet = () => fail('Method not allowed', 405);
