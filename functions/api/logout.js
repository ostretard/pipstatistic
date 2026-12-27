import { json, sessionCookie } from '../_lib/core.js';
export async function onRequestPost({ request }) {
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', request, 0) });
}
