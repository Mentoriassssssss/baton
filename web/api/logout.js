import { clearedCookie, json, route } from '../lib/server.js';

export const POST = route(async () => json({ ok: true }, 200, { 'set-cookie': clearedCookie }), { open: true });
