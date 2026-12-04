"""K-Maris TMS — dashboard routes (split from admin_api.py; behavior unchanged)."""
from __future__ import annotations

from sqlalchemy.orm import defer

from _core import (
    live_quotations,
    live_vquotes,
    quote_sent_iso,
    rfq_round_at,
    rfq_round_no,
    rfq_round_starts,
    round_of,
    ItemMaster,
    ItemCategory,
    ARRecord,
    ARStatus,
    CommercialInvoice,
    DealLineAward,
    TaxInvoiceData,
    Customer,
    Depends,
    FollowUpLevel,
    INTERNAL_STEPS,
    ORDER_STEPS,
    Order,
    OrderStatus,
    PurchaseOrder,
    Quotation,
    QuotationStatus,
    RFQ,
    RFQStatus,
    RFQ_STEPS,
    usd_krw_rate,
    User,
    Vendor,
    VendorQuote,
    VendorRFQ,
    Vessel,
    _apply_owner_filter,
    _coerce_work_type,
    _cur2,
    _dual_money,
    _enum_val,
    _first_rfq_iso,
    _fmt_received,
    _items_cost_total,
    is_option_row,
    cheapest_vendor_quote,
    day_base_rate,
    index_doc_by_line,
    line_id_of,
    _kst,
    _month_key,
    _order_for_rfq,
    _ar_outstanding,
    _orders_for_rfq,
    _pipeline_stage,
    _pipeline_focus,
    _project_no_map,
    _quotation_total,
    _rfq_for_order,
    _rfq_no_disp,
    _search_href,
    _stage_auto_times,
    _deal_done,
    _next_action,
    _last_activity_iso,
    _days_since_iso,
    steps_for,
    _status_label,
    _total_amount, _order_total, _po_total,
    _vrfq_sent_iso,
    _vquote_recv_iso,
    app,
    cached_aggregate,
    date,
    datetime,
    get_current_user,
    get_session,
    manual_stage_dates,
    order_tracking_step,
    require_token,
    rfq_tracking_step,
    timedelta,
    timezone,
)

# 통계 그래프의 가로축은 올해 1~12월 고정이다(아래 month_labels). 예전에는
# STATS_START_YM(2026-05)부터 이번 달까지만 축에 올렸는데, 달이 바뀔 때마다 축
# 길이가 달라져 그래프끼리·달끼리 비교가 어려웠다.



def _vendor_quote_lines(vqs, qtns, vendor_of) -> list[dict]:
    """여러 곳에서 견적을 받은 딜 — 곳마다 한 줄로 매입·매출·마진을 따로 세운다.

    목록의 매입 칸은 받은 견적 중 **가장 싼 것 하나**다(cheapest_vendor_quote). 합치지
    않는 것은 옳지만, 그 바람에 두 곳에서 받은 딜도 숫자가 하나로 접혀 "얼마 차이로
    이 곳을 골랐나"는 딜을 열어야만 알 수 있었다 — 값이 다를 것이 뻔한데 목록에서
    견줄 수가 없었다.

    매출은 고객 견적이 원가로 삼은 벤더 견적(Quotation.vendor_quote_id)으로 잇는다.
    어디에도 잇지 않은 고객 견적(수동 입력)은 그 딜의 매입이 된 견적, 곧 가장 싼 줄에
    얹는다 — 지금 목록에 찍히는 마진이 바로 그 조합(총매출 − 최저 매입)으로 나온 값이라,
    그 줄에 얹어야 목록의 숫자와 한 말이 된다.

    돌려주는 줄이 둘 미만이면 빈 목록 — 견줄 것이 없으면 지금까지처럼 한 줄로 적는다.
    """
    priced: list[tuple] = []
    for vq in vqs or []:
        cur = (getattr(vq, "currency", None) or "USD").upper()
        total = _items_cost_total(getattr(vq, "items", None))
        if not total:
            continue   # 값이 안 적힌 견적은 견줄 수가 없다(가장 싼 것을 고를 때도 뺀다)
        priced.append((vq, cur, total, (total / usd_krw_rate()) if cur == "KRW" else total))
    if len(priced) < 2:
        return []

    cheapest_id = min(priced, key=lambda t: t[3])[0].id
    ids = {t[0].id for t in priced}
    by_quote: dict[int, list] = {}
    for q in qtns or []:
        vid = getattr(q, "vendor_quote_id", None)
        by_quote.setdefault(vid if vid in ids else cheapest_id, []).append(q)

    lines: list[dict] = []
    for vq, cur, total, usd in sorted(priced, key=lambda t: t[3]):
        line = {
            "vendor": vendor_of.get(vq.vendor_rfq_id, "—"),
            "quote_no": getattr(vq, "vendor_quote_no", None) or "",
            "purchase": _dual_money(total, cur),
            "sales": "", "margin": "", "margin_pct": None,
            # 가장 싼 줄 — 딜의 매입(purchase_total)과 마진이 이 줄에서 나온 값이다.
            # 어느 줄이 그것인지 프런트가 표시할 수 있게 함께 보낸다.
            "lowest": vq.id == cheapest_id,
        }
        qs = by_quote.get(vq.id) or []
        if qs:
            s_cur = (getattr(qs[0], "currency", None) or "USD").upper()
            s_usd = 0.0
            for q in qs:
                qc = (getattr(q, "currency", None) or "USD").upper()
                t = _quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0)
                s_usd += (t / usd_krw_rate()) if qc == "KRW" else t
            m_usd = s_usd - usd
            line["sales"] = _dual_money(s_usd * usd_krw_rate() if s_cur == "KRW" else s_usd, s_cur)
            line["margin"] = _dual_money(m_usd * usd_krw_rate() if s_cur == "KRW" else m_usd, s_cur)
            line["margin_pct"] = round(m_usd / s_usd * 100, 1) if s_usd else None
        lines.append(line)
    return lines


def _line_cost(it) -> float | None:
    """벤더 견적 줄의 단가. 값이 없으면 None(물어는 봤는데 값이 안 온 줄)."""
    if not isinstance(it, dict):
        return None
    for k in ("cost_price", "unit_price"):
        v = it.get(k)
        if v not in (None, ""):
            try:
                return float(v)
            except (TypeError, ValueError):
                return None
    try:
        amt, qty = it.get("amount"), float(it.get("qty") or 0)
        return float(amt) / qty if amt not in (None, "") and qty else None
    except (TypeError, ValueError, ZeroDivisionError):
        return None


def _line_sales(it) -> float | None:
    """고객 견적 줄의 판매 금액. 문서에서 뺀 줄은 None."""
    if not isinstance(it, dict) or it.get("excluded"):
        return None
    try:
        if it.get("amount") not in (None, ""):
            return float(it["amount"])
        if it.get("unit_price") not in (None, ""):
            return float(it["unit_price"]) * float(it.get("qty") or 1)
    except (TypeError, ValueError):
        return None
    return None


def _dual_at(value: float, cur: str, usd_krw: float) -> str:
    """이중통화 문자열 — _dual_money 와 같은 꼴이되 환율을 받는다. 목록의 품목별 금액은
    그 딜의 견적 환율(FX)로 환산해야 편집기에 보이는 숫자와 같아진다. 고정환율
    (USD_KRW_RATE)로 바꾸면 KRW 1,300,000 이 USD 842 가 된다(견적 FX 1,300 이면 1,000)."""
    cur = (cur or "USD").upper()
    v = float(value or 0)
    if cur == "KRW":
        return f"KRW {v:,.0f} USD {v / usd_krw:,.0f}"
    if cur == "USD":
        return f"USD {v:,.0f} KRW {round(v * usd_krw):,}"
    return f"{cur} {v:,.0f}"


def _alt_note(desc: str, base_desc: str) -> str:
    """대안 줄을 가르는 말 — RFQ 품명과 겹치는 앞부분을 떼고 남은 것("(Low only)").
    목록 칸이 좁아 품명 전체를 적으면 정작 다른 끝부분이 말줄임으로 잘린다."""
    d = " ".join((desc or "").split())
    bd = " ".join((base_desc or "").split())
    n = 0
    while n < min(len(d), len(bd)) and d[n].upper() == bd[n].upper():
        n += 1
    rest = d[n:].strip(" ,-:·")
    return rest if rest and n >= 8 else d


def _item_quote_lines(base_items, vrfqs, vqs, qtns, vendor_of) -> dict | None:
    """품목(1단계 RFQ 줄) 순서대로 — 품목마다 받은 견적과 판매가.

    업체별 견적서 총액을 나란히 세우던 예전 목록(_vendor_quote_lines)은 업체마다 **다른
    품목**을 견적한 딜에서 뜻을 잃었다: 커플링 한 줄만 견적한 곳이 '가장 싼 곳'이 되고,
    마진은 그 한 줄 값으로 딜 전체 매출을 나눠 97.9% 가 찍혔다. 견줄 것은 같은 품목의
    값끼리다.

    매입은 벤더 단가 × **RFQ 수량**(업체가 다른 수량으로 답해도 같은 자로 잰다). 마진은
    그 품목의 판매가(고객 견적 줄)에 그 원가를 대 본 값. 딜 합계는 고객 견적에 들어간
    품목만, 품목마다 원가 출처 견적(없으면 최저가)을 더한다.

    환율: USD↔KRW 는 **그 판매가를 낸 고객 견적의 FX**(없으면 딜의 다른 견적 → 벤더 견적
    FX → 고정환율). 편집기가 그 FX 로 단가를 냈으니 목록도 같은 자로 재야 마진이 같게
    나온다. 그 밖(EUR 등)은 견적 받은 날의 고시 — 못 받으면 그 줄의 마진은 비운다.

    한 견적서가 한 품목에 줄을 여럿 주면(대안: Low+High / Low only) 모두 세우고, 원가
    출처는 고객 견적 줄의 원가와 단가가 맞는 쪽이다.
    """
    base = [it for it in (base_items or []) if isinstance(it, dict) and not is_option_row(it)]
    if not base:
        return None
    keys = [line_id_of(b) or f"#{i + 1}" for i, b in enumerate(base)]

    def _fx(obj) -> float | None:
        try:
            v = float(getattr(obj, "fx_rate", None) or 0)
        except (TypeError, ValueError):
            return None
        return v if v > 0 else None

    deal_fx = next((r for r in (_fx(q) for q in (qtns or [])) if r), None) \
        or next((r for r in (_fx(q) for q in (vqs or [])) if r), None) \
        or usd_krw_rate()

    def krw_per(cur: str, day: str, usd_krw: float) -> float | None:
        cur = (cur or "USD").upper()
        if cur == "KRW":
            return 1.0
        if cur == "USD":
            return usd_krw
        rate, used = day_base_rate((day or "")[:10] or date.today().isoformat(), cur)
        return rate if used else None

    # 물어본 곳: 줄별로 몇 곳에 물었나(견적 없음 표시용).
    asked: dict[str, int] = {}
    for vr in vrfqs or []:
        for k in index_doc_by_line(base, vr.items or []):
            asked[k] = asked.get(k, 0) + 1

    # 받은 견적: 줄 → [offer]. 같은 업체의 견적이 두 장이어도 둘 다 — 사양·조건이 다른
    # 두 번째 견적일 수 있어서다(DESMI 두 건). 갱신본이라 앞 것을 버릴 거면 앞 것을 지운다.
    offers: dict[str, list[dict]] = {}
    for vq in sorted(vqs or [], key=lambda q: q.id):
        cur = (getattr(vq, "currency", None) or "USD").upper()
        day = getattr(vq, "received_date", None) or ""
        doc = [d for d in (vq.items or []) if isinstance(d, dict) and not is_option_row(d)]
        mapped = index_doc_by_line(base, doc)
        for k, first in mapped.items():
            # 짝지어진 줄 + 같은 이름(lid)을 단 나머지 줄 = 이 견적서가 이 품목에 준 대안들.
            lines = [first] + [d for d in doc if d is not first and line_id_of(d) and line_id_of(d) == k]
            for d in lines:
                cost = _line_cost(d)
                if cost is None or cost <= 0:
                    continue
                offers.setdefault(k, []).append({
                    "vq": vq, "cost": cost, "cur": cur, "day": day,
                    "desc": (d.get("description") or "").strip(), "alt": len(lines) > 1,
                })

    # 판매: 줄 → (금액, 통화, 그 견적의 FX, 원가 출처 offer). 고객 견적은 최신부터.
    sales: dict[str, tuple] = {}
    for q in qtns or []:
        qcur = (getattr(q, "currency", None) or "USD").upper()
        q_fx = _fx(q) or deal_fx
        for k, it in index_doc_by_line(base, q.items or []).items():
            if k in sales:
                continue
            amt = _line_sales(it)
            if not amt:
                continue   # 뺀 줄·0원 줄은 판 품목이 아니다
            cands = offers.get(k, [])
            # 원가 출처: 줄에 적힌 견적 → 문서에 고른 견적(그 견적이 이 품목을 냈을 때만) →
            # 없으면 전부. 그중 견적 줄의 원가(벤더 통화 src_cost, 없으면 cost_price)와 단가가
            # 같은 것 — 한 견적서의 대안 둘 중 어느 쪽을 팔았는지가 여기서 갈린다.
            pool = [o for o in cands if o["vq"].id == it.get("src_vq_id")] \
                or [o for o in cands if o["vq"].id == getattr(q, "vendor_quote_id", None)]
            try:
                c = float(it.get("src_cost") or it.get("cost_price") or 0)
            except (TypeError, ValueError):
                c = 0.0
            src = next((o for o in (pool or cands) if c and abs(o["cost"] - c) < 0.005), None)
            if src is None and len(pool) >= 1:
                src = pool[0]
            sales[k] = (amt, qcur, q_fx, src)

    def money_in(v_krw: float, cur: str, usd_krw: float) -> str:
        cur = (cur or "USD").upper()
        if cur == "KRW":
            return _dual_at(v_krw, "KRW", usd_krw)
        return _dual_at(v_krw / usd_krw, "USD", usd_krw)

    items_out = []
    tot_pur_krw = tot_sales_krw = 0.0
    tot_ok = True
    sales_cur = None
    for i, (b, k) in enumerate(zip(base, keys)):
        try:
            qty = float(b.get("qty") or 1)
        except (TypeError, ValueError):
            qty = 1.0
        sale = sales.get(k)
        fx = sale[2] if sale else deal_fx
        s_krw = None
        if sale:
            sales_cur = sales_cur or sale[1]
            s_rate = krw_per(sale[1], "", fx)
            s_krw = sale[0] * s_rate if s_rate else None
        quotes = []
        for o in offers.get(k, []):
            rate = krw_per(o["cur"], o["day"], fx)
            pur = o["cost"] * qty
            pur_krw = pur * rate if rate else None
            m = None
            if s_krw and pur_krw is not None:
                m_krw = s_krw - pur_krw
                m = (m_krw, round(m_krw / s_krw * 100, 1))
            quotes.append({"o": o, "pur": pur, "pur_krw": pur_krw, "m": m})
        # 한 업체가 이 품목에 줄을 여럿 줬나(견적서 둘 · 대안) — 그러면 줄마다 무엇인지 적는다.
        multi: dict[int, int] = {}
        for x in quotes:
            multi[x["o"]["vq"].vendor_rfq_id] = multi.get(x["o"]["vq"].vendor_rfq_id, 0) + 1
        priced = [x for x in quotes if x["pur_krw"] is not None]
        low = min(priced, key=lambda x: x["pur_krw"]) if len(priced) >= 2 else None
        # 환율을 못 받아 원화로 못 바꿨어도 통화가 모두 같으면 값끼리 견줄 수 있다.
        if low is None and len(quotes) >= 2 and len({x["o"]["cur"] for x in quotes}) == 1:
            low = min(quotes, key=lambda x: x["pur"])
        src = sale[3] if sale else None
        chosen = next((x for x in quotes if x["o"] is src), None) \
            or (min(priced, key=lambda x: x["pur_krw"]) if priced else None)
        if s_krw is not None:
            tot_sales_krw += s_krw
            if chosen and chosen["pur_krw"] is not None:
                tot_pur_krw += chosen["pur_krw"]
            else:
                tot_ok = False   # 판 품목인데 원가를 모른다 — 합계 마진을 세우지 않는다

        items_out.append({
            "no": i + 1,
            "lid": k,
            "part_no": b.get("part_no") or "",
            "description": (b.get("description") or "").strip(),
            "qty": qty,
            "unit": b.get("unit") or "",
            "asked": asked.get(k, 0),
            "sales": _dual_at(sale[0], sale[1], fx) if sale else "",
            "quotes": [{
                "vendor": vendor_of.get(x["o"]["vq"].vendor_rfq_id, "—"),
                "quote_no": getattr(x["o"]["vq"], "vendor_quote_no", None) or "",
                # 대안이 여럿인 견적서면 어느 줄인지 — 품명(벤더가 적은 그대로)으로 가른다.
                "note": _alt_note(x["o"]["desc"], b.get("description") or "")
                if (x["o"]["alt"] or multi.get(x["o"]["vq"].vendor_rfq_id, 0) > 1) else "",
                "purchase": _dual_at(x["pur"], x["o"]["cur"], fx),
                "margin": money_in(x["m"][0], sale[1], fx) if (x["m"] and sale) else "",
                "margin_pct": x["m"][1] if x["m"] else None,
                "src": x["o"] is src,
                "lowest": x is low,
            } for x in sorted(quotes, key=lambda x: (
                0 if x["o"] is src else 1,
                x["pur_krw"] if x["pur_krw"] is not None else float("inf")))],
        })

    total = None
    if tot_sales_krw:
        cur = sales_cur or "USD"
        conv = lambda v: money_in(v, cur, deal_fx)   # noqa: E731
        total = {
            "purchase": conv(tot_pur_krw) if tot_ok else "",
            "sales": conv(tot_sales_krw),
            "margin": conv(tot_sales_krw - tot_pur_krw) if tot_ok else "",
            "margin_pct": round((tot_sales_krw - tot_pur_krw) / tot_sales_krw * 100, 1)
            if tot_ok else None,
            "fx": deal_fx,
        }
    return {"items": items_out, "total": total, "fx": deal_fx}


@app.get("/api/admin/pipeline", dependencies=[Depends(require_token)])
@cached_aggregate()
def pipeline_overview(customer_id: int | None = None, work_type: str | None = None,
                      mine: int = 0, assignee: int | None = None,
                      user: dict = Depends(get_current_user)):
    """거래(RFQ) 1건 = 1행으로, RFQ→Quote(1~4)와 Order→Vendor PO(5~6) 체인을 한 번에
    합친 통합 파이프라인. 진행현황(내부확인용)이 RFQ표·PO표를 대체하는 단일 목록으로 쓴다."""
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        _vendors = s.query(Vendor).all()
        vendor_names = {v.id: v.name for v in _vendors}
        vendor_contacts = {v.id: (v.contact or "") for v in _vendors}  # 벤더 담당자(활동로그 Person 후보)
        user_names = {u.id: u.username for u in s.query(User).all()}

        # 추가비용의 미수·미지급 — 오더별로 미리 모아 둔다.
        # 추가비용 청구는 단계 판정에서 빠져 있어(_deal_progress) 딜이 '수금 완료'로 남는데,
        # 그 채로 목록에 아무 표시가 없으면 끝난 딜 안에 받을 돈이 조용히 숨는다.
        extra_ar: dict[int, float] = {}
        for a in s.query(ARRecord).filter(ARRecord.kind == "extra").all():
            v = _ar_outstanding(a)
            if v > 0:
                cur = (a.currency or "USD").upper()
                extra_ar[a.order_id] = extra_ar.get(a.order_id, 0.0) + (
                    v / usd_krw_rate() if cur == "KRW" else v)

        q = s.query(RFQ).order_by(RFQ.id.desc())
        if customer_id:
            q = q.filter(RFQ.customer_id == customer_id)
        wt = _coerce_work_type(work_type)
        if wt is not None:
            q = q.filter(RFQ.work_type == wt)
        q = _apply_owner_filter(q, RFQ, user, mine, assignee)
        rfqs = q.all()

        rows = []
        today_iso = (datetime.utcnow() + timedelta(hours=9)).date().isoformat()  # KST
        for r in rfqs:
            # 딜의 자리와 그 자리를 정한 오더(_pipeline_focus) — 오더가 여러 건이면 가장 뒤처진
            # 미완료 오더, 다 끝났는데 열린 견적 줄이 남으면 4단계.
            _focus = _pipeline_focus(s, r)
            stage = _focus["stage"]

            # 2) Vendor RFQ 발신
            vrfqs = (s.query(VendorRFQ).filter_by(rfq_id=r.id)
                     .order_by(VendorRFQ.id.desc()).all())
            if vrfqs:
                _vnames = []
                for x in vrfqs:
                    nm = vendor_names.get(x.vendor_id, "—")
                    if nm not in _vnames:
                        _vnames.append(nm)
                # 복수 벤더는 모두 줄바꿈으로 기재(프런트 white-space:pre-line).
                vrfq_vendors = "\n".join(_vnames)
                vrfq_at = _fmt_received(_vrfq_sent_iso(vrfqs[0]))
            else:
                vrfq_vendors, vrfq_at = "", ""

            # 3) Vendor Quot. 수신
            vrfq_ids = [x.id for x in vrfqs]
            vqs = (s.query(VendorQuote)
                   .filter(VendorQuote.vendor_rfq_id.in_(vrfq_ids))
                   .order_by(VendorQuote.id.desc()).all() if vrfq_ids else [])
            if vqs:
                vq0 = vqs[0]
                _vq_no = getattr(vq0, "vendor_quote_no", None) or "—"
                vquote_no = str(_vq_no) + (f"  (외 {len(vqs) - 1}건)" if len(vqs) > 1 else "")
                vquote_at = _kst(vq0.created_at)
                # 매입(견적) 금액은 받은 견적 중 가장 싼 것. 합산하지 않는다 —
                # 같은 품목을 여러 벤더에 물은 경쟁 견적이라 더하면 원가가 부푼다.
                vendor_usd, vendor_amount = cheapest_vendor_quote(live_vquotes(r, vqs, vrfqs))
            else:
                vquote_no, vquote_at, vendor_amount = "", "", ""
                vendor_usd = None

            # RFQ 보낸 벤더별 견적 수신 여부 — 프로젝트 정보 Vendor 필드에서 발송 벤더를
            # 모두 노출하되, 견적 미수신 벤더는 프런트에서 취소선으로 표시한다.
            _quoted_vrfq_ids = {vq.vendor_rfq_id for vq in vqs}
            rfq_vendors_status: list[dict] = []
            _seen_v: dict[str, dict] = {}
            for x in vrfqs:
                nm = vendor_names.get(x.vendor_id, "—")
                q = x.id in _quoted_vrfq_ids
                dec = (x.status or "") == "견적 불가"   # 수동 '견적 불가' 표시(취소선)
                # 언제 물어봤는가 — 같은 벤더에 여러 번 보냈으면 가장 나중 것.
                # 딜이 견적을 낸 뒤에 보낸 RFQ 는 지난 라운드의 낙오가 아니라 새 라운드다
                # (공급사가 공급을 거절해 다시 소싱하는 경우). 프런트가 이 날짜로 가른다.
                sent = _vrfq_sent_iso(x) or ""
                if nm in _seen_v:
                    if q:
                        _seen_v[nm]["quoted"] = True
                    if dec:
                        _seen_v[nm]["declined"] = True
                    if sent > (_seen_v[nm].get("sent_at") or ""):
                        _seen_v[nm]["sent_at"] = sent
                else:
                    e = {"name": nm, "quoted": q, "declined": dec, "sent_at": sent,
                         "contact": vendor_contacts.get(x.vendor_id, "")}
                    _seen_v[nm] = e
                    rfq_vendors_status.append(e)

            # RFQ 발송 이력 — 벤더 RFQ 1건 = 발송 1건(중복제거 없음). 같은 벤더에 여러 번
            # 보냈거나 여러 벤더에 보냈어도 각각 별도 이벤트로 남겨 업무일지에서 한 행씩 표시한다.
            # 발신 일시 오름차순(먼저 보낸 것부터).
            rfq_sends = sorted(
                ({"id": x.id, "vendor": vendor_names.get(x.vendor_id, "—"), "sent_at": _vrfq_sent_iso(x)}
                 for x in vrfqs),
                key=lambda e: e["sent_at"] or "",
            )

            # 견적 수신 이력 — 벤더 견적 1건 = 수신 1건. "어느 벤더에서 실제로 견적을 받았나"는
            # 이 목록만이 근거다(RFQ 를 보낸 벤더 전체가 아니라). 업무일지·개요의 3단계
            # 활동을 수신 1건씩 별도 행으로 표시한다. 수신 일시 오름차순.
            _vrfq_vendor = {x.id: vendor_names.get(x.vendor_id, "—") for x in vrfqs}
            quote_receipts = sorted(
                ({"id": vq.id,
                  "vendor": _vrfq_vendor.get(vq.vendor_rfq_id, "—"),
                  "received_at": _vquote_recv_iso(vq),
                  "quote_no": getattr(vq, "vendor_quote_no", None) or ""}
                 for vq in vqs),
                key=lambda e: e["received_at"] or "",
            )

            # 4) Customer Quot. 발신
            qtns = (s.query(Quotation).filter_by(rfq_id=r.id)
                    .order_by(Quotation.id.desc()).all())
            if qtns:
                qtn = qtns[0]
                cquote_no, cquote_at = qtn.qtn_no, _kst(qtn.created_at)
                # 매출(견적) 금액은 발행한 모든 고객 견적을 합산한다(견적이 여러 건이면
                # 각 견적이 서로 다른 품목을 담당 → 전체 매출). 통화 혼재 시 USD 환산 합산
                # 후 대표(최신) 견적 통화로 표기.
                # 합산 단위는 품목 합이 아니라 할인까지 끝난 최종 금액(_quotation_total)이다
                # — 고객에게 나간 값이 그것이고, 목록의 마진율도 그 값으로 나와야 한다.
                _c_disp = (qtn.currency or "USD").upper()
                _customer_usd_sum = 0.0
                # 재요청 RFQ 로 다시 낸 견적은 앞 견적을 갈음한다 — 새 견적만 더한다.
                for _q in live_quotations(r, qtns):
                    _qc = (getattr(_q, "currency", None) or "USD").upper()
                    _qt = _quotation_total(_q.items or [], getattr(_q, "discount_pct", 0) or 0)
                    _customer_usd_sum += (_qt / usd_krw_rate()) if _qc == "KRW" else _qt
                customer_usd = _customer_usd_sum
                customer_amount = (
                    _dual_money(_customer_usd_sum * usd_krw_rate(), "KRW")
                    if _c_disp == "KRW"
                    else _dual_money(_customer_usd_sum, "USD")
                )
            else:
                qtn = None
                cquote_no, cquote_at, customer_amount = "", "", ""
                customer_usd = None

            # 5) Customer P/O 수신 · 6) Vendor P/O 발신 — 대표 오더는 딜의 자리를 정한 오더.
            o = _focus["order"] or _order_for_rfq(s, r.id)
            vpos = (s.query(PurchaseOrder).filter_by(order_id=o.id)
                    .order_by(PurchaseOrder.id.desc()).all()) if o else []
            if vpos:
                vp0 = vpos[0]
                vendor_po_no = (vp0.po_no or "—") + (f"  (외 {len(vpos) - 1}건)" if len(vpos) > 1 else "")
                # 발주서가 복수 벤더로 나간 경우 모두 줄바꿈으로 기재.
                _po_vnames: list[str] = []
                for vp in vpos:
                    nm = vendor_names.get(vp.vendor_id, "—")
                    if nm not in _po_vnames:
                        _po_vnames.append(nm)
                vendor_po_vendor = "\n".join(_po_vnames)
                vendor_po_email = vp0.sent_to_email or "—"
                vendor_po_at = _kst(vp0.created_at)
            else:
                vendor_po_no = vendor_po_vendor = vendor_po_email = vendor_po_at = ""

            # 카드 금액(딜 총액): 한 프로젝트에 고객 P/O(오더)가 여러 건이면 모두 합산한다.
            # 통화가 섞이면 USD 로 환산해 합산 후, 대표(첫) 오더 통화로 표기.
            orders_all = _orders_for_rfq(s, r.id)
            if orders_all:
                disp_cur = (getattr(orders_all[0], "currency", None) or "USD").upper()
                total_usd = 0.0
                for oo in orders_all:
                    t = _order_total(oo)
                    oc = (getattr(oo, "currency", None) or "USD").upper()
                    total_usd += (t / usd_krw_rate()) if oc == "KRW" else t
                order_amount = (
                    _dual_money(total_usd * usd_krw_rate(), "KRW")
                    if disp_cur == "KRW"
                    else _dual_money(total_usd, "USD")
                )
            else:
                order_amount = ""
            # 추가비용 잔액(USD 환산) — 0 이면 프런트가 배지를 그리지 않는다.
            _eo_ar = round(sum(extra_ar.get(oo.id, 0.0) for oo in orders_all), 2)

            # ── 프로젝트 정보(사이드바) 집계 ─────────────────────────────────────
            # 한 프로젝트에 고객 P/O(오더)가 여러 건이면 선박·고객 PO No.는 목록으로,
            # 매출(수주)·매입(발주)·마진은 전체 오더를 합산해 표기한다. 통화가 섞이면
            # USD 로 환산해 합산한 뒤 대표(첫 오더) 통화로 표기.
            _vessels: list[str] = []
            _po_nos: list[str] = []
            _sales_usd = 0.0
            _purchase_usd = 0.0
            _purchase_cur = ""   # 발주서 통화 — 매입액은 고객 오더가 아니라 이 통화로 적는다
            _has_po = False
            for oo in orders_all:
                _ovid = oo.vessel_id or r.vessel_id
                _vn = vessel_names.get(_ovid, "") if _ovid else ""
                if _vn and _vn not in _vessels:
                    _vessels.append(_vn)
                if oo.po_no and oo.po_no not in _po_nos:
                    _po_nos.append(oo.po_no)
                _oc = (getattr(oo, "currency", None) or "USD").upper()
                _st = _order_total(oo)
                _sales_usd += (_st / usd_krw_rate()) if _oc == "KRW" else _st
                for _vp in s.query(PurchaseOrder).filter_by(order_id=oo.id).all():
                    _has_po = True
                    _pt = _po_total(_vp) or _items_cost_total(_vp.items or [])
                    _pc = (getattr(_vp, "currency", None) or _oc or "USD").upper()
                    _purchase_usd += (_pt / usd_krw_rate()) if _pc == "KRW" else _pt
                    if not _purchase_cur:
                        _purchase_cur = _pc

            _disp = (getattr(orders_all[0], "currency", None) or "USD").upper() if orders_all \
                else ((qtn.currency or "USD").upper() if qtn else "USD")

            def _money_disp(usd: float) -> str:
                return _dual_money(usd * usd_krw_rate(), "KRW") if _disp == "KRW" else _dual_money(usd, "USD")

            # 매출: 오더 있으면 오더 합산, 없으면 고객 견적. 매입: 발주서 있으면 합산
            # (발주는 실제 매입이라 여러 건이면 더하는 게 맞다), 없으면 가장 싼 벤더 견적.
            # 매입 통화는 발주서의 것을 쓴다 — 고객 오더가 USD 라고 원화 발주를 USD 로
            # 적으면 숫자는 맞는데 통화가 거짓이 된다.
            sales_total = _money_disp(_sales_usd) if orders_all else customer_amount
            purchase_total = (
                (_dual_money(_purchase_usd * usd_krw_rate(), "KRW") if _purchase_cur == "KRW"
                 else _dual_money(_purchase_usd, "USD"))
                if _has_po else vendor_amount
            )

            _s_usd = _sales_usd if orders_all else (customer_usd or 0.0)
            _p_usd = _purchase_usd if _has_po else (vendor_usd or 0.0)
            if (orders_all or customer_usd is not None) and (_has_po or vendor_usd is not None):
                _margin_usd = _s_usd - _p_usd
                margin_amount = _money_disp(_margin_usd)
                margin_pct = round(_margin_usd / _s_usd * 100, 1) if _s_usd else None
            else:
                margin_amount, margin_pct = "", None

            # 여러 곳에서 견적을 받았으면 곳마다 한 줄 — 목록에서 값을 견주려면 접힌
            # 숫자를 펴야 한다. 발주가 나간 뒤에는 세우지 않는다: 그때의 매입은 추정이
            # 아니라 실제로 산 값(P/O)이고, 어디서 살지 고르는 일은 이미 끝났다.
            _lvqs, _lqtns = live_vquotes(r, vqs, vrfqs), live_quotations(r, qtns)
            quote_lines = [] if _has_po else _vendor_quote_lines(_lvqs, _lqtns, _vrfq_vendor)
            # 품목 기준 목록 — 발주 전이고 받은 견적이 있을 때. 품목이 하나뿐이고 견적도
            # 한 곳뿐이면 합계 한 줄과 같은 말이라 세우지 않는다.
            item_quotes = None
            if not _has_po and vqs:
                _base_n = sum(1 for it in (r.items or []) if isinstance(it, dict)
                              and not is_option_row(it))
                if _base_n >= 2 or len(_lvqs) >= 2:
                    item_quotes = _item_quote_lines(r.items, vrfqs, _lvqs, _lqtns, _vrfq_vendor)

            vessels_disp = "\n".join(_vessels)
            customer_po_nos_disp = "\n".join(_po_nos)

            # 품목 요약 — 카드/사이드바에 "(첫 품목) 외 N unit" 형태로 표기하기 위한 첫 품목명.
            # 옵션 구분행은 품목이 아니라 제목이라 세지 않는다(안 그러면 "외 N개"가 부풀고,
            # 옵션 제목이 첫 품목 이름으로 찍힌다).
            _row_items = [it for it in ((o.items if o else None) or r.items or [])
                          if not is_option_row(it)]
            item_count = len(_row_items)
            _it0 = _row_items[0] if _row_items else {}
            first_item = (_it0.get("description") or _it0.get("part_no") or "").strip()

            # 단계 일시·노트 + 다음 액션(P3). stage_auto 는 한 번만 계산해 재사용.
            # 수동 완료 일시는 이 행이 대표로 잡은 고객 P/O(o) 기준 — stage_auto 와 같은 오더.
            _sd = manual_stage_dates(r, o)
            _auto = _stage_auto_times(s, r, o)
            _done = _deal_done(s, r, o)
            if _focus["reopened"]:
                # 오더는 다 끝났고 열린 견적 때문에 4단계에 선 딜 — 막대는 4까지만 켠다(끝난
                # 오더의 진행은 꼬리표 "N order(s) done" 이 말한다).
                _done = {**_done, "done": [1, 2, 3, 4], "prepaid": False}
            _sn = getattr(r, "stage_notes", None) or {}
            _lost = _enum_val(r.status) == RFQStatus.LOST.value
            # 2·3단계의 자동 일시는 최초 발송/수신(min)이라 벤더를 나중에 더 추가한 건이
            # 반영되지 않는다 — 발송·수신 이력 전체를 활동 후보로 함께 넘긴다.
            _events = [e["sent_at"] for e in rfq_sends] + [e["received_at"] for e in quote_receipts]
            _stalled = (
                _days_since_iso(_last_activity_iso(_sd, _auto, _sn, _events), today_iso)
                if (stage < len(INTERNAL_STEPS) and not _lost) else None
            )
            _na = _next_action(stage, steps_for(r.work_type), lost=_lost, stalled_days=_stalled)

            rows.append({
                "rfq_id": r.id,
                "order_id": o.id if o else 0,
                # 식별
                "customer_rfq_no": r.customer_rfq_no or "",
                "kmaris_rfq_no": _rfq_no_disp(r.rfq_no),
                "work_type": _enum_val(r.work_type) if r.work_type else "부품공급",
                "trade_type": (o.trade_type if o else "수출") or "수출",
                "customer": cust_names.get(r.customer_id, "—"),
                "customer_id": r.customer_id or 0,
                "contact_person": getattr(r, "contact_person", None) or "",  # 고객사 담당자(연락 담당)
                "vessel": (vessel_names.get(r.vessel_id) if r.vessel_id else "") or "",
                "vessel_id": r.vessel_id or 0,
                "project_title": getattr(r, "project_title", None) or "",
                "received_at": getattr(r, "received_at", None) or "",
                "first_rfq_at": _first_rfq_iso(r),
                # 재요청 RFQ — 2 이상이면 RFQ 가 다시 온 딜. past_rounds 는 활동 로그용(앞선 RFQ 의
                # 수신·견적 발송일 — 단계 일시는 지금 RFQ 의 것만 담는다).
                "rfq_round": rfq_round_no(r),
                "round_at": rfq_round_at(r) if rfq_round_no(r) > 1 else "",
                "past_rounds": [{
                    "no": i + 1,
                    "received_at": st,
                    "quoted_at": min((quote_sent_iso(_q) for _q in qtns
                                      if _q.status != QuotationStatus.DRAFT
                                      and round_of(r, quote_sent_iso(_q)) == i + 1), default=""),
                } for i, st in enumerate(rfq_round_starts(r)[:-1])],
                "project_no": _project_no_map(s).get(r.id, ""),
                # 담당자(PIC) = created_by 직원. 직접 지정 가능(설정 시 created_by 갱신).
                "assignee": user_names.get(getattr(r, "created_by", None), "") or "",
                "assignee_id": getattr(r, "created_by", None) or 0,
                "item_count": item_count,
                "first_item": first_item,
                "crfq_at": _fmt_received(getattr(r, "received_at", None) or "") or _kst(r.created_at),
                # 1~4 RFQ 체인
                "vrfq_vendors": vrfq_vendors,
                "vrfq_at": vrfq_at,
                "vquote_no": vquote_no,
                "vquote_at": vquote_at,
                "vendor_amount": vendor_amount,
                "cquote_no": cquote_no,
                "cquote_at": cquote_at,
                "customer_amount": customer_amount,
                # 프로젝트 정보(사이드바) 집계 — 오더 여러 건이면 합산/목록.
                "sales_total": sales_total,       # 수주 합산(오더 없으면 견적)
                "purchase_total": purchase_total, # 발주 합산(발주 없으면 벤더 견적)
                # 마진(수주−발주 합산) — 이중통화 문자열 + 마진율(%). 한쪽이라도 없으면 빈 값/None.
                "margin_amount": margin_amount,
                "margin_pct": margin_pct,
                # 벤더 견적마다 한 줄(매입·매출·마진) — 두 곳 이상에서 받았을 때만 채운다.
                "quote_lines": quote_lines,
                # 품목(RFQ 줄) 순서대로 받은 견적·판매가 — 있으면 목록 금액 칸이 이것을 그린다.
                "item_quotes": item_quotes,
                "vessels": vessels_disp,               # 오더별 선박 목록(줄바꿈)
                "customer_po_nos": customer_po_nos_disp, # 고객 P/O No. 목록(줄바꿈)
                # 딜 총액(고객 P/O 여러 건 합산) — PO 이후 단계 카드 금액에 사용.
                "order_amount": order_amount,
                # 추가 청구의 미수(USD 환산). 단계는 이미 완료여도 이 돈은 남아 있다.
                "extra_ar_outstanding": _eo_ar,
                # 5~6 PO 체인
                "customer_po_no": (o.po_no if o else "") or "",
                "customer_po_at": _kst(o.created_at) if o else "",
                "vendor_po_no": vendor_po_no,
                "vendor_po_at": vendor_po_at,
                "vendor": vendor_po_vendor,
                # RFQ 발송 벤더 + 견적 수신여부(미수신은 프런트에서 취소선). 프로젝트 정보용.
                "rfq_vendors": rfq_vendors_status,
                # RFQ 발송 이력(벤더별·발송별) — 업무일지에서 발송 1건씩 별도 행으로 표시.
                "rfq_sends": rfq_sends,
                # 견적 수신 이력(벤더별·견적별) — 3단계 활동을 수신 1건씩 별도 행으로 표시.
                "quote_receipts": quote_receipts,
                "vendor_email": vendor_po_email,
                # 상태 · 단계 일시
                "stage": stage,
                # 견적·P/O 여러 건 딜 — 오더 몇 건 중 몇 건이 끝났나, 열린 견적 줄 때문에 4단계로
                # 돌아온 딜인가(보드 Quote 칸 꼬리표).
                "orders_total": _focus["orders_total"],
                "orders_done": _focus["orders_done"],
                "reopened": _focus["reopened"],
                "open_quote_lines": _focus["open_quote_lines"],
                "open_quote_amount": _focus["open_quote_amount"],
                # 단계별 완료 — stage(순서대로 끝낸 마지막 단계)까지는 모두 완료이고,
                # 선입금 딜에서만 그 뒤로 9~11 이 건너뛰어 붙는다(7·8 은 아직).
                "stage_done": _done["done"],
                "prepaid": _done["prepaid"],
                "money_split": _done.get("money_split"),
                # 7단계를 막고 있는 배송비 일(운송을 우리가 맡은 딜) — 빈 값이면 없음.
                "freight_todo": _done.get("freight_todo") or "",
                "advance_terms": _done["advance_terms"],
                "status": _status_label(stage, r.work_type),
                # 종결(취소/실주) 여부 — 보드에서 진행 컬럼 대신 Cancelled 존으로 분류한다.
                "cancelled": _lost,
                # 종결 사유(코드 + 기타 직접입력). 종결건에서만 채워진다.
                "close_reason": getattr(r, "close_reason", None) or "",
                "close_reason_note": getattr(r, "close_reason_note", None) or "",
                "closed_at": getattr(r, "closed_at", None) or "",
                "stage_dates": _sd,
                "stage_auto": _auto,
                "stage_notes": _sn,
                # 다음 액션(P3) — stage 단일 소스 + 실주/정체 예외
                "next_action": _na["text"],
                "next_level": _na["level"],
            })

        return {"steps": INTERNAL_STEPS, "rows": rows}
    finally:
        s.close()


@app.get("/api/admin/search", dependencies=[Depends(require_token)])
def global_search(q: str = "", limit: int = 40, user: dict = Depends(get_current_user)):
    """전역 통합 검색 — RFQ(프로젝트) 1건을 단위로 식별자·품목·연락처·관련 문서번호까지
    훑어 매칭 결과를 반환한다. 본인 담당 스코프(own)는 파이프라인과 동일하게 강제된다."""
    term = (q or "").strip().lower()
    if len(term) < 2:
        return {"results": [], "partners": [], "query": q}
    tokens = [t for t in term.split() if t]

    s = get_session()
    try:
        # 회사(고객·거래선·메이커) — 이름이 맞으면 결과 맨 위에 서고, 누르면 그 회사 요약 창이 열린다.
        from routers.partner_summary import search_partners
        partners = search_partners(s, tokens)
        cust = {c.id: c for c in s.query(Customer).all()}
        vessels = {v.id: v for v in s.query(Vessel).all()}
        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
        user_names = {u.id: u.username for u in s.query(User).all()}
        proj_map = _project_no_map(s)

        base = s.query(RFQ).order_by(RFQ.id.desc())
        base = _apply_owner_filter(base, RFQ, user, 0, None)
        rfqs = base.all()
        rfq_ids = [r.id for r in rfqs]

        # 관련 문서를 RFQ마다 개별 조회하면(N+1) 스코프가 커질수록 검색이 느려진다.
        # 스코프 내 벤더RFQ·벤더견적·견적·오더·벤더PO를 한 번에 벌크 로드해
        # rfq_id / order_id 기준 맵으로 만들어 이후 메모리에서만 매칭한다.
        vrfq_by_rfq: dict[int, list] = {}
        all_vrfqs = (s.query(VendorRFQ).filter(VendorRFQ.rfq_id.in_(rfq_ids)).all()
                     if rfq_ids else [])
        for x in all_vrfqs:
            vrfq_by_rfq.setdefault(x.rfq_id, []).append(x)
        vrfq_rfq = {x.id: x.rfq_id for x in all_vrfqs}

        vq_by_rfq: dict[int, list] = {}
        vrfq_ids = list(vrfq_rfq)
        all_vqs = (s.query(VendorQuote).filter(VendorQuote.vendor_rfq_id.in_(vrfq_ids)).all()
                   if vrfq_ids else [])
        for vq in all_vqs:
            rid = vrfq_rfq.get(vq.vendor_rfq_id)
            if rid:
                vq_by_rfq.setdefault(rid, []).append(vq)

        qtn_latest_by_rfq: dict[int, Quotation] = {}
        qtn_rfq: dict[int, int] = {}
        all_qtns = (s.query(Quotation).filter(Quotation.rfq_id.in_(rfq_ids))
                    .order_by(Quotation.id.asc()).all() if rfq_ids else [])
        for qt in all_qtns:
            qtn_rfq[qt.id] = qt.rfq_id
            qtn_latest_by_rfq[qt.rfq_id] = qt  # asc 정렬 → 마지막(최고 id)이 최신으로 남는다

        # 오더: 직접 연결(rfq_id) 우선, 없으면 Quotation 경유. (_order_for_rfq 벌크판)
        order_by_rfq: dict[int, Order] = {}
        for o in (s.query(Order).filter(Order.rfq_id.in_(rfq_ids))
                  .order_by(Order.created_at.desc()).all() if rfq_ids else []):
            order_by_rfq.setdefault(o.rfq_id, o)  # created_at desc → 첫 항목이 최신
        all_qtn_ids = list(qtn_rfq)
        for o in (s.query(Order).filter(Order.quotation_id.in_(all_qtn_ids))
                  .order_by(Order.created_at.desc()).all() if all_qtn_ids else []):
            rid = qtn_rfq.get(o.quotation_id)
            if rid and rid not in order_by_rfq:
                order_by_rfq[rid] = o

        po_by_order: dict[int, list] = {}
        order_ids = [o.id for o in order_by_rfq.values()]
        for vp in (s.query(PurchaseOrder).filter(PurchaseOrder.order_id.in_(order_ids)).all()
                   if order_ids else []):
            po_by_order.setdefault(vp.order_id, []).append(vp)

        results = []
        for r in rfqs:
            # 검색 대상 텍스트를 (분류 라벨, 텍스트) 쌍으로 모은다.
            fields: list[tuple[str, str]] = []

            def add(label: str, *vals) -> None:
                for v in vals:
                    if v:
                        fields.append((label, str(v)))

            c = cust.get(r.customer_id)
            ves = vessels.get(r.vessel_id) if r.vessel_id else None
            proj_no = proj_map.get(r.id, "")
            add("Customer RFQ No.", r.customer_rfq_no,
                *[p.get("customer_rfq_no") for p in (r.past_rounds or [])])
            add("K-Maris RFQ No.", _rfq_no_disp(r.rfq_no))
            add("Project No.", proj_no)
            add("Project title", getattr(r, "project_title", None))
            add("Customer", c.name if c else None)
            add("Contact", getattr(c, "contact", None), getattr(c, "email", None))
            add("Vessel", ves.name if ves else None, getattr(ves, "imo", None) if ves else None)
            add("PIC", user_names.get(getattr(r, "created_by", None)))
            add("Notes", getattr(r, "notes", None))
            for it in (r.items or []):
                add("Item", it.get("part_no"), it.get("description"))

            # 관련 문서(벤더 RFQ·벤더 견적·고객 견적·오더·벤더 PO) — 벌크 맵에서 조회.
            for x in vrfq_by_rfq.get(r.id, []):
                add("Vendor", vendor_names.get(x.vendor_id), x.sent_to_email)
            for vq in vq_by_rfq.get(r.id, []):
                add("Vendor quote No.", getattr(vq, "vendor_quote_no", None))
                for it in (vq.items or []):
                    add("Item", it.get("part_no"), it.get("description"))
            qtn = qtn_latest_by_rfq.get(r.id)
            if qtn:
                add("Quotation No.", qtn.qtn_no)
            o = order_by_rfq.get(r.id)
            if o:
                add("Customer PO No.", o.po_no)
                for vp in po_by_order.get(o.id, []):
                    add("Vendor PO No.", vp.po_no)
                    add("Vendor", vendor_names.get(vp.vendor_id))

            blob = "\n".join(t.lower() for _, t in fields)
            if not all(tok in blob for tok in tokens):
                continue

            # 매칭 필드/스니펫 = 첫 토큰을 포함하는 첫 항목.
            primary = tokens[0]
            matched_label, matched_text = "", ""
            for label, text in fields:
                if primary in text.lower():
                    matched_label, matched_text = label, text
                    break

            stage = _pipeline_stage(s, r.id)
            is_service = (_enum_val(r.work_type) if r.work_type else "부품공급") == "서비스"
            results.append({
                "rfq_id": r.id,
                "order_id": o.id if o else 0,
                "project_no": proj_no,
                "customer": c.name if c else "—",
                "vessel": (ves.name if ves else "") or "",
                "project_title": getattr(r, "project_title", None) or "",
                "status": _status_label(stage, r.work_type),
                "stage": stage,
                "matched_label": matched_label,
                "matched_text": matched_text,
                "href": _search_href(stage, r.id, o.id if o else 0, is_service),
            })
            if len(results) >= limit:
                break

        return {"results": results, "partners": partners, "query": q}
    finally:
        s.close()


@app.get("/api/admin/dashboard", dependencies=[Depends(require_token)])
@cached_aggregate()
def dashboard():
    """운영 현황 요약 — 핵심 KPI + 12단계 분포 + 최근 RFQ."""
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        rfqs = s.query(RFQ).all()
        # 이 orders 리스트는 status 카운트(active/pending)에만 쓰인다. 품목(items JSON)은
        # 여기서 접근하지 않으므로(스냅샷의 item_count 는 별도 _order_for_rfq 조회에서 옴)
        # items 를 defer 해 Neon 전송량을 줄인다. (defer 한 컬럼을 이 인스턴스에서 실제로
        # 읽으면 지연 로드가 발생하므로, 미사용이 확실한 쿼리에만 적용한다.)
        orders = s.query(Order).options(defer(Order.items)).all()
        quotes = s.query(Quotation).all()
        ars = s.query(ARRecord).all()

        today_iso = date.today().isoformat()
        soon_iso = (date.today() + timedelta(days=7)).isoformat()
        urgent_cutoff = (date.today() + timedelta(days=3)).isoformat()

        # ── 운영 KPI ──────────────────────────────────────────────────────────
        open_rfq = sum(1 for r in rfqs if r.status in
                       {RFQStatus.RECEIVED, RFQStatus.SOURCING, RFQStatus.QUOTING})
        active_orders = sum(1 for o in orders if o.status in
                            {OrderStatus.RECEIVED, OrderStatus.PO_SENT, OrderStatus.PREPARING,
                             OrderStatus.SHIPPED, OrderStatus.IN_TRANSIT})

        now = datetime.now(timezone.utc)
        monthly_quotes = sum(
            1 for q in quotes
            if q.created_at and q.created_at.year == now.year
            and q.created_at.month == now.month
        )
        # 미수금 — 통화별(USD/KRW)로 분리 집계해 대시보드 통화 토글을 따르게 한다.
        # (예전엔 USD AR 만 합산 + 라벨도 USD 고정이라 KRW 토글에서도 'USD 0' 으로 보였다.)
        ar_out = {"USD": 0.0, "KRW": 0.0}
        for a in ars:
            if a.status in {ARStatus.OUTSTANDING, ARStatus.PARTIAL, ARStatus.OVERDUE}:
                ar_out[_cur2(a.currency)] += (a.invoice_amount or 0) - (a.paid_amount or 0)
        # 통계 탭의 'KRW 환산' 토글이 읽는 버킷 — USD 미수금을 오늘자 매매기준율로 옮겨
        # KRW 미수금과 한 숫자로 더한다(원통화 버킷은 그대로 남는다).
        ar_out["KRWC"] = round(ar_out["KRW"] + ar_out["USD"] * day_base_rate(today_iso, "USD")[0], 2)
        ar_outstanding = ar_out["USD"]   # 하위호환(ar_outstanding_usd)

        urgent = [q for q in quotes
                  if q.status == QuotationStatus.SENT
                  and q.follow_up_level == FollowUpLevel.A
                  and q.valid_until and q.valid_until <= urgent_cutoff]
        overdue = [a for a in ars if a.status == ARStatus.OVERDUE]
        pending_po = sum(1 for o in orders if o.status == OrderStatus.RECEIVED)
        expiring = sum(
            1 for q in quotes
            if q.status in (QuotationStatus.SENT, QuotationStatus.NEGOTIATING)
            and q.valid_until and today_iso <= q.valid_until <= soon_iso
        )

        # ── 영업 성과 KPI ─────────────────────────────────────────────────────
        total_rfq = len(rfqs)
        sent_quote_rfq_ids = {q.rfq_id for q in quotes
                              if q.rfq_id and q.status != QuotationStatus.DRAFT}
        handling_rate = (len(sent_quote_rfq_ids) / total_rfq * 100) if total_rfq else 0.0

        rfq_created = {r.id: r.created_at for r in rfqs}
        _tat = []
        for q in quotes:
            base = rfq_created.get(q.rfq_id) if q.rfq_id else None
            if base and q.created_at and q.status != QuotationStatus.DRAFT:
                h = (q.created_at - base).total_seconds() / 3600
                if h >= 0:
                    _tat.append(h)
        quotation_tat_h = (sum(_tat) / len(_tat)) if _tat else None

        _sent_like = {QuotationStatus.SENT, QuotationStatus.NEGOTIATING,
                      QuotationStatus.WON, QuotationStatus.LOST, QuotationStatus.EXPIRED}
        sent_quotes = [q for q in quotes if q.status in _sent_like]
        won_quotes = [q for q in quotes if q.status == QuotationStatus.WON]
        hit_rate = (len(won_quotes) / len(sent_quotes) * 100) if sent_quotes else 0.0

        # 매출(판매가)은 앱 전역과 동일하게 amount 기반(_quotation_total, 할인 반영)으로,
        # 원가는 cost_price 합(_items_cost_total)으로 잡는다. 견적은 판매 통화(currency)와
        # 원가 통화(cost_currency)가 서로 다를 수 있으므로(예: KRW로 팔고 원가는 USD),
        # 매출은 판매 통화, 원가는 원가 통화 기준으로 각각 USD 환산한 뒤 합산해야 한다.
        # (이전엔 원가에도 판매 통화 환율을 적용해 마진이 -800%/-8만% 로 튀던 버그를 수정.)
        def _to_usd(amount: float, cur: str) -> float:
            return (amount / usd_krw_rate()) if _cur2(cur) == "KRW" else amount

        margin_basis = won_quotes or sent_quotes
        _rev = _cost = 0.0
        for q in margin_basis:
            _rev += _to_usd(_quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0), q.currency)
            _cost += _to_usd(_items_cost_total(q.items or []), getattr(q, "cost_currency", None) or q.currency)
        gross_margin_pct = ((_rev - _cost) / _rev * 100) if _rev else 0.0

        negotiating_value_usd = 0.0
        for q in quotes:
            if q.status == QuotationStatus.NEGOTIATING and (q.currency or "USD") == "USD":
                for it in (q.items or []):
                    amt = it.get("amount")
                    if amt in (None, ""):
                        amt = float(it.get("unit_price", 0) or 0) * float(it.get("qty", 1) or 1)
                    negotiating_value_usd += float(amt or 0)

        dist = [0] * len(INTERNAL_STEPS)
        for r in rfqs:
            dist[_pipeline_stage(s, r.id) - 1] += 1

        recent = []
        for r in sorted(rfqs, key=lambda x: x.id, reverse=True)[:8]:
            stage = _pipeline_stage(s, r.id)
            recent.append({
                "rfq_no": _rfq_no_disp(r.rfq_no),
                "customer": cust_names.get(r.customer_id, "—"),
                "stage": stage,
                "status": _status_label(stage, r.work_type),
                "at": _kst(r.created_at),
            })

        # ── Snapshot: 고객 추적(RFQ/Order) + 내부 12단계 (per-RFQ) ───────────────
        def _cv(cid, vid) -> str:
            nm = cust_names.get(cid, "—")
            vn = vessel_names.get(vid) if vid else None
            return f"{nm} · {vn}" if vn else nm

        snapshot = []
        for r in sorted(rfqs, key=lambda x: x.id, reverse=True)[:20]:
            o = _order_for_rfq(s, r.id)
            order_row = None
            if o:
                order_row = {
                    "customer_vessel": _cv(o.customer_id, o.vessel_id),
                    "status": _enum_val(o.status),
                    "item_count": len([i for i in (o.items or []) if not is_option_row(i)]),
                    "date": o.date or "—",
                    "step": order_tracking_step(_enum_val(o.status))[0],
                }
            _lvl = getattr(r, "follow_up_level", None)
            snapshot.append({
                "id": r.id,
                "rfq_no": _rfq_no_disp(r.rfq_no),
                "customer_rfq_no": r.customer_rfq_no or "",
                "project_title": getattr(r, "project_title", None) or "",
                "customer": cust_names.get(r.customer_id, "—"),
                "vessel": (vessel_names.get(r.vessel_id) if r.vessel_id else "") or "",
                "customer_vessel": _cv(r.customer_id, r.vessel_id),
                "stage_dates": manual_stage_dates(r, o),
                "stage_auto": _stage_auto_times(s, r, o),
                "status": _enum_val(r.status),
                "item_count": len(r.items or []),
                "follow_up_level": _enum_val(_lvl) if _lvl else "—",
                "date": r.date or "—",
                "step": rfq_tracking_step(_enum_val(r.status))[0],
                "stage": _pipeline_stage(s, r.id),
                "order": order_row,
            })

        return {
            "kpi": {
                "open_rfq": open_rfq,
                "total_rfq": len(rfqs),
                "active_orders": active_orders,
                "monthly_quotes": monthly_quotes,
                "ar_outstanding_usd": round(ar_outstanding, 2),
                "ar_outstanding": {"USD": round(ar_out["USD"], 2), "KRW": round(ar_out["KRW"], 2)},
            },
            "ops": {
                "urgent": len(urgent),
                "pending_po": pending_po,
                "overdue": len(overdue),
                "expiring": expiring,
            },
            "perf": {
                "handling_rate": round(handling_rate, 0),
                "quotation_tat_h": round(quotation_tat_h, 0) if quotation_tat_h is not None else None,
                "hit_rate": round(hit_rate, 0),
                "gross_margin_pct": round(gross_margin_pct, 1),
                "negotiating_value_usd": round(negotiating_value_usd, 0),
            },
            "alerts": {
                "urgent_quotes": [
                    {"qtn_no": q.qtn_no, "valid_until": q.valid_until or "",
                     "status": _enum_val(q.status)} for q in urgent
                ],
                "overdue_ar": [
                    {"ci_no": a.ci_no or "", "currency": a.currency or "USD",
                     "outstanding": round((a.invoice_amount or 0) - (a.paid_amount or 0), 2),
                     "due_date": a.due_date or ""} for a in overdue
                ],
            },
            "steps": INTERNAL_STEPS,
            "stage_distribution": dist,
            "recent": recent,
            "snapshot": snapshot,
            "rfq_steps": RFQ_STEPS,
            "order_steps": ORDER_STEPS,
        }
    finally:
        s.close()


@app.get("/api/admin/statistics", dependencies=[Depends(require_token)])
@cached_aggregate()
def statistics(months: int = 12):
    """통계 대시보드 — 월별 시계열(매출·견적·수주), 랭킹(고객·품목), KPI, 업무알림.

    금액은 USD/KRW 통화별로 분리 집계(환산 없음, 프런트 토글로 전환).
    매출 인식 시점은 세금계산서 발행일 기준(수동 완료 표시는 고객 P/O 단위).
    """
    months = max(1, min(int(months or 12), 36))
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        orders_all = s.query(Order).all()
        order_map = {o.id: o for o in orders_all}
        # statistics 전체에서 RFQ.items 는 사용하지 않는다(금액은 견적·오더·발주 items 로
        # 계산). 큰 품목 JSON 을 빼고 로드해 전송량을 줄인다.
        rfq_map = {r.id: r for r in s.query(RFQ).options(defer(RFQ.items)).all()}

        # ── 벌크 로드(요청당 1회 스캔) ────────────────────────────────────────────
        # 종전엔 같은 테이블(견적·AR·발주·CI·벤더견적)을 이 함수 안에서 여러 번 풀스캔하고
        # 오더→RFQ, RFQ→오더/견적/발주 해석을 헬퍼(N+1)로 반복했다. 여기서 한 번만 로드해
        # 맵으로 재사용한다(결과·동작은 종전과 동일, DB 왕복·Neon 전송만 감소).
        all_quotations = s.query(Quotation).all()
        qtn_by_id = {q.id: q for q in all_quotations}
        qtns_by_rfq: dict[int, list] = {}
        for _q in all_quotations:
            if _q.rfq_id:
                qtns_by_rfq.setdefault(_q.rfq_id, []).append(_q)

        all_ars = s.query(ARRecord).all()

        all_pos = s.query(PurchaseOrder).all()
        pos_by_order: dict[int, list] = {}
        for _po in all_pos:
            if _po.order_id:
                pos_by_order.setdefault(_po.order_id, []).append(_po)

        all_ci = s.query(CommercialInvoice).all()

        all_vrfqs = s.query(VendorRFQ).all()
        _vrfq_rfq = {x.id: x.rfq_id for x in all_vrfqs}
        all_vqs = s.query(VendorQuote).all()
        vqs_by_rfq: dict[int, list] = {}
        for _vq in all_vqs:
            _rid = _vrfq_rfq.get(_vq.vendor_rfq_id)
            if _rid:
                vqs_by_rfq.setdefault(_rid, []).append(_vq)

        def _rfq_of(o):
            """오더→RFQ. rfq_map/qtn_by_id 로 해석하는 _rfq_for_order 의 무쿼리 버전
            (직접연결 rfq_id 우선, 없거나 미존재면 견적 경유). 결과는 동일."""
            if o is None:
                return None
            rid = getattr(o, "rfq_id", None)
            if rid:
                rfq = rfq_map.get(rid)
                if rfq:
                    return rfq
            qid = getattr(o, "quotation_id", None)
            if qid:
                qtn = qtn_by_id.get(qid)
                if qtn and qtn.rfq_id:
                    return rfq_map.get(qtn.rfq_id)
            return None

        # RFQ → 연결 오더 목록(_orders_for_rfq 벌크판: 직접연결 + 견적경유, 중복 제거).
        orders_by_rfq: dict[int, list] = {}
        for _o in orders_all:
            if getattr(_o, "rfq_id", None):
                orders_by_rfq.setdefault(_o.rfq_id, []).append(_o)
        for _o in orders_all:
            _qt = qtn_by_id.get(_o.quotation_id) if getattr(_o, "quotation_id", None) else None
            if _qt and _qt.rfq_id:
                _lst = orders_by_rfq.setdefault(_qt.rfq_id, [])
                if all(x.id != _o.id for x in _lst):
                    _lst.append(_o)

        # ── 월 버킷(올해 1~12월, KST) ─────────────────────────────────────────────
        # 모든 월별 그래프가 같은 1~12월 축을 쓴다. 아직 오지 않은 달은 0으로 남는다.
        now_kst = datetime.now(timezone.utc) + timedelta(hours=9)
        month_labels: list[str] = [f"{now_kst.year:04d}-{m:02d}" for m in range(1, 13)]
        month_set = set(month_labels)
        # 작년 같은 달 — 통계 화면의 "작년 같은 기간 대비" 비교용(금액 3종·RFQ 건수만).
        prev_labels: list[str] = [f"{now_kst.year - 1:04d}-{m:02d}" for m in range(1, 13)]
        prev_set = set(prev_labels)
        # KPI 스트립의 기준월 = 축의 마지막(12월)이 아니라 '이번 달'.
        cur_month = f"{now_kst.year:04d}-{now_kst.month:02d}"
        prev_month = f"{now_kst.year:04d}-{now_kst.month - 1:02d}" if now_kst.month > 1 else ""

        CURS = ("USD", "KRW")
        # 화면에 내보내는 통화 버킷 = 원통화 둘 + KRW 환산 합계(KRWC).
        # 집계는 끝까지 원통화로만 하고, 환산은 마지막에 한 번만 한다 — 그래야 환율이
        # 달라져도 원통화 숫자는 그대로 남아, 무엇이 환산분인지 되짚을 수 있다.
        KRWC = "KRWC"
        CUR_KEYS = (*CURS, KRWC)
        fx_rate, fx_date = day_base_rate(now_kst.strftime("%Y-%m-%d"), "USD")
        # series[currency][metric] = {month: amount}
        def _blank():
            return {cur: {mo: 0.0 for mo in month_labels} for cur in CURS}
        rev_series = _blank()
        quote_series = _blank()
        order_series = _blank()
        cust_rev: dict[str, dict[str, float]] = {c: {} for c in CURS}
        item_rev: dict[str, dict[str, dict]] = {c: {} for c in CURS}

        def _blank_prev():
            return {cur: {mo: 0.0 for mo in prev_labels} for cur in CURS}
        prev_rev, prev_quote, prev_order = _blank_prev(), _blank_prev(), _blank_prev()
        # 고객·품목 매출을 달마다 — 화면이 고른 기간(월·분기·연)으로 순위를 다시 세운다.
        cust_rev_m: dict[str, dict[str, dict[str, float]]] = {c: {} for c in CURS}
        # 선박의 등록 선주·ISM 관리사별 매출(달별) — 같은 선주가 고객사 여럿을 거쳐 사는 경우를 묶어 본다.
        _ves = {v.id: v for v in s.query(Vessel).all()}
        owner_rev_m: dict[str, dict[str, dict[str, float]]] = {c: {} for c in CURS}
        mgr_rev_m: dict[str, dict[str, dict[str, float]]] = {c: {} for c in CURS}
        item_rev_m: dict[str, dict[str, dict]] = {c: {} for c in CURS}

        # Top 10 랭킹은 매출이 잡힌 곳이 한둘뿐이어도 항상 10줄을 채운다(요청).
        # 아래 집계 루프를 돌면서 기간 내 거래가 있었던 품목을 후보로 모아 두고,
        # 매출 0 으로 뒤에 붙인다. 우선순위: 수주(오더) 품목 → 견적 품목.
        pad_ord_items: list[dict] = []
        pad_qtn_items: list[dict] = []

        def _pad_items(dst: list[dict], rows):
            seen = {r["part_no"] for r in dst}
            for it in (rows or []):
                pn = str(it.get("part_no") or "").strip()
                if not pn or pn in seen:
                    continue
                seen.add(pn)
                dst.append({"part_no": pn, "description": str(it.get("description") or "").strip()})

        # ── 세금계산서 발행월 매핑 ───────────────────────────────────────────────
        # 매출 인식 시점 = 세금계산서(TaxInvoiceData) 실제 발행일. AR 은 CI 를 거쳐
        # 세금계산서로 연결된다. (예전엔 stage_dates["11"](=결제완료, 게다가 수동)을
        # 읽어 세금계산서를 발행해도 매출이 0으로 잡히던 버그. 11단계 재편성으로
        # 'Tax Invoice Issued' 는 10번이 됐고, 실제 발행일은 문서(date)에 있다.)
        # CI 는 위 벌크 로드(all_ci)를 재사용 — 발행월 판정 매핑 + 아래 품목별 매출 집계 공용.
        _ci_by_no = {c.ci_no: c for c in all_ci if c.ci_no}
        _ci_by_order: dict = {}
        for c in all_ci:
            _ci_by_order.setdefault(c.order_id, c)   # 오더당 가장 이른 CI
        _tax_date_by_ci: dict = {}
        for t in s.query(TaxInvoiceData).all():
            if t.date and t.ci_id not in _tax_date_by_ci:
                _tax_date_by_ci[t.ci_id] = t.date

        def _issue_month(a) -> str:
            # 매출 인식월: 세금계산서가 있으면(국내 고객) 그 발행월, 없으면 AR 청구일.
            # 수출 영세율·선입금 건은 PI/CI 로 청구하고 입금으로 끝나 세금계산서를 안 끊는
            # 일이 많다 — 예전엔 세금계산서만 봐서 이런 건이 영영 매출에서 빠졌다.
            ci = _ci_by_no.get(a.ci_no) or _ci_by_order.get(a.order_id)
            if ci and _tax_date_by_ci.get(ci.id):
                return _month_key(_tax_date_by_ci[ci.id])
            # 수동 '세금계산서 발행' 표시일(9단계 안의 "tax" — 옛 10단계)
            o = order_map.get(a.order_id)
            sd = manual_stage_dates(_rfq_of(o), o)
            return _month_key(sd.get("tax") or (str(a.invoice_date) if a.invoice_date else ""))

        # ── 매출(세금계산서 발행 기준) + 고객사 랭킹 ─────────────────────────────
        for a in all_ars:
            o = order_map.get(a.order_id)
            mo = _issue_month(a)
            if mo and mo in prev_set:
                prev_rev[_cur2(a.currency)][mo] += float(a.invoice_amount or 0)
            if not mo or mo not in month_set:
                continue
            cur = _cur2(a.currency)
            amt = float(a.invoice_amount or 0)
            rev_series[cur][mo] += amt
            cname = cust_names.get(o.customer_id, "—") if o else "—"
            cust_rev[cur][cname] = cust_rev[cur].get(cname, 0.0) + amt
            _cm = cust_rev_m[cur].setdefault(cname, {})
            _cm[mo] = _cm.get(mo, 0.0) + amt
            _v = _ves.get(getattr(o, "vessel_id", None)) if o else None
            for _dst, _nm in ((owner_rev_m, getattr(_v, "registered_owner", None)),
                              (mgr_rev_m, getattr(_v, "ism_manager", None))):
                _nm = (_nm or "").strip() or "(unknown)"
                _om = _dst[cur].setdefault(_nm, {})
                _om[mo] = _om.get(mo, 0.0) + amt

        # ── 견적금액(발송월 기준) ───────────────────────────────────────────────
        for q in all_quotations:
            mo = _month_key(getattr(q, "sent_at", None) or q.sent_date or q.date or "")
            if mo and mo in prev_set:
                prev_quote[_cur2(q.currency)][mo] += _quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0)
            if not mo or mo not in month_set:
                continue
            cur = _cur2(q.currency)
            quote_series[cur][mo] += _quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0)
            _pad_items(pad_qtn_items, q.items)

        # ── 수주금액(오더 수주월 기준) ──────────────────────────────────────────
        for o in orders_all:
            mo = _month_key(o.date or (o.created_at.isoformat() if o.created_at else ""))
            if not mo or (mo not in month_set and mo not in prev_set):
                continue
            qtn = qtn_by_id.get(o.quotation_id) if o.quotation_id else None
            if qtn:
                cur = _cur2(qtn.currency)
                amt = _quotation_total(qtn.items or [], getattr(qtn, "discount_pct", 0) or 0)
            else:
                # 견적 미연결 오더는 오더 자체 통화로 집계한다. (예전엔 무조건 USD 로 넣어
                # order.currency='KRW' 인 오더의 KRW 금액이 USD 버킷을 오염시켰다.)
                cur = _cur2(getattr(o, "currency", None) or "USD")
                amt = _order_total(o)
            if mo in prev_set:
                prev_order[cur][mo] += amt
                continue
            order_series[cur][mo] += amt
            _pad_items(pad_ord_items, o.items)

        # ── 품목별 매출(청구 품목=CI items 기준, 기간 내) ────────────────────────
        for ci in all_ci:
            mo = _month_key(ci.date or "")
            if not mo or mo not in month_set:
                continue
            cur = _cur2(ci.currency)
            for it in (ci.items or []):
                pn = (it.get("part_no") or "").strip() or "—"
                amt = it.get("amount")
                if amt in (None, ""):
                    amt = float(it.get("unit_price", 0) or 0) * float(it.get("qty", 1) or 1)
                rec = item_rev[cur].setdefault(pn, {"part_no": pn, "description": it.get("description") or "", "amount": 0.0})
                rec["amount"] += float(amt or 0)
                recm = item_rev_m[cur].setdefault(pn, {"part_no": pn, "description": it.get("description") or "", "m": {}})
                recm["m"][mo] = recm["m"].get(mo, 0.0) + float(amt or 0)

        # ── KRW 환산 버킷 채우기 ────────────────────────────────────────────────
        # USD 버킷을 오늘자 매매기준율로 옮겨 KRW 버킷과 더한다. 매출이 두 통화로 갈려
        # 있어서 한쪽만 보면 그 달 실적이 반쪽으로 보이는데, 이 버킷은 둘을 한 숫자로 읽게
        # 해 준다. 랭킹(고객·품목)도 합친 뒤에 다시 줄을 세워야 순서가 맞는다.
        for _series in (rev_series, quote_series, order_series):
            _series[KRWC] = {mo: _series["KRW"][mo] + _series["USD"][mo] * fx_rate
                             for mo in month_labels}
        cust_rev[KRWC] = {
            nm: cust_rev["KRW"].get(nm, 0.0) + cust_rev["USD"].get(nm, 0.0) * fx_rate
            for nm in set(cust_rev["KRW"]) | set(cust_rev["USD"])
        }
        item_rev[KRWC] = {}
        for _pn in set(item_rev["KRW"]) | set(item_rev["USD"]):
            _kr = item_rev["KRW"].get(_pn)
            _us = item_rev["USD"].get(_pn)
            item_rev[KRWC][_pn] = {
                "part_no": _pn,
                "description": (_kr or _us or {}).get("description", ""),
                "amount": (_kr or {}).get("amount", 0.0) + (_us or {}).get("amount", 0.0) * fx_rate,
            }

        def _series_list(series):
            return {cur: [round(series[cur][mo], 2) for mo in month_labels] for cur in CUR_KEYS}

        for _series in (prev_rev, prev_quote, prev_order):
            _series[KRWC] = {mo: _series["KRW"][mo] + _series["USD"][mo] * fx_rate for mo in prev_labels}

        def _prev_list(series):
            return {cur: [round(series[cur][mo], 2) for mo in prev_labels] for cur in CUR_KEYS}

        def _top(dmap, key_field, n=10, pad=()):
            """상위 n건. 매출이 잡힌 건이 n 보다 적으면 pad(기간 내 거래는 있었지만
            매출 0인 거래처·품목)로 뒤를 채워 항상 n줄을 돌려준다."""
            out = {}
            for cur in CUR_KEYS:
                if key_field == "customer":
                    items = [{"name": k, "amount": round(v, 2)} for k, v in dmap[cur].items()]
                else:
                    items = [{"part_no": r["part_no"], "description": r["description"], "amount": round(r["amount"], 2)} for r in dmap[cur].values()]
                items.sort(key=lambda x: x["amount"], reverse=True)
                key = (lambda x: x["name"]) if key_field == "customer" else (lambda x: x["part_no"])
                have = {key(x) for x in items}
                for cand in pad:
                    if len(items) >= n:
                        break
                    if key(cand) in have:
                        continue
                    have.add(key(cand))
                    items.append({**cand, "amount": 0.0})
                out[cur] = items[:n]
            return out

        # ── KPI(이번 달 + 전월대비) ─────────────────────────────────────────────
        def _kpi():
            out = {}
            for cur in CUR_KEYS:
                out[cur] = {
                    "revenue": round(rev_series[cur][cur_month], 2),
                    "revenue_prev": round(rev_series[cur].get(prev_month, 0.0), 2) if prev_month else 0.0,
                    "order": round(order_series[cur][cur_month], 2),
                    "order_prev": round(order_series[cur].get(prev_month, 0.0), 2) if prev_month else 0.0,
                    "quote": round(quote_series[cur][cur_month], 2),
                    "quote_prev": round(quote_series[cur].get(prev_month, 0.0), 2) if prev_month else 0.0,
                }
            return out

        # ── 업무 알림 ───────────────────────────────────────────────────────────
        today_iso = now_kst.strftime("%Y-%m-%d")
        week_iso = (now_kst + timedelta(days=7)).strftime("%Y-%m-%d")
        cutoff60 = (now_kst - timedelta(days=60)).strftime("%Y-%m-%d")

        def _cust_of(o):
            return cust_names.get(o.customer_id, "—") if o else "—"

        today_delivery, week_delivery, uninvoiced, unreceived_po = [], [], [], []
        for o in orders_all:
            pd = o.promised_delivery or ""
            delivered = bool(o.delivered_date)
            rfq = _rfq_of(o)
            pno = _project_no_map(s).get(rfq.id, "") if rfq else ""
            if pd and not delivered:
                if pd[:10] == today_iso:
                    today_delivery.append({"order_id": o.id, "project_no": pno, "customer": _cust_of(o), "date": pd})
                elif today_iso < pd[:10] <= week_iso:
                    week_delivery.append({"order_id": o.id, "project_no": pno, "customer": _cust_of(o), "date": pd})
            # 미청구: 인도완료(delivered_date) 이나 세금계산서 미발행 — 이 P/O 기준.
            # (예전엔 "11"(=수금 완료)을 봐서 발행했어도 수금 전이면 미청구로 남았다.)
            sd = manual_stage_dates(rfq, o)
            if delivered and not (sd.get("tax") or sd.get("10")):
                uninvoiced.append({"order_id": o.id, "project_no": pno, "customer": _cust_of(o), "date": o.delivered_date or ""})

        # 미입고 발주: 발송된 Vendor P/O 인데 해당 오더가 아직 미인도
        for po in all_pos:
            o = order_map.get(po.order_id)
            sent = (po.status == "이메일 발송완료") or bool(po.sent_date)
            if sent and o and not o.delivered_date:
                rfq = _rfq_of(o)
                pno = _project_no_map(s).get(rfq.id, "") if rfq else ""
                unreceived_po.append({"order_id": o.id, "po_no": po.po_no or "", "project_no": pno, "customer": _cust_of(o), "date": po.sent_date or ""})

        # 미회신 견적: 발송/협상 상태 & 발송 후 7일 경과(수주·실주 아님)
        unanswered = []
        wk_ago = (now_kst - timedelta(days=7)).strftime("%Y-%m-%d")
        for q in all_quotations:
            if q.status in (QuotationStatus.SENT, QuotationStatus.NEGOTIATING):
                sd = (getattr(q, "sent_at", None) or q.sent_date or q.date or "")[:10]
                if sd and sd <= wk_ago:
                    unanswered.append({"rfq_id": q.rfq_id, "qtn_no": q.qtn_no or "", "customer": cust_names.get(q.customer_id, "—"), "date": sd, "status": _enum_val(q.status)})

        # 장기 미수금: 연체 & 만기 60일 초과
        long_overdue = []
        for a in all_ars:
            outstanding = (a.invoice_amount or 0) - (a.paid_amount or 0)
            if a.status != ARStatus.PAID and a.due_date and a.due_date < cutoff60 and outstanding > 0:
                o = order_map.get(a.order_id)
                long_overdue.append({"order_id": a.order_id, "ci_no": a.ci_no or "", "customer": _cust_of(o), "due_date": a.due_date, "currency": _cur2(a.currency), "outstanding": round(outstanding, 2)})

        # 납기 지연 건수: 약속납기 지난 미인도 오더
        delivery_delays = sum(
            1 for o in orders_all
            if o.promised_delivery and not o.delivered_date and o.promised_delivery[:10] < today_iso
        )

        # ── 월간 RFQ 수신 건수(+ 호버 상세) — 수신월(received_at/date/created_at) 기준 ──
        def _rfq_recv_month(r) -> str:
            recv = (getattr(r, "received_at", None) or r.date
                    or (r.created_at.isoformat() if r.created_at else ""))
            return _month_key(recv)
        rfq_count = {mo: 0 for mo in month_labels}
        rfq_detail: dict[str, list] = {mo: [] for mo in month_labels}
        period_rfqs = []
        prev_rfq_count = {mo: 0 for mo in prev_labels}
        for r in rfq_map.values():
            mo = _rfq_recv_month(r)
            if mo in prev_set:
                prev_rfq_count[mo] += 1
            if mo in month_set:
                period_rfqs.append(r)
                rfq_count[mo] += 1
                recv = (getattr(r, "received_at", None) or r.date
                        or (r.created_at.isoformat() if r.created_at else ""))
                rfq_detail[mo].append({
                    "rfq_id": r.id,
                    "date": str(recv)[:10],
                    "rfq_no": _rfq_no_disp(r.rfq_no),
                    "customer": cust_names.get(r.customer_id, "—"),
                    "work_type": _enum_val(getattr(r, "work_type", None)) if getattr(r, "work_type", None) else "",
                })

        # ── Hit-rate 퍼널 — 기간 내 RFQ 기준으로 견적→수주→매출 전환율 ──
        rfq_ids_period = {r.id for r in period_rfqs}
        quoted_ids = {q.rfq_id for q in all_quotations
                      if q.rfq_id in rfq_ids_period and q.status != QuotationStatus.DRAFT}
        ordered_ids = set()
        for o in orders_all:
            rr = _rfq_of(o)
            if rr and rr.id in rfq_ids_period:
                ordered_ids.add(rr.id)
        invoiced_ids = set()
        for a in all_ars:
            if _issue_month(a):   # 매출 인식월(세금계산서 또는 청구일)이 있는 AR
                o = order_map.get(a.order_id)
                rr = _rfq_of(o)
                if rr and rr.id in rfq_ids_period:
                    invoiced_ids.add(rr.id)
        # 월별 RFQ 목록에 진행 상태를 붙인다 — 툴팁 요약(견적·발주 전환)과 펼침 목록용.
        for rows in rfq_detail.values():
            for d in rows:
                rid = d["rfq_id"]
                d["status"] = ("Invoiced" if rid in invoiced_ids else "PO" if rid in ordered_ids
                               else "Quoted" if rid in quoted_ids else "Open")
            rows.sort(key=lambda d: d["date"], reverse=True)
        n_rfq, n_quote = len(rfq_ids_period), len(quoted_ids)
        n_order, n_rev = len(ordered_ids), len(invoiced_ids)
        funnel = {
            "rfq": n_rfq, "quote": n_quote, "order": n_order, "revenue": n_rev,
            "quote_rate": round(n_quote / n_rfq * 100, 1) if n_rfq else 0.0,       # Quote/RFQ
            "order_rate": round(n_order / n_quote * 100, 1) if n_quote else 0.0,   # PO/Quote
            "revenue_rate": round(n_rev / n_order * 100, 1) if n_order else 0.0,   # Revenue/PO
        }

        # ── 마진 — 수주 건(실적)은 프로젝트별, 견적 건(예상)은 요약 한 줄 ─────────────
        # 예전엔 둘을 한 그래프에 섞고, 견적 건 매출=고객 견적 전부의 합·매입=벤더 견적
        # 전부의 합으로 셌다. 리비전·경쟁 견적이 겹쳐 더해져 마진이 -99% 로 뒤집혔다.
        proj_no_map = _project_no_map(s)
        _fx = usd_krw_rate()

        def _usd(v: float, cur: str | None) -> float:
            return v / _fx if (cur or "USD").upper() == "KRW" else v

        # 견적 건 계산에만 RFQ.items(딜 라인) 가 필요하다 — 해당 RFQ 만 골라 읽는다.
        quoted_rids = [r.id for r in period_rfqs
                       if r.id not in ordered_ids
                       and any(q.status != QuotationStatus.DRAFT for q in qtns_by_rfq.get(r.id, []))]
        rfq_items = dict(s.query(RFQ.id, RFQ.items).filter(RFQ.id.in_(quoted_rids)).all()) if quoted_rids else {}
        awards_by_rfq: dict[int, dict] = {}
        if quoted_rids:
            for a in s.query(DealLineAward).filter(DealLineAward.rfq_id.in_(quoted_rids)).all():
                awards_by_rfq.setdefault(a.rfq_id, {})[a.lid] = a
        vq_by_id = {v.id: v for v in all_vqs}

        def _quoted_estimate(r) -> tuple[float, float] | None:
            """견적 건 예상 (매출, 매입) USD — 줄 단위로 맞춘다.
            매출 = 최신 고객 견적의 그 줄(대안 옵션은 첫 줄만), 매입 = 채택 벤더 단가,
            채택 전이면 그 줄에 들어온 벤더 단가 중 최저. 매입가가 없는 줄은 양쪽에서 뺀다
            (한쪽만 세면 마진이 부풀거나 줄어든다)."""
            base = [it for it in (rfq_items.get(r.id) or []) if isinstance(it, dict) and not is_option_row(it)]
            qs = [q for q in qtns_by_rfq.get(r.id, []) if q.status != QuotationStatus.DRAFT]
            if not base or not qs:
                return None
            q = max(qs, key=lambda x: (str(getattr(x, "sent_at", None) or x.sent_date or x.date or ""), x.id))
            disc = 1 - float(getattr(q, "discount_pct", 0) or 0) / 100.0
            sales_by = index_doc_by_line(base, q.items or [])
            vqs = vqs_by_rfq.get(r.id, [])
            cost_by = [(vq, index_doc_by_line(base, vq.items or [])) for vq in vqs]
            awards = awards_by_rfq.get(r.id, {})
            keys = [line_id_of(b) or f"#{i + 1}" for i, b in enumerate(base)]
            sales = purchase = 0.0
            for k, b in zip(keys, base):
                sv = _line_sales(sales_by.get(k))
                if not sv:
                    continue
                qty = float(b.get("qty") or 1)
                cost = None
                a = awards.get(k)
                if a is not None:
                    vq = vq_by_id.get(a.vendor_quote_id)
                    unit = a.unit_cost if a.unit_cost is not None else _line_cost(
                        index_doc_by_line(base, vq.items or []).get(k) if vq else None)
                    if unit is not None:
                        cost = _usd(unit * qty, (vq.currency if vq else None) or a.currency)
                if cost is None:
                    cands = []
                    for vq, idx_ in cost_by:
                        unit = _line_cost(idx_.get(k))
                        if unit:
                            cands.append(_usd(unit * qty, vq.currency))
                    cost = min(cands) if cands else None
                if cost is None:
                    continue
                sales += _usd(sv * disc, q.currency)
                purchase += cost
            return (sales, purchase, q) if sales > 0 else None

        # 수주 건 — 매출=오더 합, 매입=발주 합(발주 전이면 None → 화면에 '발주 전').
        won_margin = []
        for rid in ordered_ids:
            r = rfq_map.get(rid)
            prj_orders = orders_by_rfq.get(rid, [])
            if not r or not prj_orders:
                continue
            sales = purchase = 0.0
            has_po = False
            for oo in prj_orders:
                sales += _usd(_order_total(oo), getattr(oo, "currency", None))
                for vp in pos_by_order.get(oo.id, []):
                    has_po = True
                    pt = _po_total(vp) or _items_cost_total(vp.items or [])
                    purchase += _usd(pt, getattr(vp, "currency", None) or getattr(oo, "currency", None))
            if sales <= 0:
                continue
            od = max((str(oo.date or (oo.created_at.isoformat() if oo.created_at else "")) for oo in prj_orders), default="")
            margin = sales - purchase if has_po else None
            won_margin.append({
                "rfq_id": rid,
                "project_no": proj_no_map.get(rid, "") or _rfq_no_disp(r.rfq_no),
                "project_title": getattr(r, "project_title", None) or "",
                "customer": cust_names.get(r.customer_id, "—"),
                "date": od[:10],
                "stage": "Invoiced" if rid in invoiced_ids else "PO",
                "sales_usd": round(sales, 2),
                "purchase_usd": round(purchase, 2) if has_po else None,
                "margin_usd": round(margin, 2) if margin is not None else None,
                "margin_pct": round(margin / sales * 100, 1) if margin is not None else None,
            })
        won_margin.sort(key=lambda x: (x["date"], x["rfq_id"]), reverse=True)

        # 견적 건(미수주) — 프로젝트별 예상 마진. 실주·만료는 표시만 하고 요약 평균에서는 뺀다
        # (이미 놓친 건이 진행 중 견적의 평균을 흔들지 않게).
        q_sales = q_purchase = 0.0
        q_pcts: list[float] = []
        quoted_list = []
        for rid in quoted_rids:
            r = rfq_map[rid]
            est = _quoted_estimate(r)
            if not est:
                continue
            sl, pu, lq = est
            lost = (r.status == RFQStatus.LOST
                    or lq.status in (QuotationStatus.LOST, QuotationStatus.EXPIRED))
            pct = (sl - pu) / sl * 100
            quoted_list.append({
                "rfq_id": rid,
                "project_no": proj_no_map.get(rid, "") or _rfq_no_disp(r.rfq_no),
                "project_title": getattr(r, "project_title", None) or "",
                "customer": cust_names.get(r.customer_id, "—"),
                "date": str(getattr(lq, "sent_at", None) or lq.sent_date or lq.date or "")[:10],
                "status": "Lost" if lost else "Open",
                "sales_usd": round(sl, 2),
                "margin_usd": round(sl - pu, 2),
                "margin_pct": round(pct, 1),
            })
            if lost:
                continue
            q_sales += sl
            q_purchase += pu
            q_pcts.append(pct)
        quoted_list.sort(key=lambda x: (x["date"], x["rfq_id"]), reverse=True)
        quoted_margin = {
            "count": len(q_pcts),
            "total": len(quoted_rids),          # 견적 낸 건 수(매입가 없는 건 포함)
            "sales_usd": round(q_sales, 2),
            "margin_usd": round(q_sales - q_purchase, 2),
            "margin_pct": round((q_sales - q_purchase) / q_sales * 100, 1) if q_sales else None,
            "min_pct": round(min(q_pcts), 1) if q_pcts else None,
            "max_pct": round(max(q_pcts), 1) if q_pcts else None,
            "rows": quoted_list,
        }

        # ── Top 10 채우기 후보(매출 0) ──────────────────────────────────────────
        # 거래처: 올해 RFQ 를 준 곳 먼저(최근 수신 순), 그래도 모자라면 등록된 거래처.
        # 품목: 수주 품목 → 견적 품목. 둘 다 "거래는 있었는데 아직 청구 전"인 대상이다.
        cust_pad: list[dict] = []
        _cust_seen: set[str] = set()
        for r in sorted(period_rfqs, key=lambda x: _rfq_recv_month(x), reverse=True):
            nm = cust_names.get(r.customer_id, "")
            if nm and nm not in _cust_seen:
                _cust_seen.add(nm)
                cust_pad.append({"name": nm})
        for nm in sorted(set(cust_names.values())):
            if nm and nm not in _cust_seen:
                _cust_seen.add(nm)
                cust_pad.append({"name": nm})
        item_pad = pad_ord_items + [it for it in pad_qtn_items
                                    if it["part_no"] not in {x["part_no"] for x in pad_ord_items}]

        # 품목 → 대분류 이름(품목 마스터의 분류가 2단이면 부모). 품번이 마스터에 없거나 분류가
        # 비어 있으면 "" — 화면이 Unclassified 로 묶는다.
        _cats = {c.id: c for c in s.query(ItemCategory).all()}
        _pn_cat: dict[str, str] = {}
        for _im in s.query(ItemMaster.part_no, ItemMaster.category_id).filter(ItemMaster.category_id.isnot(None)).all():
            _c = _cats.get(_im.category_id)
            while _c is not None and _c.parent_id and (_c.level or 1) > 1:
                _c = _cats.get(_c.parent_id)
            if _c is not None:
                _pn_cat.setdefault((_im.part_no or "").strip().upper(), _c.name or "")

        def _item_cat(pn: str) -> str:
            return _pn_cat.get((pn or "").strip().upper(), "")

        # 미수 청구서(지금) — 화면이 만기 경과일로 구간(aging)을 나누고 DSO 를 낸다.
        ar_open = []
        for a in all_ars:
            if a.status not in {ARStatus.OUTSTANDING, ARStatus.PARTIAL, ARStatus.OVERDUE}:
                continue
            _out = _ar_outstanding(a)
            if _out <= 0.01:
                continue
            o = order_map.get(a.order_id)
            rr = _rfq_of(o) if o else None
            ar_open.append({
                "rfq_id": rr.id if rr else None,
                "project_no": (proj_no_map.get(rr.id, "") if rr else "") or (a.ci_no or ""),
                "customer": _cust_of(o),
                "invoice_date": str(a.invoice_date or "")[:10],
                "due_date": str(a.due_date or "")[:10],
                "currency": _cur2(a.currency),
                "outstanding": round(_out, 2),
            })

        def _month_map(dmap):
            return {cur: {nm: [round(m.get(mo, 0.0), 2) for mo in month_labels] for nm, m in dmap[cur].items()}
                    for cur in CURS}

        return {
            "months": month_labels,
            # 축은 12월까지 있으므로, KPI 스트립이 기본으로 설 달을 따로 알려준다.
            "current_month": cur_month,
            "currencies": list(CUR_KEYS),
            "series": {
                "revenue": _series_list(rev_series),
                "quote": _series_list(quote_series),
                "order": _series_list(order_series),
            },
            "rfq_count": [rfq_count[mo] for mo in month_labels],
            "rfq_detail": [rfq_detail[mo] for mo in month_labels],
            "funnel": funnel,
            "won_margin": won_margin,
            "quoted_margin": quoted_margin,
            "usd_krw_rate": usd_krw_rate(),
            # KRW 환산에 실제로 쓴 환율 — 고시를 못 받아 고정환율로 내려갔는지까지 밝힌다.
            "fx": {"rate": round(fx_rate, 4), "date": fx_date,
                   "source": "exim" if fx_date else "fixed"},
            "customer_top": _top(cust_rev, "customer", pad=cust_pad),
            # 달별 고객·품목 매출(원통화 USD·KRW, months 순서) — 화면이 고른 기간으로 순위를 낸다.
            "customer_month": {cur: {nm: [round(m.get(mo, 0.0), 2) for mo in month_labels]
                                     for nm, m in cust_rev_m[cur].items()} for cur in CURS},
            "item_month": {cur: [{"part_no": r["part_no"], "description": r["description"],
                                  "category": _item_cat(r["part_no"]),
                                  "m": [round(r["m"].get(mo, 0.0), 2) for mo in month_labels]}
                                 for r in item_rev_m[cur].values()] for cur in CURS},
            "customer_pad": [c["name"] for c in cust_pad[:30]],
            "owner_month": _month_map(owner_rev_m),
            "manager_month": _month_map(mgr_rev_m),
            "ar_open": ar_open,
            # 작년 같은 달 — "작년 같은 기간 대비" 비교용.
            "prev_year": {
                "months": prev_labels,
                "series": {"revenue": _prev_list(prev_rev), "quote": _prev_list(prev_quote),
                           "order": _prev_list(prev_order)},
                "rfq_count": [prev_rfq_count[mo] for mo in prev_labels],
            },
            "item_top": _top(item_rev, "item", pad=item_pad),
            "kpi": _kpi(),
            "delivery_delays": delivery_delays,
            "alerts": {
                "today_delivery": today_delivery,
                "week_delivery": week_delivery,
                "unanswered_quotes": unanswered,
                "unreceived_po": unreceived_po,
                "uninvoiced": uninvoiced,
                "long_overdue_ar": long_overdue,
            },
        }
    finally:
        s.close()


@app.get("/api/admin/statistics-debug", dependencies=[Depends(require_token)])
def statistics_debug(month: str | None = None):
    """Statistics 금액 KPI(Orders Won / Quoted / Revenue) 감사 — 각 오더·견적·AR 이
    어떤 통화 버킷에 얼마로 들어갔는지 '행 단위'로 반환한다. 값은 statistics() 와
    동일 로직으로 산출하며 SELECT 만 하는 읽기 전용이다.
    'Orders Won 4,394,340 USD 가 맞는가?' 를 화면에서 바로 검증하기 위한 용도."""
    s = get_session()
    try:
        now_kst = datetime.now(timezone.utc) + timedelta(hours=9)
        y, m, months = now_kst.year, now_kst.month, []
        for _ in range(12):
            months.append(f"{y:04d}-{m:02d}")
            m -= 1
            if m == 0:
                m, y = 12, y - 1
        months.reverse()
        cur_month = month or months[-1]
        cust = {c.id: c.name for c in s.query(Customer).all()}
        order_map = {o.id: o for o in s.query(Order).all()}

        # 매출 인식월 — statistics() 와 동일: 세금계산서 발행일 → 수동 표시일 → AR 청구일.
        _all_ci = s.query(CommercialInvoice).all()
        _ci_by_no = {c.ci_no: c for c in _all_ci if c.ci_no}
        _ci_by_order: dict = {}
        for c in _all_ci:
            _ci_by_order.setdefault(c.order_id, c)
        _tax_date_by_ci: dict = {}
        for t in s.query(TaxInvoiceData).all():
            if t.date and t.ci_id not in _tax_date_by_ci:
                _tax_date_by_ci[t.ci_id] = t.date

        def _issue_month(a):
            ci = _ci_by_no.get(a.ci_no) or _ci_by_order.get(a.order_id)
            if ci and _tax_date_by_ci.get(ci.id):
                return _month_key(_tax_date_by_ci[ci.id])
            o = order_map.get(a.order_id)
            sd = manual_stage_dates(_rfq_for_order(s, o) if o else None, o)
            # 세금계산서 발행 표시(옛 10단계) → 없으면 AR 청구일
            return _month_key(sd.get("tax") or (str(a.invoice_date) if a.invoice_date else ""))

        # ── Orders Won — statistics() order_series 와 동일 로직 ──
        won = {"USD": 0.0, "KRW": 0.0}
        won_rows = []
        for o in order_map.values():
            mo = _month_key(o.date or (o.created_at.isoformat() if o.created_at else ""))
            if mo != cur_month:
                continue
            qtn = s.query(Quotation).filter_by(id=o.quotation_id).first() if o.quotation_id else None
            if qtn:
                bucket = _cur2(qtn.currency)
                amt = _quotation_total(qtn.items or [], getattr(qtn, "discount_pct", 0) or 0)
                src = f"quotation #{qtn.id} · currency={qtn.currency!r}"
            else:
                bucket = _cur2(getattr(o, "currency", None) or "USD")
                amt = _order_total(o)
                src = f"no quotation → order.currency={getattr(o, 'currency', None)!r}"
            won[bucket] += amt
            won_rows.append({
                "ref": o.po_no or f"order#{o.id}",
                "customer": cust.get(o.customer_id, "—"),
                "date": o.date or "",
                "bucket": bucket,
                "amount": round(amt, 2),
                "source": src,
                # USD 버킷에 10만 넘게 들어간 행 = 통화 오염 유력 용의자
                "suspect": bool(bucket == "USD" and amt > 100000),
            })
        won_rows.sort(key=lambda x: -x["amount"])

        # ── Quoted — quote_series 와 동일 로직 ──
        quoted = {"USD": 0.0, "KRW": 0.0}
        q_rows = []
        for q in s.query(Quotation).all():
            mo = _month_key(getattr(q, "sent_at", None) or q.sent_date or q.date or "")
            if mo != cur_month:
                continue
            bucket = _cur2(q.currency)
            amt = _quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0)
            quoted[bucket] += amt
            q_rows.append({
                "ref": q.qtn_no or f"qtn#{q.id}",
                "bucket": bucket,
                "raw_currency": q.currency,
                "amount": round(amt, 2),
            })
        q_rows.sort(key=lambda x: -x["amount"])

        # ── Revenue — rev_series(세금계산서 발행월) 와 동일 로직 ──
        rev = {"USD": 0.0, "KRW": 0.0}
        r_rows = []
        for a in s.query(ARRecord).all():
            mo = _issue_month(a)
            bucket = _cur2(a.currency)
            in_month = (mo == cur_month)
            if in_month:
                rev[bucket] += float(a.invoice_amount or 0)
            r_rows.append({
                "ref": a.ci_no or f"ar#{a.id}",
                "issue_month": mo or "(발행일 없음)",
                "bucket": bucket,
                "amount": round(float(a.invoice_amount or 0), 2),
                "counted": in_month,
            })
        r_rows.sort(key=lambda x: -x["amount"])

        return {
            "month": cur_month,
            "orders_won": {"rows": won_rows, "total": {k: round(v, 2) for k, v in won.items()}},
            "quoted": {"rows": q_rows, "total": {k: round(v, 2) for k, v in quoted.items()}},
            "revenue": {"rows": r_rows, "total": {k: round(v, 2) for k, v in rev.items()}},
        }
    finally:
        s.close()
