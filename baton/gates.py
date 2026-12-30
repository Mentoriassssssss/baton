"""Gates and tickets. Work enters BA, SA or Delivery only as a ticket that a person has accepted.

A ticket is a handoff from the step before, a return from a step after, or a request the person wrote.
Checks inside one department (auditor with BA or SA, reviewer with dev) do not pass a gate.
"""
import json
import re
import time

from .core import FlowError

GATES = {"ba": "BA", "sa": "SA", "delivery": "Delivery"}
HOME = {"ba": "ba", "sa": "sa", "dev": "delivery", "reviewer": "delivery", "user": ""}  # the department of each sender
STATUS = {"open": "chờ bạn trả lời", "answered": "bạn đã quyết định", "assumed": "chưa ai xác nhận, đang dùng đề xuất"}


def flat(text):
    return " ".join(str(text).split()).lower()


# ---------- questions: one list for the whole feature, so an answer is never lost between drafts ----------

def add_questions(run, stage, items):
    known = list(run.get("questions", []))
    for q in items:
        if flat(q["question"]) not in {flat(k["question"]) for k in known}:
            known.append({"id": f"Q-{len(known) + 1:02}", "stage": stage, "question": q["question"], "why": q.get("why") or q.get("detail", ""),
                          "options": q["options"], "recommended": q["recommended"], "blocking": bool(q["blocking"]), "status": "open", "answer": ""})
    run.save(questions=known)


def take_answers(run, text):
    """Lines like "Q-01: ..." answer a question. Returns everything else."""
    questions, rest = [dict(q) for q in run.get("questions", [])], []
    by_id = {q["id"]: q for q in questions}
    for line in text.splitlines():
        m = re.match(r"\s*(Q-\d+)\s*[:：]\s*(\S.*)", line)
        if m and m[1] in by_id:
            by_id[m[1]].update(status="answered", answer=m[2].strip())
        else:
            rest.append(line)
    run.save(questions=questions)
    return "\n".join(rest).strip()


def decisions(run):
    lines = [f"- {q['id']} {q['question']} → {q['answer'] or q['recommended']} ({STATUS[q['status']]})" for q in run.get("questions", [])]
    return "\n\n# CÂU HỎI ĐÃ CÓ (đừng hỏi lại; câu người dùng đã quyết định thì ưu tiên hơn mọi nguồn khác)\n" + "\n".join(lines) if lines else ""


def needs_decision(run, stage):
    """What an unattended run must not pass."""
    return ([f"{q['id']}: {q['question']}\n      đề xuất: {q['recommended']}" for q in run.get("questions", [])
             if q["stage"] == stage and q["status"] == "open" and q["blocking"]]
            + [f"{f['title']}: {f['detail']}" for f in run.get("audit", {}).get(stage, {}).get("open", []) if f["blocking"]])


# ---------- tickets ----------

def tickets(run, status=None, gate=None, kind=None, sender=None):
    fits = lambda value, want: want is None or value in ((want,) if isinstance(want, str) else want)
    return [t for t in run.get("tickets", []) if fits(t["status"], status) and fits(t["gate"], gate) and fits(t["kind"], kind) and fits(t["from"], sender)]


def update(run, ticket_id, **changes):
    run.save(tickets=[{**t, **changes} if t["id"] == ticket_id else t for t in run["tickets"]])


def open_ticket(run, gate, sender, kind, title, reason, evidence="", refs=(), tasks=(), suspect="", status="pending"):
    known = run.get("tickets", [])
    ticket = {"id": f"P-{len(known) + 1:02}", "gate": gate, "from": sender, "kind": kind, "title": str(title)[:200], "reason": str(reason), "evidence": str(evidence),
              "refs": list(refs), "tasks": list(tasks), "suspect": suspect, "status": status, "note": "", "answer": "", "history": [],
              "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    run.save(tickets=[*known, ticket])
    return ticket


def hand_over(run, gate, sender, title, reason, evidence="", refs=()):
    """A finished document asks to enter the next department. It replaces handoffs made from an older version."""
    for t in tickets(run, ("pending", "accepted"), (gate, "delivery"), "handoff"):
        update(run, t["id"], status="replaced")
    auto = run.get("auto") and not needs_decision(run, sender)
    ticket = open_ticket(run, gate, sender, "handoff", title, reason, evidence, refs)
    if auto:
        decide(run, {"ticket": ticket["id"], "decision": "accept", "by": "auto"})


def targets(ticket):
    """Where a person may pass a ticket on to. The sender's own department is reached with "back"."""
    return [g for g in ("ba", "sa") if g not in (ticket["gate"], HOME[ticket["from"]])]


def decide(run, d):
    """Applies one decision of the person. Raises FlowError, without changing anything, when it does not fit."""
    what, to, note = d.get("decision"), d.get("to", ""), str(d.get("note") or "").strip()
    if what == "request":
        if to not in GATES or not note:
            raise FlowError("Yêu cầu mới cần nơi nhận và nội dung")
        if not run.get({"ba": "ba", "sa": "ba", "delivery": "plan"}[to]):
            raise FlowError(f"{GATES[to]} chưa bắt đầu với feature này, hãy gửi cho bộ phận trước đó")
        note = take_answers(run, note) or note
        return open_ticket(run, to, "user", "request", note.splitlines()[0], note, status="accepted")
    t = next(iter(t for t in tickets(run, "pending") if t["id"] == d.get("ticket")), None)
    if not t:
        raise FlowError(f"Phiếu {d.get('ticket')} không còn chờ duyệt")
    if what not in ("accept", "forward", "back", "reject"):
        raise FlowError("Quyết định không hợp lệ")
    if what in ("back", "reject") and not note:
        raise FlowError("Hãy ghi lý do để nơi gửi biết phải làm gì")
    if what == "reject" and t["kind"] != "return":
        raise FlowError("Phiếu bàn giao không bác được; hãy trả lại nơi gửi kèm góp ý")
    if what == "forward" and to not in targets(t):
        raise FlowError("Không chuyển phiếu này tới đó được")
    seen = {"history": [*t["history"], {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "by": d.get("by", ""), "action": what, "to": to, "note": note}],
            "note": "\n".join(x for x in (t["note"], note) if x)}
    if what == "accept":
        if t["kind"] == "handoff":  # what nobody answered stays marked as unconfirmed
            run.save(questions=[{**q, "status": "assumed"} if q["status"] == "open" and q["stage"] == t["from"] else q for q in run.get("questions", [])])
        update(run, t["id"], status="accepted", **seen)
    elif what == "forward":
        update(run, t["id"], gate=to, kind="return", **seen)
    else:
        update(run, t["id"], status={"back": "back", "reject": "rejected"}[what], **seen)
        send_back(run, t, what, note)


def send_back(run, t, what, note):
    home = HOME[t["from"]]
    if t["kind"] == "handoff":
        rest = take_answers(run, note)
        open_ticket(run, home, "user", "request", f"Làm lại theo góp ý ở {t['id']}", rest or "Cập nhật tài liệu theo các câu trả lời mới.", status="accepted")
    elif home == "delivery":  # the tasks can start again; the dev and the reviewer read the note on the ticket
        run.save(task_state={i: s for i, s in run.get("task_state", {}).items() if not (s["status"] == "blocked" and s.get("ticket") == t["id"])})
    else:
        text = "Bị bác, giữ nguyên như cũ và làm tiếp" if what == "reject" else "Chưa đủ cơ sở, hãy bổ sung bằng chứng hoặc tự xử lý"
        open_ticket(run, home, "user", "request", f"{t['id']}: {text}", f"{t['title']}\n{text}: {note}", status="accepted")


def incoming(run, gate):
    """The tickets to handle now, and how earlier ones ended, as part of a prompt."""
    show = lambda t: {k: t[k] for k in ("id", "from", "title", "reason", "evidence", "refs", "tasks", "note", "answer") if t[k]}
    now = [show(t) for t in tickets(run, "accepted", gate) if t["kind"] != "idea"]
    old = [{**show(t), "status": t["status"]} for t in run.get("tickets", [])
           if gate in (t["gate"], HOME[t["from"]]) and t["kind"] != "idea" and t["status"] in ("done", "back", "rejected") and (t["note"] or t["kind"] != "handoff")]
    text = "\n\n# PHIẾU CẦN XỬ LÝ (người dùng đã duyệt; note là ý của họ)\n" + json.dumps(now, ensure_ascii=False, indent=1) if now else ""
    return text + ("\n\n# PHIẾU ĐÃ KẾT THÚC (vẫn phải tôn trọng; phiếu rejected thì không nêu lại cùng lý do)\n"
                   + json.dumps(old, ensure_ascii=False, indent=1) if old else "")


def to_answer(run, gate):
    return {t["id"] for t in tickets(run, "accepted", gate, ("return", "request"))}


def answer_errors(run, gate, answers, results):
    got = [a["ticket"] for a in answers]
    errors = [f"responses phải có đúng một dòng cho phiếu {i}" for i in to_answer(run, gate) if got.count(i) != 1]
    errors += [f"responses nhắc tới phiếu không cần trả lời: {i}" for i in got if i not in to_answer(run, gate)]
    return errors + [f"{a['ticket']}: cần result là {' | '.join(results)} và note" for a in answers if a["result"] not in results or not a["note"]]


def close(run, gate, answers=(), text=""):
    by_id = {a["ticket"]: a for a in answers}
    label = {"fixed": "Đã sửa", "declined": "Không sửa", "returned": "Trả ngược"}
    for t in tickets(run, "accepted", gate):
        a = by_id.get(t["id"])
        update(run, t["id"], status="done", answer=f"{label[a['result']]}: {a['note']}" if a else text)


def user_texts(run):
    """Everything the person wrote, which the BA may quote."""
    return [run["idea"], *(q["answer"] for q in run.get("questions", [])),
            *(x for t in run.get("tickets", []) for x in ([t["note"]] + ([t["reason"]] if t["from"] == "user" else [])))]
