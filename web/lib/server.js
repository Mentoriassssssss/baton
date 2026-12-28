import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SLUG = /^[a-z0-9][a-z0-9-]{0,49}$/;
export const STATE = 'baton-state';
export const ENGINE = 'Mentoriassssssss/baton';
const SESSION_SECONDS = 8 * 3600; // GitHub App user tokens live eight hours

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export function env(name) {
  const value = process.env[name]?.trim(); // a pasted secret often brings a line break along
  if (!value) throw new HttpError(500, `Baton chưa cấu hình xong: thiếu ${name} trên Vercel`);
  return value;
}

// ---------- cookies ----------

const key = () => createHash('sha256').update(`baton-session:${env('GITHUB_APP_CLIENT_SECRET')}`).digest();

export function seal(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
export function unseal(text) {
  try {
    const raw = Buffer.from(text, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    const value = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    return value.expires > Date.now() ? value : null;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    return null;
  }
}
export const cookie = (name, value, seconds, sameSite) => `__Host-${name}=${value}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${seconds}`;
export function readCookie(request, name) {
  const found = (request.headers.get('cookie') ?? '').split(/;\s*/).find((part) => part.startsWith(`__Host-${name}=`));
  return found ? unseal(found.slice(name.length + 8)) : null;
}
export const sessionCookie = (token, seconds) => {
  const life = Math.min(seconds || SESSION_SECONDS, SESSION_SECONDS);
  return cookie('session', seal({ token, expires: Date.now() + life * 1000 }), life, 'Strict');
};
export const same = (a, b) => typeof a === 'string' && typeof b === 'string'
  && timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

// ---------- requests ----------

/** Errors become JSON, writes must come from this site, and the handler gets GitHub with the visitor's own rights. */
export const route = (handler) => async (request) => {
  try {
    if (request.method === 'POST') {
      const origin = request.headers.get('origin');
      if (!origin || new URL(origin).host !== request.headers.get('host')) throw new HttpError(403, 'Sai nguồn gửi');
    }
    const session = readCookie(request, 'session');
    if (!session) throw new HttpError(401, 'Cần đăng nhập');
    return await handler(request, github(session.token));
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

export function repoName(request) {
  const name = new URL(request.url, 'http://localhost').searchParams.get('repo') ?? '';
  const parts = name.split('/');
  if (parts.length !== 2 || !parts.every((p) => /^[\w.-]{1,100}$/.test(p) && !/^\.+$/.test(p))) throw new HttpError(400, 'Tên repo không hợp lệ');
  return name;
}

/** GitHub decides what the visitor may see or do: every call uses their token. */
const github = (token) => async (path, { raw = false, optional = false, data, method } = {}) => {
  const response = await fetch(`https://api.github.com${path}`, {
    method: method ?? (data ? 'POST' : 'GET'),
    body: data && JSON.stringify(data),
    headers: {
      authorization: `Bearer ${token}`,
      accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'baton',
    },
  });
  if (response.status === 404 && optional) return null;
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    console.error('GitHub', response.status, path.split('?')[0], detail);
    if (response.status === 401) throw new HttpError(401, 'Phiên đăng nhập GitHub đã hết hạn');
    if (response.status === 403) throw new HttpError(403, 'GitHub từ chối: bạn hoặc Baton chưa đủ quyền với repo này, hoặc đã gọi quá nhiều lần');
    if (response.status === 404) throw new HttpError(404, 'Không thấy repo, hoặc Baton chưa được cài cho repo này');
    if (response.status === 409) throw new HttpError(409, 'Repo đang trống hoặc vừa thay đổi. Repo cần có ít nhất một commit.');
    throw new HttpError(502, `GitHub báo lỗi ${response.status}`);
  }
  if (response.status === 204) return null;
  return raw ? response.text() : response.json();
};

export async function writableRepo(gh, name) {
  const repo = await gh(`/repos/${name}`);
  if (!repo.permissions?.push) throw new HttpError(403, 'Bạn cần quyền ghi vào repo này');
  return repo;
}
