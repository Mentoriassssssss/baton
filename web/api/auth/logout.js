import { cookie, json, route } from '../../lib/server.js';

export const POST = route(async () => json({ ok: true }, 200, { 'set-cookie': cookie('session', '', 0, 'Strict') }));
