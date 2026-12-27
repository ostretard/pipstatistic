import { json, readSession, getSub, isActive } from '../_lib/core.js';

export async function onRequestGet({ request, env }) {
  const email = await readSession(request, env.SESSION_SECRET);
  if (!email) return json({ authenticated: false });
  const r = await getSub(env, email);
  return json({
    authenticated: true, email,
    active: isActive(r),
    status: r?.status || 'none',
    plan: r?.plan || null,
    currentPeriodEnd: r?.currentPeriodEnd || null,
    cancelAtPeriodEnd: !!r?.cancelAtPeriodEnd,
    hasCustomer: !!r?.customerId
  });
}
