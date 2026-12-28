import { cookie, env, readCookie, same, sessionCookie } from '../../lib/server.js';

const back = (to, ...cookies) => {
  const headers = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const value of [cookie('oauth', '', 0, 'Lax'), ...cookies]) headers.append('set-cookie', value);
  return new Response(null, { status: 302, headers });
};

export async function GET(request) {
  try {
    const query = new URL(request.url, 'http://localhost').searchParams;
    const code = query.get('code');
    // Installing the app can also end here, without the state of a sign-in: then start a normal sign-in.
    if (!query.get('state') && query.get('setup_action')) return back('/api/auth/login');
    const saved = readCookie(request, 'oauth');
    if (!code || !saved || !same(saved.state, query.get('state'))) return back('/?loi=dang-nhap');
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: env('GITHUB_APP_CLIENT_ID'), client_secret: env('GITHUB_APP_CLIENT_SECRET'), code, code_verifier: saved.verifier,
        redirect_uri: `https://${request.headers.get('host')}/api/auth/callback`,
      }),
    });
    const result = await response.json();
    if (!result.access_token) {
      console.error('OAuth', result.error);
      return back('/?loi=dang-nhap');
    }
    return back('/', sessionCookie(result.access_token, result.expires_in));
  } catch (error) {
    console.error(error);
    return back('/?loi=dang-nhap');
  }
}
