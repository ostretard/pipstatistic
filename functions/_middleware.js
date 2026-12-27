import { readSession, getSub, isActive } from './_lib/core.js';

const GUARDED = new Set(['/app', '/app.html', '/account', '/account.html']);

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (!GUARDED.has(url.pathname)) return next();

  if (!env.SUBS || !env.SESSION_SECRET) {
    return new Response('Workspace not configured yet.', { status: 503 });
  }

  const email = await readSession(request, env.SESSION_SECRET);
  if (!email) return Response.redirect(url.origin + '/?signin=1', 302);

  const rec = await getSub(env, email);
  if (!isActive(rec)) return Response.redirect(url.origin + '/?billing=1', 302);

  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}
