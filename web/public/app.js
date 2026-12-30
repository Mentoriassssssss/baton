const app = document.getElementById('app');
const side = document.getElementById('side');
const menu = document.getElementById('menu');
const STAGES = { ba: 'BA phân tích', sa: 'SA thiết kế', plan: 'PM chia task', dev: 'Dev viết code', review: 'Reviewer', pr: 'Tạo PR' };
let timer;
let known = []; // projects for the switcher
let user = '';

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

const home = (repo, page = '') => `#/p/${repo}${page && `/${page}`}`;
const alertBox = () => el('p', { class: 'bad', role: 'alert' });
const heading = (title, text, action) => el('div', { class: 'heading' }, el('div', {}, el('h1', {}, title), text ? el('p', { class: 'muted' }, text) : null), action);
const empty = (title, text, action) => el('div', { class: 'empty' }, el('h2', {}, title), el('p', { class: 'muted' }, text), action);
/** A table that becomes stacked rows on a phone. Cells are text or elements. */
const table = (caption, heads, rows) => el('table', {}, el('caption', { class: 'sr' }, caption), el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col' }, h)))),
  el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el('td', { 'data-label': heads[i] }, c))))));
const day = (text) => (text ? new Date(text).toLocaleDateString('vi-VN') : '');
const titleOf = (f) => f.ba?.title ?? f.slug;
const linkTo = (repo, f) => el('a', { href: home(repo, `f/${f.slug}`) }, titleOf(f));

// ---------- menu ----------

const MENU = [
  ['', 'Tổng quan'], ['ideas', 'Ý tưởng'],
  ['Yêu cầu'], ['ba', 'Tài liệu BA'], ['questions', 'Câu hỏi'],
  ['Thiết kế kỹ thuật'], ['sa', 'Tài liệu SA'],
  ['Thực hiện'], ['tasks', 'Bảng task'], ['delivery', 'Tiến độ feature'],
  ['Thiết lập'], ['agents', 'Đội agent'], ['settings', 'Cài đặt project'],
];

function drawMenu(repo, page) {
  menu.hidden = false;
  side.hidden = false;
  side.classList.remove('open');
  menu.setAttribute('aria-expanded', 'false');
  const choose = el('select', { 'aria-label': 'Đổi project', onchange: () => { location.hash = choose.value; } },
    el('option', { value: '#/' }, 'Tất cả project'), known.map((p) => el('option', { value: home(p.repo), selected: p.repo === repo }, p.name)));
  side.replaceChildren(el('a', { class: 'brand', href: '#/' }, 'Baton'), choose,
    repo ? el('ul', {}, MENU.map(([key, label]) => (label
      ? el('li', {}, el('a', { href: home(repo, key), ...(key === page ? { 'aria-current': 'page' } : {}) }, label))
      : el('li', { class: 'group' }, key)))) : el('ul', {}, el('li', {}, el('a', { href: '#/', 'aria-current': 'page' }, 'Project'))),
    el('div', { class: 'me' }, el('span', {}, user), el('button', { class: 'quiet', onclick: async () => { await api('auth/logout', {}).catch(() => {}); showWelcome(); } }, 'Đăng xuất')));
}
menu.addEventListener('click', () => menu.setAttribute('aria-expanded', String(side.classList.toggle('open'))));

function showWelcome() {
  clearTimeout(timer);
  side.hidden = true;
  menu.hidden = true;
  known = [];
  const failed = new URLSearchParams(location.search).has('loi');
  app.replaceChildren(el('h1', {}, 'Từ ý tưởng tới Pull Request'),
    el('p', {}, 'Tạo project, nối với repo GitHub, rồi mô tả feature. AI phân tích yêu cầu, thiết kế, viết code, tự review và mở PR. Bạn duyệt và merge.'),
    list(['Agent chạy bằng GitHub Actions trong repo của bạn.', 'Bạn dùng key AI của mình. Key nằm trong secret của repo, Baton không nhận và không lưu.', 'Bạn chọn từng repo mà Baton được truy cập.']),
    failed ? el('p', { class: 'bad', role: 'alert' }, 'Đăng nhập chưa thành công, hãy thử lại.') : '',
    el('div', { class: 'actions' }, el('a', { class: 'button', href: '/api/auth/login' }, 'Đăng nhập bằng GitHub')));
}

// ---------- projects ----------

async function loadProjects() {
  const data = await api('projects');
  known = data.projects;
  user = data.user;
  return data;
}

async function showProjects() {
  const { projects, repos, install } = await loadProjects();
  drawMenu(null);
  const open = el('button', { onclick: () => { dialog.showModal(); } }, 'Project mới');
  const message = alertBox();
  const name = field('Tên project', 'name', { required: true, maxLength: 80, placeholder: 'Ví dụ: Cửa hàng online' });
  const about = field('Mô tả ngắn, không bắt buộc', 'about', { rows: 2, maxLength: 500 });
  const repo = el('select', { id: 'repo', required: true }, repos.map((r) => el('option', { value: r.name }, `${r.name}${r.private ? '' : ' (public)'}`)));
  const dialog = el('dialog', { 'aria-labelledby': 'new-title' }, el('form', { onsubmit: submitter(message, async () => {
    await api(`projects${at(repo.value)}`, { name: name.input.value, description: about.input.value });
    known = []; // so the switcher picks up the new project
    dialog.close();
    location.hash = home(repo.value);
  }) }, el('h2', { id: 'new-title' }, 'Project mới'), name.nodes, about.nodes, el('label', { htmlFor: 'repo' }, 'Repo GitHub'),
    repos.length ? repo : el('p', { class: 'warn' }, 'Chưa có repo nào còn trống để nối.'),
    el('p', { class: 'muted hint' }, 'Không thấy repo cần tìm? ', link(install, 'Cấp thêm repo cho Baton'), ' rồi tải lại trang. Mỗi repo gắn với một project.'),
    el('div', { class: 'actions' }, el('button', { disabled: !repos.length }, 'Tạo project'), el('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, 'Hủy')), message));
  app.replaceChildren(heading('Project', 'Các project bạn có quyền ghi trên GitHub.', open),
    projects.length ? table('Danh sách project', ['Tên', 'Repo GitHub', 'Feature', 'Ngày tạo'], projects.map((p) => [
      [el('a', { href: home(p.repo) }, p.name), p.description ? el('div', { class: 'muted' }, p.description) : null],
      [link(`https://github.com/${p.repo}`, p.repo), p.private ? null : el('span', { class: 'warn' }, ' public')], String(p.features), day(p.created)]))
      : empty('Chưa có project nào', repos.length ? 'Tạo project đầu tiên và chọn repo GitHub cho nó.' : 'Trước tiên hãy cấp cho Baton ít nhất một repo GitHub.',
        repos.length ? null : link(install, 'Cài Baton trên GitHub')), dialog);
}

// ---------- pages of a project ----------

const count = (label, value, page, repo) => el('a', { class: 'number', href: home(repo, page) }, el('span', { class: 'muted' }, label), el('strong', {}, String(value)));
const needsYou = (f) => !f.run?.active && (f.waiting || f.error || f.run?.failed || f.stage === 'done');
const questions = (p) => p.features.flatMap((f) => (f.questions ?? []).map((q) => ({ ...q, feature: f })));
const waitsFor = (f, q) => q.status === 'open' && f.waiting === q.stage;
const guessed = (ba) => ba.requirements.filter((r) => !(r.rules ?? []).some((id) => ba.rules.find((x) => x.id === id)?.quote));

function pageHome(p) {
  const todo = p.features.filter(needsYou);
  return [heading(p.name, p.description || `Nối với ${p.repo}`, p.configured ? el('a', { class: 'button', href: home(p.repo, 'ideas') }, 'Ý tưởng mới') : null),
    p.configured ? '' : el('section', { class: 'card warn' }, el('h2', {}, 'Chưa chạy được agent'), el('p', {}, p.setup ? 'PR cài đặt đang chờ bạn hoàn tất trên GitHub.' : 'Cần cấu hình gateway AI và lệnh kiểm tra cho repo.'),
      el('div', { class: 'actions' }, el('a', { class: 'button', href: home(p.repo, 'settings') }, 'Hoàn tất cài đặt'))),
    el('section', { class: 'card' }, el('h2', {}, 'Cần bạn xử lý'), todo.length ? el('ul', { class: 'plain' }, todo.map((f) => el('li', { class: 'row' }, linkTo(p.repo, f), status(f)))) : el('p', { class: 'muted' }, 'Hiện không có gì chờ bạn.')),
    el('div', { class: 'numbers' }, count('Feature', p.features.length, 'delivery', p.repo), count('Đang chạy', p.features.filter((f) => f.run?.active).length, 'delivery', p.repo),
      count('Chờ duyệt', p.features.filter((f) => f.waiting).length, 'delivery', p.repo), count('PR đã mở', p.features.filter((f) => f.pr).length, 'delivery', p.repo),
      count('Câu hỏi chờ bạn', questions(p).filter((q) => waitsFor(q.feature, q)).length, 'questions', p.repo))];
}

function pageIdeas(p) {
  if (!p.configured) return [heading('Ý tưởng'), empty('Chưa chạy được agent', 'Hoàn tất cài đặt project trước khi gửi ý tưởng.', el('a', { class: 'button', href: home(p.repo, 'settings') }, 'Mở cài đặt'))];
  const message = alertBox();
  const idea = field('Mô tả ý tưởng', 'idea', { rows: 5, required: true, maxLength: 20000, placeholder: 'Ví dụ: Cho phép quản trị viên xuất báo cáo doanh thu theo tháng ra Excel.' });
  const slug = field('Tên ngắn, dùng cho tên nhánh', 'slug', { required: true, maxLength: 50, pattern: '[a-z0-9][a-z0-9\\-]*' });
  const pause = el('input', { type: 'checkbox', checked: true });
  let typed = false;
  slug.input.addEventListener('input', () => { typed = slug.input.value !== ''; });
  idea.input.addEventListener('input', () => { if (!typed) slug.input.value = slugify(idea.input.value); });
  return [heading('Ý tưởng', 'Mỗi ý tưởng thành một feature, đi từ yêu cầu tới Pull Request.'),
    p.private ? '' : el('p', { class: 'warn' }, 'Repo public: ý tưởng và nhật ký chạy cũng công khai.'),
    el('form', { class: 'card', onsubmit: submitter(message, async () => {
      await api(`features${at(p.repo)}`, { action: 'new', text: idea.input.value, slug: slug.input.value, pause: pause.checked });
      location.hash = home(p.repo, `f/${slug.input.value}`);
    }) }, idea.nodes, slug.nodes, el('label', { class: 'check' }, pause, 'Dừng để tôi duyệt sau BA, SA và khi chia task'), el('div', { class: 'actions' }, el('button', {}, 'Bắt đầu')), message),
    p.features.length ? table('Các ý tưởng đã gửi', ['Ý tưởng', 'Trạng thái'], p.features.map((f) => [[linkTo(p.repo, f), el('div', { class: 'muted clip' }, f.idea ?? '')], status(f)])) : ''];
}

const approval = (f, step) => (f.waiting === step ? el('span', { class: 'warn' }, 'Chờ bạn duyệt') : f.stage === step ? el('span', { class: 'muted' }, 'Đang viết') : el('span', { class: 'good' }, 'Đã qua bước này'));

const openPoints = (f, stage) => String((f.audit?.[stage]?.open.length ?? 0) + (f.questions ?? []).filter((q) => q.stage === stage && q.status !== 'answered').length);

function pageBa(p) {
  const rows = p.features.filter((f) => f.ba?.rules);
  return [heading('Tài liệu BA', 'Rules, yêu cầu và user stories của từng feature.'), rows.length ? table('Tài liệu BA', ['Tài liệu', 'Rules', 'Yêu cầu', 'AI giả định', 'Chưa ai xác nhận', 'Trạng thái'], rows.map((f) => [
    linkTo(p.repo, f), String(f.ba.rules.length), String(f.ba.requirements.length), String(guessed(f.ba).length), openPoints(f, 'ba'), approval(f, 'ba')]))
    : empty('Chưa có tài liệu BA', 'Gửi một ý tưởng để BA bắt đầu phân tích.')];
}
const ANSWER = { answered: ['good', 'Bạn đã quyết định'], assumed: ['warn', 'Chưa ai xác nhận'], open: ['muted', 'Chưa trả lời'] };
function pageQuestions(p) {
  const rows = questions(p).sort((a, b) => waitsFor(b.feature, b) - waitsFor(a.feature, a) || b.blocking - a.blocking);
  return [heading('Câu hỏi', 'Điều BA, SA hoặc người soát chưa rõ. Câu bạn không trả lời sẽ dùng phương án đề xuất và ghi rõ là chưa ai xác nhận.'), rows.length ? table('Câu hỏi', ['Câu hỏi', 'Đang dùng', 'Trạng thái', 'Feature'], rows.map((q) => [
    [q.question, q.blocking ? el('div', { class: 'warn' }, 'Câu chặn') : null], q.answer || q.recommended,
    waitsFor(q.feature, q) ? el('span', { class: 'warn' }, 'Chờ bạn trả lời') : el('span', { class: ANSWER[q.status][0] }, ANSWER[q.status][1]), linkTo(p.repo, q.feature)]))
    : empty('Không có câu hỏi nào', 'Câu hỏi sẽ hiện ở đây khi có điều cần bạn quyết định.')];
}
function pageSa(p) {
  const rows = p.features.filter((f) => f.sa);
  return [heading('Tài liệu SA', 'Thiết kế của từng feature.'), rows.length ? table('Tài liệu SA', ['Tài liệu', 'Quyết định', 'Thành phần', 'Rủi ro', 'Chưa ai xác nhận', 'Trạng thái'], rows.map((f) => [
    linkTo(p.repo, f), String(f.sa.decisions.length), String(f.sa.components.length), String(f.sa.risks.length), openPoints(f, 'sa'), approval(f, 'sa')]))
    : empty('Chưa có tài liệu SA', 'SA thiết kế sau khi bạn duyệt phần BA.')];
}
function pageDelivery(p) {
  const columns = [['BA', ['ba']], ['SA', ['sa']], ['Chia task', ['plan']], ['Dev', ['dev']], ['Review', ['review', 'pr']], ['Có PR', ['done']]];
  return [heading('Tiến độ feature', 'Feature đang ở bước nào.'), el('div', { class: 'board' }, columns.map(([label, stages]) => {
    const cards = p.features.filter((f) => stages.includes(f.stage));
    return el('section', {}, el('h2', {}, `${label} `, el('span', { class: 'muted' }, String(cards.length))), cards.map((f) => el('div', { class: 'card' }, linkTo(p.repo, f), el('div', {}, status(f)),
      f.plan ? el('div', { class: 'muted' }, taskCount(f)) : null, f.pr ? link(f.pr.url, `PR #${f.pr.number}`) : null)));
  }))];
}

// ---------- tasks: board and flow ----------

const COLUMNS = [['waiting', 'Đang đợi'], ['ready', 'Sẵn sàng'], ['running', 'Đang chạy'], ['failed', 'Cần xem'], ['done', 'Xong']];
const LABEL = Object.fromEntries(COLUMNS);
const taskCount = (f) => `${Object.values(f.task_state ?? {}).filter((t) => t.status === 'done').length}/${f.plan.tasks.length} task xong`;
let taskView = 'board';
let taskFeature = '';

/** Status of every task, and which tasks it still waits for. */
function taskInfo(f) {
  const saved = f.task_state ?? {};
  const isDone = (id) => saved[id]?.status === 'done';
  return new Map(f.plan.tasks.map((t) => {
    const waits = t.depends_on.filter((d) => !isDone(d));
    const now = saved[t.id]?.status;
    const state = now === 'running' && !f.run?.active ? 'failed' : now ?? (waits.length ? 'waiting' : 'ready');
    return [t.id, { state, waits, opens: f.plan.tasks.filter((x) => x.depends_on.includes(t.id)).map((x) => x.id), ...saved[t.id] }];
  }));
}

function openTask(repo, f, t, info) {
  const i = info.get(t.id);
  const row = (name, value) => (value ? [el('dt', {}, name), el('dd', {}, value)] : null);
  const dialog = el('dialog', { 'aria-labelledby': 'task-title', onclose: () => dialog.remove() }, el('h2', { id: 'task-title' }, `${t.id} ${t.title}`),
    el('p', { class: `state ${i.state}` }, LABEL[i.state]), i.state === 'failed' ? el('p', { class: 'bad' }, i.error || 'Lần chạy dừng giữa chừng. Bấm Chạy tiếp ở trang feature để làm lại task này.') : null,
    i.passed === false ? el('p', { class: 'warn' }, 'Xong nhưng lệnh kiểm tra còn lỗi. Reviewer sẽ yêu cầu sửa.') : null,
    el('p', {}, t.description), el('h3', {}, 'Xong khi'), list(t.done_when),
    el('dl', {}, row('Đang đợi', i.waits.join(', ')), row('Phụ thuộc', t.depends_on.join(', ') || 'Không'), row('Mở khóa cho', i.opens.join(', ')), row('Phủ yêu cầu', t.covers.join(', ')),
      row('File', t.files.join(', ')), row('Commit', i.commit ? link(`https://github.com/${repo}/commit/${i.commit}`, i.commit.slice(0, 7)) : null)),
    el('form', { method: 'dialog', class: 'actions' }, el('button', { class: 'quiet' }, 'Đóng')));
  document.body.append(dialog);
  dialog.showModal();
}

function boardView(repo, f, info) {
  return el('div', { class: 'board five' }, COLUMNS.map(([state, label]) => {
    const cards = f.plan.tasks.filter((t) => info.get(t.id).state === state);
    return el('section', { class: 'lane' }, el('h2', {}, `${label} `, el('span', { class: 'muted' }, String(cards.length))), cards.map((t) => el('button', { class: `ticket ${state}`, onclick: () => openTask(repo, f, t, info) },
      el('span', { class: 'muted' }, t.id), el('strong', {}, t.title),
      state === 'waiting' ? el('span', { class: 'muted' }, `Đợi ${info.get(t.id).waits.join(', ')}`) : null,
      info.get(t.id).passed === false ? el('span', { class: 'warn' }, 'Kiểm tra còn lỗi') : null)));
  }));
}

/** Places tasks in columns. A link that skips a column gets a lane of its own there, so it never runs behind another task. */
function layout(tasks, { W, H, GAP, ROW, TOP }) {
  const level = new Map();
  for (let left = tasks; left.length;) {
    const next = left.filter((t) => !t.depends_on.every((d) => level.has(d)));
    if (next.length === left.length) throw new Error('Kế hoạch có vòng lặp phụ thuộc'); // Baton checks this before saving a plan
    left.filter((t) => !next.includes(t)).forEach((t) => level.set(t.id, Math.max(-1, ...t.depends_on.map((d) => level.get(d))) + 1));
    left = next;
  }
  const columns = Array.from({ length: Math.max(...level.values()) + 1 }, () => []);
  const links = [];
  for (const t of tasks) {
    const node = { id: t.id, h: H, from: [] };
    columns[level.get(t.id)].push(node);
    for (const d of t.depends_on) {
      const via = [];
      for (let x = level.get(d) + 1; x < level.get(t.id); x += 1) {
        const lane = { id: `${d}>${t.id}@${x}`, h: 10, from: [via.at(-1)?.id ?? d] };
        columns[x].push(lane);
        via.push(lane);
      }
      node.from.push(via.at(-1)?.id ?? d);
      links.push({ from: d, to: t.id, via: via.map((v) => v.id) });
    }
  }
  const tall = Math.max(...columns.map((c) => c.reduce((sum, n) => sum + n.h + ROW, 0)));
  const spot = new Map();
  columns.forEach((column, x) => {
    const middle = (n) => (n.from.length ? n.from.reduce((sum, d) => sum + spot.get(d).mid, 0) / n.from.length : 0);
    let y = TOP + (tall - column.reduce((sum, n) => sum + n.h + ROW, 0)) / 2;
    column.map((n) => [middle(n), n]).sort((a, b) => a[0] - b[0]).forEach(([, n]) => {
      spot.set(n.id, { x: x * (W + GAP), y, mid: y + n.h / 2 });
      y += n.h + ROW;
    });
  });
  return { spot, links, waves: columns.map((c) => c.filter((n) => level.has(n.id)).length), width: columns.length * (W + GAP) - GAP + 4, height: TOP + tall };
}

function flowView(repo, f, info) {
  const size = { W: 200, H: 84, GAP: 70, ROW: 20, TOP: 46 };
  const { W, H, GAP } = size;
  const { spot, links, waves, width, height } = layout(f.plan.tasks, size);
  const shape = (tag, props) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); Object.entries(props).forEach(([k, v]) => node.setAttribute(k, v)); return node; };
  const svg = shape('svg', { width, height, 'aria-hidden': 'true' });
  const marker = shape('marker', { id: 'arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' });
  marker.append(shape('path', { d: 'M0 0L8 4L0 8z' }));
  svg.append(marker);
  const lines = links.map(({ from, to, via }) => {
    let { x, mid } = spot.get(from);
    let d = `M${x + W} ${mid}`;
    for (const id of [...via, to]) {
      const next = spot.get(id);
      const end = next.x - (id === to ? 2 : 0);
      d += `C${x + W + GAP / 2} ${mid} ${end - GAP / 2} ${next.mid} ${end} ${next.mid}`;
      if (id !== to) d += `H${next.x + W}`;
      ({ x, mid } = next);
    }
    const line = shape('path', { class: info.get(from).state === 'done' ? 'met' : '', 'marker-end': 'url(#arrow)', d });
    svg.append(line);
    return { line, ends: [from, to] };
  });
  const light = (id) => lines.forEach(({ line, ends }) => line.classList.toggle('lit', ends.includes(id)));
  const box = el('div', { class: 'flow' }, svg,
    waves.map((n, x) => { const head = el('div', { class: 'wave' }, `Đợt ${x + 1}`, el('span', { class: 'muted' }, n > 1 ? ` · ${n} task song song` : '')); head.style.left = `${x * (W + GAP)}px`; return head; }),
    f.plan.tasks.map((t) => {
      const i = info.get(t.id);
      const node = el('button', { class: `ticket ${i.state}`, onclick: () => openTask(repo, f, t, info), onmouseenter: () => light(t.id), onmouseleave: () => light(''), onfocus: () => light(t.id), onblur: () => light('') },
        el('span', { class: 'row' }, el('span', { class: 'muted' }, t.id), el('span', { class: `state ${i.state}` }, LABEL[i.state])), el('strong', { class: 'clip' }, t.title),
        t.depends_on.length ? el('span', { class: 'sr' }, `Phụ thuộc ${t.depends_on.join(', ')}`) : null);
      Object.assign(node.style, { left: `${spot.get(t.id).x}px`, top: `${spot.get(t.id).y}px`, width: `${W}px`, height: `${H}px` });
      return node;
    }));
  Object.assign(box.style, { width: `${width}px`, height: `${height}px` });
  return [el('div', { class: 'scroll', tabIndex: 0, role: 'region', 'aria-label': 'Sơ đồ luồng task' }, box),
    el('p', { class: 'muted hint' }, 'Mũi tên đi từ task phải xong trước tới task đợi nó. Task cùng một đợt không phụ thuộc nhau nên chạy song song được.')];
}

function taskPanel(repo, f) {
  const info = taskInfo(f);
  const place = el('div', {});
  const tab = (key, label) => el('button', { type: 'button', class: 'quiet', onclick: () => { taskView = key; draw(); } }, label);
  const tabs = { board: tab('board', 'Bảng'), flow: tab('flow', 'Sơ đồ luồng') };
  const draw = () => {
    Object.entries(tabs).forEach(([key, button]) => button.setAttribute('aria-pressed', String(key === taskView)));
    place.replaceChildren(...[taskView === 'board' ? boardView(repo, f, info) : flowView(repo, f, info)].flat());
  };
  draw();
  return el('div', {}, el('div', { class: 'row' }, el('span', { class: 'muted' }, taskCount(f)), el('div', { class: 'tabs', role: 'group', 'aria-label': 'Cách xem' }, Object.values(tabs))), place);
}

function pageTasks(p, reload) {
  const rows = p.features.filter((f) => f.plan);
  if (!rows.length) return [heading('Bảng task'), empty('Chưa có task nào', 'PM chia task sau khi bạn duyệt thiết kế của SA.')];
  const f = rows.find((x) => x.slug === taskFeature) ?? rows.find((x) => x.run?.active) ?? rows[0];
  const choose = el('select', { id: 'feature', onchange: () => { taskFeature = choose.value; reload(); } }, rows.map((x) => el('option', { value: x.slug, selected: x === f }, titleOf(x))));
  return [heading('Bảng task', 'Task nào đang chạy, task nào đợi task nào.'), el('div', { class: 'pick' }, el('label', { htmlFor: 'feature' }, 'Feature'), choose, linkTo(p.repo, f), status(f)), taskPanel(p.repo, f)];
}

function pageAgents(p) {
  const team = [['ba', 'BA', 'Tách ý tưởng thành rules, yêu cầu và user stories'], ['auditor', 'Người soát', 'Tìm điểm mù và mâu thuẫn trong tài liệu BA, SA'], ['sa', 'SA', 'Thiết kế giải pháp'], ['pm', 'PM', 'Chia task và xác định task nào đợi task nào'], ['dev', 'Dev', 'Viết code và test, commit từng task'], ['reviewer', 'Reviewer', 'Đối chiếu code với yêu cầu, trả về sửa, nhận xét trên PR']];
  const file = (path) => `https://github.com/${p.repo}/${path}`;
  return [heading('Đội agent', 'Model và skill của từng vai trò trong project này.'), p.configured ? table('Đội agent', ['Agent', 'Model', 'Skill'], team.map(([key, name, job]) => [
    [el('strong', {}, name), el('div', { class: 'muted' }, job)], p.config[key] || { auditor: 'Theo model của Reviewer', pm: 'Theo model của SA' }[key] || 'Xem trong file cấu hình',
    p.skills.includes(key) ? link(file(`tree/${p.branch}/.baton/skills/${key}`), 'Skill riêng') : [el('span', {}, 'Mặc định '), link(file(`new/${p.branch}?filename=.baton/skills/${key}/SKILL.md`), 'Thêm skill riêng')]]))
    : empty('Chưa có cấu hình', 'Chọn model khi cài đặt project.', el('a', { class: 'button', href: home(p.repo, 'settings') }, 'Mở cài đặt')),
    p.configured ? el('p', {}, link(file(`edit/${p.branch}/.baton/config.toml`), 'Đổi model trên GitHub')) : ''];
}

const PRESETS = {
  node: ['Node.js', 'node:22', 'npm ci', 'npm test'],
  python: ['Python', 'python:3.13', 'python -m venv .venv && .venv/bin/pip install -r requirements.txt', '.venv/bin/python -m pytest'],
  other: ['Khác', '', '', ''],
};

function setupForm(p, reload) {
  const message = alertBox();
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
  const parts = Object.values(f).map((v) => v.nodes);
  return el('form', { class: 'card', onsubmit: submitter(message, async () => {
    const data = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.input.value.trim()]));
    data.checks = data.checks.split('\n').map((c) => c.trim()).filter(Boolean);
    await api(`setup${at(p.repo)}`, data);
    await reload();
  }) }, el('h2', {}, p.setup ? 'Sửa cấu hình trong PR' : 'Cấu hình agent'), parts.slice(0, 5), el('label', { htmlFor: 'preset' }, 'Loại dự án'), preset, parts.slice(5),
    el('p', { class: 'muted hint' }, 'Baton mở một PR thêm hai file vào repo. Code của bạn chưa thay đổi cho tới khi bạn merge.'),
    el('div', { class: 'actions' }, el('button', {}, p.setup ? 'Cập nhật PR' : 'Tạo PR cài đặt')), message);
}

function pageSettings(p, reload) {
  const saved = alertBox();
  const removed = alertBox();
  const name = field('Tên project', 'name', { required: true, maxLength: 80, value: p.name });
  const about = field('Mô tả', 'about', { rows: 2, maxLength: 500, value: p.description });
  const github = `https://github.com/${p.repo}`;
  return [heading('Cài đặt project'),
    el('section', { class: 'card' }, el('h2', {}, 'Repo GitHub'), el('div', { class: 'row' }, link(github, p.repo), el('span', { class: p.configured ? 'good' : 'warn' }, p.configured ? 'Đã nối, agent chạy được' : p.setup ? 'Đã nối, chờ merge PR cài đặt' : 'Đã nối, chưa cấu hình agent')),
      p.private ? '' : el('p', { class: 'warn' }, 'Repo này public: ý tưởng, thiết kế và nhật ký chạy cũng công khai.'),
      p.configured ? el('p', {}, link(`${github}/edit/${p.branch}/.baton/config.toml`, 'Sửa cấu hình'), ' · ', link(`${github}/settings/secrets/actions`, 'Key AI'), ' · ', link(`${github}/settings/actions`, 'Quyền tạo PR của Actions')) : ''),
    p.setup ? el('section', { class: 'card' }, el('h2', {}, 'Còn ba việc trên GitHub'), el('ol', {},
      el('li', {}, link(`${github}/settings/secrets/actions/new`, 'Thêm secret'), ' tên ', el('code', {}, 'AI_GATEWAY_KEY'), ', giá trị là key AI của bạn.'),
      el('li', {}, link(`${github}/settings/actions`, 'Mở cài đặt Actions'), ', bật “Allow GitHub Actions to create and approve pull requests”.'),
      el('li', {}, link(p.setup, 'Xem và merge PR cài đặt'), '.')), el('div', { class: 'actions' }, el('button', { onclick: reload }, 'Tôi đã làm xong'))) : '',
    p.configured ? '' : setupForm(p, reload),
    el('form', { class: 'card', onsubmit: submitter(saved, async () => { await api(`projects${at(p.repo)}`, { name: name.input.value, description: about.input.value }); await loadProjects(); await reload(); }) },
      el('h2', {}, 'Thông tin'), name.nodes, about.nodes, el('div', { class: 'actions' }, el('button', {}, 'Lưu')), saved),
    el('section', { class: 'card' }, el('h2', {}, 'Gỡ project'), el('p', {}, 'Project biến mất khỏi Baton. Code, PR và dữ liệu feature vẫn còn trên GitHub; tạo lại project với repo này thì thấy lại.'),
      el('div', { class: 'actions' }, el('button', { class: 'quiet', onclick: submitter(removed, async () => {
        if (!confirm(`Gỡ project "${p.name}" khỏi Baton?`)) return;
        await api(`projects${at(p.repo)}`, { remove: true });
        location.hash = '#/';
      }) }, 'Gỡ project')), removed)];
}

const PAGES = { '': pageHome, ideas: pageIdeas, ba: pageBa, questions: pageQuestions, sa: pageSa, tasks: pageTasks, delivery: pageDelivery, agents: pageAgents, settings: pageSettings };

async function showPage(repo, page) {
  const here = location.hash;
  const [p] = await Promise.all([api(`projects${at(repo)}`), known.length ? null : loadProjects()]);
  if (location.hash !== here) return;
  drawMenu(repo, page);
  app.replaceChildren(...PAGES[page](p, () => showPage(repo, page)).filter(Boolean));
  if (p.features.some((f) => f.run?.active) && !['ideas', 'settings'].includes(page)) timer = setTimeout(() => showPage(repo, page).catch(() => {}), 20000);
}

// ---------- one feature ----------

function status(f) {
  if (f.run?.active) return el('span', {}, `Đang chạy: ${STAGES[f.stage] ?? 'hoàn tất'}`);
  if (f.stage === 'done') return el('span', { class: f.ready ? 'good' : 'warn' }, f.ready ? 'PR chờ bạn review' : 'PR nháp, còn vấn đề');
  if (f.error || f.run?.failed) return el('span', { class: 'bad' }, 'Đã dừng vì lỗi');
  if (f.waiting) return el('span', { class: 'warn' }, 'Đang chờ bạn');
  return el('span', { class: 'muted' }, 'Đã dừng');
}

const slugify = (text) => text.replace(/đ/gi, 'd').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6).join('-').slice(0, 50).replace(/-+$/, '');

function decision(repo, f, reload) {
  const message = el('p', { class: 'bad', role: 'alert' });
  const send = (text) => submitter(message, async () => { await api(`features${at(repo)}`, { action: 'continue', slug: f.slug, text }); await reload(true); });
  if (f.run?.active || f.stage === 'done') return null;
  if (!f.waiting || f.error) {
    return el('section', { class: 'card' }, el('h3', { class: 'bad' }, 'Flow đã dừng'), el('p', {}, f.error || 'Lần chạy cuối không hoàn tất. Mở nhật ký để xem nguyên nhân.'),
      f.idea ? el('div', { class: 'actions' }, el('button', { onclick: send('') }, 'Chạy tiếp')) : null, message);
  }
  const asks = (f.questions ?? []).filter((q) => waitsFor(f, q)).sort((a, b) => b.blocking - a.blocking);
  const stuck = (f.audit?.[f.waiting]?.open ?? []).filter((x) => x.blocking);
  const forms = asks.map((q) => {
    const other = el('input', { type: 'text', maxLength: 1000, 'aria-label': `Câu trả lời khác cho ${q.id}`, placeholder: 'Câu trả lời khác' });
    const pick = q.options.map((o) => el('label', { class: 'check' }, el('input', { type: 'radio', name: q.id, value: o }), el('span', {}, o, o === q.recommended ? el('span', { class: 'muted' }, ' (đề xuất)') : null)));
    const box = el('fieldset', {}, el('legend', {}, q.question, q.blocking ? el('span', { class: 'warn' }, ' (câu chặn)') : null), q.why ? el('p', { class: 'muted' }, q.why) : null, pick, other);
    other.addEventListener('input', () => { if (other.value.trim()) box.querySelectorAll('input[type=radio]').forEach((r) => { r.checked = false; }); });
    box.addEventListener('change', (event) => { if (event.target.type === 'radio') other.value = ''; });
    return { q, box, value: () => other.value.trim() || box.querySelector('input:checked')?.value || '' };
  });
  const note = el('textarea', { id: 'note', maxLength: 15000 });
  const written = () => [...forms.filter((x) => x.value()).map((x) => `${x.q.id}: ${x.value()}`), note.value.trim()].filter(Boolean).join('\n');
  const titles = { ba: 'Duyệt phần phân tích của BA', sa: 'Duyệt thiết kế của SA', plan: 'Duyệt cách chia task' };
  return el('section', { class: 'card', id: 'decide' }, el('h3', {}, titles[f.waiting]),
    stuck.length ? [el('p', { class: 'warn' }, 'Người soát thấy vấn đề mà AI chưa tự sửa được. Hãy ghi cách xử lý ở phần góp ý.'), list(stuck.map((x) => [el('strong', {}, x.title), el('div', {}, x.detail)]))] : null,
    asks.length ? [el('p', {}, 'Trả lời những câu bạn chắc. Câu bỏ trống sẽ dùng đề xuất và được ghi là chưa ai xác nhận.'), forms.map((x) => x.box)] : null,
    el('label', { htmlFor: 'note' }, 'Góp ý, yêu cầu sửa'), note,
    el('div', { class: 'actions' }, el('button', { onclick: (event) => { if (written()) { message.textContent = 'Bạn đã nhập nội dung. Bấm "Gửi và làm lại bước này" để AI cập nhật tài liệu, hoặc xóa đi rồi duyệt.'; return; } send('')(event); } }, 'Đồng ý, chạy tiếp'),
      el('button', { class: 'quiet', onclick: (event) => { const text = written(); if (text) send(text)(event); else message.textContent = 'Hãy trả lời ít nhất một câu hoặc ghi góp ý.'; } }, 'Gửi và làm lại bước này')), message);
}

const section = (title, open, ...children) => el('details', { open }, el('summary', {}, title), el('div', {}, children));

const KINDS = { blind_spot: 'Điểm mù', conflict: 'Mâu thuẫn', unclear: 'Chưa rõ', drift: 'Lệch nguồn', unapplied: 'Chưa áp dụng câu trả lời' };
function audit(f, stage) {
  const a = f.audit?.[stage];
  if (!a) return '';
  return section(`Soát điểm mù ${stage === 'ba' ? 'của BA' : 'của SA'} (${a.fixed.length} đã sửa, ${a.open.length} còn mở)`, f.waiting === stage, el('p', {}, a.summary),
    a.open.length ? [el('h3', {}, 'Còn mở'), list(a.open.map((x) => [el('strong', {}, `${KINDS[x.kind]}: ${x.title}`), el('div', {}, x.detail)]))] : null,
    a.fixed.length ? [el('h3', {}, 'AI đã tự sửa'), list(a.fixed)] : null,
    el('h3', {}, 'Đã soát'), list(a.checked.map((c) => [el('strong', {}, `${c.area}: `), c.note])));
}

function documents(repo, f) {
  const out = [];
  if (f.review) {
    const kinds = { blocking: 'Chặn', important: 'Quan trọng', nit: 'Nhỏ' };
    out.push(section(`Review (${f.review.findings.length} nhận xét)`, true, el('p', {}, f.review.summary),
      list(f.review.coverage.map((c) => [el('strong', {}, `${c.id}: ${{ met: 'đạt', partial: 'đạt một phần', missing: 'chưa có' }[c.status]}`), el('div', { class: 'muted' }, c.evidence)])),
      list(f.review.findings.map((x) => [el('strong', {}, `${kinds[x.severity]}: ${x.title}`), el('div', {}, x.detail), el('code', {}, x.file)])),
      list((f.checks ?? []).map((c) => el('span', { class: c.passed ? 'good' : 'bad' }, `${c.passed ? 'Đạt' : 'Lỗi'}: ${c.command}`)))));
  }
  if (f.plan) out.push(section(`Task (${taskCount(f)})`, ['plan', 'dev'].includes(f.stage), el('p', {}, f.plan.summary), taskPanel(repo, f)));
  if (f.sa) {
    out.push(audit(f, 'sa'), section('Thiết kế', f.waiting === 'sa', el('p', {}, f.sa.overview),
      list(f.sa.decisions.map((d) => [el('strong', {}, d.title), el('div', {}, d.reason)])),
      list(f.sa.components.map((c) => [el('strong', {}, c.name), el('div', {}, c.change), el('div', { class: 'muted' }, `Phủ ${(c.covers ?? []).join(', ')}`)])),
      f.sa.api.length ? [el('h3', {}, 'API'), list(f.sa.api.map((a) => [el('code', {}, a.operation), el('div', {}, a.response), el('div', { class: 'muted' }, `Lỗi: ${a.errors}`)]))] : null,
      f.sa.risks.length ? [el('h3', {}, 'Rủi ro'), list(f.sa.risks)] : null));
  }
  if (f.ba?.rules) {
    const weak = new Set(guessed(f.ba).map((r) => r.id));
    out.push(audit(f, 'ba'), section(`Rules (${f.ba.rules.length})`, f.waiting === 'ba', el('p', {}, f.ba.summary),
      list(f.ba.rules.map((r) => [el('strong', {}, `${r.id} `), r.text, r.quote ? el('div', { class: 'muted' }, `“${r.quote}”`) : el('span', { class: 'warn' }, ' (AI giả định)')]))));
    out.push(section(`Yêu cầu (${f.ba.requirements.length})`, f.waiting === 'ba',
      list(f.ba.requirements.map((r) => [el('strong', {}, `${r.id} `), r.text, el('span', { class: weak.has(r.id) ? 'warn' : 'muted' }, ` (${r.rules.join(', ')}${weak.has(r.id) ? ', AI giả định' : ''})`)])),
      f.ba.out_of_scope.length ? [el('h3', {}, 'Không làm'), list(f.ba.out_of_scope)] : null));
    out.push(section(`User stories (${f.ba.stories.length})`, false,
      f.ba.stories.map((s) => [el('p', {}, el('strong', {}, s.id), ` Là ${s.as_a}, tôi muốn ${s.i_want}, để ${s.so_that}.`), list(s.acceptance)])));
  }
  if (f.idea) out.push(section('Ý tưởng ban đầu', false, el('p', {}, f.idea)));
  return out;
}

let shown = '';
async function showFeature(repo, slug, force = false) {
  const here = home(repo, `f/${slug}`);
  const [f] = await Promise.all([api(`features${at(repo, slug)}`), known.length ? null : loadProjects()]);
  if (location.hash !== here) return;
  clearTimeout(timer);
  timer = setTimeout(() => showFeature(repo, slug).catch(() => {}), f.run?.active || force ? 10000 : 60000);
  const key = JSON.stringify(f);
  if (key === shown && !force) return; // nothing new: keep what the person is typing or has opened
  if (!force && [...document.querySelectorAll('#decide input, #decide textarea')].some((x) => (x.type === 'radio' ? x.checked : x.value.trim()))) return;
  shown = key;
  drawMenu(repo, 'delivery');
  const order = Object.keys(STAGES);
  const now = f.stage === 'done' ? order.length : order.indexOf(f.stage);
  app.replaceChildren(el('p', {}, el('a', { href: home(repo, 'delivery') }, '← Tiến độ feature')),
    el('h1', {}, titleOf(f)), el('p', {}, status(f)),
    el('ol', { class: 'steps' }, order.map((s, i) => el('li', { class: i < now ? 'done' : i === now ? 'now' : '' }, `${i < now ? '✓ ' : ''}${STAGES[s]}`))),
    force ? el('p', { role: 'status' }, 'Đã gửi. GitHub cần vài giây để bắt đầu chạy.') : '',
    f.pr ? el('p', {}, link(f.pr.url, `Mở Pull Request #${f.pr.number} để review và merge`)) : '',
    force ? '' : decision(repo, f, (sent) => showFeature(repo, slug, sent)) ?? '',
    ...documents(repo, f),
    el('p', { class: 'muted' }, link(f.run?.url, 'Nhật ký chạy'), f.tokens ? ` · ${f.tokens.toLocaleString('vi-VN')} token` : ''));
}

async function show() {
  clearTimeout(timer);
  shown = '';
  const [kind, owner, name, page = '', slug] = location.hash.slice(2).split('/');
  const repo = kind === 'p' && name ? `${owner}/${name}` : null;
  try {
    if (repo && page === 'f' && slug) await showFeature(repo, slug);
    else if (repo && Object.hasOwn(PAGES, page)) await showPage(repo, page);
    else await showProjects();
    scrollTo(0, 0);
  } catch (error) {
    if (!error) return;
    app.replaceChildren(el('h1', {}, 'Chưa tải được'), el('p', { class: 'bad', role: 'alert' }, error.message),
      slug ? el('p', { class: 'muted' }, 'Nếu bạn vừa tạo feature, GitHub cần vài giây để bắt đầu.') : '',
      el('div', { class: 'actions' }, el('button', { onclick: show }, 'Thử lại'), el('a', { href: '#/' }, 'Tất cả project')));
    if (slug) timer = setTimeout(show, 8000);
  }
}
addEventListener('hashchange', show);
show();
