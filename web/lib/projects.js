import { HttpError, STATE, env, writableRepo } from './server.js';

/**
 * A project is a small file, project.json, on the state branch of the repo it is linked to.
 * So GitHub stores it, and whoever can write to the repo shares the project.
 */
const FILE = 'project.json';

async function installedRepos(gh) {
  const { installations } = await gh('/user/installations?per_page=100');
  const lists = await Promise.all(installations.filter((i) => !i.suspended_at)
    .map((i) => gh(`/user/installations/${i.id}/repositories?per_page=100`, { optional: true })));
  return lists.flatMap((l) => l?.repositories ?? []).filter((r) => r.permissions?.push && !r.archived)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

const parse = (text) => {
  try {
    const p = JSON.parse(text);
    return p && typeof p.name === 'string' ? { name: p.name, description: String(p.description ?? ''), created: String(p.created ?? '') } : null;
  } catch { return null; }
};

export async function listProjects(gh) {
  const [user, repos] = await Promise.all([gh('/user'), installedRepos(gh)]);
  const found = new Map();
  for (let i = 0; i < repos.length; i += 50) {
    const part = repos.slice(i, i + 50);
    const query = part.map((r, n) => {
      const [owner, name] = r.full_name.split('/').map((s) => JSON.stringify(s));
      return `r${n}: repository(owner: ${owner}, name: ${name}) { file: object(expression: "${STATE}:${FILE}") { ... on Blob { text } } runs: object(expression: "${STATE}:runs") { ... on Tree { entries { name } } } }`;
    }).join('\n');
    const { data } = await gh('/graphql', { data: { query: `{ ${query} }` } });
    part.forEach((r, n) => {
      const project = parse(data?.[`r${n}`]?.file?.text ?? '');
      if (project) found.set(r.full_name, { ...project, repo: r.full_name, private: r.private, features: data[`r${n}`].runs?.entries?.length ?? 0 });
    });
  }
  return {
    user: user.login,
    projects: [...found.values()].sort((a, b) => b.created.localeCompare(a.created)),
    repos: repos.filter((r) => !found.has(r.full_name)).map((r) => ({ name: r.full_name, private: r.private })),
    install: `https://github.com/apps/${env('GITHUB_APP_SLUG')}/installations/new`,
  };
}

const contents = (repo) => `/repos/${repo}/contents/${FILE}`;
const current = (gh, repo) => gh(`${contents(repo)}?ref=${STATE}`, { optional: true });
const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`).toString('base64');

export async function readProject(gh, repo) {
  const file = await current(gh, repo);
  return file ? parse(Buffer.from(file.content, 'base64').toString('utf8')) : null;
}

export async function saveProject(gh, repo, { name, description = '' }) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > 80) throw new HttpError(400, 'Tên project cần từ 1 đến 80 ký tự');
  if (typeof description !== 'string' || description.length > 500) throw new HttpError(400, 'Mô tả dài quá 500 ký tự');
  await writableRepo(gh, repo);
  const file = await current(gh, repo);
  const old = file && parse(Buffer.from(file.content, 'base64').toString('utf8'));
  const project = { name: clean, description: description.trim(), created: old?.created || new Date().toISOString() };
  if (file || await gh(`/repos/${repo}/git/ref/heads/${STATE}`, { optional: true })) {
    await gh(contents(repo), { method: 'PUT', data: { message: 'project: cập nhật', content: encode(project), branch: STATE, ...(file ? { sha: file.sha } : {}) } });
    return;
  }
  // First project on this repo: a branch of its own, without the history of the code.
  const files = {
    [FILE]: `${JSON.stringify(project, null, 2)}\n`,
    'vercel.json': '{"git":{"deploymentEnabled":false}}\n',
    'README.md': 'Nhánh này do Baton ghi: thông tin project, trạng thái và nhật ký của từng feature. Đừng merge.\n',
  };
  const at = `/repos/${repo}/git`;
  const tree = await gh(`${at}/trees`, { data: { tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) } });
  const commit = await gh(`${at}/commits`, { data: { message: 'project: tạo mới', tree: tree.sha, parents: [] } });
  await gh(`${at}/refs`, { data: { ref: `refs/heads/${STATE}`, sha: commit.sha } });
}

/** Unlinks only. The code, the pull requests and the saved features stay on GitHub. */
export async function removeProject(gh, repo) {
  await writableRepo(gh, repo);
  const file = await current(gh, repo);
  if (file) await gh(contents(repo), { method: 'DELETE', data: { message: 'project: gỡ khỏi Baton', sha: file.sha, branch: STATE } });
}
