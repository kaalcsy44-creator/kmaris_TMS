"""K-Maris TMS — 거래선 한눈 요약(전역 검색 → 회사 이름 → 요약 창).

고객·거래선(공급사)·메이커 하나를 찾으면 그 회사와 얽힌 것을 한 장에 모은다.
  · 고객: 기본 정보 + 문의·수주·실주 프로젝트(진행 단계·경과 일수) + 수주액 + 청구·수금·미수
  · 거래선: 기본 정보 + 보낸 RFQ(무엇을·언제·며칠 지났나·회신 여부) + 받은 견적 + 발주·미지급
  · 메이커: 기본 정보 + 대 줄 수 있는 거래선 + 이 메이커를 찾은 프로젝트

명부는 레코드 1 = 담당자 1 이라 같은 회사가 여러 줄이다 — 회사 이름(대소문자·공백 무시)으로
묶어 센다(Partners 목록·Network 와 같은 규칙). 새로 저장하는 값은 없다.

딜 목록은 전역 검색·파이프라인과 같은 담당 범위(own)를 따른다. 금액(수주·청구·미수·발주·
미지급)은 AR 열람 권한이 있는 사람에게만 싣는다 — 경로 자체는 Partners(명부) 조회라 누구나
연다.
"""
from __future__ import annotations

from datetime import datetime as _dt, timedelta as _td

from fastapi import HTTPException

from _core import (
    APRecord,
    ARRecord,
    Customer,
    Depends,
    Maker,
    Order,
    PurchaseOrder,
    Quotation,
    RFQ,
    RFQStatus,
    Vendor,
    VendorQuote,
    VendorRFQ,
    Vessel,
    _apply_owner_filter,
    _ar_outstanding,
    _can,
    _enum_val,
    _order_total,
    _pipeline_stage,
    _project_no_map,
    _status_label,
    _total_amount,
    _vquote_recv_iso,
    _vrfq_sent_iso,
    app,
    cached_aggregate,
    get_current_user,
    get_session,
    require_token,
)
from routers.network import _MakerMatcher, _ckey, _item_makers, _mkey
from routers.sourcing import _VRFQ_DECLINED, _decline_note_index, _split_decline_text


def _today() -> str:
    return (_dt.utcnow() + _td(hours=9)).date().isoformat()


def _days_since(iso: str, today: str) -> int | None:
    try:
        return (_dt.fromisoformat(today) - _dt.fromisoformat((iso or "")[:10])).days
    except ValueError:
        return None


def _add(bucket: dict, cur: str | None, amount: float) -> None:
    c = (cur or "USD").upper()
    bucket[c] = round(bucket.get(c, 0.0) + float(amount or 0), 2)


def _uniq(vals) -> list[str]:
    out, seen = [], set()
    for v in vals:
        t = " ".join(str(v or "").split())
        if t and t.casefold() not in seen:
            seen.add(t.casefold())
            out.append(t)
    return out


def _contacts(rows) -> dict:
    """같은 회사의 여러 레코드(담당자) → 기본 정보 한 묶음."""
    first = rows[0]
    people = []
    for r in rows:
        if r.contact or r.email:
            people.append({"name": r.contact or "", "email": r.email or "",
                           "phone": getattr(r, "contact_phone", "") or ""})
    return {
        "name": " ".join((first.name or "").split()),
        "country": _uniq([x for r in rows for x in ((getattr(r, "regions", None) or []) + [getattr(r, "country", "")])]),
        "address": _uniq([x for r in rows for x in ((getattr(r, "addresses", None) or []) + [getattr(r, "address", "")])]),
        "emails": _uniq([x for r in rows for x in ((getattr(r, "emails", None) or []) + [getattr(r, "email", "")])]),
        "phones": _uniq([x for r in rows for x in ((getattr(r, "phones", None) or []) + [getattr(r, "contact_phone", "")])]),
        "website": next((r.website for r in rows if getattr(r, "website", None)), ""),
        "people": people,
        "record_ids": [r.id for r in rows],
    }


def _deal_state(r, stage: int, has_order: bool) -> str:
    """lost(실주·종결) / won(수주, 아직 진행) / done(수주, 마지막 단계까지) / open(견적 단계)."""
    if r.status == RFQStatus.LOST or (r.closed_at and not has_order):
        return "lost"
    if has_order:
        return "done" if stage >= 10 else "won"
    return "open"


def _items_preview(items, n: int = 3) -> tuple[int, list[str]]:
    rows = [it for it in (items or []) if isinstance(it, dict)]
    out = []
    for it in rows[:n]:
        d = " ".join(str(it.get("description") or "").split())
        p = " ".join(str(it.get("part_no") or "").split())
        out.append(" · ".join(x for x in (d, p) if x) or "—")
    return len(rows), out


def _project_rows(s, rfqs, proj_no, cust_names, vessel_names, today, with_money: bool) -> list[dict]:
    rfq_ids = [r.id for r in rfqs]
    orders_by_rfq: dict[int, list] = {}
    if rfq_ids:
        qtn_rfq = {qid: rid for qid, rid in s.query(Quotation.id, Quotation.rfq_id)
                   .filter(Quotation.rfq_id.in_(rfq_ids)).all()}
        for o in s.query(Order).filter(Order.rfq_id.in_(rfq_ids)).all():
            orders_by_rfq.setdefault(o.rfq_id, []).append(o)
        if qtn_rfq:
            for o in s.query(Order).filter(Order.quotation_id.in_(list(qtn_rfq)),
                                           Order.rfq_id.is_(None)).all():
                orders_by_rfq.setdefault(qtn_rfq[o.quotation_id], []).append(o)
    out = []
    for r in rfqs:
        orders = orders_by_rfq.get(r.id, [])
        stage = _pipeline_stage(s, r.id)
        received = (r.received_at or r.date or "")[:10]
        n, preview = _items_preview(r.items)
        value: dict = {}
        for o in orders:
            _add(value, o.currency, _order_total(o))
        out.append({
            "rfq_id": r.id,
            "project_no": proj_no.get(r.id, ""),
            "title": r.project_title or "",
            "customer": cust_names.get(r.customer_id, ""),
            "vessel": vessel_names.get(r.vessel_id, "") if r.vessel_id else "",
            "received": received,
            "days": _days_since(received, today),
            "stage": stage,
            "status": _status_label(stage, r.work_type),
            "state": _deal_state(r, stage, bool(orders)),
            "closed_reason": r.close_reason or "",
            "items_n": n,
            "items": preview,
            "po_nos": [o.po_no for o in orders if o.po_no],
            "order_value": value if with_money else {},
        })
    return out


def _customer_summary(s, key, user, today, money):
    rows = [c for c in s.query(Customer).all() if _ckey(c.name) == key]
    if not rows:
        raise HTTPException(status_code=404, detail="Customer not found")
    ids = [c.id for c in rows]
    proj_no = _project_no_map(s)
    vessel_names = {v.id: v.name for v in s.query(Vessel.id, Vessel.name).all()}
    q = s.query(RFQ).filter(RFQ.customer_id.in_(ids)).order_by(RFQ.id.desc())
    rfqs = _apply_owner_filter(q, RFQ, user, 0, None).all()
    cust_names = {c.id: c.name for c in rows}
    projects = _project_rows(s, rfqs, proj_no, cust_names, vessel_names, today, money)

    out = {"info": _contacts(rows), "projects": projects,
           "vessels": _uniq(p["vessel"] for p in projects)}
    if not money:
        return out
    # 수주액·청구·수금·미수 — 이 고객의 모든 오더(담당 범위와 무관하게 회사 전체 돈 흐름).
    orders = s.query(Order).filter(Order.customer_id.in_(ids)).all()
    order_value: dict = {}
    for o in orders:
        _add(order_value, o.currency, _order_total(o))
    order_ids = [o.id for o in orders]
    rfq_of_order = {o.id: o.rfq_id for o in orders}
    invoiced: dict = {}
    received: dict = {}
    outstanding: dict = {}
    overdue: dict = {}
    open_ars = []
    for ar in (s.query(ARRecord).filter(ARRecord.order_id.in_(order_ids)).all() if order_ids else []):
        _add(invoiced, ar.currency, ar.invoice_amount or 0)
        _add(received, ar.currency, ar.paid_amount or 0)
        bal = _ar_outstanding(ar)
        if bal > 0.01:
            _add(outstanding, ar.currency, bal)
            late = bool(ar.due_date and ar.due_date < today)
            if late:
                _add(overdue, ar.currency, bal)
            rid = rfq_of_order.get(ar.order_id)
            open_ars.append({
                "ar_id": ar.id, "order_id": ar.order_id, "rfq_id": rid or 0,
                "project_no": proj_no.get(rid, "") if rid else "",
                "invoice_no": ar.invoice_no or ar.ci_no or "",
                "invoice_date": ar.invoice_date or "",
                "currency": (ar.currency or "USD").upper(),
                "amount": round(ar.invoice_amount or 0, 2),
                "outstanding": bal,
                "due": ar.due_date or "",
                "days_overdue": _days_since(ar.due_date, today) if late else 0,
            })
    open_ars.sort(key=lambda a: (a["due"] or "9999"))
    out["money"] = {"orders": len(orders), "order_value": order_value, "invoiced": invoiced,
                    "received": received, "outstanding": outstanding, "overdue": overdue,
                    "open_ar": open_ars}
    return out


def _vendor_summary(s, key, user, today, money):
    rows = [v for v in s.query(Vendor).all() if _ckey(v.name) == key]
    if not rows:
        raise HTTPException(status_code=404, detail="Vendor not found")
    ids = [v.id for v in rows]
    proj_no = _project_no_map(s)
    cust_names = {c.id: c.name for c in s.query(Customer.id, Customer.name).all()}
    allowed = {r.id: r for r in _apply_owner_filter(s.query(RFQ), RFQ, user, 0, None).all()}

    vname = {v.id: v.name for v in rows}
    vrfqs = [x for x in s.query(VendorRFQ).filter(VendorRFQ.vendor_id.in_(ids)).all()
             if x.rfq_id in allowed]
    vq_by_vrfq: dict[int, list] = {}
    if vrfqs:
        for vq in s.query(VendorQuote).filter(VendorQuote.vendor_rfq_id.in_([x.id for x in vrfqs])).all():
            vq_by_vrfq.setdefault(vq.vendor_rfq_id, []).append(vq)
    pos = s.query(PurchaseOrder).filter(PurchaseOrder.vendor_id.in_(ids)).all()
    order_rfq = {}
    if pos:
        for oid, rid, qid in s.query(Order.id, Order.rfq_id, Order.quotation_id).filter(
                Order.id.in_([p.order_id for p in pos if p.order_id])).all():
            if not rid and qid:
                rid = s.query(Quotation.rfq_id).filter(Quotation.id == qid).scalar()
            order_rfq[oid] = rid
    po_rfqs = {order_rfq.get(p.order_id) for p in pos}

    sent_rows = []
    for x in sorted(vrfqs, key=lambda v: _vrfq_sent_iso(v), reverse=True):
        r = allowed[x.rfq_id]
        sent = _vrfq_sent_iso(x)
        n, preview = _items_preview(x.items or r.items)
        quotes = sorted(vq_by_vrfq.get(x.id, []), key=lambda q: _vquote_recv_iso(q))
        qrows = []
        for vq in quotes:
            recv = _vquote_recv_iso(vq)
            try:
                reply = round((_dt.fromisoformat(recv[:16] if len(recv) >= 16 else recv[:10])
                               - _dt.fromisoformat(sent[:16] if len(sent) >= 16 else sent[:10])).total_seconds() / 86400, 1)
            except ValueError:
                reply = None
            qrows.append({"vq_id": vq.id, "no": vq.vendor_quote_no or "", "received": recv[:10],
                          "reply_days": reply, "currency": (vq.currency or "USD").upper(),
                          "total": round(_total_amount(vq.items or []), 2) if money else None,
                          "valid_until": vq.valid_until or ""})
        stage = _pipeline_stage(s, r.id)
        # 견적 불가(No quote) — 상태값은 VendorRFQ.status, 통보 일시·사유는 3단계 활동기록에 산다.
        declined = (x.status or "") == _VRFQ_DECLINED and not qrows
        decline = None
        if declined:
            log = list((r.stage_notes or {}).get("3", []) or [])
            i = _decline_note_index(log, x, " ".join((vname.get(x.vendor_id) or "").split()))
            e = log[i] if i >= 0 else {}
            when = str(e.get("datetime") or "")
            try:
                after = round((_dt.fromisoformat(when[:16] if len(when) >= 16 else when[:10])
                               - _dt.fromisoformat(sent[:16] if len(sent) >= 16 else sent[:10])).total_seconds() / 86400, 1)
            except ValueError:
                after = None
            decline = {"date": when[:10], "after_days": after,
                       "reason": _split_decline_text(e.get("text", "")) if i >= 0 else "",
                       "pic": e.get("pic", "") if i >= 0 else ""}
        sent_rows.append({
            "vrfq_id": x.id, "rfq_id": r.id,
            "project_no": proj_no.get(r.id, ""), "title": r.project_title or "",
            "customer": cust_names.get(r.customer_id, ""),
            "vrfq_no": x.kmaris_rfq_no or "",
            "sent": sent[:10], "days": _days_since(sent, today),
            "to": x.sent_to_email or "",
            "items_n": n, "items": preview,
            "quotes": qrows,
            "declined": declined,
            "decline": decline,
            "ordered": r.id in po_rfqs,
            "stage": stage, "status": _status_label(stage, r.work_type),
            "deal_lost": r.status == RFQStatus.LOST,
        })

    asked = len(sent_rows)
    replied = sum(1 for x in sent_rows if x["quotes"])
    waits = [x["quotes"][0]["reply_days"] for x in sent_rows if x["quotes"] and x["quotes"][0]["reply_days"] is not None]
    out = {
        "info": _contacts(rows),
        "makers": _uniq(m.name for m in s.query(Maker).filter(Maker.id.in_(
            {int(m) for v in rows for m in (v.maker_ids or []) if str(m).isdigit()}
            | {v.maker_id for v in rows if getattr(v, "maker_id", None)} or {0})).all()),
        "rfqs": sent_rows,
        "stats": {"asked": asked, "replied": replied,
                  "waiting": sum(1 for x in sent_rows if not x["quotes"] and not x["declined"]),
                  "declined": sum(1 for x in sent_rows if x["declined"]),
                  "avg_reply_days": round(sum(waits) / len(waits), 1) if waits else None,
                  "pos": len(pos)},
    }
    if not money:
        return out
    po_value: dict = {}
    po_rows = []
    for p in sorted(pos, key=lambda p: p.date or "", reverse=True):
        amt = round(_total_amount(p.items or []), 2)
        _add(po_value, p.currency, amt)
        rid = order_rfq.get(p.order_id)
        po_rows.append({"po_id": p.id, "po_no": p.po_no or "", "date": p.date or "",
                        "currency": (p.currency or "KRW").upper(), "amount": amt,
                        "rfq_id": rid or 0, "project_no": proj_no.get(rid, "") if rid else ""})
    payable: dict = {}
    open_ap = []
    for a in s.query(APRecord).filter(APRecord.vendor_id.in_(ids)).all():
        bal = round((a.invoice_amount or 0) - (a.paid_amount or 0), 2)
        if bal > 0.01:
            _add(payable, a.currency, bal)
            open_ap.append({"ap_id": a.id, "bill_no": a.bill_no or "", "currency": (a.currency or "KRW").upper(),
                            "outstanding": bal, "due": a.due_date or ""})
    out["money"] = {"po_value": po_value, "pos": po_rows, "payable": payable, "open_ap": open_ap}
    return out


def _maker_summary(s, key, user, today, money):
    makers = [m for m in s.query(Maker).all() if _ckey(m.name) == key]
    if not makers:
        raise HTTPException(status_code=404, detail="Maker not found")
    mids = {m.id for m in makers}
    mk = _mkey(makers[0].name)
    matcher = _MakerMatcher({mk: makers[0].name})

    vendors: dict[str, dict] = {}
    for v in s.query(Vendor).all():
        caps = {int(x) for x in (v.maker_ids or []) if str(x).isdigit()}
        if getattr(v, "maker_id", None):
            caps.add(v.maker_id)
        if caps & mids:
            k = _ckey(v.name)
            vendors.setdefault(k, {"name": " ".join((v.name or "").split()),
                                   "country": v.country or "", "key": k})

    proj_no = _project_no_map(s)
    cust_names = {c.id: c.name for c in s.query(Customer.id, Customer.name).all()}
    vessel_names = {v.id: v.name for v in s.query(Vessel.id, Vessel.name).all()}
    rfqs = []
    for r in _apply_owner_filter(s.query(RFQ).order_by(RFQ.id.desc()), RFQ, user, 0, None).all():
        hit = any(matcher.match(m) for _, m in _item_makers(r.items))
        if not hit and len(mk) >= 3:
            hit = mk in _mkey(r.project_title or "")
        if hit:
            rfqs.append(r)
    return {
        "info": _contacts(makers),
        "vendors": sorted(vendors.values(), key=lambda v: v["name"].lower()),
        "projects": _project_rows(s, rfqs, proj_no, cust_names, vessel_names, today, money),
    }


@app.get("/api/admin/partners/summary", dependencies=[Depends(require_token)])
@cached_aggregate()
def partner_summary(kind: str, name: str, user: dict = Depends(get_current_user)):
    """회사 한 곳의 한눈 요약. kind = customer | vendor | maker, name = 회사 이름."""
    key = _ckey(name)
    if not key:
        raise HTTPException(status_code=400, detail="name is required")
    role = user.get("role", "")
    money = _can(role, "ar", "view") or _can(role, "finance", "view")
    today = _today()
    s = get_session()
    try:
        fn = {"customer": _customer_summary, "vendor": _vendor_summary, "maker": _maker_summary}.get(kind)
        if fn is None:
            raise HTTPException(status_code=400, detail="kind must be customer, vendor or maker")
        out = fn(s, key, user, today, money)
        out.update({"kind": kind, "today": today, "money_visible": money})
        return out
    finally:
        s.close()


def search_partners(s, tokens: list[str], limit: int = 6) -> list[dict]:
    """전역 검색용 — 이름(또는 대표 이메일)에 검색어가 모두 든 회사. 회사 단위로 한 번씩."""
    out: list[dict] = []
    for kind, model in (("customer", Customer), ("vendor", Vendor), ("maker", Maker)):
        seen: dict[str, dict] = {}
        for row in s.query(model.name, model.email, model.country).all():
            name = " ".join((row.name or "").split())
            blob = f"{name} {row.email or ''}".lower()
            if not name or not all(t in blob for t in tokens):
                continue
            k = _ckey(name)
            hit = seen.setdefault(k, {"kind": kind, "name": name, "country": "", "records": 0})
            hit["records"] += 1
            hit["country"] = hit["country"] or (row.country or "")
        # 이름이 검색어로 시작하는 것을 앞에.
        ranked = sorted(seen.values(), key=lambda h: (not h["name"].lower().startswith(tokens[0]), h["name"].lower()))
        out += ranked[:limit]
    return out
