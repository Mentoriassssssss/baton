import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SLUG = /^[a-z0-9][a-z0-9-]{0,49}$/;
const STATE = 'ff-state';
const DAY = 86400;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

function env(name) {
  const value = process.env[name];
  if (!value) throw new HttpError(500, `Chưa đặt biến môi trường ${name} trên Vercel`);
  return value;
}

// ---------- session ----------

function password() {
  const value = env('APP_PASSWORD');
  if (value.length < 16) throw new HttpError(500, 'APP_PASSWORD phải dài ít nhất 16 ký tự');
  return value;
}
const digest = (text) => createHash('sha256').update(text).digest();
const sign = (text) => createHmac('sha256', digest(`session:${password()}`)).update(text).digest('hex');
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

export const passwordOk = (value) => typeof value === 'string' && same(value, password());

export function sessionCookie() {
  const expires = String(Math.floor(Date.now() / 1000) + 7 * DAY);
  return `ff=${expires}.${sign(expires)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${7 * DAY}`;
}
export const clearedCookie = 'ff=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0';

function signedIn(request) {
  const match = /(?:^|;\s*)ff=(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('cookie') ?? '');
  return Boolean(match) && same(match[2], sign(match[1])) && Number(match[1]) > Date.now() / 1000;
}

/** Wraps a handler: errors become JSON, and everything but login needs a session. */
export const route = (handler, { open = false } = {}) => async (request) => {
  try {
    if (request.method === 'POST') {
      const origin = request.headers.get('origin');
      if (origin && new URL(origin).host !== request.headers.get('host')) throw new HttpError(403, 'Sai nguồn gửi');
    }
    if (!open && !signedIn(request)) throw new HttpError(401, 'Cần đăng nhập');
    return await handler(request);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: 'Lỗi máy chủ' }, 500);
  }
};

export async function body(request) {
  try {
    const value = await request.json();
    if (value && typeof value === 'object') return value;
  } catch { /* reported below */ }
  throw new HttpError(400, 'Dữ liệu gửi lên không hợp lệ');
}

// ---------- GitHub ----------

async function github(path, { raw = false, optional = false, ...options } = {}) {
  const repo = env('GITHUB_REPO');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new HttpError(500, 'GITHUB_REPO phải có dạng owner/ten-repo');
  const response = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${env('GITHUB_TOKEN')}`,
      accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'featureflow-web',
    },
  });
  if (response.status === 404 && optional) return null;
  if (!response.ok) {
    console.error('GitHub', response.status, path, (await response.text()).slice(0, 300));
    const hint = { 401: 'GITHUB_TOKEN sai hoặc hết hạn', 403: 'GITHUB_TOKEN thiếu quyền, hoặc GitHub đang giới hạn số lần gọi', 404: 'Không thấy repo, workflow hoặc file; kiểm tra GITHUB_REPO và quyền của token' }[response.status];
    throw new HttpError(502, hint ?? `GitHub báo lỗi ${response.status}`);
  }
  return response.status === 204 ? null : raw ? response.text() : response.json();
}

const stateFile = async (slug, name) => {
  const text = await github(`/contents/runs/${slug}/${name}?ref=${STATE}`, { raw: true, optional: true });
  return text === null ? null : JSON.parse(text);
};

export async function projects() {
  const files = (await github('/contents/projects', { optional: true })) ?? [];
  return files.map((f) => f.name).filter((n) => /^[a-z0-9][a-z0-9-]*\.toml$/.test(n)).map((n) => n.slice(0, -5));
}

/** Newest workflow run for each feature. The run name is "<action> <slug>". */
async function latestRuns() {
  const data = await github('/actions/workflows/featureflow.yml/runs?per_page=50', { optional: true });
  const latest = new Map();
  for (const run of data?.workflow_runs ?? []) {
    const slug = String(run.display_title).split(' ')[1] ?? '';
    if (SLUG.test(slug) && !latest.has(slug)) {
      latest.set(slug, { active: run.status !== 'completed', failed: run.status === 'completed' && run.conclusion !== 'success', url: run.html_url, at: run.created_at });
    }
  }
  return latest;
}

export async function features() {
  const [folders, runs] = await Promise.all([github(`/contents/runs?ref=${STATE}`, { optional: true }), latestRuns()]);
  const saved = (folders ?? []).filter((f) => f.type === 'dir' && SLUG.test(f.name)).map((f) => f.name);
  const slugs = [...new Set([...runs.keys(), ...saved])].slice(0, 60);
  return Promise.all(slugs.map(async (slug) => ({
    title: slug, stage: 'ba', waiting: '',
    ...(saved.includes(slug) ? await stateFile(slug, 'summary.json') : {}),
    slug, run: runs.get(slug) ?? null,
  })));
}

export async function feature(slug) {
  const [state, runs] = await Promise.all([stateFile(slug, 'state.json'), latestRuns()]);
  const run = runs.get(slug) ?? null;
  if (!state && !run) throw new HttpError(404, 'Không có feature này');
  if (!state) return { slug, stage: 'ba', waiting: '', run };
  const { idea, stage, waiting, error, tokens, ba, sa, tasks_done, review, checks, ready, pr } = state;
  return { slug, idea, stage, waiting, error, tokens, ba, sa, tasks_done, review, checks, ready, pr, run };
}

export async function dispatch({ action, slug, project, text = '', pause = true }) {
  if (!SLUG.test(slug ?? '')) throw new HttpError(400, 'Tên ngắn chỉ gồm chữ thường, số và dấu gạch ngang');
  if (typeof text !== 'string' || text.length > 20000) throw new HttpError(400, 'Nội dung dài quá 20.000 ký tự');
  const [state, runs] = await Promise.all([stateFile(slug, 'state.json'), latestRuns()]);
  if (runs.get(slug)?.active) throw new HttpError(409, 'Feature này đang chạy');
  if (action === 'new') {
    if (!text.trim()) throw new HttpError(400, 'Hãy mô tả ý tưởng');
    if (state) throw new HttpError(409, 'Tên ngắn này đã dùng, hãy chọn tên khác');
    if (!(await projects()).includes(project)) throw new HttpError(400, 'Không có dự án này');
  } else if (action === 'continue') {
    if (!state) throw new HttpError(404, 'Chưa có gì để chạy tiếp');
    if (state.stage === 'done') throw new HttpError(409, 'Feature này đã xong');
    if (text.trim() && !state.waiting) throw new HttpError(409, 'Chỉ góp ý được khi hệ thống đang chờ bạn');
    project = String(state.config).split(/[\\/]/).pop().replace(/\.toml$/, '');
  } else throw new HttpError(400, 'Hành động không hợp lệ');
  await github('/actions/workflows/featureflow.yml/dispatches', {
    method: 'POST',
    body: JSON.stringify({ ref: process.env.GITHUB_BRANCH || 'main', inputs: { action, slug, project, text, pause: String(pause !== false) } }),
  });
}
