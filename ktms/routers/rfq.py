"""K-Maris TMS — rfq routes (split from admin_api.py; behavior unchanged)."""
from __future__ import annotations
import os
import re

from _core import (
    RfqItemIn,
    is_option_row,
    DealLineAward,
    RfqRoundAdd,
    _orders_for_rfq,
    line_id_of,
    live_quotations,
    live_vquotes,
    rfq_round_at,
    rfq_round_no,
    rfq_round_starts,
    round_of,
    stamp_doc_line_ids,
    Consultant,
    Customer,
    Depends,
    File,
    FollowUpLevel,
    _deal_identity,
    HTTPException,
    INTERNAL_STEPS,
    Order,
    Quotation,
    RFQ,
    RFQStatus,
    RfqAssignNo,
    RfqCreate,
    RfqLevelUpdate,
    RfqCancelUpdate,
    RfqUpdate,
    StageDateUpdate,
    StageNoteAdd,
    StageNoteDelete,
    StageNoteUpdate,
    UploadFile,
    User,
    Vendor,
    VendorQuote,
    VendorRFQ,
    Vessel,
    WorkType,
    usd_krw_rate,
    _apply_owner_filter,
    assign_line_ids,
    deal_used_line_ids,
    _assign_rfq_no,
    _close_reason_short,
    _next_kmaris_rfq_no,
    _coerce_work_type,
    _dual_money,
    _enum_val,
    _first_rfq_iso,
    _fmt_received,
    _item_view,
    _items_cost_total,
    cheapest_vendor_quote,
    _kst,
    _kst_iso,
    _new_tmp_rfq_no,
    _ocr_image_media_type,
    _pipeline_stage,
    _assign_project_code,
    _project_no_map,
    _quotation_total,
    _rfq_no_disp,
    _status_label,
    _total_amount,
    _vrfq_sent_iso,
    app,
    datetime,
    extract_text_from_pdf,
    get_current_user,
    get_session,
    log_stage_note,
    parse_rfq_fields,
    parse_rfq_pdf_document,
    PDF_DOC_MAX_BYTES,
    parse_rfq_image,
    require_token,
    steps_for,
)
from fastapi import BackgroundTasks, Form, UploadFile
from pydantic import BaseModel
from services.item_ledger import apply_line_categories
from services import mail_sync
from services import drive_svc, project_drive



@app.get("/api/admin/rfq-overview", dependencies=[Depends(require_token)])
def rfq_overview(customer_id: int | None = None, work_type: str | None = None,
                 mine: int = 0, assignee: int | None = None,
                 user: dict = Depends(get_current_user)):
    """RFQ 거래별 통합 현황 — Streamlit render_overview 와 동일한 행 데이터를 JSON으로."""
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
        user_names = {u.id: u.username for u in s.query(User).all()}

        q = s.query(RFQ).order_by(RFQ.id.desc())
        if customer_id:
            q = q.filter(RFQ.customer_id == customer_id)
        wt = _coerce_work_type(work_type)
        if wt is not None:
            q = q.filter(RFQ.work_type == wt)
        q = _apply_owner_filter(q, RFQ, user, mine, assignee)
        rfqs = q.all()

        rows = []
        for r in rfqs:
            stage = _pipeline_stage(s, r.id)

            vrfqs = (s.query(VendorRFQ).filter_by(rfq_id=r.id)
                     .order_by(VendorRFQ.id.desc()).all())
            if vrfqs:
                vr0 = vrfqs[0]
                vrfq_at = _fmt_received(_vrfq_sent_iso(vr0))
                # "2. Vendor RFQ 발신" 칼럼은 발송한 Vendor사 이름을 표시한다.
                _vnames = []
                for x in vrfqs:
                    nm = vendor_names.get(x.vendor_id, "—")
                    if nm not in _vnames:
                        _vnames.append(nm)
                vrfq_vendors = _vnames[0] + (f"  (외 {len(_vnames) - 1}곳)" if len(_vnames) > 1 else "")
            else:
                vrfq_at, vrfq_vendors = "", ""

            vrfq_ids = [x.id for x in vrfqs]
            vqs = (s.query(VendorQuote)
                   .filter(VendorQuote.vendor_rfq_id.in_(vrfq_ids))
                   .order_by(VendorQuote.id.desc()).all()
                   if vrfq_ids else [])
            if vqs:
                vq0 = vqs[0]
                _vq_no = getattr(vq0, "vendor_quote_no", None) or "—"
                vq_main = str(_vq_no) + (f"  (외 {len(vqs) - 1}건)" if len(vqs) > 1 else "")
                vq_at = _kst(vq0.created_at)
                # 매입(견적) 금액은 받은 견적 중 가장 싼 것(경쟁 견적이라 합산하지 않는다).
                # 파이프라인 목록과 같은 값이어야 하므로 같은 함수를 쓴다.
                _, vendor_amount = cheapest_vendor_quote(live_vquotes(r, vqs, vrfqs))
            else:
                vq_main, vq_at, vendor_amount = "", "", ""

            qtns = (s.query(Quotation).filter_by(rfq_id=r.id)
                    .order_by(Quotation.id.desc()).all())
            if qtns:
                qtn0 = qtns[0]
                qtn_main, qtn_at = qtn0.qtn_no, _kst(qtn0.created_at)
                # 매출(견적) 금액은 발행한 모든 고객 견적 합산(각기 다른 품목 담당).
                # 통화 혼재 시 USD 환산 합산 후 대표(최신) 견적 통화로 표기.
                _c_disp = (qtn0.currency or "USD").upper()
                _cust_usd_sum = 0.0
                for _q in live_quotations(r, qtns):   # 재요청이면 새 견적만 — 옛 견적을 더하지 않는다
                    _qc = (getattr(_q, "currency", None) or "USD").upper()
                    _qt = _quotation_total(_q.items or [], getattr(_q, "discount_pct", 0) or 0)
                    _cust_usd_sum += (_qt / usd_krw_rate()) if _qc == "KRW" else _qt
                customer_amount = (
                    _dual_money(_cust_usd_sum * usd_krw_rate(), "KRW")
                    if _c_disp == "KRW"
                    else _dual_money(_cust_usd_sum, "USD")
                )
            else:
                qtn_main, qtn_at, customer_amount = "", "", ""

            rows.append({
                "id": r.id,
                "customer_rfq_no": r.customer_rfq_no or "",
                # 공통 식별 컬럼(Deal identity): customer·vessel·assignee·level·
                # work_type·project_title·contact_person·first_rfq_at·project_no
                **_deal_identity(s, r, cust_names=cust_names,
                                 vessel_names=vessel_names, user_names=user_names),
                "item_count": len(r.items or []),
                "crfq_no": _rfq_no_disp(r.rfq_no),
                "crfq_at": _fmt_received(getattr(r, "received_at", None) or "") or _kst(r.created_at),
                # K-Maris RFQ No.는 Vendor RFQ 발신 시점에 부여된다. 발신한 거래에서만 표시.
                "vrfq_kmaris_no": (_rfq_no_disp(r.rfq_no) if vrfqs else ""),
                "vrfq_vendors": vrfq_vendors,
                "vrfq_at": vrfq_at,
                "vquote_no": vq_main,
                "vquote_at": vq_at,
                "vendor_amount": vendor_amount,
                "cquote_no": qtn_main,
                "cquote_at": qtn_at,
                "customer_amount": customer_amount,
                "stage": stage,
                "status": _status_label(stage, r.work_type),
            })

        return {"steps": INTERNAL_STEPS, "rows": rows}
    finally:
        s.close()


@app.get("/api/admin/rfq/next-no", dependencies=[Depends(require_token)])
def next_rfq_no_endpoint():
    """자동채번 미리보기 — 다음에 생성될 K-Maris RFQ No.(할당하지 않음).
    ('/rfq/{rfq_id}' 보다 먼저 등록해 'next-no' 가 int 파싱으로 가려지지 않게 한다.)"""
    s = get_session()
    try:
        return {"rfq_no": _next_kmaris_rfq_no(s)}
    finally:
        s.close()


def _vrfq_lines_hint(items) -> dict:
    """Vendor RFQ 가 물은 품목 요약 — 라인 범위("L01–L14, L32"), 줄 수, 첫 품목명."""
    rows = [it for it in (items or []) if isinstance(it, dict)
            and (it.get("row_kind") or "item") == "item"
            and (str(it.get("description") or "").strip() or str(it.get("part_no") or "").strip())]
    nums, other = [], []
    for it in rows:
        lid = str(it.get("lid") or "").strip().upper()
        m = re.fullmatch(r"L(\d+)", lid)
        if m:
            nums.append((int(m.group(1)), len(m.group(1))))
        elif lid:
            other.append(lid)
    parts: list[str] = []
    seq = sorted(set(nums))
    i = 0
    while i < len(seq):
        j = i
        while j + 1 < len(seq) and seq[j + 1][0] == seq[j][0] + 1:
            j += 1
        a_, b_ = seq[i], seq[j]
        fmt = lambda x: f"L{str(x[0]).zfill(x[1])}"
        parts.append(fmt(a_) if i == j else f"{fmt(a_)}–{fmt(b_)}")
        i = j + 1
    parts += other
    first = next((str(it.get("description") or it.get("part_no") or "").strip() for it in rows), "")
    return {"lines": ", ".join(parts), "n_items": len(rows), "first_item": first[:60]}


@app.get("/api/admin/rfq/{rfq_id}", dependencies=[Depends(require_token)])
def rfq_detail(rfq_id: int):
    """RFQ 1건 상세 — 품목, 12단계 진행, 연결 문서(Vendor RFQ/Quote/Quotation)."""
    s = get_session()
    try:
        r = s.query(RFQ).filter_by(id=rfq_id).first()
        if not r:
            raise HTTPException(status_code=404, detail="RFQ not found")

        cust = s.query(Customer).filter_by(id=r.customer_id).first()
        vessel = s.query(Vessel).filter_by(id=r.vessel_id).first() if r.vessel_id else None
        pic = s.query(User).filter_by(id=r.created_by).first() if r.created_by else None
        cid = getattr(r, "consultant_id", None)
        consultant = s.query(Consultant).filter_by(id=cid).first() if cid else None
        stage = _pipeline_stage(s, r.id)

        vrfqs = (s.query(VendorRFQ).filter_by(rfq_id=r.id)
                 .order_by(VendorRFQ.id.desc()).all())
        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
        # 같은 벤더에 여러 번 물은 딜(품목을 나눠 보내거나 다시 물은 경우)은 고르는 목록에
        # 같은 이름이 줄줄이 선다 — 보낸 날짜·물은 라인·첫 품목·견적 등록 여부를 실어
        # 어느 RFQ 인지 가려 보게 한다(같은 날 두 번 보낸 일도 있어 날짜만으로는 모자란다).
        quoted_n: dict[int, int] = {}
        if vrfqs:
            for (vid,) in (s.query(VendorQuote.vendor_rfq_id)
                           .filter(VendorQuote.vendor_rfq_id.in_([v.id for v in vrfqs])).all()):
                quoted_n[vid] = quoted_n.get(vid, 0) + 1
        vrfq_view = [{
            "id": v.id,
            "vendor": vendor_names.get(v.vendor_id, "—"),
            "at": _fmt_received(_vrfq_sent_iso(v)),
            "round": round_of(r, _vrfq_sent_iso(v)),
            "sent_at": _vrfq_sent_iso(v) or "",
            **_vrfq_lines_hint(v.items),
            "quotes": quoted_n.get(v.id, 0),
        } for v in vrfqs]

        vrfq_ids = [v.id for v in vrfqs]
        vqs = (s.query(VendorQuote)
               .filter(VendorQuote.vendor_rfq_id.in_(vrfq_ids))
               .order_by(VendorQuote.id.desc()).all() if vrfq_ids else [])
        vquote_view = [{
            "vendor_quote_no": getattr(q, "vendor_quote_no", None) or "—",
            "amount": _dual_money(_items_cost_total(q.items), getattr(q, "currency", None) or "USD"),
            "at": _kst(q.created_at),
        } for q in vqs]

        qtn = (s.query(Quotation).filter_by(rfq_id=r.id)
               .order_by(Quotation.id.desc()).first())
        qtn_view = None
        if qtn:
            qtn_view = {
                "qtn_no": qtn.qtn_no,
                "amount": _dual_money(_quotation_total(qtn.items or [], getattr(qtn, "discount_pct", 0) or 0), qtn.currency),
                "status": _enum_val(qtn.status),
                "at": _kst(qtn.created_at),
            }

        steps = [{
            "no": i,
            "name": name,
            "state": ("done" if i < stage else "current" if i == stage else "todo"),
        } for i, name in enumerate(steps_for(r.work_type), start=1)]

        return {
            "id": r.id,
            "rfq_no": _rfq_no_disp(r.rfq_no),
            "assignee_id": r.created_by or 0,   # 담당자(PIC)
            "assignee": pic.username if pic else "",   # 담당자(PIC) username(비활성/삭제 시 빈값)
            "customer_rfq_no": r.customer_rfq_no or "",
            "contact_person": getattr(r, "contact_person", None) or "",
            "customer": cust.name if cust else "—",
            "customer_id": r.customer_id or 0,
            "customer_contact": (cust.contact if cust else "") or "",
            "customer_email": (cust.email if cust else "") or "",
            "cc_contact_ids": _clean_cc_ids(s, r.customer_id, getattr(r, "cc_contact_ids", None)),
            "vessel": vessel.name if vessel else "",
            "vessel_id": r.vessel_id or 0,
            "project_title": getattr(r, "project_title", None) or "",
            "work_type": _enum_val(r.work_type) if r.work_type else "부품공급",
            # 폼이 고치는 값은 지금 RFQ 의 수신 일시다(재요청이 없으면 첫 RFQ).
            "received_at": (rfq_round_at(r) if rfq_round_no(r) > 1
                            else getattr(r, "received_at", None) or ""),
            "round_no": rfq_round_no(r),
            "rounds": _rounds_view(s, r),
            "has_order": bool(_orders_for_rfq(s, r.id)),
            "first_rfq_at": _first_rfq_iso(r),
            "project_no": _project_no_map(s).get(r.id, ""),
            "date": r.date or "",
            "notes": r.notes or "",
            "request_channel": getattr(r, "request_channel", None) or "",
            # 소개자(컨설턴트) — 이름까지 함께 준다. 1단계 화면은 목록을 따로 받아 고르지만,
            # 지워진 컨설턴트를 걸어 둔 옛 딜은 id 만으로 아무것도 못 그린다.
            "consultant_id": getattr(r, "consultant_id", None) or 0,
            "consultant": (consultant.name if consultant else ""),
            "consultant_rate": getattr(r, "consultant_rate", None),
            "follow_up_level": _enum_val(r.follow_up_level) if r.follow_up_level else "B",
            "stage": stage,
            "status": _status_label(stage, r.work_type),
            "steps": steps,
            "items": [_item_view(it) for it in (r.items or [])],
            "source_files": getattr(r, "source_files", None) or [],
            "drive_folder_url": getattr(r, "drive_folder_url", None) or "",
            "vendor_rfqs": vrfq_view,
            "vendor_quotes": vquote_view,
            "quotation": qtn_view,
        }
    finally:
        s.close()


@app.post("/api/admin/ocr/rfq", dependencies=[Depends(require_token)])
def ocr_rfq_pdf(file: UploadFile = File(...)):
    """Customer RFQ 자동 입력 — PDF(텍스트 추출) 또는 이미지/캡쳐(Claude 비전) 지원."""
    s = get_session()
    try:
        customer_names = [c.name for c in s.query(Customer).order_by(Customer.name).all()]
    finally:
        s.close()
    fname = (file.filename or "").lower()
    img_media = _ocr_image_media_type(file)
    try:
        file.file.seek(0)
        if img_media:
            return parse_rfq_image(file.file.read(), img_media, customer_names)
        if fname.endswith(".pdf"):
            # PDF 는 파일 그대로 모델에 넘긴다 — 평문으로 옮기는 순간 표의 열이 뭉개져
            # 품번과 수량의 짝이 어긋나고, 여러 쪽짜리 부품표는 뒤쪽이 통째로 새어 나간다.
            data = file.file.read()
            if len(data) <= PDF_DOC_MAX_BYTES:
                try:
                    return parse_rfq_pdf_document(data, customer_names)
                except Exception:
                    pass   # 아래 텍스트 경로로 한 번 더 — 페이지 수 초과 등
            file.file.seek(0)
            raw_text = extract_text_from_pdf(file.file)
            if not raw_text:
                raise HTTPException(status_code=400, detail="PDF에서 텍스트를 추출할 수 없습니다.")
            return parse_rfq_fields(raw_text, customer_names)
        raise HTTPException(status_code=400, detail="PDF 또는 이미지(PNG·JPG·WEBP) 파일만 업로드할 수 있습니다.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"OCR 추출 실패: {exc}") from exc


def _clean_source_files(src) -> list[dict]:
    """Auto-fill 소스 파일 메타를 정규화(파일명 없는 항목 제외, 시각 기본값 채움)."""
    out = []
    for f in (src or []):
        name = (getattr(f, "name", "") or "").strip()
        if not name:
            continue
        out.append({
            "name": name,
            "media_type": (getattr(f, "media_type", "") or "").strip(),
            "item_count": int(getattr(f, "item_count", 0) or 0),
            "at": (getattr(f, "at", "") or "").strip() or _kst_iso(datetime.utcnow()),
        })
    return out


def _clean_cc_ids(s, customer_id, ids) -> list[int]:
    """함께 받은 담당자 id 정리 — 대표와 겹치거나, 없거나, 다른 회사인 레코드는 뺀다."""
    want = []
    for x in (ids or []):
        try:
            i = int(x)
        except (TypeError, ValueError):
            continue
        if i > 0 and i != customer_id and i not in want:
            want.append(i)
    if not want or not customer_id:
        return []
    main = s.query(Customer).filter_by(id=customer_id).first()
    if not main:
        return []
    ok = {c.id for c in s.query(Customer).filter(Customer.id.in_(want),
                                                  Customer.name == main.name).all()}
    return [i for i in want if i in ok]


def _rfq_items_in(rows) -> list[dict]:
    """화면이 보낸 품목 줄 → 저장할 줄(빈 줄은 버린다)."""
    return [{
        "part_no": (it.part_no or "").strip(),
        "description": (it.description or "").strip(),
        "type": (it.type or "").strip(),
        "serial_no": (it.serial_no or "").strip(),
        "maker": (it.maker or "").strip(),
        "grade": (it.grade or "").strip(),
        "qty": it.qty or 1,
        "unit": (it.unit or "").strip(),
        "remark": (it.remark or "").strip(),
        "category_id": it.category_id,   # 입력 시 고른 품목 분류(선택). 없으면 None
        "applied_to": it.applied_to,   # 용역이 닿은 계통(선택)
        # 옵션 표시행 표식 — 견적에서 나눠 둔 옵션이 이 문서에서도 그대로 서게 한다.
        "row_kind": (getattr(it, "row_kind", "") or ""),
        "lid": (getattr(it, "lid", "") or "").strip(),
    } for it in rows if (it.part_no or it.description)]


def _past_items(rfq) -> list[dict]:
    """앞선 RFQ 들의 품목 줄 — 나중 RFQ 의 것이 앞선다(같은 lid 는 한 번만)."""
    out, seen = [], set()
    for p in reversed(getattr(rfq, "past_rounds", None) or []):
        for it in (p.get("items") or []):
            lid = line_id_of(it)
            if lid and lid not in seen:
                seen.add(lid)
                out.append(it)
    return out


def _match_past(past: list[dict], items: list[dict]) -> None:
    """이름 없는 줄을 앞선 품목과 잇는다(제자리). "남은 게 한 줄씩"(only)이라는 이유만으로는 같은
    품목으로 보지 않는다 — 벤더의 답과 달리 재요청에는 새 품목이 얼마든지 섞인다."""
    for m in stamp_doc_line_ids(past, items)["matches"]:
        if m["how"] == "only":
            items[m["index"]]["lid"] = ""


def _line_up_items(s, rfq, items: list[dict], extra_reserved=(), match: bool = True) -> list[dict]:
    """이 딜의 품목 줄에 이름(lid)을 단다 — 재요청이면 앞선 RFQ 의 같은 품목 이름을 이어받는다."""
    past = _past_items(rfq)
    if past and match:
        _match_past(past, items)
    reserved = deal_used_line_ids(s, rfq.id) | {line_id_of(it) for it in past} | set(extra_reserved)
    return assign_line_ids(items, reserved=reserved)


def _check_round_at(at: str) -> str:
    try:
        datetime.strptime(at, "%Y-%m-%dT%H:%M")
    except ValueError:
        raise HTTPException(status_code=400, detail="RFQ 수신 일시 형식이 잘못됐습니다(YYYY-MM-DDTHH:MM).")
    return at


def _rounds_view(s, rfq) -> list[dict]:
    """RFQ #1·#2… — 마지막이 지금 RFQ. 앞선 RFQ 는 품목까지 실어 보낸다(화면이 읽기 전용으로 보인다)."""
    past = getattr(rfq, "past_rounds", None) or []
    out = [{
        "no": i + 1, "current": False,
        "received_at": p.get("received_at") or "",
        "customer_rfq_no": p.get("customer_rfq_no") or "",
        "contact_person": p.get("contact_person") or "",
        "request_channel": p.get("request_channel") or "",
        "notes": p.get("notes") or "",
        "items": [_item_view(it) for it in (p.get("items") or [])],
        "source_files": p.get("source_files") or [],
    } for i, p in enumerate(past)]
    out.append({
        "no": len(past) + 1, "current": True,
        "received_at": rfq_round_at(rfq),
        "customer_rfq_no": rfq.customer_rfq_no or "",
        "contact_person": getattr(rfq, "contact_person", None) or "",
        "request_channel": getattr(rfq, "request_channel", None) or "",
        "notes": rfq.notes or "", "items": [], "source_files": [],
    })
    return out


class RoundMatchIn(BaseModel):
    items: list[RfqItemIn] = []


@app.post("/api/admin/rfq/{rfq_id}/rounds/match", dependencies=[Depends(require_token)])
def match_rfq_round_items(rfq_id: int, body: RoundMatchIn):
    """새로 받은 RFQ 문서의 줄이 이 딜의 어느 품목인가 — 저장하지 않고 lid 만 돌려준다.
    후보는 지금 RFQ 의 품목, 그다음 앞선 RFQ 들에만 있던 품목."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        base = [it for it in (rfq.items or []) if line_id_of(it)]
        have = {line_id_of(it) for it in base}
        base += [it for it in _past_items(rfq) if line_id_of(it) not in have]
        items = [{"part_no": (i.part_no or "").strip(), "description": (i.description or "").strip(),
                  "type": (i.type or "").strip(), "serial_no": (i.serial_no or "").strip(),
                  "qty": i.qty, "lid": ""} for i in body.items]
        _match_past(base, items)
        return {"lids": [line_id_of(it) for it in items]}
    finally:
        s.close()


@app.post("/api/admin/rfq/{rfq_id}/rounds", dependencies=[Depends(require_token)])
def add_rfq_round(rfq_id: int, body: RfqRoundAdd, user: dict = Depends(get_current_user)):
    """같은 딜에 RFQ 를 하나 더 — 지금 RFQ 를 이력으로 넘기고 새 RFQ 가 그 자리에 선다.

    2~4단계는 새 RFQ 의 문서로 다시 채워진다(앞선 벤더 RFQ·견적은 지우지 않고 RFQ #1 로 남는다).
    줄별 채택(award)은 앞선 RFQ 의 결정이라 함께 넘긴다 — 새 수량에는 다시 골라야 한다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        if _orders_for_rfq(s, rfq_id):
            raise HTTPException(status_code=400,
                detail="이미 고객 P/O 가 있는 딜입니다. 새 요청은 Copy as new 로 새 프로젝트를 만드세요.")
        items = _rfq_items_in(body.items)
        at = _check_round_at((body.received_at or "").strip()[:16] or _kst_iso(datetime.utcnow()))
        prev_at = rfq_round_at(rfq)
        # 이름(lid)이 없던 옛 딜 — 이력으로 넘기기 전에 붙여야 새 RFQ 와 견줄 수 있다.
        prev_items = [dict(it) for it in (rfq.items or [])]
        unnamed = any(not line_id_of(it) for it in prev_items if not is_option_row(it))
        if unnamed:
            assign_line_ids(prev_items, reserved=deal_used_line_ids(s, rfq_id))
        if at <= prev_at:
            raise HTTPException(status_code=400,
                detail=f"새 RFQ 의 수신 일시는 앞선 RFQ({prev_at.replace('T', ' ')})보다 뒤여야 합니다.")
        dates = dict(rfq.stage_dates or {})
        awards = s.query(DealLineAward).filter_by(rfq_id=rfq_id).all()
        past = list(rfq.past_rounds or [])
        past.append({
            "no": len(past) + 1,
            "received_at": prev_at,
            "customer_rfq_no": rfq.customer_rfq_no or "",
            "customer_id": rfq.customer_id,
            "contact_person": rfq.contact_person or "",
            "cc_contact_ids": rfq.cc_contact_ids or [],
            "request_channel": rfq.request_channel or "",
            "notes": rfq.notes or "",
            "items": prev_items,
            "source_files": rfq.source_files or [],
            # 앞선 RFQ 에서 손으로 찍은 1~4단계 완료일 — 새 RFQ 의 단계가 끝난 것으로 보이지 않게.
            "stage_dates": {k: dates.pop(k) for k in ("1", "2", "3", "4") if k in dates},
            "awards": [{c.name: getattr(a, c.name) for c in DealLineAward.__table__.columns
                        if c.name not in ("id", "rfq_id") and not isinstance(getattr(a, c.name), datetime)}
                       for a in awards],
        })
        rfq.past_rounds = past
        rfq.stage_dates = dates
        rfq.round_at = at
        rfq.customer_rfq_no = (body.customer_rfq_no or "").strip() or None
        rfq.request_channel = (body.request_channel or "").strip() or None
        rfq.notes = (body.notes or "").strip() or None
        rfq.source_files = _clean_source_files(body.source_files)
        if body.customer_id and body.customer_id != rfq.customer_id:
            cust = s.query(Customer).filter_by(id=body.customer_id).first()
            if not cust:
                raise HTTPException(status_code=400, detail="Customer를 찾을 수 없습니다.")
            rfq.customer_id = cust.id
            rfq.contact_person = cust.contact or None
            rfq.cc_contact_ids = _clean_cc_ids(s, cust.id, rfq.cc_contact_ids)
        # 줄마다 같은 품목인지는 추가 창에서 사람이 정했다 — 옛 딜(이름 없음)만 여기서 잇는다.
        rfq.items = _line_up_items(s, rfq, items, {a.lid for a in awards if a.lid}, match=unnamed)
        apply_line_categories(s, rfq.items)
        for a in awards:
            s.delete(a)
        # 접어 둔 딜이면 되살린다 — 다시 물어 왔으니 살아 있는 딜이다.
        reopened = _enum_val(rfq.status) == RFQStatus.LOST.value
        rfq.status = RFQStatus.RECEIVED
        rfq.close_reason = rfq.close_reason_note = rfq.closed_at = None
        no = len(past) + 1
        ref = f" ({rfq.customer_rfq_no})" if rfq.customer_rfq_no else ""
        # 접수 자체는 1단계 자동 이벤트(수신 일시)가 활동 로그에 세운다 — 되살린 딜만 한 줄 남긴다.
        if reopened:
            log_stage_note(s, rfq_id, f"딜 재활성 — 재요청 RFQ #{no} 접수{ref}",
                           user.get("username", ""), stage=1, system="reopen", when=at)
        s.commit()
        return {"ok": True, "round_no": no}
    finally:
        s.close()


@app.delete("/api/admin/rfq/{rfq_id}/rounds/{round_no}", dependencies=[Depends(require_token)])
def remove_rfq_round(rfq_id: int, round_no: int, user: dict = Depends(get_current_user)):
    """마지막 RFQ 를 지우고 앞선 RFQ 로 되돌린다(잘못 추가했을 때). 벤더 RFQ·견적은 건드리지 않는다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        past = list(rfq.past_rounds or [])
        # 두 번 눌러 앞선 RFQ 까지 지우지 않게 — 화면이 본 번호가 지금 RFQ 일 때만.
        if not past or round_no != len(past) + 1:
            raise HTTPException(status_code=400, detail="마지막 재요청 RFQ 만 지울 수 있습니다.")
        prev = past.pop()
        rfq.past_rounds = past or None
        rfq.round_at = (prev.get("received_at") or None) if past else None
        rfq.customer_rfq_no = prev.get("customer_rfq_no") or None
        rfq.request_channel = prev.get("request_channel") or None
        rfq.notes = prev.get("notes") or None
        rfq.items = prev.get("items") or []
        rfq.source_files = prev.get("source_files") or []
        if prev.get("customer_id") and s.query(Customer).filter_by(id=prev["customer_id"]).first():
            rfq.customer_id = prev["customer_id"]
            rfq.contact_person = prev.get("contact_person") or None
            rfq.cc_contact_ids = _clean_cc_ids(s, rfq.customer_id, prev.get("cc_contact_ids"))
        rfq.stage_dates = {**(rfq.stage_dates or {}), **(prev.get("stage_dates") or {})}
        # 앞선 채택을 되살린다 — 새 RFQ 에서 고른 것은 그 RFQ 와 함께 사라진다.
        s.query(DealLineAward).filter_by(rfq_id=rfq_id).delete(synchronize_session=False)
        have = {i for (i,) in s.query(VendorQuote.id).all()}
        for a in prev.get("awards") or []:
            if a.get("vendor_quote_id") and a["vendor_quote_id"] not in have:
                continue       # 그 사이 지워진 견적
            s.add(DealLineAward(rfq_id=rfq_id, **a))
        log_stage_note(s, rfq_id, f"재요청 RFQ #{round_no} 삭제", user.get("username", ""),
                       stage=1, system="re_rfq")
        s.commit()
        return {"ok": True, "round_no": round_no - 1}
    finally:
        s.close()


@app.post("/api/admin/rfq", dependencies=[Depends(require_token)])
def create_rfq(body: RfqCreate, background: BackgroundTasks,
               user: dict = Depends(get_current_user)):
    """Customer RFQ 신규 등록. 케이마리스 RFQ No.는 기본적으로 미발급(임시) 상태로
    두고 Vendor RFQ 발신 시점에 부여한다. body.rfq_no 로 수동 선지정도 가능."""
    s = get_session()
    try:
        cust = s.query(Customer).filter_by(id=body.customer_id).first()
        if not cust:
            raise HTTPException(status_code=400, detail="Customer를 선택하세요.")
        items = _rfq_items_in(body.items)
        # 줄이 태어나는 자리 — 여기서 붙인 이름(L01·L02…)을 이후 모든 문서가 안고 다닌다.
        assign_line_ids(items)
        src_files = _clean_source_files(body.source_files)

        try:
            work_type = WorkType(body.work_type) if body.work_type else WorkType.PARTS
        except ValueError:
            work_type = WorkType.PARTS

        manual_no = (body.rfq_no or "").strip()
        if manual_no:
            if s.query(RFQ).filter_by(rfq_no=manual_no).first():
                raise HTTPException(status_code=400, detail=f"이미 존재하는 RFQ No.입니다: {manual_no}")
            rfq_no = manual_no
        else:
            rfq_no = _new_tmp_rfq_no(s)   # 미발급 — Vendor RFQ 발신 시 부여

        received_at = (body.received_at or "").strip() or _kst_iso(datetime.utcnow())
        rfq = RFQ(
            rfq_no=rfq_no,
            customer_rfq_no=(body.customer_rfq_no or "").strip() or None,
            contact_person=(body.contact_person or "").strip() or None,
            project_title=(body.project_title or "").strip() or None,
            work_type=work_type,
            request_channel=(body.request_channel or "").strip() or None,
            consultant_id=body.consultant_id or None,
            # 음수 = 비움(컨설턴트 기본율을 따른다) — 수정 API 와 같은 규약.
            consultant_rate=(None if (body.consultant_rate or -1) < 0 else body.consultant_rate),
            notes=(body.notes or "").strip() or None,
            customer_id=cust.id,
            cc_contact_ids=_clean_cc_ids(s, cust.id, body.cc_contact_ids),
            vessel_id=body.vessel_id,
            date=received_at[:10],
            received_at=received_at,
            status=RFQStatus.RECEIVED,
            items=items,
            source_files=src_files,
            created_by=(user.get("id") or None),   # 담당자 = 등록한 내부 직원
        )
        # 같은 고객이 같은 시각에 보낸 문의가 이미 있으면, 이 딜은 그 문의를 품목·
        # 제조사별로 쪼개 세운 형제다(P-024 MURR / P-025 PARKER …). 대화는 하나뿐이므로
        # 메일 이력을 함께 보게 묶는다 — 안 묶으면 나중에 세운 딜은 늘 "메일 없음"이 된다.
        siblings = mail_sync.group_siblings(s, cust.id, received_at)
        # 복사본은 수신시각이 원본과 다르므로 위 규칙으로는 안 묶인다 — 원본을 직접 잇는다.
        if body.copy_of and s.get(RFQ, body.copy_of) and body.copy_of not in siblings:
            siblings.append(body.copy_of)
        s.add(rfq)
        # 프로젝트 번호는 등록 순간 매겨 고정한다(수신시각 순으로 다시 세지 않는다).
        _assign_project_code(s, rfq)
        if siblings:
            s.flush()          # 묶음 대표를 정하려면 이 딜의 id 가 필요하다
            mates = s.query(RFQ).filter(RFQ.id.in_([*siblings, rfq.id])).all()
            root = min([m.mail_group_id or m.id for m in mates])
            for m in mates:
                m.mail_group_id = root
        # 라인에서 고른 분류(선택)를 품목 마스터에 반영 — 뒤에 다시 배정할 일을 없앤다.
        apply_line_categories(s, items)
        s.commit()
        # 드라이브 폴더는 등록 때 만들지 않는다 — 사람이 📁 Create folder 로 확인하고 만든다
        # (2026-11-17 사용자 요청: 원할 때, 원하는 것만, 무엇이 생겼는지 보이게).
        return {"ok": True, "id": rfq.id, "rfq_no": _rfq_no_disp(rfq_no)}
    finally:
        s.close()


@app.get("/api/admin/rfq/{rfq_id}/drive-folder", dependencies=[Depends(require_token)])
def rfq_drive_folder(rfq_id: int):
    """프로젝트 폴더 연결 상태(DB 만 본다 — 드라이브를 부르지 않는다)."""
    s = get_session()
    try:
        r = s.query(RFQ).filter_by(id=rfq_id).first()
        if not r:
            raise HTTPException(status_code=404, detail="RFQ 를 찾을 수 없습니다.")
        return project_drive.status(r)
    finally:
        s.close()


@app.get("/api/admin/drive/enabled", dependencies=[Depends(require_token)])
def drive_enabled():
    """드라이브 연동이 켜져 있는가 — 신규 RFQ 화면이 첨부 칸을 보일지 정한다."""
    return {"enabled": drive_svc.enabled("PARTS") or drive_svc.enabled("SERVICE")}


@app.post("/api/admin/rfq/{rfq_id}/drive-files", dependencies=[Depends(require_token)])
def upload_rfq_drive_files(rfq_id: int,
                           files: list[UploadFile] = File(default=[]),
                           intake_text: str = Form(""),
                           create_folder: bool = Form(False),
                           user: dict = Depends(get_current_user)):
    """접수 첨부(메일·메신저 무관)를 프로젝트 폴더의 `01 RFQ` 에 올린다.

    메신저 대화를 붙여넣었으면 같은 폴더에 `00 접수내용.md` 로 남긴다. 50MB 초과는 건너뛰고
    부분 실패를 허용한다 — 응답의 skipped·failed 를 화면이 그대로 보여 준다."""
    s = get_session()
    try:
        if not s.query(RFQ.id).filter_by(id=rfq_id).first():
            raise HTTPException(status_code=404, detail="RFQ 를 찾을 수 없습니다.")
    finally:
        s.close()
    if not files and not (intake_text or "").strip():
        raise HTTPException(status_code=400, detail="올릴 파일이나 접수 내용이 없습니다.")
    items = [(f.filename, f.file, f.size, f.content_type) for f in files]
    try:
        return project_drive.save_intake(
            rfq_id, items, intake_text,
            by=str(user.get("username") or user.get("name") or ""),
            at=_kst_iso(datetime.utcnow()).replace("T", " "),
            create_folder=create_folder)
    except drive_svc.DriveError as exc:
        if str(exc) == project_drive.NO_FOLDER:
            raise HTTPException(status_code=409, detail=str(exc))
        raise HTTPException(status_code=502, detail=f"드라이브에 올리지 못했습니다: {exc}")


def _drive_http(exc: "drive_svc.DriveError", what: str) -> HTTPException:
    if str(exc) == project_drive.NO_FOLDER:
        return HTTPException(status_code=409, detail=str(exc))
    return HTTPException(status_code=502, detail=f"{what}: {exc}")


@app.get("/api/admin/rfq/{rfq_id}/drive-target", dependencies=[Depends(require_token)])
def rfq_drive_target(rfq_id: int, ref: str):
    """드라이브 저장 창 — 어디에 저장되는지(드라이브에 쓰지 않는다).
    ref: qtn:ID · vq:ID(02 QTN) · vpo:ID(03 PO) · order:ID · rfq:ID(04 INV)."""
    try:
        return project_drive.save_target(rfq_id, ref)
    except drive_svc.DriveError as exc:
        raise _drive_http(exc, "드라이브를 확인하지 못했습니다")


@app.post("/api/admin/rfq/{rfq_id}/drive-save", dependencies=[Depends(require_token)])
def rfq_drive_save(rfq_id: int, files: list[UploadFile] = File(...),
                   folders: list[str] = Form(default=[]), ref: str = Form("")):
    """문서 파일을 프로젝트 폴더(견적 02 QTN · 발주서 03 PO · PI/CI/PL 04 INV — ref 로 정함)
    /folders… 에 저장 — 사람이 창에서 확인하고 누른 것만. ref 가 없으면 02 QTN(옛 화면)."""
    items = [(f.filename, f.file, f.size, f.content_type) for f in files]
    try:
        return project_drive.save_quote_files(rfq_id, folders, items, ref)
    except drive_svc.DriveError as exc:
        raise _drive_http(exc, "드라이브에 저장하지 못했습니다")


@app.post("/api/admin/drive/archive", dependencies=[Depends(require_token)])
def archive_issued_doc(file: UploadFile = File(...), ref: str = Form(...), doc: str = Form(...)):
    """발행 문서(사람이 **다운로드한 그 파일**)를 프로젝트 폴더에 한 벌 남긴다.

    화면은 다운로드 직후 이 요청을 따로 보낸다(기다리지 않는다) — 드라이브가 실패해도
    다운로드·발행은 이미 끝나 있다. 미리보기는 부르지 않는다.
    ref: qtn:ID · order:ID · rfq:ID · vpo:ID · cn:ID — 문서가 속한 프로젝트를 찾는 열쇠.
    doc: quotation · vendor_po · pi · ci · pl · sa · sm · tax_invoice · credit_note."""
    if doc not in project_drive.DOC_FOLDER:
        raise HTTPException(status_code=400, detail=f"보관하지 않는 문서 종류: {doc}")
    # 2026-11-10 사용자 요청으로 "다운로드 시 드라이브 자동 저장"을 멈췄다. 다시 켜려면
    # 환경변수 DRIVE_AUTO_ARCHIVE=1 (옛 화면이 계속 보내도 여기서 막힌다).
    if os.getenv("DRIVE_AUTO_ARCHIVE", "").strip() != "1":
        return {"status": "paused"}
    if not (drive_svc.enabled("PARTS") or drive_svc.enabled("SERVICE")):
        return {"status": "disabled"}
    if (file.size or 0) > project_drive.MAX_UPLOAD:
        return {"status": "too_big"}
    try:
        return project_drive.archive_doc(ref, doc, file.filename or "document",
                                         file.file.read(), file.content_type or "")
    except drive_svc.DriveError as exc:
        raise HTTPException(status_code=502, detail=f"드라이브에 남기지 못했습니다: {exc}")


@app.get("/api/admin/rfq/{rfq_id}/drive-folder/preview", dependencies=[Depends(require_token)])
def preview_rfq_drive_folder(rfq_id: int):
    """"폴더 만들기" 확인 창 — 만들어질 폴더 이름·위치·하위 폴더(드라이브에 쓰지 않는다)."""
    try:
        return project_drive.preview_rfq_folder(rfq_id)
    except drive_svc.DriveError as exc:
        raise HTTPException(status_code=502, detail=f"드라이브를 확인하지 못했습니다: {exc}")


class DriveFolderCreate(BaseModel):
    name: str = ""                                          # 비우면 기본 이름
    subfolders: list[str] = ["RFQ", "QTN", "PO", "INV"]     # 만들 하위 폴더(고른 것만)


@app.post("/api/admin/rfq/{rfq_id}/drive-folder", dependencies=[Depends(require_token)])
def create_rfq_drive_folder(rfq_id: int, body: DriveFolderCreate | None = None):
    """"폴더 만들기" — 사람이 확인 창에서 승인했을 때만 부른다. 멱등(있으면 그것을 잇는다).

    응답 created = 이번에 새로 만든 폴더 목록(이미 있던 것은 빠진다)."""
    body = body or DriveFolderCreate()
    try:
        out = project_drive.ensure_rfq_folder(rfq_id, create=True, subs=tuple(body.subfolders),
                                              name=body.name or None)
    except drive_svc.DriveError as exc:
        raise HTTPException(status_code=502, detail=f"드라이브 폴더를 만들지 못했습니다: {exc}")
    return {"enabled": True, "folder_id": out["folder_id"], "folder_url": out["folder_url"],
            "folder_name": out["folder_name"], "created": out["created"]}


@app.get("/api/admin/rfq/{rfq_id}/drive-folder/candidates", dependencies=[Depends(require_token)])
def rfq_drive_folder_candidates(rfq_id: int):
    """"기존 폴더 연결" — 드라이브에 이미 있는 프로젝트 폴더 목록(드라이브에 쓰지 않는다)."""
    try:
        return project_drive.folder_candidates(rfq_id)
    except drive_svc.DriveError as exc:
        raise HTTPException(status_code=502, detail=f"드라이브를 확인하지 못했습니다: {exc}")


class DriveFolderLink(BaseModel):
    folder: str             # 폴더 링크 또는 ID
    replace: bool = False   # 이미 연결된 폴더를 바꾼다


@app.put("/api/admin/rfq/{rfq_id}/drive-folder/link", dependencies=[Depends(require_token)])
def link_rfq_drive_folder(rfq_id: int, body: DriveFolderLink):
    """사람이 드라이브에서 만든 폴더를 이 프로젝트에 잇는다(링크만 적는다)."""
    try:
        return {"enabled": True, **project_drive.link_folder(rfq_id, body.folder, replace=body.replace)}
    except project_drive.FolderChoiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except drive_svc.DriveError as exc:
        raise HTTPException(status_code=502, detail=f"드라이브를 확인하지 못했습니다: {exc}")


@app.delete("/api/admin/rfq/{rfq_id}/drive-folder/link", dependencies=[Depends(require_token)])
def unlink_rfq_drive_folder(rfq_id: int):
    """폴더 연결만 푼다 — 드라이브의 폴더·파일은 그대로."""
    try:
        project_drive.unlink_folder(rfq_id)
    except project_drive.FolderChoiceError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"ok": True}


@app.post("/api/admin/rfq/{rfq_id}/assign-no", dependencies=[Depends(require_token)])
def assign_rfq_no_endpoint(rfq_id: int, body: RfqAssignNo):
    """케이마리스 RFQ No. 단독 발번(미발급이면 부여, 이미 발급됐으면 유지)."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        no = _assign_rfq_no(s, rfq, body.mode, body.rfq_no)
        s.commit()
        return {"ok": True, "rfq_no": _rfq_no_disp(no)}
    finally:
        s.close()


@app.patch("/api/admin/rfq/{rfq_id}", dependencies=[Depends(require_token)])
def update_rfq(rfq_id: int, body: RfqUpdate):
    """업무 타입·고객사·선박·고객 RFQ No.·프로젝트 제목 등 RFQ 헤더 필드를 수정한다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")

        if body.customer_id is not None:
            cust = s.query(Customer).filter_by(id=body.customer_id).first()
            if not cust:
                raise HTTPException(status_code=400, detail="Customer를 찾을 수 없습니다.")
            rfq.customer_id = body.customer_id
        if body.vessel_id is not None:
            # 0/음수 → 선박 미지정으로 해제
            if body.vessel_id <= 0:
                rfq.vessel_id = None
            else:
                vessel = s.query(Vessel).filter_by(id=body.vessel_id).first()
                if not vessel:
                    raise HTTPException(status_code=400, detail="선박을 찾을 수 없습니다.")
                rfq.vessel_id = body.vessel_id
        if body.customer_rfq_no is not None:
            rfq.customer_rfq_no = body.customer_rfq_no.strip() or None
        if body.rfq_no is not None:
            new_no = body.rfq_no.strip()
            if new_no and new_no != rfq.rfq_no:
                dup = s.query(RFQ).filter(RFQ.rfq_no == new_no, RFQ.id != rfq_id).first()
                if dup:
                    raise HTTPException(status_code=400, detail=f"이미 존재하는 RFQ No.입니다: {new_no}")
                rfq.rfq_no = new_no
        if body.contact_person is not None:
            rfq.contact_person = body.contact_person.strip() or None
        if body.cc_contact_ids is not None:
            rfq.cc_contact_ids = _clean_cc_ids(s, rfq.customer_id, body.cc_contact_ids)
        elif body.customer_id is not None:
            # 대표만 바꿨을 때 — 다른 회사로 넘어갔으면 남은 동행 담당자는 떼어낸다.
            rfq.cc_contact_ids = _clean_cc_ids(s, rfq.customer_id, getattr(rfq, "cc_contact_ids", None))
        if body.project_title is not None:
            rfq.project_title = body.project_title.strip() or None
        if body.request_channel is not None:
            rfq.request_channel = body.request_channel.strip() or None
        # 소개자 — 0 은 '연결 해제'다(선박과 같은 규약). 수수료율은 음수를 비우기로 읽는다.
        if body.consultant_id is not None:
            rfq.consultant_id = body.consultant_id or None
        if body.consultant_rate is not None:
            rfq.consultant_rate = None if body.consultant_rate < 0 else body.consultant_rate
        if body.notes is not None:
            rfq.notes = body.notes.strip() or None
        if body.work_type is not None:
            wt = _coerce_work_type(body.work_type)
            if wt is None:
                raise HTTPException(status_code=400, detail="잘못된 업무 타입입니다.")
            rfq.work_type = wt
        if body.received_at is not None:
            recv = body.received_at.strip()
            if recv and rfq_round_no(rfq) > 1:
                # 재요청 RFQ 의 수신 일시 — 첫 RFQ 의 것(프로젝트 번호 날짜)은 건드리지 않는다.
                if recv[:16] != (rfq.round_at or ""):
                    _check_round_at(recv[:16])
                    prev_at = rfq_round_starts(rfq)[-2]
                    if recv[:16] <= prev_at:
                        raise HTTPException(status_code=400,
                            detail=f"이 RFQ 의 수신 일시는 앞선 RFQ({prev_at.replace('T', ' ')})보다 뒤여야 합니다.")
                    rfq.round_at = recv[:16]
            elif recv:
                rfq.received_at = recv
                rfq.date = recv[:10]
        if body.assignee_id is not None:
            # 0/음수 → 담당자 미지정 해제. 그 외엔 해당 직원이 존재할 때만 지정.
            if body.assignee_id <= 0:
                rfq.created_by = None
            elif s.query(User).filter_by(id=body.assignee_id).first():
                rfq.created_by = body.assignee_id
            else:
                raise HTTPException(status_code=400, detail="담당자(사용자)를 찾을 수 없습니다.")
        if body.items is not None:
            # 다른 문서(벤더 RFQ·견적·채택 기록…)가 아직 쓰는 이름만 예약한다 — 지운 줄의
            # 이름이 그 문서들에 남아 있으면 되살리면 안 된다. 아무 데도 안 쓰인 이름은
            # 비워 준다(품목을 통째로 다시 넣었을 때 L51 이 아니라 L01 부터 서게).
            # 재요청 RFQ 면 앞선 RFQ 의 같은 품목 이름을 이어받는다(_line_up_items).
            rfq.items = _line_up_items(s, rfq, _rfq_items_in(body.items), match=body.match_lines)
            apply_line_categories(s, rfq.items)
        if body.source_files is not None:
            # 프론트가 현재 전체 목록을 보내므로 통째로 교체.
            rfq.source_files = _clean_source_files(body.source_files)

        s.commit()
        return {"ok": True, "id": rfq.id}
    finally:
        s.close()


@app.put("/api/admin/rfq/{rfq_id}/level", dependencies=[Depends(require_token)])
def update_rfq_level(rfq_id: int, body: RfqLevelUpdate):
    """RFQ Follow-up Level(A/B/C) 변경. 상태(12단계)는 진행에 따라 자동 반영되므로
    여기서는 Level 만 수정한다 (Streamlit 2_CRFQ.py render_rfq_detail 패리티)."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        try:
            rfq.follow_up_level = FollowUpLevel(body.follow_up_level)
        except ValueError:
            raise HTTPException(status_code=400, detail="잘못된 Level 값입니다.")
        s.commit()
        return {"ok": True, "follow_up_level": _enum_val(rfq.follow_up_level)}
    finally:
        s.close()


@app.put("/api/admin/rfq/{rfq_id}/cancel", dependencies=[Depends(require_token)])
def update_rfq_cancel(rfq_id: int, body: RfqCancelUpdate,
                      user: dict = Depends(get_current_user)):
    """딜을 종결(취소/실주)로 표시하거나 재활성화한다.
    종결 → status=LOST (보드에서 Cancelled 존으로 분류), 재활성 → status=RECEIVED.
    진행 단계(stage)는 레코드 기반 자동 산출이라 건드리지 않는다.

    종결·재활성은 활동기록에도 한 줄 남긴다. 사유·종결일시는 딜의 **현재 상태**일 뿐이라
    재활성하면 지워진다 — 그러면 "한 번 접었다가 되살린 건"이라는 사실이 통째로 사라진다.
    닫은 사람과 사유는 나중에 같은 고객을 다시 만났을 때 가장 먼저 찾는 것이라, 상태와
    별개로 시간순 기록에 남겨 둔다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        # 사건 일시 — 사용자가 고른 시각(비우면 지금). 형식이 틀리면 거절한다: 잘못된 값이
        # 로그 정렬 키가 되면 그 줄이 엉뚱한 자리로 간다.
        at = (body.at or "").strip()[:16]
        if at:
            try:
                datetime.strptime(at, "%Y-%m-%dT%H:%M")
            except ValueError:
                raise HTTPException(status_code=400, detail="일시 형식이 잘못됐습니다(YYYY-MM-DDTHH:MM).")
        at = at or _kst_iso(datetime.utcnow())
        was_cancelled = _enum_val(rfq.status) == RFQStatus.LOST.value
        rfq.status = RFQStatus.LOST if body.cancelled else RFQStatus.RECEIVED
        if body.cancelled:
            # 종결 사유 기록. reason 코드 + 기타 직접입력(note)은 other 일 때만 의미.
            rfq.close_reason = (body.reason or "").strip() or None
            rfq.close_reason_note = (body.reason_note or "").strip() or None
            # 새로 닫을 때는 고른 일시로. 이미 닫힌 건의 사유만 고칠 때는 일시를 보낸 경우에만
            # 바꾼다(안 보내면 처음 닫은 일시 유지).
            if not was_cancelled or body.at or not getattr(rfq, "closed_at", None):
                rfq.closed_at = at
        else:
            # 재활성 시 사유·종결일시를 비운다.
            rfq.close_reason = None
            rfq.close_reason_note = None
            rfq.closed_at = None
        reason = (rfq.close_reason_note or "").strip() or _close_reason_short(rfq.close_reason)
        close_text = "딜 종결" + (f" — {reason}" if reason else "")
        # 상태가 실제로 바뀐 때만 새 줄을 남긴다 — 사유만 고쳐 다시 저장하는 일에 같은 줄이
        # 쌓이면 로그가 아니라 소음이 된다.
        if bool(body.cancelled) != was_cancelled:
            if body.cancelled:
                log_stage_note(s, rfq_id, close_text, user.get("username", ""),
                               system="close", when=at)
            else:
                log_stage_note(s, rfq_id, "딜 재활성 — 종결 해제",
                               user.get("username", ""), system="reopen", when=at)
        elif body.cancelled:
            # 사유·일시를 고친 경우 — 마지막 종결 줄을 같이 고쳐 로그와 상태가 어긋나지 않게.
            notes = dict(getattr(rfq, "stage_notes", None) or {})
            last = None
            for key, lst in notes.items():
                for i, n in enumerate(lst or []):
                    if isinstance(n, dict) and n.get("system") == "close":
                        if last is None or (n.get("at") or "") >= (notes[last[0]][last[1]].get("at") or ""):
                            last = (key, i)
            if last:
                lst = [dict(n) if isinstance(n, dict) else n for n in notes[last[0]]]
                lst[last[1]]["text"] = close_text
                lst[last[1]]["datetime"] = rfq.closed_at or lst[last[1]].get("datetime")
                notes[last[0]] = lst
                rfq.stage_notes = notes
        s.commit()
        return {"ok": True, "cancelled": body.cancelled,
                "close_reason": rfq.close_reason,
                "close_reason_note": rfq.close_reason_note,
                "closed_at": rfq.closed_at}
    finally:
        s.close()


@app.put("/api/admin/rfq/{rfq_id}/stage-date", dependencies=[Depends(require_token)])
def update_rfq_stage_date(rfq_id: int, body: StageDateUpdate):
    """내부 12단계 중 한 단계의 완료 일시를 수동 입력/수정/해제한다."""
    if not (1 <= body.stage <= len(INTERNAL_STEPS)):
        raise HTTPException(status_code=400, detail="잘못된 단계 번호입니다.")
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        # JSON 컬럼은 새 dict 로 재할당해야 변경이 감지된다.
        dates = dict(getattr(rfq, "stage_dates", None) or {})
        key = str(body.stage)
        val = (body.value or "").strip()
        if val:
            dates[key] = val
        else:
            dates.pop(key, None)
        rfq.stage_dates = dates
        s.commit()
        return {"ok": True, "stage_dates": dates}
    finally:
        s.close()


@app.post("/api/admin/rfq/{rfq_id}/stage-note", dependencies=[Depends(require_token)])
def add_rfq_stage_note(rfq_id: int, body: StageNoteAdd):
    """내부 12단계 중 한 단계에 코멘트/활동이력을 추가한다(누적 기록).
    날짜·시각·소통 상대(Customer/Vendor)·소통 수단(이메일/통화/문자 등)·내용을 함께 저장."""
    if not (1 <= body.stage <= len(INTERNAL_STEPS)):
        raise HTTPException(status_code=400, detail="잘못된 단계 번호입니다.")
    text = (body.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="활동 내용을 입력하세요.")
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        notes = dict(getattr(rfq, "stage_notes", None) or {})
        key = str(body.stage)
        log = list(notes.get(key, []))
        log.append({
            "text": text,
            "datetime": (body.datetime or "").strip() or _kst_iso(datetime.utcnow()),
            "party": (body.party or "").strip(),
            "person": (body.person or "").strip(),   # 소통 상대 담당자
            "channel": (body.channel or "").strip(),
            "direction": (body.direction or "").strip(),  # in(수신)/out(발신)
            "star": bool(getattr(body, "star", False)),   # ★ 우선
            "pic": (body.pic or "").strip(),     # 담당자(작성자)
            "at": _kst_iso(datetime.utcnow()),   # 기록 생성 시각(감사용)
        })
        notes[key] = log
        rfq.stage_notes = notes  # JSON 컬럼은 새 dict 재할당이 필요
        s.commit()
        return {"ok": True, "stage": body.stage, "notes": log}
    finally:
        s.close()


@app.post("/api/admin/rfq/{rfq_id}/stage-note-update", dependencies=[Depends(require_token)])
def update_rfq_stage_note(rfq_id: int, body: StageNoteUpdate):
    """기존 활동 기록 1건을 수정한다. 생성 시각(at)은 유지한다."""
    text = (body.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="활동 내용을 입력하세요.")
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        notes = dict(getattr(rfq, "stage_notes", None) or {})
        key = str(body.stage)
        log = list(notes.get(key, []))
        if not (0 <= body.index < len(log)):
            raise HTTPException(status_code=400, detail="잘못된 기록 인덱스입니다.")
        old = log[body.index]
        # 화면이 모르는 꼬리표(예: 견적 불가 줄의 vrfq_id)는 그대로 둔다 — 덮으면 2단계에서
        # 그 줄을 다시 찾을 실이 끊긴다.
        log[body.index] = {
            **{k: v for k, v in (old or {}).items() if k == "vrfq_id"},
            "text": text,
            "datetime": (body.datetime or "").strip() or old.get("datetime") or _kst_iso(datetime.utcnow()),
            "party": (body.party or "").strip(),
            "person": (body.person or "").strip(),   # 소통 상대 담당자
            "channel": (body.channel or "").strip(),
            "direction": (body.direction or "").strip(),  # in(수신)/out(발신)
            "star": bool(getattr(body, "star", False)),   # ★ 우선
            "pic": (body.pic or "").strip() or old.get("pic", ""),  # 담당자(작성자)
            "at": old.get("at") or _kst_iso(datetime.utcnow()),  # 생성 시각 유지
        }
        notes[key] = log
        rfq.stage_notes = notes
        s.commit()
        return {"ok": True, "stage": body.stage, "notes": log}
    finally:
        s.close()


@app.post("/api/admin/rfq/{rfq_id}/stage-note-delete", dependencies=[Depends(require_token)])
def delete_rfq_stage_note(rfq_id: int, body: StageNoteDelete):
    """단계 코멘트 1건 삭제."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")
        notes = dict(getattr(rfq, "stage_notes", None) or {})
        key = str(body.stage)
        log = list(notes.get(key, []))
        if 0 <= body.index < len(log):
            log.pop(body.index)
            if log:
                notes[key] = log
            else:
                notes.pop(key, None)
            rfq.stage_notes = notes
            s.commit()
        return {"ok": True, "stage": body.stage, "notes": notes.get(key, [])}
    finally:
        s.close()


@app.delete("/api/admin/rfq/{rfq_id}", dependencies=[Depends(require_token)])
def delete_rfq(rfq_id: int):
    """RFQ 삭제. 연결된 Vendor RFQ/Quote 도 함께 삭제한다. 단, 이미 Customer
    Quotation 이나 Order 로 진행된 건은 데이터 보호를 위해 삭제를 막는다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            raise HTTPException(status_code=404, detail="RFQ를 찾을 수 없습니다.")

        if s.query(Quotation).filter_by(rfq_id=rfq_id).first():
            raise HTTPException(status_code=400,
                detail="이미 Customer Quotation 이 연결된 RFQ 입니다. 먼저 견적을 정리하세요.")
        if s.query(Order).filter_by(rfq_id=rfq_id).first():
            raise HTTPException(status_code=400,
                detail="이미 Order 로 진행된 RFQ 입니다. 삭제할 수 없습니다.")

        rfq_no = rfq.rfq_no
        vrfq_ids = [v.id for v in s.query(VendorRFQ).filter_by(rfq_id=rfq_id).all()]
        if vrfq_ids:
            (s.query(VendorQuote)
             .filter(VendorQuote.vendor_rfq_id.in_(vrfq_ids))
             .delete(synchronize_session=False))
        s.query(VendorRFQ).filter_by(rfq_id=rfq_id).delete(synchronize_session=False)
        from db.models import FreightQuote
        s.query(FreightQuote).filter_by(rfq_id=rfq_id).delete(synchronize_session=False)
        s.query(RFQ).filter_by(id=rfq_id).delete(synchronize_session=False)
        s.commit()
        return {"ok": True, "rfq_no": rfq_no}
    finally:
        s.close()
