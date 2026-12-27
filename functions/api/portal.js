import { json, fail, readSession, getSub, stripe } from '../_lib/core.js';

export async function onRequestPost({ request, env }) {
  const email = await readSession(request, env.SESSION_SECRET);
  if (!email) return fail('Not signed in.', 401);
  const rec = await getSub(env, email);
  if (!rec?.customerId) return fail('No billing account found.', 404);
  const origin = env.SITE_URL || new URL(request.url).origin;
  try {
    const s = await stripe(env, '/billing_portal/sessions', { customer: rec.customerId, return_url: origin + '/app.html' });
    return json({ url: s.url });
  } catch (e) {
    return fail(e.message || 'Could not open billing portal.', 502);
  }
}
