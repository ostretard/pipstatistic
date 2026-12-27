import { json, fail, verifyWebhook, stripe, putSub, getSub, linkCustomer, emailForCustomer, normEmail, planName, periodEndMs, cancelFlag } from '../_lib/core.js';

/* Works with both full and thin event envelopes. */
function objectId(event) {
  return event?.data?.object?.id
      || event?.related_object?.id
      || event?.data?.object?.data?.id
      || null;
}

async function upsertSub(env, sub, fallbackEmail) {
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

async function handleCheckout(env, s) {
  const email = normEmail(s.metadata?.email || s.client_reference_id || s.customer_details?.email || s.customer_email);
  if (!email) return;
  await linkCustomer(env, s.customer, email);
  if (s.subscription) {
    const sub = await stripe(env, '/subscriptions/' + s.subscription, null, 'GET');
    await upsertSub(env, sub, email);
  } else {
    const prev = (await getSub(env, email)) || {};
    await putSub(env, email, {
      ...prev, email, status: 'active',
      plan: s.metadata?.plan || prev.plan || 'monthly',
      customerId: s.customer, updatedAt: Date.now()
    });
  }
}

function invoiceSubId(inv) {
  return inv.subscription
      || inv.parent?.subscription_details?.subscription
      || inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription
      || inv.lines?.data?.[0]?.subscription
      || null;
}

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET === 'pending') {
    return fail('Webhook secret not configured', 503);
  }

  const raw = await request.text();
  let event;
  try {
    event = await verifyWebhook(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    return fail('Signature check failed: ' + e.message, 400);
  }

  const type = String(event?.type || 'unknown');
  const id = objectId(event);

  // Route by object id prefix — immune to event naming changes.
  if (!id) return json({ received: true, ignored: type, reason: 'no object id' });

  try {
    if (id.startsWith('cs_')) {
      const s = await stripe(env, '/checkout/sessions/' + id, null, 'GET');
      await handleCheckout(env, s);
    } else if (id.startsWith('sub_')) {
      const sub = await stripe(env, '/subscriptions/' + id, null, 'GET');
      await upsertSub(env, sub);
    } else if (id.startsWith('in_')) {
      const inv = await stripe(env, '/invoices/' + id, null, 'GET');
      const subId = invoiceSubId(inv);
      if (subId) {
        const sub = await stripe(env, '/subscriptions/' + subId, null, 'GET');
        await upsertSub(env, sub);
      }
    } else {
      return json({ received: true, ignored: type, id });
    }
  } catch (e) {
    return fail('Handler error [' + type + ' / ' + id + ']: ' + (e.message || e), 500);
  }

  return json({ received: true, handled: type, id });
}

export const onRequestGet = () => fail('Method not allowed', 405);
