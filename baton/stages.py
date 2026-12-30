"""BA -> SA -> Dev -> Reviewer -> PR. Code, not the model, decides when a step is good enough."""
import json
import re
import shutil
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from .core import Blocked, FlowError
from .gates import (STATUS, add_questions, answer_errors, close, decisions, flat, hand_over, incoming, open_ticket, tickets, update, user_texts)
from .repo import Toolbox, commit, diff_lines, failures, git, run_checks, run_command, sh

BA_CONTRACT = """{"title": "...", "summary": "...",
 "actors": ["..."], "in_scope": ["..."], "out_of_scope": ["..."],
 "rules": [{"id": "R-01", "text": "một quy tắc nghiệp vụ", "quote": "trích nguyên văn từ ý tưởng hoặc câu trả lời; để rỗng nếu là giả định"}],
 "requirements": [{"id": "FR-01", "kind": "functional | nonfunctional", "text": "một điều kiểm chứng được", "rules": ["R-01"]}],
 "stories": [{"id": "US-01", "as_a": "...", "i_want": "...", "so_that": "...",
   "acceptance": ["Given ... When ... Then ..."], "covers": ["FR-01"]}],
 "questions": [{"question": "...", "why": "chọn sai thì hỏng gì", "options": ["...", "..."], "recommended": "một trong các options", "blocking": false}],
 "responses": [{"ticket": "P-03", "result": "fixed | declined", "note": "đã đổi gì, hoặc vì sao không"}]}
ID yêu cầu là FR-nn (chức năng) hoặc NFR-nn (phi chức năng). Yêu cầu không đổi thì giữ nguyên id.
responses có một dòng cho mỗi phiếu cần xử lý; không có phiếu thì để rỗng."""

SA_CONTRACT = """{"overview": "...", "decisions": [{"title": "...", "reason": "...", "alternatives": "..."}],
 "components": [{"name": "...", "change": "...", "covers": ["FR-01"]}], "data_changes": ["..."],
 "api": [{"operation": "...", "request": "...", "response": "...", "errors": "..."}],
 "flow": "các bước xử lý chính", "risks": ["..."],
 "questions": [{"question": "...", "why": "...", "options": ["...", "..."], "recommended": "một trong các options", "blocking": false}],
 "responses": [{"ticket": "P-03", "result": "fixed | declined | returned", "note": "đã đổi gì, hoặc vì sao không"}],
 "returns": [{"title": "...", "reason": "yêu cầu nào sai hoặc thiếu, vì sao không thiết kế được", "evidence": "trích tài liệu, file hoặc tình huống cụ thể", "refs": ["FR-01"]}]}
Chưa chia task ở bước này. questions để rỗng khi không có gì cần người quyết định.
responses có một dòng cho mỗi phiếu cần xử lý; không có phiếu thì để rỗng.
returns chỉ dùng khi gốc vấn đề nằm ở yêu cầu và không tự xử lý được: phiếu sẽ quay về BA, các phần thiết kế còn lại khi đó để rỗng."""

AUDIT_CONTRACT = """{"summary": "...",
 "checked": [{"area": "tên mục cần soát, chép đúng", "note": "đã xem gì, kết luận gì"}],
 "findings": [{"kind": "blind_spot | conflict | unclear | drift | unapplied", "refs": ["FR-01"], "title": "...",
   "detail": "tình huống cụ thể mà tài liệu chưa trả lời hoặc trả lời sai", "blocking": false,
   "owner": "author | user", "question": "...", "options": ["...", "..."], "recommended": "một trong các options"}]}
owner = author khi tác giả tự sửa được từ thông tin đã có; owner = user khi phải có người quyết định.
question, options, recommended chỉ cần khi owner = user. Mỗi mục cần soát phải có đúng một dòng trong checked."""

PLAN_CONTRACT = """{"summary": "...",
 "tasks": [{"id": "T-01", "title": "...", "description": "đủ để dev làm mà không phải đoán",
   "files": ["đường/dẫn sẽ tạo hoặc sửa, gồm cả test"], "covers": ["FR-01"], "depends_on": ["T-00"], "done_when": ["điều kiện kiểm chứng được"]}],
 "redo": ["id task đã xong nhưng phải làm lại vì thay đổi mới"]}
Mỗi task là một commit chạy được và gồm cả test của nó. depends_on chỉ ghi task thật sự phải xong trước.
Khi đã có kế hoạch trước: chép nguyên văn mọi task không bị ảnh hưởng, không bỏ task đã xong, task mới dùng id mới."""

REVIEW_CONTRACT = """{"summary": "...",
 "coverage": [{"id": "FR-01", "status": "met | partial | missing", "evidence": "file và test chứng minh"}],
 "findings": [{"severity": "blocking | important | nit", "file": "đường/dẫn", "line": 12,
   "origin": "code | design | requirement", "title": "...", "detail": "tình huống cụ thể gây lỗi", "suggestion": "..."}]}
line là số dòng trong bản MỚI của file. origin là nơi gây ra lỗi: code khi dev sửa được theo đúng thiết kế, design khi thiết kế sai, requirement khi yêu cầu sai."""

AREAS = {
    "ba": ["Mục tiêu và phạm vi", "Người dùng, luồng và trạng thái", "Dữ liệu và quy tắc nghiệp vụ", "Ngoại lệ và sự cố",
           "Quyền, bảo mật và riêng tư", "Yêu cầu phi chức năng", "Rõ ràng và kiểm chứng được", "Nhất quán giữa các phần", "Truy vết tới nguồn và quyết định"],
    "sa": ["Đáp ứng đủ yêu cầu", "Khả thi với hệ thống hiện có", "Hợp đồng giữa các thành phần", "Dữ liệu và tính toàn vẹn", "Ngoại lệ, sự cố và đồng thời",
           "Quyền, bảo mật và riêng tư", "Hiệu năng và vận hành", "Nhất quán giữa các phần", "Truy vết tới yêu cầu và quyết định"],
}
KINDS = {"blind_spot": "Điểm mù", "conflict": "Mâu thuẫn", "unclear": "Chưa rõ", "drift": "Lệch nguồn", "unapplied": "Chưa áp dụng câu trả lời"}


def as_json(value):
    return json.dumps(value, ensure_ascii=False, indent=1)


def unique(items, label):
    ids = [i["id"] for i in items]
    return [f"{label}: id {x} bị trùng" for x in sorted({x for x in ids if ids.count(x) > 1})]


def uncovered(wanted, items, label, key="covers"):
    seen = {c for i in items for c in i[key]}
    return ([f"{x} chưa có {label} nào phủ" for x in sorted(wanted - seen)]
            + [f"{label} nhắc tới id không tồn tại: {x}" for x in sorted(seen - wanted)])


def req_ids(run):
    return {r["id"] for r in run["ba"]["requirements"]}


def question_errors(items, limit):
    errors = [f"Tối đa {limit} câu hỏi; giữ câu quan trọng nhất, còn lại chọn mặc định hợp lý"] if len(items) > limit else []
    for q in items:
        q["question"].strip(), q["blocking"]
        if len(q["options"]) < 2 or q["recommended"] not in q["options"]:
            errors.append(f"Câu hỏi '{q['question'][:60]}' cần ít nhất 2 options và recommended phải là một trong số đó")
    return errors


# ---------- independent audit: looks for what the author did not see ----------

def audited(cfg, gw, run, stage, draft, source):
    """Draft, audit, let the author fix what needs no person, then audit again. The rest becomes questions."""
    limit, fixed, open_ = cfg["limits"]["audit_rounds"], [], []
    for n in range(limit + 1):
        doc = draft(open_)
        if doc.get("returns"):
            return doc, doc["responses"]  # nothing to audit: the work goes back to BA
        report = audit(cfg, gw, run, stage, doc, source)
        fixed += [f["title"] for f in open_]
        open_ = [f for f in report["findings"] if f["owner"] == "author"]
        if not open_:
            break
    left = {f["title"] for f in open_}
    add_questions(run, stage, doc.get("questions", []) + [f for f in report["findings"] if f["owner"] == "user"])
    result = {"summary": report["summary"], "checked": report["checked"], "open": open_, "fixed": [t for t in fixed if t not in left]}
    answers = doc.pop("responses")
    doc.pop("returns", None)
    rev = run.get("rev", {})
    run.save(**{stage: doc, "audit": {**run.get("audit", {}), stage: result}, "rev": {**rev, stage: rev.get(stage, 0) + 1}})
    return doc, answers


def audit(cfg, gw, run, stage, doc, source):
    ids = set(re.findall(r"\b(?:R|FR|NFR|US|Q|T|P)-\d+", as_json(doc) + source + decisions(run)))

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

def difference(old, new, key, name):
    """What a person has to look at again, compared with the version they saw before."""
    if not old:
        return f"Bản đầu tiên: {len(new[key])} {name}.", [x.get("id", "") for x in new[key] if x.get("id")]
    label = lambda x: x.get("id") or x["name"]
    before, after = ({label(x): x for x in doc[key]} for doc in (old, new))
    parts = [("thêm", [i for i in after if i not in before]), ("sửa", [i for i in after if i in before and after[i] != before[i]]), ("bỏ", [i for i in before if i not in after])]
    text = "; ".join(f"{what} {', '.join(ids)}" for what, ids in parts if ids)
    return f"Thay đổi so với bản trước: {text or f'không đổi {name} nào'}.", [i for _, ids in parts for i in ids if re.fullmatch(r"N?FR-\d+", i)]


def answers_text(answers):
    return "\n".join(f"{a['ticket']}: {a['note']}" for a in answers)


def stage_ba(cfg, gw, run):
    quotable, old = flat(" ".join(user_texts(run))), run.get("ba")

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
        errors += question_errors(v["questions"], cfg["limits"]["max_questions"]) + answer_errors(run, "ba", v["responses"], ("fixed", "declined"))
        srs_md(v), stories_md(v)  # fails here, not later, when a field is missing
        return errors

    source = f"# Ý TƯỞNG FEATURE\n{run['idea']}{incoming(run, 'ba')}"
    last = {"doc": run.get("ba")}

    def draft(findings):
        prompt = f"{source}{decisions(run)}{fix_text(findings, last['doc'])}\n\nTách thành rules, yêu cầu, user story. Đọc repo để hiểu sản phẩm hiện có."
        last["doc"] = gw.structured("ba", prompt, BA_CONTRACT, check, Toolbox(cfg, run.worktree))
        return last["doc"]

    ba, answers = audited(cfg, gw, run, "ba", draft, source)
    write_ba(run)
    push(cfg, run)
    close(run, "ba", answers, "Đã phân tích xong.")
    text, refs = difference(old, ba, "requirements", "yêu cầu")
    hand_over(run, "sa", "ba", f"Yêu cầu: {ba['title']}", text, answers_text(answers), refs)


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
    write_ba(run)  # the questions got their final status when the person let the document through
    old, held = run.get("sa"), sorted({t for x in tickets(run, "accepted", "sa") for t in x["tasks"]})

    def check(v):
        errors = answer_errors(run, "sa", v["responses"], ("fixed", "declined", "returned"))
        if v["returns"]:
            errors += [f"returns '{x['title']}' cần reason, evidence và refs là id yêu cầu có thật" for x in v["returns"]
                       if not (x["reason"] and x["evidence"] and x["refs"] and set(x["refs"]) <= req_ids(run))]
            return errors
        errors += uncovered(req_ids(run), v["components"], "component") + question_errors(v["questions"], cfg["limits"]["max_questions"])
        design_md(run["ba"], v)  # fails here, not later, when a field is missing
        return errors

    source = f"# TÀI LIỆU BA\n{as_json({k: v for k, v in run['ba'].items() if k != 'questions'})}{incoming(run, 'sa')}"
    last = {"doc": run.get("sa")}

    def draft(findings):
        prompt = (f"{source}{decisions(run)}\n\n# FILE TRONG REPO\n{Toolbox(cfg, run.worktree).run('list_files', '{}')}{fix_text(findings, last['doc'])}"
                  "\n\nĐọc mã liên quan trước, rồi thiết kế giải pháp vừa với kiến trúc hiện có.")
        last["doc"] = gw.structured("sa", prompt, SA_CONTRACT, check, Toolbox(cfg, run.worktree))
        return last["doc"]

    sa, answers = audited(cfg, gw, run, "sa", draft, source)
    close(run, "sa", answers, "Đã trả ngược về BA." if sa.get("returns") else "Đã thiết kế xong.")
    if sa.get("returns"):
        for x in sa["returns"]:
            open_ticket(run, "ba", "sa", "return", x["title"], x["reason"], x["evidence"], x["refs"], held, "ba")
        return
    write_sa(run)
    push(cfg, run)
    hand_over(run, "delivery", "sa", f"Thiết kế: {run['ba']['title']}", difference(old, sa, "components", "thành phần")[0], answers_text(answers))


def write_sa(run):
    sa = run["sa"]
    write_docs(run, {"03-design.md": design_md(run["ba"], sa) + questions_md(run, "sa") + audit_md(run, "sa")}, f"docs: thiết kế cho {run['ba']['title']}")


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


def plan_errors(tasks, wanted, limit, finished=()):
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
            if a["id"] in finished or b["id"] in finished:
                continue  # one of them is not going to run again
            both = {f.lower().removeprefix("./") for f in a["files"]} & {f.lower().removeprefix("./") for f in b["files"]}
            if both and a["id"] not in before[b["id"]] and b["id"] not in before[a["id"]]:
                errors.append(f"{a['id']} và {b['id']} cùng sửa {', '.join(sorted(both))} nên không được chạy song song; thêm depends_on hoặc chia lại")
    return errors


def same_work(a, b):
    return all(a[k] == b[k] for k in ("description", "files", "covers", "done_when"))


def stage_plan(cfg, gw, run):
    write_sa(run)
    old = {t["id"]: t for t in (run.get("plan") or {}).get("tasks", [])}
    finished = {i for i, s in run.get("task_state", {}).items() if s["status"] == "done"}

    def kept(v):
        return {t["id"] for t in v["tasks"] if t["id"] in finished - set(v["redo"]) and same_work(t, old[t["id"]])}

    def check(v):
        errors = [f"Không được bỏ task đã xong {i}; cần hoàn tác thì tạo task mới" for i in sorted(finished - {t["id"] for t in v["tasks"]})]
        errors += [f"redo nhắc tới task chưa từng xong: {i}" for i in v["redo"] if i not in finished]
        errors += plan_errors(v["tasks"], req_ids(run), cfg["limits"]["max_tasks"] + len(finished), kept(v)) + ([] if v["summary"] else ["Thiếu summary"])
        if not errors:
            plan_md(run["ba"], v)
        return errors

    before = f"\n\n# KẾ HOẠCH TRƯỚC\n{as_json(run['plan'])}\n\nTask đã xong: {', '.join(sorted(finished)) or 'chưa có'}" if old else ""
    prompt = (f"# TÀI LIỆU BA\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}{incoming(run, 'delivery')}{before}"
              f"\n\n# FILE TRONG REPO\n{Toolbox(cfg, run.worktree).run('list_files', '{}')}"
              f"\n\nChia thành task. Tối đa {cfg['limits']['parallel']} task chạy cùng lúc.")
    plan = gw.structured("pm", prompt, PLAN_CONTRACT, check, Toolbox(cfg, run.worktree))
    keep = kept(plan)
    run.save(plan=plan, task_state={i: s for i, s in run.get("task_state", {}).items() if i in keep}, plan_rev=run["rev"], delivered=False, review_round=0)
    close(run, "delivery", text=plan["summary"])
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


def ready_tasks(run):
    state = run.get("task_state", {})
    done = {i for i, s in state.items() if s["status"] == "done"}
    return [t for t in run["plan"]["tasks"] if t["id"] not in state and set(t["depends_on"]) <= done]


def finished(run):
    return all(run.get("task_state", {}).get(t["id"], {}).get("status") == "done" for t in run["plan"]["tasks"])


def can_build(run):
    """Delivery works only from the version of BA and SA that the person let in."""
    if not run.get("plan") or run["plan_rev"] != run["rev"] or tickets(run, "accepted"):
        return False
    asked = tickets(run, "pending", kind="return", sender=("dev", "reviewer"))
    return bool(ready_tasks(run)) or (finished(run) and not run.get("delivered") and not asked)


def block(run, task_id, p):
    """A dev who cannot do a task sends proof to the gate of SA. Tasks stopped by the same cause share one ticket."""
    same = next((t for t in tickets(run, "pending", kind="return") if t["id"] == p["same_as"]), None)
    if same:
        update(run, same["id"], tasks=sorted({*same["tasks"], *([task_id] if task_id else [])}), evidence=f"{same['evidence']}\n\n{task_id}: {p['evidence']}")
        return same["id"]
    return open_ticket(run, "sa", "dev", "return", p["title"], p["reason"], p["evidence"], p["refs"], [task_id] if task_id else [], p["suspect"])["id"]


def stage_dev(cfg, gw, run, say, collect):
    """Runs every task whose dependencies are done, several at a time, and merges each result into the feature branch.

    Only this thread touches the feature branch and the state branch. A task that runs beside another one
    has its own worktree; a task that runs alone works directly on the feature worktree, so setup is not repeated.
    A task that is blocked waits for its ticket while the others go on. A decision of the person that gives work to
    any department lets the running tasks finish and then stops, because that work comes first.
    """
    tree, limit = run.worktree, cfg["limits"]["parallel"]
    if cfg["project"]["setup"] and not run.get("setup_done"):
        say("  cài đặt dự án")
        set_up(cfg, tree)
        run.save(setup_done=True)
    if run.get("baseline") is None:
        run.save(baseline=[r["command"] for r in run_checks(cfg, tree) if not r["passed"]])
        if run["baseline"]:
            say("  Lưu ý: trước khi AI sửa, các lệnh này đã lỗi sẵn: " + ", ".join(run["baseline"]))
    active, clashes, error = {}, {}, None
    with ThreadPoolExecutor(max_workers=limit) as pool:
        while True:
            done = {i for i, s in run["task_state"].items() if s["status"] == "done"}
            ready = [] if error or tickets(run, "accepted") else ready_tasks(run)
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
                except Blocked as b:
                    if own != tree:
                        drop(run, own)
                    ticket = block(run, task["id"], b.problem)
                    mark(run, task["id"], "blocked", ticket=ticket)
                    say(f"  ⏸ {task['id']} không làm được, gửi phiếu {ticket} tới cổng SA: {b.problem['title']}")
                except FlowError as e:
                    mark(run, task["id"], "failed", error=str(e)[:500])
                    say(f"  ✖ {task['id']} {e}")
                    error = error or e
            run.checkpoint()
            collect(run)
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


def dev_tickets(run, task_id):
    """How earlier tickets about this task ended, and the ones still waiting, so that one cause gives one ticket."""
    old = [{k: t[k] for k in ("id", "status", "title", "reason", "note", "answer")} for t in tickets(run, ("back", "rejected", "done"), kind="return") if task_id in t["tasks"]]
    wait = [{k: t[k] for k in ("id", "title", "reason")} for t in tickets(run, "pending", kind="return")]
    return (f"\n\n# PHIẾU CŨ CỦA TASK NÀY (rejected: làm theo note, không trả lại cùng lý do; back: bổ sung bằng chứng hoặc tự xử lý)\n{as_json(old)}" if old else "") + (
        f"\n\n# PHIẾU ĐANG CHỜ (cùng nguyên nhân thì dùng same_as khi gọi report_problem)\n{as_json(wait)}" if wait else "")


def work(cfg, gw, run, task, tree, done, say):
    if tree != run.worktree:
        set_up(cfg, tree)
    prompt = (f"# TASK CẦN LÀM\n{as_json(task)}\n\n# YÊU CẦU VÀ USER STORY\n{as_json(run['ba'])}\n\n"
              f"# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}{dev_tickets(run, task['id'])}\n\n"
              f"Các task đã xong: {', '.join(done) or 'chưa có'}. Task khác có thể đang chạy song song, nên chỉ sửa file thuộc task này. Kèm test.")
    return implement(cfg, gw, run, tree, prompt, f"feat({run['slug']}): {task['id']} {task['title']}", lambda text: say(f"    {task['id']}: {text}"))


def stop_if_blocked(tree, box):
    if box.problem:
        git(tree, "reset", "--hard", "-q")
        git(tree, "clean", "-fdq")
        raise Blocked(box.problem)


def implement(cfg, gw, run, tree, prompt, message, say):
    """True when the project's checks pass at the end."""
    git(tree, "reset", "--hard", "-q")  # own worktree: drop what an interrupted task left behind
    git(tree, "clean", "-fdq")
    box = Toolbox(cfg, tree, write=True)
    text, messages = gw.agent("dev", prompt, box)
    stop_if_blocked(tree, box)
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
        stop_if_blocked(tree, box)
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
    """True when the work can go to the PR. False when a ticket at a gate has to be decided first."""
    rounds = cfg["limits"]["review_rounds"]
    run.save(review_posted=False)
    while True:
        n = run.get("review_round", 0)
        checks = run_checks(cfg, run.worktree)
        review = review_once(cfg, gw, run, checks)
        ok = not is_blocking(review) and all(c["passed"] for c in checks)
        run.save(review=review, checks=[{k: c[k] for k in ("command", "passed")} for c in checks], ready=ok)
        run.checkpoint()
        say(f"  vòng {n + 1}: {'đạt' if ok else 'còn vấn đề chặn'}, {len(review['findings'])} nhận xét")
        if upstream_faults(run, review, say):
            return False
        if ok or n >= rounds:
            return True
        prompt = (f"# REVIEWER YÊU CẦU SỬA\n{as_json(review)}\n\n# KẾT QUẢ KIỂM TRA\n{failures(checks) or 'Đạt'}\n\n"
                  f"# YÊU CẦU\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}\n\n"
                  "Sửa các mục blocking, important và yêu cầu chưa met. Nhận xét nào sai thì giải thích, đừng sửa bừa.")
        try:
            implement(cfg, gw, run, run.worktree, prompt, f"fix({run['slug']}): sửa theo review vòng {n + 1}", lambda text: say("    " + text))
        except Blocked as b:
            say(f"  ⏸ dev không sửa được, gửi phiếu {block(run, '', b.problem)} tới cổng SA: {b.problem['title']}")
            return False
        push(cfg, run)
        run.save(review_round=n + 1)


def upstream_faults(run, review, say):
    """Blocking findings that the dev must not patch over go to the gate of SA, one ticket for each origin."""
    for origin, suspect in (("design", "sa"), ("requirement", "ba")):
        found = [f for f in review["findings"] if f["severity"] == "blocking" and f["origin"] == origin]
        if found:
            t = open_ticket(run, "sa", "reviewer", "return", found[0]["title"] + (f" và {len(found) - 1} điểm khác" if found[1:] else ""),
                            "\n".join(f"{f['title']}: {f['detail']}" for f in found), "\n".join(f"{f['file']}:{f['line']}. Đề xuất: {f['suggestion']}" for f in found), suspect=suspect)
            say(f"  ⏸ lỗi từ {'thiết kế' if suspect == 'sa' else 'yêu cầu'}, gửi phiếu {t['id']} tới cổng SA")
    return bool(tickets(run, "pending", kind="return", sender="reviewer"))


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
            if f["origin"] not in ("code", "design", "requirement"):
                errors.append(f"origin không hợp lệ: {f['origin']}")
            f["title"], f["detail"], f["suggestion"], f["file"], f["line"]
        [c["evidence"] for c in v["coverage"]], v["summary"]
        return errors

    prompt = (f"# YÊU CẦU VÀ USER STORY\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}{decisions(run)}{incoming(run, 'delivery')}\n\n"
              f"# KẾT QUẢ KIỂM TRA\n{failures(checks) or 'Tất cả đạt' if checks else 'Dự án chưa cấu hình lệnh kiểm tra'}\n\n"
              f"# DIFF\n{diff[:cap]}{note}\n\nReview độc lập. Đọc thêm file xung quanh khi cần.")
    return gw.structured("reviewer", prompt, REVIEW_CONTRACT, check, Toolbox(cfg, run.worktree))


# ---------- PR ----------

def stage_pr(cfg, run):
    tree, slug = run.worktree, run["slug"]
    push(cfg, run)
    found = json.loads(sh(["gh", "pr", "list", "--head", run["branch"], "--state", "open", "--json", "number,url,isDraft"], tree) or "[]")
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
        found = json.loads(sh(["gh", "pr", "list", "--head", run["branch"], "--state", "open", "--json", "number,url,isDraft"], tree))
        if not found:
            raise FlowError("Đã tạo PR nhưng GitHub chưa trả về. Chạy continue để thử lại.")
    else:  # a later round on the same PR
        sh(["gh", "pr", "edit", str(found[0]["number"]), "--body-file", "-"], tree, stdin=pr_body(cfg, run))
        if found[0].get("isDraft") and run["ready"]:
            try:
                sh(["gh", "pr", "ready", str(found[0]["number"])], tree)
            except FlowError:
                pass  # the token may not be allowed to; the text of the PR already says that it is ready
    run.save(pr={k: found[0][k] for k in ("number", "url")}, delivered=True)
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
