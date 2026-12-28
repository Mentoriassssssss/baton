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
  if (response.status === 401 && path !== 'login') { showLogin(); throw null; }
  if (!response.ok) throw new Error(result.error);
  return result;
}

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

function showLogin() {
  clearTimeout(timer);
  logout.hidden = true;
  const message = el('p', { class: 'bad', role: 'alert' });
  const password = el('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
  app.replaceChildren(el('h1', {}, 'Đăng nhập'), el('form', { onsubmit: submitter(message, async () => { await api('login', { password: password.value }); await show(); }) },
    el('label', { htmlFor: 'pw' }, 'Mật khẩu'), password, el('div', { class: 'actions' }, el('button', {}, 'Đăng nhập')), message));
  password.focus();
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

async function showList() {
  const { features, projects } = await api('features');
  const message = el('p', { class: 'bad', role: 'alert' });
  const idea = el('textarea', { id: 'idea', required: true, maxLength: 20000, placeholder: 'Ví dụ: Cho phép quản trị viên xuất báo cáo doanh thu theo tháng ra Excel.' });
  const slug = el('input', { id: 'slug', required: true, maxLength: 50, pattern: '[a-z0-9][a-z0-9\\-]*' });
  const project = el('select', { id: 'project', required: true }, projects.map((p) => el('option', { value: p }, p)));
  const pause = el('input', { type: 'checkbox', checked: true });
  let typed = false;
  slug.addEventListener('input', () => { typed = slug.value !== ''; });
  idea.addEventListener('input', () => { if (!typed) slug.value = slugify(idea.value); });
  const form = projects.length
    ? el('form', { class: 'card', onsubmit: submitter(message, async () => {
        await api('features', { action: 'new', text: idea.value, slug: slug.value, project: project.value, pause: pause.checked });
        location.hash = `#/${slug.value}`;
      }) },
        el('h2', {}, 'Feature mới'), el('label', { htmlFor: 'idea' }, 'Mô tả ý tưởng'), idea,
        el('label', { htmlFor: 'project' }, 'Dự án'), project, el('label', { htmlFor: 'slug' }, 'Tên ngắn, dùng cho tên nhánh'), slug,
        el('label', { class: 'check' }, pause, 'Dừng để tôi duyệt sau BA và SA'),
        el('div', { class: 'actions' }, el('button', {}, 'Bắt đầu')), message)
    : el('div', { class: 'card' }, el('p', {}, 'Chưa có dự án nào. Thêm file projects/<tên>.toml vào repo featureflow rồi tải lại trang.'));
  app.replaceChildren(el('h1', {}, 'Từ ý tưởng tới Pull Request'), form, el('h2', {}, 'Các feature'),
    ...(features.length ? features.map((f) => el('a', { class: 'card', href: `#/${f.slug}` }, el('div', { class: 'row' }, el('strong', {}, f.title), status(f)),
      el('div', { class: 'muted' }, [f.project, f.slug, f.tasks ? `${f.tasks_done}/${f.tasks} task` : null].filter(Boolean).join(' · '))))
      : [el('p', { class: 'muted' }, 'Chưa có feature nào.')]));
}

function decision(f, reload) {
  const message = el('p', { class: 'bad', role: 'alert' });
  const send = (text) => submitter(message, async () => { await api('features', { action: 'continue', slug: f.slug, text }); await reload(true); });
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
async function showFeature(slug, force = false) {
  const f = await api(`features?slug=${encodeURIComponent(slug)}`);
  if (location.hash !== `#/${slug}`) return;
  timer = setTimeout(() => showFeature(slug).catch(() => {}), f.run?.active || force ? 10000 : 60000);
  const key = JSON.stringify(f);
  if (key === shown && !force) return; // nothing new: keep what the person is typing or has opened
  if (document.getElementById('note')?.value.trim() && !force) return;
  shown = key;
  const order = Object.keys(STAGES);
  const at = f.stage === 'done' ? order.length : order.indexOf(f.stage);
  app.replaceChildren(el('p', {}, el('a', { href: '#/' }, '← Tất cả feature')),
    el('h1', {}, f.ba?.title ?? slug), el('p', {}, status(f)),
    el('ol', { class: 'steps' }, order.map((s, i) => el('li', { class: i < at ? 'done' : i === at ? 'now' : '' }, `${i < at ? '✓ ' : ''}${STAGES[s]}`))),
    force ? el('p', { role: 'status' }, 'Đã gửi. GitHub cần vài giây để bắt đầu chạy.') : '',
    f.pr ? el('p', {}, link(f.pr.url, `Mở Pull Request #${f.pr.number} để review và merge`)) : '',
    force ? '' : decision(f, (sent) => showFeature(slug, sent)) ?? '',
    ...documents(f),
    el('p', { class: 'muted' }, link(f.run?.url, 'Nhật ký chạy'), f.tokens ? ` · ${f.tokens.toLocaleString('vi-VN')} token` : ''));
}

async function show() {
  clearTimeout(timer);
  shown = '';
  const slug = location.hash.slice(2);
  try {
    if (slug) await showFeature(slug); else await showList();
    logout.hidden = false;
  } catch (error) {
    if (!error) return;
    app.replaceChildren(el('h1', {}, 'Chưa tải được'), el('p', { class: 'bad', role: 'alert' }, error.message),
      slug ? el('p', { class: 'muted' }, 'Nếu bạn vừa tạo feature, GitHub cần vài giây để bắt đầu.') : '',
      el('div', { class: 'actions' }, el('button', { onclick: show }, 'Thử lại'), el('a', { href: '#/' }, 'Về danh sách')));
    if (slug) timer = setTimeout(show, 8000);
  }
}
logout.addEventListener('click', async () => { await api('logout', {}).catch(() => {}); showLogin(); });
addEventListener('hashchange', show);
show();
