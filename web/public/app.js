const app = document.getElementById('app');
const logout = document.getElementById('logout');
const STAGES = { ba: 'BA phân tích', sa: 'SA thiết kế', dev: 'Dev viết code', review: 'Reviewer', pr: 'Tạo PR' };
let timer;

/** Builds an element. Text always goes in as text, so nothing from AI or GitHub can become HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const list = (items) => el('ul', {}, items.map((i) => el('li', {}, i)));
const link = (url, text) => (/^https:\/\/github\.com\//.test(url ?? '') ? el('a', { href: url, target: '_blank', rel: 'noopener' }, text) : null);

async function api(path, data) {
  const response = await fetch(`/api/${path}`, data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {});
  const result = await response.json().catch(() => ({ error: `Máy chủ trả lời lỗi ${response.status}` }));
  if (response.status === 401) { showWelcome(); throw null; }
  if (!response.ok) throw new Error(result.error);
  return result;
}
const at = (repo, slug) => `?repo=${encodeURIComponent(repo)}${slug ? `&slug=${encodeURIComponent(slug)}` : ''}`;
const field = (label, id, props = {}, hint) => {
  const input = el(props.rows ? 'textarea' : 'input', { id, ...props });
  return { input, nodes: [el('label', { htmlFor: id }, label), input, hint ? el('p', { class: 'muted hint' }, hint) : null] };
};

/** Runs an action from a button or form, with the error shown next to it. */
function submitter(message, work) {
  return async (event) => {
    event.preventDefault();
    const button = event.submitter ?? event.currentTarget;
    button.disabled = true;
    message.textContent = '';
    try { await work(); } catch (error) { if (error) message.textContent = error.message; } finally { button.disabled = false; }
  };
}

function showWelcome() {
  clearTimeout(timer);
  logout.hidden = true;
  const failed = new URLSearchParams(location.search).has('loi');
  app.replaceChildren(el('h1', {}, 'Từ ý tưởng tới Pull Request'),
    el('p', {}, 'Bạn mô tả một feature. AI phân tích yêu cầu, thiết kế, viết code, tự review rồi mở PR. Bạn duyệt và merge.'),
    list(['Agent chạy bằng GitHub Actions trong repo của bạn.', 'Bạn dùng key AI của mình. Key nằm trong secret của repo, Baton không nhận và không lưu.', 'Bạn chọn từng repo mà Baton được truy cập.']),
    failed ? el('p', { class: 'bad', role: 'alert' }, 'Đăng nhập chưa thành công, hãy thử lại.') : '',
    el('div', { class: 'actions' }, el('a', { class: 'button', href: '/api/auth/login' }, 'Đăng nhập bằng GitHub')));
}

async function showRepos() {
  const { user, repos, more, install } = await api('repos');
  app.replaceChildren(el('h1', {}, `Repo của ${user}`),
    ...(repos.length ? repos.map((r) => el('a', { class: 'card', href: `#/${r.name}` }, el('div', { class: 'row' }, el('strong', {}, r.name), el('span', { class: 'muted' }, r.private ? 'Private' : 'Public'))))
      : [el('p', {}, 'Baton chưa được cấp repo nào. Hãy cài Baton và chọn repo bạn muốn dùng.')]),
    more ? el('p', { class: 'muted' }, 'Chỉ hiện 100 repo đầu của mỗi tài khoản. Hãy giới hạn repo cấp cho Baton.') : '',
    el('div', { class: 'actions' }, link(install, repos.length ? 'Thêm hoặc bớt repo' : 'Cài Baton trên GitHub')),
    el('p', { class: 'muted hint' }, 'Đổi repo trên GitHub xong thì tải lại trang này.'));
}

function status(f) {
  if (f.run?.active) return el('span', {}, `Đang chạy: ${STAGES[f.stage] ?? 'hoàn tất'}`);
  if (f.stage === 'done') return el('span', { class: f.ready ? 'good' : 'warn' }, f.ready ? 'PR chờ bạn review' : 'PR nháp, còn vấn đề');
  if (f.error || f.run?.failed) return el('span', { class: 'bad' }, 'Đã dừng vì lỗi');
  if (f.waiting) return el('span', { class: 'warn' }, 'Đang chờ bạn');
  return el('span', { class: 'muted' }, 'Đã dừng');
}

const slugify = (text) => text.replace(/đ/gi, 'd').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6).join('-').slice(0, 50).replace(/-+$/, '');

const PRESETS = {
  node: ['Node.js', 'node:22', 'npm ci', 'npm test'],
  python: ['Python', 'python:3.13', 'python -m venv .venv && .venv/bin/pip install -r requirements.txt', '.venv/bin/python -m pytest'],
  other: ['Khác', '', '', ''],
};

function showSetup(repo, info) {
  const message = el('p', { class: 'bad', role: 'alert' });
  const f = {
    base_url: field('Địa chỉ gateway AI', 'base_url', { type: 'url', required: true, placeholder: 'https://…/v1' }, 'Chuẩn OpenAI (/chat/completions), có hỗ trợ tool calling.'),
    ba: field('Model cho BA', 'ba', { required: true }), sa: field('Model cho SA', 'sa', { required: true }),
    dev: field('Model cho Dev', 'dev', { required: true }), reviewer: field('Model cho Reviewer', 'reviewer', { required: true }, 'Nên khác model của Dev.'),
    container: field('Image Docker', 'container', { required: true, value: PRESETS.node[1] }, 'Code của dự án được cài và test trong image này.'),
    setup: field('Lệnh cài đặt', 'setup', { value: PRESETS.node[2] }, 'Thư viện phải nằm trong thư mục dự án, ví dụ node_modules hoặc .venv, và có trong .gitignore.'),
    checks: field('Lệnh kiểm tra, mỗi dòng một lệnh', 'checks', { rows: 3, required: true, value: PRESETS.node[3] }),
  };
  const preset = el('select', { id: 'preset', onchange: () => ['container', 'setup', 'checks'].forEach((k, i) => { f[k].input.value = PRESETS[preset.value][i + 1]; }) },
    Object.entries(PRESETS).map(([k, v]) => el('option', { value: k }, v[0])));
  const send = submitter(message, async () => {
    const data = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.input.value.trim()]));
    data.checks = data.checks.split('\n').map((c) => c.trim()).filter(Boolean);
    const { url } = await api(`setup${at(repo)}`, data);
    showSetup(repo, { ...info, setup: url });
  });
  const github = `https://github.com/${repo}/settings`;
  app.replaceChildren(el('p', {}, el('a', { href: '#/' }, '← Tất cả repo')), el('h1', {}, `Cài Baton cho ${repo}`),
    info.private ? '' : el('p', { class: 'card warn' }, 'Repo này public: ý tưởng, thiết kế và nhật ký chạy cũng sẽ công khai.'),
    info.setup ? el('section', { class: 'card' }, el('h2', {}, 'Còn ba việc trên GitHub'), el('ol', {},
      el('li', {}, link(`${github}/secrets/actions/new`, 'Thêm secret'), ' tên ', el('code', {}, 'AI_GATEWAY_KEY'), ', giá trị là key AI của bạn.'),
      el('li', {}, link(`${github}/actions`, 'Mở cài đặt Actions'), ', bật “Allow GitHub Actions to create and approve pull requests”.'),
      el('li', {}, link(info.setup, 'Xem và merge PR cài đặt'), '.')),
      el('div', { class: 'actions' }, el('button', { onclick: show }, 'Tôi đã làm xong'))) : '',
    el('form', { class: 'card', onsubmit: send }, el('h2', {}, info.setup ? 'Sửa cấu hình trong PR' : 'Cấu hình'),
      Object.entries(f).slice(0, 5).map(([, v]) => v.nodes), el('label', { htmlFor: 'preset' }, 'Loại dự án'), preset, Object.entries(f).slice(5).map(([, v]) => v.nodes),
      el('p', { class: 'muted hint' }, 'Baton mở một PR thêm hai file vào repo. Chưa có gì thay đổi cho tới khi bạn merge.'),
      el('div', { class: 'actions' }, el('button', {}, info.setup ? 'Cập nhật PR' : 'Tạo PR cài đặt')), message));
}

async function showRepo(repo) {
  const info = await api(`features${at(repo)}`);
  if (!info.configured) return showSetup(repo, info);
  const message = el('p', { class: 'bad', role: 'alert' });
  const idea = field('Mô tả ý tưởng', 'idea', { rows: 5, required: true, maxLength: 20000, placeholder: 'Ví dụ: Cho phép quản trị viên xuất báo cáo doanh thu theo tháng ra Excel.' });
  const slug = field('Tên ngắn, dùng cho tên nhánh', 'slug', { required: true, maxLength: 50, pattern: '[a-z0-9][a-z0-9\\-]*' });
  const pause = el('input', { type: 'checkbox', checked: true });
  let typed = false;
  slug.input.addEventListener('input', () => { typed = slug.input.value !== ''; });
  idea.input.addEventListener('input', () => { if (!typed) slug.input.value = slugify(idea.input.value); });
  app.replaceChildren(el('p', {}, el('a', { href: '#/' }, '← Tất cả repo')), el('h1', {}, repo),
    info.private ? '' : el('p', { class: 'warn' }, 'Repo public: ý tưởng và nhật ký chạy cũng công khai.'),
    el('form', { class: 'card', onsubmit: submitter(message, async () => {
      await api(`features${at(repo)}`, { action: 'new', text: idea.input.value, slug: slug.input.value, pause: pause.checked });
      location.hash = `#/${repo}/${slug.input.value}`;
    }) }, el('h2', {}, 'Feature mới'), idea.nodes, slug.nodes, el('label', { class: 'check' }, pause, 'Dừng để tôi duyệt sau BA và SA'),
      el('div', { class: 'actions' }, el('button', {}, 'Bắt đầu')), message),
    el('h2', {}, 'Các feature'),
    ...(info.features.length ? info.features.map((f) => el('a', { class: 'card', href: `#/${repo}/${f.slug}` }, el('div', { class: 'row' }, el('strong', {}, f.title), status(f)),
      el('div', { class: 'muted' }, [f.slug, f.tasks ? `${f.tasks_done}/${f.tasks} task` : null].filter(Boolean).join(' · '))))
      : [el('p', { class: 'muted' }, 'Chưa có feature nào.')]),
    el('p', {}, link(`https://github.com/${repo}/edit/${info.branch}/.baton/config.toml`, 'Sửa cấu hình trên GitHub')));
}

function decision(repo, f, reload) {
  const message = el('p', { class: 'bad', role: 'alert' });
  const send = (text) => submitter(message, async () => { await api(`features${at(repo)}`, { action: 'continue', slug: f.slug, text }); await reload(true); });
  if (f.run?.active || f.stage === 'done') return null;
  if (!f.waiting || f.error) {
    return el('section', { class: 'card' }, el('h3', { class: 'bad' }, 'Flow đã dừng'), el('p', {}, f.error || 'Lần chạy cuối không hoàn tất. Mở nhật ký để xem nguyên nhân.'),
      f.idea ? el('div', { class: 'actions' }, el('button', { onclick: send('') }, 'Chạy tiếp')) : null, message);
  }
  const blocking = f.waiting === 'ba' ? f.ba.questions.filter((q) => q.blocking) : [];
  const note = el('textarea', { id: 'note', maxLength: 20000 });
  return el('section', { class: 'card' }, el('h3', {}, f.waiting === 'ba' ? 'Duyệt phần phân tích của BA' : 'Duyệt thiết kế của SA'),
    blocking.length ? [el('p', {}, 'Cần bạn quyết định. Bấm Đồng ý nghĩa là dùng phương án đề xuất.'),
      list(blocking.map((q) => [el('strong', {}, q.question), el('div', { class: 'muted' }, `Đề xuất: ${q.recommended}`)]))] : null,
    el('div', { class: 'actions' }, el('button', { onclick: send('') }, 'Đồng ý, chạy tiếp')),
    el('label', { htmlFor: 'note' }, 'Hoặc trả lời, yêu cầu sửa'), note,
    el('div', { class: 'actions' }, el('button', { class: 'quiet', onclick: (event) => (note.value.trim() ? send(note.value)(event) : note.focus()) }, 'Gửi và làm lại bước này')), message);
}

const section = (title, open, ...children) => el('details', { open }, el('summary', {}, title), el('div', {}, children));

function documents(f) {
  const out = [];
  if (f.review) {
    const kinds = { blocking: 'Chặn', important: 'Quan trọng', nit: 'Nhỏ' };
    out.push(section(`Review (${f.review.findings.length} nhận xét)`, true, el('p', {}, f.review.summary),
      list(f.review.coverage.map((c) => [el('strong', {}, `${c.id}: ${{ met: 'đạt', partial: 'đạt một phần', missing: 'chưa có' }[c.status]}`), el('div', { class: 'muted' }, c.evidence)])),
      list(f.review.findings.map((x) => [el('strong', {}, `${kinds[x.severity]}: ${x.title}`), el('div', {}, x.detail), el('code', {}, x.file)])),
      list((f.checks ?? []).map((c) => el('span', { class: c.passed ? 'good' : 'bad' }, `${c.passed ? 'Đạt' : 'Lỗi'}: ${c.command}`)))));
  }
  if (f.sa) {
    const done = new Set(f.tasks_done ?? []);
    out.push(section(`Task (${done.size}/${f.sa.tasks.length} xong)`, f.stage === 'dev' || f.waiting === 'sa',
      list(f.sa.tasks.map((t) => [el('strong', {}, `${done.has(t.id) ? '✓ ' : ''}${t.id} ${t.title}`), el('div', { class: 'muted' }, t.description)]))));
    out.push(section('Thiết kế', f.waiting === 'sa', el('p', {}, f.sa.overview),
      list(f.sa.decisions.map((d) => [el('strong', {}, d.title), el('div', {}, d.reason)])),
      list(f.sa.components.map((c) => [el('strong', {}, c.name), el('div', {}, c.change)])),
      f.sa.risks.length ? [el('h3', {}, 'Rủi ro'), list(f.sa.risks)] : null));
  }
  if (f.ba) {
    out.push(section(`Yêu cầu (${f.ba.requirements.length})`, f.waiting === 'ba', el('p', {}, f.ba.summary),
      list(f.ba.requirements.map((r) => [el('strong', {}, `${r.id} `), r.text, r.quote ? null : el('span', { class: 'warn' }, ' (AI giả định)')])),
      f.ba.out_of_scope.length ? [el('h3', {}, 'Không làm'), list(f.ba.out_of_scope)] : null));
    out.push(section(`User stories (${f.ba.stories.length})`, f.waiting === 'ba',
      f.ba.stories.map((s) => [el('p', {}, el('strong', {}, s.id), ` Là ${s.as_a}, tôi muốn ${s.i_want}, để ${s.so_that}.`), list(s.acceptance)])));
  }
  if (f.idea) out.push(section('Ý tưởng ban đầu', false, el('p', {}, f.idea)));
  return out;
}

let shown = '';
async function showFeature(repo, slug, force = false) {
  const f = await api(`features${at(repo, slug)}`);
  if (location.hash !== `#/${repo}/${slug}`) return;
  timer = setTimeout(() => showFeature(repo, slug).catch(() => {}), f.run?.active || force ? 10000 : 60000);
  const key = JSON.stringify(f);
  if (key === shown && !force) return; // nothing new: keep what the person is typing or has opened
  if (document.getElementById('note')?.value.trim() && !force) return;
  shown = key;
  const order = Object.keys(STAGES);
  const now = f.stage === 'done' ? order.length : order.indexOf(f.stage);
  app.replaceChildren(el('p', {}, el('a', { href: `#/${repo}` }, `← ${repo}`)),
    el('h1', {}, f.ba?.title ?? slug), el('p', {}, status(f)),
    el('ol', { class: 'steps' }, order.map((s, i) => el('li', { class: i < now ? 'done' : i === now ? 'now' : '' }, `${i < now ? '✓ ' : ''}${STAGES[s]}`))),
    force ? el('p', { role: 'status' }, 'Đã gửi. GitHub cần vài giây để bắt đầu chạy.') : '',
    f.pr ? el('p', {}, link(f.pr.url, `Mở Pull Request #${f.pr.number} để review và merge`)) : '',
    force ? '' : decision(repo, f, (sent) => showFeature(repo, slug, sent)) ?? '',
    ...documents(f),
    el('p', { class: 'muted' }, link(f.run?.url, 'Nhật ký chạy'), f.tokens ? ` · ${f.tokens.toLocaleString('vi-VN')} token` : ''));
}

async function show() {
  clearTimeout(timer);
  shown = '';
  const [owner, name, slug] = location.hash.slice(2).split('/');
  const repo = name && `${owner}/${name}`;
  try {
    if (slug) await showFeature(repo, slug); else if (repo) await showRepo(repo); else await showRepos();
    logout.hidden = false;
  } catch (error) {
    if (!error) return;
    app.replaceChildren(el('h1', {}, 'Chưa tải được'), el('p', { class: 'bad', role: 'alert' }, error.message),
      slug ? el('p', { class: 'muted' }, 'Nếu bạn vừa tạo feature, GitHub cần vài giây để bắt đầu.') : '',
      el('div', { class: 'actions' }, el('button', { onclick: show }, 'Thử lại'), el('a', { href: '#/' }, 'Tất cả repo')));
    if (slug) timer = setTimeout(show, 8000);
  }
}
logout.addEventListener('click', async () => { await api('auth/logout', {}).catch(() => {}); showWelcome(); });
addEventListener('hashchange', show);
show();
