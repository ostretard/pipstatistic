import { json, fail, readSession, getSub, putSub, stripe, periodEndMs, cancelFlag, planName } from '../_lib/core.js';

export async function onRequestGet({ request, env }) {
  const email = await readSession(request, env.SESSION_SECRET);
  if (!email) return fail('Not signed in.', 401);
  const rec = await getSub(env, email);
  if (!rec?.subscriptionId) return fail('No subscription on record.', 404);
  try {
    const sub = await stripe(env, '/subscriptions/' + rec.subscriptionId, null, 'GET');
    const item = sub.items?.data?.[0];
    const next = {
      ...rec,
      status: sub.status,
      plan: sub.metadata?.plan || planName(item?.price?.id, env) || rec.plan,
      priceId: item?.price?.id || rec.priceId,
      currentPeriodEnd: periodEndMs(sub),
      cancelAtPeriodEnd: cancelFlag(sub),
      syncError: null,
      updatedAt: Date.now()
    };
    await putSub(env, email, next);
    return json({ ok: true, record: next, subKeys: Object.keys(sub), itemKeys: item ? Object.keys(item) : [] });
  } catch (e) {
    return fail(String(e.message || e), 502);
  }
}
