import { createHash, randomBytes } from 'node:crypto';
import { HttpError, cookie, env, json, seal } from '../../lib/server.js';

export async function GET(request) {
  try {
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: env('GITHUB_APP_CLIENT_ID'), state,
      redirect_uri: `https://${request.headers.get('host')}/api/auth/callback`,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    });
    return new Response(null, { status: 302, headers: {
      location: url.href, 'cache-control': 'no-store',
      'set-cookie': cookie('oauth', seal({ state, verifier, expires: Date.now() + 600e3 }), 600, 'Lax'), // Lax: GitHub sends the visitor back here
    } });
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    throw error;
  }
}
