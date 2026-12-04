"""K-Maris TMS — quotation routes (split from admin_api.py; behavior unchanged)."""
from __future__ import annotations

import re

from pydantic import BaseModel

from _core import (
    quote_line_ledger,
    quote_line_key,
    quote_sent_iso,
    rfq_round_no,
    round_of,
    round_rfq_ref,
    _doc_disposition,
    _doc_filename,
    _doc_vessel_name,
    Customer,
    CustomerQuoteCreate,
    CustomerQuoteUpdate,
    Depends,
    File,
    Form,
    HTTPException,
    List,
    Order,
    Quotation,
    QuotationEmailPreviewReq,
    QuotationStatus,
    RFQ,
    Response,
    UploadFile,
    User,
    VendorQuote,
    resolve_signature,
    signature_html_for,
    Vessel,
    _apply_owner_filter,
    _base_meta,
    _enum_val,
    _first_rfq_iso,
    _kst_iso,
    _next_kmaris_quotation_no,
    _pipeline_stage,
    _project_no_map,
    _quotation_total,
    _rfq_no_disp,
    _status_label,
    app,
    cached_aggregate,
    is_option_row,
    build_payload,
    make_document_xlsx,
    date,
    datetime,
    generate_pdf,
    get_current_user,
    get_session,
    os,
    quotation_email_body,
    quotation_email_subject,
    require_token,
    send_email,
    default_from,
    USD_KRW_RATE,
    usd_krw_rate,
)
from services import clause_suggest as _clause
from services.fx import get_rates
from services.kmaris_docs import is_charge_row, line_range_text, quotation_validity_text
from services.mail_compose import build_attachments, compose_body, compose_parts
from services.item_ledger import apply_line_categories


@app.get("/api/admin/fx-rate", dependencies=[Depends(require_token)])
def fx_rate(date: str = "", cur: str = "USD"):
    """해당일의 고시환율(수출입은행) 조회. cur↔KRW 환율(1 cur = ? KRW).

    rate 는 계산에 쓰는 매매기준율이고, tts/ttb 는 화면에 참고로 함께 보여주는
    '살 때(전신환 보내실 때)/팔 때(전신환 받으실 때)' 값이다.
    조회 실패(주말·공휴일·인증키 미설정 등)면 고정환율로 폴백하고 source=fixed 로 알린다.
    프런트 '매매기준율' 토글에서 사용한다."""
    row, used, err = get_rates(date, cur)
    if row is not None:
        # unit — JPY(100) 처럼 100단위로 고시되는 통화의 단위. 1단위당 환율은 rate/unit.
        return {"rate": round(row["base"], 4), "unit": row.get("unit", 1),
                "tts": row["tts"], "ttb": row["ttb"], "reason": "",
                "date_used": used, "cur": (cur or "USD").upper(), "source": "exim"}
    # 폴백 사유(no_key·bad_key·quota·network·no_data)를 그대로 실어 보낸다 —
    # 참고 시세가 안 보일 때 무엇을 고쳐야 하는지가 화면에서 바로 드러난다.
    # 폴백 값은 **USD 고정환율**이다 — 요청 통화가 USD 가 아니면 이 값을 환산에 쓰면 안 된다
    # (source=fixed 로 구분해 두는 이유). 참고 표시용으로만 쓴다.
    return {"rate": USD_KRW_RATE, "unit": 1, "tts": None, "ttb": None, "reason": err,
            "date_used": "", "cur": (cur or "USD").upper(), "source": "fixed"}



_TERM_VALUE_KEYS = ("incoterms", "delivery_place", "payment_terms", "packing", "warranty")


@app.get("/api/admin/term-values", dependencies=[Depends(require_token)])
@cached_aggregate()
def term_values():
    """거래조건 칸의 선택지 — 지금까지 문서(받은 견적·고객 견적·오더·발주서)에 적힌 값.

    Place 선택지가 코드에 박힌 셋(Busan·Incheon·named port)뿐이라 벤더가 "Shanghai, China"
    로 보내도 목록에 없었다. 한 번이라도 쓴 값은 다음부터 목록에 선다 — 많이 쓴 순.
    """
    from collections import Counter
    from db.models import PurchaseOrder

    counts = {k: Counter() for k in _TERM_VALUE_KEYS}
    shown: dict[str, dict[str, str]] = {k: {} for k in _TERM_VALUE_KEYS}
    s = get_session()
    try:
        for model in (VendorQuote, Quotation, Order, PurchaseOrder):
            for (t,) in s.query(model.terms).all():
                if not isinstance(t, dict):
                    continue
                for k in _TERM_VALUE_KEYS:
                    v = " ".join(str(t.get(k) or "").split())
                    if not v or len(v) > 120:
                        continue
                    key = v.casefold()   # 대소문자만 다른 것은 한 값 — 처음 본 표기로 보인다
                    counts[k][key] += 1
                    shown[k].setdefault(key, v)
    finally:
        s.close()
    return {k: [shown[k][x] for x, _ in counts[k].most_common(40)] for k in _TERM_VALUE_KEYS}


@app.get("/api/admin/remark-history", dependencies=[Depends(require_token)])
@cached_aggregate()
def remark_history(rfq_id: int = 0):
    """Remark 칸의 '이전 문서에서 불러오기' 목록 — 이 프로젝트(딜) 문서에 적힌 Remark 를 줄 단위로.

    전체 문서에서 모으면 너무 많아서 딜 하나로 좁힌다: 그 딜의 고객 견적·고객 P/O(오더)·
    발주서·받은 견적. 같은 문장(공백·대소문자만 다른 것 포함)은 하나로 묶고 최근에 쓴 순.
    """
    from db.models import PurchaseOrder, VendorRFQ

    if not rfq_id:
        return []
    acc: dict[str, dict] = {}
    s = get_session()
    try:
        qtn_ids = [i for (i,) in s.query(Quotation.id).filter(Quotation.rfq_id == rfq_id).all()]
        ord_q = s.query(Order.id).filter(Order.rfq_id == rfq_id)
        if qtn_ids:
            ord_q = s.query(Order.id).filter((Order.rfq_id == rfq_id) | Order.quotation_id.in_(qtn_ids))
        ord_ids = [i for (i,) in ord_q.all()]
        sources = [
            ("QTN", s.query(Quotation.terms, Quotation.qtn_no, Quotation.created_at)
                     .filter(Quotation.rfq_id == rfq_id)),
            ("VQ", s.query(VendorQuote.terms, VendorQuote.vendor_quote_no, VendorQuote.created_at)
                    .join(VendorRFQ, VendorRFQ.id == VendorQuote.vendor_rfq_id)
                    .filter(VendorRFQ.rfq_id == rfq_id)),
        ]
        if ord_ids:
            sources += [
                ("ORD", s.query(Order.terms, Order.po_no, Order.created_at).filter(Order.id.in_(ord_ids))),
                ("PO", s.query(PurchaseOrder.terms, PurchaseOrder.po_no, PurchaseOrder.created_at)
                        .filter(PurchaseOrder.order_id.in_(ord_ids))),
            ]
        for kind, q in sources:
            for t, no, at in q.all():
                if not isinstance(t, dict):
                    continue
                day = at.strftime("%Y-%m-%d") if at else ""
                for line in str(t.get("remarks") or "").splitlines():
                    text = " ".join(line.split())
                    if not text or len(text) > 500:
                        continue
                    row = acc.setdefault(text.casefold(), {"text": text, "n": 0, "kinds": [], "last": "", "doc": ""})
                    row["n"] += 1
                    if kind not in row["kinds"]:
                        row["kinds"].append(kind)
                    if day >= row["last"]:
                        row["last"], row["doc"] = day, (no or "")
    finally:
        s.close()
    return sorted(acc.values(), key=lambda r: (r["last"], r["n"]), reverse=True)


class ClauseSuggestIn(BaseModel):
    text: str = ""
    kind: str = "remark"   # remark | terms — 견적서의 어느 섹션에 실을 문장인가
    single: bool = False   # 이미 적힌 한 행을 문장으로 — 여러 항목으로 나누지 않는다
    lang: str = "en"       # en = 영문 문장으로, ko = 국문 문장으로(한영 전환)


@app.post("/api/admin/clause-suggest", dependencies=[Depends(require_token)])
def clause_suggest(body: ClauseSuggestIn):
    """메모 → Remark / T&C 문장 추천(Claude) — 국문→영문(lang=en) 또는 영문→국문(lang=ko). 저장하지 않는다."""
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Type something first.")
    if len(text) > _clause.MAX_CHARS:
        raise HTTPException(status_code=400, detail=f"Too long — keep it under {_clause.MAX_CHARS} characters.")
    try:
        return {"points": _clause.suggest(text, "terms" if body.kind == "terms" else "remark", body.single,
                                          "ko" if body.lang == "ko" else "en")}
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=f"Suggestion failed: {exc}") from exc


@app.get("/api/admin/quotation/next-no", dependencies=[Depends(require_token)])
def next_quotation_no_endpoint(rfq_id: int | None = None):
    """자동채번 미리보기 — 다음에 생성될 Quotation No.(KMS-QUO-yymm-nnn). 할당하지 않음.
    ('/quotation/{...}' 라우트보다 먼저 등록해 경로 충돌을 피한다.)

    rfq_id 를 주면 번호 칸 드롭다운에 띄울 추천도 함께 돌려준다 — 이 딜에 이미 낸 견적의
    개정본("KMS-QUO-2610-020 revised"). 번호 체계를 손으로 치다 흐트러뜨리지 않게 하려는 것."""
    s = get_session()
    try:
        auto = _next_kmaris_quotation_no(s)
        out = {"qtn_no": auto}
        if rfq_id:
            out["suggestions"] = _revised_qtn_suggestions(s, rfq_id, auto)
            # 이 딜에 이미 낸 견적 — 새 번호를 정할 때 옆에 보이고, 그중 하나를 골라
            # 내용을 그대로 옮겨 재견적(할인만 바꿔 다시 내는 일)을 시작할 수 있게.
            rows = (s.query(Quotation).filter(Quotation.rfq_id == rfq_id)
                    .order_by(Quotation.id.desc()).all())
            out["existing"] = [{
                "id": q.id,
                "qtn_no": q.qtn_no or "",
                "sent": (q.sent_at or q.sent_date or q.date or "")[:10],
                "currency": q.currency or "USD",
                "amount": round(_quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0), 2),
                "discount_pct": float(getattr(q, "discount_pct", 0) or 0),
                "status": _enum_val(q.status) if q.status else "",
            } for q in rows]
        return out
    finally:
        s.close()


_REV_TAIL = re.compile(r"\s*(?:revised|rev\.?)\s*\d*\s*$", re.I)
_QTN_NO = re.compile(r"^KMS-QUO-(\d{4})-(\d+)$", re.I)


def _revised_qtn_suggestions(s, rfq_id: int, auto: str) -> list[dict]:
    """딜의 기존 견적마다 개정 번호 추천. 이미 쓰인 번호는 건너뛰어 'revised 2'·'revised 3'…
    번호의 yymm 이 이번 달과 다르면 이번 달 yymm 으로 바꾼 것도 함께(기존 순번은 유지)."""
    cur_yymm = auto[len("KMS-QUO-"):len("KMS-QUO-") + 4]
    taken = {str(n or "").strip().upper() for (n,) in s.query(Quotation.qtn_no).all() if n}
    out: list[dict] = []
    seen: set[str] = set()

    def revised(base: str) -> str:
        cand = f"{base} revised"
        n = 2
        while cand.upper() in taken:
            cand = f"{base} revised {n}"
            n += 1
        return cand

    rows = (s.query(Quotation.qtn_no).filter(Quotation.rfq_id == rfq_id)
            .order_by(Quotation.id.desc()).all())
    for (no,) in rows:
        base = _REV_TAIL.sub("", str(no or "").strip())
        if not base:
            continue
        bases = [base]
        m = _QTN_NO.match(base)
        if m and m.group(1) != cur_yymm:
            bases.append(f"KMS-QUO-{cur_yymm}-{m.group(2)}")
        for b in bases:
            v = revised(b)
            if v.upper() in seen:
                continue
            seen.add(v.upper())
            out.append({"qtn_no": v, "note": f"revision of {no}"})
    return out


@app.get("/api/admin/quotation-overview", dependencies=[Depends(require_token)])
def quotation_overview(customer_id: int | None = None,
                       mine: int = 0, assignee: int | None = None,
                       user: dict = Depends(get_current_user)):
    """Customer Quotation 현황 — 견적 목록(고객/선박/금액/상태/파이프라인)."""
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        user_names = {u.id: u.username for u in s.query(User).all()}
        rfqs_all = s.query(RFQ).all()
        rfq_map = {r.id: r for r in rfqs_all}
        rfq_nos = {r.id: _rfq_no_disp(r.rfq_no) for r in rfqs_all}
        rfq_wt = {r.id: r.work_type for r in rfqs_all}

        q = s.query(Quotation)
        if customer_id:
            q = q.filter(Quotation.customer_id == customer_id)
        q = _apply_owner_filter(q, Quotation, user, mine, assignee)

        rows = []
        for qt in q.order_by(Quotation.id.desc()).all():
            stage = _pipeline_stage(s, qt.rfq_id) if qt.rfq_id else 0
            rows.append({
                "id": qt.id,
                "rfq_id": qt.rfq_id,
                "qtn_no": qt.qtn_no,
                "rfq_no": rfq_nos.get(qt.rfq_id, "") if qt.rfq_id else "",
                "customer": cust_names.get(qt.customer_id, "—"),
                "assignee": (user_names.get(getattr(rfq_map.get(qt.rfq_id), "created_by", None), "") or "") if qt.rfq_id else "",
                "assignee_id": (getattr(rfq_map.get(qt.rfq_id), "created_by", None) or 0) if qt.rfq_id else 0,
                "project_title": (getattr(rfq_map.get(qt.rfq_id), "project_title", None) or "") if qt.rfq_id else "",
                "contact_person": (getattr(rfq_map.get(qt.rfq_id), "contact_person", None) or "") if qt.rfq_id else "",
                "vessel": vessel_names.get(qt.vessel_id, "") if qt.vessel_id else "",
                "currency": qt.currency or "USD",
                "amount": round(_quotation_total(qt.items or [], getattr(qt, "discount_pct", 0) or 0), 2),
                "item_count": len([i for i in (qt.items or []) if not is_option_row(i)]),
                "status": _enum_val(qt.status),
                "level": _enum_val(qt.follow_up_level) if qt.follow_up_level else "",
                "valid_until": qt.valid_until or "",
                "sent_at": getattr(qt, "sent_at", None) or "",
                "sent_date": getattr(qt, "sent_at", None) or qt.sent_date or "",
                "date": qt.date or "",
                # 재요청이 있던 딜에서 이 견적이 몇 번째 RFQ 것인가(0 = 재요청 없음).
                "round": (round_of(rfq_map[qt.rfq_id], quote_sent_iso(qt))
                          if qt.rfq_id in rfq_map and rfq_round_no(rfq_map[qt.rfq_id]) > 1 else 0),
                "rfq_round": rfq_round_no(rfq_map[qt.rfq_id]) if qt.rfq_id in rfq_map else 1,
                "stage": stage,
                "pipeline": _status_label(stage, rfq_wt.get(qt.rfq_id)) if stage else "",
                # 공통 식별 컬럼
                "work_type": (_enum_val(rfq_wt.get(qt.rfq_id)) if rfq_wt.get(qt.rfq_id) else "부품공급"),
                "first_rfq_at": _first_rfq_iso(rfq_map.get(qt.rfq_id)),
                "project_no": _project_no_map(s).get(qt.rfq_id, "") if qt.rfq_id else "",
            })
        return {"rows": rows}
    finally:
        s.close()


@app.post("/api/admin/rfq/{rfq_id}/customer-quote",
          dependencies=[Depends(require_token)])
def create_customer_quote(rfq_id: int, body: CustomerQuoteCreate,
                          user: dict = Depends(get_current_user)):
    """Customer Quote 발신. 품목 단위 items가 있으면 그대로 저장한다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")

        items = body.items
        if not items:
            amount = float(body.amount or 0)
            items = [{"amount": amount, "qty": 1, "unit_price": amount}]

        terms = dict(body.terms or {})
        if body.remarks and not terms.get("remarks"):
            terms["remarks"] = body.remarks

        # 번호: 수동 입력값이 있으면 사용(중복 검사), 비우면 자동 채번(KMS-QUO-yymm-nnn).
        qtn_no = (body.qtn_no or "").strip() or None
        if qtn_no and s.query(Quotation).filter_by(qtn_no=qtn_no).first():
            raise HTTPException(status_code=409, detail="Quotation No. already exists.")
        if not qtn_no:
            qtn_no = _next_kmaris_quotation_no(s)
        sent_at = (body.sent_at or "").strip()
        qtn = Quotation(
            qtn_no=qtn_no,
            rfq_id=rfq.id,
            customer_id=rfq.customer_id,
            vessel_id=rfq.vessel_id,
            currency=(body.currency or "USD"),
            cost_currency=(body.cost_currency or None),
            round_digits=body.round_digits,
            margin_pct=body.margin_pct,
            discount_pct=(body.discount_pct or 0.0),
            fx_rate=body.fx_rate,
            vendor_quote_id=(body.vendor_quote_id or None),  # 원가 출처로 고른 벤더 견적
            status=QuotationStatus.SENT,
            valid_until=body.valid_until,
            items=items,
            terms=terms,
            date=date.today().strftime("%Y-%m-%d"),
            sent_date=(sent_at[:10] if sent_at else date.today().strftime("%Y-%m-%d")),
            sent_at=(sent_at or None),
            created_by=(user.get("id") or None),   # 담당자 = 발행한 내부 직원
        )
        s.add(qtn)
        # 라인에서 고른 분류(선택)를 품목 마스터에 반영 — 뒤에 다시 배정할 일을 없앤다.
        apply_line_categories(s, items)
        s.commit()
        return {"ok": True, "id": qtn.id, "qtn_no": qtn.qtn_no or ""}
    finally:
        s.close()


@app.get("/api/admin/quotation/{qtn_id}", dependencies=[Depends(require_token)])
def customer_quotation_detail(qtn_id: int):
    """Customer Quotation 1건 상세 — 원본 품목(cost/margin 등)·거래조건 포함."""
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        cust = s.query(Customer).filter_by(id=qtn.customer_id).first()
        # 선박은 문서와 같은 규칙으로 고른다(딜 우선) — 상세와 인쇄물이 달라지지 않게.
        vessel, rfq = _deal_vessel(s, qtn)
        # 원가 출처로 선택해 둔 벤더 견적(있으면) — 편집기 드롭다운 시드·문서 표기용.
        vq_id = getattr(qtn, "vendor_quote_id", None)
        vq = s.query(VendorQuote).filter_by(id=vq_id).first() if vq_id else None
        return {
            "id": qtn.id,
            "qtn_no": qtn.qtn_no,
            "rfq_id": qtn.rfq_id,
            "vendor_quote_id": vq_id or None,
            "vendor_quote_no": (vq.vendor_quote_no if vq else "") or "",
            "assignee_id": (rfq.created_by or 0) if rfq else 0,
            "rfq_no": _rfq_no_disp(rfq.rfq_no) if rfq else "",
            **_base_meta(s, rfq),   # 공통 기본정보(고객·선박·업무·Project No.·최초 RFQ)
            "currency": qtn.currency or "USD",
            "cost_currency": getattr(qtn, "cost_currency", None) or "",
            "round_digits": getattr(qtn, "round_digits", None),
            # Pricing 밴드 기본 마진 — 저장 전 견적(옛 데이터)은 null 이라 화면에서 품목 마진으로 시드한다.
            "margin_pct": getattr(qtn, "margin_pct", None),
            "discount_pct": getattr(qtn, "discount_pct", 0) or 0,
            "fx_rate": getattr(qtn, "fx_rate", None),
            "amount": round(_quotation_total(qtn.items or [], getattr(qtn, "discount_pct", 0) or 0), 2),
            "valid_until": qtn.valid_until or "",
            "status": _enum_val(qtn.status),
            "level": _enum_val(qtn.follow_up_level) if qtn.follow_up_level else "",
            "sent_at": getattr(qtn, "sent_at", None) or "",
            "sent_date": getattr(qtn, "sent_at", None) or qtn.sent_date or "",
            "date": qtn.date or "",
            "terms": qtn.terms or {},
            "items": qtn.items or [],
            # 고객 정보에 등록된 기본 결제조건(상세 편집 시 payment_terms 기본값용)
            "default_payment_terms": (getattr(cust, "payment_terms", None) or "") if cust else "",
        }
    finally:
        s.close()


@app.put("/api/admin/quotation/{qtn_id}", dependencies=[Depends(require_token)])
def update_customer_quotation(qtn_id: int, body: CustomerQuoteUpdate):
    """Customer Quotation 수정 — 통화·유효기간·상태·거래조건·품목 교체."""
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        # 딜에 선박이 (뒤늦게) 등록·변경됐으면 저장하는 김에 사본도 맞춘다 — 목록의
        # Vessel 칸도 같은 값을 읽는다. 문서 자체는 _deal_vessel 로 이미 딜을 따른다.
        if qtn.rfq_id:
            _rfq = s.query(RFQ).filter_by(id=qtn.rfq_id).first()
            if _rfq and _rfq.vessel_id and qtn.vessel_id != _rfq.vessel_id:
                qtn.vessel_id = _rfq.vessel_id
        if body.qtn_no is not None:
            qtn_no = body.qtn_no.strip()
            if qtn_no:
                dup = s.query(Quotation).filter(Quotation.qtn_no == qtn_no, Quotation.id != qtn_id).first()
                if dup:
                    raise HTTPException(status_code=409, detail="Quotation No. already exists.")
                qtn.qtn_no = qtn_no
        if body.sent_at is not None:
            sent_at = body.sent_at.strip()
            qtn.sent_at = sent_at or None
            qtn.sent_date = sent_at[:10] if sent_at else None
        if body.currency is not None:
            qtn.currency = body.currency or "USD"
        if body.cost_currency is not None:
            qtn.cost_currency = body.cost_currency or None
        if body.round_digits is not None:
            qtn.round_digits = body.round_digits
        if body.margin_pct is not None:
            qtn.margin_pct = body.margin_pct
        if body.discount_pct is not None:
            qtn.discount_pct = body.discount_pct
        if body.fx_rate is not None:
            qtn.fx_rate = body.fx_rate
        # 벤더 견적 링크 — 명시적으로 전송된 경우에만 갱신(null 이면 링크 해제). 다른 필드처럼
        # "값이 없으면 건너뛰기"로 하면 수동입력(=해제) 저장이 반영되지 않으므로 field-set 로 판별.
        if "vendor_quote_id" in body.model_fields_set:
            qtn.vendor_quote_id = body.vendor_quote_id or None
        if body.valid_until is not None:
            qtn.valid_until = body.valid_until or None
        if body.terms is not None:
            qtn.terms = body.terms
        if body.items is not None:
            qtn.items = body.items
            apply_line_categories(s, qtn.items)
        if body.status is not None and body.status.strip():
            try:
                qtn.status = QuotationStatus(body.status.strip())
            except ValueError:
                pass
        s.commit()
        return {"ok": True, "qtn_no": qtn.qtn_no}
    finally:
        s.close()


@app.delete("/api/admin/quotation/{qtn_id}", dependencies=[Depends(require_token)])
def delete_customer_quotation(qtn_id: int):
    """Customer Quotation 삭제 — 오더로 진행된 견적은 거부한다."""
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        if s.query(Order).filter_by(quotation_id=qtn_id).first():
            raise HTTPException(status_code=400,
                detail="이미 오더로 진행된 견적입니다. 삭제할 수 없습니다.")
        qtn_no = qtn.qtn_no
        s.query(Quotation).filter_by(id=qtn_id).delete(synchronize_session=False)
        s.commit()
        return {"ok": True, "qtn_no": qtn_no}
    finally:
        s.close()


def _deal_vessel(s, qtn):
    """견적서에 인쇄할 선박 — 딜(RFQ)에 등록된 선박이 먼저다.

    Quotation.vessel_id 는 발행 시점에 딜에서 베껴 둔 사본이라, 선박을 나중에 넣거나
    고치면 사본만 옛것으로 남는다. 편집기의 Ship Name 칸은 딜 값을 그대로 보여주므로
    (읽기전용), 화면과 종이가 어긋나지 않으려면 문서도 딜을 따라야 한다.
    RFQ 없이 만든 견적서만 제 사본을 쓴다."""
    rfq = s.query(RFQ).filter_by(id=qtn.rfq_id).first() if getattr(qtn, "rfq_id", None) else None
    vid = (rfq.vessel_id if rfq else None) or qtn.vessel_id
    return (s.query(Vessel).filter_by(id=vid).first() if vid else None), rfq


def _quotation_payload(s, qtn):
    """견적서 문서(PDF/Excel) payload — 고객·선박·품목·약관 + 헤더 문서필드.
    Messrs·Attn.·Ref No. 는 terms JSON 에 저장(비어 있으면 담당자/고객 RFQ No. 로 시드)."""
    cust = s.query(Customer).filter_by(id=qtn.customer_id).first()
    vessel, rfq = _deal_vessel(s, qtn)
    project_title = (getattr(rfq, "project_title", None) or "") if rfq else ""
    tm = qtn.terms or {}
    ref_no = tm.get("ref_no") or (round_rfq_ref(rfq, quote_sent_iso(qtn)) if rfq else "")
    attn = tm.get("attn") or (getattr(cust, "contact", None) or "" if cust else "")
    messrs = tm.get("messrs") or ""
    return build_payload(
        doc_no=qtn.qtn_no,
        date=qtn.date or date.today().isoformat(),
        customer=cust,
        vessel=vessel,
        items=qtn.items or [],
        terms=tm,
        currency=qtn.currency or "USD",
        vat_rate=qtn.vat_rate or 0.0,
        valid_until=qtn.valid_until or "",
        discount_pct=getattr(qtn, "discount_pct", 0) or 0.0,
        project_title=project_title,
        ref_no=ref_no,
        attn=attn,
        messrs=messrs,
        cost_currency=(qtn.cost_currency or qtn.currency or "USD"),
        fx_rate=(getattr(qtn, "fx_rate", None) or usd_krw_rate()),
        round_digits=getattr(qtn, "round_digits", None),
    )


@app.get("/api/admin/quotations/{qtn_id}/pdf", dependencies=[Depends(require_token)])
def quotation_pdf(qtn_id: int, doc_type: str = "quotation"):
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        payload = _quotation_payload(s, qtn)
        pdf = generate_pdf(doc_type, payload)
        return Response(
            content=pdf,
            media_type="application/pdf",
            headers={
                "Content-Disposition": _doc_disposition(_doc_filename(qtn.qtn_no, "pdf", _doc_vessel_name(payload))),
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
            },
        )
    finally:
        s.close()


def _combined_quotation_payload(s, rfq_id: int, ids: str):
    """한 딜의 고객 견적 여러 장을 한 장으로 — 확인·출력용 통합본(저장하지 않는다).

    품목 하나에 한 줄. 같은 품목(lid)을 뒤 견적이 값을 매겨 다시 냈으면(빠뜨린 품목만
    따로 낸 재견적 등) 뒤 견적의 줄이 앞 견적의 그 자리를 갈음한다 — 0원·제외 줄은
    갈음하지 않는다. 다른 견적에서 온 줄은 Remark 에 그 견적번호를 적어 출처가 보이게
    한다. 머리글·약관은 가장 먼저 낸 견적의 것을 쓴다."""
    q = s.query(Quotation).filter(Quotation.rfq_id == rfq_id)
    want = [int(x) for x in (ids or "").split(",") if x.strip().isdigit()]
    if want:
        q = q.filter(Quotation.id.in_(want))
    qtns = sorted(q.all(), key=lambda x: x.id)
    if not qtns:
        raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
    curs = {(x.currency or "USD").upper() for x in qtns}
    if len(curs) > 1:
        raise HTTPException(status_code=400,
                            detail=f"통화가 다른 견적은 합칠 수 없습니다: {', '.join(sorted(curs))}")
    base = qtns[0]

    def priced(it: dict) -> bool:
        if it.get("excluded"):
            return False
        try:
            if it.get("amount") not in (None, ""):
                return float(it["amount"]) != 0
            return float(it.get("unit_price") or 0) * float(it.get("qty") or 1) != 0
        except (TypeError, ValueError):
            return False

    order: list[str] = []
    lines: dict[str, dict] = {}
    src: dict[str, int] = {}          # 줄 열쇠 → 그 줄을 낸 견적 id(라인 표시·조건 풀이용)
    for x in qtns:
        seen_lid: dict[str, int] = {}
        for i, it in enumerate(x.items or []):
            if not isinstance(it, dict):
                continue
            lid = str(it.get("lid") or "").strip()
            if lid and not is_option_row(it):
                # 같은 견적 안에 같은 lid 가 여럿(대안 줄) — 몇 번째인지까지 열쇠에 넣어야
                # 대안 줄이 본 줄을 덮어 사라지지 않는다.
                n = seen_lid.get(lid, 0)
                seen_lid[lid] = n + 1
                key = f"{lid}#{n}"
            else:
                key = f"{x.id}#{i}"
            row = dict(it)
            if x.id != base.id:
                tag = f"per {x.qtn_no}"
                row["remark"] = f"{row.get('remark') or ''}\n{tag}".strip()
            if key not in lines:
                order.append(key)
                lines[key] = row
                src[key] = x.id
            elif priced(it):
                lines[key] = row
                src[key] = x.id
    keyed = [(k, lines[k]) for k in order]

    # 라인(L) 번호 순서로 세운다 — 견적 순서대로 붙이면 재견적 품목이 엉뚱한 자리에 선다.
    # RFQ 의 품목 순서가 첫째 기준, RFQ 에 없는 lid 는 번호로, lid 없는 줄(운임 등)은 맨 뒤.
    # 옵션 블록이 있는 견적은 줄의 자리가 곧 블록이라 건드리지 않는다.
    rfq = s.query(RFQ).filter_by(id=rfq_id).first()
    rank = {str(it.get("lid") or ""): n for n, it in enumerate((rfq.items or []) if rfq else [])
            if isinstance(it, dict) and it.get("lid")}

    def lid_num(lid: str) -> int:
        m = re.search(r"(\d+)$", lid)
        return int(m.group(1)) if m else 10 ** 6

    def sort_key(pair):
        lid = str(pair[1].get("lid") or "").strip()
        if not lid or is_charge_row(pair[1]):   # 운임 등 부대비용은 L번호를 달았어도 맨 뒤
            return (2, 0)
        return (0, rank[lid]) if lid in rank else (1, lid_num(lid))

    if not any(is_option_row(it) for _, it in keyed):
        keyed.sort(key=sort_key)   # 안정 정렬 — 같은 라인의 대안 줄, lid 없는 줄은 제 차례 유지
    items = [it for _, it in keyed]

    # 견적별로 이 통합본에 실린 라인 — Remark 머리표와 조건 풀이에 쓴다.
    lids_of: dict[int, list[str]] = {}
    for k, it in keyed:
        lid = str(it.get("lid") or "").strip()
        if lid and lid not in lids_of.setdefault(src[k], []):
            lids_of[src[k]].append(lid)

    def lid_key(l: str):
        return (rank.get(l, 10 ** 6), lid_num(l))

    def lids_label(*qids: int) -> str:
        """견적 여럿의 라인을 합쳐 라인 순서로 — 이어진 번호는 범위로 접는다."""
        got = sorted({l for q in qids for l in (lids_of.get(q) or [])}, key=lid_key)
        return line_range_text(got)

    def first_lid(*qids: int):
        got = [lid_key(l) for q in qids for l in (lids_of.get(q) or [])]
        return min(got) if got else (10 ** 7, 0)

    # 라인 번호 없는 줄(운임·포장비 등)은 그 견적서에 딸린 줄이다 — 여러 장을 합치면 어느
    # 품목들의 운임인지 흐려지므로, 그 견적이 실은 라인을 품명 뒤에 붙인다. 운임에 L번호를
    # 직접 달면 같은 L의 품목과 대안/세트 묶음이 돼 합계·소싱보드가 틀어지므로 표기만 한다.
    if len(qtns) > 1:
        for k, it in keyed:
            if is_option_row(it) or str(it.get("lid") or "").strip():
                continue
            lab = lids_label(src[k])
            desc = str(it.get("description") or "").strip()
            if lab and "[L" not in desc:
                it["description"] = f"{desc} [{lab}]".strip()

    payload = _quotation_payload(s, base)
    payload["items"] = items
    nos = [x.qtn_no for x in qtns if x.qtn_no]
    if len(nos) > 1:
        payload["doc_no"] = " + ".join(nos)
    terms = dict(payload.get("terms") or {})
    multi = len(qtns) > 1
    seen, notes = set(), []
    # 라인 순서로 — 견적을 낸 차례가 아니라 그 견적이 실은 첫 라인의 차례대로 적는다.
    for x in sorted(qtns, key=lambda q: first_lid(q.id)):
        # 견적 단위 Remark 는 어느 품목 얘기인지 흐려진다 — 그 견적이 실은 라인을 앞에 붙인다.
        tag = lids_label(x.id) if multi else ""
        for line in str((x.terms or {}).get("remarks") or "").splitlines():
            t = line.strip()
            if not t:
                continue
            if tag and not t.startswith("["):
                t = f"[{tag}] {t}"
            if t not in seen:
                seen.add(t)
                notes.append(t)
    if len(nos) > 1:
        notes.append(f"Consolidated copy of {', '.join(nos)} — where an item was re-quoted, "
                     "the later quotation applies.")
    terms["remarks"] = "\n".join(notes)

    # 견적마다 다른 조건(유효기간·인도 조건) — 같으면 한 문장, 다르면 라인 묶음별로 풀어 쓴다.
    if multi:
        used = [x for x in qtns if lids_of.get(x.id)] or qtns

        def grouped(val_of) -> list[tuple[str, str]]:
            out: dict[str, list[int]] = {}
            for x in used:
                out.setdefault(val_of(x), []).append(x.id)
            ordered = sorted(out.values(), key=lambda qs: first_lid(*qs))
            vals = {tuple(qs): v for v, qs in out.items()}
            return [(vals[tuple(qs)], lids_label(*qs) or "other lines") for qs in ordered]

        def validity(x) -> str:
            vu = str(x.valid_until or "").strip()[:10]
            if vu:
                return f"until {vu}"
            t = quotation_validity_text("", str(x.date or ""))
            return t.removeprefix("Quotation validity: ").rstrip(".")

        override: dict[str, str] = {}
        vg = grouped(validity)
        if len(vg) > 1:
            override["validity"] = "Quotation validity: " + "; ".join(
                f"[{lab}] {v}" for v, lab in vg) + "."

        def delivery(x) -> str:
            tm = x.terms or {}
            return (f"{tm.get('incoterms') or 'EXW (Ex Works)'} "
                    f"{tm.get('delivery_place') or 'Busan, Republic of Korea'}")

        dg = grouped(delivery)
        if len(dg) > 1:
            override["delivery_term"] = "Delivery term (Incoterms 2020): " + "; ".join(
                f"[{lab}] {v}" for v, lab in dg) + "."
        if override:
            terms["clause_override"] = override
    payload["terms"] = terms
    return payload, (" + ".join(nos) if nos else "Quotation")


@app.get("/api/admin/rfq/{rfq_id}/quotations/combined/pdf", dependencies=[Depends(require_token)])
def combined_quotation_pdf(rfq_id: int, ids: str = ""):
    s = get_session()
    try:
        payload, name = _combined_quotation_payload(s, rfq_id, ids)
        return Response(
            content=generate_pdf("quotation", payload),
            media_type="application/pdf",
            headers={
                "Content-Disposition": 'attachment; filename="combined_quotation.pdf"',
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            },
        )
    finally:
        s.close()


@app.get("/api/admin/rfq/{rfq_id}/quotations/combined/xlsx", dependencies=[Depends(require_token)])
def combined_quotation_xlsx(rfq_id: int, ids: str = ""):
    s = get_session()
    try:
        payload, name = _combined_quotation_payload(s, rfq_id, ids)
        return Response(
            content=make_document_xlsx("quotation", payload),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": 'attachment; filename="combined_quotation.xlsx"',
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            },
        )
    finally:
        s.close()


@app.get("/api/admin/quotations/{qtn_id}/xlsx", dependencies=[Depends(require_token)])
def quotation_xlsx(qtn_id: int, doc_type: str = "quotation"):
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        payload = _quotation_payload(s, qtn)
        xlsx = make_document_xlsx(doc_type, payload)
        return Response(
            content=xlsx,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": _doc_disposition(_doc_filename(qtn.qtn_no, "xlsx", _doc_vessel_name(payload))),
                # 문서는 편집 때마다 새로 생성되므로 브라우저가 옛 파일을 캐시해
                # 다시 내려주지 않도록 캐시를 완전히 끈다.
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
            },
        )
    finally:
        s.close()


@app.post("/api/admin/quotations/{qtn_id}/email-preview", dependencies=[Depends(require_token)])
def quotation_email_preview(qtn_id: int, body: QuotationEmailPreviewReq,
                            user: dict = Depends(get_current_user)):
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        cust = s.query(Customer).filter_by(id=qtn.customer_id).first()
        lang = "kr" if body.lang in ("ko", "kr") else "en"
        return {
            "to": (cust.email if cust else "") or "",
            "from": default_from(),
            "subject": quotation_email_subject(qtn.qtn_no, lang),
            # 서명은 별도 필드로 내려보내고 본문에서는 뺀다(발송 시 다시 합쳐진다).
            "body": quotation_email_body(cust.name if cust else "Customer", qtn.qtn_no, "", lang,
                                         inline_signature=False),
            "signature": resolve_signature(s, user.get("id"), lang),
            "smtp_configured": bool(os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD")),
        }
    finally:
        s.close()


@app.post("/api/admin/quotations/{qtn_id}/send", dependencies=[Depends(require_token)])
def quotation_send(
    qtn_id: int,
    to: str = Form(...),
    subject: str = Form(""),
    body: str = Form(""),
    notes: str = Form(""),
    signature: str = Form(""),
    include_signature: bool = Form(True),
    cc: str = Form(""),
    from_email: str = Form(""),
    format: str = Form("pdf"),
    doc_type: str = Form("quotation"),
    include_document: bool = Form(True),
    files: List[UploadFile] = File(default=[]),
    user: dict = Depends(get_current_user),
):
    """견적서 이메일 발송 — 생성 문서(PDF/XLSX) + 사용자가 추가한 첨부.
    include_document=False 면 문서를 만들지 않고 본문(+업로드 첨부)만 보낸다."""
    s = get_session()
    try:
        qtn = s.query(Quotation).filter_by(id=qtn_id).first()
        if not qtn:
            raise HTTPException(status_code=404, detail="견적서를 찾을 수 없습니다.")
        if not to.strip():
            raise HTTPException(status_code=400, detail="수신자 이메일을 입력하세요.")
        generated = None
        if include_document:
            payload = _quotation_payload(s, qtn)
            if format == "xlsx":
                generated = (f"{qtn.qtn_no}.xlsx", make_document_xlsx(doc_type, payload))
            else:
                generated = (f"{qtn.qtn_no}.pdf", generate_pdf(doc_type, payload))
        # 저장된 표 서명(HTML)을 손대지 않고 그대로 쓰는 발송이면 HTML 파트에 그 표를
        # 붙인다. 서명을 화면에서 고쳤다면 None 이 돌아와 고친 평문이 그대로 나간다.
        mail_text, mail_html = compose_parts(
            body, notes, signature, include_signature,
            signature_html_for(s, user.get("id"), signature),
        )
        sent = send_email(
            to=to.strip(),
            subject=subject,
            body=mail_text,
            html_body=mail_html,
            attachments=build_attachments(generated, files),
            cc=cc.strip(),
            from_addr=from_email.strip(),
        )
        if not sent:
            raise HTTPException(status_code=400, detail="이메일 발송 실패 — SMTP 설정 또는 서버 상태를 확인하세요.")
        qtn.status = QuotationStatus.SENT
        # 사용자가 발송일시를 직접 입력했으면 보존하고, 비어 있을 때만 발송 시각으로 채운다.
        if not (getattr(qtn, "sent_at", None) or qtn.sent_date):
            qtn.sent_at = _kst_iso(datetime.utcnow())
            qtn.sent_date = qtn.sent_at[:10]
        s.commit()
        return {"ok": True, "sent_date": qtn.sent_at or qtn.sent_date}
    finally:
        s.close()


# ── 견적 줄 원장 ──────────────────────────────────────────────────────────────
class QuoteLineMark(BaseModel):
    keys: list[str]                 # 줄 열쇠(quote_line_key) — 화면이 원장에서 받은 그대로
    status: str                     # "lost" | "open"(다시 열기) | ""(표식 지우기)
    note: str = ""


@app.get("/api/admin/quotation-lines/{rfq_id}", dependencies=[Depends(require_token)])
def quotation_lines(rfq_id: int):
    """딜의 견적 줄 원장 — 견적별 줄 상태(발주·열림·놓침·만료)와 남은 금액."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ not found")
        return quote_line_ledger(s, rfq)
    finally:
        s.close()


@app.post("/api/admin/quotations/{qtn_id}/line-status", dependencies=[Depends(require_token)])
def mark_quotation_lines(qtn_id: int, body: QuoteLineMark, user: dict = Depends(get_current_user)):
    """견적 줄에 사람 표식(놓침 lost / 다시 열기 open)을 남기거나 지운다. 발주된 줄은 표식과
    무관하게 ordered 로 계산된다."""
    st = (body.status or "").strip().lower()
    if st not in ("lost", "open", ""):
        raise HTTPException(status_code=400, detail="status must be lost, open or empty")
    s = get_session()
    try:
        q = s.query(Quotation).filter_by(id=qtn_id).first()
        if not q:
            raise HTTPException(status_code=404, detail="Quotation not found")
        valid = {quote_line_key(it) for it in (q.items or []) if isinstance(it, dict)}
        marks = dict(q.line_status or {})
        now = _kst_iso(datetime.utcnow())
        who = (user or {}).get("username") or (user or {}).get("name") or ""
        for k in body.keys or []:
            if k not in valid:
                continue
            if st:
                marks[k] = {"status": st, "note": (body.note or "").strip(), "at": now, "by": who}
            else:
                marks.pop(k, None)
        q.line_status = marks   # JSON 컬럼은 새 dict 재할당
        s.commit()
        rfq = s.query(RFQ).filter_by(id=q.rfq_id).first() if q.rfq_id else None
        return quote_line_ledger(s, rfq) if rfq else {"quotes": []}
    finally:
        s.close()
