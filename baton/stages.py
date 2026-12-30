"""BA -> SA -> Dev -> Reviewer -> PR. Code, not the model, decides when a step is good enough."""
import json
import re
import shutil
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from .core import FlowError
from .repo import Toolbox, commit, diff_lines, failures, git, run_checks, run_command, sh

BA_CONTRACT = """{"title": "...", "summary": "...",
 "actors": ["..."], "in_scope": ["..."], "out_of_scope": ["..."],
 "rules": [{"id": "R-01", "text": "một quy tắc nghiệp vụ", "quote": "trích nguyên văn từ ý tưởng hoặc câu trả lời; để rỗng nếu là giả định"}],
 "requirements": [{"id": "FR-01", "kind": "functional | nonfunctional", "text": "một điều kiểm chứng được", "rules": ["R-01"]}],
 "stories": [{"id": "US-01", "as_a": "...", "i_want": "...", "so_that": "...",
   "acceptance": ["Given ... When ... Then ..."], "covers": ["FR-01"]}],
 "questions": [{"question": "...", "why": "chọn sai thì hỏng gì", "options": ["...", "..."], "recommended": "một trong các options", "blocking": false}]}
ID yêu cầu là FR-nn (chức năng) hoặc NFR-nn (phi chức năng)."""

SA_CONTRACT = """{"overview": "...", "decisions": [{"title": "...", "reason": "...", "alternatives": "..."}],
 "components": [{"name": "...", "change": "...", "covers": ["FR-01"]}], "data_changes": ["..."],
 "api": [{"operation": "...", "request": "...", "response": "...", "errors": "..."}],
 "flow": "các bước xử lý chính", "risks": ["..."],
 "questions": [{"question": "...", "why": "...", "options": ["...", "..."], "recommended": "một trong các options", "blocking": false}]}
Chưa chia task ở bước này. questions để rỗng khi không có gì cần người quyết định."""

AUDIT_CONTRACT = """{"summary": "...",
 "checked": [{"area": "tên mục cần soát, chép đúng", "note": "đã xem gì, kết luận gì"}],
 "findings": [{"kind": "blind_spot | conflict | unclear | drift | unapplied", "refs": ["FR-01"], "title": "...",
   "detail": "tình huống cụ thể mà tài liệu chưa trả lời hoặc trả lời sai", "blocking": false,
   "owner": "author | user", "question": "...", "options": ["...", "..."], "recommended": "một trong các options"}]}
owner = author khi tác giả tự sửa được từ thông tin đã có; owner = user khi phải có người quyết định.
question, options, recommended chỉ cần khi owner = user. Mỗi mục cần soát phải có đúng một dòng trong checked."""

PLAN_CONTRACT = """{"summary": "...",
 "tasks": [{"id": "T-01", "title": "...", "description": "đủ để dev làm mà không phải đoán",
   "files": ["đường/dẫn sẽ tạo hoặc sửa, gồm cả test"], "covers": ["FR-01"], "depends_on": ["T-00"], "done_when": ["điều kiện kiểm chứng được"]}]}
Mỗi task là một commit chạy được và gồm cả test của nó. depends_on chỉ ghi task thật sự phải xong trước."""

REVIEW_CONTRACT = """{"summary": "...",
 "coverage": [{"id": "FR-01", "status": "met | partial | missing", "evidence": "file và test chứng minh"}],
 "findings": [{"severity": "blocking | important | nit", "file": "đường/dẫn", "line": 12,
   "title": "...", "detail": "tình huống cụ thể gây lỗi", "suggestion": "..."}]}
line là số dòng trong bản MỚI của file."""

AREAS = {
    "ba": ["Mục tiêu và phạm vi", "Người dùng, luồng và trạng thái", "Dữ liệu và quy tắc nghiệp vụ", "Ngoại lệ và sự cố",
           "Quyền, bảo mật và riêng tư", "Yêu cầu phi chức năng", "Rõ ràng và kiểm chứng được", "Nhất quán giữa các phần", "Truy vết tới nguồn và quyết định"],
    "sa": ["Đáp ứng đủ yêu cầu", "Khả thi với hệ thống hiện có", "Hợp đồng giữa các thành phần", "Dữ liệu và tính toàn vẹn", "Ngoại lệ, sự cố và đồng thời",
           "Quyền, bảo mật và riêng tư", "Hiệu năng và vận hành", "Nhất quán giữa các phần", "Truy vết tới yêu cầu và quyết định"],
}
KINDS = {"blind_spot": "Điểm mù", "conflict": "Mâu thuẫn", "unclear": "Chưa rõ", "drift": "Lệch nguồn", "unapplied": "Chưa áp dụng câu trả lời"}


def as_json(value):
    return json.dumps(value, ensure_ascii=False, indent=1)


def flat(text):
    return " ".join(str(text).split()).lower()


def unique(items, label):
    ids = [i["id"] for i in items]
    return [f"{label}: id {x} bị trùng" for x in sorted({x for x in ids if ids.count(x) > 1})]


def uncovered(wanted, items, label, key="covers"):
    seen = {c for i in items for c in i[key]}
    return ([f"{x} chưa có {label} nào phủ" for x in sorted(wanted - seen)]
            + [f"{label} nhắc tới id không tồn tại: {x}" for x in sorted(seen - wanted)])


def req_ids(run):
    return {r["id"] for r in run["ba"]["requirements"]}


# ---------- questions: one list for the whole feature, so an answer is never lost between drafts ----------

STATUS = {"open": "chờ bạn trả lời", "answered": "bạn đã quyết định", "assumed": "chưa ai xác nhận, đang dùng đề xuất"}


def question_errors(items, limit):
    errors = [f"Tối đa {limit} câu hỏi; giữ câu quan trọng nhất, còn lại chọn mặc định hợp lý"] if len(items) > limit else []
    for q in items:
        q["question"].strip(), q["blocking"]
        if len(q["options"]) < 2 or q["recommended"] not in q["options"]:
            errors.append(f"Câu hỏi '{q['question'][:60]}' cần ít nhất 2 options và recommended phải là một trong số đó")
    return errors


def add_questions(run, stage, items):
    known = list(run.get("questions", []))
    for q in items:
        if flat(q["question"]) not in {flat(k["question"]) for k in known}:
            known.append({"id": f"Q-{len(known) + 1:02}", "stage": stage, "question": q["question"], "why": q.get("why") or q.get("detail", ""),
                          "options": q["options"], "recommended": q["recommended"], "blocking": bool(q["blocking"]), "status": "open", "answer": ""})
    run.save(questions=known)


def take_answers(run, stage, text):
    """Lines like "Q-01: ..." answer a question; everything else is a note for the author."""
    questions, rest = [dict(q) for q in run.get("questions", [])], []
    by_id = {q["id"]: q for q in questions}
    for line in text.splitlines():
        m = re.match(r"\s*(Q-\d+)\s*[:：]\s*(\S.*)", line)
        if m and m[1] in by_id:
            by_id[m[1]].update(status="answered", answer=m[2].strip())
        else:
            rest.append(line)
    note = "\n".join(rest).strip()
    run.save(questions=questions, **({f"notes_{stage}": run.get(f"notes_{stage}", []) + [note]} if note else {}))


def approve(run, stage):
    """The person, or an unattended run, goes on. What nobody answered stays marked as unconfirmed."""
    run.save(questions=[{**q, "status": "assumed"} if q["status"] == "open" else q for q in run.get("questions", [])])
    if stage in WRITERS:
        WRITERS[stage](run)


def decisions(run):
    lines = [f"- {q['id']} {q['question']} → {q['answer'] or q['recommended']} ({STATUS[q['status']]})" for q in run.get("questions", [])]
    return "\n\n# CÂU HỎI ĐÃ CÓ (đừng hỏi lại; câu người dùng đã quyết định thì ưu tiên hơn mọi nguồn khác)\n" + "\n".join(lines) if lines else ""


def notes(run, stage):
    found = run.get(f"notes_{stage}", [])
    return "\n\n# GÓP Ý CỦA NGƯỜI DÙNG (ưu tiên hơn ý tưởng ban đầu)\n- " + "\n- ".join(found) if found else ""


def needs_decision(run, stage):
    """What must not be passed without a person."""
    return ([f"{q['id']}: {q['question']}\n      đề xuất: {q['recommended']}" for q in run.get("questions", [])
             if q["stage"] == stage and q["status"] == "open" and q["blocking"]]
            + [f"{f['title']}: {f['detail']}" for f in run.get("audit", {}).get(stage, {}).get("open", []) if f["blocking"]])


# ---------- independent audit: looks for what the author did not see ----------

def audited(cfg, gw, run, stage, draft, source):
    """Draft, audit, let the author fix what needs no person, then audit again. The rest becomes questions."""
    limit, fixed, open_ = cfg["limits"]["audit_rounds"], [], []
    for n in range(limit + 1):
        doc = draft(open_)
        report = audit(cfg, gw, run, stage, doc, source)
        fixed += [f["title"] for f in open_]
        open_ = [f for f in report["findings"] if f["owner"] == "author"]
        if not open_:
            break
    left = {f["title"] for f in open_}
    add_questions(run, stage, doc.get("questions", []) + [f for f in report["findings"] if f["owner"] == "user"])
    result = {"summary": report["summary"], "checked": report["checked"], "open": open_, "fixed": [t for t in fixed if t not in left]}
    run.save(**{stage: doc, "audit": {**run.get("audit", {}), stage: result}})
    return doc


def audit(cfg, gw, run, stage, doc, source):
    ids = set(re.findall(r"\b(?:R|FR|NFR|US|Q)-\d+", as_json(doc) + source + decisions(run)))

    def check(v):
        areas = [c["area"] for c in v["checked"] if str(c["note"]).strip()]
        errors = [f"checked thiếu hoặc lặp mục: {a}" for a in AREAS[stage] if areas.count(a) != 1]
        for f in v["findings"]:
            f["title"], f["detail"], f["blocking"]
            if f["kind"] not in KINDS or f["owner"] not in ("author", "user"):
                errors.append(f"'{f['title']}': kind hoặc owner không hợp lệ")
            errors += [f"'{f['title']}': id {r} không tồn tại" for r in f["refs"] if r not in ids]
        return errors + question_errors([f for f in v["findings"] if f["owner"] == "user"], cfg["limits"]["max_questions"]) + ([] if v["summary"] else ["Thiếu summary"])

    prompt = (f"# NGUỒN\n{source}{decisions(run)}\n\n# TÀI LIỆU CẦN SOÁT\n{as_json(doc)}\n\n"
              "# CÁC MỤC PHẢI SOÁT\n- " + "\n- ".join(AREAS[stage]) + "\n\nSoát độc lập. Đọc repo khi cần đối chiếu với sản phẩm hiện có.")
    return gw.structured("auditor", prompt, AUDIT_CONTRACT, check, Toolbox(cfg, run.worktree))


def fix_text(findings, previous):
    if not previous:
        return ""
    out = "\n\n# BẢN TRƯỚC, cần cập nhật\n" + as_json(previous)
    return out + ("\n\n# NGƯỜI SOÁT YÊU CẦU SỬA\n" + as_json(findings) if findings else "")


def audit_md(run, stage):
    a = run.get("audit", {}).get(stage)
    if not a:
        return ""
    out = ["", "## Soát điểm mù", "", a["summary"], "", *[f"- **{c['area']}:** {c['note']}" for c in a["checked"]]]
    if a["open"]:
        out += ["", "### Còn mở", "", *[f"- {KINDS[f['kind']]}: **{f['title']}** {f['detail']}" for f in a["open"]]]
    return "\n".join(out) + "\n"


def questions_md(run, stage):
    rows = [f"- **{q['id']}**{' (chặn)' if q['blocking'] else ''} {q['question']}  \n  → {q['answer'] or q['recommended']} _({STATUS[q['status']]})_"
            for q in run.get("questions", []) if q["stage"] == stage]
    return "\n".join(["", "## Câu hỏi", "", *(rows or ["Không có."])]) + "\n"


# ---------- BA ----------

def stage_ba(cfg, gw, run):
    answers = [q["answer"] for q in run.get("questions", [])]
    quotable = flat(" ".join([run["idea"], *run.get("notes_ba", []), *answers]))

    def check(v):
        errors = unique(v["rules"], "rules") + unique(v["requirements"], "requirements") + unique(v["stories"], "stories")
        if not v["requirements"] or not v["title"]:
            errors.append("Thiếu title hoặc requirements")
        for r in v["rules"]:
            if not re.fullmatch(r"R-\d+", r["id"]):
                errors.append(f"id {r['id']} phải là R-nn")
            if r["quote"] and flat(r["quote"]) not in quotable:
                errors.append(f"{r['id']}: quote không có nguyên văn trong ý tưởng hay câu trả lời; sửa lại hoặc để rỗng")
        errors += [f"id {r['id']} phải là FR-nn hoặc NFR-nn" for r in v["requirements"] if not re.fullmatch(r"N?FR-\d+", r["id"])]
        errors += [f"{r['id']} chưa dựa trên rule nào" for r in v["requirements"] if not r["rules"]]
        errors += uncovered({r["id"] for r in v["rules"]}, v["requirements"], "yêu cầu", "rules")
        errors += [f"{s['id']} chưa có acceptance" for s in v["stories"] if not s["acceptance"]]
        errors += uncovered({r["id"] for r in v["requirements"]}, v["stories"], "user story")
        errors += question_errors(v["questions"], cfg["limits"]["max_questions"])
        srs_md(v), stories_md(v)  # fails here, not later, when a field is missing
        return errors

    source = f"# Ý TƯỞNG FEATURE\n{run['idea']}{notes(run, 'ba')}"
    last = {"doc": run.get("ba")}

    def draft(findings):
        prompt = f"{source}{decisions(run)}{fix_text(findings, last['doc'])}\n\nTách thành rules, yêu cầu, user story. Đọc repo để hiểu sản phẩm hiện có."
        last["doc"] = gw.structured("ba", prompt, BA_CONTRACT, check, Toolbox(cfg, run.worktree))
        return last["doc"]

    audited(cfg, gw, run, "ba", draft, source)
    write_ba(run)
    push(cfg, run)


def write_ba(run):
    ba = run["ba"]
    write_docs(run, {"01-srs.md": srs_md(ba) + questions_md(run, "ba") + audit_md(run, "ba"), "02-user-stories.md": stories_md(ba)},
               f"docs: SRS và user stories cho {ba['title']}")


def assumed(ba):
    """Requirements that rest on no sentence from the person."""
    quoted = {r["id"] for r in ba["rules"] if r["quote"]}
    return {r["id"] for r in ba["requirements"] if not quoted & set(r["rules"])}


def srs_md(ba):
    out = [f"# SRS: {ba['title']}", "", ba["summary"], ""]
    for title, key in (("Người dùng", "actors"), ("Trong phạm vi", "in_scope"), ("Ngoài phạm vi", "out_of_scope")):
        out += [f"## {title}", "", *[f"- {x}" for x in ba[key]], ""]
    out += ["## Rules", ""]
    out += [f"- **{r['id']}** {r['text']}  \n  " + (f"Nguồn: \"{r['quote']}\"" if r["quote"] else "_Giả định của AI_") for r in ba["rules"]]
    guess = assumed(ba)
    out += ["", "## Yêu cầu", ""]
    out += [f"- **{r['id']}** {r['text']} ({', '.join(r['rules'])}{', giả định' if r['id'] in guess else ''})" for r in ba["requirements"]]
    return "\n".join(out) + "\n"


def stories_md(ba):
    out = [f"# User stories: {ba['title']}", ""]
    for s in ba["stories"]:
        out += [f"## {s['id']}", "", f"Là {s['as_a']}, tôi muốn {s['i_want']}, để {s['so_that']}.", "",
                f"Phủ: {', '.join(s['covers'])}", "", *[f"- [ ] {a}" for a in s["acceptance"]], ""]
    return "\n".join(out)


# ---------- SA ----------

def stage_sa(cfg, gw, run):
    def check(v):
        errors = uncovered(req_ids(run), v["components"], "component") + question_errors(v["questions"], cfg["limits"]["max_questions"])
        design_md(run["ba"], v)  # fails here, not later, when a field is missing
        return errors

    source = f"# TÀI LIỆU BA\n{as_json({k: v for k, v in run['ba'].items() if k != 'questions'})}{notes(run, 'sa')}"
    last = {"doc": run.get("sa")}

    def draft(findings):
        prompt = (f"{source}{decisions(run)}\n\n# FILE TRONG REPO\n{Toolbox(cfg, run.worktree).run('list_files', '{}')}{fix_text(findings, last['doc'])}"
                  "\n\nĐọc mã liên quan trước, rồi thiết kế giải pháp vừa với kiến trúc hiện có.")
        last["doc"] = gw.structured("sa", prompt, SA_CONTRACT, check, Toolbox(cfg, run.worktree))
        return last["doc"]

    audited(cfg, gw, run, "sa", draft, source)
    write_sa(run)
    push(cfg, run)


def write_sa(run):
    sa = run["sa"]
    write_docs(run, {"03-design.md": design_md(run["ba"], sa) + questions_md(run, "sa") + audit_md(run, "sa")}, f"docs: thiết kế cho {run['ba']['title']}")


WRITERS = {"ba": write_ba, "sa": write_sa}


def design_md(ba, sa):
    out = [f"# Thiết kế: {ba['title']}", "", sa["overview"], "", "## Quyết định", ""]
    out += [f"- **{d['title']}**: {d['reason']} Phương án khác: {d['alternatives']}" for d in sa["decisions"]]
    out += ["", "## Thành phần thay đổi", "", *[f"- **{c['name']}** ({', '.join(c['covers'])}): {c['change']}" for c in sa["components"]]]
    out += ["", "## Dữ liệu", "", *([f"- {d}" for d in sa["data_changes"]] or ["Không đổi."])]
    out += ["", "## API", ""]
    out += [f"- `{a['operation']}`  \n  Request: {a['request']}  \n  Response: {a['response']}  \n  Lỗi: {a['errors']}"
            for a in sa["api"]] or ["Không đổi."]
    out += ["", "## Luồng xử lý", "", str(sa["flow"]), "", "## Rủi ro", "", *([f"- {r}" for r in sa["risks"]] or ["Không có."])]
    return "\n".join(out) + "\n"


def write_docs(run, files, message):
    folder = f"docs/features/{run['slug']}"
    (run.worktree / folder).mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (run.worktree / folder / name).write_text(text, encoding="utf-8", newline="\n")
    commit(run.worktree, message, [f"{folder}/{n}" for n in files])


# ---------- PM: tasks and what waits for what ----------

def upstream(tasks):
    """Every task that must finish before each task, or None when the links form a loop."""
    left, before = {t["id"]: set(t["depends_on"]) for t in tasks}, {}
    while left:
        ready = [i for i, deps in left.items() if deps <= before.keys()]
        if not ready:
            return None
        for i in ready:
            before[i] = left[i].union(*(before[d] for d in left[i]))
        for i in ready:
            del left[i]
    return before


def waves(tasks):
    level = {}
    while len(level) < len(tasks):
        for t in tasks:
            if t["id"] not in level and all(d in level for d in t["depends_on"]):
                level[t["id"]] = 1 + max((level[d] for d in t["depends_on"]), default=0)
    return [[t for t in tasks if level[t["id"]] == n] for n in range(1, max(level.values(), default=0) + 1)]


def plan_errors(tasks, wanted, limit):
    errors = unique(tasks, "tasks") + uncovered(wanted, tasks, "task")
    ids = {t["id"] for t in tasks}
    errors += [f"id {i} phải là T-nn" for i in ids if not re.fullmatch(r"T-\d+", i)]
    errors += [f"{t['id']} thiếu title, description, files hoặc done_when" for t in tasks
               if not (t["title"] and t["description"] and t["files"] and t["done_when"])]
    if not tasks or len(tasks) > limit:
        errors.append(f"Cần từ 1 đến {limit} task; feature quá lớn thì gộp lại")
    errors += [f"{t['id']} phụ thuộc task không tồn tại: {d}" for t in tasks for d in t["depends_on"] if d not in ids]
    if errors:
        return errors
    before = upstream(tasks)
    if before is None:
        return ["depends_on tạo thành vòng lặp, không task nào chạy được"]
    for n, a in enumerate(tasks):
        for b in tasks[n + 1:]:
            both = {f.lower().removeprefix("./") for f in a["files"]} & {f.lower().removeprefix("./") for f in b["files"]}
            if both and a["id"] not in before[b["id"]] and b["id"] not in before[a["id"]]:
                errors.append(f"{a['id']} và {b['id']} cùng sửa {', '.join(sorted(both))} nên không được chạy song song; thêm depends_on hoặc chia lại")
    return errors


def stage_plan(cfg, gw, run):
    def check(v):
        plan_md(run["ba"], v) if not (errors := plan_errors(v["tasks"], req_ids(run), cfg["limits"]["max_tasks"])) else None
        return errors + ([] if v["summary"] else ["Thiếu summary"])

    prompt = (f"# TÀI LIỆU BA\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}{notes(run, 'plan')}"
              f"{fix_text([], run.get('plan'))}\n\n# FILE TRONG REPO\n{Toolbox(cfg, run.worktree).run('list_files', '{}')}"
              f"\n\nChia thành task. Tối đa {cfg['limits']['parallel']} task chạy cùng lúc.")
    plan = gw.structured("pm", prompt, PLAN_CONTRACT, check, Toolbox(cfg, run.worktree))
    run.save(plan=plan, task_state={})
    write_docs(run, {"04-plan.md": plan_md(run["ba"], plan)}, f"docs: kế hoạch task cho {run['ba']['title']}")
    push(cfg, run)


def plan_md(ba, plan):
    label = lambda t: re.sub(r'["\[\]<>`#;]', " ", f"{t['id']} {t['title']}")
    out = [f"# Kế hoạch: {ba['title']}", "", plan["summary"], "", "```mermaid", "flowchart LR"]
    out += [f'  {t["id"]}["{label(t)}"]' for t in plan["tasks"]]
    out += [f"  {d} --> {t['id']}" for t in plan["tasks"] for d in t["depends_on"]] + ["```", ""]
    for n, wave in enumerate(waves(plan["tasks"]), 1):
        out += [f"## Đợt {n}" + (f" ({len(wave)} task song song)" if len(wave) > 1 else ""), ""]
        for t in wave:
            out += [f"### {t['id']} {t['title']}", "", t["description"], "", f"Đợi: {', '.join(t['depends_on']) or 'không'}  ",
                    f"File: {', '.join(t['files'])}  ", f"Phủ: {', '.join(t['covers'])}", "", *[f"- [ ] {d}" for d in t["done_when"]], ""]
    return "\n".join(out)


# ---------- Dev ----------

def set_up(cfg, tree):
    if cfg["project"]["setup"]:
        passed, output = run_command(cfg, tree, cfg["project"]["setup"])
        if not passed:
            raise FlowError("Lệnh setup lỗi:\n" + output[-1500:])


def mark(run, task_id, status, **more):
    state = dict(run.get("task_state", {}))
    if status:
        state[task_id] = {**state.get(task_id, {}), "status": status, **more}
    else:
        state.pop(task_id, None)
    run.save(task_state=state)


def stage_dev(cfg, gw, run, say):
    """Runs every task whose dependencies are done, several at a time, and merges each result into the feature branch.

    Only this thread touches the feature branch and the state branch. A task that runs beside another one
    has its own worktree; a task that runs alone works directly on the feature worktree, so setup is not repeated.
    """
    tree, tasks, limit = run.worktree, run["plan"]["tasks"], cfg["limits"]["parallel"]
    if cfg["project"]["setup"] and not run.get("setup_done"):
        say("  cài đặt dự án")
        set_up(cfg, tree)
        run.save(setup_done=True)
    if run.get("baseline") is None:
        run.save(baseline=[r["command"] for r in run_checks(cfg, tree) if not r["passed"]])
        if run["baseline"]:
            say("  Lưu ý: trước khi AI sửa, các lệnh này đã lỗi sẵn: " + ", ".join(run["baseline"]))
    run.save(task_state={i: s for i, s in run.get("task_state", {}).items() if s["status"] == "done"})
    active, clashes, error = {}, {}, None
    with ThreadPoolExecutor(max_workers=limit) as pool:
        while True:
            state = run["task_state"]
            done = {i for i, s in state.items() if s["status"] == "done"}
            ready = [t for t in tasks if t["id"] not in state and set(t["depends_on"]) <= done] if not error else []
            alone = not active and (limit == 1 or len(ready) == 1)
            for task in ready[:limit - len(active)]:
                own = tree if alone else fork(run, task["id"])
                mark(run, task["id"], "running")
                say(f"  ▷ {task['id']} {task['title']}")
                active[pool.submit(work, cfg, gw, run, task, own, sorted(done), say)] = (task, own)
            if not active:
                break
            run.checkpoint()
            for future in wait(active, return_when=FIRST_COMPLETED).done:
                task, own = active.pop(future)
                try:
                    passed = future.result()
                    if own != tree and not merge(run, own, clashes, task["id"]):
                        say(f"  {task['id']} đụng thay đổi của task khác, làm lại trên bản mới")
                        mark(run, task["id"], None)
                        continue
                    push(cfg, run)  # after each task, so another machine can continue from here
                    mark(run, task["id"], "done", passed=passed, commit=git(tree, "rev-parse", "HEAD").strip())
                    say(f"  ✓ {task['id']}{'' if passed else ' (kiểm tra còn lỗi)'}")
                except FlowError as e:
                    mark(run, task["id"], "failed", error=str(e)[:500])
                    say(f"  ✖ {task['id']} {e}")
                    error = error or e
    if error:
        raise error
    run.checkpoint()


def fork(run, task_id):
    own = run.folder / "tasks" / task_id
    drop(run, own)
    git(run.worktree, "worktree", "add", "--detach", str(own), "HEAD")
    return own


def drop(run, own):
    if own.exists():
        shutil.rmtree(own)
    git(run.worktree, "worktree", "prune")


def merge(run, own, clashes, task_id):
    """Brings the commit of a parallel task into the feature branch. False means: do the task again on the new base."""
    tree = run.worktree
    commits = git(own, "rev-list", "--reverse", f"{git(tree, 'merge-base', 'HEAD', git(own, 'rev-parse', 'HEAD').strip()).strip()}..HEAD").split()
    try:
        for sha in commits:
            git(tree, "cherry-pick", sha)
    except FlowError as e:
        git(tree, "cherry-pick", "--abort", ok=(0, 128))
        clashes[task_id] = clashes.get(task_id, 0) + 1
        if clashes[task_id] > 2:
            raise FlowError(f"{task_id} liên tục đụng thay đổi của task khác. Đặt limits.parallel = 1 rồi chạy tiếp.\n{e}") from None
        return False
    finally:
        drop(run, own)
    return True


def work(cfg, gw, run, task, tree, done, say):
    if tree != run.worktree:
        set_up(cfg, tree)
    prompt = (f"# TASK CẦN LÀM\n{as_json(task)}\n\n# YÊU CẦU VÀ USER STORY\n{as_json(run['ba'])}\n\n"
              f"# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}\n\n"
              f"Các task đã xong: {', '.join(done) or 'chưa có'}. Task khác có thể đang chạy song song, nên chỉ sửa file thuộc task này. Kèm test.")
    return implement(cfg, gw, run, tree, prompt, f"feat({run['slug']}): {task['id']} {task['title']}", lambda text: say(f"    {task['id']}: {text}"))


def implement(cfg, gw, run, tree, prompt, message, say):
    """True when the project's checks pass at the end."""
    git(tree, "reset", "--hard", "-q")  # own worktree: drop what an interrupted task left behind
    git(tree, "clean", "-fdq")
    box = Toolbox(cfg, tree, write=True)
    text, messages = gw.agent("dev", prompt, box)
    for attempt in range(cfg["limits"]["fix_attempts"] + 1):
        bad = failures(run_checks(cfg, tree))
        if not bad:
            break
        if attempt == cfg["limits"]["fix_attempts"]:
            say("kiểm tra vẫn lỗi, ghi lại để reviewer và PR nêu rõ")
            break
        say(f"kiểm tra lỗi, sửa lần {attempt + 1}")
        messages.append({"role": "user", "content": "Lệnh kiểm tra bị lỗi. Sửa nguyên nhân, không xóa hay nới lỏng test:\n" + bad})
        text = gw._loop("dev", messages, box)
    if not commit(tree, message, box.changed):
        say("không có thay đổi nào để commit")
    run.log(event="implement", message=message, changed=sorted(box.changed), answer=text[:2000])
    return not bad


def push(cfg, run):
    git(run.worktree, "push", "-u", cfg["project"]["remote"], run["branch"])


# ---------- Reviewer ----------

def feature_diff(run):
    return git(run.worktree, "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/",
               run["base_sha"], "HEAD", "--", ".", ":(exclude)docs/features")


def is_blocking(review):
    return any(f["severity"] == "blocking" for f in review["findings"]) or any(c["status"] != "met" for c in review["coverage"])


def stage_review(cfg, gw, run, say):
    rounds = cfg["limits"]["review_rounds"]
    while True:
        n = run.get("review_round", 0)
        checks = run_checks(cfg, run.worktree)
        review = review_once(cfg, gw, run, checks)
        ok = not is_blocking(review) and all(c["passed"] for c in checks)
        run.save(review=review, checks=[{k: c[k] for k in ("command", "passed")} for c in checks], ready=ok)
        run.checkpoint()
        say(f"  vòng {n + 1}: {'đạt' if ok else 'còn vấn đề chặn'}, {len(review['findings'])} nhận xét")
        if ok or n >= rounds:
            return
        prompt = (f"# REVIEWER YÊU CẦU SỬA\n{as_json(review)}\n\n# KẾT QUẢ KIỂM TRA\n{failures(checks) or 'Đạt'}\n\n"
                  f"# YÊU CẦU\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}\n\n"
                  "Sửa các mục blocking, important và yêu cầu chưa met. Nhận xét nào sai thì giải thích, đừng sửa bừa.")
        implement(cfg, gw, run, run.worktree, prompt, f"fix({run['slug']}): sửa theo review vòng {n + 1}", lambda text: say("    " + text))
        push(cfg, run)
        run.save(review_round=n + 1)


def review_once(cfg, gw, run, checks):
    diff, cap = feature_diff(run), cfg["limits"]["diff_chars"]
    if not diff.strip():
        raise FlowError("Dev không tạo ra thay đổi code nào, nên không có gì để review.")
    note = ""
    if len(diff) > cap:
        names = git(run.worktree, "diff", "--name-only", run["base_sha"], "HEAD")
        note = f"\n[Diff bị cắt ở {cap} ký tự. Phải dùng read_file để đọc hết các file sau:]\n{names}"
    run.save(diff_truncated=bool(note))

    def check(v):
        errors = []
        if {c["id"] for c in v["coverage"]} != req_ids(run) or len(v["coverage"]) != len(req_ids(run)):
            errors.append("coverage phải có đúng một dòng cho mỗi yêu cầu: " + ", ".join(sorted(req_ids(run))))
        errors += [f"{c['id']}: status không hợp lệ" for c in v["coverage"] if c["status"] not in ("met", "partial", "missing")]
        for f in v["findings"]:
            if f["severity"] not in ("blocking", "important", "nit"):
                errors.append(f"severity không hợp lệ: {f['severity']}")
            f["title"], f["detail"], f["suggestion"], f["file"], f["line"]
        [c["evidence"] for c in v["coverage"]], v["summary"]
        return errors

    prompt = (f"# YÊU CẦU VÀ USER STORY\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}\n\n"
              f"# KẾT QUẢ KIỂM TRA\n{failures(checks) or 'Tất cả đạt' if checks else 'Dự án chưa cấu hình lệnh kiểm tra'}\n\n"
              f"# DIFF\n{diff[:cap]}{note}\n\nReview độc lập. Đọc thêm file xung quanh khi cần.")
    return gw.structured("reviewer", prompt, REVIEW_CONTRACT, check, Toolbox(cfg, run.worktree))


# ---------- PR ----------

def stage_pr(cfg, run):
    tree, slug = run.worktree, run["slug"]
    push(cfg, run)
    found = json.loads(sh(["gh", "pr", "list", "--head", run["branch"], "--state", "open", "--json", "number,url"], tree) or "[]")
    if not found:
        args = ["gh", "pr", "create", "--base", cfg["project"]["base"], "--head", run["branch"],
                "--title", run["ba"]["title"], "--body-file", "-"]
        try:
            sh(args + ([] if run["ready"] else ["--draft"]), tree, stdin=pr_body(cfg, run))
        except FlowError as e:
            if "not permitted to create" in str(e):
                raise FlowError("Repo chưa cho GitHub Actions tạo PR. Vào Settings → Actions → General, bật "
                                "'Allow GitHub Actions to create and approve pull requests', rồi chạy tiếp.") from None
            if "draft pull requests are not supported" not in str(e).lower():
                raise
            sh([*args[:-1], "-", "--title", "[NHÁP] " + run["ba"]["title"]], tree, stdin=pr_body(cfg, run))
        found = json.loads(sh(["gh", "pr", "list", "--head", run["branch"], "--state", "open", "--json", "number,url"], tree))
        if not found:
            raise FlowError("Đã tạo PR nhưng GitHub chưa trả về. Chạy continue để thử lại.")
    run.save(pr=found[0])
    if not run.get("review_posted"):
        sh(["gh", "api", "--method", "POST", f"repos/{{owner}}/{{repo}}/pulls/{found[0]['number']}/reviews", "--input", "-"],
           tree, stdin=json.dumps(review_payload(run)))
        run.save(review_posted=True)


ICON = {"blocking": "🔴 Chặn", "important": "🟠 Quan trọng", "nit": "⚪ Nhỏ"}


def review_payload(run):
    lines, comments, rest = diff_lines(feature_diff(run)), [], []
    for f in run["review"]["findings"]:
        text = f"**{ICON[f['severity']]}: {f['title']}**\n\n{f['detail']}\n\nĐề xuất: {f['suggestion']}"
        if isinstance(f["line"], int) and f["line"] in lines.get(f["file"], ()):
            comments.append({"path": f["file"], "line": f["line"], "side": "RIGHT", "body": text})
        else:
            rest.append(f"`{f['file']}`: {text}")
    body = "\n\n".join([f"**AI reviewer** (chỉ nhận xét, không approve)\n\n{run['review']['summary']}", *rest])
    return {"commit_id": git(run.worktree, "rev-parse", "HEAD").strip(), "event": "COMMENT", "body": body, "comments": comments}


def cell(text):
    return str(text).replace("|", "\\|").replace("\n", " ")


def pr_body(cfg, run):
    ba, review, folder = run["ba"], run["review"], f"docs/features/{run['slug']}"
    texts = {r["id"]: r["text"] for r in ba["requirements"]}
    out = [ba["summary"], "", f"Tài liệu: `{folder}/` (SRS, user stories, thiết kế, kế hoạch task)", ""]
    if not run["ready"]:
        out += ["> **PR nháp:** sau các vòng sửa vẫn còn kiểm tra lỗi hoặc yêu cầu chưa đạt.", ""]
    if run.get("diff_truncated"):
        out += ["> Diff lớn nên không gửi hết cho AI reviewer trong một lần. Hãy xem kỹ hơn bình thường.", ""]
    out += ["## Yêu cầu", "", "| ID | Yêu cầu | Trạng thái | Bằng chứng |", "|---|---|---|---|"]
    out += [f"| {c['id']} | {cell(texts[c['id']])} | {c['status']} | {cell(c['evidence'])} |" for c in review["coverage"]]
    out += ["", "## Kiểm tra", ""]
    out += [f"- {'✅' if c['passed'] else '❌'} `{c['command']}`" + (" (đã lỗi sẵn trước feature này)" if c["command"] in run["baseline"] else "")
            for c in run["checks"]] or ["Chưa cấu hình lệnh kiểm tra nào."]
    out += ["", "## Task", "", *[f"- {t['id']} {t['title']}" + ("" if run["task_state"][t["id"]].get("passed") else " (kiểm tra còn lỗi lúc xong task)")
                                 for t in run["plan"]["tasks"]]]
    guess = [f"- {r['id']}: {r['text']}" for r in ba["requirements"] if r["id"] in assumed(ba)]
    guess += [f"- {q['question']} → {q['recommended']}" for q in run.get("questions", []) if q["status"] != "answered"]
    guess += [f"- Điểm chưa rõ: {f['title']}" for a in run.get("audit", {}).values() for f in a["open"]]
    out += ["", "## Chưa ai xác nhận, cần bạn xem", "", *(guess or ["Không có."])]
    return "\n".join(out) + "\n"
