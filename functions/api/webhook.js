import { json, fail, verifyWebhook, stripe, putSub, getSub, linkCustomer, emailForCustomer, normEmail, planName, periodEndMs, cancelFlag } from '../_lib/core.js';

async function upsert(env, sub, fallbackEmail) {
  const email = normEmail(sub.metadata?.email || fallbackEmail || await emailForCustomer(env, sub.customer));
  if (!email) return null;
  const item = sub.items?.data?.[0];
  const prev = (await getSub(env, email)) || {};
  const rec = {
    email,
    status: sub.status,
    plan: sub.metadata?.plan || planName(item?.price?.id, env) || prev.plan || 'monthly',
    customerId: sub.customer,
    subscriptionId: sub.id,
    priceId: item?.price?.id || prev.priceId || null,
    currentPeriodEnd: periodEndMs(sub) || prev.currentPeriodEnd || null,
    cancelAtPeriodEnd: cancelFlag(sub),
    updatedAt: Date.now()
  };
  await putSub(env, email, rec);
  await linkCustomer(env, sub.customer, email);
  return rec;
}

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET === 'ПОКА_ПУСТО') return fail('Webhook not configured', 503);
  const raw = await request.text();
  let event;
  try {
    event = await verifyWebhook(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    return fail('Signature check failed: ' + e.message, 400);
  }
  try {
    const o = event.data.object;
    if (event.type === 'checkout.session.completed') {
      const email = normEmail(o.metadata?.email || o.client_reference_id || o.customer_details?.email || o.customer_email);
      if (email) {
        await linkCustomer(env, o.customer, email);
        if (o.subscription) {
          const sub = await stripe(env, '/subscriptions/' + o.subscription, null, 'GET');
          await upsert(env, sub, email);
        } else {
          const prev = (await getSub(env, email)) || {};
          await putSub(env, email, { ...prev, email, status: 'active', plan: o.metadata?.plan || prev.plan || 'monthly', customerId: o.customer, updatedAt: Date.now() });
        }
      }
    } else if (event.type.startsWith('customer.subscription.')) {
      await upsert(env, o);
    } else if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
      if (o.subscription) {
        const sub = await stripe(env, '/subscriptions/' + o.subscription, null, 'GET');
        await upsert(env, sub);
      }
    }
  } catch (e) {
    return fail('Handler error: ' + e.message, 500);
  }
  return json({ received: true });
}
export const onRequestGet = () => fail('Method not allowed', 405);
