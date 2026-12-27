import { json, fail, isEmail, normEmail, stripe, priceId } from '../_lib/core.js';

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return fail('Invalid JSON'); }
  const email = normEmail(body.email);
  const plan = body.plan === 'yearly' ? 'yearly' : 'monthly';
  if (!isEmail(email)) return fail('Enter a valid email address.');
  if (!env.STRIPE_SECRET_KEY) return fail('Payments not configured.', 503);
  const price = priceId(env, plan);
  if (!price) return fail('Missing price id for ' + plan, 503);
  const origin = env.SITE_URL || new URL(request.url).origin;
  try {
    const s = await stripe(env, '/checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': price,
      'line_items[0][quantity]': '1',
      customer_email: email,
      client_reference_id: email,
      allow_promotion_codes: 'true',
      'metadata[email]': email,
      'metadata[plan]': plan,
      'subscription_data[metadata][email]': email,
      'subscription_data[metadata][plan]': plan,
      success_url: origin + '/api/verify?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: origin + '/#pricing'
    });
    return json({ url: s.url, id: s.id });
  } catch (e) {
    return fail(e.message || 'Could not start checkout.', 502);
  }
}
export const onRequestGet = () => fail('Method not allowed', 405);
