"""KTMS 프로젝트(RFQ) ↔ 공유 드라이브 폴더 잇기.

drive_svc 는 드라이브만 알고, 이 모듈은 KTMS 레코드를 안다 — 폴더 이름을 RFQ·고객사·
선박에서 만들고, 만든 폴더의 ID 를 RFQ 에 적는다.

폴더는 자동으로 만들지 않는다(2026-11-17 사용자 요청). 등록·승인·업로드·발행 어디서도
몰래 만들지 않고, 사람이 "Create folder" 확인 창에서 이름·하위 폴더를 보고 승인할 때만
만든다(첨부 업로드에서 "폴더 만들고 올리기"를 고른 경우 포함). 만든 것은 created 로 돌려준다.
"""
from __future__ import annotations

import hashlib
import io
import logging
import re
import zipfile

from db.engine import get_session
from db.models import RFQ, Customer, Vessel
from services import drive_svc

log = logging.getLogger(__name__)


def customer_label(c: Customer | None) -> str:
    """폴더명에 쓰는 고객사 표기 — 약칭, 없으면 회사명."""
    if c is None:
        return ""
    return (getattr(c, "short_name", None) or "").strip() or (c.name or "").strip()


def work_type_key(rfq: RFQ) -> str:
    wt = getattr(rfq.work_type, "name", None) or str(rfq.work_type or "")
    return "SERVICE" if wt.upper() in ("SERVICE", "서비스") else "PARTS"


def folder_name(s, rfq: RFQ) -> str:
    cust = s.query(Customer).filter_by(id=rfq.customer_id).first() if rfq.customer_id else None
    ves = s.query(Vessel).filter_by(id=rfq.vessel_id).first() if rfq.vessel_id else None
    received = (getattr(rfq, "received_at", None) or rfq.date or "")[:10]
    return drive_svc.project_folder_name(received, customer_label(cust),
                                         ves.name if ves else "", rfq.project_title or "")


def _free_folder_name(s, rfq: RFQ, wt: str, base: str | None = None) -> tuple[str, str | None]:
    """(이 RFQ 가 쓸 폴더 이름, 이어 쓸 기존 폴더 ID|None).

    같은 이름 폴더가 이미 **다른 프로젝트에 연결돼** 있으면 ' (2)' 를 붙인다 — 같은 날 같은
    고객·선박에 제목이 빈 딜 둘이 한 폴더를 나눠 쓰지 않게. 연결 안 된 같은 이름 폴더
    (사람이 먼저 만들어 둔 것)는 그대로 이어 쓴다."""
    base = drive_svc.sanitize_name(base or "") or folder_name(s, rfq)
    root = drive_svc.root_id(wt)
    for n in range(1, 50):
        nm = base if n == 1 else f"{base} ({n})"
        found = drive_svc._children(root, name=drive_svc.sanitize_name(nm), folders_only=True)
        if not found:
            return nm, None
        ids = sorted(f["id"] for f in found)
        taken = {fid for (fid,) in s.query(RFQ.drive_folder_id)
                 .filter(RFQ.drive_folder_id.in_(ids), RFQ.id != rfq.id).all()}
        free = next((i for i in ids if i not in taken), None)
        if free:
            return nm, free
    raise drive_svc.DriveError(f"폴더 이름을 정하지 못했습니다: {base}")


def status(rfq: RFQ) -> dict:
    """화면용: 연동이 켜져 있는가, 폴더가 연결돼 있는가."""
    return {
        "enabled": drive_svc.enabled(work_type_key(rfq)),
        "folder_id": getattr(rfq, "drive_folder_id", None) or "",
        "folder_url": getattr(rfq, "drive_folder_url", None) or "",
    }


NO_FOLDER = "이 프로젝트에는 아직 드라이브 폴더가 없습니다 — 📁 Create folder 로 먼저 만드세요."

ALL_SUBS = tuple(drive_svc.SUBFOLDERS.keys())          # ("RFQ", "QTN", "PO", "INV")


def preview_rfq_folder(rfq_id: int) -> dict:
    """"폴더 만들기" 확인 창용 — 무엇이 만들어질지 미리 보여 준다(드라이브에 쓰지 않는다).

    reuse_existing: 루트에 같은 이름의 (어느 딜에도 안 걸린) 폴더가 이미 있어 새로 만들지
    않고 그것을 잇게 되는 경우."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if rfq is None:
            raise drive_svc.DriveError(f"RFQ {rfq_id} 가 없습니다.")
        wt = work_type_key(rfq)
        if not drive_svc.enabled(wt):
            raise drive_svc.DriveError("드라이브 연동이 설정되지 않았습니다.")
        linked = getattr(rfq, "drive_folder_id", None)
        if linked:
            meta = drive_svc.get_folder(linked)
            if meta:
                return {"linked": True, "name": meta.get("name", ""), "root": wt,
                        "reuse_existing": True, "folder_url": drive_svc.folder_url(linked),
                        "subfolders": [{"key": k, "name": drive_svc.SUBFOLDERS[k][0]} for k in ALL_SUBS]}
        name, free_id = _free_folder_name(s, rfq, wt)
        return {"linked": False, "name": name, "root": wt, "reuse_existing": bool(free_id),
                "folder_url": drive_svc.folder_url(free_id) if free_id else "",
                "subfolders": [{"key": k, "name": drive_svc.SUBFOLDERS[k][0]} for k in ALL_SUBS]}
    finally:
        s.close()


def ensure_rfq_folder(rfq_id: int, *, create: bool = False, subs=ALL_SUBS,
                      name: str | None = None) -> dict:
    """RFQ 의 프로젝트 폴더와 하위 폴더 `subs` 를 갖추고 링크를 적는다. 멱등.

    create=False(기본): 프로젝트 폴더가 연결돼 있지 않으면 만들지 않고 DriveError(NO_FOLDER).
    폴더는 사람이 "Create folder" 로 확인하고 만들 때만 생긴다(2026-11-17 사용자 요청).
    이미 연결된 폴더가 살아 있으면 그것을 쓴다(이름이 바뀌었어도).
    반환에 이번에 **새로 만든** 것들(created)을 담는다 — 화면이 그대로 보여 준다.
    """
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if rfq is None:
            raise drive_svc.DriveError(f"RFQ {rfq_id} 가 없습니다.")
        wt = work_type_key(rfq)
        if not drive_svc.enabled(wt):
            raise drive_svc.DriveError("드라이브 연동이 설정되지 않았습니다.")
        created: list[str] = []
        linked = getattr(rfq, "drive_folder_id", None)
        meta = drive_svc.get_folder(linked) if linked else None
        if meta:
            fid, fname = linked, meta.get("name", "")
        elif not create:
            raise drive_svc.DriveError(NO_FOLDER)
        else:
            root = drive_svc.root_id(wt)
            fname, free_id = _free_folder_name(s, rfq, wt, name)
            if free_id:
                fid = free_id
            else:
                fid, made = drive_svc.ensure_folder_report(root, fname)
                if made:
                    created.append(drive_svc.sanitize_name(fname))
        sub, made_subs = drive_svc.ensure_subfolders_report(fid, subs) if subs else ({}, [])
        prefix = drive_svc.sanitize_name(fname)
        created += [f"{prefix}/{n}" for n in made_subs]
        if rfq.drive_folder_id != fid:
            rfq.drive_folder_id = fid
            rfq.drive_folder_url = drive_svc.folder_url(fid)
            s.commit()
        if created:
            log.info("project_drive: RFQ %s — 생성 %s", rfq_id, created)
        return {"folder_id": fid, "folder_url": drive_svc.folder_url(fid), "folder_name": fname,
                "sub": sub, "created": created}
    finally:
        s.close()


# ── 사람이 드라이브에서 먼저 만들어 둔 폴더 잇기 ──────────────────────────────────
class FolderChoiceError(ValueError):
    """고른 폴더를 이을 수 없다(주소가 아님·다른 딜이 씀·공유 드라이브 밖) — 사용자에게 그대로 보인다."""


_STOP = {"spare", "spares", "parts", "part", "the", "and", "for", "of", "na", "mv", "mt", "marine"}
_MONTH = re.compile(r"\d{4}$")          # 월별 보관 폴더(2606·2607…)


def _toks(text: str) -> set[str]:
    return {t for t in re.findall(r"[a-z0-9가-힣]+", (text or "").lower()) if t not in _STOP and len(t) > 1}


def parse_folder_id(text: str) -> str:
    """폴더 링크(drive.google.com/…/folders/ID, …?id=ID) 또는 ID 자체 → 폴더 ID. 아니면 ''."""
    t = (text or "").strip()
    m = re.search(r"/folders/([A-Za-z0-9_-]{10,})", t) or re.search(r"[?&]id=([A-Za-z0-9_-]{10,})", t)
    if m:
        return m[1]
    return t if re.fullmatch(r"[A-Za-z0-9_-]{15,}", t) else ""


def _linked_by(s, ids, not_rfq: int) -> dict[str, str]:
    """{폴더 ID: 그 폴더를 쓰는 다른 딜의 표시 이름}."""
    if not ids:
        return {}
    return {r.drive_folder_id: " ".join(x for x in (r.project_code or "", r.project_title or "") if x) or f"RFQ {r.id}"
            for r in s.query(RFQ).filter(RFQ.drive_folder_id.in_(list(ids)), RFQ.id != not_rfq).all()}


def folder_candidates(rfq_id: int) -> dict:
    """이 딜에 이을 만한 기존 폴더 — 루트 바로 아래와 월별 폴더 아래. 드라이브를 읽기만 한다.

    이름이 이 딜(날짜·고객사·선박·제목)과 비슷한 순. 다른 딜이 쓰는 폴더는 linked_to 를 적어 돌려준다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if rfq is None:
            raise drive_svc.DriveError(f"RFQ {rfq_id} 가 없습니다.")
        wt = work_type_key(rfq)
        if not drive_svc.enabled(wt):
            raise drive_svc.DriveError("드라이브 연동이 설정되지 않았습니다.")
        folders = []
        for f in drive_svc._children(drive_svc.root_id(wt), folders_only=True):
            if _MONTH.match(f["name"].strip()):
                folders += [{**g, "where": f["name"]} for g in drive_svc._children(f["id"], folders_only=True)]
            else:
                folders.append({**f, "where": ""})
        mine = folder_name(s, rfq)
        day, want = mine[:6], _toks(mine[6:])
        taken = _linked_by(s, {f["id"] for f in folders}, rfq.id)
        rows = []
        for f in folders:
            nm = f["name"].strip()
            got = _toks(re.sub(r"^\d{6}", "", nm))
            score = len(want & got) / len(want | got) if want | got else 0.0
            # 날짜는 다른 낱말이 하나라도 맞을 때만 보탠다 — 같은 날 다른 고객 딜이 위로 오지 않게.
            same_day = nm.startswith(day)
            rows.append({"id": f["id"], "name": nm, "where": f["where"], "url": drive_svc.folder_url(f["id"]),
                         "linked_to": taken.get(f["id"], ""), "current": f["id"] == (rfq.drive_folder_id or ""),
                         "score": round(score + (0.3 if same_day and want & got else 0.0), 3)})
        rows.sort(key=lambda r: r["name"] if r["name"][:6].isdigit() else "", reverse=True)  # 점수가 같으면 최근 것부터
        rows.sort(key=lambda r: (bool(r["linked_to"]), -r["score"]))
        return {"root": wt, "folders": rows}
    finally:
        s.close()


def link_folder(rfq_id: int, folder: str, *, replace: bool = False) -> dict:
    """이미 있는 드라이브 폴더를 이 딜에 잇는다 — 링크만 적고 드라이브에는 아무것도 쓰지 않는다.

    폴더 하나 = 딜 하나(2026-11-08 사용자 원칙). KTMS 가 나중에 여기에 파일을 올리므로
    서비스 계정이 쓰는 공유 드라이브 안의 폴더만 받는다."""
    fid = parse_folder_id(folder)
    if not fid:
        raise FolderChoiceError("드라이브 폴더 링크가 아닙니다 — 폴더를 연 주소(…/folders/…)를 붙여 넣으세요.")
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if rfq is None:
            raise FolderChoiceError("RFQ 를 찾을 수 없습니다.")
        wt = work_type_key(rfq)
        if not drive_svc.enabled(wt):
            raise drive_svc.DriveError("드라이브 연동이 설정되지 않았습니다.")
        if rfq.drive_folder_id and rfq.drive_folder_id != fid and not replace:
            raise FolderChoiceError("이 프로젝트에는 이미 다른 폴더가 연결돼 있습니다 — 새로고침한 뒤 다시 확인하세요.")
        roots = {i for i in (drive_svc.root_id("PARTS"), drive_svc.root_id("SERVICE")) if i}
        meta = drive_svc.get_folder(fid)
        if not meta:
            raise FolderChoiceError("KTMS 가 볼 수 없는 폴더입니다 — 공유 드라이브 K-MARIS PROJECTS 안의 폴더인지, 휴지통에 있지 않은지 확인하세요.")
        home = drive_svc.get_folder(drive_svc.root_id(wt)) or {}
        if not meta.get("driveId") or meta["driveId"] != home.get("driveId"):
            raise FolderChoiceError("공유 드라이브 K-MARIS PROJECTS 밖의 폴더입니다 — 그 안으로 옮긴 뒤 연결하세요.")
        name = (meta.get("name") or "").strip()
        subs = {a.upper() for _, al in drive_svc.SUBFOLDERS.values() for a in al}
        if fid in roots or fid == meta["driveId"] or _MONTH.match(name):
            raise FolderChoiceError("프로젝트 하나의 폴더가 아니라 여러 프로젝트를 담는 폴더입니다.")
        if name.upper() in subs:
            raise FolderChoiceError(f"'{name}' 는 프로젝트 안의 하위 폴더입니다 — 한 단계 위의 프로젝트 폴더를 고르세요.")
        other = _linked_by(s, {fid}, rfq.id).get(fid)
        if other:
            raise FolderChoiceError(f"이미 다른 프로젝트가 쓰는 폴더입니다: {other}")
        rfq.drive_folder_id, rfq.drive_folder_url = fid, drive_svc.folder_url(fid)
        s.commit()
        log.info("project_drive: RFQ %s — 기존 폴더 연결 %s", rfq_id, name)
        return {"folder_id": fid, "folder_url": drive_svc.folder_url(fid), "folder_name": name}
    finally:
        s.close()


def unlink_folder(rfq_id: int) -> None:
    """연결만 푼다 — 드라이브의 폴더와 파일은 그대로 둔다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if rfq is None:
            raise FolderChoiceError("RFQ 를 찾을 수 없습니다.")
        rfq.drive_folder_id = rfq.drive_folder_url = None
        s.commit()
    finally:
        s.close()


MAX_UPLOAD = 50 * 1024 * 1024     # 이보다 큰 파일은 건너뛰고 경고만 남긴다


def intake_markdown(s, rfq: RFQ, text: str, by: str, at: str) -> str:
    """메신저로 받은 접수 대화를 남기는 글. 메신저 대화는 다른 곳에 기록이 남지 않는다."""
    cust = s.query(Customer).filter_by(id=rfq.customer_id).first() if rfq.customer_id else None
    ves = s.query(Vessel).filter_by(id=rfq.vessel_id).first() if rfq.vessel_id else None
    head = [
        "# 접수 내용",
        "",
        f"- 프로젝트: {rfq.rfq_no} · {rfq.project_title or '-'}",
        f"- 고객: {(cust.name if cust else '-')}{(' · ' + rfq.contact_person) if rfq.contact_person else ''}",
        f"- 선박: {ves.name if ves else '-'}",
        f"- 접수 채널: {rfq.request_channel or '-'}",
        f"- 접수 일시: {(rfq.received_at or rfq.date or '-').replace('T', ' ')}",
        f"- 기록: {at} · {by or '-'}",
        "",
        "---",
        "",
    ]
    return "\n".join(head) + text.strip() + "\n"


def save_intake(rfq_id: int, files: list, text: str = "", *, by: str = "", at: str = "",
                text_name: str = "00 접수내용.md", raw_text: bool = False,
                create_folder: bool = False) -> dict:
    """접수 첨부를 `01 RFQ` 에 올린다. 파일명은 원본 그대로, 같은 이름이면 ' (2)'.

    files: [(파일명, 읽기 가능한 파일 객체, 크기, mime)]. 50MB 초과는 건너뛰고, 한 파일이
    실패해도 나머지는 계속 올린다(부분 실패 허용).
    프로젝트 폴더가 없으면: create_folder=True(사람이 "폴더 만들고 올리기"를 고름)일 때만
    폴더 + `01 RFQ` 하나를 만들고, 아니면 DriveError(NO_FOLDER). 만든 것은 created 로 돌려준다.
    """
    folder = ensure_rfq_folder(rfq_id, create=create_folder, subs=("RFQ",))
    rfq_dir = folder["sub"]["RFQ"]
    saved, skipped, failed = [], [], []
    for name, stream, size, mime in files:
        name = name or "file"
        if size is not None and size > MAX_UPLOAD:
            skipped.append({"name": name, "reason": f"{size / 1024 / 1024:.0f}MB — 50MB 초과"})
            continue
        try:
            up = drive_svc.upload_file(rfq_dir, name, stream, mime or "application/octet-stream")
            saved.append({"name": up["name"], "url": up["url"]})
        except drive_svc.DriveError as exc:
            log.warning("project_drive: %s 업로드 실패 — %s", name, exc)
            failed.append({"name": name, "reason": str(exc)[:200]})
    if (text or "").strip():
        if raw_text:
            body = text          # 머리글을 이미 갖춘 글(메일 본문 등)은 그대로
        else:
            s = get_session()
            try:
                rfq = s.query(RFQ).filter_by(id=rfq_id).first()
                body = intake_markdown(s, rfq, text, by, at)
            finally:
                s.close()
        try:
            up = drive_svc.upload_text(rfq_dir, text_name, body)
            saved.append({"name": up["name"], "url": up["url"]})
        except drive_svc.DriveError as exc:
            failed.append({"name": text_name, "reason": str(exc)[:200]})
    return {"folder_url": folder["folder_url"], "rfq_folder_url": drive_svc.folder_url(rfq_dir),
            "created": folder["created"], "saved": saved, "skipped": skipped, "failed": failed}


# ── 발행 문서 보관(다운로드할 때 함께) ─────────────────────────────────────────

# 문서 종류 → 하위 폴더. 고객에게 나가는 문서만 둔다(홈택스 업로드용 xlsx 등 내부 자료 제외).
DOC_FOLDER = {
    "quotation": "QTN",
    "vendor_po": "PO",
    "pi": "INV", "ci": "INV", "pl": "INV", "sa": "INV", "sm": "INV",
    "tax_invoice": "INV", "credit_note": "INV",
}


def _vendor_rfq_of(s, vq_id: int):
    from db.models import VendorQuote, VendorRFQ
    q = s.query(VendorQuote).filter_by(id=vq_id).first()
    return s.query(VendorRFQ).filter_by(id=q.vendor_rfq_id).first() if q else None


def rfq_id_for(s, ref: str) -> int | None:
    """'qtn:12' · 'order:5' · 'rfq:9' · 'vpo:3' · 'cn:4' → 그 문서가 속한 프로젝트(RFQ) id."""
    from db.models import Claim, CreditNote, Order, PurchaseOrder, Quotation
    from _core import _rfq_for_order
    kind, _, raw = (ref or "").partition(":")
    try:
        key = int(raw)
    except ValueError:
        return None

    def by_order(oid):
        o = s.query(Order).filter_by(id=oid).first() if oid else None
        r = _rfq_for_order(s, o) if o else None
        return r.id if r else None

    if kind == "rfq":
        return key if s.query(RFQ.id).filter_by(id=key).first() else None
    if kind == "qtn":
        q = s.query(Quotation).filter_by(id=key).first()
        return q.rfq_id if q else None
    if kind == "vq":
        v = _vendor_rfq_of(s, key)
        return v.rfq_id if v else None
    if kind == "order":
        return by_order(key)
    if kind == "vpo":
        po = s.query(PurchaseOrder).filter_by(id=key).first()
        return by_order(po.order_id) if po else None
    if kind == "cn":
        cn = s.query(CreditNote).filter_by(id=key).first()
        if not cn:
            return None
        cl = s.query(Claim).filter_by(id=cn.claim_id).first() if cn.claim_id else None
        return (cl.rfq_id if cl and cl.rfq_id else None) or by_order(cn.order_id)
    return None


_PDF_VOLATILE = re.compile(rb"/(CreationDate|ModDate)\s*\(D:[^)]*\)|/ID\s*\[\s*<[0-9a-fA-F]*>\s*<[0-9a-fA-F]*>\s*\]")


def fingerprint(data: bytes, filename: str) -> str:
    """같은 문서를 다시 받았는지 가리는 지문 — 만든 시각(PDF 날짜·ID, xlsx 속성)을 빼고 잰다.

    PDF·xlsx 는 같은 내용이라도 만들 때마다 시각이 박혀 바이트가 달라진다. 그대로 비교하면
    "다운로드할 때마다 (2)·(3)…"이 쌓인다."""
    h = hashlib.sha256()
    low = (filename or "").lower()
    if data[:5] == b"%PDF-":
        h.update(_PDF_VOLATILE.sub(b"", data))
    elif low.endswith((".xlsx", ".xlsm", ".docx")) and data[:2] == b"PK":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                for n in sorted(z.namelist()):
                    if n == "docProps/core.xml":
                        continue
                    h.update(n.encode())
                    h.update(z.read(n))
        except zipfile.BadZipFile:
            h.update(data)
    else:
        h.update(data)
    return h.hexdigest()[:40]


def archive_doc(ref: str, doc: str, filename: str, data: bytes, mime: str) -> dict:
    """발행 문서 한 벌을 프로젝트 폴더의 해당 하위 폴더에 남긴다.

    덮어쓰지 않는다 — 내용이 바뀐 재발행은 ' (2)' 로 새로 남고, 내용이 같으면(다시 받기만
    한 것) 건너뛴다. 반환: {"status": "saved"|"same"|"no_project", "name", "url"}."""
    key = DOC_FOLDER.get(doc)
    if key is None:
        raise drive_svc.DriveError(f"보관하지 않는 문서 종류: {doc}")
    s = get_session()
    try:
        rfq_id = rfq_id_for(s, ref)
    finally:
        s.close()
    if not rfq_id:
        return {"status": "no_project", "name": filename, "url": ""}
    try:
        folder = ensure_rfq_folder(rfq_id, subs=(key,))      # 폴더를 새로 만들지는 않는다
    except drive_svc.DriveError as exc:
        if str(exc) == NO_FOLDER:
            return {"status": "no_folder", "name": filename, "url": ""}
        raise
    target = folder["sub"][key]
    fp =fingerprint(data, filename)
    up = drive_svc.upload_file(target, filename, data, mime or "application/octet-stream",
                               app_properties={"ktms_fp": fp, "ktms_doc": doc},
                               skip_if_prop="ktms_fp")
    return {"status": "same" if up["skipped"] else "saved", "name": up["name"], "url": up["url"],
            "folder": key, "created": folder["created"]}


# ── 견적을 저장할 때 02 QTN 에 남기기(사람이 창에서 확인하고 누른 것만) ──────────

QTN_KEY = "QTN"
MAX_DEPTH = 2          # 02 QTN 아래로 상대 이름 / (선택) 하위 폴더 하나까지


def sub_key_for(ref: str) -> str:
    """저장 창의 하위 폴더 — 견적(qtn·vq)=02 QTN, 발주서(vpo)=03 PO, PI·CI·PL(order·rfq)=04 INV."""
    kind = (ref or "").partition(":")[0]
    return {"vpo": "PO", "order": "INV", "rfq": "INV"}.get(kind, QTN_KEY)


def _loose(name: str) -> str:
    """폴더 이름 견주기 — 대소문자·기호·법인 표기 차이는 같은 회사로 본다."""
    t = re.sub(r"[^0-9a-z가-힣]+", " ", (name or "").lower())
    t = re.sub(r"\b(co|ltd|limited|inc|corp|corporation|company|pte|pty|gmbh|llc)\b|주식회사", " ", t)
    return " ".join(t.split())


def _party_names(s, ref: str, rfq: RFQ) -> list[str]:
    """하위 폴더 아래 폴더 이름 후보 — 받은 견적·발주서는 공급사명, 그 밖(보낸 견적·PI·CI·PL)은
    고객사명(약칭 먼저)."""
    from db.models import PurchaseOrder, Vendor
    kind, _, raw = (ref or "").partition(":")
    if kind in ("vq", "vpo"):
        vid = None
        if raw.isdigit() and kind == "vq":
            v = _vendor_rfq_of(s, int(raw))
            vid = v.vendor_id if v else None
        elif raw.isdigit():
            po = s.query(PurchaseOrder).filter_by(id=int(raw)).first()
            vid = getattr(po, "vendor_id", None) if po else None
        ven = s.query(Vendor).filter_by(id=vid).first() if vid else None
        return [ven.name.strip()] if ven and (ven.name or "").strip() else []
    cust = s.query(Customer).filter_by(id=rfq.customer_id).first() if rfq.customer_id else None
    return [n for n in dict.fromkeys([customer_label(cust), (cust.name or "").strip() if cust else ""]) if n]


def save_target(rfq_id: int, ref: str) -> dict:
    """저장 창용 — 어디에 저장되는지 미리 보여 준다(드라이브에 쓰지 않는다).

    party: 기본 폴더 이름. 02 QTN 에 같은 회사로 보이는 폴더가 이미 있으면 그 이름을 쓴다."""
    s = get_session()
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if rfq is None:
            raise drive_svc.DriveError(f"RFQ {rfq_id} 가 없습니다.")
        if rfq_id_for(s, ref) != rfq_id:
            raise drive_svc.DriveError("이 문서는 그 프로젝트의 것이 아닙니다.")
        fid, names = getattr(rfq, "drive_folder_id", None), _party_names(s, ref, rfq)
    finally:
        s.close()
    meta = drive_svc.get_folder(fid) if fid else None
    if not meta:
        raise drive_svc.DriveError(NO_FOLDER)
    key = sub_key_for(ref)
    sub = drive_svc.find_subfolder(fid, key)
    existing = sorted((f["name"] for f in drive_svc._children(sub["id"], folders_only=True)),
                      key=str.lower) if sub else []
    keys = {_loose(n) for n in names} - {""}
    hit = next((n for n in existing if _loose(n) in keys), None)
    return {"project": meta.get("name", ""), "sub": sub["name"] if sub else drive_svc.SUBFOLDERS[key][0],
            "existing": existing, "party": hit or (drive_svc.sanitize_name(names[0]) if names else "")}


def save_quote_files(rfq_id: int, folders: list[str], files: list, ref: str = "") -> dict:
    """문서 파일들을 `<하위 폴더>/[폴더]/[폴더]` 에 올린다(하위 폴더는 ref 로 정한다 — sub_key_for).
    없는 폴더만 만든다.

    files: [(파일명, 읽기 가능한 파일 객체, 크기, mime)]. 덮어쓰지 않는다 — 같은 이름에
    내용이 바뀌었으면 ' (2)', 같으면 건너뛰고 same 으로 알린다. 부분 실패를 허용한다."""
    names = [n for n in (drive_svc.sanitize_name(f) for f in folders) if n]
    if len(names) > MAX_DEPTH:
        raise drive_svc.DriveError("하위 폴더는 두 단계까지만 만들 수 있습니다.")
    key = sub_key_for(ref)
    if ref:
        s = get_session()
        try:
            if rfq_id_for(s, ref) != rfq_id:
                raise drive_svc.DriveError("이 문서는 그 프로젝트의 것이 아닙니다.")
        finally:
            s.close()
    base = ensure_rfq_folder(rfq_id, subs=(key,))            # 프로젝트 폴더는 새로 만들지 않는다
    created = list(base["created"])
    target = base["sub"][key]
    sub = drive_svc.find_subfolder(base["folder_id"], key)
    path = [base["folder_name"], sub["name"] if sub else drive_svc.SUBFOLDERS[key][0]]
    for n in names:
        target, made = drive_svc.ensure_folder_report(target, n)
        path.append(n)
        if made:
            created.append("/".join(path[1:]))
    saved, skipped, failed = [], [], []
    for name, stream, size, mime in files:
        name = name or "file"
        if size is not None and size > MAX_UPLOAD:
            skipped.append({"name": name, "reason": f"{size / 1024 / 1024:.0f}MB — 50MB 초과"})
            continue
        try:
            data = stream.read()
            up = drive_svc.upload_file(target, name, data, mime or "application/octet-stream",
                                       app_properties={"ktms_fp": fingerprint(data, name)},
                                       skip_if_prop="ktms_fp")
            saved.append({"name": up["name"], "url": up["url"], "same": up["skipped"]})
        except drive_svc.DriveError as exc:
            log.warning("project_drive: %s 업로드 실패 — %s", name, exc)
            failed.append({"name": name, "reason": str(exc)[:200]})
    return {"folder_url": drive_svc.folder_url(target), "path": " / ".join(path),
            "created": created, "saved": saved, "skipped": skipped, "failed": failed}
