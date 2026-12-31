import { ENGINE, HttpError, writableRepo } from './server.js';

/** How the AI is paid for, and the secret that each way needs. */
const PROVIDERS = { api: 'AI_GATEWAY_KEY', 'claude-code': 'CLAUDE_CODE_OAUTH_TOKEN', codex: 'CODEX_AUTH_JSON' };
const MODELS = ['ba', 'sa', 'dev', 'reviewer'];
const BASE_URL = /^https:\/\/[^\s"]{3,300}$/;
const FIELDS = {
  ba: [/^[\w.:/@-]{1,120}$/, 'Tên model BA không hợp lệ'],
  sa: [/^[\w.:/@-]{1,120}$/, 'Tên model SA không hợp lệ'],
  dev: [/^[\w.:/@-]{1,120}$/, 'Tên model Dev không hợp lệ'],
  reviewer: [/^[\w.:/@-]{1,120}$/, 'Tên model Reviewer không hợp lệ'],
  container: [/^[a-z0-9][\w.:/@-]{0,200}$/, 'Tên image Docker không hợp lệ'],
};
const command = (value) => typeof value === 'string' && value.length <= 500 && !/[\u0000-\u001f\u007f]/.test(value);

const s = JSON.stringify; // JSON strings are valid TOML basic strings once control characters are ruled out

function check(input, names) {
  if (!Object.hasOwn(PROVIDERS, input.provider)) throw new HttpError(400, 'Hãy chọn cách chạy AI');
  if (input.provider === 'api' && !(typeof input.base_url === 'string' && BASE_URL.test(input.base_url))) throw new HttpError(400, 'Địa chỉ gateway phải bắt đầu bằng https://');
  for (const name of names) {
    const [pattern, message] = FIELDS[name];
    if (typeof input[name] !== 'string' || !pattern.test(input[name])) throw new HttpError(400, message);
  }
}

const gatewayLines = (input) => [`provider = ${s(input.provider)}`, ...(input.provider === 'api' ? [`base_url = ${s(input.base_url)}`] : [])];

/** Changes only how the AI runs. Everything else the user wrote in the file stays. */
export function updateConfig(text, input) {
  check(input, MODELS);
  const lines = text.split(/\r?\n/);
  const replace = (section, wanted, drop) => {
    const start = lines.findIndex((l) => new RegExp(`^\\s*\\[${section}\\]`).test(l));
    if (start < 0) throw new HttpError(409, `Không thấy mục [${section}] trong .baton/config.toml. Hãy sửa file này trên GitHub.`);
    const next = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
    const end = next < 0 ? lines.length : next;
    const kept = lines.slice(start + 1, end).filter((l) => !drop.some((k) => new RegExp(`^\\s*${k}\\s*=`).test(l)));
    lines.splice(start, end - start, `[${section}]`, ...wanted, ...kept);
  };
  const before = /^\s*provider\s*=\s*"([^"]*)"/m.exec(text)?.[1] ?? 'api';
  replace('gateway', gatewayLines(input), ['provider', ...(input.provider === 'api' ? ['base_url'] : [])]);
  replace('models', MODELS.map((m) => `${m} = ${s(input[m])}`), [...MODELS, ...(before === input.provider ? [] : ['auditor', 'pm'])]); // names of the old service mean nothing to the new one
  return lines.join('\n');
}

export function configFile(input, base) {
  check(input, Object.keys(FIELDS));
  if (!command(input.setup ?? '')) throw new HttpError(400, 'Lệnh cài đặt không hợp lệ');
  const checks = input.checks;
  if (!Array.isArray(checks) || !checks.length || checks.length > 10 || !checks.every((c) => command(c) && c.trim())) {
    throw new HttpError(400, 'Cần ít nhất một lệnh kiểm tra, tối đa 10, mỗi dòng một lệnh');
  }
  return `# Cấu hình Baton cho repo này. Key hoặc token AI nằm ở secret ${PROVIDERS[input.provider]}, không ghi vào đây.
# Muốn dùng skill riêng: thêm .baton/skills/<ba|auditor|sa|pm|dev|reviewer>/SKILL.md
# Người soát (auditor) dùng model của reviewer, PM dùng model của sa. Muốn đổi: thêm auditor = "..." hoặc pm = "..." vào [models]
skills_dir = "skills"

[gateway]
${gatewayLines(input).join('\n')}

[models]
ba = ${s(input.ba)}
sa = ${s(input.sa)}
dev = ${s(input.dev)}
reviewer = ${s(input.reviewer)}

[project]
base = ${s(base)}
container = ${s(input.container)}   # setup và checks chạy trong image này
setup = ${s(input.setup ?? '')}
checks = [${checks.map((c) => s(c)).join(', ')}]
`;
}

/** With Codex, runs of the whole repo wait for each other, because they share one ChatGPT sign-in. */
export const workflowFile = (provider = 'api') => `name: baton
run-name: "\${{ inputs.action }} \${{ inputs.slug }}"
on:
  workflow_dispatch:
    inputs:
      action: { type: choice, options: [new, continue], required: true }
      slug: { type: string, required: true }
      text: { description: "Ý tưởng", type: string, default: "" }
      pause: { description: "Mọi phiếu chờ duyệt ở cổng; tắt thì tự nhận phiếu bàn giao không có gì chặn", type: boolean, default: true }
permissions:
  contents: write
  pull-requests: write
concurrency:
  group: baton${provider === 'codex' ? '' : '-\${{ inputs.slug }}'}
  queue: max
jobs:
  baton:
    uses: ${ENGINE}/.github/workflows/run.yml@main
    with:
      action: \${{ inputs.action }}
      slug: \${{ inputs.slug }}
      text: \${{ inputs.text }}
      pause: \${{ inputs.pause }}
    secrets:
${Object.values(PROVIDERS).map((name) => `      ${name}: \${{ secrets.${name} }}\n`).join('')}`;

const prBody = (provider) => `PR này cài hoặc đổi cấu hình Baton cho repo. Trước khi chạy feature:

1. Thêm secret \`${PROVIDERS[provider]}\` (Settings → Secrets and variables → Actions).
2. Bật **Allow GitHub Actions to create and approve pull requests** (Settings → Actions → General).
3. Merge PR này.

Workflow gọi tới \`${ENGINE}\`, nhánh \`main\`: người quản lý repo đó có thể thay đổi đoạn mã chạy bằng key và token của bạn.${provider === 'codex' ? '\n\nMỗi lúc chỉ một feature chạy, vì mọi lượt dùng chung một đăng nhập ChatGPT.' : ''}
`;

/** One commit with both files on its own branch. The owner reviews and merges it. */
export async function openSetup(gh, repo, input) {
  const info = await writableRepo(gh, repo);
  if (input.provider === 'codex' && !info.private) throw new HttpError(400, 'Gói ChatGPT chỉ dùng được với repo private. Hãy dùng API key hoặc gói Claude.');
  const old = input.update ? await gh(`/repos/${repo}/contents/.baton/config.toml`, { raw: true, optional: true }) : null;
  if (input.update && old === null) throw new HttpError(409, 'Repo chưa có .baton/config.toml');
  const files = { '.baton/config.toml': input.update ? updateConfig(old, input) : configFile(input, info.default_branch), '.github/workflows/baton.yml': workflowFile(input.provider) };
  const at = `/repos/${repo}/git`;
  const head = (await gh(`${at}/ref/heads/${info.default_branch}`)).object.sha;
  const base = await gh(`${at}/commits/${head}`);
  const tree = await gh(`${at}/trees`, { data: { base_tree: base.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) } });
  const commit = await gh(`${at}/commits`, { data: { message: input.update ? 'Đổi cách chạy AI của Baton' : 'Cài đặt Baton', tree: tree.sha, parents: [head] } });
  if (await gh(`${at}/ref/heads/baton/setup`, { optional: true })) await gh(`${at}/refs/heads/baton/setup`, { method: 'PATCH', data: { sha: commit.sha, force: true } });
  else await gh(`${at}/refs`, { data: { ref: 'refs/heads/baton/setup', sha: commit.sha } });
  const [open] = await gh(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${info.owner.login}:baton/setup`)}`);
  const words = { title: input.update ? 'Đổi cách chạy AI của Baton' : 'Cài đặt Baton', body: prBody(input.provider) };
  if (open) await gh(`/repos/${repo}/pulls/${open.number}`, { method: 'PATCH', data: words });
  return (open ?? await gh(`/repos/${repo}/pulls`, { data: { ...words, head: 'baton/setup', base: info.default_branch } })).html_url;
}
