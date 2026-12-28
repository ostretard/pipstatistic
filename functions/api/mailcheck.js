import { json, fail, sendMagicLink } from '../_lib/core.js';

export async function onRequestPost({ request, env }) {
  const given = request.headers.get('x-bridge-secret') || '';
  const want = String(env.BRIDGE_SECRET || '');
  if (!want || given.length !== want.length) return fail('Forbidden', 403);
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
  if (diff !== 0) return fail('Forbidden', 403);

  let b;
  try { b = await request.json(); } catch { return fail('Bad JSON'); }
  const to = String(b.to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return fail('Bad to');

  const report = {
    env: {
      RESEND_API_KEY: !!env.RESEND_API_KEY,
      MAIL_FROM: env.MAIL_FROM || null,
      SUPPORT_INBOX: env.SUPPORT_INBOX || null,
      BRIDGE_SECRET: !!env.BRIDGE_SECRET,
      MAILER_BRIDGE: !!env.MAILER_BRIDGE
    },
    directResend: null,
    viaSendMagicLink: null
  };

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'PipStatistic <hello@pipstatistic.com>',
        to: [to],
        subject: 'PipStatistic mailcheck — direct',
        text: 'Direct Resend call from inside the Pages function.'
      })
    });
    report.directResend = { status: r.status, body: (await r.text()).slice(0, 400) };
  } catch (e) {
    report.directResend = { error: String(e.message || e) };
  }

  try {
    report.viaSendMagicLink = await sendMagicLink(to, 'https://pipstatistic.com/api/redeem?token=mailcheck', env);
  } catch (e) {
    report.viaSendMagicLink = 'threw: ' + String(e.message || e);
  }

  return json(report);
}

export const onRequestGet = () => fail('Method not allowed', 405);
