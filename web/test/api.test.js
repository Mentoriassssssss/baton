import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as callback from '../api/auth/callback.js';
import * as login from '../api/auth/login.js';
import * as features from '../api/features.js';
import * as projects from '../api/projects.js';
import * as setup from '../api/setup.js';
import { sessionCookie } from '../lib/server.js';
import { configFile, updateConfig, workflowFile } from '../lib/setup.js';

const SETUP = { provider: 'api', base_url: 'https://ai.test/v1', ba: 'm1', sa: 'm1', dev: 'm1', reviewer: 'm2', auditor: '', pm: '', container: 'node:22', setup: 'npm ci', checks: ['npm test -- --name "a\\b"'] };
const PROJECT = { sha: 'p1', content: Buffer.from(JSON.stringify({ name: 'Cửa hàng', created: '2026-12-28' })).toString('base64') };
let gh, calls, tokens, objects;
/** GitHub's answer to `alias: object(expression: "…")`: a file's text, or a folder's entries. */
const graphql = (query) => ({ data: { repository: Object.fromEntries([...query.matchAll(/(\w+): object\(expression: ("[^"]*")\)/g)].map(([, alias, path]) => {
  const value = objects[JSON.parse(path)];
  return [alias, value === undefined ? null : typeof value === 'string' ? { text: value } : { entries: value }];
})) } });

beforeEach(() => {
  Object.assign(process.env, { GITHUB_APP_CLIENT_ID: 'id', GITHUB_APP_CLIENT_SECRET: 'bi-mat', GITHUB_APP_SLUG: 'baton-app' });
  calls = []; tokens = [];
  objects = { 'baton-state:project.json': JSON.stringify({ name: 'Cửa hàng', created: '2026-12-28' }) };
  gh = {
    '/repos/me/shop': { permissions: { push: true }, default_branch: 'main', private: true, owner: { login: 'me' } },
    '/repos/me/shop/actions/workflows/baton.yml/runs?per_page=50': { workflow_runs: [] },
    '/repos/me/shop/pulls?state=open&head=me%3Abaton%2Fsetup': [],
    '/repos/me/shop/contents/project.json?ref=baton-state': PROJECT,
  };
  globalThis.fetch = async (url, options = {}) => {
    if (String(url) === 'https://github.com/login/oauth/access_token') {
      const sent = JSON.parse(options.body);
      return new Response(JSON.stringify(sent.code === 'good' && sent.code_verifier ? { access_token: 'user-token', expires_in: 28800 } : { error: 'bad_verification_code' }));
    }
    const path = String(url).replace('https://api.github.com', '');
    tokens.push(options.headers.authorization);
    if (path === '/graphql' && !gh[path]) return new Response(JSON.stringify(graphql(JSON.parse(options.body).query)));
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
  assert.equal((await projects.GET(request('projects?repo=me/shop', { cookie: pair(session) }))).status, 200);
  assert.ok(tokens.every((t) => t === 'Bearer user-token'));
});

test('rejects missing, changed and expired sessions', async () => {
  const status = async (cookie) => (await projects.GET(request('projects?repo=me/shop', { cookie }))).status;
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
    assert.equal((await projects.GET(request(`projects?repo=${encodeURIComponent(repo)}`, { cookie: me() }))).status, 400, repo);
  }
  assert.equal(tokens.length, 0);
});

test('needs write access', async () => {
  gh['/repos/me/shop'].permissions.push = false;
  gh['/repos/me/shop/contents/runs/xuat/state.json?ref=baton-state'] = { stage: 'ba' };
  assert.equal((await projects.GET(request('projects?repo=me/shop', { cookie: me() }))).status, 403);
  assert.equal((await features.GET(request('features?repo=me/shop&slug=xuat', { cookie: me() }))).status, 403);
  assert.equal((await setup.POST(request('setup?repo=me/shop', { cookie: me(), data: SETUP }))).status, 403);
  assert.equal(calls.length, 0);
});

test('lists projects, and the repos that can still be linked', async () => {
  const repo = (full_name, push = true) => ({ full_name, private: true, permissions: { push } });
  gh['/user'] = { login: 'me' };
  gh['/user/installations?per_page=100'] = { installations: [{ id: 1 }, { id: 2, suspended_at: 'x' }] };
  gh['/user/installations/1/repositories?per_page=100'] = { repositories: [repo('me/shop'), repo('me/blog'), repo('other/read', false)] };
  gh['/graphql'] = { data: { r0: { file: { text: 'hỏng' } }, r1: { file: { text: '{"name":"Cửa hàng"}' }, runs: { entries: [{ name: 'a' }] } } } };
  const data = await (await projects.GET(request('projects', { cookie: me() }))).json();
  assert.deepEqual(data.projects, [{ name: 'Cửa hàng', description: '', created: '', repo: 'me/shop', private: true, features: 1 }]);
  assert.deepEqual(data.repos, [{ name: 'me/blog', private: true }]);
  assert.equal(data.install, 'https://github.com/apps/baton-app/installations/new');
  assert.ok(!calls[0][2].query.includes('other'));
});

test('creates, renames and removes a project', async () => {
  const post = async (data) => (await projects.POST(request('projects?repo=me/shop', { cookie: me(), data }))).status;
  const file = '/repos/me/shop/contents/project.json';
  gh[`PUT ${file}`] = {}; gh[`DELETE ${file}`] = {};
  assert.equal(await post({ name: '  ' }), 400);
  assert.equal(await post({ name: 'Tên mới' }), 200);
  let [method, path, sent] = calls.pop();
  assert.deepEqual([method, path, sent.sha, sent.branch], ['PUT', file, 'p1', 'baton-state']);
  assert.deepEqual(JSON.parse(Buffer.from(sent.content, 'base64')), { name: 'Tên mới', description: '', created: '2026-12-28' });
  assert.equal(await post({ remove: true }), 200);
  assert.deepEqual(calls.pop().slice(0, 2), ['DELETE', file]);
  delete gh['/repos/me/shop/contents/project.json?ref=baton-state'];
  Object.assign(gh, { '/repos/me/shop/git/trees': { sha: 't' }, '/repos/me/shop/git/commits': { sha: 'c' }, '/repos/me/shop/git/refs': {} });
  calls.length = 0;
  assert.equal(await post({ name: 'Mới' }), 200);
  assert.deepEqual(calls.map((c) => c[1].split('/').pop()), ['trees', 'commits', 'refs']);
  assert.deepEqual(calls[1][2].parents, []);
  assert.equal(calls[2][2].ref, 'refs/heads/baton-state');
  gh['/repos/me/shop'].permissions.push = false;
  assert.equal(await post({ name: 'x' }), 403);
  assert.equal(await post({ remove: true }), 403);
});

test('a project shows its features and settings, without internal paths', async () => {
  const state = { stage: 'wait', tickets: [{ id: 'P-02', status: 'pending' }], repo: '/secret', config: '/secret' };
  Object.assign(objects, {
    'baton-state:runs': [{ name: 'xuat', type: 'tree', object: { entries: [{ name: 'state.json' }, { name: 'inbox', object: { entries: [{ name: '17-P-02-accept.json' }, { name: 'x.json' }] } }] } },
      { name: 'dai', type: 'tree', object: { entries: [{ name: 'state.json' }] } }, { name: 'moi', type: 'tree', object: { entries: [] } }],
    'baton-state:runs/xuat/state.json': JSON.stringify(state),
    'baton-state:runs/dai/state.json': '{"stage": "do', // GitHub cuts very long files
    'HEAD:.baton/config.toml': configFile(SETUP, 'main'),
  });
  gh['/repos/me/shop/contents/runs/dai/state.json?ref=baton-state'] = { stage: 'dev' };
  const text = await (await projects.GET(request('projects?repo=me/shop', { cookie: me() }))).text();
  const data = JSON.parse(text);
  assert.deepEqual([data.name, data.configured, data.features[0].slug, data.features[0].inbox], ['Cửa hàng', true, 'xuat', [{ ticket: 'P-02', decision: 'accept' }]]);
  assert.deepEqual(data.config, { provider: 'api', base_url: SETUP.base_url, ba: 'm1', sa: 'm1', dev: 'm1', reviewer: 'm2', auditor: '', pm: '', container: 'node:22' });
  assert.deepEqual(data.features.map((f) => f.stage), ['wait', 'dev', 'ba']);
  assert.ok(!text.includes('/secret'));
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
  gh['/repos/me/shop/contents/runs/xuat/state.json?ref=baton-state'] = { stage: 'dev' };
  assert.equal(await post(good), 409);
  assert.equal(await post({ action: 'continue', slug: 'xuat' }), 202);
  gh[`${at}/runs?per_page=50`].workflow_runs = [{ display_title: 'new xuat', status: 'queued', html_url: 'u' }];
  assert.equal(await post({ action: 'continue', slug: 'xuat' }), 409);
});

test('a decision waits in the inbox and starts a run only when none is going on', async () => {
  const at = '/repos/me/shop/actions/workflows/baton.yml';
  const state = { stage: 'wait', tickets: [{ id: 'P-02', status: 'pending' }, { id: 'P-01', status: 'done' }] };
  Object.assign(gh, { [`POST ${at}/dispatches`]: 204, '/user': { login: 'me' }, '/repos/me/shop/contents/runs/xuat/state.json?ref=baton-state': state });
  const plain = globalThis.fetch;
  globalThis.fetch = (url, o) => { const u = String(url).replace(/inbox\/\d+-/, 'inbox/N-'); return plain(u, o); };
  for (const what of ['P-02-accept', 'P-02-back', 'new-request']) gh[`PUT /repos/me/shop/contents/runs/xuat/inbox/N-${what}.json`] = {};
  const post = async (data) => (await features.POST(request('features?repo=me/shop', { cookie: me(), data: { action: 'decide', slug: 'xuat', ...data } }))).status;
  assert.equal(await post({ ticket: 'P-01', decision: 'accept' }), 409);
  assert.equal(await post({ ticket: '../x', decision: 'accept' }), 409);
  assert.equal(await post({ ticket: 'P-02', decision: 'merge' }), 400);
  assert.equal(await post({ ticket: 'P-02', decision: 'back', note: ' ' }), 400);
  assert.equal(await post({ ticket: 'P-02', decision: 'forward', to: '../' }), 400);
  assert.equal(await post({ decision: 'request', to: 'sa' }), 400);
  assert.equal(calls.length, 0);
  assert.equal(await post({ ticket: 'P-02', decision: 'accept' }), 202);
  assert.deepEqual(calls.map((c) => c[0]), ['PUT', 'POST']);
  assert.equal(calls[0][2].branch, 'baton-state');
  assert.deepEqual(JSON.parse(Buffer.from(calls[0][2].content, 'base64')), { ticket: 'P-02', decision: 'accept', to: '', note: '', by: 'me' });
  assert.deepEqual(calls[1][2].inputs, { text: '', pause: 'true', action: 'continue', slug: 'xuat' });
  calls.length = 0;
  gh[`${at}/runs?per_page=50`].workflow_runs = [{ display_title: 'continue xuat', status: 'in_progress', html_url: 'u' }];
  assert.equal(await post({ ticket: 'P-02', decision: 'back', note: 'x' }), 202);
  assert.equal(await post({ decision: 'request', to: 'delivery', note: 'thêm' }), 202);
  assert.deepEqual(calls.map((c) => c[0]), ['PUT', 'PUT']);
  gh['/repos/me/shop/contents/runs/xuat/inbox?ref=baton-state'] = [{ name: '1-P-02-back.json' }];
  assert.equal(await post({ ticket: 'P-02', decision: 'accept' }), 409);
});

test('opens one setup pull request', async () => {
  delete gh['/repos/me/shop/actions/workflows/baton.yml/runs?per_page=50'];
  const before = await (await projects.GET(request('projects?repo=me/shop', { cookie: me() }))).json();
  assert.deepEqual([before.configured, before.setup, before.features], [false, null, []]);
  const git = '/repos/me/shop/git';
  Object.assign(gh, { [`${git}/ref/heads/main`]: { object: { sha: 'h' } }, [`${git}/commits/h`]: { tree: { sha: 't' } }, [`${git}/trees`]: { sha: 't2' },
    [`${git}/commits`]: { sha: 'c2' }, [`${git}/refs`]: {}, 'POST /repos/me/shop/pulls': { html_url: 'https://github.com/me/shop/pull/1' } });
  const answer = await setup.POST(request('setup?repo=me/shop', { cookie: me(), data: SETUP }));
  assert.equal((await answer.json()).url, 'https://github.com/me/shop/pull/1');
  assert.deepEqual(calls.map((c) => c[1]), [`${git}/trees`, `${git}/commits`, `${git}/refs`, '/repos/me/shop/pulls']);
  assert.deepEqual(calls[0][2].tree.map((f) => f.path), ['.baton/config.toml', '.github/workflows/baton.yml']);
});

test('config input cannot add settings', () => {
  for (const bad of [{ provider: 'x' }, { provider: 'constructor' }, { base_url: 'http://ai.test' }, { ba: 'x"\ny' }, { container: '-v /:/x' }, { setup: 'a\nb = 1' }, { checks: [] }, { checks: ['a\u0000'] }]) {
    assert.throws(() => configFile({ ...SETUP, ...bad }, 'main'), undefined, JSON.stringify(bad));
  }
});

test('a subscription needs no gateway address, and Codex runs wait for each other', () => {
  const text = configFile({ ...SETUP, provider: 'claude-code', base_url: '' }, 'main');
  assert.match(text, /\[gateway\]\nprovider = "claude-code"\n\n\[models\]/);
  assert.match(workflowFile('codex'), /group: baton\n  queue: max/);
  assert.match(workflowFile(), /group: baton-\$\{\{ inputs\.slug \}\}\n/);
  assert.match(workflowFile(), /CLAUDE_CODE_OAUTH_TOKEN: \$\{\{ secrets\.CLAUDE_CODE_OAUTH_TOKEN \}\}\n      CODEX_AUTH_JSON/);
});

test('changing the provider keeps the rest of the config', () => {
  const old = configFile(SETUP, 'main').replace('[project]', 'auditor = "m9"\n\n[project]').replace('[gateway]', '[gateway]\nretry_seconds = 9') + '\n[limits]\nparallel = 2\n';
  const claude = updateConfig(old, { ...SETUP, provider: 'claude-code', dev: 'sonnet' });
  assert.match(claude, /provider = "claude-code"/);
  assert.match(claude, /dev = "sonnet"/);
  assert.ok(!claude.includes('auditor = "m9"') && claude.includes('parallel = 2') && claude.includes('retry_seconds = 9') && claude.includes('container = "node:22"'));
  assert.ok(updateConfig(old, { ...SETUP, dev: 'm3' }).includes('auditor = "m9"'));
  const back = updateConfig(claude, { ...SETUP, base_url: 'https://new.test/v1' });
  assert.equal(back.match(/^base_url/gm).length, 1);
  assert.match(back, /base_url = "https:\/\/new\.test\/v1"/);
  assert.throws(() => updateConfig('[models]\n', SETUP));
});

test('a public repo cannot use a ChatGPT sign-in', async () => {
  gh['/repos/me/shop'].private = false;
  const answer = await setup.POST(request('setup?repo=me/shop', { cookie: me(), data: { ...SETUP, provider: 'codex' } }));
  assert.equal(answer.status, 400);
  assert.deepEqual(calls, []);
});
