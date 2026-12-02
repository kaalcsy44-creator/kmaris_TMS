"""K-Maris TMS — documents routes (split from admin_api.py; behavior unchanged)."""
from __future__ import annotations

import re

from _core import (
    ARRecord,
    ARStatus,
    CommercialInvoice,
    CommercialInvoiceSave,
    Customer,
    DeliveryProof,
    Depends,
    DocumentMilestoneUpdate,
    File,
    HTTPException,
    Order,
    PackingList,
    PackingListSave,
    PodNotesSave,
    ProformaInvoice,
    ProformaInvoiceSave,
    PurchaseOrder,
    Quotation,
    RFQ,
    Response,
    ServiceStageSave,
    ShippingAdvice,
    ShippingAdviceSave,
    ShippingAdviceSend,
    TaxInvoiceData,
    TaxInvoiceSave,
    TaxInvoicePdfReq,
    UploadFile,
    User,
    Vendor,
    Vessel,
    _customer_for_order,
    _deal_done,
    _doc_file_response,
    _doc_filename,
    _doc_vessel_name,
    _document_detail_payload,
    _enum_val,
    _first_rfq_iso,
    _kst_iso,
    _latest_ci,
    _doc_disposition,
    _ocr_image_media_type,
    _order_cis,
    _pods_complete,
    _pick_ci,
    _primary_ci,
    _sync_pl_items,
    _latest_pi,
    ar_from_pi,
    _latest_pl,
    _latest_sa,
    _latest_tax,
    _manual_doc_no,
    _order_for_rfq,
    _project_doc_context,
    _project_no_for_order,
    _project_no_map,
    _project_order,
    _project_pi,
    _counted_rows,
    cached_aggregate,
    _own_uid,
    get_current_user,
    _rfq_for_order,
    _total_amount,
    _tracking_url,
    _vessel_for_order,
    app,
    build_payload,
    date,
    datetime,
    generate_pdf,
    generate_tax_xlsx,
    generate_ci_xlsx,
    generate_pl_xlsx,
    generate_pi_xlsx,
    get_session,
    make_document_xlsx,
    manual_stage_dates,
    require_token,
    send_email,
    set_manual_stage,
    shipping_advice_email_body,
)
from pydantic import BaseModel

from services import packing_sync
from services import hs_suggest as _hs

_CONSIGNEE_KEYS = ("sm_consignee", "consignee_contact", "consignee_email", "consignee_address")


def _ci_doc_shipping(s, order, ci) -> dict:
    """CI·Shipping Mark 출력용 shipping — 저장값의 빈 칸을 딜 정보로 채운다(화면 fillMarkBlanks 와 같은 규칙).
    · 선박·P/O No.: 비어 있으면 딜의 선박(1단계)·고객 P/O 번호(5단계).
    · 수하인(C/O): 2번째 포장부터, 수하인이 비었거나 고객사 기본값 그대로면 대표(1번) CI 의 수하인을 잇는다."""
    sh = dict(ci.shipping or {})
    if not str(sh.get("sm_vessel") or "").strip():
        v = _vessel_for_order(s, order)
        if v and v.name:
            sh["sm_vessel"] = v.name
    if not str(sh.get("sm_po_no") or "").strip() and order.po_no:
        sh["sm_po_no"] = order.po_no
    cis = _order_cis(s, order.id)
    rep = cis[0] if cis else None
    if rep is not None and rep.id != ci.id:
        rsh = rep.shipping or {}
        cust = _customer_for_order(s, order)
        own = str(sh.get("sm_consignee") or "").strip()
        if rsh.get("sm_consignee") and (not own or own == ((cust.name or "") if cust else "")):
            for k in _CONSIGNEE_KEYS:
                sh[k] = rsh.get(k, "")
    return _fill_attn(s, order, sh)


def _fill_attn(s, order, sh: dict) -> dict:
    """마크의 ATTN(수하인 담당자) — CI 담당자 칸이 비면 고객 대표 담당자(문서 당사자 칸과 같은 기본값)."""
    if not str(sh.get("consignee_contact") or "").strip():
        cust = _customer_for_order(s, order)
        if cust and cust.contact:
            sh = {**sh, "consignee_contact": cust.contact}
    return sh



@app.get("/api/admin/documents-overview", dependencies=[Depends(require_token)])
def documents_overview(user: dict = Depends(get_current_user)):
    """문서 현황 — 오더별 CI/PL/SA/Tax 생성 여부와 문서번호."""
    own = _own_uid(user)
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
        user_names = {u.id: u.username for u in s.query(User).all()}
        # order_id → 발주 Vendor 이름들(중복 제거, 발주 순). 표시는 첫 벤더 + 외 N곳.
        po_vendors_by_order: dict[int, list[str]] = {}
        for po in s.query(PurchaseOrder).order_by(PurchaseOrder.id).all():
            nm = vendor_names.get(po.vendor_id)
            if not nm:
                continue
            lst = po_vendors_by_order.setdefault(po.order_id, [])
            if nm not in lst:
                lst.append(nm)

        # ci_id → pl/tax 존재 매핑
        ci_by_order: dict[int, CommercialInvoice] = {}
        for ci in s.query(CommercialInvoice).all():
            # 오더당 대표 CI 1건(첫 장 — 포장별로 나눠도 세금계산서는 여기에 붙는다)
            if ci.order_id not in ci_by_order or ci.id < ci_by_order[ci.order_id].id:
                ci_by_order[ci.order_id] = ci
        pl_ci_ids = {pl.ci_id for pl in s.query(PackingList).all()}
        pl_no_by_ci = {pl.ci_id: pl.pl_no for pl in s.query(PackingList).all()}
        tax_ci_ids = {tx.ci_id for tx in s.query(TaxInvoiceData).all()}
        tax_no_by_ci = {tx.ci_id: tx.tax_no for tx in s.query(TaxInvoiceData).all()}
        sa_by_order: dict[int, ShippingAdvice] = {}
        for sa in s.query(ShippingAdvice).all():
            if sa.order_id not in sa_by_order or sa.id > sa_by_order[sa.order_id].id:
                sa_by_order[sa.order_id] = sa
        # 파일 본문(BLOB)은 읽지 않는다. 포장이 여럿이면 다 모여야 has_pod 다(_pods_complete).
        pods_by_order: dict[int, list] = {}
        for pod in (s.query(DeliveryProof.id, DeliveryProof.order_id, DeliveryProof.ci_id,
                            DeliveryProof.filename).order_by(DeliveryProof.id.asc()).all()):
            pods_by_order.setdefault(pod.order_id, []).append(pod)
        ci_ids_by_order: dict[int, list[int]] = {}
        for cid, oid in s.query(CommercialInvoice.id, CommercialInvoice.order_id).all():
            ci_ids_by_order.setdefault(oid, []).append(cid)

        rows = []
        for o in s.query(Order).order_by(Order.id.desc()).all():
            ci = ci_by_order.get(o.id)
            sa = sa_by_order.get(o.id)
            pods = pods_by_order.get(o.id, [])
            ci_id = ci.id if ci else None
            # 업무타입(서비스)·서비스 단계(7·8 수동완료) 상태 — 이 고객 P/O(오더) 기준
            rfq = _rfq_for_order(s, o)
            if own is not None and (not rfq or rfq.created_by != own):
                continue  # 조회 범위 'own' — 본인 담당 딜만
            wt = _enum_val(rfq.work_type) if (rfq and rfq.work_type) else "부품공급"
            sd = manual_stage_dates(rfq, o)
            svc = getattr(o, "service_info", None) or {}
            rows.append({
                "id": o.id,
                "customer": cust_names.get(o.customer_id, "—"),
                "project_title": (getattr(rfq, "project_title", None) or "") if rfq else "",
                "contact_person": (getattr(rfq, "contact_person", None) or "") if rfq else "",
                "assignee": (user_names.get(rfq.created_by, "") or "") if rfq else "",
                "assignee_id": (rfq.created_by or 0) if rfq else 0,
                "vessel": vessel_names.get(o.vessel_id, "") if o.vessel_id else "",
                "po_no": o.po_no or "",
                "trade_type": o.trade_type or "수출",
                "work_type": wt,
                "vendor": (lambda v: (v[0] + (f"  (외 {len(v) - 1}곳)" if len(v) > 1 else "")) if v else "")(po_vendors_by_order.get(o.id, [])),
                "first_rfq_at": _first_rfq_iso(rfq),
                "project_no": _project_no_map(s).get(rfq.id, "") if rfq else "",
                "ci_no": ci.ci_no if ci else "",
                "pl_no": pl_no_by_ci.get(ci_id, "") if ci_id else "",
                "sa_no": sa.sa_no if sa else "",
                "sa_sent_date": (sa.sent_date or "") if sa else "",
                "tax_no": tax_no_by_ci.get(ci_id, "") if ci_id else "",
                "pod_filename": (pods[-1].filename or "") if pods else "",
                "has_ci": bool(ci),
                "has_pl": bool(ci_id and ci_id in pl_ci_ids),
                "has_sa": bool(sa),
                "has_pod": _pods_complete(pods, ci_ids_by_order.get(o.id, [])),
                "has_tax": bool(ci_id and ci_id in tax_ci_ids),
                # 서비스 단계 수동 완료 상태(7). 8(Complete·Report)은 has_pod, 9(Billing)은 svc_billed.
                "svc_ready_done": bool(sd.get("7")),
                "svc_billed": bool(svc.get("9")),
            })
        return {"rows": rows}
    finally:
        s.close()


@app.get("/api/admin/documents-registry", dependencies=[Depends(require_token)])
@cached_aggregate()
def documents_registry(user: dict = Depends(get_current_user)):
    """발행 문서 대장 — PI·CI·PL 을 문서 1건 = 1행으로 (Dashboard › Documents 탭).
    견적서·고객 P/O 는 각자의 overview API 를 화면에서 그대로 합친다."""
    s = get_session()
    try:
        cust_names = {c.id: c.name for c in s.query(Customer).all()}
        vessel_names = {v.id: v.name for v in s.query(Vessel).all()}
        user_names = {u.id: u.username for u in s.query(User).all()}
        rfqs = {r.id: r for r in s.query(RFQ).all()}
        orders = {o.id: o for o in s.query(Order).all()}
        pno = _project_no_map(s)
        qtn_rfq = {q.id: q.rfq_id for q in s.query(Quotation.id, Quotation.rfq_id).all()}

        def rfq_of(o):
            # _rfq_for_order 와 같은 규칙(직접 연결 우선, 없으면 견적 경유) — 메모리 맵으로.
            if o.rfq_id and o.rfq_id in rfqs:
                return rfqs[o.rfq_id]
            return rfqs.get(qtn_rfq.get(o.quotation_id)) if o.quotation_id else None

        def ctx(order_id, rfq_id=None):
            o = orders.get(order_id) if order_id else None
            r = None
            if o is not None:
                r = rfq_of(o)
            if r is None and rfq_id:
                r = rfqs.get(rfq_id)
            cust_id = (o.customer_id if o is not None else None) or (r.customer_id if r else None)
            vessel_id = (o.vessel_id if o is not None else None) or (r.vessel_id if r else None)
            return {
                "order_id": o.id if o is not None else None,
                "rfq_id": r.id if r else None,
                "customer": cust_names.get(cust_id, "") if cust_id else "",
                "vessel": vessel_names.get(vessel_id, "") if vessel_id else "",
                "project_title": (getattr(r, "project_title", None) or "") if r else "",
                "project_no": pno.get(r.id, "") if r else "",
                "assignee": (user_names.get(r.created_by, "") or "") if r else "",
                "po_no": (o.po_no or "") if o is not None else "",
            }

        def counted(items):
            return len(_counted_rows(items))

        rows = []
        for pi in s.query(ProformaInvoice).all():
            rows.append({
                "key": f"pi-{pi.id}", "type": "PI", "id": pi.id, "doc_no": pi.pi_no or "",
                "date": pi.date or "", "currency": pi.currency or "USD",
                "amount": round(_total_amount(pi.items or []), 2),
                "item_count": counted(pi.items), **ctx(pi.order_id, pi.rfq_id),
            })
        ci_order: dict[int, int] = {}
        for ci in s.query(CommercialInvoice).all():
            ci_order[ci.id] = ci.order_id
            rows.append({
                "key": f"ci-{ci.id}", "type": "CI", "id": ci.id, "doc_no": ci.ci_no or "",
                "date": ci.date or "", "currency": ci.currency or "USD",
                "amount": round(_total_amount(ci.items or []), 2),
                "item_count": counted(ci.items), **ctx(ci.order_id),
            })
        for pl in s.query(PackingList).all():
            rows.append({
                "key": f"pl-{pl.id}", "type": "PL", "id": pl.id, "doc_no": pl.pl_no or "",
                "date": pl.date or "", "currency": "", "amount": None,
                "item_count": counted(pl.items), **ctx(ci_order.get(pl.ci_id)),
            })
        own = _own_uid(user)
        if own is not None:  # 조회 범위 'own' — 본인 담당 딜의 문서만
            rows = [x for x in rows
                    if x.get("rfq_id") and getattr(rfqs.get(x["rfq_id"]), "created_by", None) == own]
        return {"rows": rows}
    finally:
        s.close()


class HsSuggestLine(BaseModel):
    part_no: str | None = ""
    description: str | None = ""
    maker: str | None = ""
    hs_code: str | None = ""   # 이미 적힌 코드 — 있으면 그대로 두고 AI 에 보내지 않는다


class HsSuggestIn(BaseModel):
    lines: list[HsSuggestLine] = []
    exclude_doc: str = ""   # 지금 편집 중인 문서 번호 — 자기 값이 근거가 되지 않게 뺀다


@app.post("/api/admin/hs-suggest", dependencies=[Depends(require_token)])
def hs_suggest(body: HsSuggestIn):
    """품목 줄 → HS 코드 추천(지난 문서·품목 마스터, 없으면 Claude). 저장하지 않는다."""
    lines = [{"no": i + 1, "part_no": (l.part_no or "").strip(),
              "description": (l.description or "").strip(), "maker": (l.maker or "").strip(),
              "hs_code": (l.hs_code or "").strip()}
             for i, l in enumerate(body.lines)]
    lines = [l for l in lines if l["part_no"] or l["description"]]
    if not lines:
        raise HTTPException(status_code=400, detail="Add items first.")
    s = get_session()
    try:
        records = _hs.from_records(s, lines, (body.exclude_doc or "").strip())
    finally:
        s.close()  # AI 답을 기다리는 동안 DB 연결을 잡지 않는다
    ai = None
    if records["pending"]:
        try:
            ai = _hs.classify(records["pending"], records["reference"])
        except ValueError as exc:
            raise HTTPException(status_code=502, detail=f"HS suggestion failed: {exc}") from exc
        # AI 답을 남긴다 — 같은 품목은 다음부터 API 없이 불러온다. 보관 실패가 추천을 막지 않는다.
        s = get_session()
        try:
            _hs.save_ai(s, records["pending"], ai)
        except Exception:
            s.rollback()
        finally:
            s.close()
    return _hs.merge(records, ai)


@app.get("/api/admin/documents/{order_id}", dependencies=[Depends(require_token)])
def document_detail(order_id: int):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order瑜?李얠쓣 ???놁뒿?덈떎.")
        return _document_detail_payload(s, order)
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/service",
          dependencies=[Depends(require_token)])
def save_service_stage(order_id: int, body: ServiceStageSave):
    """서비스 업무 7~9단계 입력값 저장 + 단계 완료 처리.
    7·8 은 이 고객 P/O(오더)의 stage_dates 로 완료, 9 는 청구내역으로 AR 레코드를 생성/갱신한다."""
    if body.stage not in (7, 8, 9):
        raise HTTPException(status_code=400, detail="잘못된 서비스 단계입니다.")
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        info = dict(getattr(order, "service_info", None) or {})
        info[str(body.stage)] = body.data
        order.service_info = info

        if body.stage in (7, 8):
            rfq = _rfq_for_order(s, order)
            set_manual_stage(rfq, order, body.stage,
                             _kst_iso(datetime.utcnow()) if body.complete else None)
        elif body.stage == 9 and body.complete:
            def _f(v) -> float:
                try:
                    return float(v or 0)
                except (TypeError, ValueError):
                    return 0.0
            d = body.data or {}
            service_items = d.get("items") if isinstance(d.get("items"), list) else []
            total = _total_amount(service_items) + sum(_f(d.get(k)) for k in ("labor_cost", "travel_cost", "material_cost", "other_cost"))
            # 본 청구서만 찾는다 — 추가비용 청구가 먼저 서 있으면 그것을 본 청구로
            # 잘못 집어 이 딜의 금액을 추가비용 금액으로 덮어쓴다.
            ar = (s.query(ARRecord).filter_by(order_id=order.id)
                  .filter(ARRecord.kind != "extra").first())
            if not ar:
                ar = ARRecord(order_id=order.id, ci_no="", kind="main",
                              invoice_amount=total, paid_amount=0.0,
                              currency=d.get("currency", "USD"),
                              status=ARStatus.OUTSTANDING)
                s.add(ar)
            else:
                ar.invoice_amount = total
                ar.currency = d.get("currency", "USD")
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.delete("/api/admin/documents/{order_id}/service/{stage}",
            dependencies=[Depends(require_token)])
def delete_service_stage(order_id: int, stage: int):
    """서비스 단계 입력값 삭제 + 완료 해제. 9단계는 연결 AR 레코드도 삭제한다."""
    if stage not in (7, 8, 9):
        raise HTTPException(status_code=400, detail="잘못된 서비스 단계입니다.")
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        info = dict(getattr(order, "service_info", None) or {})
        info.pop(str(stage), None)
        order.service_info = info
        if stage in (7, 8):
            set_manual_stage(_rfq_for_order(s, order), order, stage, None)
        if stage == 9:
            # 본 청구만 거둔다 — 추가비용 청구는 제 탭에서 지운다(수금이 잡혀 있을 수 있다).
            (s.query(ARRecord).filter_by(order_id=order.id)
             .filter(ARRecord.kind != "extra").delete(synchronize_session=False))
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/milestone",
          dependencies=[Depends(require_token)])
def document_milestone(order_id: int, body: DocumentMilestoneUpdate):
    if body.field not in {"consignee_confirmed_date", "vendor_docs_sent_date"}:
        raise HTTPException(status_code=400, detail="Invalid milestone field")
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order瑜?李얠쓣 ???놁뒿?덈떎.")
        setattr(order, body.field, date.today().isoformat() if body.value else None)
        s.commit()
        return {"ok": True, "value": getattr(order, body.field) or ""}
    finally:
        s.close()


# ── Proforma Invoice (선택) — 선적 전 견적성 송장. CI 와 독립적으로 오더당 최신 1건. ──
#
# 같은 한 장을 두 단계가 나눠 쓴다: 4단계(견적 발송 — 선급금 청구용, 오더 이전)와
# 7단계(선적 준비). 그래서 저장 경로가 오더(/documents/{order_id})와 프로젝트
# (/projects/{rfq_id}) 두 갈래이고, 둘 다 아래 `_apply_pi` 한 곳으로 모인다.
def _apply_pi(s, pi, body: ProformaInvoiceSave, *, order_id, rfq_id):
    """PI 레코드 생성/갱신 — 오더 경로와 프로젝트 경로가 함께 쓰는 본체.

    order_id·rfq_id 는 '아직 비어 있으면 채운다'로만 쓴다. 4단계에서 오더 없이 만든 PI 가
    P/O 등록 뒤 오더에 붙는 것과 같은 이유로, 이미 매인 곳을 옮기지는 않는다."""
    if not pi:
        pi = ProformaInvoice(
            pi_no=_manual_doc_no(s, ProformaInvoice, "pi_no", body.pi_no, None),
            order_id=order_id,
            rfq_id=rfq_id,
            date=body.date or date.today().isoformat(),
        )
        s.add(pi)
    else:
        if body.pi_no is not None:
            pi.pi_no = _manual_doc_no(s, ProformaInvoice, "pi_no", body.pi_no, pi.id)
        if order_id and not pi.order_id:
            pi.order_id = order_id
        if rfq_id and not pi.rfq_id:
            pi.rfq_id = rfq_id
    old_rows = packing_sync.pi_rows(pi.terms)
    pi.date = body.date or pi.date or date.today().isoformat()
    pi.currency = body.currency or "USD"
    pi.vat_rate = body.vat_rate or 0.0
    pi.items = body.items or []
    pi.shipping = body.shipping or {}
    pi.terms = body.terms or {}
    # Packing information 을 고쳤으면 Packing List 합계행(CI 의 포장 규격)도 같이 맞춘다.
    oid = pi.order_id or order_id
    if oid and packing_sync.pi_rows(pi.terms) != old_rows:
        packing_sync.push_pi_to_cis(pi, _order_cis(s, oid))
    return pi


@app.post("/api/admin/documents/{order_id}/pi",
          dependencies=[Depends(require_token)])
def save_proforma_invoice(order_id: int, body: ProformaInvoiceSave):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        rfq = _rfq_for_order(s, order)
        pi = _apply_pi(s, _latest_pi(s, order_id), body,
                       order_id=order.id, rfq_id=rfq.id if rfq else None)
        s.flush()
        ar_from_pi(s, order, pi)   # PI = 청구 — 9단계 AR 을 함께 세운다
        s.commit()
        return {"ok": True, "id": pi.id, "pi_no": pi.pi_no}
    finally:
        s.close()


def _pi_payload(s, order, pi) -> dict:
    """Proforma Invoice 발행 payload — PDF·Excel 이 같은 값을 쓰도록 한 곳에서 만든다.

    서비스 딜이면 doc_variant='service' 를 실어 보낸다 — 발행 서식이 갈린다
    (선적정보 대신 서비스정보, 품목표에 품번·HS 코드 대신 Unit).
    딜의 업무구분에서 정하므로 저장된 값과 무관하게 항상 딜 성격과 맞는 서식이 나온다."""
    return _pi_doc_payload(
        pi,
        customer=_customer_for_order(s, order),
        vessel=_vessel_for_order(s, order),
        po_no=order.po_no or "",
        export_ref=_project_no_for_order(s, order),
        is_service=_is_service_deal(s, order),
    )


def _pi_doc_payload(pi, *, customer, vessel, po_no, export_ref, is_service) -> dict:
    """`_pi_payload` 의 본체 — 오더가 없는 4단계 발행도 같은 서식으로 나오게 한다."""
    payload = build_payload(
        doc_no=pi.pi_no, date=pi.date,
        customer=customer, vessel=vessel,
        items=pi.items or [], terms=pi.terms or {},
        currency=pi.currency or "USD", vat_rate=pi.vat_rate or 0.0,
        shipping=pi.shipping or {}, po_no=po_no,
        export_ref=export_ref,
    )
    if is_service:
        payload["doc_variant"] = "service"
    return payload


def _is_service_deal(s, order) -> bool:
    """이 오더가 속한 딜의 업무구분이 '서비스'인가."""
    rfq = _rfq_for_order(s, order)
    return bool(rfq) and _enum_val(rfq.work_type) == "서비스"


@app.get("/api/admin/documents/{order_id}/pi/pdf",
         dependencies=[Depends(require_token)])
def proforma_invoice_pdf(order_id: int):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        pi = _latest_pi(s, order_id) if order else None
        if not order or not pi:
            raise HTTPException(status_code=404, detail="Proforma Invoice가 없습니다.")
        payload = _pi_payload(s, order, pi)
        pdf = generate_pdf("proforma_invoice", payload)
        return _doc_file_response(pdf, _doc_filename(pi.pi_no, "pdf", _doc_vessel_name(payload)),
                                  "application/pdf")
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/pi/xlsx",
         dependencies=[Depends(require_token)])
def proforma_invoice_xlsx(order_id: int):
    """Proforma Invoice 전용 Excel — PI PDF 와 같은 데이터·같은 서식."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        pi = _latest_pi(s, order_id) if order else None
        if not order or not pi:
            raise HTTPException(status_code=404, detail="Proforma Invoice가 없습니다.")
        payload = _pi_payload(s, order, pi)
        xlsx = generate_pi_xlsx(payload)
        return _doc_file_response(
            xlsx, _doc_filename(pi.pi_no, "xlsx", _doc_vessel_name(payload)),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    finally:
        s.close()


@app.delete("/api/admin/documents/{order_id}/pi",
            dependencies=[Depends(require_token)])
def delete_proforma_invoice(order_id: int):
    s = get_session()
    try:
        pi = _latest_pi(s, order_id)
        if not pi:
            raise HTTPException(status_code=404, detail="Proforma Invoice가 없습니다.")
        s.delete(pi)
        s.commit()
        return {"ok": True}
    finally:
        s.close()


# ── 프로젝트(딜) 단위 Proforma Invoice — 4단계에서 여는 같은 한 장 ──────────────
#
# 오더가 이미 있으면 위의 오더 경로와 정확히 같은 레코드를 만지고, 아직 없으면(보통의
# 4단계) 오더 없이 딜에 달아 둔다. 그 딜에 고객 P/O 가 등록되면 오더에 붙는다
# (adopt_project_pi) — 그래서 7단계에서 열어도 4단계에서 쓰던 그 문서가 나온다.
def _rfq_or_404(s, rfq_id: int) -> RFQ:
    rfq = s.query(RFQ).filter_by(id=rfq_id).first()
    if not rfq:
        raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")
    return rfq


@app.get("/api/admin/projects/{rfq_id}/doc-context",
         dependencies=[Depends(require_token)])
def project_doc_context(rfq_id: int, quotation_id: int = 0):
    """4단계 Proforma Invoice 화면의 문서 문맥 — 오더 상세와 같은 모양(오더 없으면 id 0).
    quotation_id: 보고 있는 견적 탭 — 견적마다 P/O·PI 가 따로인 딜에서 그 견적의 것을 연다."""
    s = get_session()
    try:
        return _project_doc_context(s, _rfq_or_404(s, rfq_id), quotation_id or None)
    finally:
        s.close()


@app.post("/api/admin/projects/{rfq_id}/pi", dependencies=[Depends(require_token)])
def save_project_proforma_invoice(rfq_id: int, body: ProformaInvoiceSave, quotation_id: int = 0):
    s = get_session()
    try:
        _rfq_or_404(s, rfq_id)
        qid = quotation_id or None
        order = _project_order(s, rfq_id, qid)
        pi = _apply_pi(s, _project_pi(s, rfq_id, qid), body,
                       order_id=order.id if order else None, rfq_id=rfq_id)
        if qid and not pi.quotation_id:
            pi.quotation_id = qid   # 이 견적의 P/O 가 등록되면 그 오더에 붙는다(adopt_project_pi)
        s.flush()
        if order is not None and pi.order_id == order.id:
            ar_from_pi(s, order, pi)   # PI = 청구 — 9단계 AR 을 함께 세운다
        s.commit()
        return {"ok": True, "id": pi.id, "pi_no": pi.pi_no}
    finally:
        s.close()


@app.delete("/api/admin/projects/{rfq_id}/pi", dependencies=[Depends(require_token)])
def delete_project_proforma_invoice(rfq_id: int, quotation_id: int = 0):
    s = get_session()
    try:
        pi = _project_pi(s, rfq_id, quotation_id or None)
        if not pi:
            raise HTTPException(status_code=404, detail="Proforma Invoice가 없습니다.")
        s.delete(pi)
        s.commit()
        return {"ok": True}
    finally:
        s.close()


def _project_pi_or_404(s, rfq_id: int, quotation_id: int | None = None):
    """딜의 PI + 발행 payload — 오더가 있으면 오더 기준, 없으면 딜(고객·선박)에서 모은다."""
    rfq = _rfq_or_404(s, rfq_id)
    pi = _project_pi(s, rfq_id, quotation_id)
    if not pi:
        raise HTTPException(status_code=404, detail="Proforma Invoice가 없습니다.")
    order = _project_order(s, rfq_id, quotation_id)
    if order is not None:
        return pi, _pi_payload(s, order, pi)
    cust = s.query(Customer).filter_by(id=rfq.customer_id).first() if rfq.customer_id else None
    vessel = s.query(Vessel).filter_by(id=rfq.vessel_id).first() if rfq.vessel_id else None
    return pi, _pi_doc_payload(
        pi, customer=cust, vessel=vessel, po_no="",
        export_ref=_project_no_map(s).get(rfq.id, ""),
        is_service=_enum_val(rfq.work_type) == "서비스",
    )


@app.get("/api/admin/projects/{rfq_id}/pi/pdf", dependencies=[Depends(require_token)])
def project_proforma_invoice_pdf(rfq_id: int, quotation_id: int = 0):
    s = get_session()
    try:
        pi, payload = _project_pi_or_404(s, rfq_id, quotation_id or None)
        return _doc_file_response(generate_pdf("proforma_invoice", payload),
                                  _doc_filename(pi.pi_no, "pdf", _doc_vessel_name(payload)),
                                  "application/pdf")
    finally:
        s.close()


@app.get("/api/admin/projects/{rfq_id}/pi/xlsx", dependencies=[Depends(require_token)])
def project_proforma_invoice_xlsx(rfq_id: int, quotation_id: int = 0):
    s = get_session()
    try:
        pi, payload = _project_pi_or_404(s, rfq_id, quotation_id or None)
        return _doc_file_response(
            generate_pi_xlsx(payload), _doc_filename(pi.pi_no, "xlsx", _doc_vessel_name(payload)),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/ci",
          dependencies=[Depends(require_token)])
def save_commercial_invoice(order_id: int, body: CommercialInvoiceSave, ci_id: int = 0, new: bool = False):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order瑜?李얠쓣 ???놁뒿?덈떎.")
        # new=1 = 다음 포장용 CI 를 한 장 더(포장별 분리 발행, 2026-11-17). ci_id = 고른 CI 수정.
        ci = None if new else _pick_ci(s, order_id, ci_id)
        if ci_id and not new and not ci:
            raise HTTPException(status_code=404, detail="Commercial Invoice가 없습니다.")
        if not ci:
            ci = CommercialInvoice(
                ci_no=_manual_doc_no(s, CommercialInvoice, "ci_no", body.ci_no, None),
                order_id=order.id,
                date=body.date or date.today().isoformat(),
            )
            s.add(ci)
        elif body.ci_no is not None:
            ci.ci_no = _manual_doc_no(s, CommercialInvoice, "ci_no", body.ci_no, ci.id)
        ci.date = body.date or ci.date or date.today().isoformat()
        ci.currency = body.currency or "USD"
        ci.vat_rate = body.vat_rate or 0.0
        ci.items = body.items or []
        old_pack = packing_sync.totals_of(ci.shipping)
        ci.shipping = body.shipping or {}
        ci.terms = body.terms or {}
        # Packing List 합계행(포장 규격)을 고쳤으면 PI 의 Packing information 도 같이 맞춘다.
        if packing_sync.totals_of(ci.shipping) != old_pack:
            s.flush()
            packing_sync.push_cis_to_pi(_latest_pi(s, order.id), _order_cis(s, order.id))
        s.commit()
        return {"ok": True, "id": ci.id, "ci_no": ci.ci_no}
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/ci/pdf",
         dependencies=[Depends(require_token)])
def commercial_invoice_pdf(order_id: int, ci_id: int = 0):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        if not order or not ci:
            raise HTTPException(status_code=404, detail="Commercial Invoice瑜?李얠쓣 ???놁뒿?덈떎.")
        payload = build_payload(
            doc_no=ci.ci_no, date=ci.date,
            customer=_customer_for_order(s, order),
            vessel=_vessel_for_order(s, order),
            items=ci.items or [], terms=ci.terms or {},
            currency=ci.currency or "USD", vat_rate=ci.vat_rate or 0.0,
            shipping=_ci_doc_shipping(s, order, ci), po_no=order.po_no or "",
            export_ref=_project_no_for_order(s, order),
        )
        pdf = generate_pdf("commercial_invoice", payload)
        return _doc_file_response(pdf, _doc_filename(ci.ci_no, "pdf", _doc_vessel_name(payload)),
                                  "application/pdf")
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/sm/pdf",
         dependencies=[Depends(require_token)])
def shipping_mark_pdf(order_id: int, ci_id: int = 0):
    """Shipping Mark(케이스 마킹) PDF — 마킹 데이터(sm_*)는 CI 레코드의 shipping 에 보관된다."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        if not order or not ci:
            raise HTTPException(status_code=404, detail="Commercial Invoice가 없습니다.")
        payload = build_payload(
            doc_no=ci.ci_no, date=ci.date,
            customer=_customer_for_order(s, order),
            vessel=_vessel_for_order(s, order),
            items=ci.items or [], terms=ci.terms or {},
            currency=ci.currency or "USD", vat_rate=ci.vat_rate or 0.0,
            shipping=_ci_doc_shipping(s, order, ci), po_no=order.po_no or "",
            export_ref=_project_no_for_order(s, order),
        )
        pdf = generate_pdf("shipping_mark", payload)
        return _doc_file_response(pdf, f"{ci.ci_no}_ShippingMark.pdf", "application/pdf")
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/sm/xlsx",
         dependencies=[Depends(require_token)])
def shipping_mark_xlsx(order_id: int, ci_id: int = 0):
    """Shipping Mark Excel — PDF 와 같은 데이터·구성(마킹 데이터는 CI 의 shipping 에 보관)."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        if not order or not ci:
            raise HTTPException(status_code=404, detail="Commercial Invoice가 없습니다.")
        payload = build_payload(
            doc_no=ci.ci_no, date=ci.date,
            customer=_customer_for_order(s, order),
            vessel=_vessel_for_order(s, order),
            items=ci.items or [], terms=ci.terms or {},
            currency=ci.currency or "USD", vat_rate=ci.vat_rate or 0.0,
            shipping=_ci_doc_shipping(s, order, ci), po_no=order.po_no or "",
            export_ref=_project_no_for_order(s, order),
        )
        xlsx = make_document_xlsx("shipping_mark", payload)
        return _doc_file_response(
            xlsx, f"{ci.ci_no}_ShippingMark.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/ci/xlsx",
         dependencies=[Depends(require_token)])
def commercial_invoice_xlsx(order_id: int, ci_id: int = 0):
    """Commercial Invoice 전용 Excel — CI 탭 입력을 지정 양식으로 렌더링."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        if not order or not ci:
            raise HTTPException(status_code=404, detail="Commercial Invoice가 없습니다.")
        payload = build_payload(
            doc_no=ci.ci_no, date=ci.date,
            customer=_customer_for_order(s, order),
            vessel=_vessel_for_order(s, order),
            items=ci.items or [], terms=ci.terms or {},
            currency=ci.currency or "USD", vat_rate=ci.vat_rate or 0.0,
            shipping=_ci_doc_shipping(s, order, ci), po_no=order.po_no or "",
            export_ref=_project_no_for_order(s, order),
        )
        # Quotation Ref. — 오더에 연결된 고객 견적번호(있으면).
        if order.quotation_id:
            q = s.query(Quotation).filter_by(id=order.quotation_id).first()
            payload["quotation_ref"] = (q.qtn_no or "") if q else ""
        xlsx = generate_ci_xlsx(payload)
        return _doc_file_response(
            xlsx,
            _doc_filename(ci.ci_no, "xlsx", _doc_vessel_name(payload)),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    finally:
        s.close()


@app.delete("/api/admin/documents/{order_id}/ci",
            dependencies=[Depends(require_token)])
def delete_commercial_invoice(order_id: int, ci_id: int = 0):
    """Commercial Invoice 삭제. 하위 Packing List 는 함께 삭제(CI 없이는 존재 불가).
    다운스트림 세금계산서(9단계)가 있으면 막는다 — 먼저 그걸 삭제해야 한다."""
    s = get_session()
    try:
        ci = _pick_ci(s, order_id, ci_id)
        if not ci:
            raise HTTPException(status_code=404, detail="Commercial Invoice가 없습니다.")
        if s.query(TaxInvoiceData).filter_by(ci_id=ci.id).first():
            raise HTTPException(status_code=400,
                detail="세금계산서가 있어 삭제할 수 없습니다. 먼저 9단계 세금계산서를 삭제하세요.")
        # 나눠 발행 중이면 대표 CI(첫 장)는 다른 장이 남아 있는 동안 지우지 않는다 — 대표가
        # 바뀌면 9단계 세금계산서·AR 이 엉뚱한 CI 를 보게 된다. 나중 장부터 지운다.
        cis = _order_cis(s, order_id)
        if len(cis) > 1 and cis[0].id == ci.id:
            raise HTTPException(status_code=400,
                detail="포장별로 나눈 CI 가 더 있습니다. 첫 번째 CI 는 나머지 CI 를 먼저 삭제한 뒤 지우세요.")
        if s.query(DeliveryProof.id).filter_by(ci_id=ci.id).first():
            raise HTTPException(status_code=400,
                detail="이 포장의 POD 가 있어 삭제할 수 없습니다. 먼저 8단계에서 그 POD 를 삭제하세요.")
        # 하위 Packing List 를 CI 삭제보다 먼저 DB 에 반영해야 FK 제약(Postgres)에 안 걸린다.
        s.query(PackingList).filter_by(ci_id=ci.id).delete(synchronize_session=False)
        s.flush()
        s.delete(ci)
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/reset-stage/{stage}",
          dependencies=[Depends(require_token)])
def reset_stage(order_id: int, stage: int):
    """7~10단계 중 한 단계의 '완료 근거'를 이 오더(고객 P/O)에서 한 번에 제거해 그 앞 단계로 되돌린다.

    각 단계 근거(= 그 단계를 완료로 계산하게 만드는 것):
      · 7 Delivery Readiness   : CI(+하위 PL)·SA·수하인/벤더서류 마일스톤
      · 8 Delivery Complete    : POD(인도증빙)·인도일
      · 9 Billing · Tax Invoice: 세금계산서 데이터·AR 레코드 + 세금계산서 발행 표시("tax")
      · 10 Payment Completed   : 수동 완료 플래그(AR 완납이면 AR 화면에서 먼저 해제)
    공통으로 해당 단계의 수동 완료 플래그(stage_dates)·서비스 입력(service_info)도 제거한다.

    상위(더 진행된) 단계 근거가 남아 있으면 막는다 — 반드시 위 단계부터 순서대로 초기화해야 한다."""
    if stage not in (7, 8, 9, 10):
        raise HTTPException(status_code=400, detail="7~10단계만 초기화할 수 있습니다.")
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        rfq = _rfq_for_order(s, order)
        # 상위 단계 근거가 남아 있으면 먼저 그걸 초기화해야 한다. 물건(7·8)과 돈(9~11)은
        # 따로 진행하는 두 갈래라(선입금 딜은 돈이 먼저 끝난다) 같은 갈래 안에서만 순서를 본다.
        done = _deal_done(s, rfq, order)["done"] if rfq else []
        higher = [n for n in done if n > stage and (n <= 8) == (stage <= 8)]
        if higher:
            cur = max(higher)
            raise HTTPException(status_code=400,
                detail=f"이 P/O는 {cur}단계까지 완료돼 있습니다. {stage}단계보다 위 단계부터 순서대로 초기화하세요.")

        if stage == 7:
            # 일부 포장만 POD 가 있으면 8단계는 아직 '완료'가 아니라 위 검사를 지나온다.
            if s.query(DeliveryProof.id).filter(DeliveryProof.order_id == order_id,
                                                DeliveryProof.ci_id.isnot(None)).first():
                raise HTTPException(status_code=400,
                    detail="포장별 POD 가 있습니다. 먼저 8단계에서 POD 를 삭제하세요.")
            # 포장별로 나눠 발행한 CI 전부(+하위 PL) → SA 순(FK 제약 회피)
            for ci in _order_cis(s, order_id):
                s.query(PackingList).filter_by(ci_id=ci.id).delete(synchronize_session=False)
                s.flush()
                s.delete(ci)
            sa = _latest_sa(s, order_id)
            if sa:
                s.delete(sa)
            order.consignee_confirmed_date = None
            order.vendor_docs_sent_date = None
        elif stage == 8:
            s.query(DeliveryProof).filter_by(order_id=order_id).delete(synchronize_session=False)
            if hasattr(order, "delivered_date"):
                order.delivered_date = None
        elif stage == 9:
            ci = _primary_ci(s, order_id)
            if ci:
                tax = _latest_tax(s, ci.id)
                if tax:
                    s.delete(tax)
            (s.query(ARRecord).filter_by(order_id=order_id)
             .filter(ARRecord.kind != "extra").delete(synchronize_session=False))
            # 9단계 안의 세금계산서 발행 표시도 함께 거둔다(옛 10단계를 흡수했다).
            set_manual_stage(rfq, order, "tax", None)
        elif stage == 10:
            ars = (s.query(ARRecord).filter_by(order_id=order_id)
                   .filter(ARRecord.kind != "extra").all())
            if any(_enum_val(a.status) == "완납" for a in ars):
                raise HTTPException(status_code=400,
                    detail="AR이 '완납'으로 표시돼 있습니다. AR 화면에서 결제를 먼저 해제하세요.")
        # 공통: 이 P/O 의 수동 완료 플래그·서비스 입력 제거(다른 P/O 는 건드리지 않는다).
        set_manual_stage(rfq, order, stage, None)
        info = dict(getattr(order, "service_info", None) or {})
        info.pop(str(stage), None)
        order.service_info = info
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/pl",
          dependencies=[Depends(require_token)])
def save_packing_list(order_id: int, body: PackingListSave, ci_id: int = 0):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        if not order or not ci:
            raise HTTPException(status_code=400, detail="먼저 Commercial Invoice를 생성하세요.")
        pl = _latest_pl(s, ci.id)
        if not pl:
            pl = PackingList(
                pl_no=_manual_doc_no(s, PackingList, "pl_no", body.pl_no, None),
                ci_id=ci.id,
                date=body.date or date.today().isoformat(),
            )
            s.add(pl)
        elif body.pl_no is not None:
            pl.pl_no = _manual_doc_no(s, PackingList, "pl_no", body.pl_no, pl.id)
        pl.date = body.date or pl.date or date.today().isoformat()
        pl.items = body.items or []
        if body.packing_info is not None:
            pl.packing_info = body.packing_info
        if body.shipping is not None:
            pl.shipping = body.shipping
        s.commit()
        return {"ok": True, "id": pl.id, "pl_no": pl.pl_no}
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/pl/pdf",
         dependencies=[Depends(require_token)])
def packing_list_pdf(order_id: int, ci_id: int = 0):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        pl = _latest_pl(s, ci.id if ci else None)
        if not order or not ci or not pl:
            raise HTTPException(status_code=404, detail="Packing List瑜?李얠쓣 ???놁뒿?덈떎.")
        payload = _packing_list_payload(s, order, ci, pl)
        pdf = generate_pdf("packing_list", payload)
        # 번호는 화면이 자동으로 정해 보내지만(P/O 번호-PL), 그 전에 저장된 건은 비어 있을 수 있다.
        return _doc_file_response(
            pdf, _doc_filename(pl.pl_no or order.po_no or "PACKING_LIST", "pdf", _doc_vessel_name(payload)),
            "application/pdf")
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/pl/xlsx",
         dependencies=[Depends(require_token)])
def packing_list_xlsx(order_id: int, ci_id: int = 0):
    """Packing List 전용 Excel — PL 탭 입력을 지정 양식으로 렌더링."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _pick_ci(s, order_id, ci_id) if order else None
        pl = _latest_pl(s, ci.id if ci else None)
        if not order or not ci or not pl:
            raise HTTPException(status_code=404, detail="Packing List가 없습니다.")
        payload = _packing_list_payload(s, order, ci, pl)
        xlsx = generate_pl_xlsx(payload)
        return _doc_file_response(
            xlsx,
            _doc_filename(pl.pl_no or order.po_no or "PACKING_LIST", "xlsx", _doc_vessel_name(payload)),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    finally:
        s.close()


def _packing_list_payload(s, order, ci, pl) -> dict:
    """PL PDF/Excel 공통 payload — 선적정보·Shipping Marks 는 CI 값을 기본으로 상속하되
    PL 이 자체 저장한 값(pl.shipping)이 있으면 그 항목만 덮어쓴다(오버라이드)."""
    merged_shipping = {**_ci_doc_shipping(s, order, ci), **(pl.shipping or {})}
    payload = build_payload(
        doc_no=pl.pl_no, date=pl.date,
        customer=_customer_for_order(s, order),
        vessel=_vessel_for_order(s, order),
        # 거래조건(Incoterms/Payment Terms/Packing)은 PL 서식에도 실리며 CI 값을 따른다.
        # 품목은 CI 를 따르고 포장 실측만 PL 값(_sync_pl_items) — CI 를 고치면 PL 도 따라간다.
        items=_sync_pl_items(ci.items or [], pl.items or []), terms=ci.terms or {},
        currency=ci.currency or "USD",
        shipping=merged_shipping, po_no=order.po_no or "",
        export_ref=_project_no_for_order(s, order),
    )
    # PL 서식의 머리표는 딸린 송장의 번호·발행일을 싣는다(PL 자체 번호·날짜는 없다).
    payload["shipping"]["ci_no"] = ci.ci_no or ""
    payload["shipping"]["ci_date"] = ci.date or ""
    payload["packing_info"] = pl.packing_info or ""
    return payload


@app.delete("/api/admin/documents/{order_id}/pl",
            dependencies=[Depends(require_token)])
def delete_packing_list(order_id: int, ci_id: int = 0):
    s = get_session()
    try:
        ci = _pick_ci(s, order_id, ci_id)
        pl = _latest_pl(s, ci.id if ci else None)
        if not pl:
            raise HTTPException(status_code=404, detail="Packing List가 없습니다.")
        s.delete(pl)
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/sa",
          dependencies=[Depends(require_token)])
def save_shipping_advice(order_id: int, body: ShippingAdviceSave):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order瑜?李얠쓣 ???놁뒿?덈떎.")
        sa = _latest_sa(s, order_id)
        if not sa:
            sa = ShippingAdvice(
                sa_no=_manual_doc_no(s, ShippingAdvice, "sa_no", body.sa_no, None),
                order_id=order.id,
                date=body.date or date.today().isoformat(),
            )
            s.add(sa)
        elif body.sa_no is not None:
            sa.sa_no = _manual_doc_no(s, ShippingAdvice, "sa_no", body.sa_no, sa.id)
        sa.date = body.date or sa.date or date.today().isoformat()
        sa.shipping = body.shipping or {}
        s.commit()
        return {"ok": True, "id": sa.id, "sa_no": sa.sa_no}
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/sa/pdf",
         dependencies=[Depends(require_token)])
def shipping_advice_pdf(order_id: int):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        sa = _latest_sa(s, order_id) if order else None
        ci = _primary_ci(s, order_id) if order else None
        if not order or not sa:
            raise HTTPException(status_code=404, detail="Shipping Advice瑜?李얠쓣 ???놁뒿?덈떎.")
        payload = build_payload(
            doc_no=sa.sa_no, date=sa.date,
            customer=_customer_for_order(s, order),
            vessel=_vessel_for_order(s, order),
            items=(ci.items if ci else order.items) or [], terms={},
            currency=(ci.currency if ci else "USD") or "USD",
            shipping=sa.shipping or {}, po_no=order.po_no or "",
            export_ref=_project_no_for_order(s, order),
        )
        pdf = generate_pdf("shipping_advice", payload)
        return _doc_file_response(pdf, f"{sa.sa_no}.pdf", "application/pdf")
    finally:
        s.close()


@app.delete("/api/admin/documents/{order_id}/sa",
            dependencies=[Depends(require_token)])
def delete_shipping_advice(order_id: int):
    s = get_session()
    try:
        sa = _latest_sa(s, order_id)
        if not sa:
            raise HTTPException(status_code=404, detail="Shipping Advice가 없습니다.")
        s.delete(sa)
        s.commit()
        return {"ok": True}
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/sa/send",
          dependencies=[Depends(require_token)])
def send_shipping_advice(order_id: int, body: ShippingAdviceSend):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        sa = _latest_sa(s, order_id) if order else None
        ci = _primary_ci(s, order_id) if order else None
        if not order or not sa:
            raise HTTPException(status_code=404, detail="Shipping Advice瑜?李얠쓣 ???놁뒿?덈떎.")
        cust = _customer_for_order(s, order)
        payload = build_payload(
            doc_no=sa.sa_no, date=sa.date, customer=cust,
            vessel=_vessel_for_order(s, order),
            items=(ci.items if ci else order.items) or [], terms={},
            currency=(ci.currency if ci else "USD") or "USD",
            shipping=sa.shipping or {}, po_no=order.po_no or "",
            export_ref=_project_no_for_order(s, order),
        )
        pdf = generate_pdf("shipping_advice", payload)
        subject = body.subject or f"[K-MARIS] Shipping Advice {sa.sa_no}"
        mail_body = body.body or shipping_advice_email_body(
            cust.name if cust else "Customer", sa.sa_no,
            _tracking_url("order", order.tracking_token),
        )
        ok = send_email(body.to, subject, mail_body, [(f"{sa.sa_no}.pdf", pdf)])
        if ok:
            sa.sent_date = date.today().isoformat()
            s.commit()
        return {"ok": ok, "sent_date": sa.sent_date or ""}
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/tax",
          dependencies=[Depends(require_token)])
def save_tax_invoice(order_id: int, body: TaxInvoiceSave):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _primary_ci(s, order_id) if order else None
        if not order or not ci:
            raise HTTPException(status_code=400, detail="먼저 Commercial Invoice를 생성하세요.")
        tax = _latest_tax(s, ci.id)
        if not tax:
            tax = TaxInvoiceData(
                tax_no=_manual_doc_no(s, TaxInvoiceData, "tax_no", body.tax_no, None),
                ci_id=ci.id,
                date=body.date or date.today().isoformat(),
            )
            s.add(tax)
        elif body.tax_no is not None:
            tax.tax_no = _manual_doc_no(s, TaxInvoiceData, "tax_no", body.tax_no, tax.id)
        tax.date = body.date or tax.date or date.today().isoformat()
        # 다음 오더 때 받기로 얹은 줄은 원래 딜의 청구분이다 — 이 딜 청구에서 뺀다.
        tax.items = body.items or [it for it in (ci.items or [])
                                   if not (isinstance(it, dict) and it.get("carry_ar_id"))]

        ar = (s.query(ARRecord).filter_by(order_id=order.id, ci_no=ci.ci_no)
              .filter(ARRecord.kind != "extra").first())
        invoice_amount = _total_amount(tax.items or [])
        if not ar:
            ar = ARRecord(
                order_id=order.id,
                kind="main",
                ci_no=ci.ci_no,
                invoice_amount=invoice_amount,
                paid_amount=0.0,
                currency=ci.currency or "USD",
                status=ARStatus.OUTSTANDING,
            )
            s.add(ar)
        else:
            ar.invoice_amount = invoice_amount
            ar.currency = ci.currency or "USD"
        s.commit()
        return {"ok": True, "id": tax.id, "tax_no": tax.tax_no, "ar_id": ar.id}
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/tax/xlsx",
         dependencies=[Depends(require_token)])
def tax_invoice_xlsx(order_id: int):
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        ci = _primary_ci(s, order_id) if order else None
        tax = _latest_tax(s, ci.id if ci else None)
        if not order or not ci or not tax:
            raise HTTPException(status_code=404, detail="Tax Invoice Data瑜?李얠쓣 ???놁뒿?덈떎.")
        cust = _customer_for_order(s, order)
        payload = build_payload(
            doc_no=tax.tax_no, date=tax.date,
            customer=cust,
            vessel=_vessel_for_order(s, order),
            items=tax.items or [], terms={},
            currency="KRW", vat_rate=0.0,
            tax_invoice={
                "issue_date": tax.date,
                "supply_type": "Export / Zero-rated",
                "buyer_business_no": cust.tax_id if cust else "",
            },
        )
        xlsx = generate_tax_xlsx(payload)
        return _doc_file_response(
            xlsx,
            f"{tax.tax_no or 'TAX_INVOICE'}.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/tax/pdf",
          dependencies=[Depends(require_token)])
def tax_invoice_pdf(order_id: int, body: TaxInvoicePdfReq):
    """세금계산서(대금청구서) TAX INVOICE PDF — 9단계 편집창의 현재 입력값으로 렌더(미저장 미리보기).
    송장번호 미지정 시 'P/O번호-INV' 로 자동 채운다."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        rfq = _rfq_for_order(s, order)
        doc_no = (body.invoice_no or "").strip() or (f"{order.po_no}-INV" if order.po_no else "")
        payload = build_payload(
            doc_no=doc_no,
            date=body.invoice_date or date.today().isoformat(),
            customer=_customer_for_order(s, order),
            vessel=_vessel_for_order(s, order),
            # 부대비용(Freight/Packing/Insurance)은 PI/CI 와 같은 자리(terms)로 넘긴다.
            items=body.items or [], terms=body.charges or {},
            currency=(body.currency or "KRW").upper(),
            vat_rate=body.vat_rate if body.vat_rate is not None else 0.1,
            po_no=order.po_no or "",
            project_title=(getattr(rfq, "project_title", None) or "") if rfq else "",
            tax_invoice={"due_date": body.due_date or "", "remarks": body.remarks or ""},
        )
        payload["remarks"] = body.remarks or ""
        # 청구처(BILL TO) 오버라이드 — 값이 있으면 고객 마스터값 대신 사용.
        cust = payload["customer"]
        if body.bill_to_tax_id:
            cust["tax_id"] = body.bill_to_tax_id
        if body.bill_to_contact:
            cust["contact"] = body.bill_to_contact
        if body.bill_to_email:
            cust["email"] = body.bill_to_email
        if body.bill_to_phone:
            cust["phone"] = body.bill_to_phone
        pdf = generate_pdf("tax_invoice", payload)
        return _doc_file_response(pdf, f"{doc_no or 'TAX_INVOICE'}.pdf", "application/pdf")
    finally:
        s.close()


# ── 9) 운송 완료 · POD 수취 — 인도 증빙(POD) 파일 ───────────────────────────────
@app.post("/api/admin/documents-pod/parse", dependencies=[Depends(require_token)])
def parse_pod(file: UploadFile = File(...)):
    """운송사 POD(DHL 등, PDF·이미지) → 운송장번호·인도일시·서명자 등. 저장하지 않는다."""
    from services.pdf_parser import parse_pod_image, parse_pod_pdf_document
    img_media = _ocr_image_media_type(file)
    try:
        file.file.seek(0)
        if img_media:
            data = parse_pod_image(file.file.read(), img_media)
        elif (file.filename or "").lower().endswith(".pdf"):
            data = parse_pod_pdf_document(file.file.read())
        else:
            raise HTTPException(status_code=400, detail="PDF 또는 이미지 파일만 읽을 수 있습니다.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"POD 인식 실패: {exc}") from exc
    out = {k: " ".join(str(v or "").split())[:300] for k, v in data.items() if k != "truncated"}
    # 입력칸(date·time)이 받는 꼴이 아니면 비운다 — 틀린 값을 넣느니 사람이 적는 편이 낫다.
    for k in ("delivered_date", "picked_date"):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", out.get(k, "")):
            out[k] = ""
    for k in ("delivered_time", "picked_time"):
        m = re.fullmatch(r"(\d{1,2})[:.](\d{2})", out.get(k, ""))
        out[k] = f"{int(m.group(1)):02d}:{m.group(2)}" if m else ""
    return out


@app.post("/api/admin/documents/{order_id}/pod", dependencies=[Depends(require_token)])
def upload_pod(order_id: int, file: UploadFile = File(...), ci_id: int = 0):
    """POD(인도 증빙) 파일 업로드. ci_id = 포장(CI)별 POD, 없으면 오더 전체의 한 건.
    같은 자리의 기존 파일은 교체한다. 포장이 여럿이면 모두 모여야 8단계 완료."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        if ci_id and not _pick_ci(s, order_id, ci_id):
            raise HTTPException(status_code=404, detail="이 오더의 포장(CI)이 아닙니다.")
        file.file.seek(0)
        data = file.file.read()
        if not data:
            raise HTTPException(status_code=400, detail="빈 파일입니다.")
        slot = ci_id or None
        (s.query(DeliveryProof)
         .filter(DeliveryProof.order_id == order_id, DeliveryProof.ci_id == slot)
         .delete(synchronize_session=False))
        proof = DeliveryProof(
            order_id=order_id,
            ci_id=slot,
            filename=file.filename or "POD",
            mime=file.content_type or "application/octet-stream",
            data=data,
            uploaded_at=_kst_iso(datetime.utcnow()),
        )
        s.add(proof)
        s.commit()
        return {"ok": True, "id": proof.id, "filename": proof.filename, "uploaded_at": proof.uploaded_at}
    finally:
        s.close()


@app.get("/api/admin/documents/{order_id}/pod/file", dependencies=[Depends(require_token)])
def download_pod(order_id: int, proof_id: int = 0):
    """POD 파일 — proof_id 로 고른 것, 없으면 가장 최근 것."""
    s = get_session()
    try:
        q = s.query(DeliveryProof).filter_by(order_id=order_id)
        if proof_id:
            q = q.filter_by(id=proof_id)
        proof = q.order_by(DeliveryProof.id.desc()).first()
        if not proof or not proof.data:
            raise HTTPException(status_code=404, detail="POD 파일이 없습니다.")
        return Response(
            content=proof.data,
            media_type=proof.mime or "application/octet-stream",
            # 파일명에 한글이 있으면 filename="…" 만으로는 헤더를 못 만든다(latin-1).
            headers={"Content-Disposition": _doc_disposition(proof.filename or "POD")},
        )
    finally:
        s.close()


@app.post("/api/admin/documents/{order_id}/pod/notes", dependencies=[Depends(require_token)])
def save_pod_notes(order_id: int, body: PodNotesSave):
    """POD 화면 메모 저장 — 파일과 독립(파일 삭제해도 메모는 남는다)."""
    s = get_session()
    try:
        order = s.query(Order).filter_by(id=order_id).first()
        if not order:
            raise HTTPException(status_code=404, detail="Order를 찾을 수 없습니다.")
        order.pod_notes = (body.notes or "").strip() or None
        def clean(d: dict) -> dict:
            # 문자열 값만, 앞뒤 공백 정리 — 빈 칸은 버려 "기록 없음"과 구분되게 한다.
            return {str(k): str(v).strip() for k, v in d.items()
                    if k != "packages" and v is not None and str(v).strip()}

        cur = dict(order.pod_info or {})
        pkgs = dict(cur.pop("packages", None) or {})
        if body.info is not None:
            cur = clean(body.info)
        if body.packages is not None:
            mine = {str(c.id) for c in _order_cis(s, order_id)}
            for key, val in body.packages.items():
                if key not in mine:
                    continue
                kept = clean(val or {})
                if kept:
                    pkgs[key] = kept
                else:
                    pkgs.pop(key, None)
        # 지금 없는 포장의 기록은 걷어 낸다(CI 를 지운 포장).
        pkgs = {k: v for k, v in pkgs.items() if k in {str(c.id) for c in _order_cis(s, order_id)}}
        if pkgs:
            cur["packages"] = pkgs
        order.pod_info = cur or None  # 재할당해야 JSON 변경이 감지된다
        s.commit()
        return {"ok": True, "notes": order.pod_notes or "", "info": order.pod_info or {}}
    finally:
        s.close()


@app.delete("/api/admin/documents/{order_id}/pod", dependencies=[Depends(require_token)])
def delete_pod(order_id: int, proof_id: int = 0):
    """POD 파일 삭제 — proof_id 하나, 없으면 이 오더의 것 전부."""
    s = get_session()
    try:
        q = s.query(DeliveryProof).filter(DeliveryProof.order_id == order_id)
        if proof_id:
            q = q.filter(DeliveryProof.id == proof_id)
        n = q.delete(synchronize_session=False)
        s.commit()
        return {"ok": True, "deleted": n}
    finally:
        s.close()
