import { ENGINE, HttpError, writableRepo } from './server.js';

const FIELDS = {
  base_url: [/^https:\/\/[^\s"]{3,300}$/, 'Địa chỉ gateway phải bắt đầu bằng https://'],
  ba: [/^[\w.:/@-]{1,120}$/, 'Tên model BA không hợp lệ'],
  sa: [/^[\w.:/@-]{1,120}$/, 'Tên model SA không hợp lệ'],
  dev: [/^[\w.:/@-]{1,120}$/, 'Tên model Dev không hợp lệ'],
  reviewer: [/^[\w.:/@-]{1,120}$/, 'Tên model Reviewer không hợp lệ'],
  container: [/^[a-z0-9][\w.:/@-]{0,200}$/, 'Tên image Docker không hợp lệ'],
};
const command = (value) => typeof value === 'string' && value.length <= 500 && !/[\u0000-\u001f\u007f]/.test(value);

/** JSON strings are valid TOML basic strings once control characters are ruled out. */
export function configFile(input, base) {
  for (const [name, [pattern, message]] of Object.entries(FIELDS)) {
    if (typeof input[name] !== 'string' || !pattern.test(input[name])) throw new HttpError(400, message);
  }
  if (!command(input.setup ?? '')) throw new HttpError(400, 'Lệnh cài đặt không hợp lệ');
  const checks = input.checks;
  if (!Array.isArray(checks) || !checks.length || checks.length > 10 || !checks.every((c) => command(c) && c.trim())) {
    throw new HttpError(400, 'Cần ít nhất một lệnh kiểm tra, tối đa 10, mỗi dòng một lệnh');
  }
  const s = JSON.stringify;
  return `# Cấu hình Baton cho repo này. Key AI nằm ở secret AI_GATEWAY_KEY, không ghi vào đây.
# Muốn dùng skill riêng: thêm .baton/skills/<ba|auditor|sa|pm|dev|reviewer>/SKILL.md
# Người soát (auditor) dùng model của reviewer, PM dùng model của sa. Muốn đổi: thêm auditor = "..." hoặc pm = "..." vào [models]
skills_dir = "skills"

[gateway]
base_url = ${s(input.base_url)}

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

export const workflowFile = () => `name: baton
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
  group: baton-\${{ inputs.slug }}
jobs:
  baton:
    uses: ${ENGINE}/.github/workflows/run.yml@main
    with:
      action: \${{ inputs.action }}
      slug: \${{ inputs.slug }}
      text: \${{ inputs.text }}
      pause: \${{ inputs.pause }}
    secrets:
      AI_GATEWAY_KEY: \${{ secrets.AI_GATEWAY_KEY }}
`;

const PR_BODY = `PR này cài Baton cho repo. Trước khi chạy feature đầu tiên:

1. Thêm secret \`AI_GATEWAY_KEY\` (Settings → Secrets and variables → Actions).
2. Bật **Allow GitHub Actions to create and approve pull requests** (Settings → Actions → General).
3. Merge PR này.

Workflow gọi tới \`${ENGINE}\`, nhánh \`main\`: người quản lý repo đó có thể thay đổi đoạn mã chạy bằng key và token của bạn.
`;

/** One commit with both files on its own branch. The owner reviews and merges it. */
export async function openSetup(gh, repo, input) {
  const info = await writableRepo(gh, repo);
  const files = { '.baton/config.toml': configFile(input, info.default_branch), '.github/workflows/baton.yml': workflowFile() };
  const at = `/repos/${repo}/git`;
  const head = (await gh(`${at}/ref/heads/${info.default_branch}`)).object.sha;
  const base = await gh(`${at}/commits/${head}`);
  const tree = await gh(`${at}/trees`, { data: { base_tree: base.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) } });
  const commit = await gh(`${at}/commits`, { data: { message: 'Cài đặt Baton', tree: tree.sha, parents: [head] } });
  if (await gh(`${at}/ref/heads/baton/setup`, { optional: true })) await gh(`${at}/refs/heads/baton/setup`, { method: 'PATCH', data: { sha: commit.sha, force: true } });
  else await gh(`${at}/refs`, { data: { ref: 'refs/heads/baton/setup', sha: commit.sha } });
  const [open] = await gh(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${info.owner.login}:baton/setup`)}`);
  return (open ?? await gh(`/repos/${repo}/pulls`, { data: { title: 'Cài đặt Baton', head: 'baton/setup', base: info.default_branch, body: PR_BODY } })).html_url;
}
