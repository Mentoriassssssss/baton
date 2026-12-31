import { parseProject } from './projects.js';
import { HttpError, SLUG, STATE, writableRepo } from './server.js';

const WORKFLOW = '/actions/workflows/baton.yml';

const stateFile = async (gh, repo, slug, name) => {
  const text = await gh(`/repos/${repo}/contents/runs/${slug}/${name}?ref=${STATE}`, { raw: true, optional: true });
  return text === null ? null : JSON.parse(text);
};

/** Newest workflow run for each feature, or null when the workflow is not on GitHub yet. The run name is "<action> <slug>". */
async function latestRuns(gh, repo) {
  const data = await gh(`/repos/${repo}${WORKFLOW}/runs?per_page=50`, { optional: true });
  if (!data) return null;
  const latest = new Map();
  for (const run of data.workflow_runs ?? []) {
    const slug = String(run.display_title).split(' ')[1] ?? '';
    if (SLUG.test(slug) && !latest.has(slug)) {
      latest.set(slug, { active: run.status !== 'completed', failed: run.status === 'completed' && run.conclusion !== 'success', url: run.html_url });
    }
  }
  return latest;
}

/** Decisions that no run has applied yet, as {ticket, decision}. The file name says what is inside: "<time>-<ticket>-<decision>.json". */
async function inbox(gh, repo, slug) {
  const files = await gh(`/repos/${repo}/contents/runs/${slug}/inbox?ref=${STATE}`, { optional: true });
  return decisions((Array.isArray(files) ? files : []).map((f) => f.name));
}
const pending = (state) => (state?.tickets ?? []).some((t) => t.status === 'pending');

const pick = (state) => {
  const { idea, stage, error, tokens, ba, sa, plan, questions, audit, tickets, notices, delivered, task_state, review, checks, ready, pr } = state;
  return { idea, stage, error, tokens, ba, sa, plan, questions, audit, tickets, notices, delivered, task_state, review, checks, ready, pr };
};

/** The few settings the page shows. The runner reads the real file; this only looks for simple `key = "text"` lines. */
function readConfig(text) {
  const value = (key) => {
    const found = new RegExp(`^${key}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`, 'm').exec(text ?? '');
    try { return found ? JSON.parse(found[1]) : ''; } catch { return ''; }
  };
  return Object.fromEntries(['provider', 'base_url', 'ba', 'sa', 'dev', 'reviewer', 'auditor', 'pm', 'container'].map((k) => [k, value(k)]));
}

const decisions = (names) => names.map((name) => /^\d+-(P-\d+|new)-([a-z]+)\.json$/.exec(name)).filter(Boolean).map(([, ticket, decision]) => ({ ticket, decision }));

/** Reads files and folders of the repo with one call. Aliases may only come from this file, and expressions are quoted. */
async function readObjects(gh, repo, fields) {
  const [owner, name] = repo.split('/').map((x) => JSON.stringify(x));
  const { data } = await gh('/graphql', { data: { query: `{ repository(owner: ${owner}, name: ${name}) { ${fields.join(' ')} } }` } });
  if (!data?.repository) throw new HttpError(404, 'Không thấy repo, hoặc Baton chưa được cài cho repo này');
  return data.repository;
}
const blob = (alias, expression) => `${alias}: object(expression: ${JSON.stringify(expression)}) { ... on Blob { text } }`;
const tree = (alias, expression, more = '') => `${alias}: object(expression: ${JSON.stringify(expression)}) { ... on Tree { entries { name type ${more} } } }`;

/** The states of all features, 40 to a call. A file that GitHub cut short is read again by itself. */
async function readStates(gh, repo, slugs) {
  const parts = Array.from({ length: Math.ceil(slugs.length / 40) }, (_, i) => slugs.slice(i * 40, i * 40 + 40));
  const found = await Promise.all(parts.map(async (part) => {
    const files = await readObjects(gh, repo, part.map((slug, i) => blob(`s${i}`, `${STATE}:runs/${slug}/state.json`)));
    return Promise.all(part.map(async (slug, i) => {
      const text = files[`s${i}`]?.text;
      if (!text) return [slug, null];
      try { return [slug, JSON.parse(text)]; } catch { return [slug, await stateFile(gh, repo, slug, 'state.json')]; }
    }));
  }));
  return new Map(found.flat());
}

/** Two rounds to GitHub, however many features there are. Each round costs the visitor about a third of a second. */
export async function getProject(gh, repo) {
  const owner = repo.split('/')[0];
  const [info, runs, [pull], files] = await Promise.all([writableRepo(gh, repo), latestRuns(gh, repo),
    gh(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:baton/setup`)}`),
    readObjects(gh, repo, [blob('project', `${STATE}:project.json`), blob('config', 'HEAD:.baton/config.toml'), blob('setup', 'baton/setup:.baton/config.toml'), tree('skills', 'HEAD:.baton/skills'),
      tree('runs', `${STATE}:runs`, 'object { ... on Tree { entries { name object { ... on Tree { entries { name } } } } } }')])]);
  const project = parseProject(files.project?.text);
  if (!project) throw new HttpError(404, 'Repo này chưa gắn với project nào');
  const base = { ...project, repo, private: info.private, branch: info.default_branch };
  const setup = pull ? { url: pull.html_url, provider: readConfig(files.setup?.text).provider || 'api' } : null;
  if (!runs) return { ...base, configured: false, setup, features: [] };
  const saved = new Map((files.runs?.entries ?? []).filter((f) => f.type === 'tree' && SLUG.test(f.name)).map((f) => [f.name, f.object?.entries ?? []]));
  const slugs = [...new Set([...runs.keys(), ...saved.keys()])].slice(0, 60);
  const states = await readStates(gh, repo, slugs.filter((slug) => saved.get(slug)?.some((x) => x.name === 'state.json')));
  const features = slugs.map((slug) => {
    const state = states.get(slug);
    const waiting = saved.get(slug)?.find((x) => x.name === 'inbox')?.object?.entries ?? [];
    return { stage: 'ba', ...(state ? pick(state) : {}), slug, run: runs.get(slug) ?? null, inbox: pending(state) ? decisions(waiting.map((x) => x.name)) : [] };
  });
  return { ...base, configured: true, setup, config: readConfig(files.config?.text), skills: (files.skills?.entries ?? []).map((x) => x.name), features };
}

export async function getFeature(gh, repo, slug) {
  if (!SLUG.test(slug)) throw new HttpError(400, 'Tên không hợp lệ');
  const [, state, runs, waiting] = await Promise.all([writableRepo(gh, repo), stateFile(gh, repo, slug, 'state.json'), latestRuns(gh, repo), inbox(gh, repo, slug)]);
  const run = runs?.get(slug) ?? null;
  if (!state && !run) throw new HttpError(404, 'Không có feature này');
  return { stage: 'ba', ...(state ? pick(state) : {}), slug, run, inbox: waiting };
}

const start = (gh, repo, info, inputs) => gh(`/repos/${repo}${WORKFLOW}/dispatches`, { data: { ref: info.default_branch, inputs: { text: '', pause: 'true', ...inputs } } });

/**
 * Puts one decision in the inbox on the state branch. A run that is going on picks it up after its current task;
 * otherwise a new run starts. The runner checks the decision again, because the state may have changed since.
 */
async function decide(gh, repo, slug, { ticket, decision, to = '', note = '' }, { info, state, active }) {
  if (typeof note !== 'string' || note.length > 15000) throw new HttpError(400, 'Nội dung dài quá 15.000 ký tự');
  if (!['', 'ba', 'sa', 'delivery'].includes(to)) throw new HttpError(400, 'Nơi nhận không hợp lệ');
  if (decision === 'request') {
    if (!to || !note.trim()) throw new HttpError(400, 'Hãy chọn nơi nhận và ghi nội dung yêu cầu');
  } else {
    if (!['accept', 'forward', 'back', 'reject'].includes(decision)) throw new HttpError(400, 'Quyết định không hợp lệ');
    if (!(state.tickets ?? []).some((t) => t.id === ticket && t.status === 'pending')) throw new HttpError(409, 'Phiếu này không còn chờ duyệt');
    if (['back', 'reject'].includes(decision) && !note.trim()) throw new HttpError(400, 'Hãy ghi lý do để nơi gửi biết phải làm gì');
    if ((await inbox(gh, repo, slug)).some((d) => d.ticket === ticket)) throw new HttpError(409, 'Phiếu này đã có quyết định đang chờ áp dụng');
  }
  const { login } = await gh('/user');
  const id = decision === 'request' ? 'new' : ticket;
  const content = Buffer.from(JSON.stringify({ ticket: id, decision, to, note, by: login })).toString('base64');
  const file = `/repos/${repo}/contents/runs/${slug}/inbox/${Date.now()}-${id}-${decision}.json`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await gh(file, { method: 'PUT', data: { message: `quyết định: ${slug} ${id} ${decision}`, content, branch: STATE } });
      break;
    } catch (error) { // the runner may have pushed to the same branch at that moment
      if (error.status !== 409 || attempt === 3) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 400 * attempt); });
    }
  }
  if (!active) await start(gh, repo, info, { action: 'continue', slug });
}

export async function dispatch(gh, repo, data) {
  const { action, slug, text = '', pause = true } = data;
  if (!SLUG.test(slug ?? '')) throw new HttpError(400, 'Tên ngắn chỉ gồm chữ thường, số và dấu gạch ngang');
  if (typeof text !== 'string' || text.length > 20000) throw new HttpError(400, 'Nội dung dài quá 20.000 ký tự');
  const [info, state, runs] = await Promise.all([writableRepo(gh, repo), stateFile(gh, repo, slug, 'state.json'), latestRuns(gh, repo)]);
  if (!runs) throw new HttpError(409, 'Repo này chưa cài đặt Baton');
  const active = Boolean(runs.get(slug)?.active);
  if (action === 'decide') {
    if (!state) throw new HttpError(404, 'Không có feature này');
    return decide(gh, repo, slug, data, { info, state, active });
  }
  if (active) throw new HttpError(409, 'Feature này đang chạy');
  if (action === 'new') {
    if (!text.trim()) throw new HttpError(400, 'Hãy mô tả ý tưởng');
    if (state) throw new HttpError(409, 'Tên ngắn này đã dùng, hãy chọn tên khác');
    return start(gh, repo, info, { action, slug, text, pause: String(pause !== false) });
  }
  if (action !== 'continue') throw new HttpError(400, 'Hành động không hợp lệ');
  if (!state) throw new HttpError(404, 'Chưa có gì để chạy tiếp');
  return start(gh, repo, info, { action, slug });
}
