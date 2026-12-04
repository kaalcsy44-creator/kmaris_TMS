"""
KTMS Admin API — internal RFQ/Quotation overview for the Next.js admin UI.

This is the backend for the Vercel(Next.js) migration pilot. It reuses the
existing SQLAlchemy models/engine and re-implements the 12-step pipeline logic
WITHOUT Streamlit's cache decorator so it can run under FastAPI/uvicorn.

Run (dev):    uvicorn admin_api:app --reload --port 8001
Auth:         send  Authorization: Bearer <ADMIN_API_TOKEN>
              (set env ADMIN_API_TOKEN; defaults to "dev-token" for local dev)
"""
from __future__ import annotations

import io
import os
import re
from difflib import SequenceMatcher
import secrets
import sys
import threading
import time
from datetime import date, datetime, timedelta, timezone
from functools import wraps
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import bcrypt
import jwt
from typing import Any, Dict, List, Optional
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import event as _sa_event, func, text
from sqlalchemy.orm import Session as _SASession

from db.engine import get_session, get_engine


@_sa_event.listens_for(_SASession, "after_flush")
def _invalidate_deal_progress_cache(session, flush_context):
    """세션에 변경이 flush 되면 스테이지 메모(_deal_progress_cache)를 폐기한다.
    읽기 요청은 flush 가 없어 요청 내내 메모가 유지되고, 쓰기가 반영되는 즉시(=flush)
    폐기돼 오래된 단계값이 남지 않는다. (autoflush=False 이므로 flush=커밋 시점)."""
    if getattr(session, "_deal_progress_cache", None):
        session._deal_progress_cache = {}
    if getattr(session, "_deal_done_cache", None):
        session._deal_done_cache = {}
    if getattr(session, "_pipeline_focus_cache", None):
        session._pipeline_focus_cache = {}
from services.tracking_status import (
    rfq_tracking_step, order_tracking_step, RFQ_STEPS, ORDER_STEPS,
)
from services.email_svc import (
    quotation_email_body, quotation_email_subject, send_email,
    shipping_advice_email_body, email_signature, default_from,
    intro_email_subject, intro_email_body, intro_email_body_tpl,
    render_marketing_tokens, intro_signature, text_to_html_fragment, html_document,
)
from services.email_sig import (
    signature_html, signature_text, default_fields as default_sig_fields,
    normalize_fields as normalize_sig_fields, has_content as sig_has_content,
)
from services.pdf_svc import (
    build_payload, build_po_payload, generate_pdf, generate_po_pdf,
    generate_tax_xlsx, generate_ci_xlsx, generate_pl_xlsx, generate_pi_xlsx,
    generate_cn_xlsx,
)
from services.pdf_parser import (
    extract_text_from_pdf, parse_order_fields, parse_rfq_fields,
    parse_rfq_pdf_document, parse_order_pdf_document, PDF_DOC_MAX_BYTES,
    parse_rfq_image, parse_order_image,
    parse_business_card_image, parse_business_card_pdf_document,
    parse_vendor_quote_text, parse_vendor_quote_image, parse_vendor_quote_terms,
    parse_vendor_quote_pdf_document,
)
from services.vendor_xlsx import make_vendor_rfq_quote_xlsx
from services.doc_xlsx import make_document_xlsx
from services.kmaris_docs import is_charge_row, is_option_row, option_blocks
from services.quote_response_parser import parse_vendor_quote_bytes, excel_to_text
from db.models import (
    RFQ, Customer, CustomerContact, Vessel, Vendor, VendorContact, User, UserRole, RolePermission, ItemMaster, ItemCategory, DocSequence,
    EmailTemplate, EmailMessage, EmailSyncState,
    VendorRFQ, VendorQuote, Quotation, QuotationStatus, FollowUpLevel,
    Order, PurchaseOrder, ShippingAdvice, ProformaInvoice, CommercialInvoice,
    PackingList, TaxInvoiceData, ARRecord, APRecord, DeliveryProof,
    RFQStatus, OrderStatus, ARStatus, WorkType, MarketingActivity, ScheduleEvent,
    MarketingAsset, FinancePayable, FinanceIncome, Consultant, Maker,
    Claim, CreditNote, DealLineAward,
    FreightQuote,
)

# ── App / CORS ────────────────────────────────────────────────────────────────
app = FastAPI(title="KTMS Admin API", docs_url=None, redoc_url=None)

_ALLOWED_ORIGINS = {"http://localhost:3000", "http://127.0.0.1:3000"}
_ALLOWED_ORIGIN_RE = re.compile(r"https://.*\.vercel\.app$")
# 고시 조회가 전혀 안 될 때의 마지막 보루. 계산은 usd_krw_rate()(오늘자 매매기준율)를 쓴다 —
# 예전엔 이 고정값이 곧 환율이라, 5단계 이후 화면·대시보드·재무가 실제 시세와 200원 가까이 어긋났다.
USD_KRW_RATE = 1543.41
_TODAY_FX: dict = {"day": "", "rate": None, "date_used": "", "retry_at": 0.0, "last_good": None}


def usd_krw_rate() -> float:
    """오늘(KST) USD 매매기준율(수출입은행). 하루 한 번 조회해 메모한다.

    주말·공휴일·오전 고시 전이면 fx.get_rates 가 직전 영업일 고시를 돌려준다. 조회가 실패하면
    10분 뒤에 다시 묻고, 그동안은 마지막 성공값 → 고정값(USD_KRW_RATE) 순으로 쓴다
    (집계 API 가 줄마다 이 함수를 부르므로, 실패를 매번 다시 묻지 않는 것이 중요하다)."""
    import time
    today = (datetime.utcnow() + timedelta(hours=9)).date().isoformat()
    st = _TODAY_FX
    if st["day"] == today and st["rate"]:
        return st["rate"]
    if time.time() < st["retry_at"]:
        return st["last_good"] or USD_KRW_RATE
    try:
        from services.fx import get_rates
        row, used, _err = get_rates(today, "USD")
    except Exception:
        row, used = None, ""
    if row and row.get("base"):
        st.update(day=today, rate=round(float(row["base"]), 4), date_used=used, last_good=round(float(row["base"]), 4))
        return st["rate"]
    st["retry_at"] = time.time() + 600
    return st["last_good"] or USD_KRW_RATE

# 지금 도는 것이 어느 판인지 바깥에서 볼 수 있는 유일한 자리다. 화면에만 기능이
# 올라가고 API 는 예전 판으로 남아 있던 적이 있는데(2026-09-18, Scan website 가
# "Not Found" 만 내놓았다), 이 값이 9월 2일에 멈춰 있어서 무엇이 도는지 확인할 길이
# 없었다. 배포로 확인할 일이 있는 변경에서는 이 값을 함께 고친다 — /health 가 답한다.
API_BUILD = "vendor-scan-images"


def _allow_origin(origin: str | None) -> str | None:
    """요청 Origin 이 허용 대상이면 그대로 돌려준다(에러 응답에 CORS 헤더용)."""
    if not origin:
        return None
    if origin in _ALLOWED_ORIGINS or _ALLOWED_ORIGIN_RE.match(origin):
        return origin
    return None


def _dual_money(value, currency: str = "USD") -> str:
    try:
        amount = float(value or 0)
    except Exception:
        amount = 0.0
    cur = (currency or "USD").upper()
    if cur == "KRW":
        return f"KRW {amount:,.0f} USD {amount / usd_krw_rate():,.0f}"
    if cur == "USD":
        return f"USD {amount:,.0f} KRW {round(amount * usd_krw_rate()):,}"
    return f"{cur} {amount:,.0f}"


app.add_middleware(
    CORSMiddleware,
    allow_origins=list(_ALLOWED_ORIGINS),
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_methods=["*"],
    allow_headers=["*"],
    # 다운로드 파일명(문서번호)을 프런트 스크립트가 읽을 수 있게 — 없으면 브라우저가 숨겨서
    # 화면의 고정 이름("Proforma Invoice")으로 저장됐다.
    expose_headers=["Content-Disposition"],
)


# ── 서버측 단기 캐시(무거운 집계 API의 Neon egress 절감) ─────────────────────────
# /dashboard·/statistics·/pipeline 은 매 요청마다 여러 테이블을 통째로(품목 items JSON
# 포함) 스캔한다. 홈 화면 1회 진입이 이런 풀스캔을 여러 번 유발하고, 잦은 새로고침·
# 다중 사용자까지 겹치면 Neon 네트워크 전송(egress)이 폭증한다(작은 DB인데 전송량만 GB).
# 같은 (인자, 데이터 세대) 결과를 짧게 재사용해 반복 전송을 없앤다. 쓰기 요청이 한 번
# 이라도 성공하면 데이터 세대가 올라가 캐시가 즉시 무효화되므로 오래된 값이 남지 않는다.
AGG_CACHE_TTL = float(os.environ.get("AGG_CACHE_TTL", "60"))  # 초. 0 이하면 캐시 비활성.
_AGG_CACHE: dict = {}
_AGG_CACHE_LOCK = threading.Lock()
_DATA_GEN = 0  # 성공한 쓰기(POST/PUT/PATCH/DELETE)마다 +1 → 모든 집계 캐시 무효화.
_AGG_CACHE_MAX = 64  # 키가 (함수·사용자·인자) 조합이라 묶어 두지 않으면 지난 결과가 계속 쌓인다.


def _agg_store(key, entry) -> None:
    """캐시 저장 + 정리. _AGG_CACHE_LOCK 안에서 부른다.
    다시 쓸 수 없는 항목(만료·지난 세대)을 비우고, 그래도 많으면 곧 만료될 것부터 지운다."""
    now = time.time()
    for k in [k for k, v in _AGG_CACHE.items() if v[0] <= now or v[1] != _DATA_GEN]:
        del _AGG_CACHE[k]
    _AGG_CACHE[key] = entry
    while len(_AGG_CACHE) > _AGG_CACHE_MAX:
        del _AGG_CACHE[min(_AGG_CACHE, key=lambda k: _AGG_CACHE[k][0])]


def _start_malloc_tuning() -> None:
    """glibc 가 잡고 있는 빈 메모리를 운영체제로 돌려준다(Linux 전용, 그 외는 아무것도 안 함).
    스레드마다 할당 구역(arena)이 생기면 요청이 끝나도 메모리가 프로세스에 남아, 사용량이
    오르기만 하는 계단이 된다. 구역 수를 줄이고 주기적으로 비운 페이지를 반납한다.
    DB 를 건드리지 않으므로 Neon 을 깨우지 않는다."""
    if not sys.platform.startswith("linux") or os.environ.get("MALLOC_TUNE", "1") == "0":
        return
    try:
        import ctypes
        libc = ctypes.CDLL("libc.so.6")
        libc.mallopt(-8, 2)  # M_ARENA_MAX — 스레드가 뜨기 전에 불러야 효과가 있다.
        trim = libc.malloc_trim
    except (OSError, AttributeError) as exc:
        print(f"[WARN] malloc tuning unavailable: {exc}", file=sys.stderr)
        return

    def _loop() -> None:
        while True:
            time.sleep(60)
            trim(0)

    threading.Thread(target=_loop, daemon=True, name="malloc-trim").start()


_start_malloc_tuning()


def bump_data_generation() -> None:
    global _DATA_GEN
    with _AGG_CACHE_LOCK:
        _DATA_GEN += 1


def cached_aggregate(ttl: float | None = None):
    """읽기 전용 집계 엔드포인트용 서버측 TTL 캐시 데코레이터.

    캐시 키 = (함수명, user 스코프(id·role), 나머지 쿼리 인자). 엔트리에 데이터 세대를
    함께 저장해, 쓰기가 발생하면(세대 상승) 즉시 무효 처리한다. ttl 초 안의 동일 요청은
    DB를 건드리지 않고 캐시된 결과를 돌려준다.
    반드시 @app.get(...) '아래'(=함수에 더 가깝게)에 붙여야 FastAPI 가 원본 시그니처를
    그대로 인식한다(functools.wraps 로 __wrapped__ 전파 → 의존성 주입·쿼리 파라미터 유지)."""
    def deco(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            eff_ttl = AGG_CACHE_TTL if ttl is None else ttl
            if eff_ttl <= 0:
                return fn(*args, **kwargs)
            u = kwargs.get("user")
            scope = (u.get("id"), u.get("role")) if isinstance(u, dict) else None
            try:
                rest = tuple(sorted((k, v) for k, v in kwargs.items() if k != "user"))
                key = (fn.__name__, scope, rest)
                hash(key)
            except TypeError:
                return fn(*args, **kwargs)  # 캐시 불가한 인자면 그냥 계산.
            def lookup():
                with _AGG_CACHE_LOCK:
                    hit = _AGG_CACHE.get(key)
                    if hit and hit[0] > time.time() and hit[1] == _DATA_GEN:
                        return hit
                return None

            hit = lookup()
            if hit:
                return hit[2]
            result = fn(*args, **kwargs)
            with _AGG_CACHE_LOCK:
                # 계산 도중 쓰기가 있었으면(_DATA_GEN 상승) 저장하되 그 세대로 태그해,
                # 다음 조회에서 최신 세대와 불일치 → 자동 재계산되게 한다(오염 방지).
                _agg_store(key, (time.time() + eff_ttl, _DATA_GEN, result))
            return result
        return wrapper
    return deco


@app.middleware("http")
async def _bump_gen_on_write(request: Request, call_next):
    """성공한 변경 요청(POST/PUT/PATCH/DELETE) 뒤 데이터 세대를 올려 집계 캐시를
    무효화한다. 이로써 TTL 과 무관하게 쓰기 직후 대시보드/통계가 항상 최신을 반영한다."""
    response = await call_next(request)
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and response.status_code < 400:
        bump_data_generation()
    return response


# ── 등록자 자동 기록(고객·거래선·메이커) ──────────────────────────────────────────
# 명부에 줄이 생기는 길은 여럿이다 — 직접 입력, 엑셀 Import, 명부 사이 복사, 메이커를
# 거래선으로 세우기, 짝 명부의 담당자 동기화, RFQ 자동접수. 경로마다 created_by 를
# 넣으면 하나를 빠뜨리기 쉬워, 요청한 사람을 요청 단위로 들고 있다가 INSERT 직전에
# 한 곳에서 찍는다. 사람 없이 도는 일(예약 작업)은 값이 없어 NULL 로 남는다.
import contextvars as _ctxvars

_REQ_USER_ID: "_ctxvars.ContextVar[int | None]" = _ctxvars.ContextVar("ktms_req_user_id", default=None)


@app.middleware("http")
async def _remember_request_user(request: Request, call_next):
    user = _user_from_auth(request.headers.get("authorization"))
    uid = int(user.get("id") or 0) if user else 0
    tok = _REQ_USER_ID.set(uid or None)   # id 0 = 정적 토큰(dev) — 실제 계정이 아니다
    try:
        return await call_next(request)
    finally:
        _REQ_USER_ID.reset(tok)


def _stamp_created_by(_mapper, _conn, target) -> None:
    if getattr(target, "created_by", None) is None:
        uid = _REQ_USER_ID.get()
        if uid:
            target.created_by = uid


for _m in (Customer, Vendor, Maker):
    _sa_event.listen(_m, "before_insert", _stamp_created_by)


@app.on_event("startup")
def _sync_schema() -> None:
    """배포된 DB 스키마를 모델과 동기화한다.

    모델에 추가된 신규 컬럼(예: vendor_rfqs.sent_at / sent_to_email)이 운영 DB에
    누락되면 INSERT 시 500이 나고, CORSMiddleware가 500 응답에 CORS 헤더를 붙이지
    않아 프런트엔드에는 "Failed to fetch"로만 보인다. 시작 시 누락 컬럼을 자동
    추가해 스키마 드리프트를 방지한다."""
    try:
        from db.engine import Base
        from init_db import (
            migrate_columns, migrate_normalize_incoterms, migrate_backfill_price_history,
            migrate_reset_mail_sync_cursor, migrate_seed_mail_groups,
            migrate_split_stage_dates_to_orders, migrate_seed_line_ids,
            migrate_merge_tax_stage, migrate_seed_project_codes, migrate_seed_finance_payees,
            migrate_userrole_manager,
        )

        Base.metadata.create_all(bind=get_engine())
        migrate_columns()
        migrate_userrole_manager()  # users.role enum 에 MANAGER 추가(멱등)
        migrate_normalize_incoterms()   # 'EXW Busan' 등 기존 incoterms 값 표준 라벨로 1회 정규화
        migrate_split_stage_dates_to_orders()  # 단계 완료 표시를 프로젝트 → 고객 P/O 단위로 이관
        migrate_merge_tax_stage()  # 옛 10단계(Tax Invoice)를 9단계로 흡수 — 저장된 단계 번호 11→10
        migrate_backfill_price_history()  # 품목 구매/판매가 이력 초기 백필(마커 가드 1회)
        migrate_reset_mail_sync_cursor()  # 메일 동기화 커서 되감기(최신부터 읽도록 고친 뒤 1회)
        migrate_seed_mail_groups()  # 한 문의에서 갈라진 형제 딜을 메일 묶음으로 연결
        migrate_seed_line_ids()  # 기존 딜 품목 줄에 라인 ID 부여 + 벤더 문서에 물려주기
        migrate_seed_project_codes()  # 프로젝트 번호 고정 — 번호 없는 딜만 채운다(멱등)
        migrate_seed_finance_payees()  # 지급처 명부 1회 시드(지난 지급 기록에서)
    except Exception as exc:  # 스키마 동기화 실패가 앱 기동을 막지 않도록 로그만 남긴다.
        print(f"[WARN] startup schema sync skipped: {exc}", file=sys.stderr)
    try:
        _seed_perms()   # 역할 권한 기본값 시드 + 캐시 로드
    except Exception as exc:
        print(f"[WARN] permission seed skipped: {exc}", file=sys.stderr)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception):
    """처리되지 않은 예외를 JSON 500으로 변환한다.

    catch-all 예외 핸들러의 응답은 CORSMiddleware 바깥(ServerErrorMiddleware)에서
    생성되어 Access-Control-Allow-Origin 헤더가 자동으로 붙지 않는다. 그러면
    프런트엔드는 진짜 500 메시지 대신 "Failed to fetch"만 보게 되므로, 여기서
    Origin 을 검증해 CORS 헤더를 직접 부착한다."""
    print(f"[ERROR] {request.method} {request.url.path}: {exc!r}", file=sys.stderr)
    headers = {}
    origin = _allow_origin(request.headers.get("origin"))
    if origin:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Vary"] = "Origin"
    return JSONResponse(
        status_code=500, content={"detail": f"서버 오류: {exc}"}, headers=headers
    )


ADMIN_API_TOKEN = os.environ.get("ADMIN_API_TOKEN", "dev-token")
SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-change-me")
JWT_ALGO = "HS256"
TOKEN_TTL_HOURS = 12

INTERNAL_STEPS = [
    "RFQ Received",               # 1  (from Customer)
    "RFQ Sent",                   # 2  (to Vendor)
    "Quote Received",             # 3  (from Vendor)
    "Quote Sent",                 # 4  (to Customer)
    "P/O Received",               # 5  (from Customer)
    "P/O Sent",                   # 6  (to Vendor)
    "Delivery Readiness",         # 7  (구 'Delivery Arrangement'(구 8)를 흡수)
    "Delivery Complete · POD",    # 8  (구 9)
    "Billing · Tax Invoice",      # 9  — 대금청구서(매출)·거래명세서(매입) + 전자세금계산서
                                  #      발행(고객)/수취(벤더). 2026-10 옛 10단계를 흡수했다:
                                  #      날짜 하나 찍는 일이라 단계 하나를 따로 둘 일이 아니었다.
    "Payment Completed",          # 10 (구 11)
]

# 업무타입 "서비스"는 7·8단계를 서비스 관점 명칭으로 별도 관리한다.
SERVICE_STEP_OVERRIDES = {
    7: "Service Readiness",
    8: "Service Complete · Report",   # 구 9
}


def steps_for(work_type) -> list[str]:
    """업무타입에 맞는 11단계 명칭. 서비스면 7·8단계를 서비스 명칭으로 치환."""
    wt = _enum_val(work_type) if work_type else WorkType.PARTS.value
    if wt == WorkType.SERVICE.value:
        return [SERVICE_STEP_OVERRIDES.get(i, name)
                for i, name in enumerate(INTERNAL_STEPS, start=1)]
    return list(INTERNAL_STEPS)


# ── Auth ──────────────────────────────────────────────────────────────────────
class LoginRequest(BaseModel):
    username: str
    password: str


def _bearer(authorization: str | None) -> str:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return ""


def _make_jwt(user: dict) -> str:
    payload = {
        "sub": str(user["id"]),
        "username": user["username"],
        "role": user["role"],
        "exp": datetime.now(timezone.utc) + timedelta(hours=TOKEN_TTL_HOURS),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=JWT_ALGO)


def _decode_jwt(token: str) -> dict | None:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[JWT_ALGO])
    except jwt.PyJWTError:
        return None


def _user_from_auth(authorization: str | None) -> dict | None:
    """Authorization 헤더에서 사용자(dict) 또는 None 을 돌려준다.
    - 유효한 JWT → 토큰 claims 기반 사용자
    - 파일럿 정적 ADMIN_API_TOKEN → admin 권한의 'dev' 사용자(id=0)
    예외를 던지지 않으므로 미들웨어에서 안전하게 쓸 수 있다."""
    token = _bearer(authorization)
    if not token:
        return None
    claims = _decode_jwt(token)
    if claims:
        return {
            "id": int(claims.get("sub", 0)),
            "username": claims.get("username", ""),
            "role": claims.get("role", ""),
        }
    if token == ADMIN_API_TOKEN:
        return {"id": 0, "username": "dev", "role": UserRole.ADMIN.value}
    return None


def require_token(authorization: str | None = Header(default=None)) -> None:
    """Guard: accept a valid JWT, or the pilot static ADMIN_API_TOKEN."""
    if _user_from_auth(authorization) is not None:
        return
    raise HTTPException(status_code=401, detail="Unauthorized")


def get_current_user(authorization: str | None = Header(default=None)) -> dict:
    user = _user_from_auth(authorization)
    if user is not None:
        return user
    raise HTTPException(status_code=401, detail="Unauthorized")


def _authz_error(request: Request, status: int, detail: str) -> JSONResponse:
    """권한 오류 응답에 CORS 헤더를 직접 부착해 돌려준다.
    (role 가드 미들웨어는 CORSMiddleware 바깥에서 동작하므로 수동 부착이 필요하다.)"""
    headers: dict[str, str] = {}
    origin = _allow_origin(request.headers.get("origin"))
    if origin:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Vary"] = "Origin"
    return JSONResponse(status_code=status, content={"detail": detail}, headers=headers)


# ── 권한 매트릭스 (역할 × 페이지 × 동작) ───────────────────────────────────────
# 페이지(모듈)와 동작의 정본. 프런트 매트릭스 UI와 동일한 순서.
PERM_MODULES = ["dashboard", "progress", "mail", "rfq", "po", "documents", "ar", "finance",
                "marketing", "schedule", "settings"]
PERM_ACTIONS = ["view", "create", "edit", "delete"]
# dashboard 는 열람만 의미가 있다(입력/수정/삭제 없음) — UI에서 view만 노출.
PERM_VIEW_ONLY = {"dashboard"}


def _perm_grid(value_map) -> dict:
    """{module: {action: bool}} 전체 그리드 생성. value_map(module,action)->bool."""
    return {m: {a: bool(value_map(m, a)) for a in PERM_ACTIONS} for m in PERM_MODULES}


def _full_perms(value: bool = True) -> dict:
    return _perm_grid(lambda m, a: value)


# 기본 권한(시드) — 기존 동작과 동일하게 맞춘다.
def _default_perms(role: str) -> dict:
    biz = ["progress", "mail", "rfq", "po", "documents", "ar", "marketing", "schedule"]
    if role == UserRole.MANAGER.value:
        # 팀장: 거래 모듈 전체 + Finance 열람 + Data 등록·수정(삭제 제외).
        return _perm_grid(lambda m, a: (
            (m == "dashboard" and a == "view") or
            (m in biz) or
            (m == "finance" and a == "view") or
            (m == "settings" and a != "delete")
        ))
    if role == UserRole.SALES.value:
        return _perm_grid(lambda m, a: (
            (m == "dashboard" and a == "view") or
            (m in biz)  # 거래 모듈 전체(열람·입력·수정·삭제)
        ))
    if role == UserRole.VIEWER.value:
        return _perm_grid(lambda m, a: (
            a == "view" and (m == "dashboard" or m in biz)  # 읽기 전용
        ))
    # 알 수 없는 역할: 대시보드 열람만.
    return _perm_grid(lambda m, a: (m == "dashboard" and a == "view"))


def _default_scope(role: str) -> str:
    return "own" if role == UserRole.SALES.value else "all"


def _default_edit_scope(role: str) -> str:
    """편집 범위 기본값 — Manager 만 남의 딜도 고친다."""
    return "all" if role == UserRole.MANAGER.value else "own"


def _default_download(role: str) -> bool:
    """파일 내려받기 기본값 — Viewer 는 목록만(내려받기 없음)."""
    return role != UserRole.VIEWER.value


# 권한표에서 편집할 수 있는 역할(admin 은 고정 전체 권한이라 제외). 표의 열 순서.
EDITABLE_ROLES = [UserRole.MANAGER.value, UserRole.SALES.value, UserRole.VIEWER.value]


def _normalize_perms(perms: dict | None) -> dict:
    """저장값을 전체 그리드로 정규화(누락 키는 False, dashboard 는 view만)."""
    perms = perms or {}
    def val(m, a):
        if m in PERM_VIEW_ONLY and a != "view":
            return False
        if m not in perms and m in _PERM_INHERIT:
            return _PERM_INHERIT[m](perms, a)
        return bool((perms.get(m) or {}).get(a, False))
    return _perm_grid(val)


# 나중에 떼어 낸 모듈 — 저장값에 그 키가 아직 없으면 떼어 내기 전에 따르던 권한을 물려받는다
# (2026-11-27: Mail 은 Projects 탭이라 progress, Schedule 은 열람 가드가 dashboard 였고
#  등록·수정은 누구에게나 열려 있었으므로 dashboard 열람 여부 하나로).
_PERM_INHERIT = {
    "mail": lambda p, a: bool((p.get("progress") or {}).get(a, False)),
    "schedule": lambda p, a: bool((p.get("dashboard") or {}).get("view", False)),
}


# 역할별 권한 캐시(요청마다 DB 조회를 피한다). PUT 시 _reload_perms() 로 갱신.
_PERM_CACHE: dict[str, dict] = {}


def _reload_perms() -> None:
    """DB(role_permissions)에서 sales/viewer 등 편집 가능한 역할 권한을 캐시에 로드."""
    cache: dict[str, dict] = {}
    try:
        s = get_session()
        try:
            for rp in s.query(RolePermission).all():
                cache[rp.role] = {
                    "perms": _normalize_perms(rp.perms),
                    "scope": rp.scope or _default_scope(rp.role),
                    "edit_scope": rp.edit_scope or _default_edit_scope(rp.role),
                    "download": (_default_download(rp.role) if rp.download is None
                                 else bool(rp.download)),
                }
        finally:
            s.close()
    except Exception as exc:  # DB 미준비 시 기본값으로 동작.
        print(f"[WARN] permission cache load failed: {exc}", file=sys.stderr)
    _PERM_CACHE.clear()
    _PERM_CACHE.update(cache)


def _seed_perms() -> None:
    """sales/viewer 기본 권한 행이 없으면 시드(관리자가 편집할 베이스라인)."""
    s = get_session()
    try:
        for role in EDITABLE_ROLES:
            if not s.query(RolePermission).filter_by(role=role).first():
                s.add(RolePermission(role=role, perms=_default_perms(role),
                                     scope=_default_scope(role),
                                     edit_scope=_default_edit_scope(role),
                                     download=_default_download(role)))
        s.commit()
    finally:
        s.close()
    _reload_perms()


def _perms_for(role: str) -> dict:
    """역할의 효과적 권한 그리드. admin 은 항상 전체 권한."""
    if role == UserRole.ADMIN.value:
        return _full_perms(True)
    entry = _PERM_CACHE.get(role)
    if entry:
        return entry["perms"]
    return _default_perms(role)


def _scope_for(role: str) -> str:
    if role == UserRole.ADMIN.value:
        return "all"
    entry = _PERM_CACHE.get(role)
    return entry["scope"] if entry else _default_scope(role)


def _own_uid(user: dict | None) -> int | None:
    """조회 범위가 'own' 인 비관리자면 그 사용자 id(본인 담당 딜만 보인다), 아니면 None(전체)."""
    if not user:
        return None
    role = user.get("role", "")
    if role == UserRole.ADMIN.value or _scope_for(role) != "own":
        return None
    return user.get("id") or 0


def _edit_scope_for(role: str) -> str:
    if role == UserRole.ADMIN.value:
        return "all"
    entry = _PERM_CACHE.get(role)
    return entry.get("edit_scope", "own") if entry else _default_edit_scope(role)


def _download_for(role: str) -> bool:
    if role == UserRole.ADMIN.value:
        return True
    entry = _PERM_CACHE.get(role)
    return entry.get("download", True) if entry else _default_download(role)


# 파일을 내려주는 경로 — 문서 PDF·XLSX, 업로드 파일(POD·운임·마케팅 자료), 경비 영수증.
_DOWNLOAD_TAILS = ("/pdf", "/xlsx", "/file", ".pdf", ".xlsx")


def _is_download_path(path: str) -> bool:
    if not path.startswith("/api/admin/"):
        return False
    return (path.endswith(_DOWNLOAD_TAILS) or "/vendor-rfq-xlsx/" in path
            or path.startswith("/api/admin/expenses/receipts/"))


def _edits_any_deal(user: dict) -> bool:
    """PIC 가 아닌 딜도 수정·삭제할 수 있는 사용자인가(admin·편집 범위 all 역할)."""
    return _edit_scope_for(user.get("role", "")) == "all"


def _can(role: str, module: str, action: str) -> bool:
    if role == UserRole.ADMIN.value:
        return True
    return bool(_perms_for(role).get(module, {}).get(action, False))


# ── 엔드포인트 → (모듈, 동작) 매핑 ─────────────────────────────────────────────
# 권한 검사에서 제외(공개/공통 참조). 로그인·본인정보·드롭다운용 마스터 조회 등.
_PERM_EXEMPT = {
    "/api/admin/login", "/api/admin/me", "/api/admin/me/permissions",
    "/api/admin/me/password", "/api/admin/customers", "/api/admin/vendors",
    "/api/admin/po-work-options", "/api/admin/health",
}
# 항상 admin 전용(권한 부여 대상 아님 — 권한 상승 방지).
_ADMIN_ONLY_PREFIXES = ("/api/admin/settings/users", "/api/admin/settings/permissions")
# 신규 레코드 생성(POST) — 그 외 POST 는 edit 으로 본다.
_CREATE_POST_EXACT = {
    "/api/admin/rfq", "/api/admin/orders", "/api/admin/vendor-pos", "/api/admin/ar",
    "/api/admin/marketing", "/api/admin/finance/payables",
    "/api/admin/ap", "/api/admin/claims", "/api/admin/credit-notes", "/api/admin/schedule",
}
_CREATE_POST_SUFFIX = ("/vendor-rfq", "/customer-quote", "/vendor-quote",
                       "/ci", "/pl", "/sa", "/tax")


def _route_module(path: str) -> str | None:
    if path == "/api/admin/dashboard":
        return "dashboard"
    if path == "/api/admin/pipeline":
        return "progress"
    if path.startswith(("/api/admin/rfq", "/api/admin/quotation", "/api/admin/vrfq",
                        "/api/admin/vendor-rfq", "/api/admin/vendor-quote")):
        return "rfq"
    if path.startswith(("/api/admin/po-", "/api/admin/orders", "/api/admin/order/",
                        "/api/admin/vendor-po")):
        return "po"
    # /projects/{rfq_id}/... 는 딜 단위로 여는 문서(4단계 Proforma Invoice) —
    # 만지는 것이 문서이므로 7단계와 같은 documents 권한으로 지킨다.
    if path.startswith(("/api/admin/documents", "/api/admin/projects")):
        return "documents"
    # 9단계 매입(AP)·클레임/크레딧노트는 AR 페이지 안의 작업이다.
    if path.startswith(("/api/admin/ar", "/api/admin/ap", "/api/admin/claims",
                        "/api/admin/credit-notes")):
        return "ar"
    # 전 고객 이월(받을 돈) 목록은 Finance 몫(딜 안의 이월은 /projects/{id}/carry-overs).
    if path.startswith("/api/admin/carry-overs"):
        return "finance"
    if path.startswith("/api/admin/mail"):
        return "mail"
    if path.startswith("/api/admin/schedule"):
        return "schedule"
    if path.startswith("/api/admin/finance"):
        return "finance"
    if path.startswith("/api/admin/marketing"):
        return "marketing"
    if path.startswith("/api/admin/settings"):
        return "settings"
    # Partners › Network — 상대처 명부와 같은 권한(조회는 아래에서 열람 검사 제외, 기준값 저장은 settings edit).
    if path.startswith("/api/admin/partners"):
        return "settings"
    return None


def _route_action(method: str, path: str) -> str:
    if method == "GET":
        return "view"
    if method in ("PUT", "PATCH"):
        return "edit"
    if method == "DELETE":
        return "delete"
    if method == "POST":
        if path in _CREATE_POST_EXACT or path.endswith(_CREATE_POST_SUFFIX):
            return "create"
        if path.startswith("/api/admin/settings/"):
            rest = path[len("/api/admin/settings/"):]
            return "create" if "/" not in rest else "edit"
        return "edit"
    return "view"


def _route_perm(method: str, path: str):
    """요청에 필요한 (module, action) 반환. None=검사 제외, ('__admin__','')=admin 전용."""
    if method == "OPTIONS":
        return None
    if path in _PERM_EXEMPT or not path.startswith("/api/admin/"):
        return None
    if path.startswith(_ADMIN_ONLY_PREFIXES):
        return ("__admin__", "")
    module = _route_module(path)
    if module is None:
        return None
    # 설정 페이지의 마스터 데이터 조회(GET)는 화면 공통 참조이므로 열람 검사 제외.
    if module == "settings" and method == "GET":
        return None
    return (module, _route_action(method, path))


_PERM_DENY_MSG = {
    "view": "이 페이지를 열람할 권한이 없습니다.",
    "create": "등록(입력) 권한이 없습니다.",
    "edit": "수정 권한이 없습니다.",
    "delete": "삭제 권한이 없습니다.",
}

# 경로 첫 리소스/ID → 그 딜의 담당자(PIC=RFQ.created_by) 조회용. (소유권 게이트)
_DEAL_PATH_RE = re.compile(r"^/api/admin/([a-z-]+)/(\d+)")
_MAIL_DEAL_RE = re.compile(r"^/api/admin/mail/(?:project/(\d+)|(\d+))(?:/|$)")


def _deal_owner_from_path(path: str) -> int | None:
    """요청 경로가 가리키는 딜의 담당자(PIC=RFQ.created_by)를 반환. 판별 불가 시 None.

    모든 하위 문서(Vendor RFQ/Quote·Quotation·Order·Vendor PO·Documents·AR)는
    rfq_id/order_id 로 RFQ 에 연결되므로 소유권은 항상 RFQ.created_by 로 귀결된다.
    None(신규 등록처럼 대상 딜이 없거나, PIC 미지정)이면 소유권 검사를 건너뛴다.
    """
    mp = _MAIL_DEAL_RE.match(path)
    if mp:
        # /mail/project/{rfq_id}/… 는 그 딜, /mail/{msg_id}/… 는 그 메일이 붙은 딜.
        res, rid = ("projects", int(mp.group(1))) if mp.group(1) else ("mail-msg", int(mp.group(2)))
    else:
        m = _DEAL_PATH_RE.match(path)
        if not m:
            return None
        res, rid = m.group(1), int(m.group(2))
    s = get_session()
    try:
        rfq_id: int | None = None
        if res == "rfq":
            r = s.query(RFQ).filter_by(id=rid).first()
            return r.created_by if r else None
        if res == "marketing":
            # 마케팅 활동은 RFQ 딜이 아니라 owner_id(작성 담당자)로 소유권을 판별한다.
            m = s.query(MarketingActivity).filter_by(id=rid).first()
            return m.owner_id if m else None
        if res == "vendor-rfq":
            v = s.query(VendorRFQ).filter_by(id=rid).first()
            rfq_id = v.rfq_id if v else None
        elif res == "vendor-quote":
            vq = s.query(VendorQuote).filter_by(id=rid).first()
            if vq:
                vr = s.query(VendorRFQ).filter_by(id=vq.vendor_rfq_id).first()
                rfq_id = vr.rfq_id if vr else None
        elif res == "quotation":
            q = s.query(Quotation).filter_by(id=rid).first()
            rfq_id = q.rfq_id if q else None
        elif res in ("orders", "order", "documents"):
            o = s.query(Order).filter_by(id=rid).first()
            rfq_id = o.rfq_id if o else None
        elif res == "projects":
            # /projects/{rfq_id}/... — 경로의 id 가 곧 딜이다.
            rfq_id = rid
        elif res == "vendor-pos":
            vp = s.query(PurchaseOrder).filter_by(id=rid).first()
            if vp:
                o = s.query(Order).filter_by(id=vp.order_id).first()
                rfq_id = o.rfq_id if o else None
        elif res == "ar":
            ar = s.query(ARRecord).filter_by(id=rid).first()
            if ar:
                o = s.query(Order).filter_by(id=ar.order_id).first()
                rfq_id = o.rfq_id if o else None
        elif res == "ap":
            ap = s.query(APRecord).filter_by(id=rid).first()
            if ap and ap.order_id:
                o = s.query(Order).filter_by(id=ap.order_id).first()
                rfq_id = o.rfq_id if o else None
        elif res == "claims":
            c = s.query(Claim).filter_by(id=rid).first()
            if c:
                rfq_id = c.rfq_id
                if rfq_id is None and c.order_id:
                    o = s.query(Order).filter_by(id=c.order_id).first()
                    rfq_id = o.rfq_id if o else None
        elif res == "credit-notes":
            cn = s.query(CreditNote).filter_by(id=rid).first()
            if cn:
                oid = cn.order_id
                if not oid and cn.ar_id:
                    ar = s.query(ARRecord).filter_by(id=cn.ar_id).first()
                    oid = ar.order_id if ar else None
                if oid:
                    o = s.query(Order).filter_by(id=oid).first()
                    rfq_id = o.rfq_id if o else None
        elif res == "mail-msg":
            em = s.query(EmailMessage).filter_by(id=rid).first()
            rfq_id = em.rfq_id if em else None
        else:
            return None
        if rfq_id is None:
            return None
        r = s.query(RFQ).filter_by(id=rfq_id).first()
        return r.created_by if r else None
    finally:
        s.close()


@app.middleware("http")
async def _perm_guard(request: Request, call_next):
    """역할×페이지×동작 권한 매트릭스를 모든 /api/admin 요청에 적용한다.

    admin 은 항상 전체 허용(잠금 방지). 정적 ADMIN_API_TOKEN 도 admin 으로 취급.
    settings/users·settings/permissions 는 매트릭스와 무관하게 admin 전용.
    인증(토큰 유효성)은 별도로 각 엔드포인트의 require_token 도 검사한다."""
    need = _route_perm(request.method, request.url.path)
    dl = request.method != "OPTIONS" and _is_download_path(request.url.path)
    if need is None and not dl:
        return await call_next(request)
    user = _user_from_auth(request.headers.get("authorization"))
    if user is None:
        return _authz_error(request, 401, "Unauthorized")
    role = user.get("role", "")
    if role == UserRole.ADMIN.value:
        return await call_next(request)
    # 파일 내려받기 — 역할 설정(File download)이 꺼져 있으면 목록·화면만 본다.
    if dl and not _download_for(role):
        return _authz_error(request, 403, "파일 다운로드 권한이 없습니다.")
    if need is None:
        return await call_next(request)
    module, action = need
    if module == "__admin__":
        return _authz_error(request, 403, "관리자 권한이 필요합니다.")
    if not _can(role, module, action):
        return _authz_error(request, 403, _PERM_DENY_MSG.get(action, "권한이 없습니다."))
    # 조회 범위 게이트: 'own' 역할은 남의 딜을 주소(id)로 직접 열어도 못 본다.
    # 목록은 각 overview 가 거르고, 여기는 상세·PDF·메일 등 딜 하나를 가리키는 경로 몫.
    if action == "view" and module in ("rfq", "po", "documents", "ar", "mail"):
        own = _own_uid(user)
        if own is not None:
            owner = _deal_owner_from_path(request.url.path)
            if owner is not None and owner != own:
                return _authz_error(request, 403, "본인 담당 딜만 볼 수 있습니다.")
    # 담당(PIC) 소유권 게이트: 비관리자는 본인이 담당인 딜만 편집/삭제(및 하위 등록) 가능.
    # 조회(view)는 기존 데이터 범위 그대로. 대상 딜이 없거나 PIC 미지정이면 통과.
    if (action != "view" and module in ("rfq", "po", "documents", "ar", "marketing", "mail")
            and not _edits_any_deal(user)):
        owner = _deal_owner_from_path(request.url.path)
        if owner is not None and owner != (user.get("id") or 0):
            return _authz_error(request, 403, "담당자(PIC)만 이 건을 수정·삭제할 수 있습니다.")
    return await call_next(request)


def _apply_owner_filter(q, model, user: dict, mine: int, assignee: int | None):
    """담당자(소유자=created_by) 필터.
    - 데이터 범위가 'own' 인 역할: 항상 본인 담당 건으로 강제 제한(파라미터 무시).
    - 'all' 역할(admin 포함): assignee 지정 시 해당 담당자, mine=1 이면 본인, 아니면 전체.
    """
    role = user.get("role", "")
    uid = user.get("id") or 0
    if role != UserRole.ADMIN.value and _scope_for(role) == "own":
        return q.filter(model.created_by == uid)
    if assignee:
        return q.filter(model.created_by == assignee)
    if mine:
        return q.filter(model.created_by == uid)
    return q


# ── Helpers (decoupled from Streamlit) ────────────────────────────────────────
def _kst(dt) -> str:
    if not dt:
        return ""
    return (dt + timedelta(hours=9)).strftime("%y-%m-%d %H:%M")


def _counted_rows(items) -> list:
    """금액을 셀 때 실제로 세는 행 — 제외행과 옵션 구분행(제목 줄)을 뺀 나머지 전부.

    옵션(대안)은 문서에서 옵션별 Subtotal 로 끊어 보이고, 총계(Total)는 그 Subtotal 들을
    모두 더한 값이다 — services.kmaris_docs.counted_items 와 같은 규칙.
    같은 라인(lid)의 대안 줄 중 합계에서 뺀 줄(alt_off)은 문서엔 찍히지만 세지 않는다."""
    return [
        i for i in (items or [])
        if isinstance(i, dict) and not i.get("excluded") and not is_option_row(i)
        and (not i.get("alt_off") or is_charge_row(i))   # 운임은 대안이 아니다
    ]


def _items_cost_total(items) -> float:
    tot = 0.0
    for it in _counted_rows(items):
        try:
            tot += float(it.get("cost_price", 0) or 0) * float(it.get("qty", 1) or 1)
        except (TypeError, ValueError):
            pass
    return tot


def cheapest_vendor_quote(quotes) -> tuple[float | None, str]:
    """받은 벤더 견적 중 **가장 싼 것** → (USD 환산액, 표시 문자열). 없으면 (None, "").

    합산하지 않는다. 같은 품목을 여러 벤더에 물어 받는 경쟁 견적이 이 바닥의 기본이라,
    합치면 매입원가가 벤더 수만큼 부풀고 마진이 음수로 뒤집힌다(3사 견적을 더해 마진이
    -56.5% 로 찍히던 것이 이 때문이다). 발주가 나가면 그 P/O 가 실제 매입이므로, 이
    값은 그 전까지 쓰는 추정치다 — 우리가 살 값은 그중 제일 싼 것이다.

    통화는 **고른 그 견적의 것**을 그대로 쓴다. 합계를 '최신 견적의 통화'로 적던 예전
    방식은 원화 견적을 USD 로 적어 내보냈다."""
    priced: list[tuple[float, float, str]] = []
    for q in quotes or []:
        cur = (getattr(q, "currency", None) or "USD").upper()
        total = _items_cost_total(getattr(q, "items", None))
        if total:
            priced.append(((total / usd_krw_rate()) if cur == "KRW" else total, total, cur))
    if not priced:
        return None, ""
    usd, raw, cur = min(priced, key=lambda t: t[0])
    return usd, _dual_money(raw, cur)


def _total_amount(items) -> float:
    # 문서에서 제외(excluded)한 행은 발행 문서에 나가지 않으므로 금액에서도 뺀다
    # (services.kmaris_docs.normalize_items 와 같은 규칙 — 화면 합계·PDF·청구액이 한 값이 되게).
    # 옵션 구분행(제목 줄)은 금액이 없다 — _counted_rows 참고.
    return sum(float(i.get("amount", 0) or 0) for i in _counted_rows(items))


def _terms_discount(total: float, terms) -> float:
    """terms.discount_pct(벤더 견적·발주서에 협의된 총액 할인율)로 깎는 금액(양수).
    견적서와 같은 규칙(quotation_discount — 정수 반올림). 할인 없음이면 0."""
    pct = float(((terms or {}).get("discount_pct") or 0) or 0)
    if not pct or not total:
        return 0.0
    from services.kmaris_docs import quotation_discount
    disc, _ = quotation_discount(total, pct)
    return float(disc or 0)


def _po_total(po) -> float:
    """벤더 발주서(PurchaseOrder) 최종 금액 — 품목 합계 − 협의 할인(terms.discount_pct)."""
    items = getattr(po, "items", None) or []
    sub = _total_amount(items)
    return round(sub - _terms_discount(sub, getattr(po, "terms", None)), 2)


def _vq_total(vq) -> float:
    """받은 벤더 견적(VendorQuote) 최종 금액 — 품목 합계 − 협의 할인(terms.discount_pct)."""
    items = getattr(vq, "items", None) or []
    sub = _total_amount(items)
    return round(sub - _terms_discount(sub, getattr(vq, "terms", None)), 2)


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v)


def _coerce_work_type(v) -> WorkType | None:
    """필터 파라미터(한글 값 '부품공급'/'서비스' 또는 이름 'PARTS'/'SERVICE')를 WorkType 으로.
    빈값/전체/미인식은 None(필터 없음)."""
    if not v or v == "전체":
        return None
    try:
        return WorkType(v)            # 값('부품공급')으로 조회
    except ValueError:
        try:
            return WorkType[v]        # 이름('PARTS')으로 조회
        except KeyError:
            return None


def _deal_progress(s, rfq, order) -> tuple[int, dict[str, str]]:
    """거래(RFQ) 1건의 내부 12단계 진행 — 단일 진실원(single source of truth).

    자식 레코드(Vendor RFQ/Quote, Quotation, PO, SA, CI, Tax, AR, POD)를 **한 번만**
    조회하고, 그 동일한 데이터로부터 (1) 단계 번호(1~11)와 (2) 단계별 자동 완료 일시를
    함께 산출한다. `_pipeline_stage`·`_stage_auto_times` 는 이 함수의 얇은 래퍼다.

    번호·일시 규칙을 한 함수에 나란히 두어 차이가 한눈에 보이도록 했다.
    P2b에서 8·10단계의 번호-일시 드리프트를 정리했다(CI 증거는 8단계 일시로,
    10단계는 Tax/AR 근거만). 6·9단계는 상태/수동으로만 도달 시 자동 일시 근거가
    없어 공란일 수 있으나(누락일 뿐 오기가 아님) 그대로 둔다.

    (오더당 CI는 upsert로 유일하므로 번호·일시 경로가 같은 CI를 공유해도 안전하다.)
    """
    if rfq is None:
        return 1, {}
    rfq_id = rfq.id

    # ── 세션 스코프 메모 ──────────────────────────────────────────────────────
    # 한 요청에서 같은 (rfq, order) 조합의 단계는 여러 번 필요하다(_pipeline_stage 가
    # dist·recent·snapshot 에서, _stage_auto_times 가 별도로 각각 _deal_progress 를 호출).
    # 매번 자식 테이블(Vendor RFQ/Quote·Quotation·PO·SA·CI·Tax·AR·POD)을 재조회하면
    # RFQ 1건당 수 회의 왕복이 발생한다. 결과를 세션에 캐시해 요청당 1회만 계산한다.
    # (쓰기가 flush 되면 _invalidate_deal_progress_cache 가 폐기 → 항상 최신.)
    order_id = order.id if order is not None else 0
    _dp_cache = getattr(s, "_deal_progress_cache", None)
    if _dp_cache is None:
        _dp_cache = s._deal_progress_cache = {}
    _dp_key = (rfq_id, order_id)
    if _dp_key in _dp_cache:
        return _dp_cache[_dp_key]

    is_service = _enum_val(rfq.work_type) == "서비스"

    # ── 자식 레코드 1회 조회(번호·일시 공용) ──────────────────────────────────
    vrfqs = s.query(VendorRFQ).filter_by(rfq_id=rfq_id).all()
    vrfq_ids = [v.id for v in vrfqs]
    vquotes = (s.query(VendorQuote).filter(VendorQuote.vendor_rfq_id.in_(vrfq_ids)).all()
               if vrfq_ids else [])
    quos = (s.query(Quotation)
            .filter(Quotation.rfq_id == rfq_id, Quotation.status != QuotationStatus.DRAFT)
            .order_by(Quotation.created_at.asc()).all())
    # 재요청 RFQ 가 온 딜 — 2~4단계는 지금 RFQ 의 문서로만 끝난다(앞선 RFQ 의 견적은 이력).
    # 다만 고객이 옛 견적으로 발주했으면(지금 RFQ 의 견적이 없는 오더) 있는 문서를 그대로 센다.
    _round = rfq_round_no(rfq)
    if _round > 1:
        _vr_by = {v.id: v for v in vrfqs}
        _q_now = [q for q in quos if round_of(rfq, quote_sent_iso(q)) == _round]
        if order is None or _q_now:
            quos = _q_now
            vquotes = [q for q in vquotes
                       if vquote_round(rfq, q, _vr_by.get(q.vendor_rfq_id)) == _round]
            _answered = {q.vendor_rfq_id for q in vquotes}
            # 새로 보낸 것이 없으면, 새 견적이 걸린 옛 벤더 RFQ 라도 2단계의 근거로 본다.
            vrfqs = ([v for v in vrfqs if round_of(rfq, _vrfq_sent_iso(v)) == _round]
                     or [v for v in vrfqs if v.id in _answered])
    quo = quos[0] if quos else None
    if order:
        pos = (s.query(PurchaseOrder).filter_by(order_id=order.id)
               .order_by(PurchaseOrder.created_at.asc()).all())
        sa = (s.query(ShippingAdvice).filter_by(order_id=order.id)
              .order_by(ShippingAdvice.created_at.asc()).first())
        ci = (s.query(CommercialInvoice).filter_by(order_id=order.id)
              .order_by(CommercialInvoice.created_at.asc()).first())
        # 프로포마 인보이스 — 10단계(세금계산서 발행)를 대신한다(아래 pi_covers_tax).
        pi = (s.query(ProformaInvoice).filter_by(order_id=order.id)
              .order_by(ProformaInvoice.created_at.asc()).first())
        tax = (s.query(TaxInvoiceData).filter_by(ci_id=ci.id)
               .order_by(TaxInvoiceData.created_at.asc()).first()) if ci else None
        # 본 청구만 센다. 추가비용 청구(kind="extra")를 섞으면 두 군데가 무너진다 —
        # ar_billed 가 추가 청구 하나로 True 가 되어 9단계가 앞서 초록이 되고,
        # ar_paid 는 any() 라 추가 건만 완납돼도 11단계가 완료로 보인다.
        # 추가 청구는 파이프라인이 아니라 9단계 AR 탭의 청구서 스트립과 미수 대장에서 본다.
        ars = (s.query(ARRecord).filter_by(order_id=order.id)
               .filter(ARRecord.kind != "extra").all())
        # 매입측(AP) — 벤더 P/O 1건 = AP 1건. 9~11단계는 매출(AR)만이 아니라 이 매입까지
        # 끝나야 완료로 본다(벤더 청구서 수취·세금계산서 수취·지급).
        # AR 과 달리 가릴 것이 없다 — P/O 없이 나간 추가 지급은 여기가 아니라
        # FinancePayable(DirectPaymentPanel)에 서므로 이 목록에 섞이지 않는다.
        # 본 매입만 센다 — 추가 매입(kind="extra")은 P/O 가 없어 아래 _ap_by_po 조회에
        # 걸리지 않지만, 뜻을 코드로 못박아 둔다(AR 쪽과 같은 규칙).
        aps = (s.query(APRecord).filter_by(order_id=order.id)
               .filter((APRecord.kind == None) | (APRecord.kind != "extra")).all())  # noqa: E711
        # 포장별로 나눠 보낸 오더는 포장마다 POD 가 있어야 8단계 완료다.
        _pods = _pod_rows(s, order.id)
        pod = None
        if _pods and _pods_complete(_pods, [] if any(p.ci_id is None for p in _pods) else
                                    [i for (i,) in s.query(CommercialInvoice.id)
                                     .filter(CommercialInvoice.order_id == order.id).all()]):
            pod = max(_pods, key=lambda p: p.uploaded_at or "")
    else:
        pos, sa, ci, pi, tax, ars, aps, pod = [], None, None, None, None, [], [], None

    # ── 매입(AP) 완료 여부 — 이 오더의 벤더 P/O 전부가 각 단계를 통과했는지 ────────
    # 벤더 P/O 가 없으면(발주 없는 딜) 매입측은 따질 것이 없어 통과로 본다.
    _ap_by_po = {a.po_id: a for a in aps}
    _ap_of = lambda po: _ap_by_po.get(po.id)
    ap_all_billed = all(_ap_of(p) is not None for p in pos)
    ap_all_tax = all(getattr(_ap_of(p), "tax_received", False) for p in pos)
    ap_all_paid = all(_enum_val(getattr(_ap_of(p), "status", None)) == "완납" for p in pos)

    # ── (1) 단계 번호 ─────────────────────────────────────────────────────────
    stage = 1
    ar_billed = False   # 매출측 청구 근거 — AR 레코드 또는 CI 기반 세금계산서 데이터
    ar_paid = False     # 매출측 수금 완료 — AR 상태 '완납'
    if vrfqs:
        stage = max(stage, 2)
        if vquotes:
            stage = max(stage, 3)
    if quo:
        stage = max(stage, 4)
    if order:
        stage = max(stage, 5)
        if pos:
            stage = max(stage, 6)
        ost = _enum_val(order.status)
        stage = max(stage, {
            "오더 수주": 5,
            "발주 완료": 6,
            "제조/준비중": 7,
            "출고완료": 7,        # 구 8(Arrangement)를 7(Readiness)로 흡수
            "운송중": 7,
            "목적지 하차 완료": 8,  # 구 9
        }.get(ost, 5))

        is_domestic = (getattr(order, "trade_type", "수출") == "내수")
        if is_domestic and not is_service:
            # 내수 부품공급: 7·8단계(CI/PL/SA/POD)는 해당 없음 → 건너뛴다.
            # 발주(6) 이후에는 곧바로 대금청구(9) 준비 단계로 본다.
            # (서비스는 7·8이 실제 작업 단계이므로 수동 완료로만 진행)
            if stage >= 6:
                stage = max(stage, 8)
        else:
            # 7) Delivery Readiness — 운송통지·수하인 확인·벤더서류·CI 준비 근거(구 8 흡수)
            if getattr(order, "consignee_confirmed_date", None):
                stage = max(stage, 7)
            if sa:
                stage = max(stage, 7)
            if getattr(order, "vendor_docs_sent_date", None):
                stage = max(stage, 7)
            if ci:
                stage = max(stage, 7)
            # 8) 운송 완료 · POD 수취 — POD 파일 업로드 시 완료 (구 9)
            if pod:
                stage = max(stage, 8)
            # 9) 대금 청구 — 세금계산서 데이터(구 10) 도 매출측 근거로 본다.
            if ci and tax:
                ar_billed = True

        # PI 도 청구서다 — PI 번호가 서면 고객 청구는 끝난 것으로 본다(AR 레코드는 ar_from_pi 가 세운다).
        ar_billed = ar_billed or bool(ars) or pi is not None
        ar_paid = any(_enum_val(a.status) == "완납" for a in ars)

    # 수동 완료(완료 버튼/POD)로 표시된 단계를 반영.
    # (자동 근거가 약하거나 없는 단계만 — 의도치 않은 점프 방지)
    # 표시는 이 고객 P/O(order) 것만 본다 — 같은 프로젝트의 다른 P/O 가 결제 완료라고
    # 이 P/O 까지 완료로 올라가면 안 된다.
    sd = manual_stage_dates(rfq, order)
    # 서비스 업무는 7·8단계(Service Readiness/Complete)도 수동 완료로 진행한다.
    for k in (("7", "8") if is_service else ("8",)):
        if sd.get(k):
            stage = max(stage, int(k))
    # 7) 운송을 우리가 맡은 딜(배송비 우리가 내고 청구 / 값에 포함)은 배송비 일까지 끝나야
    # 7단계가 끝난다 — 쓸 운송 견적을 고르고, 실제 비용을 Finance 에 올리고, 청구서 파일을 붙인다.
    # 그전엔 POD 가 와도 7·8 을 완료로 치지 않는다(단계는 순서대로 끝낸 마지막 자리).
    freight_todo = ""
    if order is not None and not is_service and (getattr(order, "trade_type", "수출") or "수출") != "내수":
        freight_todo = _freight_todo(s, rfq, order)
        if freight_todo and stage >= 7:
            stage = 6

    # ── 9~11(돈) 은 7·8(물건) 과 따로 판정한다 ─────────────────────────────────
    # 예전엔 단계가 숫자 하나(도달한 최고 단계)라, 9단계가 끝나면 7·8 도 끝난 것으로 쳤다.
    # 그런데 제작품은 선입금을 받고 나서 만들어 보낸다 — 9·10·11 이 먼저 끝나고 7·8 이
    # 뒤에 온다(P-056 KOMECO). 그 건에서 9단계를 마치자 아무 일도 없던 7·8 이 완료로 켜졌다.
    # 이제 7·8 은 자기 근거(운송통지·CI·POD·수동 완료·내수 건너뛰기)로만 끝나고, 딜의 자리
    # (stage)는 순서대로 끝낸 마지막 단계에 머문다. 먼저 끝난 돈 단계는 done 에 따로 담는다.
    # 9) 청구·세금계산서 — 청구(고객 AR·벤더 청구서 수취)와 세금계산서(고객 발행·벤더 수취)가
    # 모두 끝나야 완료다(2026-10 옛 10단계 흡수). 세금계산서를 빠뜨린 딜이 9단계에 남아
    # 눈에 띄게 하려는 것 — 옛 10단계가 하던 "아직 안 끊었다"는 경고를 그대로 잇는다.
    # 벤더 P/O 가 없을 때 매입측을 '통과'로 보는 것은 발주 단계(6)를 지난 딜만이다 — 아직
    # 발주 전인 딜은 매입이 없는 게 아니라 '아직 안 했을' 뿐이다. 예전엔 여기서도 통과로 쳐서
    # PI 만 나간 발주 전 딜(P-051)의 9단계가 완료로 켜졌다.
    if not pos and stage < 6:
        ap_all_billed = ap_all_tax = ap_all_paid = False
    billed = bool(order) and ar_billed and ap_all_billed
    # 프로포마 인보이스로 청구한 건은 국내 전자세금계산서를 따로 끊지 않는다 — PI 발행을
    # 세금계산서 발행으로 본다(수동 표시 불필요). 다만 PI 는 보통 7단계(선적 전)에 나가므로
    # 청구가 시작된 뒤에만 적용한다(아니면 출고도 안 한 건의 세금계산서가 끝나 보인다).
    pi_covers_tax = pi is not None
    # 해외 고객(수출, 영세율)은 국내 전자세금계산서를 끊지 않는다 — 고객측 세금계산서는 해당 없음.
    tax_not_required = bool(order) and (getattr(order, "trade_type", "수출") or "수출") != "내수"
    # 고객 세금계산서 발행일은 stage_dates["tax"] — 단계 번호가 아니라 9단계 안의 표시다.
    tax_issued = bool(sd.get("tax")) or pi_covers_tax or tax_not_required
    # 벤더 전자세금계산서 수취(ap_all_tax)는 선택사항이다(2026-11-18) — 화면에서 확인·기록은
    # 하되 9단계 완료를 막지 않는다. 매입측 9단계는 공급사 청구서(거래명세서) 수취로 끝난다.
    s9 = billed and tax_issued
    # 10) 수금 — 매출(AR) 수금과 매입(AP) 지급이 모두 끝나야 완료다.
    s10 = (bool(sd.get("10")) or ar_paid) and ap_all_paid
    money_done = [n for n, ok in ((9, s9), (10, s10)) if ok]
    # 9·10 은 매출(AR)·매입(AP) 둘 다 끝나야 완료다 — 단계 카드가 한쪽만 끝난 것을 보이게
    # 쪽마다 따로 담는다. ap_na = 벤더 P/O 가 없어 매입측은 따질 것이 없다.
    money_split = {
        "9": {"ar": bool(order) and ar_billed and tax_issued, "ap": bool(order) and ap_all_billed},
        "10": {"ar": bool(sd.get("10")) or ar_paid, "ap": bool(order) and ap_all_paid},
        "ap_na": not pos,
    }
    # 옛 규칙의 값(최고 도달 단계) — 바뀐 규칙으로 자리가 달라지는 딜을 세어 볼 때 쓴다.
    legacy_stage = max([stage, *money_done])
    if stage >= 8:
        # 물건이 다 갔으면 예전과 같다 — 돈 단계는 이어서 센다.
        stage = legacy_stage
    # 선입금 딜 — 돈 단계(9·10)가 물건(7·8)보다 먼저 끝났다(결제조건 선금은 따로 센다).
    pay_terms = " ".join(
        str((getattr(x, "terms", None) or {}).get("payment_terms") or "")
        for x in (order, quo) if x is not None)
    advance_terms = bool(_ADVANCE_RE.search(pay_terms))
    prepaid = bool(money_done) and stage < 8
    done = sorted(set(range(1, stage + 1)) | set(money_done))

    # ── (2) 단계별 자동 완료 일시 ─────────────────────────────────────────────
    # 근거 레코드가 존재하는 단계만 채운다(수동 stage_dates 미입력 시 표시·기본값).
    # 10·11단계는 근거 레코드가 없어 자동값 없음(수동 완료로만 표시).
    auto: dict[str, str] = {}

    def _set(stg: int, val: str):
        if val:
            auto[str(stg)] = val

    # 1) Customer RFQ 수신 — 수신 일시(received_at) 우선, 없으면 생성 시각
    _set(1, rfq_round_at(rfq))
    # 2) Vendor RFQ 발신 · 3) Vendor Quot. 수신
    if vrfqs:
        _set(2, min((_vrfq_sent_iso(v) for v in vrfqs), default=""))
        if vquotes:
            # 3단계 일시 = 실제 견적 수신일시(received_at 수동입력) 우선,
            # 없으면 수신일(received_date), 그래도 없으면 레코드 생성시각.
            _set(3, min((r for r in (_vquote_recv_iso(q) for q in vquotes) if r), default=""))
    # 4) Customer Quot. 발신 — 발신 일시(sent_at, 시각 포함) 우선. 없으면 발신일(날짜만),
    #    그래도 없으면 레코드 생성시각. (sent_date 는 sent_at 의 날짜부 미러라 시각이 없다.)
    if quo:
        _set(4, (getattr(quo, "sent_at", None) or "").strip()
             or _date_iso(quo.sent_date) or _kst_iso(quo.created_at))
    if order:
        # 5) Customer P/O 수신
        _set(5, _kst_iso(order.created_at))
        # 6) Vendor P/O 발신
        if pos:
            _set(6, _date_iso(pos[0].sent_date) or _kst_iso(pos[0].created_at))
        # 7) Delivery Readiness — 운송통지·수하인 확인·벤더서류·출고일·CI 생성이 근거
        #    (구 8 'Arrangement' 흡수. CI 존재는 번호를 7로 올리므로 CI 생성시각을 폴백으로.)
        _set(7, (_kst_iso(sa.created_at) if sa else "")
             or _date_iso(getattr(order, "consignee_confirmed_date", None))
             or _date_iso(getattr(order, "vendor_docs_sent_date", None))
             or _date_iso(getattr(order, "shipped_date", None))
             or (_kst_iso(ci.created_at) if ci else ""))
        # 8) 운송 완료 · POD 수취 — POD 업로드 일시 우선, 없으면 인도일 (구 9)
        _set(8, (getattr(pod, "uploaded_at", "") if pod else "")
             or _date_iso(getattr(order, "delivered_date", None)))
        # 9) 청구·세금계산서 — 세금계산서 발행일(수동 "tax" · PI 로 갈음하면 PI 일자)이
        #    완료 일시다. 아직 안 끊었으면 청구 근거(Tax 데이터·AR)의 일시를 보여 준다.
        _set(9, (sd.get("tax") or "")
             or ((_date_iso(pi.date) or _kst_iso(pi.created_at)) if pi_covers_tax else "")
             or (_date_iso(tax.date) or _kst_iso(tax.created_at) if tax else "")
             or _kst_iso(min((a.created_at for a in ars if a.created_at), default=None)))
        # 10) 대금 결제 완료 — 수동 완료(stage_dates)로만 표시

    result = (stage, auto)
    _dp_cache[_dp_key] = result
    _dd = getattr(s, "_deal_done_cache", None)
    if _dd is None:
        _dd = s._deal_done_cache = {}
    _dd[_dp_key] = {"done": done, "prepaid": prepaid, "advance_terms": advance_terms,
                    "legacy_stage": legacy_stage, "money_split": money_split,
                    # 7단계를 막고 있는 배송비 일(빈 값 = 없음) — 단계 카드가 그대로 보여 준다.
                    "freight_todo": freight_todo}
    return result


def _freight_todo(s, rfq, order) -> str:
    """운송을 우리가 맡은 딜에서 7단계 완료 전에 남은 배송비 일. 없으면 "".

    대상: rfqs.freight_info.payer 가 rebill(우리가 내고 청구)·included(값에 포함). 비었거나
    buyer(고객 운송) 면 따지지 않는다 — 옛 딜은 그대로다.
    이 오더의 선적(order_id 가 이 오더이거나 비어 있는 줄) 중 '쓴다'로 고른 견적마다
    실제 비용이 Finance 에 올라 있고(payable) 청구서 파일이 붙어 있어야 끝난다."""
    payer = ((getattr(rfq, "freight_info", None) or {}).get("payer") or "")
    if payer not in ("rebill", "included"):
        return ""
    from sqlalchemy.orm import defer
    rows = [r for r in (s.query(FreightQuote).options(defer(FreightQuote.data))
                        .filter(FreightQuote.rfq_id == rfq.id).all())
            if r.awarded and (not r.order_id or r.order_id == order.id)]
    if not rows:
        return "Choose the freight quote you used"
    pids = [r.payable_id for r in rows if r.payable_id]
    have = {p for (p,) in s.query(FinancePayable.id).filter(FinancePayable.id.in_(pids)).all()} if pids else set()
    if any(r.payable_id not in have for r in rows):
        return "Register the freight bill in Finance"
    if any(not r.filename for r in rows):
        return "Upload the freight bill file"
    return ""


# 결제조건 문구에서 '선금' 을 알아본다 — 견적·고객 P/O 의 Payment Terms 칸(자유 입력).
_ADVANCE_RE = re.compile(
    r"(in advance|advance payment|advanced payment|prepay|pre-pay|prepaid|"
    r"CIA|CWO|cash with order|선금|선입금|선지급|선결제)", re.I)


def _deal_done(s, rfq, order) -> dict:
    """`_deal_progress` 와 같은 계산에서 나온 단계별 완료 목록과 선입금 표시.

    {"done": [완료 단계 번호…], "prepaid": 돈 단계가 7·8 보다 먼저 끝났나,
     "advance_terms": 결제조건이 선금인가, "legacy_stage": 옛 규칙의 단계 번호}
    stage(딜의 자리)는 순서대로 끝낸 마지막 단계라 done 의 앞부분과 같고, 선입금 딜에서만
    그 뒤로 9~11 이 건너뛰어 붙는다.
    """
    if rfq is None:
        return {"done": [1], "prepaid": False, "advance_terms": False, "legacy_stage": 1}
    _deal_progress(s, rfq, order)
    key = (rfq.id, order.id if order is not None else 0)
    return s._deal_done_cache[key]


def _pipeline_focus(s, rfq) -> dict:
    """딜의 자리(단계)와 그 자리를 정한 오더 — 보드·단계 칩·다음 액션이 모두 이것을 따른다.

    고객 P/O 가 여러 건인 딜(같은 선박에 견적 여러 장, P/O 가 나눠 옴):
      · 아직 안 끝난 오더가 있으면 그중 **가장 뒤처진** 오더의 단계 — 새로 온 P/O 가 앞서 끝난
        오더 뒤에 숨지 않게(예전엔 최고 단계라 P/O 하나만 수금 끝나도 딜이 Done 으로 갔다).
      · 오더가 모두 끝났는데 견적 줄 원장에 아직 열린 줄이 있으면 **4단계(Quote Sent)** —
        고객이 나머지를 발주할 수 있는 딜이라 팔로업 대상으로 Quote 칸에 남긴다(2026-12-04
        사용자 결정). 열린 줄을 Lost 로 정리하거나 견적이 만료되면 Done 으로 간다.
      · 종결(실주) 딜은 되돌리지 않는다.

    돌려주는 값: {"stage", "order"(대표 오더 또는 None), "orders_total", "orders_done",
    "reopened"(오더는 끝났고 열린 견적 때문에 4단계로 선 딜), "open_quote_lines",
    "open_quote_amount"({통화: 금액})}"""
    final = len(INTERNAL_STEPS)
    out = {"stage": 1, "order": None, "orders_total": 0, "orders_done": 0,
           "reopened": False, "open_quote_lines": 0, "open_quote_amount": {}}
    if rfq is None:
        return out
    cache = getattr(s, "_pipeline_focus_cache", None)
    if cache is None:
        cache = s._pipeline_focus_cache = {}
    if rfq.id in cache:
        return cache[rfq.id]
    orders = _orders_for_rfq(s, rfq.id)
    if not orders:
        out["stage"] = _deal_progress(s, rfq, None)[0]
        cache[rfq.id] = out
        return out
    staged = [(_deal_progress(s, rfq, o)[0], o) for o in orders]
    out["orders_total"] = len(staged)
    out["orders_done"] = sum(1 for st, _ in staged if st >= final)
    pending = [(st, o) for st, o in staged if st < final]
    if pending:
        # 가장 뒤처진 오더. 같은 단계면 나중에 온 오더(새 P/O 가 화면의 대표가 되게).
        st, o = min(pending, key=lambda x: (x[0], -(x[1].id or 0)))
        out.update(stage=st, order=o)
    else:
        out.update(stage=final, order=staged[-1][1])
        if _enum_val(rfq.status) != RFQStatus.LOST.value:
            led = quote_line_ledger(s, rfq)
            out["open_quote_lines"] = led["open_lines"]
            out["open_quote_amount"] = led["open_amount"]
            if led["open_lines"]:
                out.update(stage=4, reopened=True)
    cache[rfq.id] = out
    return out


def _pipeline_stage(s, rfq_id: int) -> int:
    """RFQ 1건의 내부 진행 단계(1~10). `_deal_progress` 위임(단일 소스).
    고객 P/O 가 여러 건이면 `_pipeline_focus` 규칙(가장 뒤처진 미완료 오더, 다 끝났는데
    열린 견적 줄이 남으면 4단계)."""
    rfq = s.query(RFQ).filter_by(id=rfq_id).first()
    if rfq is None:
        return 1
    return _pipeline_focus(s, rfq)["stage"]


def _kst_iso(dt) -> str:
    """UTC datetime → KST 'YYYY-MM-DDTHH:MM' (datetime-local 입력과 호환)."""
    if not dt:
        return ""
    return (dt + timedelta(hours=9)).strftime("%Y-%m-%dT%H:%M")


def log_stage_note(s, rfq_id: int, text: str, pic: str = "",
                   stage: int | None = None, system: str = "",
                   when: str | None = None) -> None:
    """딜의 활동기록(stage_notes)에 시스템이 한 줄 남긴다.

    사람이 손으로 적는 기록과 같은 자리·같은 모양으로 남긴다 — 활동 로그를 읽는 사람은
    "누가 언제 무엇을 했나"를 한 줄기로 보고 싶지, 사건 종류마다 다른 화면을 뒤지고
    싶지 않다. system 은 그 줄을 누가 만들었는지(close/reopen/claim …)를 적어 두는
    표식이다 — 화면이 같은 사건을 두 번 그리지 않게 알아볼 수 있어야 한다.

    stage 를 비우면 그 딜이 지금 서 있는 단계에 붙인다(사건이 일어난 자리).
    기록에 실패해도 본 작업은 되돌리지 않는다 — 자국이 남지 않는 것이 저장이 안 되는
    것보다 낫다. 커밋은 부르는 쪽의 몫이다.
    """
    if not rfq_id or not (text or "").strip():
        return
    try:
        rfq = s.query(RFQ).filter_by(id=rfq_id).first()
        if not rfq:
            return
        key = str(stage or _pipeline_stage(s, rfq_id))
        notes = dict(getattr(rfq, "stage_notes", None) or {})
        log = list(notes.get(key, []))
        now = _kst_iso(datetime.utcnow())
        # when = 사건 일시(사용자가 입력), at = 기록한 시각. 활동 로그는 datetime 으로 줄 세운다.
        log.append({"text": text, "datetime": (when or "").strip() or now,
                    "party": "", "person": "",
                    "channel": "", "direction": "", "star": False, "pic": pic,
                    "at": now, "system": system})
        notes[key] = log
        rfq.stage_notes = notes   # JSON 컬럼은 새 dict 재할당이 필요
    except Exception:
        pass


def _fmt_received(iso: str) -> str:
    """'YYYY-MM-DDTHH:MM' → 'yy-mm-dd HH:MM' (목록 표시용). 빈값이면 ''."""
    if not iso or len(iso) < 16:
        return ""
    return f"{iso[2:10]} {iso[11:16]}"


def _first_rfq_iso(rfq) -> str:
    """RFQ 최초 수신 일시(iso 'YYYY-MM-DDTHH:MM') — 수동 received_at 우선, 없으면 생성시각.
    모든 단계 목록의 공통 식별 컬럼('First RFQ at')에서 정렬·필터·표시에 쓴다."""
    if not rfq:
        return ""
    return (getattr(rfq, "received_at", None) or "") or _kst_iso(rfq.created_at)


def _project_prefix(rfq) -> str:
    """프로젝트 번호 머리글자 — Service(서비스) = S, 그 외(부품공급 등) = P."""
    return "S" if _enum_val(rfq.work_type) == WorkType.SERVICE.value else "P"


def _code_seq(code: str | None) -> int:
    """'P-057' → 57. 꼴이 어긋나면 0."""
    try:
        return int((code or "").split("-", 1)[1])
    except (IndexError, ValueError):
        return 0


def _project_codes_plan(rows) -> dict[int, str]:
    """번호가 아직 없는 딜에 매길 몸통 {rfq_id: 'P-058'} — 타입별 마지막 번호 다음부터,
    수신시각 순(동률은 id 순). 이미 매긴 번호는 건드리지 않는다. 첫 시드에서는 저장된
    번호가 하나도 없으므로 예전의 '수신시각 순 산출' 번호와 정확히 같아진다."""
    top: dict[str, int] = {"P": 0, "S": 0}
    for r in rows:
        if r.project_code:
            p = r.project_code[:1]
            top[p] = max(top.get(p, 0), _code_seq(r.project_code))
    pending = sorted((r for r in rows if not r.project_code),
                     key=lambda r: (_first_rfq_iso(r) or "9999-99-99T99:99", r.id))
    plan: dict[int, str] = {}
    for r in pending:
        p = _project_prefix(r)
        top[p] = top.get(p, 0) + 1
        plan[r.id] = f"{p}-{top[p]:03d}"
    return plan


def _seed_project_codes(s) -> int:
    """번호 없는 딜에 고정 번호를 저장한다(커밋은 부르는 쪽). 매긴 건수를 돌려준다."""
    rows = s.query(RFQ).all()
    plan = _project_codes_plan(rows)
    for r in rows:
        if r.id in plan:
            r.project_code = plan[r.id]
    s._proj_no_cache = None
    return len(plan)


def _assign_project_code(s, rfq) -> None:
    """새 딜에 다음 번호를 매긴다 — 타입별 지금까지 가장 큰 번호 + 1.
    지운 딜의 번호는 비워 둔 채 재사용하지 않는다(이미 밖으로 나갔을 수 있다)."""
    if rfq.project_code:
        return
    p = _project_prefix(rfq)
    codes = [c for (c,) in s.query(RFQ.project_code)
             .filter(RFQ.project_code.like(f"{p}-%")).all()]
    rfq.project_code = f"{p}-{max([0, *map(_code_seq, codes)]) + 1:03d}"
    s._proj_no_cache = None


def _project_no_map(s) -> dict[int, str]:
    """프로젝트(=RFQ)별 내부 관리번호 {rfq_id: 'P-001(yymmdd)'}.
      · Parts(부품공급) → P-001(yymmdd), P-002(yymmdd), …
      · Service(서비스) → S-001(yymmdd), S-002(yymmdd), …
    몸통(P-001)은 등록할 때 매겨 RFQ.project_code 에 저장된 고정값이다 — 수신시각을
    고치거나 과거 건을 늦게 등록해도 다른 딜 번호가 밀리지 않는다. 괄호 yymmdd 는
    수신일이라 수신시각을 고치면 따라 바뀐다. 아직 번호가 없는 딜(시드 전)은
    _project_codes_plan 과 같은 규칙으로 임시 산출한다. 세션 안에서는 한 번만 계산한다."""
    cached = getattr(s, "_proj_no_cache", None)
    if cached is not None:
        return cached
    rows = s.query(RFQ).all()
    plan = _project_codes_plan(rows)
    out: dict[int, str] = {}
    for r in rows:
        code = r.project_code or plan.get(r.id, "")
        iso = _first_rfq_iso(r)
        yymmdd = (iso[2:4] + iso[5:7] + iso[8:10]) if len(iso) >= 10 else "000000"
        out[r.id] = f"{code}({yymmdd})"
    try:
        s._proj_no_cache = out
    except Exception:
        pass
    return out


# 종결 사유 코드 → 목록에 붙일 짧은 말. 사유 고르는 화면의 문장(CLOSE_REASONS)은
# 한 칸에 넣기엔 길다("Project delayed or cancelled").
# 종결 사유 코드 → 짧은 이름(활동기록 한 줄·딜 상태 요약용).
# 갈래는 web/lib/api.ts 의 CLOSE_REASONS 와 같아야 한다 — 한쪽만 늘리면 새 갈래로 닫은
# 건이 로그에서 이름 없이 남는다.
_CLOSE_REASON_SHORT = {
    "price": "Lost on price",
    "slow_response": "Slow response",
    "no_quote": "Unable to quote",
    "lead_time": "Lead time too long",
    "direct_deal": "Maker/other vendor took it",
    "schedule": "On hold",
    "superseded": "Re-issued as another project",
    "other": "Other",
}


def _close_reason_short(value: str | None) -> str:
    """종결 사유 저장값("price,direct_deal") → 읽는 이름("Lost on price · Maker/other
    vendor took it"). 한 딜이 여러 갈래로 닫힐 수 있어 저장은 쉼표로 이은 한 칸이다
    (마케팅 활동 유형과 같은 방식). 갈래 하나만 담긴 옛 값도 그대로 통과한다."""
    codes = [c.strip() for c in (value or "").split(",") if c.strip()]
    return " · ".join(_CLOSE_REASON_SHORT.get(c, c) for c in codes)


def _deal_state_map(s) -> dict[int, dict]:
    """딜(RFQ)별 성사 여부 한 줄 요약 — {rfq_id: {"state": ..., "note": ...}}.

    state 는 딜이 어디까지 갔는지다:
      open(문의만) · quoted(견적 보냄) · ordered(수주, 대금 미완) · paid(결제 완료)
      · closed(종결 — 취소/실주)
    note 는 그 상태를 설명하는 꼬리말이다. 종결이면 사유, 결제 완료면 완납일, 아직
    못 받았으면 왜 아직인지(청구 전 / 청구·미수 / 일부수금 / 연체 며칠). 수금 담당이
    적어 둔 메모(AR notes)가 있으면 그게 사유다 — 사람이 쓴 사정이 코드가 매기는
    분류보다 정확하기 때문.

    목록 한 장을 위해 딜마다 _deal_progress 를 돌리면 딜 수만큼 자식 조회가 나간다.
    여기서는 필요한 표만 통째로 읽어 메모리에서 맞춘다(조회 4회)."""
    orders_by_rfq: dict[int, list] = {}
    order_rfq: dict[int, int] = {}
    for o in s.query(Order.id, Order.rfq_id, Order.stage_dates).all():
        if o.rfq_id:
            orders_by_rfq.setdefault(o.rfq_id, []).append(o)
            order_rfq[o.id] = o.rfq_id
    ars_by_order: dict[int, list] = {}
    for a in s.query(ARRecord.order_id, ARRecord.status, ARRecord.due_date,
                     ARRecord.paid_date, ARRecord.notes).all():
        if a.order_id:
            ars_by_order.setdefault(a.order_id, []).append(a)
    quoted_rfqs = {q.rfq_id for q in
                   s.query(Quotation.rfq_id).filter(Quotation.status != QuotationStatus.DRAFT).all()}
    today_str = date.today().isoformat()

    def unpaid_note(ars: list) -> str:
        """아직 못 받은 대금의 사유 — 사람이 적어 둔 메모가 있으면 그것을 먼저."""
        memo = next((a.notes for a in ars if (a.notes or "").strip()), "")
        if memo:
            return " ".join(memo.split())[:60]
        if not ars:
            return "Not invoiced yet"
        overdue = [a for a in ars if a.due_date and a.due_date < today_str
                   and _enum_val(a.status) != "완납"]
        if overdue:
            oldest = min(a.due_date for a in overdue)
            days = (date.fromisoformat(today_str) - date.fromisoformat(oldest)).days
            return f"Overdue {days}d (due {oldest})"
        if any(_enum_val(a.status) == "일부수금" for a in ars):
            return "Partly collected"
        due = min((a.due_date for a in ars if a.due_date), default="")
        return f"Invoiced, due {due}" if due else "Invoiced, unpaid"

    out: dict[int, dict] = {}
    for r in s.query(RFQ.id, RFQ.status, RFQ.close_reason, RFQ.close_reason_note).all():
        # 종결(실주/취소)은 어디까지 갔든 그것이 결말이다 — 사유를 그대로 세운다.
        if _enum_val(r.status) == RFQStatus.LOST.value:
            note = (r.close_reason_note or "").strip() or _close_reason_short(r.close_reason)
            out[r.id] = {"state": "closed", "note": " ".join(note.split())[:60]}
            continue
        orders = orders_by_rfq.get(r.id) or []
        if not orders:
            out[r.id] = {"state": "quoted" if r.id in quoted_rfqs else "open", "note": ""}
            continue
        ars = [a for o in orders for a in ars_by_order.get(o.id, [])]
        # 결제 완료 = 수금 레코드가 모두 완납이거나, 10단계(대금 결제 완료)를 손으로 표시한 것.
        # 오더가 여럿이면 전부 끝나야 이 딜이 끝난 것이다.
        marked_paid = all((o.stage_dates or {}).get("10") for o in orders)
        all_paid = bool(ars) and all(_enum_val(a.status) == "완납" for a in ars)
        if all_paid or marked_paid:
            when = max((a.paid_date or "" for a in ars), default="")
            out[r.id] = {"state": "paid", "note": when}
        else:
            out[r.id] = {"state": "ordered", "note": unpaid_note(ars)}
    return out


def vendor_usage_counts(s) -> dict[int, int]:
    """벤더별 거래 빈도 {vendor_id: 건수} — 보낸 Vendor RFQ + 발행한 Vendor P/O 합계.
    실제로 자주 거래하는 벤더를 드롭다운 위쪽에 모아 주는 데 쓴다(이름순 목록에서
    매번 스크롤해 찾지 않도록). 집계라 벤더 마스터 조회에서 한 번만 계산한다."""
    counts: dict[int, int] = {}
    for model in (VendorRFQ, PurchaseOrder):
        rows = (s.query(model.vendor_id, func.count(model.id))
                .filter(model.vendor_id.isnot(None))
                .group_by(model.vendor_id).all())
        for vid, n in rows:
            counts[vid] = counts.get(vid, 0) + int(n or 0)
    return counts


def vendor_options(s) -> list[dict]:
    """드롭다운용 벤더 마스터 — 이름순 + 거래 빈도(uses). 정렬(자주 거래 우선)은
    uses 를 보고 화면(VendorSelect)에서 그룹으로 나눠 처리한다."""
    uses = vendor_usage_counts(s)
    # contact/phone/address 는 발주서(6단계) "Supplier information" 칸을 채운다 —
    # 벤더 마스터가 원본이라 화면은 그 값을 읽기전용으로 비추기만 한다.
    return [{"id": v.id, "name": v.name, "email": v.email or "",
             "contact": v.contact or "",
             "phone": v.contact_phone or "",
             "address": v.address or "",
             # 다중값(첫 값=대표) — 발주서 Supplier 칸의 Tel·Email·Address 를 이 중에서 고른다.
             "emails": _multi_out(getattr(v, "emails", None), v.email),
             "phones": _multi_out(getattr(v, "phones", None), v.contact_phone),
             "addresses": _multi_out(getattr(v, "addresses", None), v.address),
             "logo": getattr(v, "logo", None) or "",
             # 메이커 직거래로 심어진 줄이면 그 메이커 id — 목록에서 왜 제조사 이름이
             # 거래선 자리에 서 있는지 화면이 한 마디로 밝힐 수 있게 함께 내린다.
             "maker_id": getattr(v, "maker_id", None),
             "uses": uses.get(v.id, 0)}
            for v in s.query(Vendor).order_by(Vendor.name).all()]


def customer_usage_counts(s) -> dict[int, int]:
    """고객사별 거래 빈도 {customer_id: 건수} — 받은 RFQ + 받은 고객 P/O 합계.
    벤더와 같은 이유다: 고객 레코드가 담당자 단위라 목록이 길고, 실제로 일이 오가는
    곳은 몇 곳뿐이라 이름순만으로는 매번 스크롤해 찾아야 한다."""
    counts: dict[int, int] = {}
    for model in (RFQ, Order):
        rows = (s.query(model.customer_id, func.count(model.id))
                .filter(model.customer_id.isnot(None))
                .group_by(model.customer_id).all())
        for cid, n in rows:
            counts[cid] = counts.get(cid, 0) + int(n or 0)
    return counts


# 담당자 등급 — 이 사람과 우리 사이에 무엇이 오갔는가. 위에서부터 먼저 잡힌다.
#   X  닿지 않는 사람        — 등록된 주소가 전부 반송됐다. 등급을 매길 일이 아니라
#                              주소를 고치거나 줄을 지워야 할 건이다.
#   S  거래까지 간 사람      — 고객 P/O 를 준 적이 있다
#   A  문의를 준 사람        — RFQ 가 들어왔다(견적은 대개 그에 딸려 나간다)
#   B  답장은 준 사람        — 문의는 아니지만 사람이 쓴 회신이 왔다
#   C  아직 답이 없는 사람   — 보내기만 했고 사람의 답은 돌아온 것이 없다
CUSTOMER_GRADES = ("X", "S", "A", "B", "C")

# 회신으로 치는 답장 종류 — 사람이 읽고 쓴 답만 센다.
#   no_reply   답이 없는 것
#   invalid    죽은 주소가 되돌아온 것
#   auto_reply 부재중 자동응답 — 서버가 보낸 것이라 사실상 답이 아니다
# 셋 다 회신이 아니라서 C 로 떨어진다.
_REPLIED_STATUSES = ("inquiry", "later")


def customer_grades(s) -> dict[int, str]:
    """담당자(고객 레코드)별 등급 {customer_id: "S"|"A"|"B"|"C"}.

    등급은 사람에게 매긴다 — 이 명부는 레코드 1건 = 담당자 1명이고, 같은 회사라도
    문의를 주는 사람과 한 번도 답이 없는 사람이 따로 있기 때문이다.

    A 를 "문의"로 잡고 견적 발행 여부는 따지지 않는다. 문의가 들어왔는데 우리가 아직
    견적을 못 낸 건은 그 사람 탓이 아니고, 그렇다고 B(답장만 준 사람)로 내리면 실제
    문의를 준 사람이 홍보 메일에 한 줄 답한 사람보다 아래에 서게 된다.
    """
    def ids(model, *filters):
        q = s.query(model.customer_id).filter(model.customer_id.isnot(None), *filters)
        return {cid for (cid,) in q.distinct().all()}

    ordered = ids(Order)
    inquired = ids(RFQ)
    replied = ids(MarketingActivity,
                  MarketingActivity.reply_status.in_(_REPLIED_STATUSES))

    out: dict[int, str] = {}
    for c in s.query(Customer).all():
        out[c.id] = ("X" if customer_unreachable(c)
                     else "S" if c.id in ordered
                     else "A" if c.id in inquired
                     else "B" if c.id in replied
                     else "C")
    return out


def customer_unreachable(c) -> bool:
    """이 담당자에게 더는 메일이 닿지 않는가 — 등록된 주소가 **전부** 반송됐는가.

    하나라도 성한 주소가 남아 있으면 닿는다. 주소를 둘 이상 적어 둔 사람이 그중 하나만
    반송됐다고 '지울 대상'이 되면, 실제로는 연락이 되는 사람을 명부에서 밀어내게 된다.

    반송 표시(bad_emails)는 주소를 지우지 않고 따로 쌓아 둔 것이라, 주소를 고쳐
    emails 에서 빼면 교집합이 비어 이 판정도 저절로 풀린다.
    """
    def norm(v) -> str:
        return str(v or "").strip().lower()

    mails = {norm(m) for m in (getattr(c, "emails", None) or []) if norm(m)}
    if not mails:
        # 주소가 아예 없으면 '반송된 것'이 아니라 '적어 둔 것이 없는' 상태다.
        return False
    bad = {norm(b) for b in (getattr(c, "bad_emails", None) or []) if norm(b)}
    return mails.issubset(bad)


def customer_options(s) -> list[dict]:
    """드롭다운용 고객 마스터 — 이름순 + 거래 빈도(uses) + 등급 + 반송 표시.

    정렬(자주 거래 우선)은 uses 를 보고 화면(CustomerSelect)에서 그룹으로 나눠 처리한다.
    등급·반송은 고르기 전에 보여야 쓸모가 있다 — 반송된 주소인 줄 모르고 골라 담았다가
    수신자 목록에서야 알게 되면, 그때는 이미 지우고 다시 고르는 일이 된다.
    """
    uses = customer_usage_counts(s)
    grades = customer_grades(s)
    out = []
    for c in s.query(Customer).order_by(Customer.name).all():
        bad = [str(x).strip() for x in (getattr(c, "bad_emails", None) or []) if str(x).strip()]
        grade = grades.get(c.id, "C")
        out.append({"id": c.id, "name": c.name, "contact": c.contact or "",
                    # 대표 이메일 — 이름이 같은 담당자 레코드를 고를 때 가려 보는 값.
                    "email": c.email or "",
                    "logo": getattr(c, "logo", None) or "",
                    "uses": uses.get(c.id, 0),
                    "grade": grade,
                    # 일부 주소만 반송된 경우의 꼬리표. 전부 죽은 건(X)은 등급이 이미
                    # 그 말을 하므로 같은 말을 두 번 붙이지 않는다.
                    "bounced": bool(bad) and grade != "X"})
    return out


# ── 재요청 RFQ ───────────────────────────────────────────────────────────────
# 견적을 내고 멈춘 딜에 같은 배·같은 품목의 RFQ 가 다시 온다(수량만 바뀌는 식). 딜은 그대로
# 두고 RFQ 만 하나 더 쌓는다. 벤더 RFQ·견적이 몇 번째 RFQ 것인지는 따로 적지 않고 **날짜**로
# 가린다 — 늦게 등록하거나 날짜를 고쳐도 저절로 제자리를 찾는다.
def rfq_round_no(rfq) -> int:
    """지금 RFQ 가 몇 번째인가(1 = 재요청 없음)."""
    return len(getattr(rfq, "past_rounds", None) or []) + 1


def rfq_round_at(rfq) -> str:
    """지금 RFQ 의 수신 일시 — 재요청이 없으면 첫 RFQ 의 것."""
    return ((getattr(rfq, "round_at", None) or "") if rfq_round_no(rfq) > 1 else "") or _first_rfq_iso(rfq)


def rfq_round_starts(rfq) -> list[str]:
    """RFQ #1·#2… 의 수신 일시."""
    past = getattr(rfq, "past_rounds", None) or []
    return [str(p.get("received_at") or "") for p in past] + [rfq_round_at(rfq)]


def round_of(rfq, when: str) -> int:
    """그 일시의 문서가 몇 번째 RFQ 것인가. 시각을 모르는 날짜(T00:00)는 날짜끼리 견준다."""
    starts = rfq_round_starts(rfq)
    w = str(when or "")
    day_only = len(w) == 10 or w.endswith("T00:00")
    no = 1
    for i, st in enumerate(starts[1:], start=2):
        if st and (w[:10] >= st[:10] if day_only else w[:16] >= st[:16]):
            no = i
    return no


def quote_sent_iso(q) -> str:
    """고객 견적의 일시 — 보낸 일시, 아직이면 문서 일자·생성 시각."""
    return ((getattr(q, "sent_at", None) or "").strip() or _date_iso(q.sent_date)
            or _kst_iso(q.created_at) or _date_iso(q.date))


def vquote_round(rfq, q, vrfq=None) -> int:
    """벤더 견적의 RFQ 회차 — 옛 벤더 RFQ 에 걸어 등록했어도 새 RFQ 뒤에 받았으면 새 회차다."""
    n = round_of(rfq, _vquote_recv_iso(q))
    return max(n, round_of(rfq, _vrfq_sent_iso(vrfq))) if vrfq is not None else n


def live_round_docs(rfq, docs, when) -> list:
    """금액 집계에 쓸 문서 — 문서가 있는 가장 최근 RFQ 의 것만.

    재견적은 앞 견적을 **갈음**한다. 예전 합산 규칙(견적이 여러 장이면 서로 다른 품목)을
    그대로 쓰면 같은 품목의 옛 견적과 새 견적이 더해져 매출이 두 배로 찍힌다."""
    docs = list(docs or [])
    if rfq_round_no(rfq) == 1 or not docs:
        return docs
    no = {id(d): when(d) for d in docs}
    top = max(no.values())
    return [d for d in docs if no[id(d)] == top]


def live_vquotes(rfq, vqs, vrfqs) -> list:
    by_id = {v.id: v for v in vrfqs or []}
    return live_round_docs(rfq, vqs, lambda q: vquote_round(rfq, q, by_id.get(q.vendor_rfq_id)))


def live_quotations(rfq, qtns) -> list:
    return live_round_docs(rfq, qtns, lambda q: round_of(rfq, quote_sent_iso(q)))


# ── 견적 줄 원장 ──────────────────────────────────────────────────────────────
# 한 딜(같은 선박)에 견적이 여러 장이고 고객 P/O 가 그중 일부 줄만 골라 올 때, "어느 견적의
# 어느 줄이 발주됐고 무엇이 아직 열려 있나"를 줄 단위로 센다. 저장하지 않고 조회 때 계산한다
# (오더 품목 줄의 lid 가 근거) — 사람이 남기는 것은 "놓쳤다(lost)"/"다시 열기(open)" 표식뿐이고
# 그건 quotations.line_status 에 줄 열쇠별로 둔다.
QUOTE_LINE_STATES = ("open", "ordered", "lost", "expired", "draft")


def _norm_key_text(v) -> str:
    return "".join(ch for ch in str(v or "").upper() if ch.isalnum())


def quote_line_key(it: dict) -> str:
    """견적 줄의 열쇠 — 라인 ID 가 있으면 그것, 없으면 품번+품명(영숫자만)."""
    lid = line_id_of(it)
    if lid:
        return lid
    return f"pn:{_norm_key_text(it.get('part_no'))}|{_norm_key_text(it.get('description'))}"


def _counted_quote_rows(items) -> list[dict]:
    """원장에 세는 견적 줄 — 옵션 제목·문서 제외·고르지 않은 대안(alt_off)·내용 없는 줄은 뺀다."""
    out = []
    for it in items or []:
        if not isinstance(it, dict) or is_option_row(it) or it.get("excluded") or it.get("alt_off"):
            continue
        if not (str(it.get("part_no") or "").strip() or str(it.get("description") or "").strip()):
            continue
        out.append(it)
    return out


def ordered_line_index(orders) -> dict[str, list[dict]]:
    """오더 품목 줄 → {줄 열쇠: [{order_id, po_no, src_qtn_id}]}. 제외 줄·옵션 제목은 뺀다."""
    idx: dict[str, list[dict]] = {}
    for o in orders or []:
        for it in o.items or []:
            if not isinstance(it, dict) or is_option_row(it) or it.get("excluded"):
                continue
            if not (str(it.get("part_no") or "").strip() or str(it.get("description") or "").strip()):
                continue
            ref = {"order_id": o.id, "po_no": o.po_no or f"#{o.id}",
                   "src_qtn_id": it.get("src_qtn_id") or o.quotation_id}
            keys = {quote_line_key(it)}
            # lid 가 붙은 줄도 품번 열쇠로 한 번 더 걸어 둔다 — 견적 쪽 줄에 lid 가 없을 때.
            if line_id_of(it):
                keys.add(f"pn:{_norm_key_text(it.get('part_no'))}|{_norm_key_text(it.get('description'))}")
            for k in keys:
                arr = idx.setdefault(k, [])
                if not any(r["order_id"] == o.id for r in arr):
                    arr.append(ref)
    return idx


def quote_line_ledger(s, rfq, today: str | None = None) -> dict:
    """딜의 고객 견적 줄 원장.

    줄 상태: ordered(이 딜의 어느 오더에든 같은 줄이 있음) > lost/open(사람이 남긴 표식) >
    expired(유효기간 지남) > open. 견적 자체가 초안이면 draft, 견적을 실주/만료로 닫았으면
    그 상태를 줄에 내린다(발주된 줄은 예외). 같은 줄(lid)이 다른 견적에서 발주됐어도 ordered
    — 딜의 그 품목 수요는 채워졌다.

    돌려주는 값: {"quotes": [{id, qtn_no, status, label, valid_until, currency, counts,
    open_amount, lines: [...]}], "open_lines", "open_amount": {통화: 금액}}"""
    from db.models import Quotation as _Q   # 순환 import 회피
    today = today or date.today().isoformat()
    qtns = s.query(_Q).filter_by(rfq_id=rfq.id).order_by(_Q.id.asc()).all()
    live = live_quotations(rfq, qtns)
    orders = _orders_for_rfq(s, rfq.id)
    oidx = ordered_line_index(orders)
    out_quotes = []
    open_total: dict[str, float] = {}
    open_lines = 0
    for q in live:
        qstat = _enum_val(q.status) if q.status else ""
        marks = dict(getattr(q, "line_status", None) or {})
        valid = (q.valid_until or "").strip()
        expired_q = bool(valid) and valid < today
        cur = q.currency or "USD"
        lines = []
        counts = {k: 0 for k in QUOTE_LINE_STATES}
        open_amt = 0.0
        for it in _counted_quote_rows(q.items):
            key = quote_line_key(it)
            refs = oidx.get(key) or []
            mark = marks.get(key) or {}
            if refs:
                st = "ordered"
            elif qstat == QuotationStatus.DRAFT.value:
                st = "draft"
            elif mark.get("status") in ("lost", "open"):
                st = mark["status"]
            elif qstat == QuotationStatus.LOST.value:
                st = "lost"
            elif qstat == QuotationStatus.EXPIRED.value or expired_q:
                st = "expired"
            else:
                st = "open"
            try:
                amt = float(it.get("amount") if it.get("amount") is not None
                            else float(it.get("qty") or 0) * float(it.get("unit_price") or 0))
            except (TypeError, ValueError):
                amt = 0.0
            counts[st] += 1
            if st == "open":
                open_amt += amt
            lines.append({
                "key": key, "lid": line_id_of(it), "part_no": it.get("part_no") or "",
                "description": it.get("description") or "", "qty": it.get("qty"),
                "unit": it.get("unit") or "", "amount": round(amt, 2), "status": st,
                "orders": [{"order_id": r["order_id"], "po_no": r["po_no"],
                            "other_quote": bool(r.get("src_qtn_id")) and r["src_qtn_id"] != q.id}
                           for r in refs],
                "note": mark.get("note") or "", "marked_at": mark.get("at") or "",
            })
        total = len(lines)
        if qstat == QuotationStatus.DRAFT.value:
            label = "Draft"
        elif total and counts["ordered"] == total:
            label = "Won"
        elif counts["ordered"]:
            label = "Partially won"
        elif counts["open"]:
            label = "Open"
        elif counts["expired"] and not counts["lost"]:
            label = "Expired"
        elif total:
            label = "Lost"
        else:
            label = "Open"
        open_lines += counts["open"]
        if open_amt:
            open_total[cur] = round(open_total.get(cur, 0.0) + open_amt, 2)
        out_quotes.append({
            "id": q.id, "qtn_no": q.qtn_no or "", "status": qstat, "label": label,
            "valid_until": valid, "expired": expired_q, "currency": cur,
            "sent_at": quote_sent_iso(q), "counts": {**counts, "total": total},
            "open_amount": round(open_amt, 2), "lines": lines,
        })
    return {"quotes": out_quotes, "open_lines": open_lines, "open_amount": open_total,
            "orders": [{"id": o.id, "po_no": o.po_no or f"#{o.id}"} for o in orders]}


def stamp_order_line_ids(s, rfq, order_items: list, qtn_ids) -> dict:
    """고객 P/O 품목 줄 중 lid 가 없는 줄에 딜의 lid 를 붙인다(제자리 수정).

    후보는 그 P/O 가 가져온 견적(들)에 있던 줄로 좁힌다 — 열다섯 줄 견적에서 네 줄이 발주됐다면
    답은 그 열다섯 줄 안에 있다. 견적을 모르면 딜의 모든 줄이 후보."""
    if not rfq or not (rfq.items or []):
        return {"matches": [], "unmatched": []}
    from db.models import Quotation as _Q
    ids = [int(x) for x in (qtn_ids or []) if x]
    scope: list[str] = []
    if ids:
        for q in s.query(_Q).filter(_Q.id.in_(ids)).all():
            scope += [line_id_of(it) for it in (q.items or []) if isinstance(it, dict) and line_id_of(it)]
    return stamp_doc_line_ids(rfq.items, order_items, scope or None)


def round_rfq_ref(rfq, when: str) -> str:
    """그 일시에 낸 문서가 답하는 고객 RFQ No. — 옛 견적을 다시 열어도 새 번호로 바뀌지 않게."""
    past = getattr(rfq, "past_rounds", None) or []
    no = round_of(rfq, when)
    if no <= len(past):
        return past[no - 1].get("customer_rfq_no") or ""
    return getattr(rfq, "customer_rfq_no", None) or ""


def _vrfq_sent_iso(v) -> str:
    """Vendor RFQ 발신 일시(iso) — 수동 입력(sent_at) 우선, 없으면 생성 시각."""
    return (getattr(v, "sent_at", None) or "") or _kst_iso(v.created_at)


def _vquote_recv_iso(q) -> str:
    """Vendor Quote 수신 일시(iso) — 수동 입력(received_at) 우선, 없으면 수신일, 없으면 생성 시각."""
    return ((getattr(q, "received_at", None) or "").strip()
            or _date_iso(getattr(q, "received_date", None))
            or _kst_iso(q.created_at))


def _date_iso(d: str | None) -> str:
    """'YYYY-MM-DD' 문자열 → 'YYYY-MM-DDT00:00' (시각 정보가 없는 단계용)."""
    if not d:
        return ""
    d = d.strip()
    return f"{d}T00:00" if len(d) == 10 else ""


def _stage_auto_times(s, rfq, order) -> dict[str, str]:
    """내부 12단계 중, 근거 레코드가 존재하는 단계의 완료 일시. `_deal_progress` 위임."""
    return _deal_progress(s, rfq, order)[1]


def _status_label(stage: int, work_type=None) -> str:
    steps = steps_for(work_type)
    return f"{stage}/{len(steps)} {steps[stage - 1]}"


# ── 다음 액션(Next action) 도출 — stage 단일 소스 기반(P3) ────────────────────
# 정체(stalled) 기준: 마지막 활동 이후 경과일. warn=7일↑, urgent=14일↑.
STALL_WARN_DAYS = 7
STALL_URGENT_DAYS = 14


def _last_activity_iso(stage_dates, stage_auto, stage_notes, extra_times=()) -> str:
    """거래의 마지막 활동 일시(iso 문자열) — 단계 완료 일시(수동/자동)와 단계 노트 중 최신.
    'YYYY-MM-DDTHH:MM' 포맷이 일관되어 문자열 비교(max)로 최신을 구한다. 없으면 ''.

    extra_times: 단계 일시에 잡히지 않는 반복 이벤트의 일시(추가 RFQ 발송·추가 견적 수신 등).
    단계 일시는 그 단계에 '처음 도달한' 시각(2·3단계는 min)이라, 같은 단계에서 벤더를 더
    추가해 보낸 건은 남지 않는다. 그것까지 활동으로 세어야 경과일이 실제 대응을 반영한다."""
    times: list[str] = [t for t in (extra_times or ()) if t]
    for d in (stage_dates or {}, stage_auto or {}):
        times.extend(v for v in d.values() if v)
    for notes in (stage_notes or {}).values():
        for n in notes or []:
            v = ((n.get("datetime") or n.get("at") or "") if isinstance(n, dict) else "")
            if v:
                times.append(v)
    return max(times) if times else ""


def _days_since_iso(iso: str, today_iso: str) -> int | None:
    """iso('YYYY-MM-DD…')와 오늘('YYYY-MM-DD') 사이 경과 일수(≥0). 파싱 불가면 None."""
    d, t = (iso or "")[:10], (today_iso or "")[:10]
    if len(d) < 10 or len(t) < 10:
        return None
    try:
        return max(0, (date.fromisoformat(t) - date.fromisoformat(d)).days)
    except Exception:
        return None


def _next_action(stage: int, steps: list[str], *, lost: bool = False,
                 stalled_days: int | None = None) -> dict:
    """거래의 '다음 액션' 도출 — stage(단일 소스) 기준 + 실주/정체 예외.

    반환 {"text": str, "level": "normal"|"warn"|"urgent"}.
      · 실주 → 종결   · 마지막 단계 → 완료
      · 그 외 → 'Next: N+1. 다음단계명'
      · 현재 단계에서 STALL_WARN_DAYS 이상 정체 시 팔로업 권고(경과일에 따라 warn/urgent)"""
    total = len(steps)
    if lost:
        return {"text": "Closed — lost", "level": "normal"}
    if stage >= total:
        return {"text": "Complete", "level": "normal"}
    if stalled_days is not None and stalled_days >= STALL_WARN_DAYS:
        level = "urgent" if stalled_days >= STALL_URGENT_DAYS else "warn"
        return {"text": f"Follow up · stalled {stalled_days}d", "level": level}
    nxt = steps[stage] if 0 <= stage < total else ""  # steps[stage] = (stage+1)번째 단계명
    return {"text": (f"Next: {stage + 1}. {nxt}" if nxt else "Next step"), "level": "normal"}


# ── Endpoints ─────────────────────────────────────────────────────────────────
@app.get("/health")
def health(db: bool = False):
    """서버가 살아 있는가. DB 확인은 /health?db=1 로 물었을 때만 한다.

    예전에는 여기서 늘 SELECT 1 을 돌려 DB 까지 같이 깨웠다(Neon 콜드 스타트 예방).
    그런데 이 자리는 Render 헬스체크와 외부 keep-alive 핑이 수 분 간격으로 때리는
    자리다. 매번 DB 를 건드리면 Neon 의 유휴 타이머가 영원히 리셋돼 컴퓨트가 한 달
    내내 깨어 있게 된다 — 8월 청구서의 컴퓨트 372 CU-h 는 744 시간 × 0.5 CU, 즉
    사실상 전부가 아무 일도 안 하며 켜져 있던 시간이었다.

    서버가 살아 있는지 판정하는 데 DB 는 필요 없다(DB 가 죽어도 앱은 떠 있어야 하고,
    그래서 아래도 예외를 삼킨다). 그러니 기본은 DB 를 건드리지 않고, DB 까지 보고
    싶을 때만 db=1 을 붙인다. 그러면 컴퓨트는 사람이 실제로 쓰는 시간에만 깨어난다.
    """
    # DB 백엔드 종류만 노출(자격증명 X). sqlite 면 임시 디스크일 수 있어 재배포 시
    # 데이터가 사라질 수 있으므로 persistent=false 로 경고.
    backend = get_engine().url.get_backend_name()
    out = {
        "status": "ok",
        "db": backend,
        "persistent": backend != "sqlite",
        "build": API_BUILD,
    }
    if not db:
        return out          # db_ok 키가 없으면 "확인 안 함"이라는 뜻이다
    # DB 장애가 서버 liveness(=Render health check)를 깨뜨리지 않도록 예외는 삼킨다.
    try:
        s = get_session()
        try:
            s.execute(text("SELECT 1"))
            out["db_ok"] = True
        finally:
            s.close()
    except Exception:
        out["db_ok"] = False
    return out


def _search_href(stage: int, rfq_id: int, order_id: int, is_service: bool) -> str:
    """검색 결과 클릭 시 이동할 화면. 모든 단계 작업이 진행현황(Progress) 프로젝트 팝업으로
    통합되었으므로, rfq_id(우선) 또는 order_id + 단계를 딥링크로 넘겨 해당 단계로 연다."""
    st = stage if stage and stage > 0 else 1
    if rfq_id and rfq_id > 0:
        return f"/progress?rfq={rfq_id}&stage={st}"
    if order_id and order_id > 0:
        return f"/progress?order={order_id}&stage={st}"
    return "/progress"


def _item_view(it: dict) -> dict:
    qty = it.get("qty", 1) or 1
    amount = it.get("amount")
    unit = it.get("unit_price", it.get("price"))
    if unit is None and amount is not None:
        try:
            unit = float(amount) / float(qty or 1)
        except (TypeError, ValueError, ZeroDivisionError):
            unit = None
    return {
        "part_no": it.get("part_no") or "",
        "description": it.get("description") or "",
        "type": it.get("type") or "",
        "serial_no": it.get("serial_no") or "",
        # 제조사 — 저장은 되는데 여기서 빠져 있어 편집기로 돌아오면 늘 빈 칸이었다.
        "maker": it.get("maker") or "",
        # 부품 등급(Genuine/OEM/…) — 제조사와 짝이라 같이 왕복한다.
        "grade": it.get("grade") or "",
        "qty": qty,
        "unit": it.get("unit") or "",
        "unit_price": unit,
        "amount": amount,
        "remark": it.get("remark") or "",
        "lead_time": it.get("lead_time") or "",
        # 입력 단계에서 고른 품목 분류(선택). 편집기에서 다시 보여주기 위해 그대로 실어 보낸다.
        "category_id": it.get("category_id"),
        # 용역이 닿은 계통(선택) — 마찬가지로 왕복시킨다.
        "applied_to": it.get("applied_to"),
        # "문서에서 제외" 표식 — 다시 열었을 때도 제외 상태로 보여야 한다.
        "excluded": bool(it.get("excluded")),
        # 옵션 표시행 표식(row_kind="option") — 빠뜨리면 편집기로 돌아왔을 때 옵션 제목이
        # 빈 품목 한 줄로 풀려 버린다.
        "row_kind": str(it.get("row_kind") or ""),
        # 라인 ID — 편집기가 그대로 되돌려 보내야 이 줄의 이름이 유지된다.
        # 이 값을 왕복시키지 않으면 저장할 때마다 새 이름이 붙어, 벤더 RFQ·견적·채택이
        # 가리키던 줄이 매번 사라진다.
        "lid": str(it.get("lid") or ""),
    }


def _po_item_lines(items, korean: bool) -> str:
    """메일 본문의 품목 목록. 옵션 구분행은 번호를 받지 않고 제목 한 줄로 선다 —
    품목처럼 적으면 수량 0 짜리 빈 줄이 되어 무엇을 주문하는지 흐려진다."""
    qty_label = "수량" if korean else "Qty"
    desc_label = "품명" if korean else "Desc"
    lines = []
    n = 0
    for it in (items or []):
        if str((it or {}).get("row_kind") or "") == "option":
            lines.append(f"  [Option] {it.get('description','')}".rstrip())
            continue
        n += 1
        lines.append(
            f"  {n:>2}. Part No.: {str(it.get('part_no','—')):<20s}"
            f"  {qty_label}: {it.get('qty','—')} {str(it.get('unit','')):<5s}"
            f"  Maker: {it.get('maker','—')}\n"
            f"       {desc_label}: {it.get('description','—')}"
        )
    return "\n".join(lines)


def _vendor_po_email_body(po, vendor, order, vessel, notes: str, lang: str, project_no: str = "",
                          inline_signature: bool = True) -> str:
    """발주서 메일 본문. inline_signature=False 면 서명을 붙이지 않는다 — 발송 화면이 서명을
    별도 입력칸으로 다루고 발송 시 본문 뒤에 다시 합치기 때문(중복 방지).
    notes 도 발송 화면에서는 빈값으로 넘어온다(본문 뒤 Notes 칸으로 일원화)."""
    vendor_name = vendor.name if vendor else "Vendor"
    vessel_str = vessel.name if vessel else "—"
    if lang == "ko":
        body = f"""{vendor_name} 귀중

안녕하세요,
항상 협조해 주셔서 감사드립니다.

아래 선박용 부품에 대한 발주서를 첨부와 같이 송부드립니다.

발주번호 : {po.po_no}
프로젝트 : {project_no or '—'}
선박명   : {vessel_str}
발주일   : {po.date or date.today().isoformat()}

──────────────────────── 품목 리스트 ────────────────────────
{_po_item_lines(po.items, korean=True)}
──────────────────────────────────────────────────────────────

수령 후 아래 사항을 확인·회신해 주시기 바랍니다:
  • 본 발주 수락 여부
  • 확정 납기 (출고 예정일)
  • 품번·수량·단가 상이 여부

"""
        if notes:
            body += f"추가 사항:\n{notes}\n\n"
        body += "영업일 기준 3일 이내 수령 확인 및 회신 부탁드립니다.\n"
        if not inline_signature:
            return body
        body += "\n" + email_signature(default=(
            "감사합니다.\n"
            "K-MARIS Energy & Solutions Co., Ltd.\n"
            "Email: sales@k-maris.com  |  www.k-maris.com\n"
            "Engineering Reliability. Supplying Performance."
        )) + "\n"
        return body

    body = f"""Dear {vendor_name},

Please find attached our official Purchase Order for the following marine spare parts.

PO No.        : {po.po_no}
Project No.   : {project_no or '—'}
Vessel        : {vessel_str}
Order Date    : {po.date or date.today().isoformat()}

──────────────────────── ITEM LIST ────────────────────────
{_po_item_lines(po.items, korean=False)}
────────────────────────────────────────────────────────────

Please confirm the following upon receipt:
  • Acceptance of this Purchase Order
  • Confirmed delivery schedule (ex-works / shipment date)
  • Any discrepancy in part number, quantity, or price

"""
    if notes:
        body += f"Additional Notes:\n{notes}\n\n"
    body += "Kindly acknowledge receipt and confirm within 3 business days.\n"
    if not inline_signature:
        return body
    body += "\n" + email_signature(default=(
        "Best regards,\n"
        "K-MARIS Energy & Solutions Co., Ltd.\n"
        "Email: sales@k-maris.com  |  www.k-maris.com\n"
        "Engineering Reliability. Supplying Performance."
    )) + "\n"
    return body


# ── 라인 ID(lid) — 딜 안에서 품목 줄을 가리키는 불변 이름 ─────────────────────
# 단계를 건너다니는 품목 줄을 무엇으로 알아볼 것인가. 여태는 품번으로 맞춰 보고,
# 품번이 없으면 줄 순서로 붙였다(web/lib/deal.ts makeItemMatcher). 벤더 한 곳에
# 열일곱 줄을 통째로 물어보던 시절에는 그것으로 충분했다 — 문서마다 줄 순서가 같았다.
#
# 벤더별로 줄을 갈라 보내기 시작하면 두 근거가 함께 무너진다. 품번 칸이 비어 있거나
# (품명만 아는 부품), 시리얼이 그 칸에 들어와 있거나("s/n 51680007"), 벤더가 자기
# 품번으로 바꿔 회신하면 품번으로는 못 맞춘다. A에게 3·7·12번만 보냈으면 그 문서의
# 첫 줄은 딜의 3번 줄이라 순서로도 못 맞춘다.
#
# 그래서 1단계에서 줄이 태어날 때 이름을 붙여 주고, 그 이름을 모든 문서가 안고 다니게
# 한다. L01·L02… 로 읽히게 둔 것은 소싱 보드의 행 머리에 그대로 서기 때문이다.
LINE_ID_KEY = "lid"
_LID_RE = re.compile(r"^L(\d+)$")


def line_id_of(it) -> str:
    """품목 줄의 라인 ID. 없으면 빈 문자열(옛 문서·옵션 제목행)."""
    if not isinstance(it, dict):
        return ""
    return str(it.get(LINE_ID_KEY) or "").strip()


LINE_IDS_KEY = "lids"


def line_ids_of(it) -> list[str]:
    """이 줄이 덮는 라인 전부 — 대표(lid)가 맨 앞.

    벤더가 딜의 여러 줄을 한 물건으로 견적하는 일이 있다(complete 제품: 에어혼 본체·히터·
    밸브를 따로 물었는데 '완제품 1대'로 답한 경우). 그 줄은 lid 에 대표 라인을, lids 에
    덮는 라인 전체를 든다. lid 하나로만 읽는 예전 코드는 대표 라인만 보므로 그대로 돈다."""
    lid = line_id_of(it)
    if not lid:
        return []
    out = [lid]
    for v in (it.get(LINE_IDS_KEY) or []) if isinstance(it, dict) else []:
        v = str(v or "").strip()
        if v and v not in out:
            out.append(v)
    return out


def assign_line_ids(items, reserved=None) -> list:
    """품목 줄에 딜 안에서 변하지 않는 라인 ID(lid)를 매긴다(제자리 수정).

    이미 이름이 있는 줄은 그대로 둔다 — 수정 화면이 돌려보낸 줄은 1단계에서 받은 그
    줄이고, 여기서 새 이름을 주면 벤더 RFQ·견적이 가리키던 대상이 소리 없이 사라진다.

    `reserved` 에는 이 딜이 한 번이라도 쓴 이름을 넘긴다(수정 전의 품목 줄). 마지막
    줄을 지우고 새 줄을 더해도 방금 지운 이름이 되살아나지 않게 하려는 것이다 —
    그 이름은 아직 벤더 RFQ 문서 안에 남아 있다.

    옵션 제목행(row_kind="option")에는 붙이지 않는다. 그 줄은 품목이 아니라 아래
    품목들을 묶는 제목이라 살 물건이 없다.
    """
    used = set(reserved or ())
    top = 0
    for lid in used:
        m = _LID_RE.match(str(lid))
        if m:
            top = max(top, int(m.group(1)))
    for it in (items or []):
        lid = line_id_of(it)
        if lid:
            used.add(lid)
            m = _LID_RE.match(lid)
            if m:
                top = max(top, int(m.group(1)))
    for it in (items or []):
        if not isinstance(it, dict):
            continue
        if is_option_row(it):
            it.pop(LINE_ID_KEY, None)
            continue
        if line_id_of(it):
            continue
        top += 1
        lid = f"L{top:02d}"
        while lid in used:
            top += 1
            lid = f"L{top:02d}"
        used.add(lid)
        it[LINE_ID_KEY] = lid
    return items


def deal_line_docs(s, rfq_id: int) -> list:
    """딜의 품목 줄 이름(lid)을 안고 다니는 문서들 — 1단계 RFQ 자신은 뺀다.

    벤더 RFQ·벤더 견적·고객 견적·오더·발주서·PI·CI·PL·세금계산서 자료·미수/미지급.
    어떤 이름이 '아직 쓰이는 이름'인지 판단하고, 이름을 일괄로 바꿀 때 함께 고칠
    대상을 모으는 데 쓴다."""
    vrfqs = s.query(VendorRFQ).filter_by(rfq_id=rfq_id).all()
    vr_ids = [v.id for v in vrfqs]
    vqs = s.query(VendorQuote).filter(VendorQuote.vendor_rfq_id.in_(vr_ids)).all() if vr_ids else []
    qtns = s.query(Quotation).filter_by(rfq_id=rfq_id).all()
    q_ids = [q.id for q in qtns]
    oq = s.query(Order).filter(Order.rfq_id == rfq_id)
    if q_ids:
        oq = s.query(Order).filter((Order.rfq_id == rfq_id) | Order.quotation_id.in_(q_ids))
    orders = oq.all()
    o_ids = [o.id for o in orders]
    pi_cond = ProformaInvoice.rfq_id == rfq_id
    if o_ids:
        pi_cond = pi_cond | ProformaInvoice.order_id.in_(o_ids)
    pis = s.query(ProformaInvoice).filter(pi_cond).all()
    pos = cis = ars = aps = []
    if o_ids:
        pos = s.query(PurchaseOrder).filter(PurchaseOrder.order_id.in_(o_ids)).all()
        cis = s.query(CommercialInvoice).filter(CommercialInvoice.order_id.in_(o_ids)).all()
        ars = s.query(ARRecord).filter(ARRecord.order_id.in_(o_ids)).all()
        aps = s.query(APRecord).filter(APRecord.order_id.in_(o_ids)).all()
    ci_ids = [c.id for c in cis]
    pls = tids = []
    if ci_ids:
        pls = s.query(PackingList).filter(PackingList.ci_id.in_(ci_ids)).all()
        tids = s.query(TaxInvoiceData).filter(TaxInvoiceData.ci_id.in_(ci_ids)).all()
    return [*vrfqs, *vqs, *qtns, *orders, *pos, *pis, *cis, *pls, *tids, *ars, *aps]


def deal_used_line_ids(s, rfq_id: int) -> set[str]:
    """1단계 RFQ 밖에서 아직 쓰이는 줄 이름 — 다른 문서의 품목 줄과 채택 기록."""
    used = {lid for d in deal_line_docs(s, rfq_id)
            for it in (d.items or []) for lid in line_ids_of(it)}
    used |= {a.lid for a in s.query(DealLineAward).filter_by(rfq_id=rfq_id).all() if a.lid}
    return used


def _part_key(v) -> str:
    return str(v or "").strip().upper()


def index_doc_by_line(base_items, doc_items, kits: bool = False) -> dict[str, dict]:
    """문서(벤더 RFQ·벤더 견적 등)의 품목 줄을 딜의 라인(lid)에 붙여 돌려준다.

    lid 가 적힌 줄은 그 이름으로 곧장 잇는다. lid 가 없던 시절의 문서는 예전 규칙
    그대로 — 품번으로, 품번도 없으면 줄 순서로 맞춘다(web/lib/deal.ts 와 같은 규칙).
    옛 딜을 건드리지 않고도 새 딜은 정확해지게 하려는 것이다.

    `kits=True` (소싱 비교·채택용): 벤더가 딜의 한 줄을 여러 부품으로 쪼개 견적하면
    (Complete Crankshaft Assembly → 크랭크샤프트 + 카운터웨이트 12 + 볼트 …) 그 줄들은
    모두 같은 lid 를 단다. 이때는 첫 줄만 보지 않고 한 세트로 합쳐 돌려준다 —
    단가 = Σ(수량×단가) ÷ 딜 줄 수량(_kit_line). 기본값(False)은 예전처럼 첫 줄.

    돌려주는 열쇠는 기준 줄의 lid 이고, 아직 이름이 없는 줄(옛 딜)은 그 자리를 뜻하는
    임시 열쇠 "#1"·"#2"… 를 쓴다. 이름이 없다고 그 줄이 표에서 빠지면, 옛 딜의 소싱
    보드가 통째로 비어 "아무 데도 안 물어봤다"로 읽힌다.
    """
    base = [it for it in (base_items or []) if isinstance(it, dict)]
    # 운임 같은 부대비용 줄은 L번호를 달았어도 품목 값이 아니다(세트로 합산되면 단가가 부푼다).
    doc = [it for it in (doc_items or [])
           if isinstance(it, dict) and not is_option_row(it) and not is_charge_row(it)]
    keys = [line_id_of(b) or f"#{i + 1}" for i, b in enumerate(base)]
    named = {k for k, b in zip(keys, base) if line_id_of(b)}
    out: dict[str, dict] = {}
    taken: set[int] = set()
    sets: dict[str, list] = {}
    for d in doc:
        lid = line_id_of(d)
        if lid and lid in named and lid not in out:
            out[lid] = d
            taken.add(id(d))
            sets[lid] = [d]
        elif kits and lid in sets:
            sets[lid].append(d)
            taken.add(id(d))
    if kits:
        base_of = dict(zip(keys, base))
        for lid, group in sets.items():
            if len(group) > 1:
                out[lid] = _kit_line(base_of.get(lid) or {}, group)
        # 한 줄이 여러 라인을 덮는 완제품(lids) — 대표 라인 밖의 라인은 "그 줄에 포함"으로
        # 잇는다. 값은 0 이고 covered_by 로 대표를 가리킨다. 같은 라인에 따로 이은 줄이
        # 있으면 그쪽이 먼저다(사람이 일부러 따로 받은 값이다).
        for d in doc:
            lids = line_ids_of(d)
            for extra in lids[1:]:
                if extra in named and extra not in out:
                    b = base_of.get(extra) or {}
                    out[extra] = {
                        **d,
                        "description": b.get("description") or d.get("description") or "",
                        "qty": b.get("qty") or d.get("qty"),
                        "unit": b.get("unit") or d.get("unit") or "",
                        "cost_price": 0, "unit_price": 0, "amount": 0,
                        "covered_by": lids[0],
                    }
                    taken.add(id(d))
    rest = [d for d in doc if id(d) not in taken]
    if not rest:
        return out
    buckets: dict[str, list] = {}
    for d in rest:
        k = _part_key(d.get("part_no"))
        if k:
            buckets.setdefault(k, []).append(d)
    keyed = bool(buckets)
    for i, b in enumerate(base):
        key = keys[i]
        if key in out:
            continue
        if keyed:
            k = _part_key(b.get("part_no"))
            lst = buckets.get(k) if k else None
            if lst:
                out[key] = lst.pop(0)
        elif len(rest) == len(doc) and i < len(rest):
            # 줄 순서로 맞추는 것은 문서 전체가 이름 없는 옛 문서일 때만이다(deal.ts 와 같은
            # 규칙). 이름이 섞여 있으면 남은 줄은 사람이 일부러 안 이은 줄이다 — 벤더가
            # 붙인 운임 같은 줄이 순서만으로 첫 품목의 값이 되면 안 된다.
            out[key] = rest[i]
    return out


def doc_line_alts(base_items, doc_items, modes=None) -> dict[str, list[dict]]:
    """벤더가 한 라인에 대안을 여럿 낸 줄 {lid: [대안, ...]}.

    같은 lid 줄이 여럿이면 세트(부품으로 쪼갠 한 물건, _kit_line)이거나 대안(둘 중 하나를
    사는 것)이다. 문서만으로는 가를 수 없어 사람이 비교표에서 고른 값(`modes`)을 따르고,
    고른 적이 없으면 제조사가 갈릴 때 대안으로 본다 — 세트의 부품은 한 제조사 것이다.
    각 대안의 단가는 세트와 같은 기준(줄 금액 ÷ 딜 줄 수량)이라 다른 벤더 칸과 견줄 수 있다."""
    base_of = {line_id_of(b): b for b in (base_items or [])
               if isinstance(b, dict) and line_id_of(b)}
    groups: dict[str, list[dict]] = {}
    for d in doc_items or []:
        if isinstance(d, dict) and not is_option_row(d) and not is_charge_row(d) and line_id_of(d) in base_of:
            groups.setdefault(line_id_of(d), []).append(d)
    out: dict[str, list[dict]] = {}
    for lid, group in groups.items():
        if len(group) < 2:
            continue
        makers = {str(d.get("maker") or "").strip().upper() for d in group} - {""}
        mode = (modes or {}).get(lid) or ("alt" if len(makers) > 1 else "set")
        if mode == "alt":
            out[lid] = [_alt_line(base_of[lid], d) for d in group]
    return out


def _alt_line(base: dict, d: dict) -> dict:
    """대안 한 줄 — 값은 세트 한 벌과 같은 계산, 품번·품명은 벤더가 쓴 그대로."""
    return {
        **_kit_line(base, [d]),
        "part_no": d.get("part_no") or "",
        "description": d.get("description") or "",
        "kit_lines": 0,
        "kit_items": None,
        "quoted_qty": d.get("qty"),
        "quoted_unit": d.get("unit") or "",
        "quoted_price": d.get("cost_price") if d.get("cost_price") is not None else d.get("unit_price"),
    }


def _kit_line(base: dict, group: list[dict]) -> dict:
    """같은 lid 를 단 벤더 견적 줄 여럿을 딜 줄 하나의 값으로 합친다(세트 견적).
    단가 = Σ(줄 수량 × 줄 단가) ÷ 딜 줄 수량. 값이 없는 줄은 합에서 뺀다(전부 없으면 None).
    품번은 비운다 — 여러 부품을 한 번호로 대표할 수 없다. 원래 줄들은 kit_items 에 둔다."""
    def f(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None
    total, priced = 0.0, False
    for d in group:
        price = f(d.get("cost_price"))
        if price is None:
            price = f(d.get("unit_price"))
        if price is None:
            amt = f(d.get("amount"))
            if amt is not None:
                total += amt
                priced = True
            continue
        total += price * (f(d.get("qty")) or 1)
        priced = True
    qty = f(base.get("qty")) or 1
    lead = max((str(d.get("lead_time") or "").strip() for d in group), key=len, default="")
    first = group[0]
    return {
        **first,
        "part_no": "",
        "description": base.get("description") or first.get("description") or "",
        "qty": qty,
        "unit": base.get("unit") or first.get("unit") or "SET",
        "cost_price": round(total / qty, 4) if priced else None,
        "unit_price": None,
        "amount": None,
        "lead_time": lead,
        "kit_lines": len(group),
        "kit_items": group,
    }


# ── 받아 온 문서의 줄에 라인 ID 붙이기 ──────────────────────────────────────────
# 벤더 RFQ 에서 불러와 단가만 적은 견적은 lid 를 안고 온다. 그런데 벤더가 보낸 PDF·
# 엑셀을 Auto-fill 로 읽은 견적은 lid 가 없다 — 그 줄은 그 뒤로 영영 품번 추측으로만
# 딜의 줄과 이어지고, 벤더가 품번을 자기 식으로 적었으면(시리얼만, 괄호 속 코드만)
# 아무 데도 안 이어져 개요·소싱 보드에서 "안 받은 줄"로 보였다.
#
# 여기서는 저장할 때 한 번, 딜의 줄 중 **이 벤더에게 물어본 줄** 안에서 짝을 찾아
# 이름을 붙인다. 원칙은 하나 — 확실할 때만 붙인다. 틀리게 붙은 이름은 빈 이름보다
# 나쁘다(엉뚱한 줄의 원가가 되어 마진을 속인다). 애매한 줄은 비워 두고 화면이 사람에게
# 묻는다.

_CHARGE_LINE = re.compile(
    r"\b(FREIGHT|PACKING|PACKAGING|DELIVERY|HANDLING|INSURANCE|DISCOUNT|SHIPPING|COURIER|CHARGE)\b"
    r"|운임|포장|배송|택배|할인", re.I)

_SN_PREFIX = re.compile(r"^\s*(?:S\s*/\s*N|SERIAL(?:\s*NO\.?)?|P\s*/\s*N|PART\s*NO\.?)[\s:.#-]*", re.I)


def _code_keys(*vals) -> set[str]:
    """품번·시리얼 칸에서 뽑은 비교 열쇠(영숫자만, 대문자). 's/n 51680007' 은 접두어를
    뗀 '51680007' 로도 잡힌다 — 벤더는 대개 숫자만 적어 보낸다."""
    keys: set[str] = set()
    for v in vals:
        s = str(v or "").strip()
        if not s:
            continue
        for cand in (s, _SN_PREFIX.sub("", s)):
            k = re.sub(r"[^0-9A-Z]", "", cand.upper())
            if len(k) >= 3:
                keys.add(k)
    return keys


def _line_blob(it: dict) -> str:
    return re.sub(r"[^0-9A-Z]", "", " ".join(
        str(it.get(k) or "") for k in ("part_no", "description", "type", "serial_no")).upper())


def _line_tokens(it: dict) -> set[str]:
    return set(re.findall(r"[0-9A-Z]{2,}", " ".join(
        str(it.get(k) or "") for k in ("description", "type")).upper()))


def _sibling_parts(dk: set[str], bk: set[str]) -> bool:
    """두 품번이 **닮았지만 다른** 번호인가(HG5110-4501 ↔ HG5110-4502). 그런 둘은 같은
    품명을 달고 있어도 다른 부품(변형·사양 차이)이다 — 품명으로 이으면 틀린다.
    벤더가 자기 식 번호를 쓴 경우(전혀 안 닮음)는 막지 않는다."""
    if not dk or not bk or dk & bk:
        return False
    return any(SequenceMatcher(None, a, b).ratio() >= 0.7 for a in dk for b in bk)


def _line_match_score(d: dict, b: dict) -> tuple[float, str]:
    """문서 줄 d 가 딜 줄 b 일 가능성과 그 근거. 품명 유사도를 0.1 만큼 얹어, 같은 번호를
    여러 줄이 나눠 가진 경우(보고서 번호·규격 번호)에도 품명으로 순서가 갈리게 한다."""
    dk = _code_keys(d.get("part_no"), d.get("serial_no"))
    bk = _code_keys(b.get("part_no"), b.get("serial_no"))
    dt, bt = _line_tokens(d), _line_tokens(b)
    jac = len(dt & bt) / len(dt | bt) if dt and bt else 0.0
    if dk & bk:
        return 1.0 + 0.1 * jac, "part"
    # 한쪽 품번이 다른 쪽 어딘가(품명 괄호 속 등)에 통째로 들어 있다. 숫자가 섞인 열쇠만 —
    # "SCANIA" 같은 낱말은 품번이 아니다.
    db, bb = _line_blob(d), _line_blob(b)
    coded = lambda k: len(k) >= 5 and any(ch.isdigit() for ch in k)   # noqa: E731
    if any(coded(k) and k in bb for k in dk) or any(coded(k) and k in db for k in bk):
        return 0.85 + 0.1 * jac, "code"
    if _sibling_parts(dk, bk):
        return 0.0, "sibling"
    if jac:
        return jac, "desc"
    return 0.0, "differs" if dk and bk else ""


def stamp_doc_line_ids(base_items, doc_items, scope_lids=None) -> dict:
    """문서 줄 중 lid 가 없는 줄에 딜의 lid 를 붙인다(제자리 수정).

    `scope_lids` 는 이 벤더에게 물어본 줄의 이름들 — 주어지면 그 안에서만 찾는다(열일곱
    줄 중 세 줄만 물었다면 답도 그 세 줄 중에 있다). 비었으면 딜의 모든 줄이 후보다.

    붙이는 순서: 품번·시리얼 일치 → 코드 포함 → 품명 유사(분명히 앞설 때만) → 남은 게
    양쪽 한 줄씩이면 그 둘. 이미 이름이 있는 줄은 건드리지 않는다(사람이 고른 값이다).

    돌려주는 값: {"matches": [{"index", "lid", "how"}], "unmatched": [index, ...]}
    index 는 doc_items 안의 위치."""
    base = [b for b in (base_items or []) if isinstance(b, dict) and line_id_of(b)
            and not is_option_row(b)]
    doc = list(doc_items or [])
    targets = [i for i, d in enumerate(doc)
               if isinstance(d, dict) and not is_option_row(d) and not line_id_of(d)
               and (str(d.get("part_no") or "").strip() or str(d.get("description") or "").strip())]
    if not base or not targets:
        return {"matches": [], "unmatched": targets if base else []}
    scope = {str(x).strip() for x in (scope_lids or []) if str(x or "").strip()}
    cands = [b for b in base if not scope or line_id_of(b) in scope]
    # 완제품 줄(lids)이 덮은 라인도 이미 잡힌 라인이다 — 남은 줄을 거기에 붙이지 않는다.
    claimed = {lid for d in doc if isinstance(d, dict) for lid in line_ids_of(d)}
    free = {line_id_of(b): b for b in cands if line_id_of(b) not in claimed}

    matches: list[dict] = []
    left = set(targets)

    def take(i: int, lid: str, how: str):
        doc[i][LINE_ID_KEY] = lid
        free.pop(lid, None)
        left.discard(i)
        matches.append({"index": i, "lid": lid, "how": how})

    # 점수 높은 짝부터. 품명 유사(desc)는 그 줄의 차점과 넉넉히 벌어질 때만 믿는다 —
    # "PUMP SEAL" 과 "PUMP SEAL KIT" 가 둘 다 후보인데 한쪽을 찍으면 절반은 틀린다.
    pairs = []
    for i in targets:
        scored = sorted(((*_line_match_score(doc[i], b), lid) for lid, b in free.items()),
                        key=lambda x: -x[0])
        for rank, (score, how, lid) in enumerate(scored):
            if how in ("part", "code"):
                pairs.append((score, i, lid, how))
            elif how == "desc" and rank == 0 and score >= 0.5:
                runner = scored[1][0] if len(scored) > 1 else 0.0
                if score - runner >= 0.2:
                    pairs.append((score, i, lid, how))
    for score, i, lid, how in sorted(pairs, key=lambda p: -p[0]):
        if i in left and lid in free:
            take(i, lid, how)

    # 남은 게 양쪽 한 줄씩 — 물어본 줄 하나에 답한 줄 하나. 품번을 전혀 다르게 적어도
    # 이 경우는 그 줄의 답이다. 다만 벤더가 붙여 보낸 운임·포장 줄은 품목이 아니다.
    if len(left) == 1 and len(free) == 1:
        i = next(iter(left))
        lid = next(iter(free))
        _, why = _line_match_score(doc[i], free[lid])
        # 품번이 양쪽에 다 있는데 닮지도, 품명이 겹치지도 않으면 다른 물건이다.
        if why not in ("sibling", "differs") and not _CHARGE_LINE.search(
                str(doc[i].get("description") or "")):
            take(i, lid, "only")

    # 남은 줄 수가 양쪽 같고, 순서대로 놓았을 때 수량이 줄마다 똑같으면 그 순서가 답이다.
    # 벤더가 품번을 빼고 품명만 자기 식으로 적어 보낸 견적(LIMIT VALVE 가 네 줄)은 품번·
    # 품명으로는 하나도 못 가르는데, 물어본 순서 그대로 답한 경우가 대부분이다. 사람이
    # 열일곱 줄을 손으로 고르다 비슷한 이름을 잘못 찍는 것보다 이쪽이 정확하다.
    rest_i = sorted(left)
    rest_l = list(free)
    if len(rest_i) >= 2 and len(rest_i) == len(rest_l):
        def _q(v):
            try:
                return float(v or 0)
            except (TypeError, ValueError):
                return None
        ok = True
        for i, lid in zip(rest_i, rest_l):
            qd, qb = _q(doc[i].get("qty")), _q(free[lid].get("qty"))
            _, why = _line_match_score(doc[i], free[lid])
            if (qd is None or qd != qb or why in ("sibling", "differs")
                    or _CHARGE_LINE.search(str(doc[i].get("description") or ""))):
                ok = False
                break
        if ok:
            for i, lid in zip(rest_i, rest_l):
                take(i, lid, "order")

    # 이 벤더에게 물어본 줄이 딱 하나인데 답이 여러 줄이면 — 그 한 줄을 부품으로 쪼개 견적한
    # 세트다(Complete Crankshaft Assembly → 크랭크샤프트·카운터웨이트·볼트 …). 운임·포장 줄과
    # 품번이 전혀 다른 물건(differs/sibling)만 빼고 모두 그 줄에 붙인다. 비교표는 같은 lid 줄을
    # 세트로 합산한다(index_doc_by_line kits=True).
    if scope and len(cands) == 1 and len(left) >= 2 and not claimed:
        lid = line_id_of(cands[0])
        for i in sorted(left):
            _, why = _line_match_score(doc[i], cands[0])
            if why in ("sibling",) or _CHARGE_LINE.search(str(doc[i].get("description") or "")):
                continue
            doc[i][LINE_ID_KEY] = lid
            left.discard(i)
            matches.append({"index": i, "lid": lid, "how": "set"})

    return {"matches": matches, "unmatched": sorted(left)}


def _sanitize_vendor_rfq_items(raw) -> list[dict]:
    """발신 화면에서 넘어온 품목(선택·편집본)을 저장/문서용 dict 리스트로 정규화.
    빈 행(부품번호·품명·수량이 모두 비어 있음)은 제거한다.

    라인 ID(lid)·옵션 표식(row_kind)·타입·시리얼은 값이 있을 때만 싣는다. lid 를
    떨어뜨리면 이 벤더에게 무엇을 물어봤는지가 딜의 품목 줄과 끊어져, 소싱 보드가
    다시 품번 추측으로 돌아간다."""
    out: list[dict] = []
    for it in (raw or []):
        part_no = str(it.get("part_no", "") or "").strip()
        desc = str(it.get("description", "") or "").strip()
        unit = str(it.get("unit", "") or "").strip()
        remark = str(it.get("remark", "") or "").strip()
        typ = str(it.get("type", "") or "").strip()
        serial = str(it.get("serial_no", "") or "").strip()
        row_kind = str(it.get("row_kind", "") or "").strip()
        lid = line_id_of(it)
        try:
            qty = float(it.get("qty") or 0)
        except (TypeError, ValueError):
            qty = 0
        if not part_no and not desc and not qty and not row_kind:
            continue
        row = {"part_no": part_no, "description": desc, "qty": qty, "unit": unit}
        if remark:
            row["remark"] = remark
        if typ:
            row["type"] = typ
        if serial:
            row["serial_no"] = serial
        if row_kind:
            row["row_kind"] = row_kind
        if lid:
            row[LINE_ID_KEY] = lid
        out.append(row)
    return out


# ── 이메일 템플릿 엔진(담당자별 초안) ─────────────────────────────────────────
# 발송 화면 초안(제목·본문)을 토큰 치환으로 생성한다. 해석 순서는
# 개인(user_id) → 회사 기본(user_id=NULL) → 아래 코드 내장 기본값.

# ITEM LIST 에서 선택 가능한 컬럼과 (EN, KO) 라벨. 순서는 사용자 설정을 따른다.
VENDOR_RFQ_ITEM_COLS: dict[str, tuple[str, str]] = {
    "part_no":     ("Part No.", "Part No."),
    "description": ("Desc",     "품명"),
    "qty":         ("Qty",      "수량"),
    "unit":        ("Unit",     "단위"),
    "maker":       ("Maker",    "Maker"),
    "serial_no":   ("Serial",   "Serial"),
    "remark":      ("Remark",   "비고"),
}
# 한 줄에 붙는 짧은 컬럼(그 외 description·remark 는 아래 줄에 별도 표기).
_ITEM_INLINE_COLS = ("part_no", "qty", "unit", "maker", "serial_no")
DEFAULT_VENDOR_RFQ_ITEM_COLS = ["part_no", "qty", "maker", "description"]

# 본문에서 쓸 수 있는 토큰(설정 UI 팔레트/검증용).
VENDOR_RFQ_TOKENS = [
    "vendor_name", "rfq_no", "vessel", "customer",
    "enquiry_date", "item_list", "notes", "signature",
]


def _item_field(item: dict, col: str) -> str:
    v = item.get(col, "")
    s = "" if v is None else str(v)
    return s if s.strip() else "—"


def _render_item_list(items, cols, lang: str) -> str:
    """선택된 컬럼(cols, 순서 포함)으로 ITEM LIST 블록을 렌더한다."""
    li = 1 if lang == "ko" else 0
    cols = [c for c in (cols or DEFAULT_VENDOR_RFQ_ITEM_COLS) if c in VENDOR_RFQ_ITEM_COLS]
    if not cols:
        cols = DEFAULT_VENDOR_RFQ_ITEM_COLS
    inline = [c for c in cols if c in _ITEM_INLINE_COLS]
    block = [c for c in cols if c not in _ITEM_INLINE_COLS]
    lines: list[str] = []
    for i, item in enumerate(items or [], 1):
        head = "   ".join(f"{VENDOR_RFQ_ITEM_COLS[c][li]}: {_item_field(item, c)}" for c in inline)
        lines.append(f"  {i:>2}. {head}".rstrip())
        for c in block:
            lines.append(f"       {VENDOR_RFQ_ITEM_COLS[c][li]}: {_item_field(item, c)}")
    return "\n".join(lines)


def _default_signature(lang: str) -> str:
    if lang == "ko":
        return (
            "감사합니다.\n"
            "K-MARIS Energy & Solutions Co., Ltd.\n"
            "Email: sales@k-maris.com  |  www.k-maris.com\n"
            "Engineering Reliability. Supplying Performance."
        )
    return (
        "Best regards,\n"
        "K-MARIS Energy & Solutions Co., Ltd.\n"
        "Email: sales@k-maris.com  |  www.k-maris.com\n"
        "Engineering Reliability. Supplying Performance."
    )


def vendor_rfq_default_subject_tpl(lang: str) -> str:
    return ("[K-MARIS] 견적 요청 — {{rfq_no}} / {{vessel}}" if lang == "ko"
            else "[K-MARIS] Inquiry — {{rfq_no}} / {{vessel}}")


def vendor_rfq_default_body_tpl(lang: str) -> str:
    if lang == "ko":
        return (
            "{{vendor_name}} 귀중\n\n"
            "안녕하세요,\n"
            "항상 협조해 주셔서 감사드립니다.\n\n"
            "아래 선박용 부품에 대한 견적을 요청드립니다.\n\n"
            "RFQ 번호 : {{rfq_no}}\n"
            "선박명    : {{vessel}}\n"
            "발주처    : {{customer}}\n"
            "문의일    : {{enquiry_date}}\n\n"
            "──────────────────────── 품목 리스트 ────────────────────────\n"
            "{{item_list}}\n"
            "──────────────────────────────────────────────────────────────\n\n"
            "각 품목에 대해 아래 사항을 포함하여 견적을 회신해 주시기 바랍니다:\n"
            "  • 단가 (USD, CNF 부산항 기준)\n"
            "  • 납기\n"
            "  • 원산지 / 제조사\n"
            "  • 기술적 비고 또는 대체품 (해당 시)\n\n"
            "{{notes}}영업일 기준 5일 이내 회신 부탁드립니다.\n\n"
            "{{signature}}\n"
        )
    return (
        "Dear {{vendor_name}},\n\n"
        "We would like to request your best quotation for the following marine spare parts.\n\n"
        "RFQ Reference : {{rfq_no}}\n"
        "Vessel        : {{vessel}}\n"
        "End Customer  : {{customer}}\n"
        "Enquiry Date  : {{enquiry_date}}\n\n"
        "──────────────────────── ITEM LIST ────────────────────────\n"
        "{{item_list}}\n"
        "────────────────────────────────────────────────────────────\n\n"
        "Please quote for each item:\n"
        "  • Unit price (USD, CNF Busan port)\n"
        "  • Lead time\n"
        "  • Country of origin / Manufacturer\n"
        "  • Technical remarks or alternatives (if any)\n\n"
        "{{notes}}Kindly reply within 5 business days.\n\n"
        "{{signature}}\n"
    )


def _vendor_rfq_token_ctx(rfq, cust, vessel, vendor, notes, lang, items, rfq_no, item_cols) -> dict:
    items = (rfq.items if items is None else items) or []
    notes = (notes or "").strip()
    if notes:
        notes_block = (f"추가 사항:\n{notes}\n\n" if lang == "ko" else f"Additional Notes:\n{notes}\n\n")
    else:
        notes_block = ""
    return {
        "vendor_name": (vendor.name if vendor else "Vendor"),
        "rfq_no": rfq_no or rfq.rfq_no or "—",
        "vessel": (vessel.name if vessel else "—"),
        "customer": (cust.name if cust else "—"),
        "enquiry_date": (rfq.date or date.today().isoformat()),
        "item_list": _render_item_list(items, item_cols, lang),
        "notes": notes_block,
        "signature": email_signature(default=_default_signature(lang)),
    }


def _render_tokens(tpl: str, ctx: dict) -> str:
    """{{key}} 토큰을 안전하게 치환(str.replace). 미정의 토큰은 원문 그대로 둔다."""
    out = tpl or ""
    for k, v in ctx.items():
        out = out.replace("{{" + k + "}}", str(v))
    return out


def _resolve_email_template(s, user_id, doc_type: str, lang: str, name: str = ""):
    """개인(user_id) → 회사 기본(NULL) 순으로 EmailTemplate 조회. 없으면 None.

    name 은 같은 종류·언어의 여러 판 중 하나를 고른다(빈 이름 = 기본 판). 이름을 줬는데
    그 판이 없으면 기본 판으로 내려간다 — 판을 지운 뒤에도 화면이 빈 채로 열리지 않게.
    """
    name = (name or "").strip()
    for nm in ([name, ""] if name else [""]):
        for uid in (([user_id] if user_id else []) + [None]):
            t = (s.query(EmailTemplate)
                 .filter_by(user_id=uid, doc_type=doc_type, lang=lang, name=nm).first())
            if t:
                return t
    return None


def email_template_names(s, user_id, doc_type: str, lang: str) -> list[str]:
    """이 사람이 이 종류·언어로 저장해 둔 판 이름들(기본 판은 빈 이름이라 빠진다)."""
    rows = (s.query(EmailTemplate.name)
            .filter(EmailTemplate.user_id == user_id,
                    EmailTemplate.doc_type == doc_type,
                    EmailTemplate.lang == lang,
                    EmailTemplate.name.isnot(None),
                    EmailTemplate.name != "")
            .order_by(EmailTemplate.name).all())
    return [n for (n,) in rows]


# 서명은 문서 종류와 무관하게 담당자당 하나다. 저장할 곳을 새로 만드는 대신 EmailTemplate 의
# 해석 순서(개인 → 회사 기본 → 내장 기본)를 그대로 쓰려고 doc_type="signature" 행에 얹는다.
# (설정 화면의 템플릿 편집기는 doc_type="vendor_rfq" 만 다루므로 이 행이 거기 섞이지 않는다.)
SIGNATURE_DOC_TYPE = "signature"


def resolve_signature(s, user_id, lang: str) -> str:
    """이메일 서명 — 담당자 개인 → 회사 기본(EmailTemplate) → Settings 공용(company.json)
    → 코드 내장 기본값 순으로 해석한다."""
    lang = "ko" if lang == "ko" else "en"
    tpl = _resolve_email_template(s, user_id, SIGNATURE_DOC_TYPE, lang)
    if tpl and (tpl.body_tpl or "").strip():
        return tpl.body_tpl.strip()
    return email_signature(default=_default_signature(lang))


def save_signature(s, user_id, lang: str, text: str, fields=None) -> None:
    """담당자 개인 서명 upsert. 빈 문자열로 저장하면 기본 서명으로 되돌아간다.

    fields 를 주면 구조화 서명(HTML)으로 저장한다 — options 에 필드를, body_tpl 에는
    같은 내용의 평문판을 넣어 둔다. text/plain 파트와 서명을 직접 손보는 발송 화면은
    계속 평문을 쓰기 때문에 둘을 나란히 들고 있어야 한다."""
    lang = "ko" if lang == "ko" else "en"
    t = (s.query(EmailTemplate)
         .filter_by(user_id=user_id, doc_type=SIGNATURE_DOC_TYPE, lang=lang).first())
    if not t:
        t = EmailTemplate(user_id=user_id, doc_type=SIGNATURE_DOC_TYPE, lang=lang)
        s.add(t)
    if fields is not None and sig_has_content(fields):
        norm = normalize_sig_fields(fields, lang)
        t.options = {"sig_fields": norm}
        t.body_tpl = signature_text(norm, lang)
    else:
        t.options = {}
        t.body_tpl = (text or "").strip()
    t.subject_tpl = ""
    t.updated_at = datetime.utcnow()
    s.commit()


def resolve_signature_fields(s, user_id, lang: str):
    """구조화 서명 필드 — 개인 → 회사 기본 순. 없으면 None(평문 서명만 있는 상태)."""
    lang = "ko" if lang == "ko" else "en"
    tpl = _resolve_email_template(s, user_id, SIGNATURE_DOC_TYPE, lang)
    fields = (tpl.options or {}).get("sig_fields") if tpl else None
    return fields if (fields and sig_has_content(fields)) else None


def signature_html_for(s, user_id, text: str):
    """발송 화면이 보낸 서명 평문에 대응하는 HTML 서명을 찾는다.

    발송 화면은 서명을 평문으로 들고 있어서, 저장된 구조화 서명을 그대로 쓰는지
    사용자가 손댔는지를 글자로 비교한다. 손댔으면 그 편집을 존중해 None 을 돌려주고
    (호출부가 평문을 그대로 HTML 로 렌더한다), 그대로면 표 서명을 쓴다.
    언어는 저장된 두 벌(en·ko) 중 일치하는 쪽으로 자동 판별한다.

    발송 화면에서 다른 담당자의 서명을 불러와 보낼 수 있으므로, 로그인 사용자 것이
    아니면 저장된 서명 전체에서 같은 글자를 찾는다 — 못 찾으면 표가 아니라 평문으로
    나갈 뿐이라, 남의 서명이 섞여 들어가는 위험은 없다(글자가 이미 일치해야 한다)."""
    body = " ".join((text or "").split())
    if not body:
        return None
    # 로그인 사용자 것부터 — 대개 자기 서명으로 나간다.
    for lang in ("en", "ko"):
        fields = resolve_signature_fields(s, user_id, lang)
        if fields and " ".join(signature_text(fields, lang).split()) == body:
            return signature_html(fields, lang)
    for t in (s.query(EmailTemplate)
              .filter(EmailTemplate.doc_type == SIGNATURE_DOC_TYPE).all()):
        fields = (t.options or {}).get("sig_fields")
        if not (fields and sig_has_content(fields)):
            continue
        lang = "ko" if t.lang == "ko" else "en"
        if " ".join(signature_text(fields, lang).split()) == body:
            return signature_html(fields, lang)
    return None


def build_vendor_rfq_email(s, user_id, rfq, cust, vessel, vendor, notes, lang,
                           items=None, rfq_no: str | None = None,
                           inline_signature: bool = True) -> tuple[str, str]:
    """(subject, body) 초안 생성 — 담당자 템플릿 우선, 없으면 회사/내장 기본.

    inline_signature=False 면 {{signature}} 토큰을 빈칸으로 렌더한다. 발송 화면은 서명을
    본문과 분리해 별도 입력칸으로 다루므로(본문 뒤에 다시 붙인다) 여기서 넣으면 두 번 들어간다.
    기본 템플릿은 {{signature}} 가 맨 끝이라 결과 메일은 동일하다."""
    lang = "ko" if lang == "ko" else "en"
    tpl = _resolve_email_template(s, user_id, "vendor_rfq", lang)
    subject_tpl = (tpl.subject_tpl if (tpl and tpl.subject_tpl) else vendor_rfq_default_subject_tpl(lang))
    body_tpl = (tpl.body_tpl if (tpl and tpl.body_tpl) else vendor_rfq_default_body_tpl(lang))
    item_cols = ((tpl.options or {}).get("item_cols") if tpl else None) or DEFAULT_VENDOR_RFQ_ITEM_COLS
    ctx = _vendor_rfq_token_ctx(rfq, cust, vessel, vendor, notes, lang, items, rfq_no, item_cols)
    if not inline_signature:
        ctx["signature"] = ""
    return _render_tokens(subject_tpl, ctx), _render_tokens(body_tpl, ctx).rstrip() + "\n"


def _vendor_rfq_email_body(rfq, cust, vessel, vendor, notes: str, lang: str,
                           items=None, rfq_no: str | None = None) -> str:
    """하위호환 래퍼 — 사용자 템플릿 없이 내장 기본 템플릿으로 본문만 생성."""
    lang = "ko" if lang == "ko" else "en"
    ctx = _vendor_rfq_token_ctx(rfq, cust, vessel, vendor, notes, lang, items, rfq_no,
                                DEFAULT_VENDOR_RFQ_ITEM_COLS)
    return _render_tokens(vendor_rfq_default_body_tpl(lang), ctx)


def preview_vendor_rfq_template(subject_tpl: str, body_tpl: str,
                                options: dict | None, lang: str) -> tuple[str, str]:
    """설정 화면 미리보기 — (미저장) 템플릿을 샘플 데이터로 렌더한다."""
    from types import SimpleNamespace
    lang = "ko" if lang == "ko" else "en"
    rfq = SimpleNamespace(rfq_no="KMS-RFQ-SAMPLE", date=date.today().isoformat(), items=[
        {"part_no": "L53000-211", "description": "Accumulator", "qty": 2,
         "unit": "pcs", "maker": "Parker", "serial_no": "SN-2207", "remark": "urgent"},
        {"part_no": "AB-77-9", "description": "Cylinder head gasket", "qty": 10,
         "unit": "ea", "maker": "MAN", "serial_no": "", "remark": ""},
    ])
    cust = SimpleNamespace(name="SENDA group")
    vessel = SimpleNamespace(name="MV SAMPLE")
    vendor = SimpleNamespace(name="Global Marine Service")
    cols = (options or {}).get("item_cols") or DEFAULT_VENDOR_RFQ_ITEM_COLS
    sample_notes = ("재고 여부 회신 부탁드립니다." if lang == "ko"
                    else "Please advise stock availability.")
    ctx = _vendor_rfq_token_ctx(rfq, cust, vessel, vendor, sample_notes, lang, None, None, cols)
    st = subject_tpl or vendor_rfq_default_subject_tpl(lang)
    bt = body_tpl or vendor_rfq_default_body_tpl(lang)
    return _render_tokens(st, ctx), _render_tokens(bt, ctx)


def _cur2(c: str | None) -> str:
    """통계 집계용 통화 정규화 — USD/KRW 만 구분, 그 외는 USD 로 취급."""
    return c if c in ("USD", "KRW") else "USD"


def _month_key(v: str | None) -> str:
    """'YYYY-MM-DD…' 또는 'YYYY-MM…' → 'YYYY-MM'. 비정상값이면 ''."""
    if not v or len(v) < 7:
        return ""
    return v[:7]


def _order_for_rfq(s, rfq_id: int):
    """RFQ에 연결된 대표 Order(단건) — 직접 연결 우선, 없으면 Quotation 경유(최신)."""
    order = (s.query(Order).filter(Order.rfq_id == rfq_id)
             .order_by(Order.created_at.desc()).first())
    if not order:
        order = (s.query(Order).join(Quotation, Order.quotation_id == Quotation.id)
                 .filter(Quotation.rfq_id == rfq_id)
                 .order_by(Order.created_at.desc()).first())
    return order


def _orders_for_rfq(s, rfq_id: int) -> list:
    """RFQ에 연결된 모든 Order — 직접 연결 + Quotation 경유(중복 제거, 생성순).
    한 프로젝트가 여러 고객 P/O(오더)로 분기하는 경우(선박별 등)를 지원한다."""
    orders = list(
        s.query(Order).filter(Order.rfq_id == rfq_id)
        .order_by(Order.created_at.asc()).all()
    )
    seen = {o.id for o in orders}
    for o in (s.query(Order).join(Quotation, Order.quotation_id == Quotation.id)
              .filter(Quotation.rfq_id == rfq_id)
              .order_by(Order.created_at.asc()).all()):
        if o.id not in seen:
            orders.append(o)
            seen.add(o.id)
    return orders


def _rfq_for_order(s, order: Order):
    """Order에 연결된 RFQ — 직접 연결 우선, 없으면 Quotation 경유."""
    if order.rfq_id:
        return s.query(RFQ).filter_by(id=order.rfq_id).first()
    if order.quotation_id:
        qtn = s.query(Quotation).filter_by(id=order.quotation_id).first()
        if qtn and qtn.rfq_id:
            return s.query(RFQ).filter_by(id=qtn.rfq_id).first()
    return None


def _project_no_for_order(s, order) -> str:
    """오더의 Project No.(yymmdd-nn). 연결 RFQ 기준, 없으면 ''. (ord_no 대체)"""
    rfq = _rfq_for_order(s, order) if order else None
    return _project_no_map(s).get(rfq.id, "") if rfq else ""


def _deal_identity(s, rfq, *, cust_names, vessel_names, user_names) -> dict:
    """목록(overview) 행 공통 'Deal 식별' 블록 — 여러 엔드포인트에 반복되던 필드를 통합.

    이름은 미리 로드한 맵(cust_names/vessel_names/user_names)에서 조회해 N+1을 피한다.
    rfq 가 없으면 각 필드의 기본값을 돌려준다. (customer/vessel 소스가 RFQ 아닌 Order
    기준인 일부 목록은 현행대로 별도 처리 — 이 헬퍼는 RFQ 기준 식별에 한정.)

    반환 키: customer·project_title·contact_person·assignee·assignee_id·level·
    vessel·work_type·first_rfq_at·project_no."""
    return {
        "customer": cust_names.get(rfq.customer_id, "—") if rfq else "—",
        "project_title": (getattr(rfq, "project_title", None) or "") if rfq else "",
        "contact_person": (getattr(rfq, "contact_person", None) or "") if rfq else "",
        "assignee": (user_names.get(rfq.created_by, "") or "") if rfq else "",
        "assignee_id": (rfq.created_by or 0) if rfq else 0,
        "level": (_enum_val(rfq.follow_up_level) if rfq and rfq.follow_up_level else "B"),
        "vessel": (vessel_names.get(rfq.vessel_id, "") if rfq and rfq.vessel_id else ""),
        "work_type": (_enum_val(rfq.work_type) if rfq and rfq.work_type else "부품공급"),
        "first_rfq_at": _first_rfq_iso(rfq) if rfq else "",
        "project_no": _project_no_map(s).get(rfq.id, "") if rfq else "",
    }


def _base_meta(s, rfq, order=None) -> dict:
    """모든 상세 팝업 공통 기본정보.
    Project No.·최초 RFQ 수신일시·고객·선박·업무타입·거래구분(오더 있을 때만)."""
    customer = vessel = None
    if rfq and rfq.customer_id:
        customer = s.query(Customer).filter_by(id=rfq.customer_id).first()
    if order and not customer and getattr(order, "customer_id", None):
        customer = s.query(Customer).filter_by(id=order.customer_id).first()
    vid = (rfq.vessel_id if rfq else None) or (getattr(order, "vessel_id", None) if order else None)
    if vid:
        vessel = s.query(Vessel).filter_by(id=vid).first()
    return {
        "project_no": _project_no_map(s).get(rfq.id, "") if rfq else "",
        "first_rfq_at": _first_rfq_iso(rfq) if rfq else "",
        "customer": customer.name if customer else "—",
        "vessel": vessel.name if vessel else "",
        "work_type": _enum_val(rfq.work_type) if (rfq and rfq.work_type) else "부품공급",
        "trade_type": (getattr(order, "trade_type", "") or "") if order else "",
        "project_title": (rfq.project_title or "") if rfq else "",
    }


_IMAGE_MEDIA = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".gif": "image/gif",
}


def _ocr_image_media_type(file: UploadFile) -> str | None:
    """업로드가 이미지면 Claude 비전용 media_type 반환, 아니면 None."""
    fname = (file.filename or "").lower()
    for ext, mt in _IMAGE_MEDIA.items():
        if fname.endswith(ext):
            return mt
    ct = (file.content_type or "").lower()
    if ct.startswith("image/") and ct in _IMAGE_MEDIA.values():
        return ct
    return None



class PoWorkItem(BaseModel):
    part_no: str = ""
    description: str = ""
    type: str | None = ""        # 엔진/부품 타입(예: H35DF)
    serial_no: str | None = ""   # 시리얼 번호
    maker: str = ""
    qty: float = 1
    unit: str = "PCS"
    unit_price: float | None = 0
    amount: float | None = None
    remark: str | None = ""
    # 납기 — 발주서 품목표의 Lead Time 열(Remark 왼쪽).
    lead_time: str | None = ""
    # 품목 분류(선택) — 입력 단계에서 고르면 저장 시 품목 마스터 분류로 반영된다.
    category_id: int | None = None
    # 용역이 닿은 선박 계통(선택). 같은 'Repair & Overhaul' 이라도 이번엔 주기관, 다음엔
    # 갑판 크레인이라 건마다 달라진다 — 그래서 품목 마스터로 올리지 않고 라인에만 둔다
    # (올리면 마스터 하나가 건마다 다른 값을 갖게 되어 마지막 저장이 앞을 덮는다).
    applied_to: int | None = None
    # "문서에서 제외" 표식 — 행은 남기고 발행 P/O·합계에서만 뺀다(kmaris_docs.normalize_items).
    excluded: bool = False
    # 옵션 표시행(row_kind="option") — 품목이 아니라 그 아래 품목들을 묶는 제목 행.
    # 값을 흘려보내지 않으면 견적에서 나눠 둔 옵션이 발주·요청서로 넘어오며 풀린다.
    row_kind: str | None = ""
    # 라인 ID — 딜의 품목 줄과 잇는 이름. 오더·발주서까지 안고 내려가야 개요의
    # Quote → P/O → C/I 가로줄이 품번 추측 없이 맞는다.
    lid: str | None = ""
    # 이 줄을 가져온 고객 견적 id — 한 P/O 가 견적 여러 장의 줄을 묶어 올 때 줄마다 출처가 다르다.
    src_qtn_id: int | None = None


class OrderCreate(BaseModel):
    customer_id: int
    vessel_id: int | None = None
    quotation_id: int | None = None
    rfq_id: int | None = None
    po_no: str = ""
    date: str | None = None
    currency: str | None = "USD"
    trade_type: str = "수출"
    promised_delivery: str | None = None
    discount_pct: float | None = None  # 총액 할인율(%) — 견적과 같은 뜻
    items: list[PoWorkItem] = []
    terms: dict | None = None
    source_files: list[dict] = []      # Auto-fill 소스 파일 메타(영구 보관)


class OrderUpdate(BaseModel):
    customer_id: int | None = None
    vessel_id: int | None = None       # 0 = 선박 미지정 해제
    po_no: str | None = None
    date: str | None = None
    currency: str | None = None
    trade_type: str | None = None
    promised_delivery: str | None = None
    discount_pct: float | None = None  # 보내면 교체(0 = 할인 없음), 안 보내면 그대로
    items: list[PoWorkItem] | None = None
    terms: dict | None = None
    source_files: list[dict] | None = None  # 보내면 소스 파일 메타 전체 교체


class PurchaseOrderCreate(BaseModel):
    order_id: int
    vendor_id: int
    po_no: str | None = None
    date: str | None = None
    currency: str | None = None
    items: list[PoWorkItem] = []
    terms: dict | None = None
    source_files: list[dict] = []      # Auto-fill 소스 파일 메타(영구 보관)


class PurchaseOrderUpdate(BaseModel):
    vendor_id: int | None = None
    po_no: str | None = None
    date: str | None = None
    sent_date: str | None = None
    currency: str | None = None
    status: str | None = None
    items: list[PoWorkItem] | None = None
    terms: dict | None = None
    source_files: list[dict] | None = None  # 보내면 소스 파일 메타 전체 교체


class VendorPoPreview(BaseModel):
    lang: str = "en"
    notes: str = ""


class VendorPoSend(BaseModel):
    to: str
    subject: str
    body: str
    format: str = "pdf"   # 첨부 포맷: pdf | xlsx
    cc: str = ""            # 참조(CC) 수신자(쉼표 구분)
    from_email: str = ""    # 발신자 override(빈값이면 SMTP_FROM)


class ARPayment(BaseModel):
    amount: float
    due_date: str | None = None
    # True = amount 를 '이 청구서로 지금까지 받은 총액'으로 그대로 설정(화면에서 쓰는 방식).
    # 같은 값을 다시 보내도 결과가 같아, 완료 버튼을 두 번 눌러도 수금이 겹쳐 쌓이지 않는다.
    # False(기본) = 기존 누적 방식 — 외부/구 호출 호환용.
    set_total: bool = False
    # 실제로 돈이 들어온 날. 비우면 오늘로 본다 — 지난 입금을 뒤늦게 적을 때 오늘로 밀리면
    # 그날 환율로 매기는 은행 수수료가 엉뚱한 값이 된다.
    paid_on: str | None = None
    # 외화 입금에서 은행이 수취수수료를 떼고 넣어 주었는가. 켜져 있으면 그만큼 모자란
    # 입금도 완납으로 보고(못 받은 것이 아니라 이미 비용으로 나간 것이므로), 그 수수료는
    # Outflow 에 비용 행으로 선다.
    bank_fee: bool = True


class ARSave(BaseModel):
    order_id: int
    ci_no: str | None = ""
    invoice_amount: float = 0.0
    paid_amount: float = 0.0
    currency: str = "USD"
    due_date: str | None = None
    status: str = ""
    notes: str | None = ""
    # 세금계산서(대금청구서) 문서 필드 — 선택. 미전달 시 서버가 기존값을 유지한다.
    invoice_no: str | None = None
    invoice_date: str | None = None
    vat_rate: float | None = None
    items: list[dict] | None = None
    # 부대비용 {"freight","packing","insurance"} — 미전달 시 기존값 유지.
    charges: dict | None = None
    remarks: str | None = None
    # 청구처(BILL TO) 오버라이드 — 미전달 시 기존값 유지.
    bill_to_tax_id: str | None = None
    bill_to_contact: str | None = None
    bill_to_email: str | None = None
    bill_to_phone: str | None = None
    # 본 청구(main) / 추가 청구(extra). 추가 청구는 일정 지연 같은 사유로 본 계약과
    # 별개로 끊는 두 번째 청구서다 — 파이프라인 단계 판정에서는 빠진다(_deal_progress).
    kind: str | None = None


class APSave(BaseModel):
    """매입 청구(AP) 저장 — ARSave 의 매입측 대응. 한 행 = 벤더 P/O 하나에 대한 지급 의무.

    추가 매입(kind="extra")만 po_id 없이 선다 — 일정 지연처럼 본 발주와 별개인 비용은
    보조 P/O 를 끊으면 이미 끝난 단계가 되돌아가므로(APRecord.po_id 주석) P/O 를 비운다.
    그때는 vendor_id 로 공급사를 직접 고른다."""
    po_id: int | None = None
    kind: str | None = None
    order_id: int
    vendor_id: int | None = None
    bill_no: str | None = ""
    bill_date: str | None = None
    invoice_amount: float = 0.0
    paid_amount: float = 0.0
    # 실제 지급일 — 미전달 시 기존값 유지(부분 저장이 지급 기록을 지우지 않도록).
    paid_date: str | None = None
    currency: str = "KRW"
    vat_rate: float | None = None
    due_date: str | None = None
    status: str = ""
    items: list[dict] | None = None
    charges: dict | None = None      # 부대비용 {"freight","packing","insurance"}
    notes: str | None = None
    # 전자세금계산서 수취(10단계) — 미전달 시 기존값 유지.
    tax_received: bool | None = None
    tax_received_date: str | None = None
    tax_invoice_no: str | None = None


class APPayment(BaseModel):
    amount: float
    due_date: str | None = None
    paid_date: str | None = None   # 실제 지급일(미전달이면 오늘)


class TaxInvoicePdfReq(BaseModel):
    # TAX INVOICE 미리보기 — 저장 없이 현재 편집값으로 PDF 렌더.
    invoice_no: str | None = ""
    invoice_date: str | None = ""
    due_date: str | None = ""
    currency: str = "KRW"
    vat_rate: float = 0.1
    items: list[dict] = []
    charges: dict = {}               # 부대비용 {"freight","packing","insurance"}
    remarks: str | None = ""
    # 청구처(BILL TO) 오버라이드 — 비우면 고객 마스터값 사용.
    bill_to_tax_id: str | None = ""
    bill_to_contact: str | None = ""
    bill_to_email: str | None = ""
    bill_to_phone: str | None = ""


def _ar_status_from_text(value: str | None, paid: float, invoice: float) -> ARStatus:
    if paid >= invoice and invoice > 0:
        return ARStatus.PAID
    if paid > 0:
        return ARStatus.PARTIAL
    if value:
        for status in ARStatus:
            if value in {status.value, status.name}:
                return status
    return ARStatus.OUTSTANDING


# ── 클레임(납품 후 하자·사고) 과 크레딧 노트(감액 증서) ─────────────────────────
# 비용 라인의 부담 주체와 정산 방식. 한 라인은 이 둘을 함께 가져야 한다 — 같은 비용이
# 매출 차감(크레딧 노트)과 비용 계상(현금 지급)으로 두 번 잡히는 것을 막는 기준이다.
CLAIM_COST_KINDS = ["labor", "parts", "freight", "inspection", "other"]
CLAIM_BEARERS = ["us", "customer", "vendor", "shared"]
CLAIM_SETTLEMENTS = ["credit_note", "cash", "vendor_ap", "none"]
CLAIM_STATUSES = ["open", "settled", "closed"]


class ClaimSave(BaseModel):
    """클레임 저장 — 사건 헤더 + 비용 라인(costs). 라인 형식은 Claim 모델 주석 참고."""
    rfq_id: int | None = None
    order_id: int | None = None
    claim_no: str | None = ""
    occurred_date: str | None = ""
    reported_date: str | None = ""
    site: str | None = ""
    title: str | None = ""
    description: str | None = ""
    status: str | None = "open"
    costs: list[dict] | None = None
    owner_id: int | None = None


class CreditNoteSave(BaseModel):
    """크레딧 노트 발행/수정. ar_id(상계 대상 청구서)는 필수다 — 어느 청구서에서
    깎았는지가 없으면 미수 잔액과 맞출 수 없다.

    applied_amount(청구서 통화 상계액)를 비워 보내면 amount × fx_rate 로 채운다.
    vat_amount 를 비워 보내면 vat_rate 로 총액에서 갈라 낸다(내수 감액=수정세금계산서).
    """
    claim_id: int | None = None
    ar_id: int
    cn_no: str | None = ""
    issue_date: str | None = ""
    currency: str = "USD"
    amount: float = 0.0
    fx_rate: float | None = None
    applied_amount: float | None = None
    vat_rate: float | None = None
    vat_amount: float | None = None
    reason: str | None = ""
    status: str | None = "issued"
    # ── 발행 문서(CREDIT NOTE)에 찍히는 칸 ────────────────────────────────
    # items 는 청구서 통화로 적는 감액 내역이다. 한 줄이라도 오면 그 합이 상계액이 된다
    # (문서에 적힌 TOTAL CREDIT 과 장부의 상계액이 어긋날 자리를 없앤다).
    items: list[dict] | None = None
    vessel_name: str | None = ""
    settlement_method: str | None = ""
    cash_refund: str | None = ""
    rate_basis: str | None = ""
    fx_quotation: str | None = ""
    terms: list[str] | None = None


def _ar_outstanding(ar) -> float:
    """이 청구서로 아직 받을 돈 = 청구액 − 수금액 − 크레딧(상계)."""
    return round((ar.invoice_amount or 0) - (ar.paid_amount or 0)
                 - float(getattr(ar, "credit_amount", None) or 0), 2)


def _ar_recalc_status(ar) -> None:
    """수금·상계 후 청구서 상태를 다시 매긴다(완납/일부수금/미수).

    오차 1센트는 완납으로 본다 — 은행이 센트에서 반올림하고, 환산 상계액도 원 단위에서
    떨어지지 않는다. 완납일은 처음 잔액이 0 이 된 날을 유지한다(재수정으로 밀리지 않게).
    """
    settled = _ar_outstanding(ar) <= 0.01 and (ar.invoice_amount or 0) > 0
    received = (ar.paid_amount or 0) + float(getattr(ar, "credit_amount", None) or 0)
    if settled:
        ar.status = ARStatus.PAID
    elif received > 0:
        ar.status = ARStatus.PARTIAL
        ar.paid_date = None
    else:
        ar.status = ARStatus.OUTSTANDING
        ar.paid_date = None


def _sync_ar_credit(session, ar_id: int) -> float:
    """그 청구서에 붙은 유효한 크레딧 노트를 다시 합산해 ARRecord.credit_amount 를 채운다.

    합계를 증분으로 더하지 않고 매번 다시 세는 이유 — 발행·수정·삭제·무효(void)가 섞여도
    표 하나만 보면 답이 나오고, 어긋난 잔액이 남지 않는다.
    """
    ar = session.query(ARRecord).filter_by(id=ar_id).first()
    if not ar:
        return 0.0
    total = sum(
        float(c.applied_amount or 0)
        for c in session.query(CreditNote).filter_by(ar_id=ar_id).all()
        if (c.status or "issued") != "void"
    )
    ar.credit_amount = round(total, 2)
    _ar_recalc_status(ar)
    return ar.credit_amount


def _quotation_total(items, discount_pct: float = 0.0) -> float:
    """견적 최종 총액 — amount 합계(없으면 unit_price*qty 보정)에 할인율 적용."""
    amt = _total_amount(items)
    if not amt:
        tot = 0.0
        for it in (items or []):
            try:
                tot += float(it.get("unit_price", 0) or 0) * float(it.get("qty", 1) or 1)
            except (TypeError, ValueError):
                pass
        amt = tot
    try:
        disc = float(discount_pct or 0)
    except (TypeError, ValueError):
        disc = 0.0
    return round(amt * (1 - disc / 100.0), 2)


def _order_discount(order) -> float:
    """오더 총액 할인액(양수). 견적서와 같은 규칙(quotation_discount — 정수 반올림)이라
    견적 Final 과 오더 Final 이 같은 숫자가 된다. 할인 없음·구 오더(NULL)는 0."""
    pct = getattr(order, "discount_pct", None)
    if not pct:
        return 0.0
    from services.kmaris_docs import quotation_discount
    disc, _ = quotation_discount(_total_amount(getattr(order, "items", None) or []), pct)
    return float(disc or 0)


def _order_total(order) -> float:
    """고객 P/O(오더) 최종 금액 — 품목 합계(Subtotal) − 총액 할인."""
    return round(_total_amount(getattr(order, "items", None) or []) - _order_discount(order), 2)


def _same_person(a: str, b: str) -> bool:
    return str(a or "").strip().casefold() == str(b or "").strip().casefold()


class _DealContactCustomer:
    """고객 레코드 + 이 거래의 담당자. 담당자 이름이 고객 마스터에 없는 사람일 때만 쓴다.

    Customer 와 같은 속성을 읽기 전용으로 흉내내므로 문서 생성·payload 가 그대로 쓸 수 있다.
    이메일은 비운다 — 등록된 사람이 아니라 주소를 모르는데, 다른 사람 주소를 문서에 찍는 것보다
    빈칸이 낫다(화면의 Buyer e-mail 칸에 직접 적으면 그 값이 인쇄된다)."""

    def __init__(self, base, contact: str):
        self.id = base.id
        self.name = base.name
        self.address = base.address
        self.contact = contact
        self.contact_phone = ""
        self.email = ""
        self.tax_id = base.tax_id
        # 회사 단위 값(청구서 Bill to 선택지 등)은 그대로 이어받는다.
        self.emails = getattr(base, "emails", None) or []
        self.phones = getattr(base, "phones", None) or []
        self.tax_invoice_email = getattr(base, "tax_invoice_email", "") or ""


def _customer_for_order(session, order: Order):
    """오더의 고객 — 담당자(contact·email)는 이 거래의 RFQ 에 적힌 담당자를 따른다.

    고객 마스터는 "레코드 1개 = 담당자 1명"이라 같은 회사라도 담당자마다 레코드가 다르다.
    그래서 오더에 붙은 레코드가 1단계 RFQ 에서 고른 담당자와 다르면(예: 오더를 회사의 다른
    담당자 레코드로 만든 경우) 문서 BUYER 칸과 발송 메일이 엉뚱한 사람으로 나간다.
    이 거래의 상대는 RFQ 에 기록된 담당자이므로 그쪽을 우선한다 — 단 같은 회사일 때만
    (회사가 아예 다르면 오더 쪽이 맞다)."""
    cust = session.query(Customer).filter_by(id=order.customer_id).first()
    rfq = _rfq_for_order(session, order)
    if not rfq or not cust:
        return cust
    rc = (session.query(Customer).filter_by(id=rfq.customer_id).first()
          if getattr(rfq, "customer_id", None) else None)
    if rc and not _same_person(rc.name, cust.name):
        # RFQ 와 오더의 고객사 자체가 다르다 — 이 오더의 상대는 오더 쪽이므로 담당자도 건드리지 않는다.
        return cust
    # 1) RFQ 가 고른 담당자 레코드(같은 회사)면 그 레코드를 통째로 쓴다 — 이메일·전화까지 그 사람 것.
    if rc and rc.id != cust.id:
        cust = rc
    name = str(getattr(rfq, "contact_person", "") or "").strip()
    if not name or _same_person(name, cust.contact):
        return cust
    # 2) RFQ 에 적힌 담당자 이름이 레코드와 다르면 같은 회사의 다른 담당자 레코드에서 찾는다.
    for c in session.query(Customer).filter(Customer.name == cust.name).all():
        if _same_person(name, c.contact):
            return c
    # 3) 등록된 담당자가 아니면(자동 추출로 이름만 적힌 경우) 이름만 RFQ 값을 쓴다.
    return _DealContactCustomer(cust, name)


def _customer_contacts_brief(session, customer_id: int) -> list[dict]:
    """고객사 담당자 요약 — 청구서 Bill to 선택용(대표 우선 정렬)."""
    rows = (session.query(CustomerContact)
            .filter_by(customer_id=customer_id)
            .order_by(CustomerContact.is_primary.desc(), CustomerContact.id).all())
    return [{"name": c.name or "", "email": c.email or "",
             "phone": c.phone or "", "position": c.position or ""} for c in rows]


def _vessel_for_order(session, order: Order):
    """오더의 선박 — 오더에 없으면 연결 RFQ(1단계)의 선박. 오더를 만든 뒤 1단계에서
    선박을 넣어도 7단계 서류·PDF 에 이어지도록."""
    vid = order.vessel_id
    if not vid:
        rfq = _rfq_for_order(session, order)
        vid = rfq.vessel_id if rfq else None
    if not vid:
        return None
    return session.query(Vessel).filter_by(id=vid).first()


def _latest_pi(session, order_id: int):
    return (
        session.query(ProformaInvoice)
        .filter_by(order_id=order_id)
        .order_by(ProformaInvoice.id.desc())
        .first()
    )


def _latest_ci(session, order_id: int):
    return (
        session.query(CommercialInvoice)
        .filter_by(order_id=order_id)
        .order_by(CommercialInvoice.id.desc())
        .first()
    )


def _order_cis(session, order_id: int) -> list:
    """이 오더의 Commercial Invoice 전부(먼저 만든 순). 포장(패키지)별로 CI·PL 을 나눠
    발행하면 여러 장이 된다(2026-11-17). 첫 장 = 대표 CI — 세금계산서·AR 은 여기에 단다."""
    return (session.query(CommercialInvoice).filter_by(order_id=order_id)
            .order_by(CommercialInvoice.id.asc()).all())


def _pod_rows(session, order_id: int) -> list:
    """이 오더의 POD 파일 목록(올린 순) — 파일 본문(BLOB)은 읽지 않는다."""
    return (session.query(DeliveryProof.id, DeliveryProof.ci_id, DeliveryProof.filename,
                          DeliveryProof.uploaded_at)
            .filter(DeliveryProof.order_id == order_id).order_by(DeliveryProof.id.asc()).all())


def _pods_complete(pods, ci_ids) -> bool:
    """POD 가 다 모였나 — 포장(CI)이 여럿이면 포장마다 하나씩 있어야 한다(2026-11-24).
    ci_id 없는 파일은 오더 전체의 증빙이라 하나면 충분하다."""
    if not pods:
        return False
    have = {p.ci_id for p in pods}
    return None in have or len(ci_ids) <= 1 or set(ci_ids) <= have


def _primary_ci(session, order_id: int):
    """대표 CI(첫 장) — 세금계산서(9단계)·청구가 붙는 CI. 한 장뿐이면 _latest_ci 와 같다."""
    return (session.query(CommercialInvoice).filter_by(order_id=order_id)
            .order_by(CommercialInvoice.id.asc()).first())


def _pick_ci(session, order_id: int, ci_id: int | None = None):
    """화면이 고른 CI(ci_id) — 다른 오더의 것이면 None. ci_id 가 없으면 대표 CI."""
    if ci_id:
        return session.query(CommercialInvoice).filter_by(id=ci_id, order_id=order_id).first()
    return _primary_ci(session, order_id)


def _latest_pl(session, ci_id: int | None):
    if not ci_id:
        return None
    return (
        session.query(PackingList)
        .filter_by(ci_id=ci_id)
        .order_by(PackingList.id.desc())
        .first()
    )


def _latest_sa(session, order_id: int):
    return (
        session.query(ShippingAdvice)
        .filter_by(order_id=order_id)
        .order_by(ShippingAdvice.id.desc())
        .first()
    )


def _latest_tax(session, ci_id: int | None):
    if not ci_id:
        return None
    return (
        session.query(TaxInvoiceData)
        .filter_by(ci_id=ci_id)
        .order_by(TaxInvoiceData.id.desc())
        .first()
    )


def _split_doc_items(docs_items: list[list[dict]]) -> list[dict]:
    """나눠 발행한 문서(CI·PL 여러 장)의 품목을 한데 모아 누락 경고에 쓴다.

    한 장이면 그대로(제외 행 포함 — 기존 규칙). 여러 장이면 실제로 나가는 행(제외 아님)만
    센다 — 1번 CI 에서 2번 포장 품목을 '제외'로 남겨 두는 식으로 나누기 때문이다."""
    if len(docs_items) <= 1:
        return list(docs_items[0] if docs_items else [])
    return [i for items in docs_items for i in (items or [])
            if isinstance(i, dict) and not i.get("excluded")]


def _missing_items(order_items: list[dict], doc_items: list[dict]) -> list[dict]:
    def key(item: dict) -> str:
        return (
            str(item.get("part_no") or "").strip().upper()
            or str(item.get("description") or "").strip().upper()
        )

    def qty(item: dict) -> float:
        try:
            return float(item.get("qty", 0) or 0)
        except (TypeError, ValueError):
            return 0.0

    doc_qty: dict[str, float] = {}
    for item in doc_items or []:
        # "문서에서 제외"(excluded)한 행도 여기서는 처리된 것으로 센다 — 이 경고는 오더 품목을
        # 빠뜨렸는지 보는 장치이고, 제외는 (다른 항목에 합쳐 넣는 등) 의도한 선택이라
        # 품목표 머리의 "n excluded from this document" 안내로 이미 드러난다.
        k = key(item)
        if k:
            doc_qty[k] = doc_qty.get(k, 0.0) + qty(item)

    missing: list[dict] = []
    for item in order_items or []:
        k = key(item)
        if not k:
            continue
        oq = qty(item)
        dq = doc_qty.get(k, 0.0)
        if dq < oq:
            missing.append({
                "part_no": item.get("part_no", ""),
                "description": item.get("description", ""),
                "order_qty": oq,
                "doc_qty": dq,
            })
    return missing


def _doc_vessel_name(payload_or_vessel) -> str:
    """문서 payload(또는 Vessel 레코드)에서 선박명 — 없거나 '—'면 빈 문자열."""
    if payload_or_vessel is None:
        return ""
    if isinstance(payload_or_vessel, dict):
        v = payload_or_vessel.get("vessel") or {}
        name = v.get("name", "") if isinstance(v, dict) else str(v or "")
    else:
        name = getattr(payload_or_vessel, "name", "") or ""
    name = str(name or "").strip()
    return "" if name in ("—", "-") else name


def _doc_filename(doc_no: str, ext: str, vessel: str = "") -> str:
    """발행 문서 파일명 — '문서번호 선박명.ext'(KMS-QUO-2611-001 HELENE MAERSK.xlsx).
    선박이 없으면 문서번호만."""
    base = (doc_no or "document").strip()
    vessel = (vessel or "").strip()
    return f"{base} {vessel}.{ext}" if vessel else f"{base}.{ext}"


def _doc_file_response(data: bytes, filename: str, media_type: str) -> Response:
    """발행 문서 응답 — 파일명은 문서번호(EHZM-26-0059-PI.pdf).

    파일명에 못 쓰는 글자(슬래시·역슬래시·: * ? " < > |)는 '-' 로 바꾼다. 헤더는 latin-1 만 실을 수
    있어 filename 에는 ASCII 로 바꾼 이름을, filename* 에는 UTF-8 원래 이름을 함께 싣는다(한글 번호 대비).
    프런트가 이 헤더를 읽으려면 CORS expose_headers 에 Content-Disposition 이 있어야 한다."""
    return Response(content=data, media_type=media_type,
                    headers={"Content-Disposition": _doc_disposition(filename)})


def _doc_disposition(filename: str) -> str:
    """Content-Disposition 값 — 못 쓰는 글자는 '-', filename(ASCII)+filename*(UTF-8) 함께."""
    from urllib.parse import quote
    safe = re.sub(r'[\\/:*?"<>|\r\n]+', "-", (filename or "document").strip()) or "document"
    ascii_name = safe.encode("ascii", "ignore").decode() or "document"
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(safe)}"


def _tracking_url(kind: str, token: str | None) -> str:
    if not token:
        return ""
    base = os.getenv("TRACKING_BASE_URL", "https://www.k-maris.com/track")
    return f"{base}?type={kind}&token={token}"


def manual_stage_dates(rfq, order) -> dict:
    """수동 완료 표시 {단계번호: 완료일시} — 고객 P/O(오더) 단위로 읽는다.

    청구(9)·세금계산서(10)·수금(11)은 P/O마다 시점이 다르다(A는 이번 달 입금, B는 다음 달).
    그래서 완료 표시를 오더에 두고, 오더가 아직 자기 기록을 갖기 전(NULL, 구 데이터)이면
    프로젝트 단위로 찍어 둔 값을 그대로 쓴다. 오더가 없으면(고객 P/O 이전) 프로젝트 값."""
    if order is not None:
        own = getattr(order, "stage_dates", None)
        if own is not None:
            return dict(own)
    return dict(getattr(rfq, "stage_dates", None) or {})


def set_manual_stage(rfq, order, stage: int, value: str | None) -> dict:
    """오더의 수동 완료 표시를 갱신(value 가 비면 해제)하고 갱신된 dict 를 돌려준다.

    첫 갱신 때는 프로젝트 값을 물려받은 상태에서 시작해, 이후로는 그 오더가 자기 기록을
    갖는다(해제도 그 오더에만 남는다 — 프로젝트 값이 되살아나지 않게).
    오더가 없으면 예전처럼 프로젝트(RFQ)에 기록한다. JSON 컬럼은 새 dict 로 재할당해야
    변경이 감지되므로 항상 복사본을 만들어 넣는다."""
    key = str(stage)
    val = (value or "").strip()
    dates = manual_stage_dates(rfq, order)
    if val:
        dates[key] = val
    else:
        dates.pop(key, None)
    if order is not None:
        order.stage_dates = dates
    elif rfq is not None:
        rfq.stage_dates = dates
    return dates


def _rfq_for_order(session, order: Order):
    """오더 → 연결된 RFQ(프로젝트). 단계 완료 표시는 오더별(Order.stage_dates)."""
    if getattr(order, "rfq_id", None):
        rfq = session.query(RFQ).filter_by(id=order.rfq_id).first()
        if rfq:
            return rfq
    if getattr(order, "quotation_id", None):
        q = session.query(Quotation).filter_by(id=order.quotation_id).first()
        if q and q.rfq_id:
            return session.query(RFQ).filter_by(id=q.rfq_id).first()
    return None


def _doc_defaults(session, order: Order) -> dict:
    """상위 단계에서 이미 입력한 값 — 새 문서(Proforma/Commercial Invoice)의 기본값.

    우선순위는 고객 P/O(5단계 Order) > 고객 견적(3·4단계 Quotation). 같은 거래에서
    나중에 확정된 값이 문서에 실려야 하므로 오더 값을 먼저 본다. 어느 단계에서 왔는지
    (sources)도 함께 내려보내 화면이 "어디서 채웠는지" 알려줄 수 있게 한다.
    값이 없으면 빈 문자열 — 화면은 기존 기본값을 그대로 쓴다."""
    q = None
    if getattr(order, "quotation_id", None):
        q = session.query(Quotation).filter_by(id=order.quotation_id).first()
    if q is None:
        # 고객 P/O 를 견적과 잇지 않고 등록한 오더(quotation_id 없음)도 많다 — 그러면 견적 할인·
        # 거래조건이 PI/CI 로 안 넘어와 총액이 견적서(할인가)와 어긋난다. 4단계 PI 와 같은 규칙
        # (딜의 대표 견적: 발송본 중 최신)으로 견적을 찾아 쓴다.
        rfq = _rfq_for_order(session, order)
        if rfq is not None:
            q = _project_quotation(session, rfq.id)
    out = _doc_defaults_from(getattr(order, "terms", None),
                             getattr(order, "currency", ""), q)
    # 오더에 총액 할인을 적었으면(5단계 Summary) 그 값이 PI/CI 할인 기본값이다 — 견적 뒤
    # 협상으로 할인이 바뀌었을 수 있다. NULL(구 오더)일 때만 위의 견적 할인을 쓴다.
    if getattr(order, "discount_pct", None) is not None:
        disc = _order_discount(order)
        out["discount"] = f"{disc:g}" if disc else ""
        out.setdefault("sources", {})
        if disc:
            out["sources"]["discount"] = "order"
        else:
            out["sources"].pop("discount", None)
    return out


def _doc_defaults_from(order_terms, order_currency, q) -> dict:
    """`_doc_defaults` 의 본체 — 오더 쪽 값(terms·통화)과 견적을 합친다.

    오더가 아직 없는 단계(4단계 Proforma Invoice)에서는 오더 쪽을 비워 부르면
    견적 값만으로 같은 모양의 기본값이 나온다."""
    ot = order_terms if isinstance(order_terms, dict) else {}
    qt = (q.terms if (q and isinstance(q.terms, dict)) else {}) or {}
    out: dict = {}
    sources: dict = {}
    for k in ("payment_terms", "packing"):
        ov, qv = str(ot.get(k) or "").strip(), str(qt.get(k) or "").strip()
        out[k] = ov or qv
        if ov:
            sources[k] = "order"
        elif qv:
            sources[k] = "quotation"
    # Incoterms 와 Place 는 한 쌍으로 읽어야 한다 — "EXW Busan" 의 Busan 은 출발지지만
    # "CIF Rotterdam" 의 Rotterdam 은 도착지다. 둘을 다른 단계에서 섞어 오면 장소의 뜻이
    # 뒤바뀌므로, 오더가 둘 중 하나라도 채웠으면 오더 쪽 쌍을, 아니면 견적 쪽 쌍을 통째로 쓴다.
    pair_from_order = any(str(ot.get(k) or "").strip() for k in ("incoterms", "delivery_place"))
    pair = ot if pair_from_order else qt
    for k in ("incoterms", "delivery_place"):
        v = str(pair.get(k) or "").strip()
        out[k] = v
        if v:
            sources[k] = "order" if pair_from_order else "quotation"
    cur = str(order_currency or "").strip()
    if cur:
        sources["currency"] = "order"
    elif q and (q.currency or "").strip():
        cur = q.currency.strip()
        sources["currency"] = "quotation"
    out["currency"] = cur.upper()
    # 견적 할인(4단계 Summary 의 Discount %) → PI/CI 의 Discount 금액 기본값.
    # 견적서에 찍힌 할인액과 같은 값(정수 반올림, quotation_discount)이어야 고객에게 낸 숫자와 맞는다.
    out["discount"] = ""
    pct = float(getattr(q, "discount_pct", 0) or 0) if q else 0.0
    if pct:
        from services.kmaris_docs import quotation_discount
        disc, _ = quotation_discount(_quotation_total(q.items or [], 0), pct)
        if disc:
            out["discount"] = f"{disc:g}"
            sources["discount"] = "quotation"
    out["sources"] = sources
    return out


def _ci_view(order, ci, union_items) -> dict | None:
    if not ci:
        return None
    return {
        "id": ci.id,
        "ci_no": ci.ci_no or "",
        "date": ci.date or "",
        "currency": ci.currency or "USD",
        "vat_rate": ci.vat_rate or 0.0,
        "items": ci.items or [],
        "shipping": ci.shipping or {},
        "terms": ci.terms or {},
        # 누락은 나눠 발행한 CI 전체를 합쳐서 본다 — 2번 포장에 간 품목은 누락이 아니다.
        "missing": _missing_items(order.items or [], union_items),
    }


def _item_key(it: dict) -> str:
    """CI 줄 ↔ PL 줄 짝짓기 열쇠 — 라인 ID, 없으면 품번, 없으면 품명."""
    return (str(it.get("lid") or "").strip().upper()
            or str(it.get("part_no") or "").strip().upper()
            or str(it.get("description") or "").strip().upper())


# PL 에서만 적는 칸 — 포장 실측. 나머지(품번·품명·수량·단위·HS…)는 CI 를 따른다.
PL_OWN_FIELDS = ("package", "pkg_qty", "pkg_kind", "net_weight", "gross_weight",
                 "measurement", "dimension")


def _sync_pl_items(ci_items: list[dict], pl_items: list[dict]) -> list[dict]:
    """PL 품목 = 그 CI 의 발행 품목(제외 아님)을 그대로 따르고, 포장 실측 칸만 PL 저장값을 얹는다.

    CI 를 고치면(품목 추가·삭제·수량·제외) PL 도 같이 바뀐다 — 포장별로 CI·PL 을 나눠
    발행할 때 두 서류가 어긋나지 않게(2026-11-17). PL 에서 '제외'한 줄은 제외 그대로 둔다.
    같은 열쇠가 여러 줄이면 나온 순서대로 짝짓는다."""
    pool: dict[str, list[dict]] = {}
    for it in pl_items or []:
        if isinstance(it, dict):
            pool.setdefault(_item_key(it), []).append(it)
    out = []
    for it in ci_items or []:
        if not isinstance(it, dict) or it.get("excluded"):
            continue
        row = {k: v for k, v in it.items() if k not in PL_OWN_FIELDS}
        row["excluded"] = False
        mates = pool.get(_item_key(it))
        if mates:
            pl_row = mates.pop(0)
            for k in PL_OWN_FIELDS:
                if pl_row.get(k) not in (None, ""):
                    row[k] = pl_row[k]
            if pl_row.get("remark"):
                row["remark"] = pl_row["remark"]
            row["excluded"] = bool(pl_row.get("excluded"))
        out.append(row)
    return out


def _pl_view(order, pl, union_items, ci=None) -> dict | None:
    if not pl:
        return None
    return {
        "id": pl.id,
        "pl_no": pl.pl_no or "",
        "date": pl.date or "",
        "items": _sync_pl_items(ci.items or [], pl.items or []) if ci else (pl.items or []),
        "packing_info": pl.packing_info or "",
        "shipping": pl.shipping or {},
        "missing": _missing_items(order.items or [], union_items),
    }


def _ci_remaining(order_items: list[dict], cis) -> list[dict]:
    """다음 포장 CI 의 초기 품목 = ① 앞 CI 에서 '제외'로 남겨 둔 줄(그 CI 에서 고친 내용 그대로,
    다른 CI 에 이미 실렸으면 빼고) + ② 그래도 어느 CI 에도 없는 오더 품목(모자란 수량만큼)."""
    shipped = [i for c in cis for i in (c.items or []) if isinstance(i, dict) and not i.get("excluded")]
    shipped_keys = {_item_key(i) for i in shipped}
    held, seen = [], set()
    for c in cis:
        for it in c.items or []:
            if isinstance(it, dict) and it.get("excluded"):
                k = _item_key(it)
                if k and k not in shipped_keys and k not in seen:
                    seen.add(k)
                    held.append({**it, "excluded": False})
    return held + _remaining_items(order_items, shipped + held)


def _remaining_items(order_items: list[dict], doc_items: list[dict]) -> list[dict]:
    """오더 품목 중 문서들에 아직 덜 실린 것(모자란 수량만큼) — 새 CI 의 초기 품목."""
    short = {(str(m.get("part_no") or "").strip().upper()
              or str(m.get("description") or "").strip().upper()): m["order_qty"] - m["doc_qty"]
             for m in _missing_items(order_items, doc_items)}
    out = []
    for it in order_items or []:
        k = (str(it.get("part_no") or "").strip().upper()
             or str(it.get("description") or "").strip().upper())
        if k in short and short[k] > 0:
            out.append({**it, "qty": short.pop(k)})
    return out


def _document_detail_payload(session, order: Order) -> dict:
    cust = _customer_for_order(session, order)
    vessel = _vessel_for_order(session, order)
    pi = _latest_pi(session, order.id)
    # CI·PL 은 포장별로 여러 벌일 수 있다 — 화면은 cis 로 고르고, ci·pl 은 대표(첫 벌)다.
    cis = _order_cis(session, order.id)
    ci = cis[0] if cis else None
    pls = {c.id: _latest_pl(session, c.id) for c in cis}
    pl = pls.get(ci.id) if ci else None
    ci_union = _split_doc_items([c.items or [] for c in cis])
    # PL 을 아직 저장 안 한 포장도 센다 — PL 품목은 그 CI 를 따르므로 CI 품목이 곧 PL 품목이다.
    # (빼면 2번 포장 CI 에만 간 품목이 1번 PL 화면에서 "0/9 누락"으로 잘못 뜬다.)
    pl_union = _split_doc_items([_sync_pl_items(c.items or [], pls[c.id].items or [])
                                 if pls.get(c.id) else (c.items or []) for c in cis])
    sa = _latest_sa(session, order.id)
    tax = _latest_tax(session, ci.id if ci else None)
    # PI Packing information ↔ PL 합계행: 한쪽만 적혀 있으면 빈 쪽에 보여 준다(services/packing_sync).
    from services import packing_sync
    pi_terms_view, pack_sh = packing_sync.fill_views(
        (pi.terms or {}) if pi else None, [c.shipping or {} for c in cis])
    pods = _pod_rows(session, order.id)
    pod = pods[-1] if pods else None
    rfq = _rfq_for_order(session, order)
    sd = manual_stage_dates(rfq, order)
    # 발주된 Vendor(들) — 이 오더의 PurchaseOrder vendor_id → Vendor.name (중복 제거)
    pos = session.query(PurchaseOrder).filter_by(order_id=order.id).all()
    vendor_ids = [po.vendor_id for po in pos if po.vendor_id]
    # K-Maris (Vendor) P/O No.(KMS-ORD-yymm-nnn) — Shipping Marks Reference No. 자동입력용.
    kms_order_no = next((po.po_no for po in pos if po.po_no), "")
    vendor_names: list[str] = []
    if vendor_ids:
        name_by_id = {
            v.id: v.name
            for v in session.query(Vendor).filter(Vendor.id.in_(set(vendor_ids))).all()
        }
        seen = set()
        for vid in vendor_ids:
            nm = name_by_id.get(vid)
            if nm and nm not in seen:
                seen.add(nm)
                vendor_names.append(nm)
    return {
        "order": {
            "id": order.id,
            "rfq_id": rfq.id if rfq else 0,
            "assignee_id": (rfq.created_by or 0) if rfq else 0,
            "po_no": order.po_no or "",
            "kms_order_no": kms_order_no,
            "date": order.date or "",
            "status": _enum_val(order.status),
            "customer": cust.name if cust else "",
            "customer_email": cust.email if cust else "",
            # 문서(CI/PL)의 BUYER 칸에 인쇄되는 주소 — 화면에서도 같은 값을 보여준다.
            "customer_address": (cust.address or "") if cust else "",
            # 본사·지사 주소 목록 — 문서에서 대표 주소 대신 다른 곳을 찍을 때 고른다.
            "customer_addresses": (cust.addresses or []) if cust else [],
            "customer_tax_id": cust.tax_id if cust else "",
            # 청구서(Bill to) 선택지 — 저장된 고객 정보에서 고르거나 직접 입력.
            # 담당자는 person-centric 모델이라 Customer.contact(대표 담당자명)를 기본으로 쓴다.
            # (구 customer_contacts 자식테이블은 폐기·미사용이지만, 데이터가 있으면 함께 제안.)
            "customer_contact": (cust.contact or "") if cust else "",
            "customer_tax_invoice_email": (getattr(cust, "tax_invoice_email", None) or "") if cust else "",
            "customer_emails": (cust.emails or []) if cust else [],
            "customer_phones": (cust.phones or []) if cust else [],
            "customer_contacts": _customer_contacts_brief(session, cust.id) if cust else [],
            "vessel": vessel.name if vessel else "",
            "project_title": (rfq.project_title or "") if rfq else "",
            "project_no": _project_no_map(session).get(rfq.id, "") if rfq else "",
            "first_rfq_at": _first_rfq_iso(rfq),
            "work_type": _enum_val(rfq.work_type) if (rfq and rfq.work_type) else "부품공급",
            "vendor": ", ".join(vendor_names),
            "trade_type": order.trade_type or "수출",
            "service_info": getattr(order, "service_info", None) or {},
            "tracking_token": order.tracking_token or "",
            "consignee_confirmed_date": order.consignee_confirmed_date or "",
            "vendor_docs_sent_date": order.vendor_docs_sent_date or "",
            "pod_notes": getattr(order, "pod_notes", None) or "",
            "pod_info": getattr(order, "pod_info", None) or {},
            "items": order.items or [],
            # 상위 단계(고객 P/O·견적)에서 이미 입력한 거래조건·통화 — 문서 기본값으로 쓴다.
            "doc_defaults": _doc_defaults(session, order),
        },
        "pod": None if not pod else {
            "id": pod.id,
            "filename": pod.filename or "POD",
            "uploaded_at": pod.uploaded_at or "",
        },
        # 포장별 POD — ci_id 0 = 오더 전체. pods_complete = 8단계 완료 근거가 다 모였나.
        "pods": [{"id": p.id, "ci_id": p.ci_id or 0, "filename": p.filename or "POD",
                  "uploaded_at": p.uploaded_at or ""} for p in pods],
        "pods_complete": _pods_complete(pods, [c.id for c in cis]),
        # 수동 완료(완료 버튼) 표시 — 7·8(서비스) · tax(9단계 안 세금계산서 발행) · 10(수금)
        "stage_done": {k: bool(sd.get(k)) for k in ("7", "8", "tax", "10")},
        "pi": None if not pi else {
            "id": pi.id,
            "pi_no": pi.pi_no or "",
            "date": pi.date or "",
            "currency": pi.currency or "USD",
            "vat_rate": pi.vat_rate or 0.0,
            "items": pi.items or [],
            "shipping": pi.shipping or {},
            "terms": pi_terms_view or {},
            "missing": _missing_items(order.items or [], pi.items or []),
        },
        # PI Load… 고르기 창 — 딜의 P/O·견적 전부(오더 하나에 갇히지 않게).
        "pi_sources": _pi_sources(session, rfq.id if rfq else None),
        "ci": ({**_ci_view(order, ci, ci_union), "shipping": pack_sh[0]} if ci else None),
        "pl": _pl_view(order, pl, pl_union, ci),
        # 포장별 분리 발행 — CI 한 벌마다 딸린 PL 과 함께(먼저 만든 순, 첫 벌 = 대표).
        "cis": [{**_ci_view(order, c, ci_union), "shipping": pack_sh[i],
                 "pl": _pl_view(order, pls.get(c.id), pl_union, c)}
                for i, c in enumerate(cis)],
        # 아직 어느 CI 에도 안 들어간 오더 품목 — 새 CI(다음 포장)의 초기 품목.
        "ci_remaining": _ci_remaining(order.items or [], cis) if cis else (order.items or []),
        "sa": None if not sa else {
            "id": sa.id,
            "sa_no": sa.sa_no or "",
            "date": sa.date or "",
            "shipping": sa.shipping or {},
            "sent_date": sa.sent_date or "",
        },
        "tax": None if not tax else {
            "id": tax.id,
            "tax_no": tax.tax_no or "",
            "date": tax.date or "",
            "items": tax.items or [],
        },
        "smtp_configured": bool(os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD")),
    }


# ── 프로젝트 단위 Proforma Invoice — 4단계(견적 발송)와 7단계(선적 준비)의 같은 한 장 ──
#
# PI 는 원래 고객 P/O(오더)에 달린다. 그런데 고객이 선급금을 치르려면 P/O 를 내기 전에
# PI 부터 필요할 때가 있어(선불 거래·신규 거래처) 4단계에서도 같은 문서를 만든다.
# 그때는 오더가 없으므로 order_id 없이 rfq_id 만 달고 저장되고, 그 딜에 고객 P/O 가
# 등록되는 순간 오더에 붙는다(create_order). 두 단계가 한 장을 나눠 쓰는 방식이다.

def _project_order(session, rfq_id: int, quotation_id: int | None = None):
    """4단계(견적 탭)에서 보는 PI 가 매일 오더.

    견적을 주지 않으면 예전처럼 대표 오더. 주면 그 견적으로 등록된 고객 P/O — 한 딜에 견적이
    여러 장이고 견적마다 P/O 가 따로 나오면, 견적 A 탭의 PI 가 견적 B 의 오더에 붙으면 안 된다.
    그 견적의 오더가 아직 없으면 None(P/O 전 PI). 단, 견적 연결 없이 등록된 옛 오더가 있는
    딜은 어느 견적의 것인지 알 수 없으니 예전 규칙(대표 오더)을 따른다."""
    if not quotation_id:
        return _order_for_rfq(session, rfq_id)
    orders = _orders_for_rfq(session, rfq_id)
    hit = [o for o in orders if o.quotation_id == quotation_id]
    if hit:
        return hit[-1]
    if any(not o.quotation_id for o in orders):
        return _order_for_rfq(session, rfq_id)
    return None


def _orphan_pis(session, rfq_id: int):
    return (session.query(ProformaInvoice)
            .filter(ProformaInvoice.rfq_id == rfq_id, ProformaInvoice.order_id.is_(None))
            .order_by(ProformaInvoice.id.desc()).all())


def _project_pi(session, rfq_id: int, quotation_id: int | None = None):
    """이 프로젝트(딜)의 Proforma Invoice — 4·7단계가 같은 문서를 보게 하는 해석기.

    그 견적의 오더(없으면 대표 오더 — _project_order)에 달린 PI 가 있으면 그것, 없으면 오더
    없이 이 딜에 달린 PI. 견적을 주면 그 견적으로 만든 P/O 전 PI 를 먼저 찾고, 없으면 견적이
    정해지지 않은 옛 PI(quotation_id NULL)를 쓴다 — 다른 견적의 PI 는 집어 오지 않는다."""
    order = _project_order(session, rfq_id, quotation_id)
    if order:
        pi = _latest_pi(session, order.id)
        if pi:
            return pi
    orphans = _orphan_pis(session, rfq_id)
    if not quotation_id:
        return orphans[0] if orphans else None
    return (next((p for p in orphans if p.quotation_id == quotation_id), None)
            or next((p for p in orphans if not p.quotation_id), None))


def adopt_project_pi(session, order: Order) -> None:
    """고객 P/O 등록 시, 오더보다 먼저 만들어 둔 PI 를 이 오더에 붙인다.

    이걸 하지 않으면 4단계에서 쓴 PI 가 7단계에서 안 보인다 — 7단계는 오더로만 찾기
    때문이다. 붙이고 나면 이후 조회·발행·단계 판정이 모두 기존 경로(order_id) 그대로
    같은 문서를 가리킨다. 견적마다 따로 만든 PI 는 그 견적으로 등록된 오더에만 붙는다."""
    rfq_id = getattr(order, "rfq_id", None)
    if not rfq_id:
        q = (session.query(Quotation).filter_by(id=order.quotation_id).first()
             if getattr(order, "quotation_id", None) else None)
        rfq_id = q.rfq_id if q else None
    if not rfq_id:
        return
    if _latest_pi(session, order.id) is not None:
        return   # 이미 PI 가 있는 오더(재저장 등)에 또 붙이지 않는다
    orphans = _orphan_pis(session, rfq_id)
    qid = getattr(order, "quotation_id", None)
    orphan = (next((p for p in orphans if qid and p.quotation_id == qid), None)
              or next((p for p in orphans if not p.quotation_id), None)
              # 견적 연결 없이 등록한 오더 — 어느 견적 것인지 모르니 P/O 전 PI 가 하나뿐일 때만
              or (orphans[0] if not qid and len(orphans) == 1 else None))
    if orphan is not None:
        orphan.order_id = order.id
        ar_from_pi(session, order, orphan)


# ── Proforma Invoice → 고객 청구(AR) 자동 연동 ────────────────────────────────
# PI 도 청구서다 — PI 번호가 서면 고객에게 청구한 것이다. 9단계 AR 탭에 같은 내용을
# 다시 적게 하지 않고, 이 오더에 본 청구(AR)가 아직 없으면 PI 로 하나 세운다.
# 자동으로 세운 청구는 notes 에 표식을 달아 두고, 수금이 아직 없을 때만 PI 를 고치면
# 따라 고친다. 사람이 손댄(표식을 지운) 청구나 이미 돈이 들어온 청구는 건드리지 않는다.
PI_AR_MARK = "Auto from Proforma Invoice"


def _pi_charges(pi) -> dict:
    t = pi.terms or {}
    out = {}
    for k in ("freight", "packing", "insurance"):
        try:
            v = float(t.get(k) or 0)
        except (TypeError, ValueError):
            v = 0.0
        if v:
            out[k] = v
    return out


def _pi_discount(pi) -> float:
    """PI 의 총액 할인(terms.discount, 양수 금액). 없으면 0."""
    try:
        return abs(float((pi.terms or {}).get("discount") or 0))
    except (TypeError, ValueError):
        return 0.0


def ar_from_pi(session, order, pi):
    """오더에 본 청구(AR)가 없으면 PI 로 세우고, PI 로 세운 청구는 PI 와 맞춘다. 세운/맞춘 AR 을 돌려준다."""
    if order is None or pi is None or not getattr(order, "id", None):
        return None
    rfq = _rfq_for_order(session, order)
    if rfq is not None and getattr(rfq, "closed_at", None):
        return None   # 종결(취소·실주)한 딜에는 받을 돈을 세우지 않는다
    # 다음 오더 때 받기로 얹은 줄(carry_ar_id)은 원래 딜의 받을 돈이다 — 여기 미수로 또 세우지 않는다.
    items = [it for it in (pi.items or []) if isinstance(it, dict) and not it.get("carry_ar_id")]
    subtotal = _total_amount(items)
    if not subtotal and not items:
        return None
    charges = _pi_charges(pi)
    # PI 총액 할인은 청구 품목의 마이너스 한 줄로 싣는다 — AR 의 공급가액(품목 합계+부대비용)·
    # 대금청구서·매출 집계가 모두 할인된 금액으로 맞춰진다(별도 할인 칸이 없으므로).
    discount = _pi_discount(pi)
    if discount:
        items = items + [{"part_no": "", "description": "DISCOUNT", "qty": 1, "unit": "",
                          "unit_price": -discount, "amount": -discount, "remark": ""}]
        subtotal -= discount
    rate = float(pi.vat_rate or 0)
    if rate > 1:          # PI 는 퍼센트(10)로 저장되기도 한다 — AR 은 분수(0.1).
        rate /= 100.0
    total = round((subtotal + sum(charges.values())) * (1 + rate), 2)
    mains = (session.query(ARRecord).filter_by(order_id=order.id)
             .filter((ARRecord.kind == None) | (ARRecord.kind != "extra")).all())  # noqa: E711
    mark = f"{PI_AR_MARK} {pi.pi_no or ''}".strip()
    if mains:
        ar = next((a for a in mains if (a.notes or "").startswith(PI_AR_MARK)), None)
        if ar is None or (ar.paid_amount or 0) > 0:
            return None
    else:
        ar = ARRecord(order_id=order.id, kind="main", paid_amount=0.0, status=ARStatus.OUTSTANDING)
        session.add(ar)
    ar.invoice_no = pi.pi_no or ""
    ar.invoice_date = pi.date or ""
    ar.due_date = ar.due_date or pi.date or ""
    ar.currency = pi.currency or order.currency or "USD"
    ar.vat_rate = rate
    ar.items = items
    ar.charges = charges
    ar.invoice_amount = total
    ar.notes = mark
    return ar


def _project_quotation(session, rfq_id: int):
    """딜의 대표 고객 견적 — 발송된 것 중 최신, 없으면 초안까지 포함한 최신.
    4단계 PI 의 품목·거래조건·통화를 여기서 물려받는다(그 견적으로 청구하는 것이므로)."""
    base = session.query(Quotation).filter(Quotation.rfq_id == rfq_id)
    return (base.filter(Quotation.status != QuotationStatus.DRAFT)
            .order_by(Quotation.created_at.desc()).first()
            or base.order_by(Quotation.created_at.desc()).first())


def _doc_items_from_quotation(quo) -> list[dict]:
    """견적 품목 → 문서 품목. 판매가(단가·금액)만 넘긴다 — PI 는 고객에게 나가는 청구서라
    원가(cost_price)·마진은 실리지 않는다."""
    out: list[dict] = []
    for it in (quo.items or []) if quo else []:
        if not isinstance(it, dict):
            continue
        if it.get("alt_off") and not is_charge_row(it):   # 합계에서 뺀 대안 줄 — 청구 대상이 아니다
            continue
        out.append({
            "part_no": it.get("part_no") or "",
            "description": it.get("description") or "",
            "qty": it.get("qty") or 0,
            "unit": it.get("unit") or "PCS",
            "unit_price": it.get("unit_price"),
            "amount": it.get("amount"),
            "remark": it.get("remark") or "",
            "excluded": bool(it.get("excluded")),
        })
    return out


def _pi_sources(session, rfq_id: int | None) -> dict:
    """PI "Load…" 고르기 창의 출처 — 딜의 고객 P/O(오더) 전부와 고객 견적 전부.

    한 딜에 견적서가 여러 장(품목 범위가 서로 다름)이고 P/O 도 일부 품목씩 나뉘어 오므로
    "대표 오더/대표 견적" 하나로는 PI 품목을 못 정한다 — 화면이 골라 불러오게 목록을 준다.
    discount 는 그 출처를 PI 기본값으로 쓸 때의 할인 금액(_doc_defaults 와 같은 규칙)."""
    if not rfq_id:
        return {"orders": [], "quotes": []}
    orders = []
    for o in reversed(_orders_for_rfq(session, rfq_id)):   # 최근 것부터
        dd = _doc_defaults(session, o)
        orders.append({
            "id": o.id,
            "label": o.po_no or f"Order #{o.id}",
            "date": o.date or "",
            "status": _enum_val(o.status),
            "currency": (o.currency or dd.get("currency") or "USD"),
            "discount": dd.get("discount") or "",
            "items": o.items or [],
        })
    quotes = []
    for q in (session.query(Quotation).filter(Quotation.rfq_id == rfq_id)
              .order_by(Quotation.created_at.desc()).all()):
        quotes.append({
            "id": q.id,
            "label": q.qtn_no or f"Quotation #{q.id}",
            "date": q.date or "",
            "sent_date": q.sent_date or ((q.sent_at or "")[:10]),
            "status": _enum_val(q.status),
            "currency": q.currency or "USD",
            "discount": _doc_defaults_from(None, "", q).get("discount") or "",
            "items": _doc_items_from_quotation(q),
        })
    return {"orders": orders, "quotes": quotes}


def _pi_brief(pi, items) -> dict:
    """화면용 PI 요약 — 오더 없는 4단계 문맥과 같은 모양."""
    return {
        "id": pi.id,
        "pi_no": pi.pi_no or "",
        "date": pi.date or "",
        "currency": pi.currency or "USD",
        "vat_rate": pi.vat_rate or 0.0,
        "items": pi.items or [],
        "shipping": pi.shipping or {},
        "terms": pi.terms or {},
        "missing": _missing_items(items, pi.items or []),
    }


def _project_doc_context(session, rfq: RFQ, quotation_id: int | None = None) -> dict:
    """4단계 Proforma Invoice 화면이 쓰는 문서 문맥 — `_document_detail_payload` 와 같은 모양.

    오더가 있으면 그 오더의 문맥을 그대로 돌려준다(7단계와 완전히 같은 값 = 한 장 공유).
    견적(quotation_id)을 주면 그 견적으로 등록된 오더 — 견적마다 P/O 가 따로인 딜(_project_order).
    아직 없으면 오더 자리에 딜·견적에서 모은 값을 채운 '오더 없는 문맥'을 세운다:
    id 0, P/O 번호 없음, 품목은 고객 견적의 품목."""
    order = _project_order(session, rfq.id, quotation_id)
    if order is not None:
        out = _document_detail_payload(session, order)
        # 그 오더에 아직 PI 가 없으면 이 견적으로 만들어 둔 P/O 전 PI 를 보여 준다(저장하면 오더에 붙는다).
        if not out.get("pi"):
            pre = _project_pi(session, rfq.id, quotation_id)
            if pre is not None and not pre.order_id:
                out["pi"] = _pi_brief(pre, out["order"].get("items") or [])
        return out

    cust = session.query(Customer).filter_by(id=rfq.customer_id).first() if rfq.customer_id else None
    vessel = session.query(Vessel).filter_by(id=rfq.vessel_id).first() if rfq.vessel_id else None
    quo = (session.query(Quotation).filter_by(id=quotation_id, rfq_id=rfq.id).first()
           if quotation_id else None) or _project_quotation(session, rfq.id)
    pi = _project_pi(session, rfq.id, quotation_id)
    items = _doc_items_from_quotation(quo)
    return {
        "order": {
            "id": 0,
            "rfq_id": rfq.id,
            "assignee_id": rfq.created_by or 0,
            "po_no": "",
            "kms_order_no": "",
            # 이 딜의 고객 견적번호 — 오더가 없어 P/O 번호로 PI 번호를 못 만드는 4단계에서
            # "<견적번호>-PI" 로 자동 채번한다(7단계의 "<P/O 번호>-PI" 와 같은 규칙).
            "quotation_no": (quo.qtn_no or "") if quo else "",
            "date": (quo.date if quo else "") or rfq.date or "",
            "status": "",
            "customer": cust.name if cust else "",
            "customer_email": (cust.email or "") if cust else "",
            "customer_address": (cust.address or "") if cust else "",
            "customer_addresses": (cust.addresses or []) if cust else [],
            "customer_tax_id": (cust.tax_id or "") if cust else "",
            "customer_contact": (cust.contact or "") if cust else "",
            "customer_tax_invoice_email": (getattr(cust, "tax_invoice_email", None) or "") if cust else "",
            "customer_emails": (cust.emails or []) if cust else [],
            "customer_phones": (cust.phones or []) if cust else [],
            "customer_contacts": _customer_contacts_brief(session, cust.id) if cust else [],
            "vessel": vessel.name if vessel else "",
            "project_title": rfq.project_title or "",
            "project_no": _project_no_map(session).get(rfq.id, ""),
            "first_rfq_at": _first_rfq_iso(rfq),
            "work_type": _enum_val(rfq.work_type) if rfq.work_type else "부품공급",
            "vendor": "",
            # 거래구분은 고객 P/O 에서 정해진다 — 그전엔 기본값(수출)으로 서식만 맞춘다.
            "trade_type": "수출",
            "service_info": {},
            "tracking_token": rfq.tracking_token or "",
            "consignee_confirmed_date": "",
            "vendor_docs_sent_date": "",
            "pod_notes": "",
            "pod_info": {},
            "items": items,
            "doc_defaults": _doc_defaults_from(None, "", quo),
        },
        "pod": None,
        "stage_done": {k: False for k in ("7", "8", "tax", "10")},
        "pi": None if not pi else _pi_brief(pi, items),
        "pi_sources": _pi_sources(session, rfq.id),
        # 나머지 문서는 오더가 생긴 뒤의 것들 — 이 문맥에선 언제나 비어 있다.
        "ci": None,
        "pl": None,
        "sa": None,
        "tax": None,
        "smtp_configured": bool(os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD")),
    }


class DocumentMilestoneUpdate(BaseModel):
    field: str
    value: bool


class PodNotesSave(BaseModel):
    """8) Delivery Complete · POD 화면 메모 + 인도 기록 저장(파일 유무와 무관).
    info 가 None 이면 인도 기록은 건드리지 않는다(메모만 보내던 옛 호출 호환)."""
    notes: str = ""
    info: Optional[Dict[str, Any]] = None
    # 포장별 기록 {"<ci_id>": {...}} — 준 포장만 갈아 끼우고 나머지 포장은 그대로 둔다.
    packages: Optional[Dict[str, Dict[str, Any]]] = None


class ProformaInvoiceSave(BaseModel):
    pi_no: str | None = None
    date: str | None = None
    currency: str = "USD"
    vat_rate: float = 0.0
    items: list[dict] = []
    shipping: dict = {}
    terms: dict = {}


class CommercialInvoiceSave(BaseModel):
    ci_no: str | None = None
    date: str | None = None
    currency: str = "USD"
    vat_rate: float = 0.0
    items: list[dict] = []
    shipping: dict = {}
    terms: dict = {}


class PackingListSave(BaseModel):
    pl_no: str | None = None
    date: str | None = None
    items: list[dict] = []
    packing_info: str | None = None
    shipping: dict | None = None


class ShippingAdviceSave(BaseModel):
    sa_no: str | None = None
    date: str | None = None
    shipping: dict = {}


class ShippingAdviceSend(BaseModel):
    to: str
    subject: str | None = None
    body: str | None = None


class TaxInvoiceSave(BaseModel):
    tax_no: str | None = None
    date: str | None = None
    supply_type: str = "Export / Zero-rated"
    buyer_business_no: str = ""
    vat_rate: float = 0.0
    items: list[dict] = []


class ServiceStageSave(BaseModel):
    stage: int                      # 7~10
    data: dict = {}
    complete: bool = True


def _manual_doc_no(session, Model, col, body_val, current_id):
    """수동 문서번호 처리. 비우면 None(번호 없음), 입력 시 중복 검사."""
    no = (body_val or "").strip() or None
    if no:
        dup = session.query(Model).filter(
            getattr(Model, col) == no, Model.id != (current_id or 0)).first()
        if dup:
            raise HTTPException(status_code=400, detail=f"이미 존재하는 번호입니다: {no}")
    return no


# ── 단계 완료 콜 — 그 고객 P/O(Order.stage_dates)에 완료 표시(7·8·10·11) ────────
class StageCompleteBody(BaseModel):
    done: bool = True
    at: str | None = None  # 'YYYY-MM-DDTHH:MM' (KST 벽시계) — 생략 시 현재시각


# ── 마케팅 활동 (잠정 고객사 대상) ───────────────────────────────────────────
class MarketingActivityCreate(BaseModel):
    customer_id: int | None = None
    prospect_name: str | None = ""
    contact_person: str | None = ""
    recipient_email: str | None = ""
    activity_date: str | None = ""
    channel: str | None = ""
    activity_type: str | None = ""   # 복수 선택 시 ", " 로 join된 문자열
    subject: str | None = ""
    notes: str | None = ""
    next_action_date: str | None = ""
    owner_id: int | None = None      # 담당자(PIC). None/0=미지정(생성 시 작성자로 대체)
    # 반송(Address not found) 표시. 저장할 때 그 주소가 고객 담당자 명부에도 옮겨 붙는다.
    email_bounced: bool | None = False
    # 답장 분류(MARKETING_REPLY_STATUSES) + 받은 날 + 답장이 알려 준 것.
    reply_status: str | None = ""
    reply_date: str | None = ""
    reply_note: str | None = ""
    reply_email_id: int | None = None


# 홍보 메일에 돌아온 답장의 종류. 값이 곧 다음 할 일을 가른다 — 문의가 온 건은
# 바로 붙고, 나중에 주겠다는 건은 한참 뒤에 다시 찾아가고, 죽은 주소는 명부에서
# 지워야 한다. 빈 값은 "아직 분류하지 않음"(보낸 직후의 상태)이다.
MARKETING_REPLY_STATUSES = ("inquiry", "later", "auto_reply", "invalid", "no_reply")


def _norm_reply_status(v: str | None) -> str:
    v = (v or "").strip()
    return v if v in MARKETING_REPLY_STATUSES else ""


def _marketing_target_name(m: MarketingActivity, cust_names: dict) -> str:
    """활동 대상 표기명 — 연결 고객사가 있으면 그 이름, 없으면 잠정사 자유입력."""
    if m.customer_id and m.customer_id in cust_names:
        return cust_names[m.customer_id]
    return m.prospect_name or "—"


def _marketing_row(m: MarketingActivity, cust_names: dict, user_names: dict) -> dict:
    return {
        "id": m.id,
        "customer_id": m.customer_id,
        "customer": _marketing_target_name(m, cust_names),
        "prospect_name": m.prospect_name or "",
        "is_prospect": not bool(m.customer_id),
        "contact_person": m.contact_person or "",
        "recipient_email": m.recipient_email or "",
        "activity_date": m.activity_date or "",
        "channel": m.channel or "",
        "activity_type": m.activity_type or "",
        "subject": m.subject or "",
        "notes": m.notes or "",
        "next_action_date": m.next_action_date or "",
        "email_bounced": bool(getattr(m, "email_bounced", False)),
        "reply_status": getattr(m, "reply_status", "") or "",
        "reply_date": getattr(m, "reply_date", "") or "",
        "reply_note": getattr(m, "reply_note", "") or "",
        # 메일함에서 찾아낸 답장 원문(있으면 편집창에서 열어 볼 수 있다)과,
        # 그 분류를 기계가 했는지(사람이 확인하면 False 가 된다).
        "reply_email_id": getattr(m, "reply_email_id", None) or 0,
        "reply_auto": bool(getattr(m, "reply_auto", False)),
        "sent_email_id": getattr(m, "sent_email_id", None) or 0,
        "owner_id": m.owner_id or 0,
        "owner": user_names.get(m.owner_id, "") if m.owner_id else "",
    }


def _marketing_scoped(s, user: dict):
    """조회 범위 적용된 MarketingActivity 쿼리. 'own' 역할은 본인 담당 건만."""
    q = s.query(MarketingActivity).order_by(MarketingActivity.id.desc())
    role = user.get("role", "")
    if role != UserRole.ADMIN.value and _scope_for(role) == "own":
        q = q.filter(MarketingActivity.owner_id == (user.get("id") or 0))
    return q


def _contact_emails(c: Customer) -> list[str]:
    """그 담당자 레코드에 적힌 주소 전부(다중값 + 대표 컬럼)."""
    out = [str(x).strip() for x in (getattr(c, "emails", None) or []) if str(x).strip()]
    flat = (c.email or "").strip()
    if flat and flat.lower() not in {m.lower() for m in out}:
        out.append(flat)
    return out


def sync_bounced_email(s, email: str) -> int:
    """반송(Address not found) 표시를 고객 담당자 명부로 옮긴다.

    반송은 활동 한 건의 사정이 아니라 그 **주소**의 사정이다 — 어느 활동에서 표시했든,
    다음에 누가 그 사람에게 보내려 할 때 명부에서 보여야 한다. 그래서 붙는 자리는
    보낸 활동이 가리킨 고객 레코드가 아니라 그 주소를 적어 둔 모든 레코드다(같은
    주소가 회사 안 여러 담당자 줄에 적혀 있을 수 있다).

    상태는 매번 마케팅 활동 표시들로부터 다시 셈한다 — 한 건이라도 반송으로 남아
    있으면 반송 주소이고, 마지막 표시를 지우면 명부에서도 풀린다. 호출 전에 방금
    바꾼 활동을 flush 해 둬야 그 표시가 셈에 든다. 돌려주는 값은 손댄 레코드 수."""
    addr = (email or "").strip()
    if not addr:
        return 0
    key = addr.lower()
    bounced = any(
        (m.recipient_email or "").strip().lower() == key
        for m in s.query(MarketingActivity)
                  .filter(MarketingActivity.email_bounced.is_(True)).all()
    )
    touched = 0
    for c in s.query(Customer).all():
        # 명부에 적힌 철자 그대로를 담는다 — 활동에 대문자로 적혔더라도 명부 줄과 같은
        # 글자로 남아야 두 목록을 눈으로 맞춰 볼 수 있다(비교는 어차피 소문자로 한다).
        same = next((m for m in _contact_emails(c) if m.lower() == key), "")
        if not same:
            continue
        bad = [str(x).strip() for x in (getattr(c, "bad_emails", None) or []) if str(x).strip()]
        marked = key in {b.lower() for b in bad}
        if bounced == marked:
            continue
        # JSON 컬럼은 새 리스트로 갈아 끼워야 변경이 감지된다(제자리 수정 금지).
        c.bad_emails = (bad + [same]) if bounced else [b for b in bad if b.lower() != key]
        touched += 1
    return touched


# ── 일정(Schedule) — 대시보드 카드 내에서 직접 관리 ──────────────────────────
class ScheduleEventCreate(BaseModel):
    date: str | None = ""
    title: str | None = ""
    event_type: str | None = ""
    notes: str | None = ""
    customer_id: int | None = None
    time_start: str | None = ""
    time_end: str | None = ""
    location: str | None = ""
    # online / offline / ""(안 고름). None = 이 칸을 모르는 저장.
    location_mode: str | None = None
    attendees: str | None = ""
    # [{"text": 안건, "result": 그 안건의 결과}] — 번호는 순서가 정한다.
    agenda: list[dict] | None = None
    status: str | None = "planned"
    minutes: str | None = ""
    outcome: str | None = ""
    # 출장(Business trip) 보고서 — 개요 나머지·후속 조치·일정·경비·업체별 메모. 모양은 화면이 정한다.
    trip: dict | None = None


SCHEDULE_STATUSES = ("planned", "done", "cancelled")


def _clean_agenda(raw) -> list[dict]:
    """안건 목록 정리 — 안건·결과가 둘 다 빈 줄은 버린다. cat = 안건 카테고리(선택)."""
    out = []
    for it in raw or []:
        if not isinstance(it, dict):
            continue
        text = str(it.get("text") or "").strip()
        result = str(it.get("result") or "").strip()
        cat = str(it.get("cat") or "").strip()[:40]
        if text or result:
            row = {"text": text, "result": result}
            if cat:
                row["cat"] = cat
            out.append(row)
    return out


def _schedule_apply(e: ScheduleEvent, body: ScheduleEventCreate) -> None:
    """폼 값 → 일정 행(등록·수정 공용)."""
    e.date = body.date or ""
    e.title = (body.title or "").strip()
    e.event_type = body.event_type or ""
    e.notes = body.notes or ""
    e.customer_id = body.customer_id or None
    e.time_start = (body.time_start or "").strip()[:5]
    e.time_end = (body.time_end or "").strip()[:5]
    e.location = (body.location or "").strip()[:200]
    if body.location_mode is not None:
        e.location_mode = body.location_mode if body.location_mode in ("online", "offline") else ""
    e.attendees = (body.attendees or "").strip()
    # 안건을 모르는 화면이 보낸 저장(None)은 적어 둔 안건을 지키게 둔다.
    if body.agenda is not None:
        e.agenda = _clean_agenda(body.agenda)
    e.status = body.status if body.status in SCHEDULE_STATUSES else "planned"
    e.minutes = body.minutes or ""
    e.outcome = body.outcome or ""
    # 출장 보고서를 모르는 저장(None)은 적어 둔 보고서를 지키게 둔다.
    if body.trip is not None:
        e.trip = body.trip


def _schedule_row(e: ScheduleEvent, cust_names: dict, user_names: dict) -> dict:
    return {
        "id": e.id,
        "date": e.date or "",
        "title": e.title or "",
        "event_type": e.event_type or "",
        "notes": e.notes or "",
        "time_start": getattr(e, "time_start", None) or "",
        "time_end": getattr(e, "time_end", None) or "",
        "location": getattr(e, "location", None) or "",
        "location_mode": getattr(e, "location_mode", None) or "",
        "attendees": getattr(e, "attendees", None) or "",
        "agenda": _clean_agenda(getattr(e, "agenda", None)),
        "status": getattr(e, "status", None) or "planned",
        "minutes": getattr(e, "minutes", None) or "",
        "outcome": getattr(e, "outcome", None) or "",
        "trip": getattr(e, "trip", None) if isinstance(getattr(e, "trip", None), dict) else {},
        "customer_id": e.customer_id,
        "customer": cust_names.get(e.customer_id, "") if e.customer_id else "",
        "owner_id": e.owner_id or 0,
        "owner": user_names.get(e.owner_id, "") if e.owner_id else "",
    }


def _schedule_guard(e: ScheduleEvent, user: dict) -> None:
    """작성자(owner) 또는 admin·편집 범위 all 역할만 수정·삭제 가능."""
    if _edits_any_deal(user):
        return
    if (e.owner_id or 0) != (user.get("id") or 0):
        raise HTTPException(status_code=403, detail="작성자(PIC)만 이 일정을 수정·삭제할 수 있습니다.")


# ── Finance: 지급대장(payables) + 수입대장(incomes) + 재무 집계 ────────────────
# 컨설팅비는 프로젝트 매출에서 산출되는 지급이라 나머지 운영비와 성격이 다르다 —
# Outflow 에서도 제 갈래(Consulting fee)를 따로 갖는다.
# 클레임 비용(당사 부담 + 현금 지급) 분류 — 손익의 운영비 줄과 지급대장에서 같은 이름으로
# 선다. 상계로 정산한 몫은 여기 오지 않는다(그건 매출 차감이다).
CLAIM_CATEGORY = "클레임"
FINANCE_CATEGORIES = ["거래선지급", "컨설팅비", "임차료", "급여", "공과금", "수수료", "세금",
                      CLAIM_CATEGORY, "경비정산", "기타"]
# 기타 수입 분류 — 프로젝트 매출(AR)이 아닌 입금.
# 투자금은 통장에 들어오지만 매출이 아니다(자본 유입) — 손익표는 이 분류를 수익에서 뺀다.
FINANCE_INCOME_CATEGORIES = ["이자수입", "환급", "투자금", "잡수입", "기타"]

# ── 해외 타발송금 수취수수료 ──────────────────────────────────────────────────
# 외화가 들어올 때 은행이 떼는 건당 정액. 원화로 매겨지므로 입금 통화로는 그날 환율만큼
# 달라진다($8,200 보내면 $8,193.18 이 들어오고, 그 차액이 이것이다).
# 수금 등록(ar)과 지출 집계(finance) 두 곳이 같은 값·같은 환율을 봐야 해서 여기 둔다.
INBOUND_FEE_KRW = 10_000.0
INBOUND_FEE_CATEGORY = "수수료"

_DAY_RATE_CACHE: dict[tuple[str, str], tuple[float, str]] = {}


def day_base_rate(day: str, cur: str) -> tuple[float, str]:
    """그날의 매매기준율(1 cur = ? KRW) → (환율, 실제 고시일). 실패하면 (고정환율, "")."""
    from services.fx import get_rates

    cur = (cur or "USD").upper()
    if cur == "KRW":
        return 1.0, ""
    key = (day, cur)
    if key in _DAY_RATE_CACHE:
        return _DAY_RATE_CACHE[key]
    row, used, _err = get_rates(day, cur)
    out = ((float(row["base"]) / float(row.get("unit") or 1), used) if row and row.get("base")
           else (usd_krw_rate() if cur == "USD" else 1.0, ""))
    _DAY_RATE_CACHE[key] = out
    return out


def inbound_fee_in(cur: str, day: str) -> tuple[float, float, str]:
    """그날 그 통화로 환산한 수취수수료 → (수수료, 적용환율, 고시일). 원화면 (0, 1, "").

    금액이 건마다 다른 이유가 여기 다 들어 있다 — 정액은 원화 쪽이고, 외화 금액은 그날
    고시로 나눈 결과다. 그래서 호출부는 산출근거를 그대로 적어 둘 수 있다.
    """
    cur = (cur or "").upper()
    if not cur or cur == "KRW" or not day:
        return 0.0, 1.0, ""
    rate, used = day_base_rate(day, cur)
    return (round(INBOUND_FEE_KRW / rate, 2) if rate else 0.0), rate, used
FINANCE_RECURRENCES = {"none", "monthly", "quarterly", "yearly"}


class FinancePayableIn(BaseModel):
    category: str | None = "기타"
    counterparty: str | None = ""
    vendor_id: int | None = None
    # 이 지급이 걸린 프로젝트(RFQ) — 컨설팅 수수료가 어느 딜의 매출에서 나왔는지.
    rfq_id: int | None = None
    description: str | None = ""
    amount: float | None = 0.0          # 지급 총액(공급가액 + 부가세)
    vat_amount: float | None = 0.0      # 총액에 포함된 부가세(매입세액)
    currency: str | None = "KRW"
    # 외화 지급에 적용한 환율(1 외화 = ? KRW). 원화 건은 비운다.
    fx_rate: float | None = None
    bill_date: str | None = ""
    due_date: str | None = ""
    recurrence: str | None = "none"
    recur_until: str | None = ""
    # 이 비용이 걸리는 기간 'YYYY-MM' — 여러 달을 덮는 고지서를 그 달들에 나눠 싣는다.
    accrual_from: str | None = ""
    accrual_to: str | None = ""
    notes: str | None = ""
    # 보낼 계좌. None 이면(이 칸을 모르는 화면이 보낸 저장) 저장된 값을 그대로 둔다.
    bank_name: str | None = None
    bank_account: str | None = None
    bank_holder: str | None = None


class FinancePayablePayIn(BaseModel):
    """납부 표시 토글. occurrence 를 주면(반복 항목의 특정 회차일) 그 회차만 토글."""
    paid: bool = True
    occurrence: str | None = None
    # 실제 납부일(YYYY-MM-DD). 예정일과 다를 수 있어 별도로 받는다. 미지정 시 오늘.
    paid_on: str | None = None


class FinanceIncomeIn(BaseModel):
    """기타 수입 등록/수정 — FinancePayableIn 의 수입측 대응."""
    category: str | None = "기타"
    counterparty: str | None = ""
    customer_id: int | None = None
    description: str | None = ""
    amount: float | None = 0.0
    currency: str | None = "KRW"
    due_date: str | None = ""
    recurrence: str | None = "none"
    recur_until: str | None = ""
    notes: str | None = ""


def _finance_payable_paid_on(p: FinancePayable, iso: str) -> bool:
    """해당 회차일(iso)이 납부 완료인지. 반복은 paid_dates, 일회성은 paid 플래그."""
    if (p.recurrence or "none") == "none":
        return bool(p.paid)
    return iso in (p.paid_dates or [])


def _finance_payable_row(p: FinancePayable, vendor_names: dict, user_names: dict) -> dict:
    return {
        "id": p.id,
        "category": p.category or "기타",
        "counterparty": p.counterparty or (vendor_names.get(p.vendor_id, "") if p.vendor_id else ""),
        "vendor_id": p.vendor_id,
        "description": p.description or "",
        "amount": round(p.amount or 0, 2),
        # 총액에 포함된 부가세와 그 나머지(공급가액) — 결산·부가세 화면이 쓰는 값.
        "vat_amount": round(getattr(p, "vat_amount", None) or 0, 2),
        "supply_amount": round((p.amount or 0) - (getattr(p, "vat_amount", None) or 0), 2),
        "currency": p.currency or "KRW",
        "bill_date": p.bill_date or "",
        "due_date": p.due_date or "",
        "recurrence": p.recurrence or "none",
        "recur_until": p.recur_until or "",
        # 이 비용이 걸리는 기간(YYYY-MM) — 비어 있으면 청구일 한 달에 통째로 선다.
        "accrual_from": getattr(p, "accrual_from", None) or "",
        "accrual_to": getattr(p, "accrual_to", None) or "",
        "paid": bool(p.paid),
        # 반복 항목의 paid_date 는 '가장 최근 실제 납부일'(회차일이 아님).
        "paid_date": (p.paid_date or "") if (p.recurrence or "none") == "none"
                     else max((getattr(p, "payments", None) or {}).values(), default=""),
        "paid_dates": list(p.paid_dates or []),
        # {회차일: 실제 납부일} — 예정일과 다른 날 납부한 이력.
        "payments": dict(getattr(p, "payments", None) or {}),
        # 이 지급이 걸린 프로젝트(컨설팅 수수료 등) — 목록에서 그 딜로 가는 링크용.
        "rfq_id": getattr(p, "rfq_id", None) or 0,
        # 외화 지급에 적용한 환율(1 외화 = ? KRW). 미입력이면 0 — 화면이 '아직 안 정해졌다'로 읽는다.
        "fx_rate": float(getattr(p, "fx_rate", None) or 0),
        # 이 지급 건에 직접 적은 수취 계좌(비어 있으면 연결 거래선의 계좌를 쓴다).
        "bank_name": getattr(p, "bank_name", None) or "",
        "bank_account": getattr(p, "bank_account", None) or "",
        "bank_holder": getattr(p, "bank_holder", None) or "",
        "notes": p.notes or "",
        "owner_id": p.owner_id or 0,
        "owner": user_names.get(p.owner_id, "") if p.owner_id else "",
    }


def _finance_income_row(r, customer_names: dict, user_names: dict) -> dict:
    """FinanceIncome → 목록 행. 지급대장 행과 같은 키 구성(화면·집계 공용)."""
    amount = round(r.amount or 0, 2)
    settled = bool(r.paid) if (r.recurrence or "none") == "none" else (r.due_date in (r.paid_dates or []))
    who = r.counterparty or (customer_names.get(r.customer_id, "") if r.customer_id else "")
    today_str = date.today().isoformat()
    overdue = (not settled) and bool(r.due_date) and r.due_date < today_str
    return {
        "id": r.id,
        "source": "income",
        "category": r.category or "기타",
        "counterparty": who,
        # 미수 목록(ARRecord 행)과 같은 키도 함께 채운다 — 집계·표가 두 소스를 공용한다.
        "customer": who or "—",
        "ci_no": "",
        "invoice_no": r.description or "",
        "status": "완납" if settled else ("연체" if overdue else "미수"),
        "overdue": overdue,
        "customer_id": r.customer_id,
        "description": r.description or "",
        "amount": amount,
        # 미수 목록과 같은 3열 — 수령 완료면 전액 입금으로 본다.
        "invoice_amount": amount,
        "paid_amount": amount if settled else 0.0,
        "outstanding": 0.0 if settled else amount,
        "currency": r.currency or "KRW",
        "due_date": r.due_date or "",
        "recurrence": r.recurrence or "none",
        "recur_until": r.recur_until or "",
        "paid": bool(r.paid),
        "paid_date": (r.paid_date or "") if (r.recurrence or "none") == "none"
                     else max((getattr(r, "payments", None) or {}).values(), default=""),
        "paid_dates": list(r.paid_dates or []),
        "payments": dict(getattr(r, "payments", None) or {}),
        "notes": r.notes or "",
        "owner_id": r.owner_id or 0,
        "owner": user_names.get(r.owner_id, "") if r.owner_id else "",
    }


def _add_months(d: date, months: int) -> date:
    """월 단위 가산(월말 보정: 없는 날짜는 그 달 마지막 날로)."""
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    import calendar as _cal
    day = min(d.day, _cal.monthrange(y, m)[1])
    return date(y, m, day)


def _finance_occurrences(p: FinancePayable, start: date, end: date) -> list[str]:
    """반복 규칙을 [start, end] 구간에서 회차일(ISO) 목록으로 펼친다. 일회성이면 due_date 1건."""
    base_s = (p.due_date or "").strip()
    if not base_s:
        return []
    try:
        base = date.fromisoformat(base_s[:10])
    except ValueError:
        return []
    rec = p.recurrence or "none"
    if rec == "none":
        return [base.isoformat()] if start <= base <= end else []
    step = {"monthly": 1, "quarterly": 3, "yearly": 12}.get(rec)
    if not step:
        return [base.isoformat()] if start <= base <= end else []
    until = end
    if (p.recur_until or "").strip():
        try:
            until = min(end, date.fromisoformat(p.recur_until[:10]))
        except ValueError:
            pass
    out: list[str] = []
    cur = base
    # 최초 회차가 구간 뒤라도, base 부터 step 씩 전진하며 구간에 드는 회차만 수집(안전 상한).
    guard = 0
    while cur <= until and guard < 600:
        if cur >= start:
            out.append(cur.isoformat())
        cur = _add_months(cur, step)
        guard += 1
    return out


def _finance_receivable_rows(s) -> list[dict]:
    """미수(수금) 집계 — ARRecord 기준. 미수금·연체·거래선(고객)별 표시에 사용."""
    today_str = date.today().isoformat()
    ord_map = {o.id: o for o in s.query(Order).all()}
    cust_names = {c.id: c.name for c in s.query(Customer).all()}
    # 수금 완료일 = 이 P/O(오더)의 11단계 완료일. 오더 수만큼 재조회하지 않도록
    # RFQ 를 한 번에 읽어 매핑한다(견적 경유 연결도 함께 훑는다 — 구 데이터 폴백용).
    rfq_by_id = {q.id: q for q in s.query(RFQ).all()}
    qtn_rfq = {q.id: q.rfq_id for q in s.query(Quotation).all()}

    def _rfq_id_of(order) -> int:
        """오더가 속한 프로젝트(RFQ) id — 직접 연결이 없으면 견적 경유로 찾는다."""
        if not order:
            return 0
        rid = getattr(order, "rfq_id", None) or qtn_rfq.get(getattr(order, "quotation_id", None) or 0)
        return rid or 0

    def _paid_stage_date(order) -> str:
        rfq = rfq_by_id.get(_rfq_id_of(order))
        return (manual_stage_dates(rfq, order).get("10") or "")[:10]

    rows: list[dict] = []
    for r in s.query(ARRecord).all():
        o = ord_map.get(r.order_id)
        cust = cust_names.get(o.customer_id, "—") if o else "—"
        invoice = round(r.invoice_amount or 0, 2)
        paid = round(r.paid_amount or 0, 2)
        # 크레딧 노트로 깎아 준 금액도 받을 돈에서 빠진다 — 상계는 돈이 오가지 않았을
        # 뿐 이미 결제된 것이라, 미수로 남겨 두면 영영 못 받는 잔액으로 쌓인다.
        credit = round(float(getattr(r, "credit_amount", None) or 0), 2)
        outstanding = round(invoice - paid - credit, 2)
        # 상태는 저장된 enum 대신 금액·기일에서 매번 계산한다. 한 번 '연체'로 저장된 뒤
        # 기일을 미루면 옛 상태가 그대로 남는 문제가 있었다(표시가 실제와 어긋남).
        settled = invoice > 0 and outstanding <= 0
        overdue = not settled and bool(r.due_date) and r.due_date < today_str and outstanding > 0
        if settled:
            status = "완납"
        elif overdue:
            status = "연체"
        elif paid > 0:
            status = "일부수금"
        else:
            status = "미수"
        rows.append({
            "id": r.id,
            "order_id": r.order_id,
            # 이 청구서가 속한 프로젝트 — 목록에서 프로젝트 팝업으로 바로 가는 링크용.
            # 한 프로젝트에 고객 P/O(오더)가 여러 건이면 order_id 만으로는 목록에서
            # 프로젝트를 못 찾는다(파이프라인 행은 대표 오더 하나만 들고 있다).
            "rfq_id": _rfq_id_of(o),
            "customer": cust,
            "ci_no": r.ci_no or "",
            "invoice_no": r.invoice_no or "",
            "currency": r.currency or "USD",
            "invoice_amount": invoice,
            "paid_amount": paid,
            "outstanding": outstanding,
            # 청구서 발행일(9단계 대금청구서에 입력). 미입력이면 빈값.
            "invoice_date": (r.invoice_date or "")[:10],
            "due_date": r.due_date or "",
            # 완납일 — 레코드에 기록된 날짜 우선, 없으면 11단계(수금 완료) 일시로 폴백.
            "paid_date": ((r.paid_date or "")[:10] or _paid_stage_date(o)) if settled else "",
            # 이 입금에서 은행이 실제로 떼어간 수취수수료(입금 통화). 0 = 기록 없음.
            "bank_fee": round(float(getattr(r, "bank_fee", None) or 0), 2),
            # 크레딧 노트(클레임 상계)로 깎아 준 금액 — 0 이면 상계 없음.
            "credit_amount": credit,
            "status": status,
            "overdue": bool(overdue),
            # 고객과 "다음 오더 때 받기"로 합의한 청구서 — 연체 알림 대신 이월 알림으로 돈다.
            "carry_next": bool(getattr(r, "carry_next", False)),
        })
    return rows


def _ap_record_rows(s) -> list[dict]:
    """매입(지급) 집계 — APRecord 기준. Finance 지급대장·미지급·캘린더에 사용.

    한 행 = vendor P/O 하나에 대한 우리의 지급 의무. outstanding = 청구액 − 지급액.
    """
    today_str = date.today().isoformat()
    ord_map = {o.id: o for o in s.query(Order).all()}
    cust_names = {c.id: c.name for c in s.query(Customer).all()}
    vendor_names = {v.id: v.name for v in s.query(Vendor).all()}
    po_map = {p.id: p for p in s.query(PurchaseOrder).all()}
    # 오더 → 프로젝트(RFQ). 미수 목록과 같은 이유로 필요하다(대표 오더가 아닌 건도
    # 목록에서 프로젝트를 찾을 수 있어야 한다). 견적 경유 연결도 함께 훑는다.
    qtn_rfq = {q.id: q.rfq_id for q in s.query(Quotation).all()}

    def _rfq_id_of(order) -> int:
        if not order:
            return 0
        return (getattr(order, "rfq_id", None)
                or qtn_rfq.get(getattr(order, "quotation_id", None) or 0) or 0)

    rows: list[dict] = []
    for r in s.query(APRecord).all():
        o = ord_map.get(r.order_id)
        cust = cust_names.get(o.customer_id, "—") if o else "—"
        vendor = vendor_names.get(r.vendor_id, "—")
        po = po_map.get(r.po_id)
        invoice = round(r.invoice_amount or 0, 2)
        paid = round(r.paid_amount or 0, 2)
        outstanding = round(invoice - paid, 2)
        status = _enum_val(r.status)
        overdue = status != ARStatus.PAID and bool(r.due_date) and r.due_date < today_str and outstanding > 0
        rows.append({
            "id": r.id,
            "po_id": r.po_id,
            "order_id": r.order_id,
            "rfq_id": _rfq_id_of(o),
            "po_no": (po.po_no or "") if po else "",
            "vendor": vendor,
            "customer": cust,
            "bill_no": r.bill_no or "",
            "bill_date": (r.bill_date or "")[:10],
            "currency": r.currency or "KRW",
            "invoice_amount": invoice,
            "paid_amount": paid,
            # 실제 지급일 — 예정일과 달리 '돈이 나간 날'. Finance 실적 집계가 이 날짜를 쓴다.
            "paid_date": (r.paid_date or "")[:10],
            "outstanding": outstanding,
            "due_date": r.due_date or "",
            "status": "연체" if overdue else status,
            "overdue": bool(overdue),
            "tax_received": bool(r.tax_received),
            "tax_received_date": r.tax_received_date or "",
            "tax_invoice_no": r.tax_invoice_no or "",
        })
    return rows


# ── Settings: master data (list + create) ─────────────────────────────────────
class ContactIn(BaseModel):
    """고객사·공급사 담당자 1명(회사 1:N). 다중 담당자 등록/수정에 사용."""
    name: str | None = ""
    email: str | None = ""
    phone: str | None = ""
    position: str | None = ""
    is_primary: bool = False


class CustomerCreate(BaseModel):
    name: str
    contact: str | None = ""
    duty: str | None = ""            # 담당 분야(영업·기술·구매…) — 사람에게 붙는 값
    contact_phone: str | None = ""
    email: str | None = ""
    country: str | None = ""
    address: str | None = ""
    tax_id: str | None = ""
    tax_invoice_email: str | None = ""   # 세금계산서 수신 전용 메일
    payment_terms: str | None = ""   # 기본 결제조건
    specialization: str | None = ""  # 주로 무엇을 사는 곳인가(벤더의 취급품목과 같은 자리)
    # 회사 홈페이지(회사 단위). note 와 같은 규약 — None = 건드리지 않음.
    website: str | None = None
    # 회사 소개 요약(회사 단위 — Company info 창에서 편집). None = 건드리지 않음.
    note: str | None = None
    logo: str | None = ""    # 회사 로고 data URL(붙여넣기). None=변경 안 함(수정 시)
    # 회사의 역할(Owner·Ship manager…, 회사 단위). None = 건드리지 않음.
    roles: list[str] | None = None
    # 한 회사에 본사·지사가 여럿이고, 담당자 1명이 여러 이메일·연락처·지역을 가질 수 있어
    # 다중값. 첫 값=대표(문서·메일용).
    addresses: list[str] | None = None
    emails: list[str] | None = None
    phones: list[str] | None = None
    regions: list[str] | None = None


class VendorCreate(BaseModel):
    name: str
    contact: str | None = ""
    duty: str | None = ""            # 담당 분야(영업·기술·구매…) — 사람에게 붙는 값
    contact_phone: str | None = ""
    email: str | None = ""
    specialization: str | None = ""
    # 회사 홈페이지(회사 단위). note 와 같은 규약 — None = 건드리지 않음.
    website: str | None = None
    # 회사 소개 요약(회사 단위 — Company info 창에서 편집). None = 건드리지 않음:
    # 담당자 편집 폼처럼 이 칸을 보내지 않는 곳에서 기존 소개글이 지워지지 않게 한다.
    note: str | None = None
    country: str | None = ""
    address: str | None = ""
    payment_terms: str | None = ""   # 기본 결제조건
    logo: str | None = ""    # 회사 로고 data URL(붙여넣기). None=변경 안 함(수정 시)
    addresses: list[str] | None = None   # 다중 주소(본사·지사, 첫 값=대표)
    emails: list[str] | None = None
    phones: list[str] | None = None
    regions: list[str] | None = None
    # 취급 분류(item_categories.id). None = 이 폼이 그 칸을 안 보냈다는 뜻이라 건드리지
    # 않는다(담당자 편집 폼이 회사 단위 태그를 지우지 않게 — note 와 같은 규약).
    category_ids: list[int] | None = None
    # 대 줄 수 있는 제조사(makers.id). category_ids 와 같은 규약(None = 건드리지 않음).
    maker_ids: list[int] | None = None


class MakerCreate(BaseModel):
    """제조사 등록·수정. 거래선과 같은 칸을 쓴다(담당자 포함)."""
    name: str
    contact: str | None = ""     # 담당자 이름(없으면 회사 대표 창구 줄)
    duty: str | None = ""        # 담당 분야
    email: str | None = ""
    contact_phone: str | None = ""
    country: str | None = ""
    address: str | None = ""
    website: str | None = ""
    specialization: str | None = ""
    note: str | None = None     # None = 건드리지 않음(거래선 note 와 같은 규약)
    logo: str | None = ""       # None = 변경 안 함(수정 시)
    addresses: list[str] | None = None
    emails: list[str] | None = None
    phones: list[str] | None = None
    regions: list[str] | None = None
    category_ids: list[int] | None = None
    # 이 제조사를 대 주는 거래선(회사 이름). 등록 화면이 회사 정보 창과 같은 칸을 세우려면
    # 이 값도 함께 받아야 한다 — 다만 저장되는 자리는 거래선의 'Makers supplied' 다.
    # **등록(POST)에서만 쓴다.** 수정(PUT)은 담당자 한 줄을 고치는 자리이고 이 값은
    # 회사 단위라, 담당자 줄을 고쳤다고 회사의 대리점 명단이 그 줄 기준으로 덮이면 안 된다.
    agencies: list[str] | None = None


class ConsultantCreate(BaseModel):
    """소개자(컨설턴트) 등록·수정. 계좌는 수수료를 낼 때 그대로 쓰는 값이라 함께 받는다."""
    name: str
    company: str | None = ""
    phone: str | None = ""
    email: str | None = ""
    country: str | None = ""
    tax_id: str | None = ""
    bank_name: str | None = ""
    bank_account: str | None = ""
    bank_holder: str | None = ""
    swift: str | None = ""
    default_rate: float | None = 10.0   # 기본 수수료율(%)
    currency: str | None = "KRW"
    notes: str | None = ""


def _serialize_contacts(session, ChildModel, fk_attr: str, parent_id: int) -> list[dict]:
    """회사의 담당자 목록을 프론트 페이로드용 dict 리스트로 직렬화(대표 먼저)."""
    rows = (session.query(ChildModel)
            .filter(getattr(ChildModel, fk_attr) == parent_id)
            .order_by(ChildModel.is_primary.desc(), ChildModel.id).all())
    return [{"name": r.name or "", "email": r.email or "", "phone": r.phone or "",
             "position": r.position or "", "is_primary": bool(r.is_primary)} for r in rows]


def _sync_contacts(session, ChildModel, fk_attr: str, parent, contacts) -> None:
    """회사의 담당자 집합을 교체(delete-all + re-insert)하고, 대표 담당자를 회사의
    flat contact/email/contact_phone 로 미러링한다(기존 모든 소비처 호환).

    contacts=None 이면 변경하지 않는다. 이름·이메일·전화가 모두 빈 항목은 건너뛴다.
    대표 표시가 하나도 없으면 첫 항목을 대표로 삼는다."""
    if contacts is None:
        return
    clean = [c for c in contacts if (c.name or c.email or c.phone or "").strip()]
    session.query(ChildModel).filter(getattr(ChildModel, fk_attr) == parent.id).delete(
        synchronize_session=False)
    session.flush()
    primary = next((c for c in clean if c.is_primary), clean[0] if clean else None)
    for c in clean:
        session.add(ChildModel(**{fk_attr: parent.id}, name=(c.name or "").strip(),
                               email=(c.email or "").strip(), phone=(c.phone or "").strip(),
                               position=(c.position or "").strip(), is_primary=(c is primary)))
    # 대표 담당자를 회사 flat 필드로 미러링(대표 없으면 비운다).
    parent.contact = (primary.name or "").strip() if primary else ""
    parent.email = (primary.email or "").strip() if primary else ""
    parent.contact_phone = (primary.phone or "").strip() if primary else ""


def _mv_list(raw) -> list[str]:
    """다중값 입력(list)을 공백 제거·빈 값 제외한 문자열 리스트로 정규화."""
    return [str(x).strip() for x in (raw or []) if str(x).strip()]


def _apply_multi(obj, emails, phones, regions, addresses=None) -> None:
    """고객/공급사에 다중 주소·이메일·연락처·지역을 저장하고, 각 리스트의 첫 값(대표)을
    flat 컬럼(address/email/contact_phone/country)에 미러링한다.
    기존 소비처(PDF·메일·목록) 호환.

    리스트가 None(미전송)이면 현재 flat 값을 리스트로 승격해 보존한다(빠른등록 호환)."""
    ad = _mv_list(addresses) if addresses is not None else _mv_list([obj.address])
    em = _mv_list(emails) if emails is not None else _mv_list([obj.email])
    ph = _mv_list(phones) if phones is not None else _mv_list([obj.contact_phone])
    rg = _mv_list(regions) if regions is not None else _mv_list([obj.country])
    obj.addresses, obj.emails, obj.phones, obj.regions = ad, em, ph, rg
    obj.address = ad[0] if ad else ""
    obj.email = em[0] if em else ""
    obj.contact_phone = ph[0] if ph else ""
    obj.country = rg[0] if rg else ""


def _multi_out(raw, flat) -> list[str]:
    """GET 응답용 다중값 — JSON 리스트가 비었으면 flat 단일값으로 폴백(기존 레코드 표시)."""
    lst = _mv_list(raw)
    if not lst and (flat or "").strip():
        lst = [flat.strip()]
    return lst


class VesselCreate(BaseModel):
    name: str
    imo: str | None = ""
    vessel_type: str | None = ""
    ais_flag: str | None = ""
    customer_id: int | None = None
    engine_type: str | None = ""
    hull_no: str | None = ""
    # None = 이 칸을 건드리지 않는다(선주·관리사를 모르는 옛 화면이 저장해도 지워지지 않게).
    registered_owner: str | None = None
    ism_manager: str | None = None
    owner_checked: str | None = None


class ItemMasterSave(BaseModel):
    part_no: str
    description: str | None = ""
    maker: str | None = ""
    origin: str | None = ""
    unit: str | None = "PCS"
    hs_code: str | None = ""
    std_price: float | None = 0.0
    item_type: str | None = "part"   # 'part'=물품, 'service'=용역
    category_id: int | None = None   # 분류 노드 id(가장 깊은 선택). None=미분류


class ItemCategorySave(BaseModel):
    name: str
    parent_id: int | None = None     # None=대분류(level 1)
    sort_order: int | None = 0
    active: bool | None = True


class UserSave(BaseModel):
    username: str
    email: str | None = ""
    password: str | None = None
    role: str = "sales"
    is_active: bool = True


class CompanyProfile(BaseModel):
    company_name_en: str | None = ""
    company_name_kr: str | None = ""
    address: str | None = ""            # 국문 주소
    address_en: str | None = ""         # 영문 주소
    business_no: str | None = ""
    phone: str | None = ""
    general_email: str | None = ""
    sales_email: str | None = ""
    tax_email: str | None = ""
    website: str | None = ""
    bank_name: str | None = ""          # 국내계좌 은행명
    bank_account: str | None = ""       # 국내계좌 번호
    bank_holder: str | None = ""        # 국내계좌 예금주
    fx_bank_name: str | None = ""       # 외화계좌 은행명
    fx_bank_account: str | None = ""    # 외화계좌 번호
    fx_bank_holder: str | None = ""     # 외화계좌 예금주
    fx_bank_address: str | None = ""    # 외화계좌 은행 주소(해외 송금용 — PI "Bank Name & Address")
    swift: str | None = ""              # 외화계좌 SWIFT
    tagline: str | None = ""
    email_signature: str | None = ""   # 이메일 본문 하단 공용 서명(비우면 기본 서명)


_COMPANY_CONFIG = ROOT / "config" / "company.json"


# 회사 프로필은 DB(app_settings)에 둔다 — services.company_profile 참고.
# 파일에 쓰던 시절에는 배포·재시작마다 저장한 값이 사라졌다(컨테이너 디스크는 임시).
def _read_company_profile() -> dict:
    from services.company_profile import read_company_profile
    return read_company_profile()


def _write_company_profile(data: dict) -> None:
    from services.company_profile import write_company_profile
    write_company_profile(data)


class RolePermSave(BaseModel):
    role: str
    perms: dict
    scope: str = "all"
    edit_scope: str = "own"
    download: bool = True


class PasswordChangeReq(BaseModel):
    old_password: str
    new_password: str


# ── Write actions ─────────────────────────────────────────────────────────────




class VendorRfqCreate(BaseModel):
    vendor_id: int


class VendorRfqPreviewRequest(BaseModel):
    vendor_ids: list[int]
    lang: str = "en"
    notes: str = ""
    rfq_no_mode: str = "auto"   # 케이마리스 RFQ No. 발번: auto/manual
    rfq_no: str = ""            # manual 일 때 직접 입력값
    items: list[dict] | None = None   # 발신 화면에서 선택·편집한 품목(없으면 RFQ 원본)


class VendorRfqXlsxRequest(BaseModel):
    items: list[dict] | None = None   # 선택·편집한 품목(없으면 RFQ 원본)


class VendorRfqSendItem(BaseModel):
    vendor_id: int
    to: str = ""
    subject: str
    body: str


class VendorRfqSendRequest(BaseModel):
    items: list[VendorRfqSendItem]
    rfq_no_mode: str = "auto"
    rfq_no: str = ""
    sent_at: str = ""        # 발신 일시 "YYYY-MM-DDTHH:MM"(비우면 현재)
    rfq_items: list[dict] | None = None   # 선택·편집한 품목(없으면 RFQ 원본을 그대로 저장)


class VendorRfqUpdate(BaseModel):
    vendor_id: int | None = None
    sent_date: str | None = None
    sent_at: str | None = None
    sent_to_email: str | None = None
    status: str | None = None
    items: list[dict] | None = None


class VendorRfqEmailPreviewReq(BaseModel):
    lang: str = "en"


class VendorRfqEmailSendReq(BaseModel):
    to: str
    subject: str
    body: str
    format: str = "xlsx"   # 첨부 포맷: xlsx | pdf
    lang: str = "en"
    note: str = ""
    cc: str = ""            # 참조(CC) 수신자(쉼표 구분)
    from_email: str = ""    # 발신자 override(빈값이면 SMTP_FROM)


class VendorQuoteCreate(BaseModel):
    vendor_rfq_id: int
    vendor_quote_no: str
    amount: float | None = None
    currency: str = "USD"
    received_date: str | None = None
    received_at: str | None = None     # 견적 수신 일시 "YYYY-MM-DDTHH:MM"(비우면 현재)
    valid_until: str | None = None     # 견적 유효기간 "YYYY-MM-DD"
    notes: str = ""
    items: list[dict] | None = None
    terms: dict | None = None
    fx_rate: float | None = None       # 적용 환율(1 USD = ? KRW). 매매기준율/직접입력
    source_files: list[dict] = []      # Auto-fill 소스 파일 메타(영구 보관)


class LineAwardIn(BaseModel):
    """라인 하나의 매입처 채택. vendor_quote_id 를 비우면 그 줄의 채택을 취소한다."""
    lid: str
    vendor_quote_id: int | None = None
    # 그 견적이 이 줄에 낸 대안 중 몇 번째인가(0부터). 대안이 없는 줄은 비운다.
    alt: int | None = None
    reason: str | None = ""


class LineAwardsSave(BaseModel):
    """보낸 줄만 반영한다(부분 저장) — 비교표에서 한 줄만 바꿔도 나머지는 건드리지 않게."""
    awards: list[LineAwardIn] = []


class VendorQuoteUpdate(BaseModel):
    vendor_quote_no: str | None = None
    received_date: str | None = None
    received_at: str | None = None
    valid_until: str | None = None     # "" 을 보내면 지운다
    currency: str | None = None
    notes: str | None = None
    items: list[dict] | None = None
    terms: dict | None = None
    fx_rate: float | None = None
    source_files: list[dict] | None = None  # 보내면 소스 파일 메타 전체 교체




# ── K-Maris RFQ No. 이연 발번 ──────────────────────────────────────────────
# 케이마리스 RFQ No.는 Vendor RFQ 발신 시점에 부여한다. 그 전까지는 임시 토큰
# (TMP-...)을 보유하며, 사용자에게는 "미발급"으로 표시된다.
_RFQ_TMP_PREFIX = "TMP-"


def _rfq_unassigned(rfq_no) -> bool:
    return (not rfq_no) or str(rfq_no).startswith(_RFQ_TMP_PREFIX)


def _rfq_no_disp(rfq_no) -> str:
    """사용자 표시용: 미발급(임시 토큰/빈값)이면 '-'."""
    return "-" if _rfq_unassigned(rfq_no) else rfq_no


def _new_tmp_rfq_no(session) -> str:
    while True:
        cand = _RFQ_TMP_PREFIX + secrets.token_hex(5)
        if not session.query(RFQ).filter_by(rfq_no=cand).first():
            return cand


def _next_kmaris_rfq_no(session) -> str:
    """자동 채번 K-Maris RFQ No. — 'KMS-RFQ-yymm-nnn'. 이번 달(KST) 마지막 순번 +1.
    RFQ.rfq_no 와 VendorRFQ.kmaris_rfq_no(벤더별 고유 번호) 양쪽을 모두 세어 충돌을 막는다."""
    yymm = (datetime.utcnow() + timedelta(hours=9)).strftime("%y%m")
    prefix = f"KMS-RFQ-{yymm}-"
    mx = 0
    rows = list(session.query(RFQ.rfq_no).filter(RFQ.rfq_no.like(prefix + "%")).all())
    rows += list(session.query(VendorRFQ.kmaris_rfq_no)
                 .filter(VendorRFQ.kmaris_rfq_no.like(prefix + "%")).all())
    for (no,) in rows:
        tail = str(no or "")[len(prefix):]
        if tail.isdigit():
            mx = max(mx, int(tail))
    return f"{prefix}{mx + 1:03d}"


def _kmaris_rfq_no_taken(session, no: str) -> bool:
    """RFQ.rfq_no 또는 VendorRFQ.kmaris_rfq_no 로 이미 사용 중인 번호인지."""
    if session.query(RFQ).filter_by(rfq_no=no).first():
        return True
    if session.query(VendorRFQ).filter_by(kmaris_rfq_no=no).first():
        return True
    return False


def _assign_vrfq_no(session, mode: str = "auto", manual: str = "") -> str:
    """Vendor RFQ 1건에 부여할 K-Maris RFQ No. 를 계산한다(레코드에 직접 저장은 호출측에서).
    - manual: 입력값이 있으면 그 값(중복 검사). 비우면 자동 채번으로 폴백.
    - auto: 다음 순번 자동 생성."""
    manual = (manual or "").strip()
    if mode == "manual" and manual:
        if _kmaris_rfq_no_taken(session, manual):
            raise HTTPException(status_code=400, detail=f"이미 존재하는 RFQ No.입니다: {manual}")
        return manual
    return _next_kmaris_rfq_no(session)


def _next_kmaris_quotation_no(session) -> str:
    """자동 채번 Quotation No. — 'KMS-QUO-yymm-nnn'. 이번 달(KST) 마지막 순번 +1."""
    yymm = (datetime.utcnow() + timedelta(hours=9)).strftime("%y%m")
    prefix = f"KMS-QUO-{yymm}-"
    mx = 0
    for (no,) in session.query(Quotation.qtn_no).filter(Quotation.qtn_no.like(prefix + "%")).all():
        tail = str(no or "")[len(prefix):]
        if tail.isdigit():
            mx = max(mx, int(tail))
    return f"{prefix}{mx + 1:03d}"


def _next_kmaris_po_no(session) -> str:
    """자동 채번 K-Maris (Vendor) P/O No. — 'KMS-ORD-yymm-nnn'. 이번 달(KST) 마지막 순번 +1.
    (벤더에 발주하는 우리 주문서라 ORD 프리픽스 사용.)"""
    yymm = (datetime.utcnow() + timedelta(hours=9)).strftime("%y%m")
    prefix = f"KMS-ORD-{yymm}-"
    mx = 0
    for (no,) in session.query(PurchaseOrder.po_no).filter(PurchaseOrder.po_no.like(prefix + "%")).all():
        tail = str(no or "")[len(prefix):]
        if tail.isdigit():
            mx = max(mx, int(tail))
    return f"{prefix}{mx + 1:03d}"


def _assign_rfq_no(session, rfq, mode: str = "auto", manual: str = "") -> str:
    """미발급 RFQ 에 K-Maris RFQ No. 를 부여한다.
    - manual: 입력값이 있으면 그 값(중복 검사). 비우면 그대로 미발급 유지.
    - auto: 'KMS-RFQ-yymm-nnn' 다음 순번을 자동 생성."""
    if not _rfq_unassigned(rfq.rfq_no):
        return rfq.rfq_no
    manual = (manual or "").strip()
    if mode == "manual":
        if manual:
            if session.query(RFQ).filter_by(rfq_no=manual).first():
                raise HTTPException(status_code=400, detail=f"이미 존재하는 RFQ No.입니다: {manual}")
            rfq.rfq_no = manual
    else:  # auto
        rfq.rfq_no = _next_kmaris_rfq_no(session)
    return rfq.rfq_no


class RfqItemIn(BaseModel):
    part_no: str = ""
    description: str = ""
    type: str | None = ""        # 엔진/부품 타입(예: H35DF)
    serial_no: str | None = ""   # 시리얼 번호
    # 제조사 — 메이커 명부에서 고르거나 직접 적는다. 자유 텍스트로 두는 이유는 품목
    # 마스터의 maker 칸과 같다: 고객이 물어오는 부품의 제조사가 우리 명부보다 늘 넓다.
    maker: str | None = ""
    # 부품 등급 — Genuine / OEM / Aftermarket / Reconditioned / Used. 화면은 닫힌 목록에서
    # 고르게 하지만 서버는 값을 강제하지 않는다: 목록이 늘어날 때 옛 딜이 막히지 않게.
    grade: str | None = ""
    qty: float = 1
    # 수량 단위(EA·SET·BTL…) — 고객 RFQ 에 적힌 그대로. 비어 있어도 된다.
    unit: str | None = ""
    remark: str | None = ""
    # 품목 분류(선택) — 입력 단계에서 고르면 저장 시 품목 마스터 분류로 반영된다.
    category_id: int | None = None
    # 용역이 닿은 선박 계통(선택) — 건마다 달라지므로 라인에만 둔다(PoWorkItem 참고).
    applied_to: int | None = None
    # 옵션 표시행(row_kind="option") — 품목이 아니라 그 아래 품목들을 묶는 제목 행.
    # 값을 흘려보내지 않으면 견적에서 나눠 둔 옵션이 발주·요청서로 넘어오며 풀린다.
    row_kind: str | None = ""
    # 라인 ID — 이 줄이 딜 안에서 갖는 불변의 이름(L01·L02…). 화면은 받은 값을 그대로
    # 돌려보내고, 새 줄이면 비워 둔다(서버가 assign_line_ids 로 붙인다).
    lid: str | None = ""


class RfqSourceFileIn(BaseModel):
    """Auto-fill 로 업로드·추출한 소스 파일 메타(파일명·아이템수·시각)."""
    name: str = ""
    media_type: str | None = ""
    item_count: int = 0
    at: str | None = ""


def clean_source_files(src) -> list[dict]:
    """Auto-fill 소스 파일 메타 정규화(dict/Pydantic 객체 모두 허용).
    파일명 없는 항목은 제외하고, 시각이 비면 현재(KST)로 채운다.
    RFQ(1단계)·Vendor Quote(3단계)·P/O(5단계) 공용."""
    out: list[dict] = []
    for f in (src or []):
        if isinstance(f, dict):
            name = (f.get("name") or "").strip()
            media = (f.get("media_type") or "").strip()
            cnt = f.get("item_count", 0)
            at = (f.get("at") or "").strip()
        else:
            name = (getattr(f, "name", "") or "").strip()
            media = (getattr(f, "media_type", "") or "").strip()
            cnt = getattr(f, "item_count", 0)
            at = (getattr(f, "at", "") or "").strip()
        if not name:
            continue
        out.append({
            "name": name,
            "media_type": media,
            "item_count": int(cnt or 0),
            "at": at or _kst_iso(datetime.utcnow()),
        })
    return out


class RfqCreate(BaseModel):
    customer_id: int
    vessel_id: int | None = None
    customer_rfq_no: str | None = ""
    contact_person: str | None = ""    # 고객 담당자
    cc_contact_ids: list[int] = []     # 대표 외에 함께 받은 담당자 레코드 id
    rfq_no: str | None = None          # K-Maris RFQ No. 수동 지정(비우면 자동 채번)
    received_at: str | None = None     # RFQ 수신 일시 "YYYY-MM-DDTHH:MM"(비우면 현재)
    project_title: str | None = ""
    work_type: str | None = "부품공급"
    request_channel: str | None = ""   # 고객 요청 수단: Email/Phone/SMS/WhatsApp/WeChat 등
    consultant_id: int | None = None   # 소개자(컨설턴트). 0/None = 없음
    consultant_rate: float | None = None  # 이 딜만의 수수료율(%). 비우면 컨설턴트 기본율
    notes: str | None = ""             # 내부 메모(자유 서술)
    items: list[RfqItemIn] = []
    source_files: list[RfqSourceFileIn] = []   # Auto-fill 소스 파일 메타(영구 보관)
    # Copy as new 의 원본 딜 id. 주면 메일 이력 묶음(mail_group_id)을 원본과 잇는다.
    # 복사본의 수신시각은 복사한 시각이다 — 원본 시각을 옮겨 적으면 프로젝트 번호
    # (수신시각 순 산출)가 원본 바로 뒤로 끼어들어 이후 딜 번호가 전부 하나씩 밀린다.
    copy_of: int | None = None


class RfqAssignNo(BaseModel):
    mode: str = "auto"     # auto/manual
    rfq_no: str = ""       # manual 일 때 직접 입력값


class RfqUpdate(BaseModel):
    """RFQ 헤더 필드 부분 수정. 보낸 필드만 반영(None=변경 안 함)."""
    customer_id: int | None = None
    vessel_id: int | None = None        # 0 → 선박 미지정으로 해제
    customer_rfq_no: str | None = None
    rfq_no: str | None = None           # K-Maris RFQ No. 수동 수정(빈값이면 변경 안 함)
    contact_person: str | None = None
    cc_contact_ids: list[int] | None = None  # 보내면 함께 받은 담당자 목록 전체 교체
    project_title: str | None = None
    work_type: str | None = None
    request_channel: str | None = None  # 고객 요청 수단
    # 소개자(컨설턴트). 0 → 연결 해제. None → 변경 안 함(다른 필드와 같은 규약).
    consultant_id: int | None = None
    # 이 딜만의 수수료율(%). 음수 → 비우기(컨설턴트 기본율로 되돌림).
    consultant_rate: float | None = None
    notes: str | None = None            # 내부 메모(자유 서술)
    received_at: str | None = None      # "YYYY-MM-DDTHH:MM"
    assignee_id: int | None = None      # 담당자(PIC) = created_by. 0 → 미지정 해제
    items: list[RfqItemIn] | None = None  # 보내면 품목 전체 교체
    # 재요청 RFQ 의 이름 없는 줄을 앞선 RFQ 의 품목과 자동으로 이을까. 사람이 줄마다 "다른 품목"
    # 까지 정해 보낸 편집기(RFQ 비교 창)는 False — 정한 것을 서버가 다시 묶으면 안 된다.
    match_lines: bool = True
    source_files: list[RfqSourceFileIn] | None = None  # 보내면 소스 파일 메타 전체 교체


class RfqRoundAdd(BaseModel):
    """같은 딜에 다시 온 RFQ(#2~). 비운 항목은 앞선 RFQ 의 값을 물려받지 않는다(품목 제외)."""
    received_at: str | None = None      # "YYYY-MM-DDTHH:MM"(비우면 현재)
    customer_rfq_no: str | None = ""
    request_channel: str | None = ""
    customer_id: int | None = None      # 이번 RFQ 를 보낸 담당자(비우면 그대로)
    notes: str | None = ""
    items: list[RfqItemIn] = []
    source_files: list[RfqSourceFileIn] = []   # Auto-fill 로 읽은 문서


class RfqLevelUpdate(BaseModel):
    follow_up_level: str


class RfqCancelUpdate(BaseModel):
    """딜 종결(취소/실주) 토글. True=종결(status→LOST), False=재활성(status→RECEIVED).
    단계(stage)는 레코드 기반으로 자동 산출되므로 여기서는 status 만 바꾼다.
    종결 시 사유(reason 코드 + 기타 직접입력 note)를 함께 저장한다."""
    cancelled: bool
    # 사유 코드 — 갈래는 _CLOSE_REASON_SHORT(= web/lib/api.ts 의 CLOSE_REASONS)와 같다.
    # price · slow_response · no_quote · lead_time · direct_deal · schedule · superseded · other
    # 여러 갈래면 쉼표로 이어 보낸다("price,direct_deal").
    reason: Optional[str] = None
    reason_note: Optional[str] = None
    # 종결·재활성이 실제로 일어난 일시 "YYYY-MM-DDTHH:MM"(KST). 비우면 지금.
    # 시스템에 늦게 반영하는 일이 잦아 저장 시각과 사건 시각을 따로 받는다.
    at: Optional[str] = None


class EmailTemplateSave(BaseModel):
    """이메일 템플릿 저장(upsert). scope=user(개인) | company(회사 기본, admin)."""
    scope: str = "user"
    doc_type: str = "vendor_rfq"
    lang: str = "en"
    subject_tpl: str = ""
    body_tpl: str = ""
    options: dict | None = None   # {"item_cols": [...]}
    # 같은 종류·언어의 여러 판 중 어느 것 — 빈 이름이 기본 판이다.
    name: str = ""
    # 이름을 바꿔 저장할 때의 옛 이름(비면 이름 변경 아님).
    rename_from: str | None = None


class EmailTemplatePreviewReq(BaseModel):
    """미저장 템플릿을 샘플 데이터로 렌더해 미리보기."""
    doc_type: str = "vendor_rfq"
    lang: str = "en"
    subject_tpl: str = ""
    body_tpl: str = ""
    options: dict | None = None


class EmailSignatureSave(BaseModel):
    """담당자 개인 이메일 서명 저장. 빈 문자열이면 개인 서명 해제(상위 기본값 사용).
    fields 가 있으면 표(HTML) 서명으로 저장하고 평문판은 자동 생성한다.
    user_id 는 남의 서명을 대신 편집할 때만 쓴다(관리자) — 없으면 본인."""
    lang: str = "en"
    signature: str = ""
    fields: dict | None = None
    user_id: int | None = None


class StageDateUpdate(BaseModel):
    stage: int                 # 1~11
    value: str | None = None   # "YYYY-MM-DDTHH:MM" (KST) 또는 빈값/None → 해제


class StageNoteAdd(BaseModel):
    stage: int                       # 1~11
    text: str
    datetime: str | None = None      # 활동 일시 "YYYY-MM-DDTHH:MM" (KST). 비우면 현재시각
    party: str | None = None         # 소통 상대(회사): 고객사명 / 벤더사명 / 기타
    person: str | None = None        # 소통 상대 담당자: 고객사 담당자 / 벤더사 담당자 / 기타
    channel: str | None = None       # 소통 수단: 이메일 / 통화 / 문자 / 방문 / 기타
    direction: str | None = None     # 방향: in(수신) / out(발신) / 빈값(해당없음)
    star: bool = False               # ★ 우선(회의/후속 표시)
    pic: str | None = None           # 담당자(작성자) username


class StageNoteUpdate(BaseModel):
    stage: int
    index: int                       # 해당 단계 로그 내 인덱스
    text: str
    datetime: str | None = None
    party: str | None = None
    person: str | None = None        # 소통 상대 담당자
    channel: str | None = None
    direction: str | None = None
    star: bool = False
    pic: str | None = None           # 담당자(작성자) username


class StageNoteDelete(BaseModel):
    stage: int
    index: int                 # 해당 단계 로그 내 인덱스


class VendorRfqDeclineBody(BaseModel):
    # '견적 불가(No quote)' 통보 표시 시 함께 받는 일시·사유. 활동로그에 자동 기록된다.
    datetime: str | None = None   # 통보 일시 "YYYY-MM-DDTHH:MM" (KST). 비우면 현재시각
    reason: str | None = None     # 사유(자유 입력)




class CustomerQuoteCreate(BaseModel):
    qtn_no: str | None = None
    currency: str = "USD"
    cost_currency: str | None = None
    round_digits: int | None = None
    margin_pct: float | None = None    # Pricing 밴드 기본 마진(%) — 재편집 시 그대로 복원
    discount_pct: float | None = None
    fx_rate: float | None = None       # 적용 환율(1 USD = ? KRW). 매매기준율/직접입력
    amount: float | None = None
    items: list[dict] | None = None
    sent_at: str | None = None
    valid_until: str | None = None
    remarks: str = ""
    terms: dict | None = None
    vendor_quote_id: int | None = None  # 원가 출처로 선택한 벤더 견적(선택)


class CustomerQuoteUpdate(BaseModel):
    qtn_no: str | None = None
    currency: str | None = None
    cost_currency: str | None = None
    round_digits: int | None = None
    margin_pct: float | None = None
    discount_pct: float | None = None
    fx_rate: float | None = None
    items: list[dict] | None = None
    sent_at: str | None = None
    valid_until: str | None = None
    status: str | None = None
    terms: dict | None = None
    # 원가 출처로 선택한 벤더 견적 id. 명시적으로 보내면(null 포함) 그 값으로 갱신 —
    # 수동입력 전환 시 null 로 링크 해제까지 되게, 갱신은 model_fields_set 로 판별한다.
    vendor_quote_id: int | None = None


class QuotationEmailPreviewReq(BaseModel):
    lang: str = "en"


class QuotationSendReq(BaseModel):
    to: str
    subject: str
    body: str
    doc_type: str = "quotation"
    format: str = "pdf"   # 첨부 포맷: pdf | xlsx
    cc: str = ""            # 참조(CC) 수신자(쉼표 구분)
    from_email: str = ""    # 발신자 override(빈값이면 SMTP_FROM)


# Public surface consumed by routers/*.py (split from this file).
__all__ = [
    "usd_krw_rate",
    "APPayment",
    "APRecord",
    "APSave",
    "_ap_record_rows",
    "ARPayment",
    "ARRecord",
    "ARSave",
    "ARStatus",
    "CommercialInvoice",
    "CommercialInvoiceSave",
    "ContactIn",
    "CustomerContact",
    "VendorContact",
    "_serialize_contacts",
    "_sync_contacts",
    "_apply_multi",
    "_multi_out",
    "Maker",
    "MakerCreate",
    "_mv_list",
    "ProformaInvoice",
    "ProformaInvoiceSave",
    "CompanyProfile",
    "Consultant",
    "ConsultantCreate",
    "Customer",
    "CustomerCreate",
    "CustomerQuoteCreate",
    "CustomerQuoteUpdate",
    "DeliveryProof",
    "Depends",
    "DocumentMilestoneUpdate",
    "File",
    "FollowUpLevel",
    "HTTPException",
    "INTERNAL_STEPS",
    "ItemCategory",
    "ItemCategorySave",
    "ItemMaster",
    "ItemMasterSave",
    "LoginRequest",
    "MarketingActivity",
    "MarketingActivityCreate",
    "MarketingAsset",
    "intro_email_subject",
    "intro_email_body",
    "intro_email_body_tpl",
    "render_marketing_tokens",
    "intro_signature",
    "Form",
    "List",
    "ORDER_STEPS",
    "Order",
    "OrderCreate",
    "OrderStatus",
    "OrderUpdate",
    "PERM_ACTIONS",
    "PERM_MODULES",
    "PERM_VIEW_ONLY",
    "PackingList",
    "PackingListSave",
    "PasswordChangeReq",
    "PurchaseOrder",
    "PurchaseOrderCreate",
    "PurchaseOrderUpdate",
    "Quotation",
    "QuotationEmailPreviewReq",
    "QuotationSendReq",
    "QuotationStatus",
    "RFQ",
    "RFQStatus",
    "RFQ_STEPS",
    "Response",
    "RfqAssignNo",
    "RfqCreate",
    "RfqLevelUpdate",
    "RfqUpdate",
    "RolePermSave",
    "RolePermission",
    "ScheduleEvent",
    "ScheduleEventCreate",
    "FinancePayable",
    "FinancePayableIn",
    "FinancePayablePayIn",
    "FinanceIncome",
    "FinanceIncomeIn",
    "FINANCE_CATEGORIES",
    "FINANCE_INCOME_CATEGORIES",
    "INBOUND_FEE_KRW",
    "INBOUND_FEE_CATEGORY",
    "day_base_rate",
    "inbound_fee_in",
    "FINANCE_RECURRENCES",
    "_finance_income_row",
    "_finance_payable_row",
    "_finance_payable_paid_on",
    "_finance_occurrences",
    "PDF_DOC_MAX_BYTES",
    "parse_rfq_pdf_document",
    "parse_order_pdf_document",
    "_finance_receivable_rows",
    "Claim",
    "ClaimSave",
    "CreditNote",
    "CreditNoteSave",
    "CLAIM_CATEGORY",
    "CLAIM_COST_KINDS",
    "CLAIM_BEARERS",
    "CLAIM_SETTLEMENTS",
    "CLAIM_STATUSES",
    "_ar_outstanding",
    "_ar_recalc_status",
    "_sync_ar_credit",
    "ServiceStageSave",
    "ShippingAdvice",
    "ShippingAdviceSave",
    "ShippingAdviceSend",
    "StageCompleteBody",
    "StageDateUpdate",
    "StageNoteAdd",
    "StageNoteDelete",
    "StageNoteUpdate",
    "TaxInvoiceData",
    "TaxInvoiceSave",
    "UploadFile",
    "User",
    "UserRole",
    "UserSave",
    "Vendor",
    "VendorCreate",
    "VendorPoPreview",
    "VendorPoSend",
    "VendorQuote",
    "VendorQuoteCreate",
    "VendorQuoteUpdate",
    "VendorRFQ",
    "VendorRfqCreate",
    "VendorRfqPreviewRequest",
    "VendorRfqSendRequest",
    "VendorRfqUpdate",
    "VendorRfqEmailPreviewReq",
    "VendorRfqEmailSendReq",
    "VendorRfqXlsxRequest",
    "Vessel",
    "VesselCreate",
    "WorkType",
    "_apply_owner_filter",
    "_ar_status_from_text",
    "_assign_rfq_no",
    "_next_kmaris_rfq_no",
    "_next_kmaris_quotation_no",
    "_next_kmaris_po_no",
    "_base_meta",
    "_coerce_work_type",
    "_cur2",
    "_customer_for_order",
    "_date_iso",
    "_doc_file_response",
    "_doc_filename",
    "_doc_disposition",
    "_doc_vessel_name",
    "_document_detail_payload",
    "_doc_defaults_from",
    "_doc_items_from_quotation",
    "_dual_money",
    "_enum_val",
    "_first_rfq_iso",
    "_fmt_received",
    "_full_perms",
    "_item_view",
    "_items_cost_total",
    "is_option_row",
    "option_blocks",
    "DealLineAward",
    "LINE_ID_KEY",
    "assign_line_ids",
    "deal_line_docs",
    "deal_used_line_ids",
    "line_id_of",
    "index_doc_by_line",
    "doc_line_alts",
    "LineAwardIn",
    "LineAwardsSave",
    "_kst",
    "_kst_iso",
    "_latest_ci",
    "_order_cis",
    "_pod_rows",
    "_pods_complete",
    "_primary_ci",
    "_pick_ci",
    "_sync_pl_items",
    "_latest_pi",
    "_latest_pl",
    "_latest_sa",
    "_latest_tax",
    "_make_jwt",
    "_manual_doc_no",
    "_marketing_row",
    "_marketing_scoped",
    "_norm_reply_status",
    "MARKETING_REPLY_STATUSES",
    "_month_key",
    "_new_tmp_rfq_no",
    "_normalize_perms",
    "_ocr_image_media_type",
    "_order_for_rfq",
    "_project_doc_context",
    "_project_order",
    "_project_pi",
    "_project_quotation",
    "_perms_for",
    "_pipeline_stage",
    "_pipeline_focus",
    "adopt_project_pi",
    "_project_no_for_order",
    "_project_no_map",
    "_deal_state_map",
    "_quotation_total",
    "_order_total",
    "_order_discount",
    "_read_company_profile",
    "_reload_perms",
    "_rfq_for_order",
    "_rfq_no_disp",
    "_sanitize_vendor_rfq_items",
    "_schedule_apply",
    "_schedule_guard",
    "_schedule_row",
    "_scope_for",
    "_search_href",
    "_stage_auto_times",
    "_status_label",
    "_total_amount",
    "_terms_discount",
    "_po_total",
    "_vq_total",
    "_tracking_url",
    "_vendor_po_email_body",
    "_vendor_rfq_email_body",
    "EmailTemplate",
    "EmailMessage",
    "EmailSyncState",
    "EmailTemplateSave",
    "EmailSignatureSave",
    "SIGNATURE_DOC_TYPE",
    "resolve_signature",
    "resolve_signature_fields",
    "signature_html_for",
    "signature_html",
    "signature_text",
    "default_sig_fields",
    "normalize_sig_fields",
    "sig_has_content",
    "html_document",
    "save_signature",
    "EmailTemplatePreviewReq",
    "build_vendor_rfq_email",
    "preview_vendor_rfq_template",
    "vendor_rfq_default_subject_tpl",
    "vendor_rfq_default_body_tpl",
    "VENDOR_RFQ_ITEM_COLS",
    "VENDOR_RFQ_TOKENS",
    "DEFAULT_VENDOR_RFQ_ITEM_COLS",
    "_vessel_for_order",
    "_vrfq_sent_iso",
    "_write_company_profile",
    "app",
    "bcrypt",
    "build_payload",
    "build_po_payload",
    "date",
    "datetime",
    "excel_to_text",
    "extract_text_from_pdf",
    "generate_pdf",
    "generate_po_pdf",
    "generate_tax_xlsx",
    "generate_ci_xlsx",
    "generate_pl_xlsx",
    "generate_pi_xlsx",
    "generate_cn_xlsx",
    "get_current_user",
    "get_session",
    "io",
    "make_vendor_rfq_quote_xlsx",
    "make_document_xlsx",
    "order_tracking_step",
    "os",
    "parse_business_card_image",
    "parse_business_card_pdf_document",
    "parse_order_fields",
    "parse_order_image",
    "parse_rfq_fields",
    "parse_rfq_image",
    "parse_vendor_quote_bytes",
    "parse_vendor_quote_image",
    "parse_vendor_quote_pdf_document",
    "parse_vendor_quote_text",
    "parse_vendor_quote_terms",
    "quotation_email_body",
    "quotation_email_subject",
    "require_token",
    "rfq_tracking_step",
    "send_email",
    "default_from",
    "shipping_advice_email_body",
    "steps_for",
    "sync_bounced_email",
    "text",
    "timedelta",
    "timezone",
]
