const app = document.getElementById('app');
const top = document.getElementById('top');
const toastBox = document.getElementById('toast');
const STAGES = { ba: 'BA phân tích', sa: 'SA thiết kế', plan: 'PM chia task', dev: 'Dev viết code', review: 'Reviewer kiểm tra', pr: 'Tạo PR' };

// ---------- building the page ----------

/** Builds an element. Text always goes in as text, so nothing from AI or GitHub can become HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return node;
}
function svg(tag, props = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(props).forEach(([k, v]) => node.setAttribute(k, v));
  node.append(...children);
  return node;
}
/** Shapes from Lucide (ISC licence), on a 24 by 24 grid. */
const ICONS = {
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11'],
  features: ['M3 5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M7 11v4a2 2 0 0 0 2 2h4', 'M13 15a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2z'],
  tasks: ['M13 5h8', 'M13 12h8', 'M13 19h8', 'm3 17 2 2 4-4', 'm3 7 2 2 4-4'],
  docs: ['M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z', 'M14 2v5a1 1 0 0 0 1 1h5', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
  settings: ['M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915', 'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
  plus: ['M5 12h14', 'M12 5v14'], check: ['M20 6 9 17l-5-5'], next: ['m9 18 6-6-6-6'], back: ['m12 19-7-7 7-7', 'M19 12H5'],
  out: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'], leave: ['m16 17 5-5-5-5', 'M21 12H9', 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'],
  alert: ['M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0', 'M12 8v4', 'M12 16h.01'], pull: ['M15 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0', 'M3 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0', 'M13 6h3a2 2 0 0 1 2 2v7', 'M6 9v12'],
};
const icon = (name, more = '') => svg('svg', { class: `icon ${more}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ...ICONS[name].map((d) => svg('path', { d })));

const list = (items) => el('ul', {}, items.map((i) => el('li', {}, i)));
/** Rows with an id on the left, such as FR-01, and any number of lines on the right. */
const rows = (items) => el('ul', { class: 'rows' }, items.map(([id, ...body]) => el('li', {}, el('span', { class: 'id' }, id), el('div', { class: 'body' }, body.map((b) => (typeof b === 'string' ? el('p', {}, b) : b))))));
const plain = (items) => el('ul', { class: 'rows plain' }, items.map((body) => el('li', {}, el('div', { class: 'body' }, body.map((b) => (typeof b === 'string' ? el('p', {}, b) : b))))));
const link = (url, text, props = {}) => (/^https:\/\/github\.com\//.test(url ?? '') ? el('a', { href: url, target: '_blank', rel: 'noopener', ...props }, text) : null);
const field = (label, id, props = {}, hint) => {
  const input = el(props.rows ? 'textarea' : 'input', { id, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}), ...props });
  return { input, nodes: [el('label', { htmlFor: id }, label), input, hint ? el('p', { class: 'hint', id: `${id}-hint` }, hint) : null] };
};
const alertBox = () => el('p', { class: 'bad', role: 'alert' });
const heading = (title, text, action) => el('div', { class: 'head' }, el('div', {}, el('h1', {}, title), text ? el('p', {}, text) : null), action);
const empty = (title, text, action) => el('div', { class: 'empty' }, el('h2', {}, title), el('p', {}, text), action ? el('div', { class: 'actions' }, action) : null);
const button = (href, name, text, quiet = '') => el('a', { class: `button ${quiet}`, href }, name ? icon(name) : null, text);
/** A table that becomes stacked rows on a phone. Cells are text or elements. */
const table = (caption, heads, data) => el('table', {}, el('caption', { class: 'sr' }, caption), el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col' }, h)))),
  el('tbody', {}, data.map((r) => el('tr', {}, r.map((c, i) => el('td', { 'data-label': heads[i], class: /^\d+$/.test(c) ? 'num' : '' }, c))))));
const day = (text) => (text ? new Date(text).toLocaleDateString('vi-VN') : '');

let hideToast;
function toast(text) {
  toastBox.textContent = text;
  toastBox.classList.add('on');
  clearTimeout(hideToast);
  hideToast = setTimeout(() => toastBox.classList.remove('on'), 5000);
}

// ---------- data ----------

/**
 * Every answer is kept, so a page that was seen before shows at once and is refreshed behind the scenes.
 * It lives in memory only; the list of projects also survives a reload of the tab.
 */
const cache = new Map();
const asking = new Map();
const FRESH = 15000;
const at = (repo, slug) => `?repo=${encodeURIComponent(repo)}${slug ? `&slug=${encodeURIComponent(slug)}` : ''}`;
const keep = (path, text) => { cache.set(path, { text, data: JSON.parse(text), when: Date.now() }); if (path === 'projects') try { sessionStorage.setItem('projects', text); } catch { /* storage may be off */ } };
try { const saved = sessionStorage.getItem('projects'); if (saved) { keep('projects', saved); cache.get('projects').when = 0; } } catch { /* storage may be off */ }

async function api(path, data) {
  const response = await fetch(`/api/${path}`, data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {});
  const text = await response.text();
  if (response.status === 401) { showWelcome(); throw null; }
  let result;
  try { result = JSON.parse(text); } catch { result = { error: `Máy chủ trả lời lỗi ${response.status}` }; }
  if (!response.ok) throw new Error(result.error);
  if (!data) keep(path, text);
  return result;
}
/** One request at a time for the same data. */
function refresh(path) {
  if (!asking.has(path)) asking.set(path, api(path).finally(() => asking.delete(path)));
  return asking.get(path);
}
const forget = (repo) => [...cache.keys()].filter((k) => k === 'projects' || k.endsWith(at(repo)) || k.includes(`${at(repo)}&`)).forEach((k) => { cache.get(k).when = 0; });

/** Runs an action from a button or form, with the error shown next to it. */
function submitter(message, work) {
  return async (event) => {
    event.preventDefault();
    const pressed = event.submitter ?? event.currentTarget;
    pressed.disabled = true;
    pressed.setAttribute('aria-busy', 'true');
    message.textContent = '';
    try { await work(); } catch (error) { if (error) message.textContent = error.message; } finally { pressed.disabled = false; pressed.removeAttribute('aria-busy'); }
  };
}

// ---------- header ----------

const home = (repo, page = '') => `#/p/${repo}${page && `/${page}`}`;
const NAV = [['', 'Việc của bạn', 'inbox'], ['delivery', 'Feature', 'features'], ['tasks', 'Bảng task', 'tasks'], ['ba', 'Tài liệu', 'docs'], ['settings', 'Cài đặt', 'settings']];
const PLACE = { gates: '', ideas: 'delivery', f: 'delivery', questions: 'ba', sa: 'ba', agents: 'settings', project: 'settings' }; // pages that belong to another menu item

function drawTop(repo, page) {
  const { projects = [], user = '' } = cache.get('projects')?.data ?? {};
  const p = repo && cache.get(`projects${at(repo)}`)?.data;
  const waiting = p ? p.features.reduce((n, f) => n + toDecide(f).length, 0) : 0;
  const here = PLACE[page] ?? page;
  const known = projects.some((x) => x.repo === repo) || !repo ? projects : [{ repo, name: p?.name ?? repo }, ...projects];
  const choose = el('select', { 'aria-label': 'Đổi project', onchange: () => { location.hash = choose.value; } },
    el('option', { value: '#/' }, 'Tất cả project'), known.map((x) => el('option', { value: home(x.repo), selected: x.repo === repo }, x.name)));
  top.hidden = false;
  top.replaceChildren(el('a', { class: 'brand', href: '#/' }, el('img', { src: '/favicon.svg', alt: '' }), 'Baton'), choose,
    el('nav', { id: 'nav', 'aria-label': 'Menu chính', hidden: !repo }, repo ? NAV.map(([key, label, name]) => el('a', { href: home(repo, key), ...(key === here ? { 'aria-current': 'page' } : {}) }, icon(name), el('span', {}, key ? label : ['Việc', el('span', { class: 'long' }, ' của bạn')]),
      key === '' && waiting ? el('span', { class: 'count' }, String(waiting), el('span', { class: 'sr' }, ' phiếu chờ bạn')) : null)) : []),
    el('div', { class: 'me' }, el('span', {}, user), el('button', { class: 'quiet icon-only', title: 'Đăng xuất', 'aria-label': 'Đăng xuất', onclick: async () => { await api('auth/logout', {}).catch(() => {}); showWelcome(); } }, icon('leave'))));
}

/** The relay of one feature. Each step is done, now, turn (waits for the person) or todo. */
const track = (steps, big = false) => el('ol', { class: `track ${big ? 'big' : ''}` }, steps.map(([name, state, say]) => el('li', { class: state }, el('span', { class: 'mark' }, state === 'done' ? icon('check') : state === 'fail' ? '!' : ''), el('b', {}, name),
  big ? el('span', { class: 'say' }, say) : el('span', { class: 'sr' }, say))));

function showWelcome() {
  clearTimeout(timer);
  cache.clear();
  try { sessionStorage.clear(); } catch { /* storage may be off */ }
  top.hidden = true;
  const failed = new URLSearchParams(location.search).has('loi');
  const more = [['Chạy trong repo của bạn', 'Agent chạy bằng GitHub Actions. Bạn chọn từng repo mà Baton được truy cập.'], ['Dùng AI của bạn', 'API key, gói Claude hoặc gói ChatGPT. Key nằm trong secret của repo, Baton không nhận và không lưu.'], ['Bạn quyết định', 'Mỗi lần chuyển giao đều chờ bạn duyệt. Bạn là người merge.']];
  paint([el('div', { class: 'welcome' }, el('h1', {}, 'Từ ý tưởng tới Pull Request, bạn giữ quyền duyệt'),
    el('p', { class: 'lead' }, 'Mô tả một feature. AI phân tích yêu cầu, thiết kế, viết code, tự review rồi mở PR trên GitHub.'),
    track([['BA', 'done', 'Yêu cầu'], ['SA', 'done', 'Thiết kế'], ['Delivery', 'turn', 'Chờ bạn duyệt'], ['PR', '', 'Bạn merge']], true),
    failed ? el('p', { class: 'note bad', role: 'alert' }, 'Đăng nhập chưa thành công, hãy thử lại.') : '',
    el('div', { class: 'actions' }, button('/api/auth/login', null, 'Đăng nhập bằng GitHub')),
    el('dl', {}, more.map(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])))]);
}

// ---------- projects ----------

function pageProjects({ projects, repos, install }) {
  const open = el('button', { onclick: () => { dialog.showModal(); } }, icon('plus'), 'Project mới');
  const message = alertBox();
  const name = field('Tên project', 'name', { required: true, maxLength: 80, placeholder: 'Ví dụ: Cửa hàng online' });
  const about = field('Mô tả ngắn, không bắt buộc', 'about', { rows: 2, maxLength: 500 });
  const repo = el('select', { id: 'repo', required: true }, repos.map((r) => el('option', { value: r.name }, `${r.name}${r.private ? '' : ' (public)'}`)));
  const dialog = el('dialog', { 'aria-labelledby': 'new-title' }, el('form', { onsubmit: submitter(message, async () => {
    await api(`projects${at(repo.value)}`, { name: name.input.value, description: about.input.value });
    forget(repo.value);
    dialog.close();
    location.hash = home(repo.value);
  }) }, el('h2', { id: 'new-title' }, 'Project mới'), name.nodes, about.nodes, el('label', { htmlFor: 'repo' }, 'Repo GitHub'),
    repos.length ? repo : el('p', { class: 'turn' }, 'Chưa có repo nào còn trống để nối.'),
    el('p', { class: 'hint' }, 'Không thấy repo cần tìm? ', link(install, 'Cấp thêm repo cho Baton'), ' rồi tải lại trang. Mỗi repo gắn với một project.'),
    message, el('div', { class: 'actions' }, el('button', { disabled: !repos.length }, 'Tạo project'), el('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, 'Hủy'))));
  return [heading('Project', 'Mỗi project nối với một repo GitHub mà bạn có quyền ghi.', projects.length || repos.length ? open : null),
    projects.length ? el('ul', { class: 'list' }, projects.map((p) => el('li', {}, el('a', { class: 'feature project', href: home(p.repo), onpointerenter: () => warm(p.repo) }, el('div', {}, el('strong', {}, p.name), p.description ? el('p', { class: 'muted small clip' }, p.description) : null,
      el('p', { class: 'muted small' }, `${p.repo}${p.private ? '' : ', public'}`)), el('span', { class: 'state' }, `${p.features} feature`), el('span', { class: 'muted small' }, day(p.created))))))
      : empty('Chưa có project nào', repos.length ? 'Tạo project đầu tiên và chọn repo GitHub cho nó.' : 'Trước tiên hãy cấp cho Baton ít nhất một repo GitHub.', repos.length ? null : link(install, 'Cài Baton trên GitHub', { class: 'button' })), dialog];
}

// ---------- features: shared facts ----------

const titleOf = (f) => f.ba?.title ?? f.slug;
const linkTo = (repo, f) => el('a', { href: home(repo, `f/${f.slug}`) }, titleOf(f));

const questions = (p) => p.features.flatMap((f) => (f.questions ?? []).map((q) => ({ ...q, feature: f })));
const GATE = { ba: 'BA', sa: 'SA', delivery: 'Delivery' };
const HOME = { ba: 'ba', sa: 'sa', dev: 'delivery', reviewer: 'delivery', user: '' };
const SENDER = { ba: 'BA', sa: 'SA', dev: 'Dev', reviewer: 'Reviewer', user: 'Bạn' };
const pendingOf = (f) => (f.tickets ?? []).filter((t) => t.status === 'pending');
const decidedOf = (f, t) => (f.inbox ?? []).find((d) => d.ticket === t.id);
const toDecide = (f) => pendingOf(f).filter((t) => !decidedOf(f, t));
/** The document of BA or SA that is waiting at the next gate. */
const handoff = (f, stage) => pendingOf(f).find((t) => t.kind === 'handoff' && t.from === stage);
const waitsFor = (f, q) => q.status === 'open' && Boolean(handoff(f, q.stage));
const guessed = (ba) => ba.requirements.filter((r) => !(r.rules ?? []).some((id) => ba.rules.find((x) => x.id === id)?.quote));

const stopped = (f) => !f.run?.active && Boolean(f.error || f.run?.failed || f.inbox?.length);
const needsYou = (f) => toDecide(f).length > 0 || stopped(f) || (!f.run?.active && f.stage === 'done');

function status(f) {
  const mine = toDecide(f).length;
  if (mine) return el('span', { class: 'turn' }, `${mine} phiếu chờ bạn${f.run?.active ? ', phần còn lại đang chạy' : ''}`);
  if (f.run?.active) return el('span', {}, `Đang chạy: ${STAGES[f.stage] ?? 'áp dụng quyết định'}`);
  if (f.error || f.run?.failed) return el('span', { class: 'bad' }, 'Đã dừng vì lỗi');
  if (f.stage === 'done') return el('span', { class: 'turn' }, f.ready ? 'PR chờ bạn review' : 'PR nháp, còn vấn đề');
  return el('span', { class: 'muted' }, 'Đã dừng');
}

function steps(f) {
  const busy = { ba: 'ba', sa: 'sa', plan: 'delivery', dev: 'delivery', review: 'delivery', pr: 'pr' }[f.stage];
  const passed = { ba: f.ba, sa: f.sa, delivery: f.delivered };
  const out = Object.entries(GATE).map(([g, name]) => {
    const n = toDecide(f).filter((t) => t.gate === g).length;
    const working = f.run?.active && busy === g;
    if (busy === g && !f.run?.active && (f.error || f.run?.failed)) return [name, 'fail', 'Dừng vì lỗi'];
    return [name, n ? 'turn' : working ? 'now' : passed[g] ? 'done' : '', n ? `${n} phiếu chờ bạn` : working ? STAGES[f.stage] : passed[g] ? 'Xong' : 'Chưa tới'];
  });
  const ready = f.stage === 'done' && f.pr;
  return [...out, ['PR', ready ? 'turn' : f.run?.active && busy === 'pr' ? 'now' : f.pr ? 'done' : '', ready ? 'Chờ bạn' : f.pr ? 'Đã mở' : 'Chưa có']];
}

const byNeed = (a, b) => needsYou(b) - needsYou(a) || Boolean(b.run?.active) - Boolean(a.run?.active);
const featureList = (p, features) => el('ul', { class: 'list' }, [...features].sort(byNeed).map((f) => el('li', {}, el('a', { class: 'feature', href: home(p.repo, `f/${f.slug}`) },
  el('div', {}, el('strong', {}, titleOf(f)), el('p', { class: 'muted small clip' }, f.idea ?? '')), track(steps(f)), el('div', { class: 'state' }, status(f), f.plan ? el('p', { class: 'muted small' }, taskCount(f)) : null)))));

const slugify = (text) => text.replace(/đ/gi, 'd').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6).join('-').slice(0, 50).replace(/-+$/, '');

// ---------- pages of a project ----------

const notReady = (p) => empty('Chưa chạy được agent', p.setup ? 'PR cài đặt đang chờ bạn hoàn tất trên GitHub.' : 'Chọn cách chạy AI và lệnh kiểm tra cho repo trước khi gửi ý tưởng.', button(home(p.repo, 'settings'), null, 'Hoàn tất cài đặt'));
const newIdea = (p) => button(home(p.repo, 'ideas'), 'plus', 'Ý tưởng mới');

/** Everything that waits for the person: tickets first, the one that holds the most tasks on top. */
function pageHome(p) {
  if (!p.configured) return [heading(p.name, p.description), notReady(p)];
  const tickets = p.features.flatMap((f) => pendingOf(f).map((t) => ({ f, t, held: heldBy(f, t).length, sent: Boolean(decidedOf(f, t)) }))).sort((a, b) => a.sent - b.sent || b.held - a.held || a.t.at.localeCompare(b.t.at));
  const others = p.features.filter((f) => !toDecide(f).length && needsYou(f));
  const running = p.features.filter((f) => f.run?.active || pendingOf(f).length);
  const line = (f, mark, what, about, side) => el('li', {}, el('a', { class: 'item', href: home(p.repo, `f/${f.slug}`) }, mark, el('span', { class: 'what' }, what), el('span', { class: 'about' }, about), el('span', { class: 'side' }, side, icon('next'))));
  const n = tickets.filter((x) => !x.sent).length + others.length;
  return [heading('Việc của bạn', n ? `${n} việc đang chờ bạn. Phiếu giữ nhiều task nhất nằm trên cùng.` : 'Không có gì chờ bạn lúc này.', newIdea(p)),
    tickets.length + others.length ? el('ul', { class: 'list' },
      tickets.map(({ f, t, held, sent }) => line(f, el('span', { class: `gem ${sent ? 'off' : ''}` }), t.title, [`${titleOf(f)}. ${route(t)}.`, held ? ` Đang giữ ${held} task.` : ''], sent ? el('span', { class: 'muted' }, 'Đã quyết định, chờ áp dụng') : el('span', { class: 'turn' }, `Cổng ${GATE[t.gate]}`))),
      others.map((f) => (stopped(f) ? line(f, icon('alert', 'bad'), titleOf(f), el('span', { class: 'clip' }, f.error || 'Lần chạy cuối không hoàn tất.'), el('span', { class: 'bad' }, 'Cần chạy tiếp'))
        : line(f, icon('pull', 'turn'), titleOf(f), f.pr ? `Pull Request #${f.pr.number}` : '', status(f)))))
      : empty(p.features.length ? 'Bạn đã xử lý hết' : 'Bắt đầu từ một ý tưởng', p.features.length ? 'Khi AI cần bạn duyệt hoặc trả lời, việc đó sẽ hiện ở đây.' : 'Mô tả điều bạn muốn làm. BA sẽ phân tích rồi gửi phiếu cho bạn duyệt.'),
    running.length ? el('section', { class: 'part' }, el('div', { class: 'row' }, el('h2', {}, 'Đang làm'), el('a', { href: home(p.repo, 'delivery') }, `Tất cả ${p.features.length} feature`)), featureList(p, running)) : ''];
}

const pageDelivery = (p) => [heading('Feature', 'Mỗi ý tưởng thành một feature, đi qua BA, SA, Delivery rồi thành Pull Request.', p.configured ? newIdea(p) : null),
  !p.configured ? notReady(p) : p.features.length ? featureList(p, p.features) : empty('Chưa có feature nào', 'Gửi một ý tưởng để bắt đầu.')];

function pageIdeas(p) {
  const back = el('p', { class: 'crumb' }, el('a', { href: home(p.repo, 'delivery') }, icon('back'), 'Feature'));
  if (!p.configured) return [back, heading('Ý tưởng mới'), notReady(p)];
  const message = alertBox();
  const idea = field('Mô tả ý tưởng', 'idea', { rows: 8, required: true, maxLength: 20000, placeholder: 'Ví dụ: Cho phép quản trị viên xuất báo cáo doanh thu theo tháng ra Excel.' }, 'Nêu ai dùng, để làm gì và điều gì không được xảy ra.');
  const slug = field('Tên ngắn', 'slug', { required: true, maxLength: 50, pattern: '[a-z0-9][a-z0-9\\-]*' }, 'Dùng cho tên nhánh: chữ thường, số và dấu gạch ngang.');
  const pause = el('input', { type: 'checkbox', checked: false });
  let typed = false;
  slug.input.addEventListener('input', () => { typed = slug.input.value !== ''; });
  idea.input.addEventListener('input', () => { if (!typed) slug.input.value = slugify(idea.input.value); });
  return [back, heading('Ý tưởng mới'), el('form', { class: 'card narrow', onsubmit: submitter(message, async () => {
    await api(`features${at(p.repo)}`, { action: 'new', text: idea.input.value, slug: slug.input.value, pause: !pause.checked });
    forget(p.repo);
    toast('Đã gửi ý tưởng. GitHub cần vài giây để bắt đầu chạy.');
    location.hash = home(p.repo, `f/${slug.input.value}`);
  }) }, p.private ? '' : el('p', { class: 'note turn' }, 'Repo public: ý tưởng và nhật ký chạy cũng công khai.'), idea.nodes, slug.nodes,
    el('label', { class: 'check' }, pause, 'Tự nhận phiếu bàn giao khi không còn gì chặn. Phiếu trả ngược vẫn chờ tôi duyệt.'), message, el('div', { class: 'actions' }, el('button', {}, 'Bắt đầu')))];
}

const subTabs = (repo, page, tabs) => el('nav', { class: 'tabs', 'aria-label': 'Mục con' }, tabs.map(([key, label]) => el('a', { href: home(repo, key), ...(key === page ? { 'aria-current': 'page' } : {}) }, label)));
const docsHead = (p, page) => [heading('Tài liệu'), subTabs(p.repo, page, [['ba', 'Yêu cầu (BA)'], ['questions', 'Câu hỏi'], ['sa', 'Thiết kế (SA)']])];
const approval = (f, step) => (handoff(f, step) ? el('span', { class: 'turn' }, `Chờ ở cổng ${step === 'ba' ? 'SA' : 'Delivery'}`)
  : (f.tickets ?? []).some((t) => t.kind === 'handoff' && t.from === step && ['accepted', 'done'].includes(t.status)) ? el('span', { class: 'good' }, 'Đã qua cổng') : el('span', { class: 'muted' }, 'Đang viết'));
const openPoints = (f, stage) => String((f.audit?.[stage]?.open.length ?? 0) + (f.questions ?? []).filter((q) => q.stage === stage && q.status !== 'answered').length);

function pageBa(p) {
  const data = p.features.filter((f) => f.ba?.rules);
  return [...docsHead(p, 'ba'), data.length ? table('Tài liệu BA', ['Tài liệu', 'Rules', 'Yêu cầu', 'AI giả định', 'Chưa ai xác nhận', 'Trạng thái'], data.map((f) => [
    linkTo(p.repo, f), String(f.ba.rules.length), String(f.ba.requirements.length), String(guessed(f.ba).length), openPoints(f, 'ba'), approval(f, 'ba')]))
    : empty('Chưa có tài liệu BA', 'Gửi một ý tưởng để BA bắt đầu phân tích.')];
}
function pageSa(p) {
  const data = p.features.filter((f) => f.sa);
  return [...docsHead(p, 'sa'), data.length ? table('Tài liệu SA', ['Tài liệu', 'Quyết định', 'Thành phần', 'Rủi ro', 'Chưa ai xác nhận', 'Trạng thái'], data.map((f) => [
    linkTo(p.repo, f), String(f.sa.decisions.length), String(f.sa.components.length), String(f.sa.risks.length), openPoints(f, 'sa'), approval(f, 'sa')]))
    : empty('Chưa có tài liệu SA', 'SA thiết kế sau khi bạn nhận phiếu ở cổng SA.')];
}
const ANSWER = { answered: ['good', 'Bạn đã quyết định'], assumed: ['turn', 'Chưa ai xác nhận'], open: ['muted', 'Chưa trả lời'] };
function pageQuestions(p) {
  const data = questions(p).sort((a, b) => waitsFor(b.feature, b) - waitsFor(a.feature, a) || b.blocking - a.blocking);
  return [...docsHead(p, 'questions'), data.length ? [el('p', { class: 'muted doc' }, 'Câu bạn không trả lời sẽ dùng phương án đề xuất và ghi rõ là chưa ai xác nhận.'), el('br'), table('Câu hỏi', ['Câu hỏi', 'Đang dùng', 'Trạng thái', 'Feature'], data.map((q) => [
    [q.question, q.blocking ? el('div', { class: 'turn small' }, 'Câu chặn') : null], q.answer || q.recommended,
    waitsFor(q.feature, q) ? el('span', { class: 'turn' }, 'Chờ bạn trả lời') : el('span', { class: ANSWER[q.status][0] }, ANSWER[q.status][1]), linkTo(p.repo, q.feature)]))]
    : empty('Không có câu hỏi nào', 'Điều BA, SA hoặc người soát chưa rõ sẽ hiện ở đây.')];
}

// ---------- tickets ----------

/** Tasks that cannot go on until this ticket is decided: the ones on it and everything that waits for them. */
function heldBy(f, t) {
  if (!f.plan) return [];
  const done = (id) => f.task_state?.[id]?.status === 'done';
  if (t.kind === 'handoff') return f.plan.tasks.map((x) => x.id).filter((id) => !done(id));
  const held = new Set(t.tasks);
  for (let size = -1; size !== held.size;) {
    size = held.size;
    f.plan.tasks.forEach((x) => { if (x.depends_on.some((d) => held.has(d))) held.add(x.id); });
  }
  return [...held].filter((id) => !done(id));
}
const heldText = (f, t) => { const held = heldBy(f, t); return held.length ? `Đang giữ ${held.length} task: ${held.join(', ')}` : null; };
const KIND = { idea: 'Ý tưởng', handoff: 'Bàn giao', return: 'Trả ngược', request: 'Yêu cầu của bạn' };
const route = (t) => `${KIND[t.kind]} từ ${SENDER[t.from]}`;

const ACTION = { accept: 'Nhận', forward: 'Chuyển tiếp', back: 'Trả lại nơi gửi', reject: 'Bác' };
const pre = (text) => el('p', { class: 'pre' }, text);
const row = (name, value) => (value ? [el('dt', {}, name), el('dd', {}, value)] : null);

/** One pending ticket with everything needed to decide on it. */
function ticketCard(repo, f, t, reload) {
  const message = alertBox();
  const from = t.kind === 'handoff' ? t.from : '';
  const asks = from ? (f.questions ?? []).filter((q) => q.stage === from && q.status === 'open').sort((a, b) => b.blocking - a.blocking) : [];
  const stuck = from ? (f.audit?.[from]?.open ?? []).filter((x) => x.blocking) : [];
  const card = (...parts) => el('section', { class: 'card gate' }, el('header', {}, el('p', {}, `Cổng ${GATE[t.gate]}`), el('h2', {}, t.title), el('p', { class: 'sr' }, t.id)), el('div', {}, pre(t.reason),
    el('dl', {}, row('Phiếu', `${t.id}, ${route(t)[0].toLowerCase()}${route(t).slice(1)}`), row('Bằng chứng', t.evidence ? pre(t.evidence) : null), row('Nghi gốc lỗi ở', t.suspect ? el('strong', {}, GATE[t.suspect]) : null), row('Yêu cầu', t.refs.join(', ')), row('Ảnh hưởng', heldText(f, t)?.replaceAll('-', '\u2011')),
      row('Đã qua', t.history.length ? list(t.history.map((h) => `${ACTION[h.action]}${h.to ? ` sang ${GATE[h.to]}` : ''}${h.note ? `: ${h.note}` : ''}`)) : null)), parts));
  if (decidedOf(f, t)) return card(el('p', { class: 'note good' }, `Bạn đã chọn: ${ACTION[decidedOf(f, t).decision]}. ${f.run?.active ? 'Sẽ áp dụng khi task đang chạy xong.' : 'Chưa áp dụng, hãy bấm Chạy tiếp.'}`));

  const forms = asks.map((q) => {
    const other = el('input', { type: 'text', maxLength: 1000, 'aria-label': `Câu trả lời khác cho ${q.id}`, placeholder: 'Câu trả lời khác' });
    const pick = q.options.map((o) => el('label', { class: 'check' }, el('input', { type: 'radio', name: q.id, value: o }), el('span', {}, o, o === q.recommended ? el('span', { class: 'muted' }, ' (đề xuất)') : null)));
    const box = el('fieldset', {}, el('legend', {}, q.question, q.blocking ? el('span', { class: 'turn' }, ' (câu chặn)') : null), q.why ? el('p', { class: 'muted small' }, q.why) : null, pick, other);
    other.addEventListener('input', () => { if (other.value.trim()) box.querySelectorAll('input[type=radio]').forEach((x) => { x.checked = false; }); });
    box.addEventListener('change', (event) => { if (event.target.type === 'radio') other.value = ''; });
    return { box, value: () => { const v = other.value.trim() || box.querySelector('input:checked')?.value; return v ? `${q.id}: ${v}` : ''; } };
  });
  const note = el('textarea', { id: `note-${t.id}`, rows: 3, maxLength: 14000 });
  const answers = () => forms.map((x) => x.value()).filter(Boolean);
  const act = (decision, label, to = '', main = false) => el('button', { type: 'button', class: main ? 'main' : 'quiet', onclick: (event) => {
    const text = [...answers(), note.value.trim()].filter(Boolean).join('\n');
    if (decision !== 'back' && answers().length) { message.textContent = `Câu trả lời cần được ${SENDER[from]} đưa vào tài liệu trước. Hãy bấm "Trả lại ${SENDER[t.from]}", hoặc bỏ chọn rồi nhận.`; return; }
    if (['back', 'reject'].includes(decision) && !text) { message.textContent = 'Hãy ghi lý do hoặc trả lời một câu hỏi, để nơi gửi biết phải làm gì.'; note.focus(); return; }
    submitter(message, async () => { await api(`features${at(repo)}`, { action: 'decide', slug: f.slug, ticket: t.id, decision, to, note: text }); await reload(); })(event);
  } }, label);
  const onward = ['ba', 'sa'].filter((g) => g !== t.gate && g !== HOME[t.from]);
  return card(stuck.length ? el('div', { class: 'note turn' }, el('strong', {}, 'AI chưa tự sửa được'), list(stuck.map((x) => [el('strong', {}, x.title), el('div', {}, x.detail)]))) : null,
    asks.length ? [el('p', { class: 'muted small' }, `Trả lời câu bạn chắc rồi trả lại ${SENDER[from]}. Nhận phiếu mà bỏ trống thì dùng đề xuất và ghi là chưa ai xác nhận.`), forms.map((x) => x.box)] : null,
    el('div', {}, el('label', { htmlFor: note.id }, 'Ghi chú cho nơi nhận'), note),
    el('div', { class: 'actions' }, message, act('accept', `Nhận vào ${GATE[t.gate]}`, '', true), onward.map((g) => act('forward', `Chuyển sang cổng ${GATE[g]}`, g)),
      act('back', `Trả lại ${SENDER[t.from]}`), t.kind === 'return' ? act('reject', 'Bác, giữ nguyên') : null));
}

const opened = new Map(); // which parts the person has opened, so a refresh does not close them
const section = (title, open, ...children) => {
  const key = `${location.hash}|${title.replace(/\d+/g, '')}`;
  return el('details', { open: opened.get(key) ?? open, ontoggle: (event) => opened.set(key, event.currentTarget.open) }, el('summary', {}, icon('next'), title), el('div', {}, children));
};

function requestForm(repo, f, reload) {
  const message = alertBox();
  const to = el('select', { id: 'to' }, [f.ba && ['ba', 'BA: đổi hoặc thêm yêu cầu'], f.ba && ['sa', 'SA: đổi thiết kế'], f.plan && ['delivery', 'Delivery: sửa code, thêm task']].filter(Boolean).reverse().map(([v, label]) => el('option', { value: v }, label)));
  const note = el('textarea', { id: 'request', rows: 3, maxLength: 14000 });
  return section('Gửi yêu cầu mới', false, el('p', { class: 'muted small' }, 'Yêu cầu của bạn được nhận ngay. Kết quả vẫn phải qua cổng của bước sau.'), el('label', { htmlFor: 'to' }, 'Gửi tới'), to, el('label', { htmlFor: 'request' }, 'Nội dung'), note, message,
    el('div', { class: 'actions' }, el('button', { onclick: submitter(message, async () => { await api(`features${at(repo)}`, { action: 'decide', slug: f.slug, decision: 'request', to: to.value, note: note.value }); await reload(); }) }, 'Gửi')));
}

const RESULT = { accepted: 'Đã nhận, đang làm', done: 'Xong', back: 'Đã trả lại', rejected: 'Đã bác', replaced: 'Thay bằng bản mới hơn' };
function ticketLog(f) {
  const before = (f.tickets ?? []).filter((t) => t.status !== 'pending').reverse();
  return before.length ? section(`Lịch sử phiếu (${before.length})`, false, rows(before.map((t) => [t.id, el('strong', {}, t.title), el('p', { class: 'muted small' }, `${route(t)} tới ${GATE[t.gate]}. ${RESULT[t.status]}.`), t.note ? el('p', {}, `Bạn: ${t.note}`) : null, t.answer ? el('p', {}, t.answer) : null]))) : '';
}

// ---------- tasks: board and flow ----------

const COLUMNS = [['waiting', 'Đang đợi'], ['ready', 'Sẵn sàng'], ['running', 'Đang chạy'], ['failed', 'Đang vướng'], ['done', 'Xong']];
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
    const state = now === 'blocked' || (now === 'running' && !f.run?.active) ? 'failed' : now ?? (waits.length ? 'waiting' : 'ready');
    return [t.id, { state, waits, opens: f.plan.tasks.filter((x) => x.depends_on.includes(t.id)).map((x) => x.id), ...saved[t.id] }];
  }));
}

function openTask(repo, f, t, info) {
  const i = info.get(t.id);
  const dialog = el('dialog', { 'aria-labelledby': 'task-title', onclose: () => dialog.remove() }, el('p', { class: 'row' }, el('span', { class: 'id' }, t.id), el('strong', { class: `st ${i.state}` }, LABEL[i.state])), el('h2', { id: 'task-title' }, t.title),
    i.ticket ? el('p', { class: 'note turn' }, `Dev không làm được task này. Đang chờ bạn quyết định phiếu ${i.ticket}.`) : i.state === 'failed' ? el('p', { class: 'note bad' }, i.error || 'Lần chạy dừng giữa chừng. Bấm Chạy tiếp ở trang feature để làm lại task này.') : null,
    i.passed === false ? el('p', { class: 'note turn' }, 'Xong nhưng lệnh kiểm tra còn lỗi. Reviewer sẽ yêu cầu sửa.') : null,
    el('p', {}, t.description), el('h3', {}, 'Xong khi'), list(t.done_when),
    el('dl', {}, row('Đang đợi', i.waits.join(', ')), row('Phụ thuộc', t.depends_on.join(', ') || 'Không'), row('Mở khóa cho', i.opens.join(', ')), row('Phủ yêu cầu', t.covers.join(', ')),
      row('File', t.files.join(', ')), row('Commit', i.commit ? link(`https://github.com/${repo}/commit/${i.commit}`, i.commit.slice(0, 7)) : null)),
    el('form', { method: 'dialog', class: 'actions' }, el('button', { class: 'quiet' }, 'Đóng')));
  document.body.append(dialog);
  dialog.showModal();
}

function boardView(repo, f, info) {
  return el('div', { class: 'lanes' }, COLUMNS.map(([state, label]) => {
    const cards = f.plan.tasks.filter((t) => info.get(t.id).state === state);
    return el('section', { class: 'lane' }, el('h3', {}, label, el('span', { class: 'muted' }, String(cards.length))), cards.map((t) => el('button', { class: `task ${state}`, onclick: () => openTask(repo, f, t, info) },
      el('span', { class: 'id' }, t.id), el('strong', {}, t.title),
      state === 'waiting' ? el('span', { class: 'muted small' }, `Đợi ${info.get(t.id).waits.join(', ')}`) : null,
      info.get(t.id).ticket ? el('span', { class: 'turn small' }, `Chờ phiếu ${info.get(t.id).ticket}`) : null,
      info.get(t.id).passed === false ? el('span', { class: 'turn small' }, 'Kiểm tra còn lỗi') : null)));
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
  const size = { W: 210, H: 88, GAP: 70, ROW: 20, TOP: 46 };
  const { W, H, GAP } = size;
  const { spot, links, waves, width, height } = layout(f.plan.tasks, size);
  const wires = svg('svg', { class: 'wires', width, height, 'aria-hidden': 'true' }, svg('marker', { id: 'arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' }, svg('path', { d: 'M0 0L8 4L0 8z' })));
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
    const line = svg('path', { class: info.get(from).state === 'done' ? 'met' : '', 'marker-end': 'url(#arrow)', d });
    wires.append(line);
    return { line, ends: [from, to] };
  });
  const light = (id) => lines.forEach(({ line, ends }) => line.classList.toggle('lit', ends.includes(id)));
  const box = el('div', { class: 'flow' }, wires,
    waves.map((n, x) => { const head = el('div', { class: 'wave' }, `Đợt ${x + 1}`, el('span', { class: 'muted small' }, n > 1 ? `, ${n} task song song` : '')); head.style.left = `${x * (W + GAP)}px`; return head; }),
    f.plan.tasks.map((t) => {
      const i = info.get(t.id);
      const node = el('button', { class: `task ${i.state}`, onclick: () => openTask(repo, f, t, info), onmouseenter: () => light(t.id), onmouseleave: () => light(''), onfocus: () => light(t.id), onblur: () => light('') },
        el('span', { class: 'top' }, el('span', { class: 'id' }, t.id), el('span', { class: `st ${i.state}` }, LABEL[i.state])), el('strong', { class: 'clip' }, t.title),
        t.depends_on.length ? el('span', { class: 'sr' }, `Phụ thuộc ${t.depends_on.join(', ')}`) : null);
      Object.assign(node.style, { left: `${spot.get(t.id).x}px`, top: `${spot.get(t.id).y}px`, width: `${W}px`, height: `${H}px` });
      return node;
    }));
  Object.assign(box.style, { width: `${width}px`, height: `${height}px` });
  return [el('div', { class: 'scroll', tabIndex: 0, role: 'region', 'aria-label': 'Sơ đồ luồng task' }, box),
    el('p', { class: 'hint' }, 'Mũi tên đi từ task phải xong trước tới task đợi nó. Task cùng một đợt không phụ thuộc nhau nên chạy song song được.')];
}

function taskPanel(repo, f, lead) {
  const info = taskInfo(f);
  const place = el('div', {});
  const tab = (key, label) => el('button', { type: 'button', onclick: () => { taskView = key; draw(); } }, label);
  const tabs = { board: tab('board', 'Bảng'), flow: tab('flow', 'Sơ đồ luồng') };
  const draw = () => {
    Object.entries(tabs).forEach(([key, b]) => b.setAttribute('aria-pressed', String(key === taskView)));
    place.replaceChildren(...[taskView === 'board' ? boardView(repo, f, info) : flowView(repo, f, info)].flat());
  };
  draw();
  return [el('div', { class: 'pick' }, lead ?? el('span', { class: 'muted' }, taskCount(f)), el('div', { class: 'switch', role: 'group', 'aria-label': 'Cách xem' }, Object.values(tabs))), place];
}

function pageTasks(p, reload) {
  const all = p.features.filter((f) => f.plan);
  if (!all.length) return [heading('Bảng task'), empty('Chưa có task nào', 'PM chia task sau khi bạn nhận phiếu ở cổng Delivery.')];
  const f = all.find((x) => x.slug === taskFeature) ?? all.find((x) => x.run?.active) ?? all[0];
  const choose = el('select', { id: 'feature', onchange: () => { taskFeature = choose.value; reload(); } }, all.map((x) => el('option', { value: x.slug, selected: x === f }, titleOf(x))));
  return [heading('Bảng task', [taskCount(f), '. ', status(f)], button(home(p.repo, `f/${f.slug}`), null, 'Mở feature', 'quiet')), taskPanel(p.repo, f, el('label', { htmlFor: 'feature' }, 'Feature', choose))];
}

// ---------- settings ----------

const settingsHead = (p, page) => [heading('Cài đặt'), subTabs(p.repo, page, [['settings', 'Cách chạy AI'], ['agents', 'Đội agent'], ['project', 'Project và repo']])];

function pageAgents(p) {
  const team = [['ba', 'BA', 'Tách ý tưởng thành rules, yêu cầu và user stories'], ['auditor', 'Người soát', 'Tìm điểm mù và mâu thuẫn trong tài liệu BA, SA'], ['sa', 'SA', 'Thiết kế giải pháp'], ['pm', 'PM', 'Chia task và xác định task nào đợi task nào'], ['dev', 'Dev', 'Viết code và test, commit từng task'], ['reviewer', 'Reviewer', 'Đối chiếu code với yêu cầu, trả về sửa, nhận xét trên PR']];
  const file = (path) => `https://github.com/${p.repo}/${path}`;
  return [...settingsHead(p, 'agents'), p.configured ? table('Đội agent', ['Agent', 'Model', 'Skill'], team.map(([key, name, job]) => [
    [el('strong', {}, name), el('div', { class: 'muted small' }, job)], p.config[key] || { auditor: 'Theo model của Reviewer', pm: 'Theo model của SA' }[key] || 'Xem trong file cấu hình',
    p.skills.includes(key) ? link(file(`tree/${p.branch}/.baton/skills/${key}`), 'Skill riêng') : [el('span', {}, 'Mặc định. '), link(file(`new/${p.branch}?filename=.baton/skills/${key}/SKILL.md`), 'Thêm skill riêng')]]))
    : notReady(p)];
}

const PRESETS = {
  node: ['Node.js', 'node:22', 'npm ci', 'npm test'],
  python: ['Python', 'python:3.13', 'python -m venv .venv && .venv/bin/pip install -r requirements.txt', '.venv/bin/python -m pytest'],
  other: ['Khác', '', '', ''],
};

const MODEL_FIELDS = ['ba', 'sa', 'dev', 'reviewer'];
const PROVIDERS = {
  api: { name: 'API key, trả theo lượng dùng', secret: 'AI_GATEWAY_KEY', value: 'API key của bạn', models: ['', '', '', ''],
    hint: 'Tên model đúng như dịch vụ AI yêu cầu.' },
  'claude-code': { name: 'Gói Claude (Pro, Max, Team…)', secret: 'CLAUDE_CODE_OAUTH_TOKEN', value: 'token in ra khi chạy lệnh claude setup-token trên máy bạn', models: ['sonnet', 'sonnet', 'sonnet', 'opus'],
    hint: 'Dùng tên ngắn như sonnet, opus hoặc tên đầy đủ. Baton chạy bằng Claude Code và dùng chung hạn mức với gói của bạn.' },
  codex: { name: 'Gói ChatGPT (Plus, Pro…)', secret: 'CODEX_AUTH_JSON', value: 'toàn bộ nội dung file auth.json của Codex', models: ['', '', '', ''],
    hint: 'Tên model hiện trong lệnh /model của Codex. Mỗi lúc chỉ chạy một task và một feature, vì cả repo dùng chung một đăng nhập.' },
};
const providerOf = (p) => p.config?.provider || 'api';


/** The first setup, or, with `update`, only how the AI runs. */
function setupForm(p, reload, update = false) {
  const message = alertBox();
  const now = update ? providerOf(p) : 'api';
  const f = {
    base_url: field('Địa chỉ gateway AI', 'base_url', { type: 'url', required: true, placeholder: 'https://…/v1', value: update ? p.config.base_url : '' }, 'Chuẩn OpenAI (/chat/completions), có hỗ trợ tool calling.'),
    ba: field('Model cho BA', 'ba', { required: true }), sa: field('Model cho SA', 'sa', { required: true }),
    dev: field('Model cho Dev', 'dev', { required: true }), reviewer: field('Model cho Reviewer', 'reviewer', { required: true }, 'Nên khác model của Dev.'),
    container: field('Image Docker', 'container', { required: true, value: PRESETS.node[1] }, 'Code của dự án được cài và test trong image này.'),
    setup: field('Lệnh cài đặt', 'setup', { value: PRESETS.node[2] }, 'Thư viện phải nằm trong thư mục dự án, ví dụ node_modules hoặc .venv, và có trong .gitignore.'),
    checks: field('Lệnh kiểm tra, mỗi dòng một lệnh', 'checks', { rows: 3, required: true, value: PRESETS.node[3] }),
  };
  const preset = el('select', { id: 'preset', onchange: () => ['container', 'setup', 'checks'].forEach((k, i) => { f[k].input.value = PRESETS[preset.value][i + 1]; }) },
    Object.entries(PRESETS).map(([k, v]) => el('option', { value: k }, v[0])));
  const hint = el('p', { class: 'hint' });
  const address = el('div', {}, f.base_url.nodes);
  const choose = () => {
    const chosen = PROVIDERS[provider.value];
    address.hidden = provider.value !== 'api';
    f.base_url.input.disabled = address.hidden; // a hidden empty field would block the form
    hint.textContent = chosen.hint;
    MODEL_FIELDS.forEach((k, i) => { f[k].input.value = update && provider.value === now ? p.config[k] : chosen.models[i]; });
  };
  const provider = el('select', { id: 'provider', onchange: choose }, Object.entries(PROVIDERS).map(([k, v]) => el('option', { value: k, disabled: k === 'codex' && !p.private, selected: k === now }, v.name + (k === 'codex' && !p.private ? ' – chỉ cho repo private' : ''))));
  choose();
  const parts = Object.entries(f).filter(([k]) => k !== 'base_url').map(([, v]) => v.nodes);
  const ai = [el('label', { htmlFor: 'provider' }, 'Chạy AI bằng'), provider, address, hint, parts.slice(0, 4)];
  const send = (data) => api(`setup${at(p.repo)}`, { ...data, provider: provider.value });
  const typed = (keys) => Object.fromEntries(keys.map((k) => [k, f[k].input.value.trim()]));
  if (update) {
    return el('form', { class: 'card narrow', onsubmit: submitter(message, async () => { await send({ ...typed(['base_url', ...MODEL_FIELDS]), update: true }); await reload(); }) },
      el('h2', {}, 'Cách chạy AI'), ai, el('p', { class: 'hint' }, 'Baton mở một PR đổi cấu hình. Các mục khác trong file được giữ nguyên.'),
      el('div', { class: 'actions' }, el('button', {}, p.setup ? 'Cập nhật PR' : 'Tạo PR đổi cấu hình')), message);
  }
  return el('form', { class: 'card narrow', onsubmit: submitter(message, async () => {
    const data = typed(Object.keys(f));
    data.checks = data.checks.split('\n').map((c) => c.trim()).filter(Boolean);
    await send(data);
    await reload();
  }) }, el('h2', {}, p.setup ? 'Sửa cấu hình trong PR' : 'Cấu hình agent'), ai, el('label', { htmlFor: 'preset' }, 'Loại dự án'), preset, parts.slice(4),
    el('p', { class: 'hint' }, 'Baton mở một PR thêm hai file vào repo. Code của bạn chưa thay đổi cho tới khi bạn merge.'),
    el('div', { class: 'actions' }, el('button', {}, p.setup ? 'Cập nhật PR' : 'Tạo PR cài đặt')), message);
}

function pageSettings(p, reload) {
  const github = `https://github.com/${p.repo}`;
  const need = p.setup && PROVIDERS[p.setup.provider];
  return [...settingsHead(p, 'settings'),
    p.setup ? el('section', { class: 'card gate narrow' }, el('header', {}, el('p', {}, 'Chờ bạn'), el('h2', {}, 'Còn ba việc trên GitHub')), el('div', {}, el('ol', { class: 'todo' },
      el('li', {}, link(`${github}/settings/secrets/actions/new`, 'Thêm secret'), ' tên ', el('code', {}, need.secret), `, giá trị là ${need.value}. `, link('https://github.com/Mentoriassssssss/baton#lấy-key-hoặc-token', 'Cách lấy')),
      el('li', {}, link(`${github}/settings/actions`, 'Mở cài đặt Actions'), ', bật “Allow GitHub Actions to create and approve pull requests”.'),
      el('li', {}, link(p.setup.url, 'Xem và merge PR cài đặt'), '.')), el('div', { class: 'actions' }, el('button', { onclick: submitter(alertBox(), reload) }, 'Tôi đã làm xong')))) : '',
    setupForm(p, reload, p.configured)];
}

function pageProject(p, reload) {
  const saved = alertBox();
  const removed = alertBox();
  const name = field('Tên project', 'name', { required: true, maxLength: 80, value: p.name });
  const about = field('Mô tả', 'about', { rows: 2, maxLength: 500, value: p.description });
  const github = `https://github.com/${p.repo}`;
  return [...settingsHead(p, 'project'),
    el('section', { class: 'card narrow' }, el('h2', {}, 'Repo GitHub'), el('div', { class: 'row' }, link(github, p.repo), el('span', { class: p.configured ? 'good' : 'turn' }, p.configured ? 'Đã nối, agent chạy được' : p.setup ? 'Đã nối, chờ merge PR cài đặt' : 'Đã nối, chưa cấu hình agent')),
      p.private ? '' : el('p', { class: 'turn' }, 'Repo này public: ý tưởng, thiết kế và nhật ký chạy cũng công khai.'),
      p.configured ? el('p', { class: 'facts' }, link(`${github}/edit/${p.branch}/.baton/config.toml`, 'File cấu hình'), link(`${github}/settings/secrets/actions`, `Secret ${PROVIDERS[providerOf(p)]?.secret ?? ''}`), link(`${github}/settings/actions`, 'Quyền tạo PR của Actions')) : ''),
    el('form', { class: 'card narrow', onsubmit: submitter(saved, async () => { await api(`projects${at(p.repo)}`, { name: name.input.value, description: about.input.value }); await reload(); refresh('projects').then(redrawTop, () => {}); toast('Đã lưu.'); }) },
      el('h2', {}, 'Thông tin'), name.nodes, about.nodes, saved, el('div', { class: 'actions' }, el('button', {}, 'Lưu'))),
    el('section', { class: 'card narrow' }, el('h2', {}, 'Ngắt kết nối repo'), el('p', {}, 'Project biến mất khỏi Baton. Code, PR và dữ liệu feature vẫn còn trên GitHub; tạo lại project với repo này thì thấy lại.'), removed,
      el('div', { class: 'actions' }, el('button', { class: 'danger', onclick: submitter(removed, async () => {
        if (!confirm(`Ngắt kết nối "${p.name}" khỏi Baton?`)) return;
        await api(`projects${at(p.repo)}`, { remove: true });
        forget(p.repo);
        cache.delete(`projects${at(p.repo)}`);
        await refresh('projects');
        location.hash = '#/';
      }) }, 'Ngắt kết nối')))];
}

// ---------- one feature ----------

const KINDS = { blind_spot: 'Điểm mù', conflict: 'Mâu thuẫn', unclear: 'Chưa rõ', drift: 'Lệch nguồn', unapplied: 'Chưa áp dụng câu trả lời' };
function audit(f, stage) {
  const a = f.audit?.[stage];
  if (!a) return '';
  return section(`Soát điểm mù (${a.fixed.length} đã sửa, ${a.open.length} còn mở)`, a.open.length > 0, el('p', {}, a.summary),
    a.open.length ? [el('h3', {}, 'Còn mở'), plain(a.open.map((x) => [el('strong', {}, `${KINDS[x.kind]}: ${x.title}`), x.detail]))] : null,
    a.fixed.length ? [el('h3', {}, 'AI đã tự sửa'), list(a.fixed)] : null,
    el('h3', {}, 'Đã soát'), plain(a.checked.map((c) => [el('strong', {}, c.area), el('p', { class: 'muted' }, c.note)])));
}

/** The documents of a feature, one tab each. */
function documents(repo, f) {
  const out = {};
  if (f.ba?.rules) {
    const weak = new Set(guessed(f.ba).map((r) => r.id));
    out.ba = ['Yêu cầu', () => [el('p', {}, f.ba.summary),
      el('h2', {}, 'Rules'), rows(f.ba.rules.map((r) => [r.id, r.text, r.quote ? el('p', { class: 'muted small' }, `“${r.quote}”`) : el('p', { class: 'turn small' }, 'AI giả định')])),
      el('h2', {}, 'Yêu cầu'), rows(f.ba.requirements.map((r) => [r.id, r.text, el('p', { class: `small ${weak.has(r.id) ? 'turn' : 'muted'}` }, `Từ ${r.rules.join(', ')}${weak.has(r.id) ? ', AI giả định' : ''}`)])),
      f.ba.out_of_scope.length ? [el('h2', {}, 'Không làm'), list(f.ba.out_of_scope)] : null,
      el('h2', {}, 'User stories'), rows(f.ba.stories.map((s) => [s.id, `Là ${s.as_a}, tôi muốn ${s.i_want}, để ${s.so_that}.`, list(s.acceptance)])),
      audit(f, 'ba')]];
  }
  if (f.sa) {
    out.sa = ['Thiết kế', () => [el('p', {}, f.sa.overview),
      f.sa.decisions.length ? [el('h2', {}, 'Quyết định'), plain(f.sa.decisions.map((d) => [el('strong', {}, d.title), d.reason]))] : null,
      el('h2', {}, 'Thành phần'), plain(f.sa.components.map((c) => [el('strong', {}, c.name), c.change, el('p', { class: 'muted small' }, `Phủ ${(c.covers ?? []).join(', ')}`)])),
      f.sa.api.length ? [el('h2', {}, 'API'), plain(f.sa.api.map((a) => [el('code', {}, a.operation), a.response, el('p', { class: 'muted small' }, `Lỗi: ${a.errors}`)]))] : null,
      f.sa.risks.length ? [el('h2', {}, 'Rủi ro'), list(f.sa.risks)] : null, audit(f, 'sa')]];
  }
  if (f.plan) out.plan = [`Task (${f.plan.tasks.length})`, () => [el('p', {}, f.plan.summary), taskPanel(repo, f)]];
  if (f.review) {
    const kinds = { blocking: 'Chặn', important: 'Quan trọng', nit: 'Nhỏ' };
    const met = { met: ['good', 'Đạt'], partial: ['turn', 'Đạt một phần'], missing: ['bad', 'Chưa có'] };
    out.review = [`Review (${f.review.findings.length})`, () => [el('p', {}, f.review.summary),
      (f.checks ?? []).length ? [el('h2', {}, 'Lệnh kiểm tra'), plain(f.checks.map((c) => [el('p', { class: 'row' }, el('code', {}, c.command), el('strong', { class: c.passed ? 'good' : 'bad' }, c.passed ? 'Đạt' : 'Lỗi'))]))] : null,
      el('h2', {}, 'Độ phủ yêu cầu'), rows(f.review.coverage.map((c) => [c.id, el('strong', { class: met[c.status][0] }, met[c.status][1]), el('p', { class: 'muted small' }, c.evidence)])),
      f.review.findings.length ? [el('h2', {}, 'Nhận xét'), plain(f.review.findings.map((x) => [el('strong', {}, `${kinds[x.severity]}: ${x.title}`), x.detail, el('code', {}, x.file)]))] : null]];
  }
  if (f.idea) out.idea = ['Ý tưởng', () => [pre(f.idea)]];
  return out;
}

const chosenTab = new Map();
function pageFeature(repo, f, reload) {
  const docs = documents(repo, f);
  const sent = pendingOf(f).find((t) => t.kind === 'handoff')?.from;
  const start = [chosenTab.get(f.slug), sent, 'review', 'plan', 'sa', 'ba', 'idea'].find((k) => docs[k]);
  const message = alertBox();
  const open = pendingOf(f).sort((a, b) => heldBy(f, b).length - heldBy(f, a).length);
  const failed = f.error || f.run?.failed;
  const aside = el('aside', { class: 'stack', 'aria-label': 'Quyết định của bạn' },
    (f.notices ?? []).length && open.length ? el('p', { class: 'note turn' }, `Lần trước có quyết định không áp dụng được: ${f.notices.at(-1)}`) : null,
    stopped(f) ? el('section', { class: 'card' }, el('h2', { class: failed ? 'bad' : '' }, failed ? 'Flow đã dừng' : 'Có quyết định chưa áp dụng'),
      el('p', { class: 'pre' }, f.error || (f.run?.failed ? 'Lần chạy cuối không hoàn tất. Mở nhật ký để xem nguyên nhân.' : 'Quyết định tới sau khi lượt chạy vừa kết thúc.')), message,
      f.idea ? el('div', { class: 'actions' }, el('button', { onclick: submitter(message, async () => { await api(`features${at(repo)}`, { action: 'continue', slug: f.slug }); await reload('Đã gửi. GitHub cần vài giây để bắt đầu chạy.'); }) }, 'Chạy tiếp')) : null) : null,
    open.map((t) => ticketCard(repo, f, t, () => reload(f.run?.active ? 'Đã ghi quyết định. Baton áp dụng khi task đang chạy xong.' : 'Đã gửi. GitHub cần vài giây để bắt đầu chạy.'))),
    el('div', {}, f.ba ? requestForm(repo, f, () => reload('Đã gửi yêu cầu.')) : '', ticketLog(f)));
  const place = el('div', { class: 'doc' });
  const split = el('div', { class: 'split' });
  const tabs = Object.entries(docs).map(([key, [label]]) => el('button', { type: 'button', 'data-tab': key, onclick: () => { chosenTab.set(f.slug, key); draw(key); } }, label));
  const draw = (key) => {
    tabs.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === key)));
    split.classList.toggle('wide', key === 'plan'); // the board needs the width
    place.classList.toggle('doc', key !== 'plan');
    place.replaceChildren(...docs[key][1]().flat(Infinity).filter(Boolean));
    fitPanel();
  };
  if (start) draw(start);
  split.append(el('div', {}, tabs.length ? el('div', { class: 'tabs', role: 'group', 'aria-label': 'Tài liệu của feature' }, tabs) : null, start ? place : empty('Đang khởi động', 'BA bắt đầu phân tích sau khi GitHub chuẩn bị xong máy chạy.')), aside);
  return [el('p', { class: 'crumb' }, el('a', { href: home(repo, 'delivery') }, icon('back'), 'Feature')),
    heading(titleOf(f), '', f.pr ? link(f.pr.url, [icon('pull'), `Review Pull Request #${f.pr.number}`], { class: 'button' }) : null), track(steps(f), true),
    el('p', { class: 'facts' }, status(f), f.tokens ? el('span', {}, `${f.tokens.toLocaleString('vi-VN')} token`) : '', link(f.run?.url, 'Nhật ký chạy')), split];
}

// ---------- moving between pages ----------

const PAGES = { '': pageHome, gates: pageHome, ideas: pageIdeas, ba: pageBa, questions: pageQuestions, sa: pageSa, tasks: pageTasks, delivery: pageDelivery, agents: pageAgents, settings: pageSettings, project: pageProject };
const TITLES = { '': 'Việc của bạn', gates: 'Việc của bạn', ideas: 'Ý tưởng mới', ba: 'Tài liệu BA', questions: 'Câu hỏi', sa: 'Tài liệu SA', tasks: 'Bảng task', delivery: 'Feature', agents: 'Đội agent', settings: 'Cài đặt', project: 'Project' };
let timer;
let typed = false; // the person has started to fill something in on this page
let shown = ''; // the data behind what is on screen
let clicked = false;
const scrolls = new Map();
let current = location.hash;
app.addEventListener('input', () => { typed = true; });
addEventListener('click', (event) => { if (event.target.closest?.('a[href^="#"]')) clicked = true; }, true);

function paint(nodes) {
  typed = false;
  app.removeAttribute('aria-busy');
  app.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
  fitPanel();
}
function place() {
  const [kind, owner, name, page = '', slug] = location.hash.slice(2).split('/');
  const repo = kind === 'p' && name ? `${owner}/${name}` : null;
  if (!repo) return { path: 'projects', page: null, title: 'Project' };
  if (page === 'f' && slug) return { path: `features${at(repo, slug)}`, repo, page, slug, title: slug };
  const known = Object.hasOwn(PAGES, page) ? page : '';
  return { path: `projects${at(repo)}`, repo, page: known, title: TITLES[known] };
}
const redrawTop = () => { const { repo, page } = place(); drawTop(repo, page); };
/** Fetches a project before it is opened. */
const warm = (repo) => { const path = `projects${at(repo)}`; if (Date.now() - (cache.get(path)?.when ?? 0) > FRESH) refresh(path).catch(() => {}); };

/** What we know about this place now. A feature can be shown from the data of its project while its own is on the way. */
function known({ path, repo, slug }) {
  if (cache.has(path)) return cache.get(path);
  const f = slug && cache.get(`projects${at(repo)}`)?.data.features.find((x) => x.slug === slug);
  return f && f.idea ? { data: f, text: '', when: 0 } : null;
}
function draw(where, entry) {
  const { repo, page, slug } = where;
  shown = entry.text;
  const reload = async (say) => {
    typed = false;
    if (typeof say === 'string') toast(say);
    if (repo) forget(repo);
    await refresh(where.path);
    if (place().path === where.path) { draw(where, cache.get(where.path)); plan(where, say ? 4000 : 0); }
  };
  const again = () => draw(where, cache.get(where.path) ?? entry); // same data, other choice
  paint(slug ? pageFeature(repo, entry.data, reload) : repo ? PAGES[page](entry.data, page === 'tasks' ? again : reload) : pageProjects(entry.data));
  drawTop(repo, page);
}
/** Asks again after a while: often while something runs, not at all while the tab is hidden. */
function plan(where, soon = 0) {
  clearTimeout(timer);
  const data = cache.get(where.path)?.data;
  const wait = soon || (where.slug ? (data?.run?.active ? 10000 : 60000) : data?.features?.some?.((f) => f.run?.active) ? 20000 : 0);
  if (wait) timer = setTimeout(() => (document.hidden ? null : update(where).catch(() => plan(where))), wait);
}
/** Gets fresh data. The page is redrawn only when something changed and the person is not filling anything in. */
async function update(where) {
  await refresh(where.path);
  if (place().path !== where.path) return;
  const entry = cache.get(where.path);
  if (entry.text !== shown) {
    if (typed || document.querySelector('dialog[open]')) redrawTop(); else { const y = scrollY; draw(place(), entry); scrollTo(0, y); }
  }
  plan(where);
}

async function show() {
  clearTimeout(timer);
  const where = place();
  const entry = known(where);
  document.title = `${where.title} · Baton`;
  document.querySelectorAll('body > dialog').forEach((d) => d.remove());
  if (entry) draw(where, entry);
  else {
    shown = '';
    if (where.repo || cache.has('projects')) drawTop(where.repo, where.page);
    app.setAttribute('aria-busy', 'true');
    app.replaceChildren(el('div', { class: 'skeleton' }, el('span', { class: 'sr' }, 'Đang tải'), el('i'), el('i'), el('i'), el('i')));
  }
  scrollTo(0, clicked ? 0 : scrolls.get(location.hash) ?? 0);
  clicked = false;
  if (where.repo && !cache.has('projects')) refresh('projects').then(redrawTop, () => {}); // names for the switcher; the page does not wait for them
  if (where.slug && !cache.has(`projects${at(where.repo)}`)) refresh(`projects${at(where.repo)}`).then(redrawTop, () => {}); // the count in the menu
  if (entry && Date.now() - entry.when < FRESH) { plan(where); return; }
  try { await update(where); } catch (error) {
    if (!error || place().path !== where.path || entry) { if (error) plan(where, 20000); return; }
    paint([heading('Chưa tải được'), el('p', { class: 'note bad', role: 'alert' }, error.message),
      where.slug ? el('p', { class: 'muted' }, 'Nếu bạn vừa tạo feature, GitHub cần vài giây để bắt đầu. Trang này tự thử lại.') : '',
      el('div', { class: 'actions' }, el('button', { onclick: show }, 'Thử lại'), button('#/', null, 'Tất cả project', 'quiet'))]);
    if (where.slug) timer = setTimeout(show, 8000);
  }
}
/** The decision panel ends at the bottom of the window, so its buttons are always in view. */
function fitPanel() {
  const panel = app.querySelector('.split:not(.wide) > aside');
  if (panel) panel.style.setProperty('--room', `${Math.max(320, innerHeight - Math.max(76, panel.parentElement.getBoundingClientRect().top) - 16)}px`);
}
addEventListener('scroll', () => { scrolls.set(current, scrollY); fitPanel(); }, { passive: true });
addEventListener('resize', fitPanel);
addEventListener('hashchange', () => { current = location.hash; show(); app.focus({ preventScroll: true }); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !top.hidden) { const where = place(); if (Date.now() - (cache.get(where.path)?.when ?? 0) > FRESH) update(where).catch(() => plan(where)); else plan(where); } });
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
show();
