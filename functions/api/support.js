import { json, fail, isEmail, normEmail, readSession, getSub } from '../_lib/core.js';

const TOPICS = new Set(['billing', 'refund', 'parsing', 'bug', 'feature', 'access', 'other']);
const LABEL = {
  billing: 'Billing & charges', refund: 'Refund request', parsing: 'Parsing accuracy',
  bug: 'Bug report', feature: 'Feature request', access: 'Account access', other: 'Something else'
};
const DEFAULT_INBOX = 'pipstatistic@gmail.com';
const DEFAULT_FROM = 'PipStatistic <hello@pipstatistic.com>';
const POLICY_VERSION = '2026-12-28';

function rand(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function h(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hdr(s) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim(); }
function bareAddr(s) {
  const m = String(s || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(s || '')).trim();
}
function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/(.{76})/g, '$1\r\n');
}
function mime(o) {
  const b = 'ps_' + rand(8);
  return [
    'From: ' + hdr(o.from),
    'To: ' + hdr(o.to),
    'Reply-To: ' + hdr(o.replyTo),
    'Subject: ' + hdr(o.subject),
    'Date: ' + new Date(o.ts).toUTCString(),
    'Message-ID: <' + hdr(o.id) + '@pipstatistic.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + b + '"',
    '',
    '--' + b,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64(o.text),
    '--' + b,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64(o.html),
    '--' + b + '--',
    ''
  ].join('\r\n');
}

async function sendViaBridge(env, payload) {
  const headers = { 'content-type': 'application/json', 'x-bridge-secret': String(env.BRIDGE_SECRET || '') };
  const body = JSON.stringify(payload);
  if (env.MAILER_BRIDGE && typeof env.MAILER_BRIDGE.fetch === 'function') {
    const r = await env.MAILER_BRIDGE.fetch('https://bridge/send', { method: 'POST', headers, body });
    return { ok: r.ok, status: r.status, body: await r.text(), via: 'service-binding' };
  }
  if (env.MAIL_BRIDGE_URL) {
    const r = await fetch(env.MAIL_BRIDGE_URL, { method: 'POST', headers, body });
    return { ok: r.ok, status: r.status, body: await r.text(), via: 'https' };
  }
  return null;
}

async function saveLead(env, lead) {
  const key = 'lead:' + lead.email;
  const prevRaw = await env.SUBS.get(key);
  const prev = prevRaw ? JSON.parse(prevRaw) : null;
  const topics = prev && Array.isArray(prev.topics) ? prev.topics.slice(-9) : [];
  if (topics.indexOf(lead.topic) < 0) topics.push(lead.topic);

  const rec = {
    email: lead.email,
    firstSeen: prev?.firstSeen || lead.ts,
    lastSeen: lead.ts,
    messages: (prev?.messages || 0) + 1,
    topics,
    lastTopic: lead.topic,
    plan: lead.plan || prev?.plan || null,
    subStatus: lead.subStatus || prev?.subStatus || null,
    customerId: lead.customerId || prev?.customerId || null,
    consent: true,
    consentAt: prev?.consentAt || lead.ts,
    consentVersion: POLICY_VERSION,
    marketingOptIn: lead.optIn || !!prev?.marketingOptIn,
    optInAt: lead.optIn ? (prev?.optInAt || lead.ts) : (prev?.optInAt || null),
    lastPage: lead.page,
    lastViewport: lead.viewport,
    source: prev?.source || 'contact-form'
  };

  await env.SUBS.put(key, JSON.stringify(rec), {
    metadata: {
      email: rec.email, firstSeen: rec.firstSeen, lastSeen: rec.lastSeen,
      messages: rec.messages, plan: rec.plan, optIn: rec.marketingOptIn,
      consent: rec.consent, topic: rec.lastTopic, subStatus: rec.subStatus,
      lastPage: rec.lastPage
    }
  });
  return rec;
}

export async function onRequestPost({ request, env }) {
  let b;
  try { b = await request.json(); } catch { return fail('Invalid JSON'); }

  if (b.website) return json({ ok: true, id: 'ps-ignored', forwarded: false });

  if (b.consent !== true) return fail('You must agree to the data-processing terms before sending.', 400);

  const topic = TOPICS.has(b.topic) ? b.topic : 'other';
  const message = String(b.message || '').trim();
  if (message.length < 10) return fail('Tell us a bit more — at least 10 characters.');
  if (message.length > 5000) return fail('Message is too long. 5000 characters max.');

  const sessionEmail = await readSession(request, env.SESSION_SECRET);
  const typed = normEmail(b.email);
  const email = isEmail(typed) ? typed : (sessionEmail ? normEmail(sessionEmail) : null);
  if (!email) return fail('Enter a valid email so we can reply.');

  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const rlKey = 'rl:support:' + email;
  const used = parseInt((await env.SUBS.get(rlKey)) || '0', 10);
  if (used >= 5) return fail('Too many messages from this address. Try again in an hour.', 429);
  await env.SUBS.put(rlKey, String(used + 1), { expirationTtl: 3600 });
  await env.SUBS.put('rl:ip:' + ip, String(used + 1), { expirationTtl: 3600 });

  const sub = await getSub(env, email);
  const ts = Date.now();
  const suffix = rand(3);
  const id = 'ps-' + ts.toString(36) + '-' + suffix;
  const key = 'msg:' + String(9999999999999 - ts).padStart(13, '0') + ':' + suffix;
  const optIn = b.optIn === true;

  const inbox = env.SUPPORT_INBOX || DEFAULT_INBOX;
  const from = env.MAIL_FROM || DEFAULT_FROM;

  const rec = {
    id, key, email, topic, message,
    emailSource: isEmail(typed) ? 'typed' : 'session',
    consent: true, consentAt: ts, consentVersion: POLICY_VERSION,
    marketingOptIn: optIn,
    page: String(b.page || '').slice(0, 300),
    viewport: String(b.viewport || '').slice(0, 40),
    ua: String(b.ua || request.headers.get('user-agent') || '').slice(0, 300),
    plan: sub?.plan || null,
    subStatus: sub?.status || null,
    customerId: sub?.customerId || null,
    status: 'new',
    createdAt: ts,
    forwarded: false,
    forwardTo: inbox,
    transport: null,
    forwardError: null
  };

  await saveLead(env, {
    email, ts, topic, optIn,
    plan: rec.plan, subStatus: rec.subStatus, customerId: rec.customerId,
    page: rec.page, viewport: rec.viewport
  });

  const rows = [
    ['Ticket', id],
    ['Topic', LABEL[topic]],
    ['Reply to', email],
    ['Data processing', 'agreed ' + new Date(ts).toISOString() + ' (policy ' + POLICY_VERSION + ')'],
    ['Product updates', optIn ? 'opted in' : 'no'],
    ['Plan', rec.plan || 'none — prospect'],
    ['Subscription', rec.subStatus || 'none'],
    ['Customer ID', rec.customerId || '—'],
    ['Page', rec.page || '—'],
    ['Viewport', rec.viewport || '—'],
    ['Browser', rec.ua || '—']
  ];

  const text = rows.map(r => r[0] + ': ' + r[1]).join('\n')
    + '\n\n────────── MESSAGE ──────────\n\n' + message
    + '\n\n─────────────────────────────\nReply to this email to answer directly.\nInbox: https://pipstatistic.com/admin.html\n';

  const html = '<div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;color:#111">'
    + '<h2 style="font-family:system-ui,sans-serif;font-size:17px;margin:0 0 14px">' + h(LABEL[topic]) + '</h2>'
    + '<table cellpadding="6" style="border-collapse:collapse;margin-bottom:18px">'
    + rows.map(r => '<tr><td style="color:#666;vertical-align:top;white-space:nowrap">' + h(r[0])
        + '</td><td style="font-weight:600">' + h(r[1]) + '</td></tr>').join('')
    + '</table>'
    + '<div style="white-space:pre-wrap;line-height:1.65;border-left:3px solid #2FE38A;padding:12px 16px;background:#f6f8fa">'
    + h(message) + '</div>'
    + '<p style="color:#666;margin-top:18px;font-size:12px">Reply to this email to answer directly.<br>'
    + '<a href="https://pipstatistic.com/admin.html">Open the support inbox</a></p></div>';

  const subject = '[PipStatistic] ' + LABEL[topic] + ' - ' + id;

  const bridgePayload = {
    replyTo: email, subject, id, text, html, ts,
    from, to: inbox
  };

  if (env.MAILER_BRIDGE || env.MAIL_BRIDGE_URL) {
    try {
      const res = await sendViaBridge(env, bridgePayload);
      if (res) {
        rec.transport = 'bridge:' + res.via;
        if (res.ok) rec.forwarded = true;
        else rec.forwardError = ('Bridge ' + res.status + ': ' + res.body).slice(0, 300);
      }
    } catch (e) {
      rec.transport = 'bridge';
      rec.forwardError = ('Bridge call: ' + String(e.message || e)).slice(0, 300);
    }
  }

  if (!rec.forwarded && !rec.forwardError && env.MAILER) {
    rec.transport = 'cloudflare';
    try {
      const { EmailMessage } = await import('cloudflare:email');
      const raw = mime({ from, to: inbox, replyTo: email, subject, id, text, html, ts });
      await env.MAILER.send(new EmailMessage(bareAddr(from), inbox, raw));
      rec.forwarded = true;
    } catch (e) {
      rec.forwardError = ('Cloudflare send_email: ' + String(e.message || e)).slice(0, 300);
    }
  } else if (env.RESEND_API_KEY) {
    rec.transport = 'resend';
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [inbox], subject, text, html, reply_to: email })
      });
      if (r.ok) rec.forwarded = true;
      else rec.forwardError = ('Resend ' + r.status + ': ' + await r.text()).slice(0, 300);
    } catch (e) {
      rec.forwardError = String(e.message || e).slice(0, 300);
    }
  } else {
    rec.forwardError = 'No mail transport available — bridge, send_email and Resend all unbound';
  }

  await env.SUBS.put(key, JSON.stringify(rec), {
    metadata: {
      id, email, topic, status: 'new', createdAt: ts,
      preview: message.slice(0, 180), forwarded: rec.forwarded, plan: rec.plan
    }
  });

  return json({ ok: true, id, email, forwarded: rec.forwarded, transport: rec.transport });
}

export const onRequestGet = () => fail('Method not allowed', 405);
