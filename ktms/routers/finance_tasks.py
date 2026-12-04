"""K-Maris TMS — Finance 캘린더의 할 일(금액 없는 기한).

부가세 조기환급 자료를 매월 20일 세무사에게 넘기는 일, 원천세 신고처럼 돈이 오가지 않아도
놓치면 안 되는 기한을 입출금과 같은 캘린더에 올린다. 반복·회차 규칙은 지급대장과 같다
(_finance_occurrences). 회차마다 완료 표시를 따로 하고, 상단 알림 종에 기한 전부터 뜬다.

세무 기본 세트(TAX_PRESETS)는 12월 결산 법인의 법정 기한을 날짜로 적은 것이다. 기한이
주말·공휴일이면 실제 기한은 다음 영업일로 밀리지만 여기서는 옮기지 않는다 — 알림이
하루 이틀 이르게 뜨는 쪽이 늦는 쪽보다 낫다.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

from fastapi import Depends, HTTPException
from pydantic import BaseModel

from _core import (
    FINANCE_RECURRENCES,
    _finance_occurrences,
    app,
    get_current_user,
    get_session,
    require_token,
)
from db.models import FinanceTask, User

TASK_CATEGORIES = ["Tax", "Accounting", "Payroll", "Other"]

# (열쇠, 제목, 분류, 반복, 월(반복 기준이 되는 달 — 연·분기 반복), 일, 기본 선택, 설명)
TAX_PRESETS: list[dict] = [
    {"key": "wht_monthly", "title": "원천세 신고·납부", "category": "Tax", "recurrence": "monthly",
     "months": None, "day": 10, "default": True,
     "notes": "전월 지급분 원천징수 신고·납부(홈택스). 반기 납부 승인 사업자는 1/10·7/10."},
    {"key": "vat_refund_docs", "title": "부가세 조기환급 자료 → 세무사", "category": "Tax",
     "recurrence": "monthly", "months": None, "day": 20, "default": True,
     "notes": "전월 매출·매입 자료(세금계산서·수출 실적)를 세무사에게 전달."},
    {"key": "vat_refund_file", "title": "부가세 조기환급 신고", "category": "Tax",
     "recurrence": "monthly", "months": None, "day": 25, "default": True,
     "notes": "전월분 조기환급 신고 기한. 1·4·7·10월은 정기 신고와 겹친다."},
    {"key": "vat_quarter", "title": "부가세 예정·확정 신고·납부", "category": "Tax",
     "recurrence": "quarterly", "months": [1, 4, 7, 10], "day": 25, "default": True,
     "notes": "4/25 1기 예정 · 7/25 1기 확정 · 10/25 2기 예정 · 1/25 2기 확정."},
    {"key": "corp_tax", "title": "법인세 신고·납부", "category": "Tax", "recurrence": "yearly",
     "months": [3], "day": 31, "default": True, "notes": "12월 결산 법인 — 사업연도 종료 후 3개월."},
    {"key": "local_income_tax", "title": "법인 지방소득세 신고·납부", "category": "Tax",
     "recurrence": "yearly", "months": [4], "day": 30, "default": True, "notes": "법인세 신고 다음 달 말."},
    {"key": "corp_tax_interim", "title": "법인세 중간예납", "category": "Tax", "recurrence": "yearly",
     "months": [8], "day": 31, "default": False, "notes": "상반기분 중간예납(해당 법인만)."},
    {"key": "payroll_statement", "title": "근로소득 지급명세서 제출", "category": "Payroll",
     "recurrence": "yearly", "months": [3], "day": 10, "default": False,
     "notes": "연말정산 결과 지급명세서 제출 기한."},
    {"key": "resident_tax", "title": "주민세(사업소분) 신고·납부", "category": "Tax",
     "recurrence": "yearly", "months": [8], "day": 31, "default": False, "notes": "매년 8월."},
]


def _today() -> date:
    return (datetime.utcnow() + timedelta(hours=9)).date()  # KST


def _clamp_day(y: int, m: int, d: int) -> date:
    import calendar
    return date(y, m, min(d, calendar.monthrange(y, m)[1]))


def _preset_first_due(p: dict, today: date) -> date:
    """오늘 이후(오늘 포함) 첫 기한 — 반복의 기준일(due_date)이 된다."""
    months = p["months"]
    for add in range(0, 25):
        y, m = today.year + (today.month - 1 + add) // 12, (today.month - 1 + add) % 12 + 1
        if months and m not in months:
            continue
        d = _clamp_day(y, m, p["day"])
        if d >= today:
            return d
    return today


class FinanceTaskIn(BaseModel):
    title: str
    category: str | None = "Other"
    assignee: str | None = ""
    due_date: str
    recurrence: str | None = "none"
    recur_until: str | None = ""
    remind_days: int | None = 3
    notes: str | None = ""


class FinanceTaskDoneIn(BaseModel):
    done: bool = True
    occurrence: str | None = None
    done_on: str | None = None   # 실제 완료일(비우면 오늘)


class PresetPickIn(BaseModel):
    keys: list[str]


def _occ_done(t: FinanceTask, occ: str) -> bool:
    if (t.recurrence or "none") == "none":
        return bool(t.done)
    return occ in (t.done_dates or [])


def _occ_done_on(t: FinanceTask, occ: str) -> str:
    if (t.recurrence or "none") == "none":
        return t.done_on or ""
    return (t.done_map or {}).get(occ, "")


def _row(t: FinanceTask, users: dict[int, str]) -> dict:
    return {
        "id": t.id,
        "title": t.title or "",
        "category": t.category or "Other",
        "assignee": t.assignee or "",
        "due_date": t.due_date or "",
        "recurrence": t.recurrence or "none",
        "recur_until": t.recur_until or "",
        "remind_days": t.remind_days if t.remind_days is not None else 3,
        "done": bool(t.done),
        "done_on": t.done_on or "",
        "notes": t.notes or "",
        "preset": t.preset or "",
        "owner": users.get(t.owner_id, "") if t.owner_id else "",
    }


def _apply(t: FinanceTask, body: FinanceTaskIn) -> None:
    title = (body.title or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail="제목을 입력하세요.")
    try:
        date.fromisoformat((body.due_date or "")[:10])
    except ValueError:
        raise HTTPException(status_code=400, detail="기한(due_date) 형식이 올바르지 않습니다(YYYY-MM-DD).")
    rec = (body.recurrence or "none").strip()
    if rec not in FINANCE_RECURRENCES:
        raise HTTPException(status_code=400, detail="반복은 none/monthly/quarterly/yearly 중 하나입니다.")
    t.title = title[:200]
    t.category = (body.category or "Other").strip()[:40] or "Other"
    t.assignee = (body.assignee or "").strip()[:120]
    t.due_date = body.due_date[:10]
    t.recurrence = rec
    t.recur_until = (body.recur_until or "").strip()[:10] or None
    t.remind_days = max(0, min(60, int(body.remind_days if body.remind_days is not None else 3)))
    t.notes = (body.notes or "").strip()


def _users(s) -> dict[int, str]:
    return {u.id: (getattr(u, "display_name", None) or u.username or "") for u in s.query(User).all()}


@app.get("/api/admin/finance/tasks", dependencies=[Depends(require_token)])
def finance_tasks():
    s = get_session()
    try:
        users = _users(s)
        rows = s.query(FinanceTask).order_by(FinanceTask.due_date, FinanceTask.id).all()
        return {"rows": [_row(t, users) for t in rows], "categories": TASK_CATEGORIES}
    finally:
        s.close()


@app.get("/api/admin/finance/tasks/occurrences", dependencies=[Depends(require_token)])
def finance_task_occurrences(start: str = "", end: str = ""):
    """캘린더용 — 구간 [start, end] 의 할 일 회차. 완료한 회차도 함께(취소선으로 보인다)."""
    try:
        d0 = date.fromisoformat(start[:10]) if start else _today().replace(day=1)
        d1 = date.fromisoformat(end[:10]) if end else d0 + timedelta(days=62)
    except ValueError:
        raise HTTPException(status_code=400, detail="start/end 날짜 형식이 올바르지 않습니다(YYYY-MM-DD).")
    today = _today().isoformat()
    s = get_session()
    try:
        out: list[dict] = []
        for t in s.query(FinanceTask).all():
            for occ in _finance_occurrences(t, d0, d1):
                done = _occ_done(t, occ)
                out.append({
                    "task_id": t.id,
                    "date": occ,
                    "title": t.title or "",
                    "category": t.category or "Other",
                    "assignee": t.assignee or "",
                    "recurrence": t.recurrence or "none",
                    "done": done,
                    "done_on": _occ_done_on(t, occ) if done else "",
                    "overdue": (not done) and occ < today,
                    "notes": t.notes or "",
                })
        out.sort(key=lambda e: (e["date"], e["done"], e["title"]))
        return {"rows": out, "start": d0.isoformat(), "end": d1.isoformat()}
    finally:
        s.close()


@app.post("/api/admin/finance/tasks", dependencies=[Depends(require_token)])
def create_finance_task(body: FinanceTaskIn, user: dict = Depends(get_current_user)):
    s = get_session()
    try:
        t = FinanceTask(owner_id=user.get("id"), done_dates=[], done_map={})
        _apply(t, body)
        s.add(t)
        s.commit()
        return {"ok": True, "id": t.id}
    finally:
        s.close()


@app.put("/api/admin/finance/tasks/{task_id}", dependencies=[Depends(require_token)])
def update_finance_task(task_id: int, body: FinanceTaskIn):
    s = get_session()
    try:
        t = s.get(FinanceTask, task_id)
        if not t:
            raise HTTPException(status_code=404, detail="할 일을 찾을 수 없습니다.")
        _apply(t, body)
        s.commit()
        return {"ok": True, "id": t.id}
    finally:
        s.close()


@app.delete("/api/admin/finance/tasks/{task_id}", dependencies=[Depends(require_token)])
def delete_finance_task(task_id: int):
    s = get_session()
    try:
        t = s.get(FinanceTask, task_id)
        if not t:
            raise HTTPException(status_code=404, detail="할 일을 찾을 수 없습니다.")
        s.delete(t)
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.post("/api/admin/finance/tasks/{task_id}/done", dependencies=[Depends(require_token)])
def mark_finance_task(task_id: int, body: FinanceTaskDoneIn):
    """완료 표시 토글. 반복 항목은 occurrence(회차일)의 그 회차만, 일회성은 전체."""
    s = get_session()
    try:
        t = s.get(FinanceTask, task_id)
        if not t:
            raise HTTPException(status_code=404, detail="할 일을 찾을 수 없습니다.")
        when = (body.done_on or "").strip()[:10] or _today().isoformat()
        if (t.recurrence or "none") == "none":
            t.done = bool(body.done)
            t.done_on = when if body.done else None
        else:
            occ = (body.occurrence or "").strip()[:10]
            if not occ:
                raise HTTPException(status_code=400, detail="반복 항목은 회차일(occurrence)이 필요합니다.")
            dates = [d for d in (t.done_dates or []) if d != occ]
            dmap = {k: v for k, v in (t.done_map or {}).items() if k != occ}
            if body.done:
                dates.append(occ)
                dmap[occ] = when
            t.done_dates = sorted(dates)   # 새 객체로 바꿔 끼워야 JSON 변경이 저장된다
            t.done_map = dmap
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.get("/api/admin/finance/tasks/presets", dependencies=[Depends(require_token)])
def finance_task_presets():
    """세무 기본 세트 — 이미 등록한 것은 added=True(다시 넣지 않게)."""
    s = get_session()
    try:
        have = {p for (p,) in s.query(FinanceTask.preset).filter(FinanceTask.preset.isnot(None)).all()}
        today = _today()
        rows = []
        for p in TAX_PRESETS:
            rows.append({
                "key": p["key"], "title": p["title"], "category": p["category"],
                "recurrence": p["recurrence"], "day": p["day"], "months": p["months"] or [],
                "first_due": _preset_first_due(p, today).isoformat(),
                "default": p["default"], "notes": p["notes"], "added": p["key"] in have,
            })
        return {"rows": rows}
    finally:
        s.close()


@app.post("/api/admin/finance/tasks/presets", dependencies=[Depends(require_token)])
def add_finance_task_presets(body: PresetPickIn, user: dict = Depends(get_current_user)):
    s = get_session()
    try:
        have = {p for (p,) in s.query(FinanceTask.preset).filter(FinanceTask.preset.isnot(None)).all()}
        today = _today()
        added = 0
        for p in TAX_PRESETS:
            if p["key"] not in body.keys or p["key"] in have:
                continue
            s.add(FinanceTask(
                title=p["title"], category=p["category"], assignee="",
                due_date=_preset_first_due(p, today).isoformat(), recurrence=p["recurrence"],
                remind_days=3, notes=p["notes"], preset=p["key"], owner_id=user.get("id"),
                done_dates=[], done_map={},
            ))
            added += 1
        s.commit()
        return {"ok": True, "added": added}
    finally:
        s.close()


# ── 알림(상단 종) ────────────────────────────────────────────────────────────
TASK_LOOKBACK_DAYS = 60


def finance_task_alerts(s, today: date) -> list[dict]:
    """기한 remind_days 일 전부터 · 지난 미완료 회차(60일까지)."""
    out: list[dict] = []
    lo = today - timedelta(days=TASK_LOOKBACK_DAYS)
    for t in s.query(FinanceTask).all():
        ahead = t.remind_days if t.remind_days is not None else 3
        for occ in _finance_occurrences(t, lo, today + timedelta(days=ahead)):
            if _occ_done(t, occ):
                continue
            d = (today - date.fromisoformat(occ)).days   # 양수 = 지남
            if d > 0:
                level, when = "urgent", f"overdue {d}d"
            elif d == 0:
                level, when = "warn", "due today"
            else:
                level, when = ("warn" if d >= -1 else "info"), f"D{d}"
            out.append({
                "id": f"task:{t.id}:{occ}",
                "type": "task",
                "level": level,
                "title": f"Task · {when}",
                "detail": t.title + (f" · {t.assignee}" if t.assignee else ""),
                "project_no": "",
                "amount": None,
                "currency": "",
                "date": occ,
                "days": d,
                "href": f"/finance?tab=calendar&month={occ[:7]}",
            })
    return out

