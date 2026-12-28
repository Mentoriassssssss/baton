import { HttpError, body, json, passwordOk, route, sessionCookie } from '../lib/server.js';

export const POST = route(async (request) => {
  const { password } = await body(request);
  if (!passwordOk(password)) {
    await new Promise((done) => setTimeout(done, 800));
    throw new HttpError(401, 'Sai mật khẩu');
  }
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie() });
}, { open: true });
