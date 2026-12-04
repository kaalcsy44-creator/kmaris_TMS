"""K-Maris TMS — 알림(상단바 종) 라우트.

따로 저장하는 알림 테이블은 없다. 조회할 때마다 이미 있는 데이터에서 '지금 손을 대야
하는 건'을 골라 세운다 — 파이프라인 행(단계·마지막 활동)과 Finance 의 수금/지급 예정일.
그래서 조치를 하면(견적을 보내고, 노트를 남기고, 입금을 기록하면) 알림은 저절로 사라진다.
읽음 표시는 사람마다 다르고 서버가 알 필요가 없어 브라우저(localStorage)에 둔다.
"""
from __future__ import annotations

from _core import (
    Customer,
    RFQ,
    quote_line_ledger,
    Depends,
    FinanceIncome,
    FinancePayable,
    Vendor,
    _ap_record_rows,
    _can,
    _finance_occurrences,
    _finance_payable_paid_on,
    _finance_receivable_rows,
    _project_no_map,
    app,
    cached_aggregate,
    date,
    datetime,
    get_current_user,
    get_session,
    require_token,
    timedelta,
)
from routers.dashboard import pipeline_overview
from routers.settings import vendor_tag_suggestion_rows

import hashlib
import threading
import time
from urllib.parse import quote

# 수금·지급 예정일을 며칠 전부터 알릴 것인가(D-3).
DUE_SOON_DAYS = 3
# 반복 지급·수입의 지난 회차는 이만큼만 거슬러 본다 — 그보다 오래된 미납은
# 알림이 아니라 장부 정리의 문제다.
RECUR_LOOKBACK_DAYS = 90

# 파이프라인 단계별 '대응 없이 이만큼 지나면 알린다'(warn 일수, urgent 일수, 문구).
# 경과일은 카드의 경과일 배지와 같은 기준 — 마지막 활동(단계 완료·추가 발송/수신·노트)
# 이후. 팔로업을 하고 노트를 남기면 시계가 다시 돈다.
STAGE_RULES: dict[int, tuple[int, int, str]] = {
    1: (2, 5, "RFQ received — not yet sent to vendors"),
    2: (5, 10, "Waiting for vendor quote"),
    3: (2, 5, "Vendor quote in — customer quote not sent"),
    4: (7, 14, "Quote sent — no customer response"),
    5: (2, 5, "Customer P/O in — vendor P/O not issued"),
}
# 6단계 이후(발주~세금계산서)는 원래 몇 주씩 걸린다 — 오래 멈췄을 때만 알린다.
LATE_STAGE_RULE = (14, 30, "No activity")


def _days_between(a: str, b: date) -> int | None:
    try:
        return (b - date.fromisoformat((a or "")[:10])).days
    except ValueError:
        return None


def _due_alert(kind: str, ref: str, due: str, today: date, *, title: str, amount: float,
               currency: str, href: str, project_no: str = "") -> dict | None:
    """예정일 기준 알림 1건 — 연체면 urgent, D-3 이내면 warn/info. 범위 밖이면 None."""
    d = _days_between(due, today)   # 양수 = 지남
    if d is None or d < -DUE_SOON_DAYS:
        return None
    word = "Payment due" if kind == "receivable" else "Payment to make"
    if d > 0:
        level, when = "urgent", f"overdue {d}d"
    elif d == 0:
        level, when = "warn", "due today"
    else:
        level, when = ("warn" if d >= -1 else "info"), f"D{d}"
    return {
        "id": f"{kind}:{ref}:{due[:10]}",
        "type": kind,
        "level": level,
        "title": f"{word} · {when}",
        "detail": title,
        "project_no": project_no,
        "amount": round(amount or 0, 2),
        "currency": currency or "",
        "date": due[:10],
        "days": d,
        "href": href,
    }


def _finance_alerts(s, today: date) -> list[dict]:
    out: list[dict] = []
    pno = _project_no_map(s)
    lo = today - timedelta(days=RECUR_LOOKBACK_DAYS)
    hi = today + timedelta(days=DUE_SOON_DAYS)

    # 받을 돈 — 프로젝트 매출(AR)
    for r in _finance_receivable_rows(s):
        # 다음 오더 때 받기로 한 돈은 기일이 지나도 연체가 아니다 — 아래 이월 알림으로 돈다.
        if r["outstanding"] <= 0 or not r["due_date"] or r.get("carry_next"):
            continue
        a = _due_alert("receivable", f"ar{r['id']}", r["due_date"], today,
                       title=r["customer"] + (f" · {r['invoice_no']}" if r["invoice_no"] else ""),
                       amount=r["outstanding"], currency=r["currency"],
                       href="/finance?tab=inflow", project_no=pno.get(r["rfq_id"], ""))
        if a:
            out.append(a)
    # 받을 돈 — 다음 오더 때 받기로 한 것. 같은 고객사의 다음 PI·CI 에 얹을 때까지 늘 떠 있다
    # (얹었으면 "그 청구서로 받는 중"으로 낮춰 보인다).
    from routers.carry_over import open_carry_overs
    for c in open_carry_overs(s):
        put = c["carried_in"]
        where = ", ".join(f"{x['project_no'] or ''} {x['no']}".strip() for x in put)
        out.append({
            "id": f"carry:ar{c['ar_id']}",
            "type": "receivable",   # Finance 묶음에 함께 보인다
            "level": "info",
            "title": f"Added to {where} · collect with it" if put else "Collect with next order",
            "detail": c["customer"] + (f" · {c['description']}" if c["description"] else "")
                      + (f" · {c['invoice_no']}" if c["invoice_no"] else ""),
            "project_no": c["project_no"],
            "amount": c["outstanding"],
            "currency": c["currency"],
            "date": "",
            "days": 0,
            "href": f"/project?rfq={c['rfq_id']}&stage=7" if c["rfq_id"] else "/finance?tab=inflow",
        })
    # 받을 돈 — 기타 수입(수동 등록, 반복 회차 포함)
    cust = {c.id: c.name for c in s.query(Customer).all()}
    for r in s.query(FinanceIncome).all():
        who = r.counterparty or cust.get(r.customer_id, "") or r.description or "Income"
        for occ in _finance_occurrences(r, lo, hi):
            if _finance_payable_paid_on(r, occ):
                continue
            a = _due_alert("receivable", f"inc{r.id}", occ, today, title=who,
                           amount=r.amount or 0, currency=r.currency or "KRW",
                           href="/finance?tab=inflow")
            if a:
                out.append(a)

    # 낼 돈 — 수동 등록(임차료·급여 등 반복 회차 포함)
    vend = {v.id: v.name for v in s.query(Vendor).all()}
    for p in s.query(FinancePayable).all():
        who = p.counterparty or vend.get(p.vendor_id, "") or p.description or "Payable"
        for occ in _finance_occurrences(p, lo, hi):
            if _finance_payable_paid_on(p, occ):
                continue
            a = _due_alert("payable", f"pay{p.id}", occ, today,
                           title=f"{who} · {p.category}" if p.category else who,
                           amount=p.amount or 0, currency=p.currency or "KRW",
                           href="/finance?tab=outflow")
            if a:
                out.append(a)
    # 낼 돈 — 매입 청구(AP)
    for ap in _ap_record_rows(s):
        if ap["outstanding"] <= 0 or not ap["due_date"]:
            continue
        a = _due_alert("payable", f"ap{ap['id']}", ap["due_date"], today,
                       title=ap["vendor"] + (f" · {ap['po_no']}" if ap["po_no"] else ""),
                       amount=ap["outstanding"], currency=ap["currency"],
                       href="/finance?tab=outflow", project_no=pno.get(ap["rfq_id"], ""))
        if a:
            out.append(a)
    return out


def _pipeline_alerts(rows: list[dict], today: date) -> list[dict]:
    out: list[dict] = []
    for r in rows:
        stage = r.get("stage") or 0
        if r.get("cancelled") or stage < 1 or stage >= 10:   # 10 = 수금 완료(마지막 단계)
            continue
        warn, urgent, text = STAGE_RULES.get(stage, LATE_STAGE_RULE)
        # 마지막 활동 — 단계 일시(수동/자동)·추가 발송/수신·노트 중 가장 늦은 것.
        times = [v for d in (r.get("stage_dates") or {}, r.get("stage_auto") or {})
                 for v in d.values() if v]
        times += [e.get("sent_at") or "" for e in r.get("rfq_sends") or []]
        times += [e.get("received_at") or "" for e in r.get("quote_receipts") or []]
        for notes in (r.get("stage_notes") or {}).values():
            for n in notes or []:
                if isinstance(n, dict) and (n.get("datetime") or n.get("at")):
                    times.append(n.get("datetime") or n.get("at"))
        times = [t for t in times if t]
        if not times:
            continue
        last = max(times)
        days = _days_between(last, today)
        if days is None or days < warn:
            continue
        level = "urgent" if days >= urgent else "warn"
        stage_at = ((r.get("stage_dates") or {}).get(str(stage))
                    or (r.get("stage_auto") or {}).get(str(stage)) or "")
        label = r.get("project_title") or r.get("customer") or ""
        out.append({
            # 단계와 수준을 id 에 넣는다 — 단계가 바뀌거나 warn→urgent 로 오르면 다시 안 읽음.
            "id": f"deal:{r['rfq_id']}:{stage}:{level}",
            "type": "deal",
            "level": level,
            "title": f"{text} · {days}d",
            "detail": label,
            "customer": r.get("customer") or "",
            "project_no": r.get("project_no") or "",
            "assignee": r.get("assignee") or "",
            "amount": None,
            "currency": "",
            "date": stage_at[:10],
            "days": days,
            "href": f"/project?rfq={r['rfq_id']}&stage={stage}",
        })
    return out


# ── 견적 유효기간 — 발주 안 된 줄이 남은 견적이 곧 만료되거나 막 만료됐다 ─────────────
# 같은 선박에 견적을 여러 장 낸 딜(P-080)은 P/O 가 일부 줄만 골라 온다. 나머지 줄의 견적이
# 조용히 만료되면 팔로업할 때를 놓친다. 만료 D-3 부터 알리고, 만료 뒤에는 2주 동안
# "Lost 로 정리하거나 Reopen 하라"고 알린다(사람이 표식을 남기면 그 줄은 빠진다).
QUOTE_EXPIRY_SOON = 3
QUOTE_EXPIRED_KEEP = 14


def _quote_expiry_alerts(s, rows: list[dict], today: date) -> list[dict]:
    out: list[dict] = []
    for r in rows:
        stage = r.get("stage") or 0
        if r.get("cancelled") or stage < 4 or stage >= 10:
            continue
        rfq = s.query(RFQ).filter_by(id=r["rfq_id"]).first()
        if rfq is None:
            continue
        led = quote_line_ledger(s, rfq, today.isoformat())
        for q in led["quotes"]:
            vu = q.get("valid_until") or ""
            d = _days_between(vu, today)     # 양수 = 지남
            if d is None:
                continue
            c = q["counts"]
            if d <= 0 and d >= -QUOTE_EXPIRY_SOON and c["open"]:
                level = "warn"
                when = "expires today" if d == 0 else f"expires in {-d}d"
                n, amt = c["open"], q["open_amount"]
            elif 0 < d <= QUOTE_EXPIRED_KEEP and c["expired"]:
                level = "info"
                when = f"expired {d}d ago"
                n = c["expired"]
                amt = sum(l["amount"] for l in q["lines"] if l["status"] == "expired")
            else:
                continue
            ordered = f" · {c['ordered']} ordered" if c["ordered"] else ""
            out.append({
                # 만료 전/후가 바뀌면 다시 안 읽음으로.
                "id": f"qexp:{q['id']}:{vu}:{'soon' if d <= 0 else 'past'}",
                "type": "deal",
                "level": level,
                "title": f"Quote {q['qtn_no'] or '#' + str(q['id'])} {when} · {n} line(s) not ordered{ordered}",
                "detail": ((r.get("project_title") or r.get("customer") or "")
                           + (" — mark lost or reopen in Quote lines" if d > 0 else "")),
                "customer": r.get("customer") or "",
                "project_no": r.get("project_no") or "",
                "assignee": r.get("assignee") or "",
                "amount": round(amt or 0, 2),
                "currency": q.get("currency") or "",
                "date": vu[:10],
                "days": d,
                "href": f"/project?rfq={r['rfq_id']}&stage=4",
            })
    return out


# ── 거래선 태그 제안은 뒤에서 계산한다 ─────────────────────────────────────────
# 받은 메일 본문 전체를 분류명 정규식 145개로 훑고 실적 집계까지 다시 해서 한 번에 15초쯤
# 걸린다(2026-11 측정, 메일이 쌓일수록 늘어난다). 알림 응답 캐시(cached_aggregate)는 60초·
# 쓰기마다 비워지므로, 그 안에서 계산하면 화면을 열 때마다 종이 15초를 붙들고 CPU 하나뿐인
# 서버에서 다른 요청까지 같이 느려졌다. 제안은 급한 알림이 아니라서 직전 결과를 바로 주고,
# 10분이 지났으면 뒤에서 다시 계산한다(저장마다 다시 돌리면 뒤에서라도 CPU 를 계속 쓴다).
# 서버가 켜질 때 한 번 미리 계산하고, 수락·무시한 제안은 저장해 둔 결과에서 바로 뺀다.
VTAG_TTL = 600.0
_VTAG: dict = {"at": 0.0, "val": None, "busy": False}
_VTAG_LOCK = threading.Lock()


def _refresh_vendor_tags() -> None:
    try:
        val = _vendor_tag_alerts()
    except Exception:
        val = None          # 실패하면 직전 값을 그대로 둔다
    with _VTAG_LOCK:
        if val is not None:
            _VTAG.update(at=time.time(), val=val)
        _VTAG["busy"] = False


def _kick_vendor_tags() -> None:
    with _VTAG_LOCK:
        if _VTAG["busy"]:
            return
        _VTAG["busy"] = True
    threading.Thread(target=_refresh_vendor_tags, name="vendor-tag-alerts", daemon=True).start()


def _vendor_tag_alerts_cached() -> list[dict]:
    """직전에 계산해 둔 태그 제안(아직 없으면 빈 목록) — 낡았으면 뒤에서 다시 계산을 건다."""
    with _VTAG_LOCK:
        val, at = _VTAG["val"], _VTAG["at"]
    if val is None or time.time() - at > VTAG_TTL:
        _kick_vendor_tags()
    return list(val or [])


def forget_vendor_tag(company: str, kind: str, ref_id: int) -> None:
    """수락·무시한 제안을 저장해 둔 결과에서 뺀다 — 다시 계산(15초)을 기다리지 않고 종에서 사라지게."""
    key = (company or "").strip().lower()
    with _VTAG_LOCK:
        val = _VTAG["val"]
        if not val:
            return
        out = []
        for a in val:
            if (a.get("company") or "").strip().lower() == key:
                rest = [i for i in a.get("suggestions") or []
                        if not (i.get("kind") == kind and int(i.get("ref_id") or 0) == int(ref_id))]
                if not rest:
                    continue
                a = {**a, "suggestions": rest}
            out.append(a)
        _VTAG["val"] = out


@app.on_event("startup")
def _warm_vendor_tags() -> None:
    _kick_vendor_tags()


def _vendor_tag_alerts() -> list[dict]:
    """거래선 태그 제안 — 회사마다 한 건. 안에 제안 목록을 실어 종 안에서 바로 Add/Dismiss.
    id 에 제안 구성을 넣는다 — 새 근거로 새 제안이 생기면 다시 안 읽음이 된다."""
    out = []
    for r in vendor_tag_suggestion_rows():
        items = r["items"]
        if not items:
            continue
        keys = ",".join(sorted(f"{i['kind']}:{i['ref_id']}" for i in items))
        digest = hashlib.md5(keys.encode()).hexdigest()[:10]
        makers = [i["label"] for i in items if i["kind"] == "maker"]
        cats = [i["label"] for i in items if i["kind"] == "category"]
        parts = ([f"{len(makers)} maker{'s' if len(makers) > 1 else ''}"] if makers else []) +                 ([f"{len(cats)} item categor{'ies' if len(cats) > 1 else 'y'}"] if cats else [])
        out.append({
            "id": f"vtag:{r['company'].lower()}:{digest}",
            "type": "vendor_tag",
            "level": "info",
            "title": f"Seen in quotes/emails — add {' & '.join(parts)}?",
            "detail": r["company"],
            "project_no": "",
            "amount": None,
            "currency": "",
            "date": r.get("last") or "",
            "days": 0,
            "href": "/partners?side=vendors&company=" + quote(r["company"]),
            "company": r["company"],
            "suggestions": items,
        })
    return out


_LEVEL_ORDER = {"urgent": 0, "warn": 1, "info": 2}


@app.get("/api/admin/notifications", dependencies=[Depends(require_token)])
@cached_aggregate()
def notifications(mine: int = 1, user: dict = Depends(get_current_user)):
    """상단바 알림 — 팔로업이 필요한 딜 + 다가오거나 지난 수금·지급 예정.

    mine=1 이면 본인 담당 딜만(기본). 'own' 권한 역할은 파이프라인 규칙대로 늘 본인 것만.
    Finance 알림은 finance 열람 권한이 있을 때만 싣는다."""
    role = user.get("role", "")
    today = (datetime.utcnow() + timedelta(hours=9)).date()  # KST — 카드 경과일과 같은 날짜
    items: list[dict] = []
    if _can(role, "progress", "view"):
        pl = pipeline_overview(customer_id=None, work_type=None, mine=mine,
                               assignee=None, user=user)
        items += _pipeline_alerts(pl.get("rows") or [], today)
        s = get_session()
        try:
            items += _quote_expiry_alerts(s, pl.get("rows") or [], today)
        finally:
            s.close()
    if _can(role, "finance", "view"):
        s = get_session()
        try:
            items += _finance_alerts(s, today)
            from routers.finance_tasks import finance_task_alerts
            items += finance_task_alerts(s, today)
        finally:
            s.close()
    if _can(role, "settings", "view"):
        items += _vendor_tag_alerts_cached()
    items.sort(key=lambda a: (_LEVEL_ORDER.get(a["level"], 9), -(a.get("days") or 0)))
    return {"items": items, "today": today.isoformat()}
