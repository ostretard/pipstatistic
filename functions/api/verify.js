import { stripe, getSub, putSub, linkCustomer, makeSession, sessionCookie, normEmail, periodEndMs, cancelFlag } from '../_lib/core.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const sid = url.searchParams.get('session_id');
  const origin = env.SITE_URL || url.origin;
  if (!sid || !/^cs_(test_|live_)?[A-Za-z0-9]+$/.test(sid)) return Response.redirect(origin + '/#pricing', 302);
  try {
    const s = await stripe(env, '/checkout/sessions/' + sid, null, 'GET');
    const paid = s.payment_status === 'paid' || s.payment_status === 'no_payment_required';
    const email = normEmail(s.metadata?.email || s.client_reference_id || s.customer_details?.email || s.customer_email);
    if (!paid || !email) return Response.redirect(origin + '/#pricing', 302);
    await linkCustomer(env, s.customer, email);
    const prev = (await getSub(env, email)) || {};
    const rec = { ...prev, email, status: 'active', plan: s.metadata?.plan || prev.plan || 'monthly', customerId: s.customer, subscriptionId: s.subscription || prev.subscriptionId || null, updatedAt: Date.now() };
    if (s.subscription) {
      try {
        const sub = await stripe(env, '/subscriptions/' + s.subscription, null, 'GET');
        rec.status = sub.status;
        rec.currentPeriodEnd = periodEndMs(sub);
        rec.cancelAtPeriodEnd = cancelFlag(sub);
        rec.priceId = sub.items?.data?.[0]?.price?.id || prev.priceId || null;
      } catch (e) {
        rec.syncError = String(e.message || e);
      }
    }
    await putSub(env, email, rec);
    const cookie = await makeSession(email, env.SESSION_SECRET);
    return new Response(null, { status: 302, headers: { Location: origin + '/app.html', 'Set-Cookie': sessionCookie(cookie, request), 'Cache-Control': 'no-store' } });
  } catch {
    return Response.redirect(origin + '/#pricing', 302);
  }
}
