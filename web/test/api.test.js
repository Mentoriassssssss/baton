import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as features from '../api/features.js';
import * as login from '../api/login.js';

const PASSWORD = 'mat-khau-dai-hon-16';
let state, runs, sent;

beforeEach(() => {
  Object.assign(process.env, { APP_PASSWORD: PASSWORD, GITHUB_TOKEN: 't', GITHUB_REPO: 'me/tool' });
  state = null; runs = []; sent = null;
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url).replace('https://api.github.com/repos/me/tool', '');
    const reply = (value) => (value === null ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(value)));
    if (path === '/contents/projects') return reply([{ name: 'shop.toml' }, { name: 'README.md' }]);
    if (path === '/contents/runs?ref=baton-state') return reply(state && [{ type: 'dir', name: 'xuat' }]);
    if (path === '/contents/runs/xuat/summary.json?ref=baton-state') return reply({ title: 'Xuất', stage: 'ba', waiting: 'ba' });
    if (path === '/contents/runs/xuat/state.json?ref=baton-state') return reply(state);
    if (path.startsWith('/actions/workflows/baton.yml/runs')) return reply({ workflow_runs: runs });
    if (path.endsWith('/dispatches')) { sent = JSON.parse(options.body); return new Response(null, { status: 204 }); }
    if (path.startsWith('/contents/runs/')) return reply(null);
    throw new Error(`unexpected ${path}`);
  };
});

const request = (path, { data, cookie = '', origin } = {}) => new Request(`https://app.test/api/${path}`, {
  method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
  headers: { host: 'app.test', cookie, ...(origin ? { origin } : {}) },
});
const signIn = async () => (await login.POST(request('login', { data: { password: PASSWORD } }))).headers.get('set-cookie').split(';')[0];

test('needs a valid session', async () => {
  assert.equal((await features.GET(request('features'))).status, 401);
  assert.equal((await login.POST(request('login', { data: { password: 'sai' } }))).status, 401);
  assert.equal((await login.POST(request('login', { data: {} }))).status, 401);
  const cookie = await signIn();
  assert.equal((await features.GET(request('features', { cookie }))).status, 200);
  const later = cookie.replace(/=(\d+)/, (_, n) => `=${Number(n) + 99}`);
  assert.equal((await features.GET(request('features', { cookie: later }))).status, 401);
  const old = Date.now;
  Date.now = () => old() + 8 * 86400e3;
  try { assert.equal((await features.GET(request('features', { cookie }))).status, 401); } finally { Date.now = old; }
});

test('refuses a short password setting', async () => {
  process.env.APP_PASSWORD = 'ngan';
  assert.equal((await login.POST(request('login', { data: { password: 'ngan' } }))).status, 500);
});

test('starts a feature', async () => {
  const cookie = await signIn();
  const post = (data, extra) => features.POST(request('features', { cookie, data, ...extra }));
  const good = { action: 'new', slug: 'xuat', project: 'shop', text: 'Xuất Excel' };
  assert.equal((await post(good, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await post({ ...good, slug: '../x' })).status, 400);
  assert.equal((await post({ ...good, project: 'khac' })).status, 400);
  assert.equal((await post({ ...good, text: ' ' })).status, 400);
  assert.equal(sent, null);
  assert.equal((await post(good, { origin: 'https://app.test' })).status, 202);
  assert.deepEqual(sent, { ref: 'main', inputs: { action: 'new', slug: 'xuat', project: 'shop', text: 'Xuất Excel', pause: 'true' } });
});

test('continues only when that makes sense', async () => {
  const cookie = await signIn();
  const post = (text) => features.POST(request('features', { cookie, data: { action: 'continue', slug: 'xuat', text } }));
  assert.equal((await post('')).status, 404);
  state = { stage: 'dev', waiting: '', config: '/home/runner/projects/shop.toml' };
  assert.equal((await post('góp ý')).status, 409);
  runs = [{ display_title: 'new xuat', status: 'in_progress', html_url: 'u' }];
  assert.equal((await post('')).status, 409);
  runs = [];
  assert.equal((await post('')).status, 202);
  assert.equal(sent.inputs.project, 'shop');
});

test('does not send internal paths to the page', async () => {
  const cookie = await signIn();
  state = { stage: 'ba', waiting: 'ba', idea: 'x', repo: '/secret', config: '/secret' };
  const text = await (await features.GET(request('features?slug=xuat', { cookie }))).text();
  assert.ok(!text.includes('/secret'));
});
