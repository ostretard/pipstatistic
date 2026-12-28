import { EmailMessage } from 'cloudflare:email';

function hdr(s) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim(); }
function bare(s) {
  const m = String(s || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(s || '')).trim();
}
function rand(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/(.{76})/g, '$1\r\n');
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

export default {
  async fetch(request, env) {
    if (request.method === 'GET') {
      return Response.json({
        ok: true, service: 'pipstatistic-mailer',
        locked: !!env.MAILER, unrestricted: !!env.MAILER_ANY, owner: env.TO_ADDRESS
      });
    }
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

    const given = request.headers.get('x-bridge-secret') || '';
    const want = String(env.BRIDGE_SECRET || '');
    if (!want || given.length !== want.length) return new Response('Forbidden', { status: 403 });
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
    if (diff !== 0) return new Response('Forbidden', { status: 403 });

    let b;
    try { b = await request.json(); } catch { return new Response('Bad JSON', { status: 400 }); }

    const to = hdr(b.to || env.TO_ADDRESS);
    const replyTo = hdr(b.replyTo || env.TO_ADDRESS);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return new Response('Bad to', { status: 400 });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo)) return new Response('Bad replyTo', { status: 400 });
    if (!b.subject || !b.text) return new Response('Missing subject or text', { status: 400 });

    const owner = to.toLowerCase() === String(env.TO_ADDRESS).toLowerCase();
    const binding = owner ? env.MAILER : env.MAILER_ANY;
    const via = owner ? 'locked' : 'unrestricted';
    if (!binding) return Response.json({ ok: false, via, error: 'binding missing' }, { status: 503 });

    const from = env.FROM_ADDRESS || 'PipStatistic <hello@pipstatistic.com>';

    try {
      const raw = mime({
        from, to, replyTo,
        subject: b.subject,
        id: b.id || ('ps-' + Date.now().toString(36)),
        text: b.text,
        html: b.html || '<pre style="font-family:monospace">' + esc(b.text) + '</pre>',
        ts: b.ts || Date.now()
      });
      await binding.send(new EmailMessage(bare(from), to, raw));
      return Response.json({ ok: true, to, via });
    } catch (e) {
      return Response.json({ ok: false, to, via, error: String(e.message || e) }, { status: 502 });
    }
  }
};
