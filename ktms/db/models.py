from __future__ import annotations
import enum
import secrets
from datetime import datetime
from sqlalchemy import (
    Boolean, Column, DateTime, Enum as SAEnum,
    Float, ForeignKey, Integer, LargeBinary, String, Text, UniqueConstraint,
)
from sqlalchemy.types import JSON
from db.engine import Base


# ── Enumerations ─────────────────────────────────────────────────────────────

class UserRole(str, enum.Enum):
    ADMIN   = "admin"
    MANAGER = "manager"   # 2026-11-28: 팀장 — 모든 딜 열람·편집, 사용자·권한 관리는 불가
    SALES   = "sales"
    VIEWER = "viewer"


class WorkType(str, enum.Enum):
    PARTS   = "부품공급"
    SERVICE = "서비스"


class RFQStatus(str, enum.Enum):
    RECEIVED = "수신완료"
    SOURCING = "공급사 소싱중"
    QUOTING  = "견적 중"
    SENT     = "이메일 발송 완료"
    ORDERED  = "수주완료"
    LOST     = "실주"


class QuotationStatus(str, enum.Enum):
    DRAFT       = "초안"
    SENT        = "발송완료"
    NEGOTIATING = "협상중"
    WON         = "수주확정"
    LOST        = "실주"
    EXPIRED     = "만료"


class FollowUpLevel(str, enum.Enum):
    A = "A"
    B = "B"
    C = "C"


class OrderStatus(str, enum.Enum):
    RECEIVED  = "오더 수주"
    PO_SENT   = "발주 완료"
    PREPARING = "제조/준비중"
    SHIPPED   = "출고완료"
    IN_TRANSIT = "운송중"
    DELIVERED = "목적지 하차 완료"


class ARStatus(str, enum.Enum):
    OUTSTANDING = "미수"
    PARTIAL     = "일부수금"
    PAID        = "완납"
    OVERDUE     = "연체"


# ── Master tables ─────────────────────────────────────────────────────────────

class User(Base):
    __tablename__ = "users"
    id            = Column(Integer, primary_key=True)
    username      = Column(String(64), unique=True, nullable=False)
    email         = Column(String(128))
    password_hash = Column(String(256), nullable=False)
    role          = Column(SAEnum(UserRole), default=UserRole.SALES)
    is_active     = Column(Boolean, default=True)
    created_at    = Column(DateTime, default=datetime.utcnow)


class RolePermission(Base):
    """역할별 페이지×동작 권한 매트릭스(편집 가능). role=PK, perms=JSON.

    perms 구조: {module: {action: bool}}
      module ∈ dashboard·progress·rfq·po·documents·ar·settings
      action ∈ view·create·edit·delete
    scope: 데이터 범위 "own"(본인 담당만) | "all"(전체) — 조회 범위.
    edit_scope: 편집 범위 "own"(본인이 PIC인 딜만) | "all"(남의 딜도 수정·삭제).
    download: 파일(PDF·XLSX·첨부) 내려받기 허용 — False 면 목록·화면만 본다.
    admin 역할은 항상 전체 권한이므로 저장/적용 대상에서 제외(코드에서 우회)."""
    __tablename__ = "role_permissions"
    role       = Column(String(32), primary_key=True)
    perms      = Column(JSON, default=dict)
    scope      = Column(String(8), default="all")
    edit_scope = Column(String(8), default="own")
    download   = Column(Boolean, default=True)
    updated_at = Column(DateTime, default=datetime.utcnow)


class Customer(Base):
    __tablename__ = "customers"
    id         = Column(Integer, primary_key=True)
    name       = Column(String(200), nullable=False)
    address    = Column(String(400))   # 대표 주소(addresses[0] 미러링)
    contact    = Column(String(100))   # 담당자 이름
    # 담당 분야 — 이 사람이 그 회사 안에서 무엇을 맡고 있는가(영업·기술·구매·경리).
    # 회사가 아니라 사람에게 붙는 값이라 회사 공통정보(Company info)에 들어가지 않는다:
    # 같은 회사에 영업 담당과 기술 담당이 따로 있고, 무엇을 물어보느냐에 따라 메일을
    # 보낼 사람이 갈린다.
    duty          = Column(String(100))
    contact_phone = Column(String(50)) # 대표 연락처(phones[0] 미러링)
    email      = Column(String(200))   # 대표 이메일(emails[0] 미러링)
    tax_id     = Column(String(100))
    tax_invoice_email = Column(String(200))  # 세금계산서 수신 전용 메일(청구서 Bill to 기본값)
    country    = Column(String(100))   # 대표 지역(regions[0] 미러링)
    # 한 회사가 본사·지사 여러 곳을 두거나 담당자 1명이 이메일·연락처·지역을 여러 개 가질 수
    # 있어 다중값으로 보관. flat 컬럼은 각 리스트의 첫 값(대표)을 미러링해 기존
    # 소비처(PDF·메일·목록)와 호환.
    addresses  = Column(JSON, default=list)
    emails     = Column(JSON, default=list)
    phones     = Column(JSON, default=list)
    regions    = Column(JSON, default=list)
    # 보냈다가 "Address not found"(반송)로 되돌아온 주소들. emails 에서 지우지 않고
    # 따로 표시만 해 두는 이유는, 그 주소가 명함·서명에 적혀 있던 값이라 지워 버리면
    # 다음 사람이 같은 주소를 다시 적어 넣고 또 반송을 맞기 때문이다. 주소 자체를
    # 고치면(emails 에서 빠지면) 표시도 함께 사라진다 — 화면은 두 목록의 교집합만 본다.
    bad_emails = Column(JSON, default=list)
    payment_terms = Column(String(200))  # 기본 결제조건(견적 작성 시 기본값으로 사용)
    # 무엇을 사는 곳인가 — 벤더의 '취급품목'과 같은 자리다. 벤더 쪽이 파는 물건을 적는
    # 칸이라면 여기는 사는 쪽의 결: 어떤 선종을 굴리고 주로 무엇을 찾는지 한 줄 요약.
    # 목록에서 두 표가 같은 칸을 같은 자리에 두어 나란히 읽히게 한다.
    specialization = Column(Text)
    website        = Column(String(300))   # 회사 홈페이지(회사 단위)
    # 회사 소개 요약(어떤 선단을 굴리는지, 어디 소속인지). 담당자가 아니라 회사에 딸린
    # 정보라 Company info 창에서 같은 회사 전 레코드에 한 번에 반영한다.
    note       = Column(Text)
    logo       = Column(Text)          # 회사 로고 이미지(data URL, 캡쳐 붙여넣기)
    # 이 회사가 배에 대해 어떤 자리에 있나 — "Owner"·"Ship manager"·"Operator"·
    # "Agent / Broker"·"Other" 중 여럿(선주이면서 직접 관리하는 곳이 흔하다). 회사 단위
    # 값이라 Company info 창에서 같은 회사 전 레코드에 한 번에 넣는다. NULL = 아직 분류 전.
    roles      = Column(JSON)
    # 약칭 — 드라이브 프로젝트 폴더명의 고객사 칸에 쓴다("261107 Everhonest MSC …").
    # 법인명 전체(EVERHONEST MARINE)는 폴더명에 길고, 사람들이 폴더에 써 온 이름도 이쪽이다.
    # 회사 단위 값이라 Company info 창에서 같은 회사 전 레코드에 한 번에 넣는다. 비면 name.
    short_name = Column(String(80))
    created_at = Column(DateTime, default=datetime.utcnow)
    # 처음 등록한 계정(users.id). 요청한 사람을 _core 의 before_insert 훅이 자동으로
    # 찍는다 — 등록 경로(직접 입력·Import·명부 사이 복사·RFQ 자동접수)가 여럿이라 한 곳에서.
    # NULL = 이 칸이 생기기 전에 등록됐거나 사람 없이(자동 작업) 생긴 줄.
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)


class Vendor(Base):
    __tablename__ = "vendors"
    id             = Column(Integer, primary_key=True)
    name           = Column(String(200), nullable=False)
    address        = Column(String(400))   # 대표 주소(addresses[0] 미러링)
    contact        = Column(String(100))   # 담당자 이름
    # 담당 분야 — 이 사람이 그 회사 안에서 무엇을 맡고 있는가(영업·기술·구매·경리).
    # 회사가 아니라 사람에게 붙는 값이라 회사 공통정보(Company info)에 들어가지 않는다:
    # 같은 회사에 영업 담당과 기술 담당이 따로 있고, 무엇을 물어보느냐에 따라 메일을
    # 보낼 사람이 갈린다.
    duty           = Column(String(100))
    contact_phone  = Column(String(50))    # 대표 연락처(phones[0] 미러링)
    email          = Column(String(200))   # 대표 이메일(emails[0] 미러링)
    country        = Column(String(100))   # 대표 지역(regions[0] 미러링)
    addresses      = Column(JSON, default=list)   # 다중 주소(본사·지사, 첫 값=대표)
    emails         = Column(JSON, default=list)   # 다중 이메일(첫 값=대표)
    phones         = Column(JSON, default=list)   # 다중 연락처(첫 값=대표)
    regions        = Column(JSON, default=list)   # 다중 지역(첫 값=대표)
    specialization = Column(Text)
    # 이 회사가 다루는 품목 분류(item_categories.id 목록). 취급품목을 글이 아니라 트리의
    # 자리로 적어 둔 것이다 — 글로만 두면 "marine·spare"처럼 거의 모든 벤더가 쓰는 말이
    # 되어 아무것도 가려내지 못한다(vendor_match 가 df 로 걸러내야 했던 이유).
    #
    # specialization 을 대신하지 않고 나란히 둔다: 저 글에는 트리에 없는 것 — 브랜드와
    # 메이커(MAN B&W·Wärtsilä·Yanmar) — 가 들어 있고, 벤더를 고르는 축의 절반이 그것이다.
    #
    # 회사 단위 값이다(레코드 1 = 담당자 1 이라 같은 회사가 여러 행). note·logo 처럼
    # Company info 창에서 같은 회사 전 레코드에 한 번에 반영한다.
    category_ids   = Column(JSON, default=list)
    # 이 회사가 대 줄 수 있는 제조사(makers.id 목록). 분류가 "무엇을 다루나"라면 이것은
    # "누구 것을 대 주나"다 — 둘은 서로를 대신하지 못한다. 같은 '주기관 예비품'이라도
    # MAN B&W 를 대 주는 곳과 Yanmar 를 대 주는 곳은 다른 회사이고, 1단계 품목표가
    # 제조사를 받아 두므로(rfq.items[].maker) 그 이름으로 물어볼 곳을 되찾을 수 있다.
    #
    # specialization 의 자유 문장이 지금껏 이 일을 대신해 왔지만, 글로 적힌 이름은
    # 표기가 흔들려(MAN B&W / MAN-B&W / MAN Energy Solutions) 되찾는 데 쓸 수 없었다.
    # 회사 단위 값이라 category_ids 처럼 Company info 창에서 한꺼번에 반영한다.
    maker_ids      = Column(JSON, default=list)
    # 이 거래선이 곧 그 제조사다 — 벤더를 거치지 않고 메이커에 직접 물어 사는 경우
    # (2단계 RFQ Sent 의 수신처를 Maker 로 골랐을 때 명부에서 옮겨 심은 줄).
    # maker_ids 와 뜻이 다르다: 저것은 '누구 것을 대 주나'이고 이것은 '이 회사가 곧 그
    # 제조사'다. 견적 수신·P/O·지급은 언제나 거래선을 타고 흐르므로, 메이커 직거래도
    # 여기 한 줄로 서야 그 뒤가 이어진다. NULL = 보통의 거래선.
    maker_id       = Column(Integer, ForeignKey("makers.id"), nullable=True)
    website        = Column(String(300))   # 회사 홈페이지(회사 단위)
    # 회사 소개 요약(무엇을 만드는 회사인지, 어떤 브랜드를 대리하는지). 담당자가 아니라
    # 회사에 딸린 정보라 Company info 창에서 같은 회사 전 레코드에 한 번에 반영한다.
    note           = Column(Text)
    payment_terms  = Column(String(200))  # 기본 결제조건(견적 작성 시 기본값으로 사용)
    logo           = Column(Text)          # 회사 로고 이미지(data URL, 캡쳐 붙여넣기)
    # 대금을 보낼 계좌(회사 단위 — 같은 이름의 담당자 줄 전부에 같은 값). 매입 청구(AP)를
    # 지급할 때 Finance 캘린더의 상세 창이 보여 주고, 그 창에서 고친다.
    bank_name      = Column(String(120))
    bank_account   = Column(String(120))
    bank_holder    = Column(String(120))   # 예금주(회사명과 다를 수 있다)
    bank_swift     = Column(String(40))    # 해외 송금용 SWIFT/BIC
    created_at     = Column(DateTime, default=datetime.utcnow)
    created_by     = Column(Integer, ForeignKey("users.id"), nullable=True)  # 처음 등록한 계정(Customer 주석)


class Maker(Base):
    """제조사(메이커) — 물건을 만든 회사.

    거래선(Vendor)과 다른 축이다. 같은 MAN B&W 부품을 여러 거래선이 판다 — 거래선은
    '어디서 사는가'이고 메이커는 '누가 만들었는가'라, 하나가 다른 하나를 대신하지
    못한다. 품목 마스터의 maker 칸이 지금까지 자유 텍스트로 들고 있던 자리다.

    담당자는 거래선과 같은 규약으로 둔다 — 레코드 1건 = 담당자 1명. 메이커에도 물어볼
    사람이 있다(대리점이 없는 브랜드의 기술문의, 단종품 확인, 정품 여부). 그 창구가
    영업과 기술로 갈리는 것도 거래선과 같아서, 회사 밑에 사람을 여럿 달 수 있어야 한다.
    회사 단위 값(주소·홈페이지·분류·소개·로고)은 같은 이름의 레코드 전부에 한꺼번에
    반영한다(Company info) — 거래선·고객과 같은 장치를 그대로 쓴다.

    **makers.id 는 회사가 아니라 그 레코드(담당자 한 줄)를 가리킨다.** 거래선의
    '대 줄 수 있는 제조사'(Vendor.maker_ids)와 메이커-거래선 링크(Vendor.maker_id)가
    이 id 를 들고 있으므로, 담당자 줄을 지울 때는 같은 회사의 남은 줄로 그 참조를 옮겨
    준다(routers/settings.delete_maker). 고르는 화면은 회사 이름으로 중복을 걷어내
    한 회사를 한 번만 보여 준다(MakerCell.useMakerCompanies).

    메이커에 직접 물어보는 일은 있다(대리점이 없는 브랜드, 단종품 문의). 그때는 그
    메이커가 이 명부에 남은 채로 거래선 명부에도 한 줄 선다(Vendor.maker_id 가 그
    둘을 잇는다) — 견적 수신·P/O·지급이 모두 거래선을 타고 흐르기 때문이다. 이 표는
    여전히 '누가 만들었나'만 답하고, '어디서 사는가'는 거래선이 답한다.
    """
    __tablename__ = "makers"
    id             = Column(Integer, primary_key=True)
    name           = Column(String(200), nullable=False)
    # 본사 소재지 — 품목의 원산지(origin)를 정할 때 근거가 되는 값이라 첫 칸에 둔다.
    country        = Column(String(100))   # 대표 지역(regions[0] 미러링)
    address        = Column(String(400))   # 대표 주소(addresses[0] 미러링)
    # 담당자 — 거래선과 같은 칸(레코드 1건 = 담당자 1명). 비어 있으면 회사 대표 창구다
    # (기술문의 주소·본사 대표번호). 그래서 담당자가 없는 메이커도 줄 하나로 선다.
    contact        = Column(String(100))   # 담당자 이름
    duty           = Column(String(100))   # 담당 분야(영업·기술·A/S)
    email          = Column(String(200))
    contact_phone  = Column(String(50))
    addresses      = Column(JSON, default=list)
    emails         = Column(JSON, default=list)
    phones         = Column(JSON, default=list)
    regions        = Column(JSON, default=list)
    website        = Column(String(300))
    specialization = Column(Text)          # 무엇을 만드는 회사인가(브랜드·기종 한 줄)
    # 이 회사가 만드는 품목 분류(item_categories.id, 중분류까지) — 거래선의 같은 칸과
    # 규약이 같다. 다만 뜻이 다르다: 거래선은 '물어볼 수 있는 곳', 메이커는 '만든 곳'.
    category_ids   = Column(JSON, default=list)
    note           = Column(Text)          # 회사 소개 요약
    logo           = Column(Text)          # 회사 로고(data URL)
    created_at     = Column(DateTime, default=datetime.utcnow)
    created_by     = Column(Integer, ForeignKey("users.id"), nullable=True)  # 처음 등록한 계정(Customer 주석)


class Consultant(Base):
    """소개자(컨설턴트) — 딜을 물어다 준 사람. 프로젝트 매출의 몇 %를 수수료로 지급한다.

    고객·거래선과 나란한 또 하나의 상대처지만 그 둘과 성격이 다르다: 물건을 사지도 팔지도
    않고, 우리가 그에게 내는 돈은 언제나 '어느 프로젝트가 얼마에 팔렸는가'에서 나온다.
    그래서 마스터에 계좌를 함께 둔다 — 지급할 때마다 어디로 보내는지 다시 묻지 않도록.
    """
    __tablename__ = "consultants"
    id           = Column(Integer, primary_key=True)
    name         = Column(String(200), nullable=False)   # 사람 이름(지급 상대처로 쓰인다)
    company      = Column(String(200))
    phone        = Column(String(50))
    email        = Column(String(200))
    country      = Column(String(100))
    tax_id       = Column(String(100))    # 사업자등록번호(개인이면 주민/외국인 등록번호)
    bank_name    = Column(String(120))
    bank_account = Column(String(120))
    bank_holder  = Column(String(120))    # 예금주(이름과 다를 수 있다)
    swift        = Column(String(60))     # 해외 송금용
    # 기본 수수료율(%) — 프로젝트에서 따로 정하지 않으면 이 값, 그것도 없으면 10%.
    default_rate = Column(Float, default=10.0)
    currency     = Column(String(10), default="KRW")   # 수수료 지급 통화
    notes        = Column(Text)
    created_at   = Column(DateTime, default=datetime.utcnow)


class CustomerContact(Base):
    """고객사 담당자(회사 1 : 담당자 N). 회사의 flat contact/email/phone 은 대표(primary)를 미러링한다."""
    __tablename__ = "customer_contacts"
    id          = Column(Integer, primary_key=True)
    customer_id = Column(Integer, ForeignKey("customers.id"))
    name        = Column(String(100))
    email       = Column(String(200))
    phone       = Column(String(50))
    position    = Column(String(100))   # 직책(예: Purchasing Manager)
    is_primary  = Column(Boolean, default=False)
    created_at  = Column(DateTime, default=datetime.utcnow)


class VendorContact(Base):
    """공급사 담당자(회사 1 : 담당자 N). 회사의 flat contact/email/phone 은 대표(primary)를 미러링한다."""
    __tablename__ = "vendor_contacts"
    id          = Column(Integer, primary_key=True)
    vendor_id   = Column(Integer, ForeignKey("vendors.id"))
    name        = Column(String(100))
    email       = Column(String(200))
    phone       = Column(String(50))
    position    = Column(String(100))
    is_primary  = Column(Boolean, default=False)
    created_at  = Column(DateTime, default=datetime.utcnow)


class Vessel(Base):
    __tablename__ = "vessels"
    id          = Column(Integer, primary_key=True)
    name        = Column(String(200), nullable=False)
    imo         = Column(String(20))
    vessel_type = Column(String(60))   # 선박 타입 (Container Ship, Bulk Carrier 등)
    ais_flag    = Column(String(60))   # AIS Flag (기국)
    # 등록 선주와 ISM(기술) 관리사 — IMO 로 웹에서 찾아 채운다(services/vessel_lookup.py).
    # 고객(customer_id)과 다른 정보다: 고객은 "이 배 건으로 우리와 거래하는 곳"이고 중개·
    # 대리점일 수도 있다. 선주는 대개 1척짜리 SPV 라 실제로 부품을 사는 곳은 관리사다.
    # 매각·관리 계약 변경으로 바뀌므로 언제 확인했는지(owner_checked, YYYY-MM-DD)를 함께 둔다.
    registered_owner = Column(String(200))
    ism_manager      = Column(String(200))
    owner_checked    = Column(String(10))
    engine_type = Column(String(200))
    hull_no     = Column(String(100))
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True)
    created_at  = Column(DateTime, default=datetime.utcnow)


class ItemCategory(Base):
    """품목 분류(대>중>소) 트리. 자기참조 parent_id 로 계층을 이룬다.

    level: 1=선박 계통, 2=계통·기기, 3=구성품.
    (Engine Room·Deck Machinery·… > Main Engine System·Crane·… > Piston·Hoisting·…)
    물건이 아닌 용역은 계통에 얹히지 않아 Service 대분류가 따로 있다.
    층마다 축이 하나다 — 업무구분(부품공급/서비스)은 딜의 work_type 이 갖고 있으므로
    여기 넣지 않는다. 넣으면 같은 부품이 두 가지로 갈라져 가격 이력이 쪼개진다.
    기본 트리는 init_db.ITEM_CATEGORY_TREE, 그 뒤 추가는 Settings 에서 코드 수정 없이.
    sort_order 로 형제 노드 표시 순서를 제어(작을수록 먼저)."""
    __tablename__ = "item_categories"
    id         = Column(Integer, primary_key=True)
    parent_id  = Column(Integer, ForeignKey("item_categories.id"), nullable=True)
    level      = Column(Integer, default=1)   # 1=대,2=중,3=소
    name       = Column(String(100), nullable=False)
    sort_order = Column(Integer, default=0)
    active     = Column(Boolean, default=True)
    # ── K-MARIS 품목 분류(2026-09 전환) ────────────────────────────────────────
    # 새 체계는 위치가 아니라 품목이 축이고 2단이다: 대분류 15종(EN·AU·…) > 부품 145종
    # (EN-001·…). 코드가 곧 이름 노릇을 하므로 칸을 따로 둔다 — 이름은 사람이 고칠 수
    # 있지만 코드는 브로슈어·견적서에 적히는 값이라 흔들리면 안 된다.
    code       = Column(String(20))    # 'EN' | 'EN-001'. 구 트리 노드는 NULL
    name_ko    = Column(String(100))   # 국문명(화면은 영문을 쓰고, 국문은 검색·인쇄에)
    # part=품목 트리 · service=용역 트리 · attribute=분류가 아닌 속성(SB·BU, 트리에 없음).
    # 부품/용역이 한 트리에 섞이면 부품 통계가 용역으로 오염된다(전환의 이유 중 하나).
    tree_type  = Column(String(10))
    hs_code    = Column(String(20))    # 참고값. 통관 적용 전 관세사 확인 필요
    created_at = Column(DateTime, default=datetime.utcnow)


class HsSuggestCache(Base):
    """AI(Claude)가 낸 HS 코드 추천을 남겨 둔다 — 같은 품목을 다시 물으면 API 를 다시 부르지 않고
    이것을 돌려준다(2026-11-17 사용자 요청). 열쇠 = 품번 키(_pn), 품번이 짧으면 품명 키."""
    __tablename__ = "hs_suggest_cache"
    id          = Column(Integer, primary_key=True)
    key         = Column(String(200), unique=True, nullable=False, index=True)
    part_no     = Column(String(100))
    description = Column(String(400))
    code        = Column(String(20))
    alt         = Column(String(20))
    confidence  = Column(String(10))
    reason      = Column(Text)
    created_at  = Column(DateTime, default=datetime.utcnow)


class ItemMaster(Base):
    __tablename__ = "item_master"
    id          = Column(Integer, primary_key=True)
    part_no     = Column(String(100), nullable=False)
    description = Column(String(400))
    maker       = Column(String(200))
    origin      = Column(String(100))
    unit        = Column(String(20), default="PCS")
    hs_code     = Column(String(20))
    std_price   = Column(Float, default=0.0)
    # 'part'=물품, 'service'=용역(출장·기술료·숙박 등 배송할 물건이 없는 항목).
    # 목록을 Parts/Service 탭으로 가른다. NULL 은 옛 데이터 → 'part' 로 읽는다.
    item_type   = Column(String(10), default="part")
    # 분류(가장 깊은 선택 노드). 보통 소분류 id, 소분류 없으면 중분류 id. NULL=미분류.
    category_id = Column(Integer, ForeignKey("item_categories.id"), nullable=True)
    # ── 2026-09 분류 전환의 흔적 ──────────────────────────────────────────────
    # 옮기기 전 어디에 있었는지를 남긴다. 새 분류가 틀렸다는 말이 나왔을 때 되돌릴
    # 근거이자, "이 품목이 왜 여기로 갔나"를 설명하는 유일한 기록이다(마스터플랜 §2-1).
    legacy_category    = Column(String(300))  # 구 경로 문자열 스냅샷
    legacy_category_id = Column(Integer)      # 구 노드 id(참조 제약은 걸지 않는다)
    migration_status   = Column(String(12))   # MIGRATED | REVIEW
    migration_note     = Column(String(300))  # 판정(OK/MOVE/NEW/SVC) + 이슈
    created_at  = Column(DateTime, default=datetime.utcnow)


class ItemPriceHistory(Base):
    """품목별 구매가(buy)·판매가(sell) 이력. 각 딜 문서의 JSON 라인아이템을
    part_no 로 item_master 에 매칭해 정규화한 파생 테이블(materialized).

    소스 문서를 수정/삭제하면 이 테이블은 즉시 갱신되지 않으므로,
    rebuild_price_history() 로 전체 재구축한다(관리자 Rebuild 버튼/배포 시 백필).
    price_type: 'buy'=공급사 매입(구매가), 'sell'=고객 판매(판매가).
    unit_price·currency 는 소스 통화 그대로 저장하고, 표시 시 환산한다."""
    __tablename__ = "item_price_history"
    id           = Column(Integer, primary_key=True)
    item_id      = Column(Integer, ForeignKey("item_master.id"), index=True, nullable=True)  # NULL=미매칭
    price_type   = Column(String(4), nullable=False)   # 'buy' | 'sell'
    # 소스 문서 식별 (재구축 시 멱등 upsert 키). source_line_idx=문서 내 라인 순번.
    source_type  = Column(String(20), nullable=False)  # vendor_quote|po|quotation|order|ci|ar
    source_id    = Column(Integer, nullable=False)
    source_line_idx = Column(Integer, default=0)
    # 매칭·표시 보조값 (item_id 가 NULL 이어도 목록에 원문을 보여주기 위해 보관)
    part_no      = Column(String(200))
    description  = Column(String(400))
    rfq_id       = Column(Integer, index=True)         # 딜 추적(있으면)
    customer_id  = Column(Integer)
    vendor_id    = Column(Integer)
    vessel_id    = Column(Integer)
    currency     = Column(String(10), default="USD")
    fx_rate      = Column(Float)                        # 소스 문서 환율(1 USD=? KRW), 있으면
    unit_price   = Column(Float, default=0.0)
    qty          = Column(Float, default=0.0)
    amount       = Column(Float, default=0.0)
    doc_date     = Column(String(10))                  # YYYY-MM-DD (거래 기준일)
    created_at   = Column(DateTime, default=datetime.utcnow)


class DocSequence(Base):
    """Monotonically increasing sequence counter per doc_type per year."""
    __tablename__ = "doc_sequences"
    doc_type = Column(String(20), primary_key=True)
    year     = Column(Integer, primary_key=True)
    last_seq = Column(Integer, default=0)


class AppSetting(Base):
    """앱 전역 설정 — key 1개 = JSON 값 1개. 현재 사용처는 회사 프로필("company").

    설정을 파일(config/company.json)에 두면 Render 처럼 배포마다 컨테이너를 새로 만드는
    환경에서 저장한 값이 다음 배포 때 통째로 사라진다(실제로 계좌 정보가 그렇게 날아갔다).
    설정은 DB 에 둔다 — 파일은 최초 1회 씨앗값으로만 읽는다.
    """
    __tablename__ = "app_settings"
    key        = Column(String(64), primary_key=True)
    value      = Column(JSON, default=dict)
    updated_at = Column(DateTime, default=datetime.utcnow)


class EmailTemplate(Base):
    """담당자별(또는 회사 공용) 이메일 초안 템플릿.

    발송 화면의 초안(제목·본문)을 생성할 때 사용한다. 토큰({{rfq_no}} 등) 치환
    방식이며, options 로 ITEM LIST 컬럼 구성을 담는다.
    해석 순서: 개인(user_id=uid) → 회사 기본(user_id=NULL) → 코드 내장 기본값.
    (user_id, doc_type, lang, name) 조합은 upsert 로직에서 유일하게 유지한다.
    """
    __tablename__ = "email_templates"
    id          = Column(Integer, primary_key=True)
    user_id     = Column(Integer, ForeignKey("users.id"), nullable=True)  # NULL=회사 공용 기본
    doc_type    = Column(String(40), default="vendor_rfq")   # MVP: vendor_rfq
    lang        = Column(String(8), default="en")            # en | ko
    # 같은 종류·같은 언어로 여러 판을 둔다 — 회사소개 메일만 해도 상대가 선주냐 관리사냐
    # 조선소냐에 따라 할 말이 달라서, 하나만 저장해 두면 보낼 때마다 고쳐 쓰게 된다.
    # 빈 이름("")이 기본 판이다 — 이름을 두기 전에 저장해 둔 행들이 그대로 기본이 된다.
    name        = Column(String(60), default="")
    subject_tpl = Column(Text)
    body_tpl    = Column(Text)
    options     = Column(JSON, default=dict)   # {"item_cols": ["part_no","qty","maker","description"]}
    updated_at  = Column(DateTime, default=datetime.utcnow)


# ── Trade flow tables ─────────────────────────────────────────────────────────

class RFQ(Base):
    __tablename__ = "rfqs"
    id               = Column(Integer, primary_key=True)
    rfq_no           = Column(String(40), unique=True, nullable=False)  # K-Maris 내부 관리번호 KMS-RFQ-yymm-NNN
    customer_rfq_no  = Column(String(100))   # 고객사 고유 RFQ 번호
    contact_person   = Column(String(100))   # 이 RFQ를 보낸 고객 담당자
    project_title    = Column(String(200))   # 프로젝트 제목(내부 식별용, 선택)
    work_type        = Column(SAEnum(WorkType), default=WorkType.PARTS, nullable=False)  # 업무 타입: 부품공급/서비스
    customer_id      = Column(Integer, ForeignKey("customers.id"))
    # 대표(customer_id) 외에 함께 받은 담당자 — 같은 회사의 다른 담당자 레코드 id 목록.
    cc_contact_ids   = Column(JSON, default=list)
    vessel_id        = Column(Integer, ForeignKey("vessels.id"), nullable=True)
    date             = Column(String(10))   # YYYY-MM-DD (수신일)
    received_at      = Column(String(16))   # RFQ 수신 일시 "YYYY-MM-DDTHH:MM" (KST)
    status           = Column(SAEnum(RFQStatus), default=RFQStatus.RECEIVED)
    # 딜 종결(취소/실주) 사유. 종결 시 저장, 재활성 시 비운다.
    #   code: schedule(일정 지연/취소) | slow_response(대응 지연) | no_quote(견적 불가) | other(기타)
    close_reason      = Column(String(200))  # 사유 코드(여럿이면 쉼표로 이어 저장)
    close_reason_note = Column(Text)          # 사유에 덧붙인 서술(선택, other 는 필수)
    closed_at         = Column(String(16))    # 종결 일시 "YYYY-MM-DDTHH:MM" (KST). 재활성 시 비운다.
    follow_up_level  = Column(SAEnum(FollowUpLevel), default=FollowUpLevel.B)
    request_channel  = Column(String(40))   # 고객 요청 수단: Email/Phone/SMS/WhatsApp/WeChat 등
    items            = Column(JSON, default=list)
    notes            = Column(Text)
    # 재요청 RFQ(같은 딜에 다시 온 RFQ) — 위 헤더·품목은 늘 **지금(마지막) RFQ** 의 것이고,
    # 앞선 RFQ 는 통째로 past_rounds 에 쌓인다([{no, received_at, customer_rfq_no, items, …}]).
    # received_at 은 첫 RFQ 수신일시로 남는다(프로젝트 번호 괄호 날짜·폴더 이름이 이 값이다) —
    # 지금 RFQ 의 수신일시는 round_at. 문서가 몇 번째 RFQ 것인지는 날짜로 가린다(_core.round_of).
    round_at         = Column(String(16))
    past_rounds      = Column(JSON)
    # 내부 12단계 완료 일시(수동 입력/보정값). {"1": "YYYY-MM-DDTHH:MM", ...} (KST 기준).
    # 비어있는 단계는 이벤트 레코드 created_at 에서 자동 동기화해 표시한다.
    stage_dates      = Column(JSON, default=dict)
    # 단계별 코멘트/활동이력. {"1": [{"text": "...", "at": "YYYY-MM-DDTHH:MM"}], ...} (KST).
    stage_notes      = Column(JSON, default=dict)
    # Auto-fill 소스 파일 메타(영구 보관). [{"name","media_type","item_count","at"}]
    source_files     = Column(JSON, default=list)
    tracking_token   = Column(String(64), unique=True, default=lambda: secrets.token_urlsafe(32))
    # 소개자(컨설턴트) — 이 딜을 물어다 준 사람. 1단계에서 받아 둔다: 수수료를 지급할 때가
    # 되면(매출이 확정된 뒤) 누구에게 얼마를 주기로 했는지 기억나지 않기 때문이다.
    consultant_id    = Column(Integer, ForeignKey("consultants.id"), nullable=True)
    # 이 딜만의 수수료율(%). 비우면 컨설턴트의 기본율, 그것도 없으면 10%.
    consultant_rate  = Column(Float, nullable=True)
    # 같은 고객 문의에서 갈라져 나온 딜들의 묶음 대표 id(자기 자신일 수 있다).
    # 한 통의 문의에 품목이 여럿이면 제조사별로 딜을 나누는데(P-024 MURR / P-025 PARKER
    # / P-026 HONEYWELL), 메일 대화는 여전히 **하나**다. EmailMessage.rfq_id 는 하나뿐이라
    # 그 대화는 먼저 붙은 딜 한 곳에만 남고 나머지 형제 딜은 "메일 없음"으로 보였다.
    # 이 열이 같은 딜들은 메일 이력을 함께 본다. NULL = 혼자 서 있는 딜.
    mail_group_id    = Column(Integer, index=True, nullable=True)
    # 공유 드라이브의 프로젝트 폴더(services/drive_svc.py). 등록 직후 만들어 여기 적는다 —
    # 비어 있으면 화면이 "폴더 만들기"를 띄운다(드라이브가 실패해도 등록은 막지 않는다).
    # 폴더 이름이 아니라 ID 로 잇는 까닭: 사람이 폴더 이름을 고치거나 옮겨도 끊기지 않게.
    drive_folder_id  = Column(String(80))
    drive_folder_url = Column(String(300))
    # 배송비 부담 — {"payer": "buyer"|"rebill"|"included", "account_no", "note"}.
    # buyer=고객이 운송사에 직접, rebill=우리가 내고 고객에게 청구, included=우리가 내고 값에 포함.
    freight_info     = Column(JSON)
    # 프로젝트 번호 몸통("P-057"·"S-012") — 등록할 때 한 번 매기고 바꾸지 않는다.
    # 견적서·PDF·메일에 찍혀 밖으로 나가는 이름이라, 수신시각을 고치거나 과거 건을
    # 늦게 등록해도 움직이면 안 된다(예전엔 수신시각 순으로 매번 다시 세서 밀렸다).
    # 괄호 날짜(yymmdd)는 저장하지 않고 수신시각에서 붙인다.
    project_code     = Column(String(12), index=True, nullable=True)
    created_by       = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at       = Column(DateTime, default=datetime.utcnow)


class VendorRFQ(Base):
    __tablename__ = "vendor_rfqs"
    id             = Column(Integer, primary_key=True)
    rfq_id         = Column(Integer, ForeignKey("rfqs.id"))
    vendor_id      = Column(Integer, ForeignKey("vendors.id"))
    # Vendor RFQ별 고유 K-Maris RFQ No.(KMS-RFQ-yymm-nnn). 같은 프로젝트라도 vendor마다 다른 번호.
    kmaris_rfq_no  = Column(String(40))
    sent_date      = Column(String(10))
    sent_at        = Column(String(16))   # 발신 일시 "YYYY-MM-DDTHH:MM" (KST)
    sent_to_email  = Column(String(200))
    status         = Column(String(40), default="발송됨")
    items          = Column(JSON, default=list)
    created_at     = Column(DateTime, default=datetime.utcnow)


class VendorQuote(Base):
    __tablename__ = "vendor_quotes"
    id              = Column(Integer, primary_key=True)
    vendor_rfq_id   = Column(Integer, ForeignKey("vendor_rfqs.id"))
    vendor_quote_no = Column(String(100))   # 수신된 Vendor 고유 견적번호
    received_date   = Column(String(10))
    received_at     = Column(String(16))    # 견적 수신 일시 "YYYY-MM-DDTHH:MM"
    valid_until     = Column(String(10))    # 벤더 견적 유효기간 "YYYY-MM-DD"
    currency      = Column(String(10), default="USD")  # 견적 통화(USD/KRW)
    fx_rate       = Column(Float)                       # 적용 환율(1 USD = ? KRW). 매매기준율/직접입력
    items         = Column(JSON, default=list)
    terms         = Column(JSON, default=dict)  # 거래조건(Incoterms·납기·공급형태 등)
    notes         = Column(Text)
    # Auto-fill 소스 파일 메타(영구 보관). [{"name","media_type","item_count","at"}]
    source_files  = Column(JSON, default=list)
    # 같은 라인(lid)에 줄이 둘 이상일 때 그 줄들의 뜻. {"L31": "alt"|"set"}.
    # set = 부품으로 쪼갠 세트(합산), alt = 벤더가 제시한 대안(따로 비교).
    # 없으면 제조사로 짐작한다(_core.doc_line_alts).
    line_modes    = Column(JSON, default=dict)
    created_at    = Column(DateTime, default=datetime.utcnow)


class Quotation(Base):
    __tablename__ = "quotations"
    id              = Column(Integer, primary_key=True)
    qtn_no          = Column(String(40), unique=True, nullable=True)   # 수동·선택 입력
    rfq_id          = Column(Integer, ForeignKey("rfqs.id"), nullable=True)
    # 이 견적의 원가(매입) 출처로 선택한 벤더 견적. "Select Vendor quote"에서 고른 값을 저장 —
    # 개요/문서에서 이 견적이 어느 벤더 견적번호에서 나왔는지 잇기 위함. 미선택(수동입력)이면 null.
    vendor_quote_id = Column(Integer, ForeignKey("vendor_quotes.id"), nullable=True)
    customer_id     = Column(Integer, ForeignKey("customers.id"))
    vessel_id       = Column(Integer, ForeignKey("vessels.id"), nullable=True)
    date            = Column(String(10))
    valid_until     = Column(String(10))
    currency        = Column(String(10), default="USD")   # 판매(단가) 통화
    cost_currency   = Column(String(10))                   # 원가(공급사 제시가) 통화
    round_digits    = Column(Integer)                      # 단가 올림 자릿수(ROUNDUP num_digits)
    # Pricing 밴드의 기본 마진(%) — 품목별 margin_pct 와 별개로, 다시 열었을 때 같은
    # 설정으로 이어서 편집하려고 문서에 함께 저장한다(빈 견적·행마다 마진이 다른 견적 대비).
    margin_pct      = Column(Float)
    discount_pct    = Column(Float, default=0.0)            # 총액 할인율(%) — 최종금액 산출용
    fx_rate         = Column(Float)                         # 적용 환율(1 USD = ? KRW). 매매기준율/직접입력
    vat_rate        = Column(Float, default=0.0)
    items           = Column(JSON, default=list)
    terms           = Column(JSON, default=dict)
    status          = Column(SAEnum(QuotationStatus), default=QuotationStatus.DRAFT)
    # 견적 줄 원장의 사람 표식 {줄 열쇠(lid 또는 pn:…): {"status": "lost"|"open", "note", "at", "by"}}.
    # 발주 여부는 저장하지 않는다(오더 품목에서 계산 — _core.quote_line_ledger).
    line_status     = Column(JSON)
    follow_up_level = Column(SAEnum(FollowUpLevel), default=FollowUpLevel.B)
    sent_date       = Column(String(10))
    sent_at         = Column(String(16))
    created_by      = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at      = Column(DateTime, default=datetime.utcnow)


class Order(Base):
    __tablename__ = "orders"
    id             = Column(Integer, primary_key=True)
    quotation_id   = Column(Integer, ForeignKey("quotations.id"), nullable=True)
    rfq_id         = Column(Integer, ForeignKey("rfqs.id"), nullable=True)  # 견적 없이 등록 시 RFQ 직접 연결
    customer_id    = Column(Integer, ForeignKey("customers.id"))
    vessel_id      = Column(Integer, ForeignKey("vessels.id"), nullable=True)
    po_no          = Column(String(100))
    date           = Column(String(10))
    currency       = Column(String(10), default="USD")  # 주문 통화(USD/KRW). 미지정 시 연결 견적 통화 사용
    # 총액 할인율(%) — 견적(Quotation.discount_pct)과 같은 뜻. 품목 단가는 할인 전 값 그대로 두고
    # Subtotal − Discount = Final 로 계산한다(단가에 나눠 먹이면 줄마다 반올림이 쌓여 견적 최종가와 어긋난다).
    # NULL = 이 칸이 생기기 전 오더(할인을 단가에 넣었거나 할인 없음) — PI/CI 할인 기본값은 견적에서 찾는다.
    discount_pct   = Column(Float)
    trade_type     = Column(String(10), default="수출", nullable=False)  # 거래구분: 수출/내수(국내공급)
    service_info   = Column(JSON, default=dict)  # 서비스 업무 7~10단계 입력값 {"7":{...},...}
    # 수동 완료 표시 {"11":"2026-08-07T15:02", ...} — 고객 P/O(오더) 단위로 기록한다.
    # 한 프로젝트에 P/O가 여러 건이면 A는 결제 완료, B는 아직 미결제일 수 있어서다.
    # NULL 이면 오더별 기록이 생기기 전(구 데이터) — 프로젝트(RFQ.stage_dates) 값을 쓴다.
    stage_dates    = Column(JSON, default=dict)
    status         = Column(SAEnum(OrderStatus), default=OrderStatus.RECEIVED)
    promised_delivery = Column(String(10))   # 약속 납기일 YYYY-MM-DD (납기 준수 측정 기준)
    shipped_date      = Column(String(10))   # 실제 출고일 (출고→송장 Cycle Time 기준)
    delivered_date    = Column(String(10))   # 실제 목적지 인도일 (OTD 측정 기준)
    consignee_confirmed_date = Column(String(10))  # 8) Delivery arrangement - Customer 확인 (수동)
    vendor_docs_sent_date    = Column(String(10))  # 8) Delivery arrangement - Vendor 서류 확인 (수동)
    pod_notes                = Column(Text)        # 8) Delivery Complete · POD 자유 메모
    # 8) 인도(우리 책임 종료) 기록 — Incoterms 인도 지점에서의 인계일·장소·인수자·증빙 종류.
    # {"handover_date","handover_place","handed_to","received_by","transport_ref","evidence_type",
    #  "carrier","delivered_date","delivered_time","destination","ship_status","service","picked_date",
    #  "picked_time","origin","piece_ids","shipper_ref"} — 운송사 POD 에 찍히는 칸들.
    # 포장별로 나눈 오더는 "packages": {"<ci_id>": {같은 칸들}} 에 포장마다 따로 둔다.
    pod_info                 = Column(JSON)
    items          = Column(JSON, default=list)
    terms          = Column(JSON, default=dict)   # 거래조건(Incoterms·Place·결제·포장·보증 등)
    # Auto-fill 소스 파일 메타(영구 보관). [{"name","media_type","item_count","at"}]
    source_files   = Column(JSON, default=list)
    tracking_token = Column(String(64), unique=True, default=lambda: secrets.token_urlsafe(32))
    created_at     = Column(DateTime, default=datetime.utcnow)


class DeliveryProof(Base):
    """8) 운송 완료 · POD 수취 — 인도 증빙(POD) 파일. DB BLOB 저장(Render 파일시스템 휘발 회피).

    포장(CI)별로 나눠 보낸 오더는 포장마다 한 건(ci_id), 나누지 않은 오더는 오더에 한 건(ci_id NULL).
    ci_id 가 NULL 인 파일은 오더 전체의 증빙으로 본다(포장별 POD 가 생기기 전 파일 포함)."""
    __tablename__ = "delivery_proofs"
    id          = Column(Integer, primary_key=True)
    order_id    = Column(Integer, ForeignKey("orders.id"), index=True)
    ci_id       = Column(Integer)      # 포장 = CommercialInvoice.id (NULL = 오더 전체)
    filename    = Column(String(255))
    mime        = Column(String(120))
    data        = Column(LargeBinary)
    uploaded_at = Column(String(16))   # 업로드 일시 "YYYY-MM-DDTHH:MM" (KST)
    created_at  = Column(DateTime, default=datetime.utcnow)


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    id         = Column(Integer, primary_key=True)
    po_no      = Column(String(40), unique=True)
    order_id   = Column(Integer, ForeignKey("orders.id"))
    vendor_id  = Column(Integer, ForeignKey("vendors.id"))
    date       = Column(String(10))
    currency   = Column(String(10))  # 발주 통화(USD/KRW). 미지정 시 오더/견적 통화 상속
    items      = Column(JSON, default=list)
    terms      = Column(JSON, default=dict)   # 거래조건(Incoterms·Place·결제·포장·보증 등)
    status     = Column(String(40), default="발주완료")
    sent_date  = Column(String(10))
    sent_to_email = Column(String(200))
    # Auto-fill 소스 파일 메타(영구 보관). [{"name","media_type","item_count","at"}]
    source_files = Column(JSON, default=list)
    created_at = Column(DateTime, default=datetime.utcnow)


class ProformaInvoice(Base):
    """선적 전 발행하는 견적성 송장(선택). CI 와 독립적으로 오더당 최신 1건을 편집한다.

    견적 단계(4)에서도 같은 문서를 쓴다 — 고객이 선급금을 치르려면 P/O 를 내기 전에
    PI 부터 필요할 때가 있어서다. 그때는 아직 오더가 없으므로 order_id 가 비고 rfq_id 만
    달린 채로 태어나며, 그 프로젝트에 고객 P/O 가 등록되는 순간 오더에 붙는다
    (create_order). 그래서 4단계에서 만든 PI 와 7단계에서 여는 PI 는 같은 한 장이다."""
    __tablename__ = "proforma_invoices"
    id         = Column(Integer, primary_key=True)
    pi_no      = Column(String(40), unique=True)
    order_id   = Column(Integer, ForeignKey("orders.id"))
    # 오더보다 먼저 만들어진 PI 가 어느 딜의 것인지 — 오더가 생기기 전의 유일한 소속.
    rfq_id     = Column(Integer, ForeignKey("rfqs.id"), nullable=True)
    # 4단계에서 어느 고객 견적으로 만든 PI 인가(NULL = 옛 PI·견적 무관). 견적이 여러 장인 딜은
    # P/O 전 PI 도 견적마다 따로 있고, 그 견적으로 P/O 가 등록되면 그 오더에 붙는다.
    quotation_id = Column(Integer, nullable=True)
    date       = Column(String(10))
    currency   = Column(String(10), default="USD")
    vat_rate   = Column(Float, default=0.0)
    items      = Column(JSON, default=list)
    shipping   = Column(JSON, default=dict)   # 선적정보(port/carrier/etd/eta 등)
    terms      = Column(JSON, default=dict)   # Incoterms·Payment Terms·Freight/Packing/Insurance 등
    created_at = Column(DateTime, default=datetime.utcnow)


class CommercialInvoice(Base):
    __tablename__ = "commercial_invoices"
    id         = Column(Integer, primary_key=True)
    ci_no      = Column(String(40), unique=True)
    order_id   = Column(Integer, ForeignKey("orders.id"))
    date       = Column(String(10))
    currency   = Column(String(10), default="USD")
    vat_rate   = Column(Float, default=0.0)
    items      = Column(JSON, default=list)
    shipping   = Column(JSON, default=dict)
    terms      = Column(JSON, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow)


class PackingList(Base):
    __tablename__ = "packing_lists"
    id         = Column(Integer, primary_key=True)
    pl_no      = Column(String(40), unique=True)
    ci_id      = Column(Integer, ForeignKey("commercial_invoices.id"))
    date       = Column(String(10))
    items      = Column(JSON, default=list)
    # 선적정보·Shipping Marks — 비우면 CI 값 상속, 입력하면 PL 값이 우선(_packing_list_payload).
    shipping   = Column(JSON, default=dict)
    packing_info = Column(String)   # 자유 메모(예: "Cartons in 5 pallets")
    created_at = Column(DateTime, default=datetime.utcnow)


class ShippingAdvice(Base):
    __tablename__ = "shipping_advices"
    id         = Column(Integer, primary_key=True)
    sa_no      = Column(String(40), unique=True)
    order_id   = Column(Integer, ForeignKey("orders.id"))
    date       = Column(String(10))
    shipping   = Column(JSON, default=dict)
    sent_date  = Column(String(10))
    created_at = Column(DateTime, default=datetime.utcnow)


class TaxInvoiceData(Base):
    __tablename__ = "tax_invoice_data"
    id         = Column(Integer, primary_key=True)
    tax_no     = Column(String(40), unique=True)
    ci_id      = Column(Integer, ForeignKey("commercial_invoices.id"))
    date       = Column(String(10))
    items      = Column(JSON, default=list)
    created_at = Column(DateTime, default=datetime.utcnow)


class ARRecord(Base):
    __tablename__ = "ar_records"
    id             = Column(Integer, primary_key=True)
    order_id       = Column(Integer, ForeignKey("orders.id"))
    ci_no          = Column(String(40))
    invoice_amount = Column(Float, default=0.0)
    paid_amount    = Column(Float, default=0.0)
    currency       = Column(String(10), default="USD")
    due_date       = Column(String(10))
    paid_date      = Column(String(10))   # 완납일 — 수금 등록으로 잔액이 0이 된 날
    # 이 입금에서 은행이 떼어간 수취수수료(입금 통화). 통장에 찍힌 금액이 청구액보다
    # 이만큼 모자랐다는 기록이다 — 수금액은 청구액으로 채워 두므로 그 차액은 여기에만 남는다.
    bank_fee       = Column(Float, default=0.0)
    # 이 청구서에 적용된 크레딧 노트(감액) 합계 — 청구서 통화 기준. 클레임 상계로 깎인
    # 금액이다. 수금액(paid_amount)과 절대 섞지 않는다: 그 칸은 '실제로 들어온 돈'이라
    # 현금흐름·은행수수료 판정이 그대로 쓰고, 상계는 돈이 오가지 않은 감액이다.
    # 받을 돈 = invoice_amount - paid_amount - credit_amount.
    credit_amount  = Column(Float, default=0.0)
    status         = Column(SAEnum(ARStatus), default=ARStatus.OUTSTANDING)
    notes          = Column(Text)
    # 세금계산서(대금청구서) 문서 필드 — 9단계 편집창에서 입력, TAX INVOICE PDF 생성에 사용.
    invoice_no     = Column(String(60))    # 송장번호(기본 P/O번호+'-INV')
    invoice_date   = Column(String(10))    # 송장 발행일 YYYY-MM-DD
    vat_rate       = Column(Float, default=0.1)   # 부가세율(내수 기본 10%)
    items          = Column(JSON, default=list)   # 청구 품목(설명·Part No.·수량·단가·금액)
    # 부대비용 {"freight":0,"packing":0,"insurance":0} — 품목 소계에 더해 VAT·합계 계산.
    # (PI/CI 가 terms JSON 에 같은 3개 값을 담는 것과 같은 개념)
    charges        = Column(JSON, default=dict)
    remarks        = Column(Text)          # 청구서 비고(입금 안내 등)
    # 청구처(BILL TO) 오버라이드 — 비우면 고객 마스터값을 사용. 세금계산서 PDF 에 인쇄.
    bill_to_tax_id  = Column(String(60))   # 고객 사업자등록번호
    bill_to_contact = Column(String(100))  # 청구 담당자
    bill_to_email   = Column(String(200))  # 청구 이메일
    bill_to_phone   = Column(String(60))   # 청구 연락처
    # 본 계약 청구(main)인가 추가비용 청구(extra)인가.
    #
    # 한 오더에 청구서가 여럿 설 수 있다 — 일정이 밀려 항공권을 바꾸거나 비자를 새로 받는
    # 식으로 본 계약과 별개인 비용이 생기면, 그 몫을 따로 끊는다(9단계 AR 탭의 청구서
    # 스트립). 견적은 3·4단계에 이미 한 건 더 서 있고, 이것은 그 견적의 청구서다.
    #
    # 표시를 남기는 까닭은 단계 판정 때문이다. '이 딜의 청구서'를 찾는 자리는 거의 다 본
    # 계약 건을 뜻하는데, _deal_progress 가 추가 청구를 함께 세면 두 군데가 무너진다 —
    # ar_billed 가 추가 청구 하나로 참이 되어 9단계가 앞서 초록이 되고, ar_paid 는 any()
    # 라 추가 건만 완납돼도 11단계가 완료로 보인다. 그래서 그쪽은 kind != "extra" 로 세고,
    # 추가 청구의 미수는 딜 카드의 배지로 따로 알린다.
    kind           = Column(String(10), default="main")   # main | extra
    # 다음 오더 때 받기 — 고객이 "다음 발주 때 함께 결제"하기로 한 받을 돈(예: P-084 운임 USD 200).
    # 미수는 이 청구서에 그대로 남고(매출·손익은 원래 딜 것), 연체 알림 대신 "다음 오더 때 받을 돈"
    # 알림으로 돌며, 같은 고객사의 다음 딜 PI·CI 편집기가 한 줄로 얹으라고 띄운다.
    # 얹은 줄은 그 문서 품목에 carry_ar_id 표식을 달고 들어간다(어디에 실렸는지는 그 표식으로 찾는다).
    carry_next     = Column(Boolean, default=False)
    carry_note     = Column(String(300))
    created_at     = Column(DateTime, default=datetime.utcnow)


class APRecord(Base):
    """매입 청구(대금청구서·거래명세서) 및 전자세금계산서 수취 기록 — ARRecord 의 매입측 대응.

    한 행 = 하나의 vendor P/O(po_id)에 대한 우리의 지급 의무. 프로젝트 9단계에서 벤더가
    보낸 대금청구서/거래명세서 금액을 확정 입력하고, 10단계에서 전자세금계산서 수취 여부를
    기록한다. Finance 의 지급(payable) 소스로 자동 연결된다(_ap_record_rows)."""
    __tablename__ = "ap_records"
    id             = Column(Integer, primary_key=True)
    # 대응 vendor P/O. 추가 매입(kind="extra")만 비어 있다 — 일정 지연처럼 본 발주와
    # 별개인 비용은 공급사가 견적을 새로 보내오고 우리가 승인해 청구를 받지만, 그것을
    # 위해 보조 P/O 를 끊으면 안 된다: _deal_progress 의 ap_all_paid 가 벤더 P/O 목록을
    # all() 로 훑으므로, 그 건이 미지급인 동안 이미 끝난 9·10·11단계가 되돌아간다.
    # 그래서 P/O 없이 서고, 단계 판정에서는 kind 로 빠진다.
    #
    # 금액만 적고 끝낼 일이면 FinancePayable(AP 탭 아래 DirectPaymentPanel)이 더 가볍다.
    # 여기는 품목·부가세·전자세금계산서 수취까지 본 매입과 똑같이 남겨야 할 때 쓴다.
    po_id          = Column(Integer, ForeignKey("purchase_orders.id"), nullable=True)
    order_id       = Column(Integer, ForeignKey("orders.id"))           # 프로젝트/고객 롤업
    vendor_id      = Column(Integer, ForeignKey("vendors.id"))
    bill_no        = Column(String(60))    # 벤더 대금청구서/거래명세서 번호
    bill_date      = Column(String(10))    # 청구서 발행일 YYYY-MM-DD
    invoice_amount = Column(Float, default=0.0)   # 청구 총액(공급가액+VAT)
    paid_amount    = Column(Float, default=0.0)   # 우리가 지급한 누계
    # 실제 지급일 YYYY-MM-DD — 예정일(due_date)이 아니라 돈이 나간 날. Finance 의
    # '이번 달 실제 지급'·현금흐름 실적이 이 날짜로 회차를 잡는다(없으면 그 달에 못 붙는다).
    paid_date      = Column(String(10))
    currency       = Column(String(10), default="KRW")
    vat_rate       = Column(Float, default=0.1)
    due_date       = Column(String(10))    # 지급 예정일 YYYY-MM-DD
    status         = Column(SAEnum(ARStatus), default=ARStatus.OUTSTANDING)
    items          = Column(JSON, default=list)   # 청구 품목(설명·Part No.·수량·단가·금액)
    charges        = Column(JSON, default=dict)   # 부대비용 {"freight","packing","insurance"}
    # 전자세금계산서 수취(10단계) — vendor P/O 단위라 레코드에 직접 보관.
    tax_received      = Column(Boolean, default=False)  # 전자세금계산서 수취 완료
    tax_received_date = Column(String(10))              # 수취일 YYYY-MM-DD
    tax_invoice_no    = Column(String(60))              # 전자세금계산서 승인번호
    notes          = Column(Text)
    # 본 매입(main) / 추가 매입(extra). ARRecord.kind 와 같은 뜻·같은 규약이다.
    kind           = Column(String(10), default="main")   # main | extra
    created_at     = Column(DateTime, default=datetime.utcnow)


class Claim(Base):
    """납품 후 현장에서 생긴 하자·사고의 비용 처리 기록.

    파이프라인 단계로 두지 않는다 — 클레임은 모든 딜이 거치는 경로가 아니라 예외 사건이고,
    11단계(수금 완료)가 끝난 뒤 몇 달 지나 생기기도 한다. 단계로 만들면 클레임이 없는
    딜이 영영 미완료로 남는다. 그래서 딜에 딸린 별도 기록으로 둔다.

    비용 라인(costs)은 JSON 으로 담는다 — 청구서 품목(ARRecord.items)·발주 품목과 같은
    방식이다. 라인 한 줄:
      kind        labor(공임) / parts(부품) / freight / inspection / other
      description 내역
      amount      금액, currency 통화
      bearer      부담 주체 — us(당사) / customer(고객) / vendor / shared
      settlement  정산 방식 — credit_note(AR 상계) / cash(현금지급) /
                  vendor_ap(벤더에 청구) / none(정보성 — 고객이 자기 돈으로 처리)
    '누가 부담하고 어떻게 정산했는가'를 한 줄에 함께 적어야 같은 비용이 매출 차감과
    비용 계상으로 두 번 잡히는 것을 막을 수 있다.
    """
    __tablename__ = "claims"
    id            = Column(Integer, primary_key=True)
    rfq_id        = Column(Integer, ForeignKey("rfqs.id"), nullable=True)    # 프로젝트
    order_id      = Column(Integer, ForeignKey("orders.id"), nullable=True)  # 고객 P/O
    claim_no      = Column(String(60))     # 사내 관리번호(수동, 비워도 됨)
    occurred_date = Column(String(10))     # 사고 발생일 YYYY-MM-DD
    reported_date = Column(String(10))     # 접수일(고객 통보일)
    site          = Column(String(200))    # 현장·항구·선박
    title         = Column(String(200))    # 한 줄 제목
    description   = Column(Text)           # 경위·원인·조치
    status        = Column(String(20), default="open")   # open/settled/closed
    costs         = Column(JSON, default=list)
    owner_id      = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at    = Column(DateTime, default=datetime.utcnow)


class CreditNote(Base):
    """크레딧 노트(감액 증서) — 고객에게 발행해 청구서 금액을 깎아 준 기록.

    한 행 = 한 장. 반드시 상계 대상 청구서(ar_id)에 붙는다 — '얼마를 깎았나'만 있고
    '어느 청구서에서 깎았나'가 없으면 미수 잔액과 맞출 수가 없다. 저장·삭제할 때마다
    그 청구서의 ARRecord.credit_amount 를 이 표에서 다시 합산해 채운다(_sync_ar_credit).

    통화가 청구서와 다를 수 있다(현장 비용은 USD, 청구서는 KRW). 그래서 발행 통화의
    금액(amount)과 청구서 통화로 환산한 상계액(applied_amount)을 따로 둔다 — 환율은
    상계한 날의 값이라 나중에 다시 계산할 수 없다.
    """
    __tablename__ = "credit_notes"
    id             = Column(Integer, primary_key=True)
    cn_no          = Column(String(60), unique=True)   # 크레딧 노트 번호(수동 확정)
    claim_id       = Column(Integer, ForeignKey("claims.id"), nullable=True)
    ar_id          = Column(Integer, ForeignKey("ar_records.id"))   # 상계 대상 청구서
    order_id       = Column(Integer, ForeignKey("orders.id"), nullable=True)
    customer_id    = Column(Integer, ForeignKey("customers.id"), nullable=True)
    issue_date     = Column(String(10))    # 발행일 YYYY-MM-DD
    currency       = Column(String(10), default="USD")   # 발행 통화
    amount         = Column(Float, default=0.0)          # 발행 통화 금액(총액)
    # 청구서 통화로 환산할 때 쓴 환율(1 발행통화 = ? 청구서통화). 같은 통화면 1.
    fx_rate        = Column(Float, default=1.0)
    applied_amount = Column(Float, default=0.0)   # 청구서 통화 기준 상계액
    vat_rate       = Column(Float, default=0.0)   # 내수 감액이면 0.1(수정세금계산서용)
    vat_amount     = Column(Float, default=0.0)   # applied_amount 에 포함된 부가세
    reason         = Column(Text)
    status         = Column(String(20), default="issued")  # issued/void
    # ── 발행 문서(CREDIT NOTE)에 그대로 찍히는 칸 — 실제 발행해 온 양식과 같은 항목이다.
    # 상계 회계(위 금액 칸)만으로는 한 장을 못 만든다: 고객이 받는 종이에는 "무엇을 왜
    # 깎았나"가 품목 줄로 적히고, 정산 방식·현금환불 여부·적용 환율의 근거가 함께 실린다.
    items          = Column(JSON, default=list)   # [{description, reference, qty, unit_price, amount}] — 청구서 통화
    vessel_name    = Column(String(120))   # Reference Vessel — 문서 머리의 "M/V ON PRECIOUS"
    settlement_method = Column(String(120))  # 예: "Set-off against outstanding balance"
    cash_refund    = Column(String(10))    # "No"/"Yes" — 현금 환불 여부(문서에 명시한다)
    rate_basis     = Column(String(120))   # 환율 근거(예: "Shinhan Bank Basic Exchange Rate")
    fx_quotation   = Column(String(120))   # 고시 회차·시각(예: "528th quotation at 18:28:35, 24-Aug-2026")
    terms          = Column(JSON, default=list)   # SET-OFF / OFFSET TERMS 조항(한 줄 = 한 조항)
    created_at     = Column(DateTime, default=datetime.utcnow)


class MarketingActivity(Base):
    """잠정(잠재) 고객사 대상 마케팅 활동 기록. RFQ 파이프라인과 무관하게 독립 관리.

    대상은 기존 Customer(customer_id) 연결 또는 미등록 잠정사(prospect_name) 자유입력
    둘 중 하나로 지정한다. 대시보드 마케팅 카드가 최근 활동·후속 예정·월간 집계를 요약한다.
    """
    __tablename__ = "marketing_activities"
    id               = Column(Integer, primary_key=True)
    customer_id      = Column(Integer, ForeignKey("customers.id"), nullable=True)  # 기존 고객사 연결(선택)
    prospect_name    = Column(String(200))   # 미등록 잠정사 자유입력(customer_id 없을 때)
    contact_person   = Column(String(100))   # 고객사 담당자
    recipient_email  = Column(String(200))   # 고객 수신 이메일 주소
    activity_date    = Column(String(10))    # 활동일 YYYY-MM-DD
    channel          = Column(String(40))    # 발송수단: Email/전화/방문/전시회/WhatsApp 등
    activity_type    = Column(String(200))   # 활동유형(복수 선택 가능, ", " 로 join). 예: "Brochure sent, Meeting"
    subject          = Column(String(200))   # 제목·요약
    notes            = Column(Text)          # 상세 내용
    next_action_date = Column(String(10))    # 후속 예정일 YYYY-MM-DD (대시보드 Follow-up)
    # 이 발송이 "Address not found"로 반송됐는가. 체크하면 그 주소가 고객사 담당자
    # 명부(customers.bad_emails)에도 반송 표시로 옮겨 붙는다 — 반송은 이 활동 한 건의
    # 사정이 아니라 그 주소의 사정이라, 다음에 누가 그 사람에게 보내려 할 때 보여야 한다.
    email_bounced    = Column(Boolean, default=False)
    # 보낸 메일에 상대가 어떻게 답했는가. 빈 값 = 아직 분류하지 않은 건(보낸 직후).
    #   inquiry    문의를 바로 보내옴        later      다음 건이 생기면 주겠다
    #   auto_reply 부재중 자동응답(다른 담당자로) invalid   더는 쓰지 않는 주소
    #   no_reply   기다렸으나 답이 없음
    # 무엇을 언제 다시 해야 하는지가 답장 종류에 따라 갈리므로, 다음 할 일
    # (next_action_date)은 이 값을 고를 때 함께 정한다.
    reply_status     = Column(String(20))
    reply_date       = Column(String(10))    # 답장 받은 날 YYYY-MM-DD
    # 답장이 알려 준 것 — 자동응답이 가리킨 대체 담당자 주소, 다시 연락할 시기 등.
    reply_note       = Column(String(200))
    # 메일함에서 찾아낸 그 답장(email_messages.id). 사람이 손으로 적은 건은 비어 있다.
    # 값이 있으면 편집창에서 원문을 그대로 열어 분류가 맞는지 확인할 수 있다.
    reply_email_id   = Column(Integer, ForeignKey("email_messages.id"), nullable=True)
    # 이 분류를 기계가 했는가(services/marketing_reply.py). 사람이 한 번 저장하면
    # False 가 되고, 그 뒤로 자동 감지는 이 행의 분류를 덮지 않는다.
    reply_auto       = Column(Boolean, default=False)
    # 이 활동이 메일함의 어느 발신 메일에서 왔는가(email_messages.id). KTMS 밖(메일
    # 프로그램)에서 보낸 홍보 메일을 Mail 화면에서 "Promo"로 등록한 행만 채워진다 —
    # 같은 메일을 두 번 등록하지 않는 기준이자, 원문으로 되짚어 가는 길이다.
    sent_email_id    = Column(Integer, ForeignKey("email_messages.id"), nullable=True)
    owner_id         = Column(Integer, ForeignKey("users.id"), nullable=True)  # 담당자(PIC)
    created_at       = Column(DateTime, default=datetime.utcnow)


class ScheduleEvent(Base):
    """대시보드 Schedule 카드에서 직접 입력·관리하는 일정. 별도 메뉴 없이 카드 내 모달로 등록.

    작성자(owner_id)만(또는 admin) 수정·삭제할 수 있고, 목록은 팀 공용으로 전체 표시한다.
    """
    __tablename__ = "schedule_events"
    id          = Column(Integer, primary_key=True)
    date        = Column(String(10))    # 일정일 YYYY-MM-DD
    title       = Column(String(200))   # 제목
    event_type  = Column(String(40))    # 유형: 미팅/출장/납기/기타 등
    notes       = Column(Text)          # 예정 사항(안건·준비물)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True)  # 관련 고객사(선택)
    owner_id    = Column(Integer, ForeignKey("users.id"), nullable=True)      # 담당자(PIC)
    # 언제·어디서·누구와 — 시간은 'HH:MM'(끝 시간은 선택), 참석자는 자유 입력(쉼표·줄바꿈).
    time_start  = Column(String(5))
    time_end    = Column(String(5))
    location    = Column(String(200))
    location_mode = Column(String(10))  # online / offline — NULL·빈 값 = 안 고름(화면이 장소로 짐작)
    attendees   = Column(Text)          # 한 줄에 한 명(줄바꿈 구분)
    # 번호 붙은 안건과 그 안건의 결과 — [{"text": 안건, "result": 결과}].
    agenda      = Column(JSON, default=list)
    # 진행 후 기록 — planned(예정) / done(진행 완료) / cancelled(취소).
    status      = Column(String(12), default="planned")
    minutes     = Column(Text)          # 안건 밖의 기타 진행 내용
    outcome     = Column(Text)          # 결과·후속 조치
    # 출장(Business trip) 보고서의 나머지 — 개요·후속 조치·일정·경비·업체별 메모(JSON 한 덩어리).
    trip        = Column(JSON)
    created_at  = Column(DateTime, default=datetime.utcnow)


class FreightQuote(Base):
    """딜의 배송비 견적 한 건(운송사·포워더). 고른 견적의 실제 비용은 FinancePayable 로 선다(payable_id).

    FK 를 걸지 않는다 — 지급은 Finance 에서, 포장(CI)·딜은 제 화면에서 지워질 수 있고, 그때
    이 줄이 남의 삭제를 막아서는 안 된다(읽는 쪽이 없는 것으로 본다)."""
    __tablename__ = "freight_quotes"
    id          = Column(Integer, primary_key=True)
    rfq_id      = Column(Integer, index=True, nullable=False)
    order_id    = Column(Integer)          # 이 고객 P/O 의 선적(비우면 딜 전체)
    ci_id       = Column(Integer)          # 이 포장(CI)의 배송(비우면 선적 전체)
    carrier     = Column(String(120))      # DHL · FedEx · 포워더
    vendor_id   = Column(Integer)          # 거래선 명부 연결(선택, 입금 계좌)
    service     = Column(String(120))
    quote_no    = Column(String(80))
    quote_date  = Column(String(10))
    valid_until = Column(String(10))
    transit     = Column(String(80))       # 소요 기간
    weight      = Column(String(80))       # 중량·부피(견적 기준)
    tracking_no = Column(String(80))       # 운송장·AWB
    bill_no     = Column(String(80))       # 운송사 청구서 번호
    currency    = Column(String(10), default="KRW")
    amount      = Column(Float, default=0.0)      # 견적 공급가액(부가세 별도)
    vat_amount  = Column(Float, default=0.0)
    awarded     = Column(Boolean, default=False)  # 이 견적으로 보낸다
    payable_id  = Column(Integer)                 # FinancePayable.id — 등록된 실제 비용
    notes       = Column(Text)
    filename    = Column(String(255))             # 견적서·청구서 원본
    mime        = Column(String(120))
    data        = Column(LargeBinary)
    created_at  = Column(DateTime, default=datetime.utcnow)


class FinancePayable(Base):
    """지급대장(회사 지급 예정·이력) — 거래선 지급뿐 아니라 임차료·급여 등 운영비 포함.

    한 행 = 하나의 지급 의무. 반복(recurrence)이 있으면 캘린더·목록에서 기간 내 발생분을
    가상으로 펼쳐 보여주고, 반복 항목의 개별 회차 납부 여부는 paid_dates(JSON 날짜 목록)로
    관리한다. 일회성(recurrence='none') 항목은 paid/paid_date 로 관리한다.
    프로젝트(RFQ) 파이프라인과 무관하게 독립 관리한다(임차료·급여·세금 등)."""
    __tablename__ = "finance_payables"
    id           = Column(Integer, primary_key=True)
    category     = Column(String(40))    # 분류: 거래선지급/임차료/급여/공과금/세금/기타
    counterparty = Column(String(200))   # 거래선·수취인(자유 입력)
    vendor_id    = Column(Integer, ForeignKey("vendors.id"), nullable=True)  # 등록 거래선 연결(선택)
    description  = Column(String(200))   # 내역
    amount       = Column(Float, default=0.0)   # 지급 총액(공급가액 + 부가세)
    # 총액에 포함된 부가세(매입세액). 공급가액 = amount - vat_amount.
    # 결산·부가세 화면의 매입세액 집계에 그대로 쓰인다(면세·급여 등은 0).
    vat_amount   = Column(Float, default=0.0)
    currency     = Column(String(10), default="KRW")
    # 청구서 발행일 YYYY-MM-DD (선택) — 벤더 청구서(APRecord.bill_date)와 같은 뜻.
    # 고지서·계산서를 받은 날. 없으면 빈 값.
    bill_date    = Column(String(10))
    due_date     = Column(String(10))    # 지급 예정일 YYYY-MM-DD (반복이면 최초 회차일)
    recurrence   = Column(String(10), default="none")  # none/monthly/quarterly/yearly
    recur_until  = Column(String(10))    # 반복 종료일(비우면 무기한) YYYY-MM-DD
    paid         = Column(Boolean, default=False)  # 일회성 항목 납부 완료
    paid_date    = Column(String(10))    # 일회성 항목 납부일 YYYY-MM-DD
    paid_dates   = Column(JSON, default=list)  # 반복 항목의 납부 완료 회차일 목록
    # 실제 납부일 — 예정일(회차일)과 다를 수 있어 {회차일: 납부일} 로 따로 보관.
    # (일회성 항목은 paid_date 사용. paid_dates 는 '납부 여부' 판정의 단일 소스로 유지)
    payments     = Column(JSON, default=dict)
    # 외화 지급에 실제로 적용한 환율(1 외화 = ? KRW). 송금하는 날 은행에서 정해지는 값이라
    # 그 달의 대표 환율(매매기준율)보다 정확하다 — 적혀 있으면 원화 집계가 이 값을 쓴다.
    fx_rate      = Column(Float, nullable=True)
    # 이 지급이 걸린 프로젝트(RFQ) — 컨설팅 수수료처럼 '어느 딜에서 나온 지급인가'가
    # 금액의 근거인 항목에만 채운다. 벤더 청구(AP)는 오더에 매여 있어 이 칸을 쓰지 않는다.
    rfq_id       = Column(Integer, ForeignKey("rfqs.id"), nullable=True)
    # 이 비용이 걸리는 기간 'YYYY-MM' (선택). 고지서 한 장이 여러 달을 덮을 때 쓴다 —
    # 4대보험 두 달치를 한 번에 고지받는 경우처럼. 채워 두면 손익·결산이 그 달들에
    # 금액을 고르게 나눠 싣는다(비우면 청구일 한 달에 통째로 선다).
    accrual_from = Column(String(7))
    accrual_to   = Column(String(7))
    # 이 지급을 보낼 계좌 — 임차료·급여·세금 가상계좌처럼 거래선 명부에 없는 수취인이
    # 대부분이라 지급 건에 직접 둔다. 비어 있으면 연결 거래선(vendor_id)의 계좌를 쓴다.
    bank_name    = Column(String(120))
    bank_account = Column(String(120))
    bank_holder  = Column(String(120))
    notes        = Column(Text)
    owner_id     = Column(Integer, ForeignKey("users.id"), nullable=True)  # 등록자
    # 경비 청구서를 승인해 만든 지급이면 그 청구서 — 손익이 이 지급을 청구서 줄로 풀어 싣는다.
    expense_claim_id = Column(Integer, nullable=True)
    created_at   = Column(DateTime, default=datetime.utcnow)


class ExpenseClaim(Base):
    """경비 청구서 — 직원 1명 × 한 달 1장. 개인 돈(개인카드·현금)으로 쓴 업무 경비만 담는다
    (법인카드는 카드 대금이 따로 나가므로 여기 넣지 않는다).

    작성(draft) → 제출(submitted) → 승인(approved: Outflow 지급 1건이 생긴다) / 반려(rejected).
    지급 여부는 그 지급(FinancePayable.expense_claim_id)에서 읽는다. 손익은 그 지급을 이
    청구서의 줄로 풀어 분류(식대·교통비…)·사용일 기준으로 싣는다(routers/expenses.py)."""
    __tablename__ = "expense_claims"
    id           = Column(Integer, primary_key=True)
    user_id      = Column(Integer, ForeignKey("users.id"), nullable=True)   # 청구자
    claimant     = Column(String(120))    # 청구자 이름(지급 수취인 이름이 된다)
    month        = Column(String(7))      # 'YYYY-MM'
    status       = Column(String(12), default="draft")   # draft/submitted/approved/rejected
    # 사용 건 [{id, date, category, detail, place, amount(부가세 포함), vat, rfq_id, receipt_id,
    #          trip_key, trip_title, note}]
    lines        = Column(JSON, default=list)
    note         = Column(Text)
    submitted_at = Column(String(16))
    approved_at  = Column(String(16))
    approver     = Column(String(120))
    reject_note  = Column(Text)
    payable_id   = Column(Integer)        # 승인 때 만든 지급(FinancePayable.id)
    created_at   = Column(DateTime, default=datetime.utcnow)


class ExpenseReceipt(Base):
    """경비 청구 줄의 영수증 원본(사진·PDF)."""
    __tablename__ = "expense_receipts"
    id         = Column(Integer, primary_key=True)
    claim_id   = Column(Integer, index=True)
    filename   = Column(String(255))
    mime       = Column(String(120))
    data       = Column(LargeBinary)
    created_at = Column(DateTime, default=datetime.utcnow)


class FinancePayee(Base):
    """지급처 명부 — 딜 밖의 돈을 받는 곳(임대인·세무대리인·4대보험공단·국세청·직원 급여 등).

    거래선(Vendor)·소개자(Consultant)는 각자 명부가 있다. 그 밖의 수취인은 지급 건마다 계좌를
    따로 적어 같은 곳으로 새 지급을 만들 때마다 다시 적어야 했다. 여기 한 번 적으면 이름이
    같은 지급(FinancePayable.counterparty)이 이 계좌를 쓴다. 지급 건 자신의 계좌 칸은 '이번만
    다른 계좌'일 때만 채운다(routers/payees.py)."""
    __tablename__ = "finance_payees"
    id           = Column(Integer, primary_key=True)
    name         = Column(String(200), nullable=False)   # 지급 건의 counterparty 와 같은 이름
    category     = Column(String(40))     # 기본 분류(임차료·세금·급여·공과금·기타) — 새 지급에 미리 채운다
    bank_name    = Column(String(120))
    bank_account = Column(String(120))
    bank_holder  = Column(String(120))
    swift        = Column(String(40))
    biz_no       = Column(String(60))     # 사업자등록번호
    contact      = Column(String(200))    # 담당자·전화·이메일(자유)
    notes        = Column(Text)
    created_at   = Column(DateTime, default=datetime.utcnow)


class FinanceIncome(Base):
    """수입대장(프로젝트 매출 외 기타 수입) — FinancePayable 의 수입측 대응.

    이자·환급·잡수입처럼 고객 청구(ARRecord)와 무관한 입금을 관리한다. 컬럼 구성과
    반복(recurrence)·회차 처리 규칙은 FinancePayable 과 동일해 같은 헬퍼를 함께 쓴다
    (paid=수령 완료, paid_date/payments=실제 입금일)."""
    __tablename__ = "finance_incomes"
    id           = Column(Integer, primary_key=True)
    category     = Column(String(40))    # 분류: 이자수입/환급/잡수입/기타
    counterparty = Column(String(200))   # 지급처(자유 입력)
    customer_id  = Column(Integer, ForeignKey("customers.id"), nullable=True)  # 등록 고객 연결(선택)
    description  = Column(String(200))
    amount       = Column(Float, default=0.0)
    currency     = Column(String(10), default="KRW")
    due_date     = Column(String(10))    # 입금 예정일(반복이면 최초 회차일)
    recurrence   = Column(String(10), default="none")
    recur_until  = Column(String(10))
    paid         = Column(Boolean, default=False)  # 일회성 수령 완료
    paid_date    = Column(String(10))    # 실제 입금일
    paid_dates   = Column(JSON, default=list)  # 반복 항목의 수령 완료 회차일
    payments     = Column(JSON, default=dict)  # {회차일: 실제 입금일}
    notes        = Column(Text)
    owner_id     = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at   = Column(DateTime, default=datetime.utcnow)


class FinanceTask(Base):
    """Finance 캘린더의 할 일 — 금액 없는 기한(세무 신고, 세무사 자료 전달 등).

    반복 규칙(due_date·recurrence·recur_until)은 지급대장과 같아 _finance_occurrences 로
    회차를 펼친다. 회차별 완료는 done_dates(완료한 회차일)와 done_map({회차일: 실제 완료일}),
    일회성은 done/done_on 으로 관리한다. 알림은 remind_days 일 전부터 상단 종에 뜬다."""
    __tablename__ = "finance_tasks"
    id           = Column(Integer, primary_key=True)
    title        = Column(String(200))
    category     = Column(String(40))    # Tax / Accounting / Payroll / Other
    assignee     = Column(String(120))   # 누가 하는가(자유 입력 — 세무사·담당자 이름)
    due_date     = Column(String(10))    # 기한 YYYY-MM-DD (반복이면 최초 회차일)
    recurrence   = Column(String(10), default="none")  # none/monthly/quarterly/yearly
    recur_until  = Column(String(10))
    remind_days  = Column(Integer, default=3)
    done         = Column(Boolean, default=False)     # 일회성 완료
    done_on      = Column(String(10))                 # 일회성 실제 완료일
    done_dates   = Column(JSON, default=list)         # 반복: 완료한 회차일
    done_map     = Column(JSON, default=dict)         # 반복: {회차일: 실제 완료일}
    notes        = Column(Text)
    preset       = Column(String(40))    # 세무 기본 세트에서 만든 항목의 열쇠(중복 등록 방지)
    owner_id     = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at   = Column(DateTime, default=datetime.utcnow)


class FinanceTransfer(Base):
    """환전(계좌 간 통화 이동) — 외화 계좌에서 팔고 원화 계좌로 받는 것 같은 회사 안의 이동.

    매출도 비용도 아니다: 한 통화 계좌에서는 유출, 다른 통화 계좌에서는 유입으로 같은 날
    현금흐름에 서고 손익·부가세에는 들지 않는다. 다만 외화를 장부에 올린 환율과 실제로
    판 환율이 다르면 그 차이(실현 환차손익)는 손익에 선다(finance._fx_realized).
    적용환율은 저장하지 않는다 — 두 금액이 곧 근거이고, 환율은 거기서 나눠 나온다.
    수수료(fee)는 환전 때 따로 떼인 금액이 있을 때만(대개 환율 안에 녹아 있다) — 그
    통화(fee_currency) 계좌의 유출이자 운영비 '수수료'로 센다."""
    __tablename__ = "finance_transfers"
    id            = Column(Integer, primary_key=True)
    date          = Column(String(10))     # 환전일 YYYY-MM-DD
    from_currency = Column(String(10))     # 판 통화(나간 쪽)
    from_amount   = Column(Float, default=0.0)
    to_currency   = Column(String(10))     # 받은 통화(들어온 쪽)
    to_amount     = Column(Float, default=0.0)
    fee           = Column(Float, default=0.0)
    fee_currency  = Column(String(10), default="KRW")
    description   = Column(String(200))
    notes         = Column(Text)
    owner_id      = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at    = Column(DateTime, default=datetime.utcnow)


class FinanceBalanceAnchor(Base):
    """통화(계좌)별 기준 잔고 — '이 날 마감 때 통장 잔고가 얼마였다'는 한 점.

    현금흐름은 이 한 점에서 실제로 오간 돈을 앞뒤로 굴려 창의 기초잔고를 낸다. 예전엔
    화면에 기초잔고를 매번 손으로 넣어야 했고(저장도 안 됐다), 창의 시작월을 바꾸면
    그 날짜 기준 잔고를 다시 구해 넣어야 했다."""
    __tablename__ = "finance_balance_anchors"
    currency   = Column(String(10), primary_key=True)
    as_of      = Column(String(10))    # 이 날 마감 기준 YYYY-MM-DD
    amount     = Column(Float, default=0.0)
    updated_at = Column(DateTime, default=datetime.utcnow)


class MarketingAsset(Base):
    """홍보 이메일 첨부용 자료 라이브러리(회사소개서·브로슈어 등). DB BLOB 저장
    (Render 파일시스템 휘발 회피 — DeliveryProof 와 동일 방식). 홍보 메일 작성 시
    라이브러리에서 골라 첨부하거나, 작성 화면에서 즉석 업로드도 병행 지원한다."""
    __tablename__ = "marketing_assets"
    id          = Column(Integer, primary_key=True)
    label       = Column(String(200))   # 표시 이름(예: "회사소개서 2026", "Pump Brochure")
    filename    = Column(String(255))    # 원본 파일명(첨부 시 사용)
    mime        = Column(String(120))
    size        = Column(Integer)        # 바이트 크기(목록 표시용)
    data        = Column(LargeBinary)
    owner_id    = Column(Integer, ForeignKey("users.id"), nullable=True)  # 업로더
    created_at  = Column(DateTime, default=datetime.utcnow)


# ── Email history ─────────────────────────────────────────────────────────────

class EmailMessage(Base):
    """회사 메일함에서 가져온 메일 1통 — 프로젝트(RFQ)와 거래처에 연결해 보관한다.

    IMAP 동기화(services/mail_sync.py)가 받은편지함·보낸편지함을 읽어 채운다.
    저장 대상은 Settings 에 등록된 고객·벤더 주소와 오간 메일, 그리고 이미 저장한
    메일의 답장(스레드)뿐이다 — 사내·개인 메일은 아예 들이지 않는다.

    본문은 평문만, 그것도 상한(MAX_BODY_CHARS)까지만 담는다. 첨부는 이름·크기만
    남긴다(원본은 메일함에 있고, DB 전송량은 아껴야 한다)."""
    __tablename__ = "email_messages"
    id          = Column(Integer, primary_key=True)
    # RFC Message-ID — 같은 메일을 두 번 담지 않게 하는 기준이자 스레드의 마디.
    message_id  = Column(String(400), unique=True, index=True)
    in_reply_to = Column(String(400))            # 직전 메일의 Message-ID
    refs        = Column(JSON, default=list)     # References 헤더(스레드 조상 전부)
    thread_key  = Column(String(400), index=True)  # 스레드 뿌리의 Message-ID(없으면 자기 자신)
    direction   = Column(String(3))              # in = 수신, out = 발신
    from_addr   = Column(String(320))
    from_name   = Column(String(200))
    to_addrs    = Column(JSON, default=list)
    cc_addrs    = Column(JSON, default=list)
    subject     = Column(String(500))
    body_text   = Column(Text)                   # 평문 본문(상한까지)
    truncated   = Column(Boolean, default=False)  # 본문을 상한에서 잘랐는지
    attachments = Column(JSON, default=list)     # [{"name": "...", "size": 12345}]
    sent_at     = Column(String(16), index=True)  # "YYYY-MM-DDTHH:MM" (KST)
    # 연결 — 프로젝트(딜)와 상대 거래처. 못 붙인 메일은 rfq_id=NULL 로 '미분류 함'에 남는다.
    rfq_id      = Column(Integer, ForeignKey("rfqs.id"), nullable=True, index=True)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True)
    vendor_id   = Column(Integer, ForeignKey("vendors.id"), nullable=True)
    # 어떻게 붙었는지 — thread | docno | vessel | subject | manual.
    # 자동 연결을 사람이 검증할 수 있게 남긴다.
    match_by    = Column(String(20))
    # 어느 딜에도 속할 수 없는 메일 — 회사 소개·인사·자동회신 같은 것들.
    # 미분류 함은 "아직 딜을 못 정한 메일"이 쌓이는 곳이라, 애초에 딜이 없는 메일이
    # 섞여 있으면 처리할 수 없는 줄만 남아 함 자체가 방치된다. 지우지는 않는다 —
    # 거래처와 오간 기록이고, 되돌릴 수 있어야 한다.
    not_deal    = Column(Boolean, default=False)
    # 이 메일을 읽어 온 사서함(sales@·samcho@…). 같은 메일이 두 곳에 오면 먼저 읽은 쪽.
    # 첨부 원본은 메일함에만 있으므로, 나중에 다시 받을 때 어느 사서함을 열지 알려 준다.
    received_account = Column(String(200))
    summary     = Column(Text)                   # Claude 한두 줄 요약(없으면 아직 안 만든 것)
    summarized_at = Column(DateTime)
    created_at  = Column(DateTime, default=datetime.utcnow)


class EmailSyncState(Base):
    """IMAP 동기화 진행 표시 — 폴더별로 어디까지 읽었는지.

    UID 는 폴더 안에서만 뜻이 있고 uid_validity 가 바뀌면 전부 무효가 되므로 함께 둔다
    (바뀌면 처음부터 다시 읽되, message_id 유일 제약이 중복 저장을 막는다)."""
    __tablename__ = "email_sync_state"
    folder       = Column(String(200), primary_key=True)
    uid_validity = Column(String(40))
    # 읽은 구간 = [backfill_uid, last_uid]. 새 메일은 위로, 못 읽은 옛 메일은 아래로 넓힌다
    # (첫 동기화가 최신부터 집기 때문에 아래쪽 경계를 따로 들고 있어야 한다).
    last_uid     = Column(Integer, default=0)
    backfill_uid = Column(Integer, default=0)
    last_synced_at = Column(DateTime)
    last_error   = Column(Text)


class RfqCandidate(Base):
    """RFQ 후보 — 딜에 붙지 않은 받은 메일을 '새 RFQ 인가' 판정한 결과(services/rfq_detect.py).

    메일 한 통에 한 줄(email_id 유일). RFQ 가 아니라고 본 메일도 남긴다 — 같은 메일을
    다시 판정하지 않기 위해서다. 화면의 후보 목록은 is_rfq 이고 status=pending 인 줄만 본다.
    자동 승인은 없다: 사람이 승인해야 프로젝트·드라이브 폴더가 생긴다."""
    __tablename__ = "rfq_candidates"
    id             = Column(Integer, primary_key=True)
    email_id       = Column(Integer, ForeignKey("email_messages.id"), unique=True, index=True)
    is_rfq         = Column(Boolean, default=False)
    confidence     = Column(Float, default=0.0)
    customer_id    = Column(Integer, ForeignKey("customers.id"), nullable=True)
    customer_guess = Column(String(200))     # 고객사 명부에 없을 때 메일에서 읽은 이름
    vessel_id      = Column(Integer, ForeignKey("vessels.id"), nullable=True)
    vessel         = Column(String(120))     # 메일에서 읽은 선박명(명부에 없을 수 있다)
    item_title     = Column(String(200))     # 프로젝트 제목 제안(메이커·장비·부품)
    work_type      = Column(String(10))      # PARTS | SERVICE
    folder_name    = Column(String(200))     # 제안 드라이브 폴더명 — yymmdd 약칭 선박 제목
    reason         = Column(String(400))     # 판정 근거 한 줄(한국어)
    status         = Column(String(12), default="pending")   # pending | approved | rejected
    rfq_id         = Column(Integer, ForeignKey("rfqs.id"), nullable=True)   # 승인으로 생긴 딜
    model          = Column(String(60))
    decided_by     = Column(Integer, ForeignKey("users.id"), nullable=True)
    decided_at     = Column(DateTime)
    created_at     = Column(DateTime, default=datetime.utcnow)


class DealLineAward(Base):
    """딜의 품목 줄 하나를 어느 벤더 견적에서 살지 — 라인별 매입처 채택.

    한 프로젝트에 품목이 열일곱 줄이면 그 열일곱 줄이 모두 한 곳에서 오지는 않는다.
    A는 여섯 줄, B는 아홉 줄, 나머지 두 줄은 아직 아무도 못 준다고 한다. 지금까지는
    그 선택이 사람 머릿속에만 있었고, 고객 견적서(4단계)와 벤더 발주서(6단계)를 만들
    때마다 다시 떠올려야 했다. 이 표가 그 선택을 기억한다.

    한 줄에 한 벤더다(rfq_id+lid 유일). 같은 품목을 두 곳에 쪼개 발주하지 않는다는
    운영 규칙을 스키마로 못박았다 — 쪼개야 하면 1단계에서 줄을 둘로 나눈다.

    lid 는 RFQ.items 의 라인 ID(불변). 품번이 아니라 lid 로 잡는 이유는 품번이
    비거나("A/E GOVERNOR MOTOR"), 시리얼이 품번 칸에 들어오거나("s/n 51680007"),
    벤더가 자기 품번으로 바꿔 회신하는 일이 실제로 흔하기 때문이다.
    """
    __tablename__ = "deal_line_awards"
    id              = Column(Integer, primary_key=True)
    rfq_id          = Column(Integer, ForeignKey("rfqs.id"), index=True, nullable=False)
    lid             = Column(String(16), nullable=False)
    # 채택한 벤더 견적. 견적이 지워지면 이 채택도 함께 지운다(라우터에서 정리).
    vendor_quote_id = Column(Integer, ForeignKey("vendor_quotes.id"), index=True)
    # 그 견적이 이 줄에 대안을 여럿 냈으면 그중 몇 번째인가(0부터). 대안이 없으면 NULL.
    alt             = Column(Integer)
    # 견적을 거슬러 올라가지 않고도 "누구에게 사기로 했나"를 바로 읽으려는 사본.
    vendor_id       = Column(Integer, ForeignKey("vendors.id"))
    # 채택 시점의 단가·통화·납기 스냅샷. 벤더가 견적을 고쳐 보내도 "그때 무엇을 보고
    # 골랐는지"가 남는다(현재가는 vendor_quote_id 를 따라가면 언제든 다시 읽는다).
    unit_cost       = Column(Float)
    currency        = Column(String(10))
    lead_time       = Column(String(60))
    reason          = Column(String(200))   # 최저가가 아닌 곳을 고를 때의 근거(선택)
    chosen_at       = Column(String(16))    # "YYYY-MM-DDTHH:MM" (KST)
    chosen_by       = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at      = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (UniqueConstraint("rfq_id", "lid", name="uq_deal_line_award"),)
