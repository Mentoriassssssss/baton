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

export async function listFeatures(gh, repo) {
  const [info, folders, runs] = await Promise.all([
    writableRepo(gh, repo), gh(`/repos/${repo}/contents/runs?ref=${STATE}`, { optional: true }), latestRuns(gh, repo)]);
  if (!runs) {
    const [setup] = await gh(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${info.owner.login}:baton/setup`)}`);
    return { configured: false, setup: setup?.html_url ?? null, private: info.private };
  }
  const saved = (folders ?? []).filter((f) => f.type === 'dir' && SLUG.test(f.name)).map((f) => f.name);
  const slugs = [...new Set([...runs.keys(), ...saved])].slice(0, 60);
  const features = await Promise.all(slugs.map(async (slug) => ({
    title: slug, stage: 'ba', waiting: '',
    ...(saved.includes(slug) ? await stateFile(gh, repo, slug, 'summary.json') : {}),
    slug, run: runs.get(slug) ?? null,
  })));
  return { configured: true, private: info.private, branch: info.default_branch, features };
}

export async function getFeature(gh, repo, slug) {
  if (!SLUG.test(slug)) throw new HttpError(400, 'Tên không hợp lệ');
  const [state, runs] = await Promise.all([stateFile(gh, repo, slug, 'state.json'), latestRuns(gh, repo)]);
  const run = runs?.get(slug) ?? null;
  if (!state && !run) throw new HttpError(404, 'Không có feature này');
  if (!state) return { slug, stage: 'ba', waiting: '', run };
  const { idea, stage, waiting, error, tokens, ba, sa, tasks_done, review, checks, ready, pr } = state;
  return { slug, idea, stage, waiting, error, tokens, ba, sa, tasks_done, review, checks, ready, pr, run };
}

export async function dispatch(gh, repo, { action, slug, text = '', pause = true }) {
  if (!SLUG.test(slug ?? '')) throw new HttpError(400, 'Tên ngắn chỉ gồm chữ thường, số và dấu gạch ngang');
  if (typeof text !== 'string' || text.length > 20000) throw new HttpError(400, 'Nội dung dài quá 20.000 ký tự');
  const [info, state, runs] = await Promise.all([writableRepo(gh, repo), stateFile(gh, repo, slug, 'state.json'), latestRuns(gh, repo)]);
  if (!runs) throw new HttpError(409, 'Repo này chưa cài đặt Baton');
  if (runs.get(slug)?.active) throw new HttpError(409, 'Feature này đang chạy');
  if (action === 'new') {
    if (!text.trim()) throw new HttpError(400, 'Hãy mô tả ý tưởng');
    if (state) throw new HttpError(409, 'Tên ngắn này đã dùng, hãy chọn tên khác');
  } else if (action === 'continue') {
    if (!state) throw new HttpError(404, 'Chưa có gì để chạy tiếp');
    if (state.stage === 'done') throw new HttpError(409, 'Feature này đã xong');
    if (text.trim() && !state.waiting) throw new HttpError(409, 'Chỉ góp ý được khi hệ thống đang chờ bạn');
  } else throw new HttpError(400, 'Hành động không hợp lệ');
  await gh(`/repos/${repo}${WORKFLOW}/dispatches`, {
    data: { ref: info.default_branch, inputs: { action, slug, text, pause: String(pause !== false) } },
  });
}
