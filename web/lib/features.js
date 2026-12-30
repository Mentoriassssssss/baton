import { readProject } from './projects.js';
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
  return (Array.isArray(files) ? files : []).map((f) => /^\d+-(P-\d+|new)-([a-z]+)\.json$/.exec(f.name)).filter(Boolean).map(([, ticket, decision]) => ({ ticket, decision }));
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
  return Object.fromEntries(['base_url', 'ba', 'sa', 'dev', 'reviewer', 'auditor', 'pm', 'container'].map((k) => [k, value(k)]));
}

export async function getProject(gh, repo) {
  const [info, project] = await Promise.all([writableRepo(gh, repo), readProject(gh, repo)]);
  if (!project) throw new HttpError(404, 'Repo này chưa gắn với project nào');
  const base = { ...project, repo, private: info.private, branch: info.default_branch };
  const [folders, runs, config, skills] = await Promise.all([
    gh(`/repos/${repo}/contents/runs?ref=${STATE}`, { optional: true }), latestRuns(gh, repo),
    gh(`/repos/${repo}/contents/.baton/config.toml`, { raw: true, optional: true }), gh(`/repos/${repo}/contents/.baton/skills`, { optional: true })]);
  if (!runs) {
    const [setup] = await gh(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${info.owner.login}:baton/setup`)}`);
    return { ...base, configured: false, setup: setup?.html_url ?? null, features: [] };
  }
  const saved = (folders ?? []).filter((f) => f.type === 'dir' && SLUG.test(f.name)).map((f) => f.name);
  const slugs = [...new Set([...runs.keys(), ...saved])].slice(0, 60);
  const features = await Promise.all(slugs.map(async (slug) => {
    const state = saved.includes(slug) ? await stateFile(gh, repo, slug, 'state.json') : null;
    return { stage: 'ba', ...(state ? pick(state) : {}), slug, run: runs.get(slug) ?? null, inbox: pending(state) ? await inbox(gh, repo, slug) : [] };
  }));
  return { ...base, configured: true, config: readConfig(config), skills: (Array.isArray(skills) ? skills : []).map((x) => x.name), features };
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
