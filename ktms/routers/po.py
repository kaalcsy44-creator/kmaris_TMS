"""K-Maris TMS — po routes (split from admin_api.py; behavior unchanged)."""
from __future__ import annotations

from _core import (
    ARRecord,
    CommercialInvoice,
    Customer,
    DeliveryProof,
    Depends,
    File,
    Form,
    HTTPException,
    INTERNAL_STEPS,
    List,
    Order,
    OrderCreate,
    OrderStatus,
    OrderUpdate,
    PackingList,
    PurchaseOrder,
    PurchaseOrderCreate,
    PurchaseOrderUpdate,
    Quotation,
    QuotationStatus,
    RFQ,
    Response,
    ShippingAdvice,
    StageCompleteBody,
    TaxInvoiceData,
    UploadFile,
    User,
    Vendor,
    VendorPoPreview,
    VendorQuote,
    resolve_signature,
    signature_html_for,
    VendorRFQ,
    Vessel,
    _base_meta,
    _enum_val,
    _first_rfq_iso,
    _fmt_received,
    _item_view,
    _kst,
    _kst_iso,
    _ocr_image_media_type,
    _order_for_rfq,
    _orders_for_rfq,
    _next_kmaris_po_no,
    _pipeline_stage,
    _project_no_for_order,
    _project_no_map,
    _quotation_total,
    _own_uid,
    _rfq_for_order,
    _rfq_no_disp,
    _status_label,
    _total_amount,
    _vendor_po_email_body,
    _vrfq_sent_iso,
    adopt_project_pi,
    stamp_order_line_ids,
    app,
    build_po_payload,
    clean_source_files,
    make_document_xlsx,
    date,
    datetime,
    extract_text_from_pdf,
    generate_po_pdf,
    get_current_user,
    get_session,
    os,
    parse_order_fields,
    parse_order_pdf_document,
    PDF_DOC_MAX_BYTES,
    parse_order_image,
    require_token,
    send_email,
    default_from,
    set_manual_stage,
    steps_for,
    vendor_options,
    customer_options,
)
from services.mail_compose import build_attachments, compose_body, compose_parts
from services.item_ledger import apply_line_categories



@app.get("/api/admin/po-overview", dependencies=[Depends(require_token)])
def po_overview(user: dict = Depends(get_current_user)):
    """고객 P/O · Vendor P/O 현황 — RFQ → Order → PurchaseOrder 체인."""
    own = _own_uid(user)
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}

        rows = []
        for r in s.query(RFQ).order_by(RFQ.id.desc()).all():
            if own is not None and r.created_by != own:
                continue  # 조회 범위 'own' — 본인 담당 딜만
            # 한 프로젝트에 고객 P/O(오더)가 여러 건이면 PO No.별로 각각 한 행씩 올린다.
            orders = _orders_for_rfq(s, r.id)

            # RFQ 레벨 공통값(모든 오더가 공유).
            vrfqs = (s.query(VendorRFQ).filter_by(rfq_id=r.id)
                     .order_by(VendorRFQ.id.desc()).all())
            vrfq_at = _fmt_received(_vrfq_sent_iso(vrfqs[0])) if vrfqs else ""
            stage = _pipeline_stage(s, r.id)

            def _row(o):
                # 오더별 Vendor P/O(발주서).
                vpos = (s.query(PurchaseOrder).filter_by(order_id=o.id)
                        .order_by(PurchaseOrder.id.desc()).all()) if o else []
                if vpos:
                    vp0 = vpos[0]
                    vendor_po_no = (vp0.po_no or "—") + (
                        f"  (외 {len(vpos) - 1}건)" if len(vpos) > 1 else "")
                    vendor_nm = vendor_names.get(vp0.vendor_id, "—")
                    vendor_email = vp0.sent_to_email or "—"
                    vendor_po_at = _kst(vp0.created_at)
                else:
                    vendor_po_no = vendor_nm = vendor_email = vendor_po_at = ""
                return {
                    "id": o.id if o else 0,
                    "customer_rfq_no": r.customer_rfq_no or "",
                    "crfq_at": _kst(r.created_at),
                    "kmaris_rfq_no": _rfq_no_disp(r.rfq_no),
                    "vrfq_at": vrfq_at,
                    "customer": cust_names.get(r.customer_id, "—"),
                    "project_title": getattr(r, "project_title", None) or "",
                    "vessel": vessel_names.get(r.vessel_id, "") if r.vessel_id else "",
                    "customer_po_no": (o.po_no if o else "") or "",
                    # 고객 P/O 수신 일시 (시·분) — 시스템 수신(created_at) 기준
                    "customer_po_at": _kst(o.created_at) if o else "",
                    "item_count": len((o.items if o else None) or r.items or []),
                    "vendor_po_no": vendor_po_no,
                    "vendor_po_at": vendor_po_at,
                    "vendor": vendor_nm,
                    "vendor_email": vendor_email,
                    "stage": stage,
                    "status": _status_label(stage, r.work_type),
                }

            if orders:
                for o in orders:
                    rows.append(_row(o))
            else:
                # 아직 오더가 없는 RFQ는 id=0 행(대시보드 P/O Received 목록에선 제외됨).
                rows.append(_row(None))
        return {"rows": rows}
    finally:
        s.close()


def _order_vessel(s, order):
    """오더 문서(발주서·CI/PL 메일)에 인쇄할 선박 — 오더 값이 먼저, 비었으면 딜·견적 것.

    오더의 vessel_id 는 화면에서 고칠 수 있는 값이라 있으면 그것이 옳다. 다만 선박을
    딜에만 넣어 둔 경우(오더를 만든 뒤 등록하는 등) 오더 사본은 비어 있는데, 목록·상세는
    이미 딜 값으로 메워 보여 준다. 문서만 빈칸으로 나가면 화면과 종이가 어긋난다."""
    if not order:
        return None
    rfq = _rfq_for_order(s, order)
    qtn = (s.query(Quotation).filter_by(id=order.quotation_id).first()
           if getattr(order, "quotation_id", None) else None)
    vid = order.vessel_id or (rfq.vessel_id if rfq else None) or (qtn.vessel_id if qtn else None)
    return s.query(Vessel).filter_by(id=vid).first() if vid else None


def _order_project_title(s, order) -> str:
    """발주서 양식의 "Project" 칸 — 프로젝트명은 딜(RFQ)이 들고 있다."""
    rfq = _rfq_for_order(s, order) if order else None
    return (getattr(rfq, "project_title", None) or "") if rfq else ""


@app.get("/api/admin/order/{order_id}", dependencies=[Depends(require_token)])
def order_detail(order_id: int):
    """Order 1건 상세 — 고객 P/O, Vendor P/O, 품목, 연결 문서."""
    s = get_session()
    try:
        o = s.query(Order).filter_by(id=order_id).first()
        if not o:
            raise HTTPException(status_code=404, detail="Order not found")

        cust = s.query(Customer).filter_by(id=o.customer_id).first()
        rfq = _rfq_for_order(s, o)
        qtn = s.query(Quotation).filter_by(id=o.quotation_id).first() if o.quotation_id else None
        # 오더에 선박이 없으면 프로젝트(RFQ)·견적의 선박을 순서대로 사용해 표시한다.
        _vid = o.vessel_id or (rfq.vessel_id if rfq else None) or (qtn.vessel_id if qtn else None)
        vessel = s.query(Vessel).filter_by(id=_vid).first() if _vid else None
        stage = _pipeline_stage(s, rfq.id) if rfq else 5

        steps = [{
            "no": i,
            "name": name,
            "state": ("done" if i < stage else "current" if i == stage else "todo"),
        } for i, name in enumerate(steps_for(rfq.work_type if rfq else None), start=1)]

        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
        vendor_emails = {v.id: v.email for v in s.query(Vendor).all()}
        vpos = (s.query(PurchaseOrder).filter_by(order_id=o.id)
                .order_by(PurchaseOrder.id.desc()).all())
        vendor_po_view = [{
            "id": po.id,
            "po_no": po.po_no or "",
            "vendor": vendor_names.get(po.vendor_id, "—"),
            "vendor_email": po.sent_to_email or vendor_emails.get(po.vendor_id, "") or "",
            "date": po.date or "",
            "sent_date": po.sent_date or "",
            "status": po.status or "",
            "item_count": len(po.items or []),
        } for po in vpos]

        ci = s.query(CommercialInvoice).filter_by(order_id=o.id).order_by(CommercialInvoice.id.asc()).first()  # 대표 CI(첫 장)
        sa = s.query(ShippingAdvice).filter_by(order_id=o.id).order_by(ShippingAdvice.id.desc()).first()
        pl = (s.query(PackingList).filter_by(ci_id=ci.id).order_by(PackingList.id.desc()).first()
              if ci else None)
        tax = (s.query(TaxInvoiceData).filter_by(ci_id=ci.id).order_by(TaxInvoiceData.id.desc()).first()
               if ci else None)
        # 본 청구만 — 이 목록은 "이 오더의 청구서"를 뜻한다(추가비용은 제 탭에서 본다).
        ars = (s.query(ARRecord).filter_by(order_id=o.id)
               .filter(ARRecord.kind != "extra").order_by(ARRecord.id.desc()).all())

        return {
            "id": o.id,
            "assignee_id": (rfq.created_by or 0) if rfq else 0,
            "customer_po_no": o.po_no or "",
            "customer_po_at": o.date or "",
            "rfq_no": _rfq_no_disp(rfq.rfq_no) if rfq else "",
            "customer_rfq_no": (rfq.customer_rfq_no or _rfq_no_disp(rfq.rfq_no)) if rfq else "",
            "quotation_no": qtn.qtn_no if qtn else "",
            "currency": o.currency or (qtn.currency if qtn else None) or "USD",
            "project_no": _project_no_map(s).get(rfq.id, "") if rfq else "",
            "first_rfq_at": _first_rfq_iso(rfq),
            "customer": cust.name if cust else "—",
            "customer_contact": (cust.contact if cust else "") or "",
            "customer_email": (cust.email if cust else "") or "",
            "vessel_id": _vid or 0,
            "vessel": vessel.name if vessel else "",
            "work_type": _enum_val(rfq.work_type) if (rfq and rfq.work_type) else "부품공급",
            "trade_type": o.trade_type or "수출",
            "project_title": (rfq.project_title or "") if rfq else "",
            "status": _status_label(stage, rfq.work_type) if rfq else _enum_val(o.status),
            "order_status": _enum_val(o.status),
            "stage": stage,
            "promised_delivery": o.promised_delivery or "",
            "shipped_date": o.shipped_date or "",
            "delivered_date": o.delivered_date or "",
            "tracking_token": o.tracking_token or "",
            "steps": steps,
            "items": [_item_view(it) for it in (o.items or [])],
            # 총액 할인율(%) — null 이면 이 칸이 생기기 전 오더(화면은 0 으로 보이고 저장 시 그대로 둔다).
            "discount_pct": getattr(o, "discount_pct", None),
            "terms": getattr(o, "terms", None) or {},
            "source_files": getattr(o, "source_files", None) or [],
            "vendor_pos": vendor_po_view,
            "documents": {
                "ci_no": ci.ci_no if ci else "",
                "pl_no": pl.pl_no if pl else "",
                "sa_no": sa.sa_no if sa else "",
                "tax_no": tax.tax_no if tax else "",
                "ar": [{
                    "ci_no": ar.ci_no or "",
                    "currency": ar.currency or "USD",
                    "invoice_amount": round(ar.invoice_amount or 0, 2),
                    "paid_amount": round(ar.paid_amount or 0, 2),
                    "due_date": ar.due_date or "",
                    "status": _enum_val(ar.status),
                } for ar in ars],
            },
        }
    finally:
        s.close()


@app.get("/api/admin/po-work-options", dependencies=[Depends(require_token)])
def po_work_options():
    """P/O 작업 탭용 옵션 — Streamlit Customer P/O / Vendor P/O 탭 데이터."""
    s = get_session()
    try:
        # 고객·벤더 모두 이름순 + 거래 빈도(uses) — 자주 거래하는 곳을 드롭다운 위쪽에 모으는 데 쓴다.
        customers = customer_options(s)
        vessels = [{
            "id": v.id,
            "name": v.name,
            "customer_id": v.customer_id,
            "imo": v.imo or "",
            "engine_type": v.engine_type or "",
        } for v in s.query(Vessel).order_by(Vessel.name).all()]
        # 이름순 + 거래 빈도(uses) — 자주 거래하는 벤더를 드롭다운 위쪽에 모으는 데 쓴다.
        vendors = vendor_options(s)

        cust_names = {c["id"]: c["name"] for c in customers}
        vessel_names = {v["id"]: v["name"] for v in vessels}
        vessel_by_id = {v["id"]: v for v in vessels}
        user_names = {u.id: u.username for u in s.query(User).all()}

        rfqs = []
        for r in s.query(RFQ).order_by(RFQ.id.desc()).all():
            stage = _pipeline_stage(s, r.id)
            rfqs.append({
                "id": r.id,
                "rfq_no": _rfq_no_disp(r.rfq_no),
                "customer_rfq_no": r.customer_rfq_no or "",
                "customer_id": r.customer_id,
                "customer": cust_names.get(r.customer_id, "—"),
                "vessel_id": r.vessel_id,
                "vessel": vessel_names.get(r.vessel_id, "") if r.vessel_id else "",
                "status": _status_label(stage, r.work_type),
                "items": [_item_view(it) for it in (r.items or [])],
            })

        # 견적이 원가 출처로 링크한 벤더 견적번호 — id→번호 맵으로 한 번에 조회(N+1 방지).
        vq_no_by_id = {
            vq.id: (vq.vendor_quote_no or "")
            for vq in s.query(VendorQuote.id, VendorQuote.vendor_quote_no).all()
        }
        quotations = []
        for q in s.query(Quotation).order_by(Quotation.id.desc()).all():
            _vq_id = getattr(q, "vendor_quote_id", None)
            quotations.append({
                "id": q.id,
                "qtn_no": q.qtn_no,
                "rfq_id": q.rfq_id,
                "customer_id": q.customer_id,
                "customer": cust_names.get(q.customer_id, "—"),
                "vessel_id": q.vessel_id,
                "vessel": vessel_names.get(q.vessel_id, "") if q.vessel_id else "",
                "status": _enum_val(q.status),
                # 견적일·발송일 — 5단계 "Load customer quote" 고르기 창에서 견적서를 가르는 데 쓴다.
                "date": q.date or "",
                "sent_date": q.sent_date or ((q.sent_at or "")[:10]),
                "currency": q.currency or "USD",
                "amount": round(_quotation_total(q.items or [], getattr(q, "discount_pct", 0) or 0), 2),
                # 총액 할인율(%) — 오더로 불러올 때 단가에 반영해 최종가(할인가)로 받는다.
                "discount_pct": float(getattr(q, "discount_pct", 0) or 0),
                # 이 견적이 링크한 벤더 견적번호(미링크면 ""). 개요에서 매입측 표기에 쓴다.
                "vendor_quote_no": vq_no_by_id.get(_vq_id, "") if _vq_id else "",
                "items": [_item_view(it) for it in (q.items or [])],
            })

        orders = []
        for o in s.query(Order).order_by(Order.id.desc()).all():
            rfq = _rfq_for_order(s, o)
            qtn = s.query(Quotation).filter_by(id=o.quotation_id).first() if o.quotation_id else None
            stage = _pipeline_stage(s, rfq.id) if rfq else 5
            _ovid = o.vessel_id or (rfq.vessel_id if rfq else None) or (qtn.vessel_id if qtn else None)  # 오더 미지정 시 RFQ·견적 선박
            orders.append({
                "id": o.id,
                # 프로젝트 워크스페이스에서 이 오더가 어느 RFQ(프로젝트)에 속하는지 식별용.
                "rfq_id": rfq.id if rfq else 0,
                # 이 오더가 어느 견적에서 나왔는지. 견적 없이 등록된 오더는 0 —
                # 프로젝트 개요의 선박별 Quote→P/O→C/I 이력에서 "견적 없음"으로 표시된다.
                "quotation_id": o.quotation_id or 0,
                "customer_id": o.customer_id,
                "customer": cust_names.get(o.customer_id, "—"),
                "vessel_id": _ovid or 0,
                "vessel": vessel_names.get(_ovid, "") if _ovid else "",
                # 새 발주서의 IMO No.·Engine Type 칸 기본값(저장된 발주서는 상세 API 가 준다).
                "vessel_imo": vessel_by_id.get(_ovid, {}).get("imo", ""),
                "vessel_engine_type": vessel_by_id.get(_ovid, {}).get("engine_type", ""),
                "po_no": o.po_no or "",
                "date": o.date or "",
                "trade_type": o.trade_type or "수출",
                "currency": o.currency or (qtn.currency if qtn else None) or "USD",
                "status": _status_label(stage, rfq.work_type) if rfq else _enum_val(o.status),
                "items": [_item_view(it) for it in (o.items or [])],
                "discount_pct": getattr(o, "discount_pct", None),
                # 공통 식별 컬럼
                "project_title": (getattr(rfq, "project_title", None) or "") if rfq else "",
                "contact_person": (getattr(rfq, "contact_person", None) or "") if rfq else "",
                "assignee": (user_names.get(rfq.created_by, "") or "") if rfq else "",
                "assignee_id": (rfq.created_by or 0) if rfq else 0,
                "work_type": (_enum_val(rfq.work_type) if rfq and rfq.work_type else "부품공급"),
                "first_rfq_at": _first_rfq_iso(rfq),
                "project_no": _project_no_map(s).get(rfq.id, "") if rfq else "",
            })

        purchase_orders = []
        for po in s.query(PurchaseOrder).order_by(PurchaseOrder.id.desc()).all():
            o = s.query(Order).filter_by(id=po.order_id).first()
            vendor = s.query(Vendor).filter_by(id=po.vendor_id).first()
            rfq = _rfq_for_order(s, o) if o else None
            qtn = s.query(Quotation).filter_by(id=o.quotation_id).first() if o and o.quotation_id else None
            purchase_orders.append({
                "id": po.id,
                "po_no": po.po_no or "",
                "order_id": po.order_id,
                "customer_po_no": (o.po_no if o else "") or "",
                "vendor_id": po.vendor_id,
                "vendor": vendor.name if vendor else "—",
                "vendor_email": po.sent_to_email or (vendor.email if vendor else "") or "",
                "date": po.date or "",
                "sent_date": po.sent_date or "",
                "status": po.status or "",
                "sent": po.status == "이메일 발송완료",
                "items": [_item_view(it) for it in (po.items or [])],
                # 발주서 통화 = 저장된 발주 통화 우선. 없으면 오더·견적·USD 순 상속.
                "currency": po.currency or (o.currency if o else None) or (qtn.currency if qtn else None) or "USD",
                # 공통 식별 컬럼
                "customer": cust_names.get(o.customer_id, "—") if o else "—",
                "project_title": (getattr(rfq, "project_title", None) or "") if rfq else "",
                "contact_person": (getattr(rfq, "contact_person", None) or "") if rfq else "",
                "assignee": (user_names.get(rfq.created_by, "") or "") if rfq else "",
                "assignee_id": (rfq.created_by or 0) if rfq else 0,
                "vessel": (vessel_names.get(o.vessel_id or (rfq.vessel_id if rfq else None), "") if o else ""),
                "trade_type": (o.trade_type or "수출") if o else "수출",
                "work_type": (_enum_val(rfq.work_type) if rfq and rfq.work_type else "부품공급"),
                "first_rfq_at": _first_rfq_iso(rfq),
                "project_no": _project_no_map(s).get(rfq.id, "") if rfq else "",
            })

        return {
            "customers": customers,
            "vessels": vessels,
            "vendors": vendors,
            "rfqs": rfqs,
            "quotations": quotations,
            "orders": orders,
            "purchase_orders": purchase_orders,
            "smtp_configured": bool(os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD")),
        }
    finally:
        s.close()


@app.post("/api/admin/ocr/order", dependencies=[Depends(require_token)])
def ocr_order_pdf(file: UploadFile = File(...)):
    """Customer P/O 자동 입력 — PDF 또는 이미지/캡쳐 지원."""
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
            return parse_order_image(file.file.read(), img_media, customer_names)
        if fname.endswith(".pdf"):
            # RFQ 자동입력과 같은 이유로 PDF 는 파일 그대로 넘긴다(표를 표로 읽게).
            data = file.file.read()
            if len(data) <= PDF_DOC_MAX_BYTES:
                try:
                    return parse_order_pdf_document(data, customer_names)
                except Exception:
                    pass
            file.file.seek(0)
            raw_text = extract_text_from_pdf(file.file)
            if not raw_text:
                raise HTTPException(status_code=400, detail="PDF에서 텍스트를 추출할 수 없습니다.")
            return parse_order_fields(raw_text, customer_names)
        raise HTTPException(status_code=400, detail="PDF 또는 이미지(PNG·JPG·WEBP) 파일만 업로드할 수 있습니다.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"OCR 추출 실패: {exc}") from exc


@app.post("/api/admin/orders", dependencies=[Depends(require_token)])
def create_order(body: OrderCreate):
    """Customer P/O 수신 탭 — 신규 오더 등록."""
    s = get_session()
    try:
        cust = s.query(Customer).filter_by(id=body.customer_id).first()
        if not cust:
            raise HTTPException(status_code=400, detail="Customer를 선택하세요.")
        qtn = s.query(Quotation).filter_by(id=body.quotation_id).first() if body.quotation_id else None
        rfq_id = body.rfq_id or (qtn.rfq_id if qtn else None)
        rfq_obj = s.query(RFQ).filter_by(id=rfq_id).first() if rfq_id else None
        # 선박 미지정 시 프로젝트(RFQ)·견적의 선박을 승계 → 상세에서 선박이 비지 않도록.
        vessel_id = body.vessel_id or (rfq_obj.vessel_id if rfq_obj else None) or (qtn.vessel_id if qtn else None)
        items = []
        for it in body.items:
            if not (it.part_no or it.description):
                continue
            qty = it.qty or 1
            unit_price = it.unit_price or 0
            items.append({
                "part_no": it.part_no.strip(),
                "description": it.description.strip(),
                "type": (it.type or "").strip(),
                "serial_no": (it.serial_no or "").strip(),
                "maker": it.maker.strip(),
                "qty": qty,
                "unit": it.unit or "PCS",
                "unit_price": unit_price,
                "amount": it.amount if it.amount is not None else qty * unit_price,
                "remark": (it.remark or "").strip(),
                "lead_time": (getattr(it, "lead_time", "") or "").strip(),   # 납기(발주서 Lead Time 열)
                "category_id": it.category_id,   # 입력 시 고른 품목 분류(선택)
                "applied_to": it.applied_to,   # 용역이 닿은 계통(선택)
                # 옵션 표시행 표식 — 견적에서 나눠 둔 옵션이 이 문서에서도 그대로 서게 한다.
                "row_kind": (getattr(it, "row_kind", "") or ""),
                # "문서에서 제외" 표식 — 여기서 빠지면 화면에서 제외해도 저장이 안 된다.
                "excluded": bool(it.excluded),
                # 라인 ID — 이 줄이 딜의 어느 줄인지. 개요의 Quote → P/O → C/I 가로줄이
                # 품번 추측 없이 맞으려면 발주서·오더까지 안고 내려가야 한다.
                "lid": (getattr(it, "lid", "") or "").strip(),
                "src_qtn_id": getattr(it, "src_qtn_id", None) or (qtn.id if qtn else None),
            })
        # lid 없는 줄(Auto-fill 로 읽은 P/O 등)은 가져온 견적의 줄과 짝지어 이름을 붙인다 —
        # 견적 줄 원장이 "어느 줄이 발주됐나"를 이 이름으로 센다.
        src_ids = {it.get("src_qtn_id") for it in items if it.get("src_qtn_id")}
        stamp_order_line_ids(s, rfq_obj, items, src_ids)

        order = Order(
            quotation_id=qtn.id if qtn else None,
            rfq_id=rfq_id,
            customer_id=cust.id,
            vessel_id=vessel_id,
            po_no=(body.po_no or "").strip(),
            date=body.date or date.today().isoformat(),
            currency=(body.currency or (qtn.currency if qtn else None) or "USD"),
            trade_type=(body.trade_type or "수출").strip() or "수출",
            promised_delivery=body.promised_delivery or None,
            discount_pct=body.discount_pct,
            status=OrderStatus.RECEIVED,
            items=items,
            terms=body.terms or {},
            source_files=clean_source_files(body.source_files),
        )
        s.add(order)
        s.flush()   # order.id 확보 — 아래 PI 승계가 이 오더에 붙는다.
        # 4단계(견적)에서 선급금 청구용으로 미리 만들어 둔 Proforma Invoice 를 이 오더로
        # 승계한다. 안 하면 7단계(오더로만 찾는다)에서 그 PI 가 사라진 것처럼 보인다.
        adopt_project_pi(s, order)
        # 줄을 가져온 견적은 모두 수주(일부 줄이어도) — 남은 줄은 견적 줄 원장이 따로 센다.
        for q in ({qtn} if qtn else set()) | set(
                s.query(Quotation).filter(Quotation.id.in_(src_ids)).all() if src_ids else []):
            if q.status != QuotationStatus.WON:
                q.status = QuotationStatus.WON
        # 라인에서 고른 분류(선택)를 품목 마스터에 반영.
        apply_line_categories(s, items)
        s.commit()
        return {"ok": True, "id": order.id, "project_no": _project_no_for_order(s, order)}
    finally:
        s.close()


@app.put("/api/admin/orders/{order_id}", dependencies=[Depends(require_token)])
def update_order(order_id: int, body: OrderUpdate):
    """오더 수정 — 헤더 필드 + 품목 리스트 교체."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="오더를 찾을 수 없습니다.")
        if body.customer_id is not None:
            order.customer_id = body.customer_id
        if body.vessel_id is not None:
            order.vessel_id = body.vessel_id or None
        if body.po_no is not None:
            order.po_no = body.po_no.strip()
        if body.date is not None:
            order.date = body.date or order.date
        if body.currency is not None:
            order.currency = body.currency or "USD"
        if body.trade_type is not None:
            order.trade_type = (body.trade_type or "수출").strip() or "수출"
        if body.promised_delivery is not None:
            order.promised_delivery = body.promised_delivery or None
        if body.discount_pct is not None:
            order.discount_pct = float(body.discount_pct or 0)
        if body.items is not None:
            items = []
            for it in body.items:
                if not (it.part_no or it.description):
                    continue
                qty = it.qty or 1
                unit_price = it.unit_price or 0
                items.append({
                    "part_no": it.part_no.strip(),
                    "description": it.description.strip(),
                    "type": (it.type or "").strip(),
                    "serial_no": (it.serial_no or "").strip(),
                    "maker": it.maker.strip(),
                    "qty": qty,
                    "unit": it.unit or "PCS",
                    "unit_price": unit_price,
                    "amount": it.amount if it.amount is not None else qty * unit_price,
                    "remark": (it.remark or "").strip(),
                    "lead_time": (getattr(it, "lead_time", "") or "").strip(),   # 납기(발주서 Lead Time 열)
                    "category_id": it.category_id,   # 입력 시 고른 품목 분류(선택)
                    "applied_to": it.applied_to,   # 용역이 닿은 계통(선택)
                    # 옵션 표시행 표식 — 견적에서 나눠 둔 옵션이 이 문서에서도 그대로 서게 한다.
                    "row_kind": (getattr(it, "row_kind", "") or ""),
                    # "문서에서 제외" 표식 — 여기서 빠지면 화면에서 제외해도 저장이 안 된다.
                    "excluded": bool(it.excluded),
                    # 라인 ID — 이 줄이 딜의 어느 줄인지(개요의 가로줄이 이것으로 맞는다).
                    "lid": (getattr(it, "lid", "") or "").strip(),
                    "src_qtn_id": getattr(it, "src_qtn_id", None) or order.quotation_id,
                })
            src_ids = {it.get("src_qtn_id") for it in items if it.get("src_qtn_id")}
            stamp_order_line_ids(s, _rfq_for_order(s, order), items, src_ids)
            for q in (s.query(Quotation).filter(Quotation.id.in_(src_ids)).all() if src_ids else []):
                if q.status != QuotationStatus.WON:
                    q.status = QuotationStatus.WON
            order.items = items
            apply_line_categories(s, items)
        if body.terms is not None:
            order.terms = body.terms or {}
        if body.source_files is not None:
            order.source_files = clean_source_files(body.source_files)
        s.commit()
        return {"ok": True, "id": order.id, "project_no": _project_no_for_order(s, order)}
    finally:
        s.close()


@app.delete("/api/admin/orders/{order_id}", dependencies=[Depends(require_token)])
def delete_order(order_id: int):
    """오더 삭제 — 발주서·문서·AR 등 다운스트림이 있으면 데이터 보호를 위해 거부한다."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="오더를 찾을 수 없습니다.")
        if s.query(PurchaseOrder).filter_by(order_id=order_id).first():
            raise HTTPException(status_code=400,
                detail="발주서(Vendor P/O)가 연결된 오더입니다. 먼저 발주서를 삭제하세요.")
        if s.query(CommercialInvoice).filter_by(order_id=order_id).first() or \
           s.query(ShippingAdvice).filter_by(order_id=order_id).first():
            raise HTTPException(status_code=400,
                detail="선적/송장 문서가 연결된 오더입니다. 삭제할 수 없습니다.")
        if s.query(ARRecord).filter_by(order_id=order_id).first():
            raise HTTPException(status_code=400,
                detail="AR(미수금) 기록이 연결된 오더입니다. 삭제할 수 없습니다.")
        project_no = _project_no_for_order(s, order)
        # 연결된 견적 상태(수주확정)는 되돌리지 않는다(별도 화면에서 관리).
        s.query(DeliveryProof).filter_by(order_id=order_id).delete(synchronize_session=False)
        s.query(Order).filter_by(id=order_id).delete(synchronize_session=False)
        s.commit()
        return {"ok": True, "project_no": project_no}
    finally:
        s.close()


@app.get("/api/admin/vendor-po/next-no", dependencies=[Depends(require_token)])
def next_vendor_po_no_endpoint():
    """자동채번 미리보기 — 다음 K-Maris (Vendor) P/O No.(KMS-ORD-yymm-nnn). 할당하지 않음."""
    s = get_session()
    try:
        return {"po_no": _next_kmaris_po_no(s)}
    finally:
        s.close()


@app.post("/api/admin/vendor-pos", dependencies=[Depends(require_token)])
def create_purchase_order(body: PurchaseOrderCreate):
    """Vendor P/O 발신 탭 — 발주서 생성."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=body.order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="오더를 찾을 수 없습니다.")
        vendor = s.query(Vendor).filter_by(id=body.vendor_id).first()
        if not vendor:
            raise HTTPException(status_code=400, detail="Vendor를 선택하세요.")

        items = []
        for it in body.items:
            if not (it.part_no or it.description):
                continue
            qty = it.qty or 1
            unit_price = it.unit_price or 0
            items.append({
                "part_no": it.part_no.strip(),
                "description": it.description.strip(),
                "type": (it.type or "").strip(),
                "serial_no": (it.serial_no or "").strip(),
                "maker": it.maker.strip(),
                "qty": qty,
                "unit": it.unit or "PCS",
                "unit_price": unit_price,
                "amount": it.amount if it.amount is not None else qty * unit_price,
                "remark": (it.remark or "").strip(),
                "lead_time": (getattr(it, "lead_time", "") or "").strip(),   # 납기(발주서 Lead Time 열)
                "category_id": it.category_id,   # 입력 시 고른 품목 분류(선택)
                "applied_to": it.applied_to,   # 용역이 닿은 계통(선택)
                # 옵션 표시행 표식 — 견적에서 나눠 둔 옵션이 이 문서에서도 그대로 서게 한다.
                "row_kind": (getattr(it, "row_kind", "") or ""),
                # "문서에서 제외" 표식 — 여기서 빠지면 화면에서 제외해도 저장이 안 된다.
                "excluded": bool(it.excluded),
                # 라인 ID — 이 줄이 딜의 어느 줄인지. 개요의 Quote → P/O → C/I 가로줄이
                # 품번 추측 없이 맞으려면 발주서·오더까지 안고 내려가야 한다.
                "lid": (getattr(it, "lid", "") or "").strip(),
            })

        # 번호: 수동 입력값 우선(중복 검사), 비우면 자동 채번(KMS-ORD-yymm-nnn).
        po_no = (body.po_no or "").strip() or None
        if po_no and s.query(PurchaseOrder).filter_by(po_no=po_no).first():
            raise HTTPException(status_code=400, detail=f"이미 존재하는 PO No. 입니다: {po_no}")
        if not po_no:
            po_no = _next_kmaris_po_no(s)
        # 발주 통화: 명시값 우선, 없으면 오더 통화 상속(오더가 KRW면 발주서도 KRW).
        _po_cur = (body.currency or "").strip() or (order.currency or None)
        po = PurchaseOrder(
            po_no=po_no,
            order_id=order.id,
            vendor_id=vendor.id,
            date=body.date or date.today().isoformat(),
            currency=_po_cur,
            items=items,
            terms=body.terms or {},
            status="발주완료",
            source_files=clean_source_files(body.source_files),
        )
        s.add(po)
        order.status = OrderStatus.PO_SENT
        apply_line_categories(s, items)
        s.commit()
        return {"ok": True, "id": po.id, "po_no": po.po_no}
    finally:
        s.close()


@app.get("/api/admin/vendor-pos/{po_id}", dependencies=[Depends(require_token)])
def vendor_po_detail(po_id: int):
    """Vendor P/O(발주서) 1건 상세."""
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        order = s.query(Order).filter_by(id=po.order_id).first()
        vendor = s.query(Vendor).filter_by(id=po.vendor_id).first()
        rfq = _rfq_for_order(s, order) if order else None
        qtn = s.query(Quotation).filter_by(id=order.quotation_id).first() if order and order.quotation_id else None
        vessel = _order_vessel(s, order) if order else None
        return {
            "id": po.id,
            "po_no": po.po_no or "",
            # 선박 마스터 값 — 발주서의 IMO No.·Engine Type 칸 기본값(terms 로 덮어쓸 수 있다).
            "vessel_imo": (vessel.imo if vessel else "") or "",
            "vessel_engine_type": (vessel.engine_type if vessel else "") or "",
            "order_id": po.order_id,
            "assignee_id": (rfq.created_by or 0) if rfq else 0,
            "customer_po_no": (order.po_no if order else "") or "",
            **_base_meta(s, rfq, order),   # 공통 기본정보
            "vendor_id": po.vendor_id or 0,
            "vendor": vendor.name if vendor else "—",
            # 발송 전이면 발주서에 고른 공급자 Email → 벤더 대표 메일 순.
            "vendor_email": po.sent_to_email or ((getattr(po, "terms", None) or {}).get("supplier_email") or "").strip()
                            or (vendor.email if vendor else "") or "",
            "date": po.date or "",
            "sent_date": po.sent_date or "",
            "status": po.status or "",
            "sent": po.status == "이메일 발송완료",
            # 발주서 통화 = 저장된 발주 통화 우선. 없으면(기존 발주서) 오더·견적·USD 순 상속.
            "currency": po.currency or (order.currency if order else None) or (qtn.currency if qtn else None) or "USD",
            "items": [_item_view(it) for it in (po.items or [])],
            "terms": getattr(po, "terms", None) or {},
            "source_files": getattr(po, "source_files", None) or [],
        }
    finally:
        s.close()


@app.put("/api/admin/vendor-pos/{po_id}", dependencies=[Depends(require_token)])
def update_purchase_order(po_id: int, body: PurchaseOrderUpdate):
    """발주서 수정 — Vendor·발주일·상태·품목 교체."""
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        if body.vendor_id is not None:
            po.vendor_id = body.vendor_id
        if body.po_no is not None:
            new_no = body.po_no.strip()
            if new_no and new_no != po.po_no:
                if s.query(PurchaseOrder).filter(PurchaseOrder.po_no == new_no, PurchaseOrder.id != po.id).first():
                    raise HTTPException(status_code=400, detail=f"이미 존재하는 PO No. 입니다: {new_no}")
                po.po_no = new_no
        if body.date is not None:
            po.date = body.date or po.date
        if body.currency is not None:
            po.currency = body.currency.strip() or None
        if body.sent_date is not None:
            # 메일 발송 없이도 수동으로 발송일 입력 가능 (빈 값이면 해제)
            po.sent_date = body.sent_date.strip() or None
        if body.status is not None:
            po.status = body.status.strip() or po.status
        if body.items is not None:
            items = []
            for it in body.items:
                if not (it.part_no or it.description):
                    continue
                qty = it.qty or 1
                unit_price = it.unit_price or 0
                items.append({
                    "part_no": it.part_no.strip(),
                    "description": it.description.strip(),
                    "type": (it.type or "").strip(),
                    "serial_no": (it.serial_no or "").strip(),
                    "maker": it.maker.strip(),
                    "qty": qty,
                    "unit": it.unit or "PCS",
                    "unit_price": unit_price,
                    "amount": it.amount if it.amount is not None else qty * unit_price,
                    "remark": (it.remark or "").strip(),
                    "lead_time": (getattr(it, "lead_time", "") or "").strip(),   # 납기(발주서 Lead Time 열)
                    "category_id": it.category_id,   # 입력 시 고른 품목 분류(선택)
                    "applied_to": it.applied_to,   # 용역이 닿은 계통(선택)
                    # 옵션 표시행 표식 — 견적에서 나눠 둔 옵션이 이 문서에서도 그대로 서게 한다.
                    "row_kind": (getattr(it, "row_kind", "") or ""),
                    # "문서에서 제외" 표식 — 여기서 빠지면 화면에서 제외해도 저장이 안 된다.
                    "excluded": bool(it.excluded),
                    # 라인 ID — 이 줄이 딜의 어느 줄인지(개요의 가로줄이 이것으로 맞는다).
                    "lid": (getattr(it, "lid", "") or "").strip(),
                })
            po.items = items
            apply_line_categories(s, items)
        if body.terms is not None:
            po.terms = body.terms or {}
        if body.source_files is not None:
            po.source_files = clean_source_files(body.source_files)
        s.commit()
        return {"ok": True, "id": po.id, "po_no": po.po_no}
    finally:
        s.close()


@app.delete("/api/admin/vendor-pos/{po_id}", dependencies=[Depends(require_token)])
def delete_purchase_order(po_id: int):
    """발주서 삭제."""
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        po_no = po.po_no
        s.query(PurchaseOrder).filter_by(id=po_id).delete(synchronize_session=False)
        s.commit()
        return {"ok": True, "po_no": po_no}
    finally:
        s.close()


@app.post("/api/admin/vendor-pos/{po_id}/preview", dependencies=[Depends(require_token)])
def vendor_po_preview(po_id: int, body: VendorPoPreview,
                      user: dict = Depends(get_current_user)):
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        vendor = s.query(Vendor).filter_by(id=po.vendor_id).first()
        order = s.query(Order).filter_by(id=po.order_id).first()
        vessel = _order_vessel(s, order)
        lang = "ko" if body.lang == "ko" else "en"
        subject = (
            f"[K-MARIS] 발주서 송부 — {po.po_no} / {vessel.name if vessel else po.po_no}"
            if lang == "ko"
            else f"[K-MARIS] Purchase Order — {po.po_no} / {vessel.name if vessel else po.po_no}"
        )
        return {
            "to": (vendor.email if vendor else "") or "",
            "from": default_from(),
            "subject": subject,
            # 서명·추가사항은 별도 필드로 다룬다(발송 시 본문 뒤에 합쳐진다).
            "body": _vendor_po_email_body(po, vendor, order, vessel, "", lang,
                                          _project_no_for_order(s, order), inline_signature=False),
            "signature": resolve_signature(s, user.get("id"), lang),
            "pdf_filename": f"{po.po_no}.pdf",
            "smtp_configured": bool(os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD")),
        }
    finally:
        s.close()


@app.get("/api/admin/vendor-pos/{po_id}/pdf", dependencies=[Depends(require_token)])
def vendor_po_pdf(po_id: int):
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        vendor = s.query(Vendor).filter_by(id=po.vendor_id).first()
        order = s.query(Order).filter_by(id=po.order_id).first()
        vessel = _order_vessel(s, order)
        payload = build_po_payload(
            po_no=po.po_no,
            date=po.date or date.today().isoformat(),
            vendor=vendor,
            vessel=vessel,
            items=po.items or [],
            currency=po.currency or (order.currency if order else None) or "USD",
            terms=getattr(po, "terms", None) or {},
            project_title=_order_project_title(s, order),
        )
        pdf = generate_po_pdf(payload)
        return Response(
            content=pdf,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{po.po_no}.pdf"'},
        )
    finally:
        s.close()


@app.get("/api/admin/vendor-pos/{po_id}/xlsx", dependencies=[Depends(require_token)])
def vendor_po_xlsx(po_id: int):
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        vendor = s.query(Vendor).filter_by(id=po.vendor_id).first()
        order = s.query(Order).filter_by(id=po.order_id).first()
        vessel = _order_vessel(s, order)
        payload = build_po_payload(
            po_no=po.po_no,
            date=po.date or date.today().isoformat(),
            vendor=vendor,
            vessel=vessel,
            items=po.items or [],
            currency=po.currency or (order.currency if order else None) or "USD",
            terms=getattr(po, "terms", None) or {},
            project_title=_order_project_title(s, order),
        )
        xlsx = make_document_xlsx("purchase_order", payload)
        return Response(
            content=xlsx,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{po.po_no}.xlsx"'},
        )
    finally:
        s.close()


@app.post("/api/admin/vendor-pos/{po_id}/send", dependencies=[Depends(require_token)])
def vendor_po_send(
    po_id: int,
    to: str = Form(...),
    subject: str = Form(""),
    body: str = Form(""),
    notes: str = Form(""),
    signature: str = Form(""),
    include_signature: bool = Form(True),
    cc: str = Form(""),
    from_email: str = Form(""),
    format: str = Form("pdf"),
    include_document: bool = Form(True),
    files: List[UploadFile] = File(default=[]),
    user: dict = Depends(get_current_user),
):
    """발주서 이메일 발송 — 생성 문서(PDF/XLSX) + 사용자가 추가한 첨부.
    include_document=False 면 문서를 만들지 않고 본문(+업로드 첨부)만 보낸다."""
    s = get_session()
    try:
        po = s.query(PurchaseOrder).filter_by(id=po_id).first()
        if not po:
            raise HTTPException(status_code=404, detail="발주서를 찾을 수 없습니다.")
        if not to.strip():
            raise HTTPException(status_code=400, detail="수신자 이메일을 입력하세요.")
        vendor = s.query(Vendor).filter_by(id=po.vendor_id).first()
        order = s.query(Order).filter_by(id=po.order_id).first()
        vessel = _order_vessel(s, order)
        generated = None
        if include_document:
            payload = build_po_payload(
                po_no=po.po_no,
                date=po.date or date.today().isoformat(),
                vendor=vendor,
                vessel=vessel,
                items=po.items or [],
                currency=po.currency or (order.currency if order else None) or "USD",
                terms=getattr(po, "terms", None) or {},
                project_title=_order_project_title(s, order),
            )
            if format == "xlsx":
                generated = (f"{po.po_no}.xlsx", make_document_xlsx("purchase_order", payload))
            else:
                generated = (f"{po.po_no}.pdf", generate_po_pdf(payload))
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
        po.status = "이메일 발송완료"
        po.sent_to_email = to.strip()
        po.sent_date = date.today().isoformat()
        s.commit()
        return {"ok": True, "sent_date": po.sent_date}
    finally:
        s.close()


@app.post("/api/admin/orders/{order_id}/stage/{stage}/complete",
          dependencies=[Depends(require_token)])
def complete_order_stage(order_id: int, stage: int, body: StageCompleteBody):
    """10(수금) 등 수동 완료 단계를 토글한다. 완료 시 이 고객 P/O(오더)의 stage_dates[stage]에
    지정 시각(없으면 현재)을 기록한다 — 같은 프로젝트의 다른 P/O 는 영향받지 않는다."""
    if not (1 <= stage <= len(INTERNAL_STEPS)):
        raise HTTPException(status_code=400, detail="잘못된 단계 번호입니다.")
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        rfq = _rfq_for_order(s, order)
        if not rfq:
            raise HTTPException(status_code=400, detail="연결된 RFQ가 없습니다.")
        at = ((body.at or "").strip()[:16] or _kst_iso(datetime.utcnow())) if body.done else None
        set_manual_stage(rfq, order, stage, at)
        s.commit()
        return {"ok": True, "stage": _pipeline_stage(s, rfq.id), "done": body.done}
    finally:
        s.close()


@app.post("/api/admin/orders/{order_id}/tax-issued",
          dependencies=[Depends(require_token)])
def set_tax_issued(order_id: int, body: StageCompleteBody):
    """9단계 안의 '고객 세금계산서 발행' 표시를 토글한다(stage_dates["tax"]).

    옛 10단계(Tax Invoice)를 9단계로 흡수하면서 단계 번호가 아니라 9단계의 한 항목이
    됐다 — 그래서 단계 완료 경로(/stage/{n}/complete)와 따로 둔다. 9단계는 청구와 이
    표시(+ 벤더 세금계산서 수취)가 모두 끝나야 완료다."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        rfq = _rfq_for_order(s, order)
        if not rfq:
            raise HTTPException(status_code=400, detail="연결된 RFQ가 없습니다.")
        at = ((body.at or "").strip()[:16] or _kst_iso(datetime.utcnow())) if body.done else None
        set_manual_stage(rfq, order, "tax", at)
        s.commit()
        return {"ok": True, "stage": _pipeline_stage(s, rfq.id), "done": body.done}
    finally:
        s.close()


@app.get("/api/admin/vendor-po-overview", dependencies=[Depends(require_token)])
def vendor_po_overview(user: dict = Depends(get_current_user)):
    """Vendor P/O 발신 내역 — PurchaseOrder 1건당 1행(생성·발송 포함 전체)."""
    own = _own_uid(user)
    s = get_session()
    try:
        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
        ord_map = {o.id: o for o in s.query(Order).all()}
        cust_names = {c.id: c.name for c in s.query(Customer).all()}

        rows = []
        for po in s.query(PurchaseOrder).order_by(PurchaseOrder.id.desc()).all():
            o = ord_map.get(po.order_id)
            if own is not None:
                rr = _rfq_for_order(s, o) if o else None
                if not rr or rr.created_by != own:
                    continue  # 조회 범위 'own' — 본인 담당 딜만
            rows.append({
                "id": po.id,
                "po_no": po.po_no or "",
                "customer": cust_names.get(o.customer_id, "—") if o else "—",
                "vendor": vendor_names.get(po.vendor_id, "—"),
                "vendor_email": po.sent_to_email or "",
                "date": po.date or "",
                "sent_date": po.sent_date or "",
                "status": po.status or "",
                "item_count": len(po.items or []),
                "sent": (po.status == "이메일 발송완료"),
            })
        return {"rows": rows}
    finally:
        s.close()
