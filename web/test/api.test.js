import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as callback from '../api/auth/callback.js';
import * as login from '../api/auth/login.js';
import * as features from '../api/features.js';
import * as repos from '../api/repos.js';
import * as setup from '../api/setup.js';
import { sessionCookie } from '../lib/server.js';
import { configFile } from '../lib/setup.js';

const SETUP = { base_url: 'https://ai.test/v1', ba: 'm1', sa: 'm1', dev: 'm1', reviewer: 'm2', container: 'node:22', setup: 'npm ci', checks: ['npm test -- --name "a\\b"'] };
let gh, calls, tokens;

beforeEach(() => {
  Object.assign(process.env, { GITHUB_APP_CLIENT_ID: 'id', GITHUB_APP_CLIENT_SECRET: 'bi-mat', GITHUB_APP_SLUG: 'baton-app' });
  calls = []; tokens = [];
  gh = {
    '/repos/me/shop': { permissions: { push: true }, default_branch: 'main', private: true, owner: { login: 'me' } },
    '/repos/me/shop/actions/workflows/baton.yml/runs?per_page=50': { workflow_runs: [] },
    '/repos/me/shop/pulls?state=open&head=me%3Abaton%2Fsetup': [],
  };
  globalThis.fetch = async (url, options = {}) => {
    if (String(url) === 'https://github.com/login/oauth/access_token') {
      const sent = JSON.parse(options.body);
      return new Response(JSON.stringify(sent.code === 'good' && sent.code_verifier ? { access_token: 'user-token', expires_in: 28800 } : { error: 'bad_verification_code' }));
    }
    const path = String(url).replace('https://api.github.com', '');
    tokens.push(options.headers.authorization);
    if (options.method !== 'GET') calls.push([options.method, path, JSON.parse(options.body)]);
    const value = gh[`${options.method} ${path}`] ?? gh[path];
    if (value === 204) return new Response(null, { status: 204 });
    return value === undefined ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(value));
  };
});

const request = (path, { data, cookie = '', origin = data && 'https://app.test' } = {}) => new Request(`https://app.test/api/${path}`, {
  method: data ? 'POST' : 'GET', body: data && JSON.stringify(data), headers: { host: 'app.test', cookie, ...(origin ? { origin } : {}) },
});
const pair = (header) => header.split(';')[0];
const me = () => pair(sessionCookie('user-token', 28800));

test('sign-in keeps the token out of reach and checks the state', async () => {
  const start = await login.GET(request('auth/login'));
  const to = new URL(start.headers.get('location'));
  assert.equal(to.host, 'github.com');
  assert.equal(to.searchParams.get('redirect_uri'), 'https://app.test/api/auth/callback');
  const cookie = pair(start.headers.get('set-cookie'));
  const state = to.searchParams.get('state');
  const finish = (query, c = cookie) => callback.GET(request(`auth/callback?${query}`, { cookie: c }));
  for (const bad of [await finish(`code=good&state=khac`), await finish(`code=good&state=${state}`, ''), await finish(`code=bad&state=${state}`)]) {
    assert.equal(bad.headers.get('location'), '/?loi=dang-nhap');
    assert.ok(!bad.headers.getSetCookie().some((c) => c.startsWith('__Host-session')));
  }
  const good = await finish(`code=good&state=${state}`);
  assert.equal(good.headers.get('location'), '/');
  const session = good.headers.getSetCookie().find((c) => c.startsWith('__Host-session'));
  assert.match(session, /HttpOnly; Secure; SameSite=Strict/);
  assert.ok(!session.includes('user-token'));
  assert.equal((await features.GET(request('features?repo=me/shop', { cookie: pair(session) }))).status, 200);
  assert.ok(tokens.every((t) => t === 'Bearer user-token'));
});

test('rejects missing, changed and expired sessions', async () => {
  const status = async (cookie) => (await features.GET(request('features?repo=me/shop', { cookie }))).status;
  assert.equal(await status(''), 401);
  const cookie = me();
  assert.equal(await status(cookie.slice(0, -4) + 'AAAA'), 401);
  const now = Date.now;
  Date.now = () => now() + 9 * 3600e3;
  try { assert.equal(await status(cookie), 401); } finally { Date.now = now; }
  process.env.GITHUB_APP_CLIENT_SECRET = 'khac';
  assert.equal(await status(cookie), 401);
  assert.equal(tokens.length, 0);
});

test('repo names cannot reach other GitHub paths', async () => {
  for (const repo of ['', 'me', 'me/shop/x', '../user', 'me/..', 'me/a?b', 'me/a%2Fb']) {
    assert.equal((await features.GET(request(`features?repo=${encodeURIComponent(repo)}`, { cookie: me() }))).status, 400, repo);
  }
  assert.equal(tokens.length, 0);
});

test('needs write access', async () => {
  gh['/repos/me/shop'].permissions.push = false;
  gh['/repos/me/shop/contents/runs/xuat/state.json?ref=baton-state'] = { stage: 'ba' };
  assert.equal((await features.GET(request('features?repo=me/shop', { cookie: me() }))).status, 403);
  assert.equal((await features.GET(request('features?repo=me/shop&slug=xuat', { cookie: me() }))).status, 403);
  assert.equal((await setup.POST(request('setup?repo=me/shop', { cookie: me(), data: SETUP }))).status, 403);
  assert.equal(calls.length, 0);
});

test('lists only repos the visitor can write to', async () => {
  gh['/user'] = { login: 'me' };
  gh['/user/installations?per_page=100'] = { installations: [{ id: 1 }, { id: 2, suspended_at: 'x' }] };
  gh['/user/installations/1/repositories?per_page=100'] = { total_count: 2, repositories: [
    { full_name: 'me/shop', private: true, permissions: { push: true } }, { full_name: 'other/read', permissions: { push: false } }] };
  const data = await (await repos.GET(request('repos', { cookie: me() }))).json();
  assert.deepEqual(data.repos, [{ name: 'me/shop', private: true }]);
  assert.equal(data.install, 'https://github.com/apps/baton-app/installations/new');
});

test('starts and continues a feature', async () => {
  const at = '/repos/me/shop/actions/workflows/baton.yml';
  gh[`POST ${at}/dispatches`] = 204;
  const post = async (data, extra) => (await features.POST(request('features?repo=me/shop', { cookie: me(), data, ...extra }))).status;
  const good = { action: 'new', slug: 'xuat', text: 'Xuất Excel' };
  assert.equal(await post(good, { origin: 'https://evil.test' }), 403);
  assert.equal(await post(good, { origin: null }), 403);
  assert.equal(await post({ ...good, slug: '../x' }), 400);
  assert.equal(await post({ ...good, text: ' ' }), 400);
  assert.equal(await post({ action: 'continue', slug: 'xuat' }), 404);
  assert.equal(calls.length, 0);
  assert.equal(await post(good), 202);
  assert.deepEqual(calls.pop(), ['POST', `${at}/dispatches`, { ref: 'main', inputs: { action: 'new', slug: 'xuat', text: 'Xuất Excel', pause: 'true' } }]);
  gh['/repos/me/shop/contents/runs/xuat/state.json?ref=baton-state'] = { stage: 'dev', waiting: '' };
  assert.equal(await post(good), 409);
  assert.equal(await post({ action: 'continue', slug: 'xuat', text: 'góp ý' }), 409);
  assert.equal(await post({ action: 'continue', slug: 'xuat' }), 202);
  gh[`${at}/runs?per_page=50`].workflow_runs = [{ display_title: 'new xuat', status: 'queued', html_url: 'u' }];
  assert.equal(await post({ action: 'continue', slug: 'xuat' }), 409);
});

test('opens one setup pull request', async () => {
  delete gh['/repos/me/shop/actions/workflows/baton.yml/runs?per_page=50'];
  assert.deepEqual(await (await features.GET(request('features?repo=me/shop', { cookie: me() }))).json(), { configured: false, setup: null, private: true });
  const git = '/repos/me/shop/git';
  Object.assign(gh, { [`${git}/ref/heads/main`]: { object: { sha: 'h' } }, [`${git}/commits/h`]: { tree: { sha: 't' } }, [`${git}/trees`]: { sha: 't2' },
    [`${git}/commits`]: { sha: 'c2' }, [`${git}/refs`]: {}, 'POST /repos/me/shop/pulls': { html_url: 'https://github.com/me/shop/pull/1' } });
  const answer = await setup.POST(request('setup?repo=me/shop', { cookie: me(), data: SETUP }));
  assert.equal((await answer.json()).url, 'https://github.com/me/shop/pull/1');
  assert.deepEqual(calls.map((c) => c[1]), [`${git}/trees`, `${git}/commits`, `${git}/refs`, '/repos/me/shop/pulls']);
  assert.deepEqual(calls[0][2].tree.map((f) => f.path), ['.baton/config.toml', '.github/workflows/baton.yml']);
});

test('config input cannot add settings', () => {
  for (const bad of [{ base_url: 'http://ai.test' }, { ba: 'x"\ny' }, { container: '-v /:/x' }, { setup: 'a\nb = 1' }, { checks: [] }, { checks: ['a\u0000'] }]) {
    assert.throws(() => configFile({ ...SETUP, ...bad }, 'main'), undefined, JSON.stringify(bad));
  }
});
