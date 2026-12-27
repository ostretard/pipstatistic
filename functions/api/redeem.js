import { makeSession, sessionCookie, normEmail } from '../_lib/core.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token') || '';
  const origin = env.SITE_URL || url.origin;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return Response.redirect(origin + '/?login=invalid', 302);
  const email = await env.SUBS.get('login:' + token);
  if (!email) return Response.redirect(origin + '/?login=expired', 302);
  await env.SUBS.delete('login:' + token);
  const cookie = await makeSession(normEmail(email), env.SESSION_SECRET);
  return new Response(null, { status: 302, headers: { Location: origin + '/app.html', 'Set-Cookie': sessionCookie(cookie, request), 'Cache-Control': 'no-store' } });
}
