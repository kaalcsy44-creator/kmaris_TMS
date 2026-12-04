import { API_BASE } from "./config";
import { getToken, clearAuth } from "./auth";
import { invalidateCache } from "./useCachedData";
import type { PermGrid } from "./auth";
import type {
  ArCandidate,
  ClaimCost,
  CreditNoteItem,
  ClaimRow,
  FinanceClaimsData,
  RfqOverview,
  CustomerOption,
  NotificationData,
  VendorTagSuggestionRow,
  MailMessageFull,
  VendorOption,
  RfqDetail,
  DashboardData,
  PoRow,
  PoDetail,
  PoWorkItem,
  PoWorkOptions,
  BusinessCardOcr,
  SiteProfile,
  PayableBillOcr,
  RfqOcrResult,
  RfqSourceFile,
  OrderOcrResult,
  VendorPoPreview,
  VendorRfqPreview,
  VendorQuoteItem,
  CustomerQuoteItem,
  QuotationTerms,
  VendorQuoteForImport,
  VendorQuoteOverviewRow,
  DocumentDetail,
  DocumentWorkItem,
  TaxInvoiceItem,
  DocCharges,
  QtnRow,
  VrfqRow,
  DocRow,
  VendorPoRow,
  ArData,
  ApByOrderRow,
  ApSave,
  DealPayables,
  FinancePayable,
  FinancePayableSave,
  FinanceIncomeSave,
  FinanceReceivable,
  FxQuote,
  FinanceSummary,
  FinanceClosing,
  FinanceProfit,
  FinanceConsultingRow,
  SettingsConsultant,
  FinanceCashflow,
  FinanceTransfer,
  FinanceTransferSave,
  FinanceBalanceAnchors,
  FinanceLedgerBalance,
  FinanceCashflowItems,
  CashBucket,
  FinanceCalendarEvent,
  SettingsCustomer,
  SettingsVendor,
  SettingsMaker,
  SettingsVessel,
  VesselSanction,
  SettingsItem,
  ItemCategory,
  ItemLedger,
  ShipMap,
  AutoCategoryProposal,
  ItemPriceRow,
  SettingsUser,
  CompanyProfile,
  PipelineData,
  StageNote,
  VendorRfqDetail,
  VendorQuoteDetail,
  CustomerQuotationDetail,
  PurchaseOrderDetail,
  MarketingRow,
  MarketingOverview,
  ScheduleRow,
  TripReport,
  TripReportOcr,
  TripRowsOcr,
  TripSheet,
  StatisticsData,
  StatDebugData,
  SearchData,
  MailDateRow,
  MailDigest,
  MailMessage,
  MailStatus,
  MailUnknownAddr,
  MailAddrLink,
  MailAttachResult,
  MailRegisterResult,
  MailSyncResult,
  MailAutoMatchResult,
  UnmatchedMailGroup,
  PromoCandidateGroup,
  MailPromoLogResult,
  ProjectMail,
  LineBoard,
  AwardedItems,
} from "./types";

function authHeaders(json = false): HeadersInit {
  const token = getToken();
  const h: Record<string, string> = {};
  if (token) h.Authorization = `Bearer ${token}`;
  if (json) h["Content-Type"] = "application/json";
  return h;
}

async function handle<T>(res: Response, path: string): Promise<T> {
  if (res.status === 401) {
    clearAuth();
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("인증이 필요합니다.");
  }
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { detail?: unknown };
    // FastAPI 가 길을 못 찾았을 때 내놓는 기본 문구는 "Not Found" 한마디다. 그대로
    // 띄우면 무엇이 없다는 말인지 알 수가 없다 — 우리 핸들러는 이 표기를 쓰지 않으므로
    // (우리 것은 "Not found" 이거나 한국어다) 이 문구는 곧 "서버에 이 길이 없다"는
    // 뜻이고, 화면만 새로 올라가고 API 가 예전 판으로 남았을 때 여기에 걸린다.
    if (res.status === 404 && e?.detail === "Not Found") {
      throw new Error(`서버에 이 기능이 아직 없습니다 (404 ${path}) — API 배포본이 화면보다 낮습니다.`);
    }
    throw new Error(errorDetailToString(e?.detail) || `API ${res.status} ${res.statusText} — ${path}`);
  }
  return res.json() as Promise<T>;
}

// FastAPI 오류 detail 을 사람이 읽을 문자열로. 문자열이면 그대로, 검증오류(배열)면 msg 결합,
// 객체면 JSON 으로. (예전엔 배열/객체를 new Error 에 그대로 넘겨 "[object Object]" 로 표시됐다.)
function errorDetailToString(detail: unknown): string {
  if (!detail) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => (d && typeof d === "object" && "msg" in d ? String((d as { msg: unknown }).msg) : JSON.stringify(d)))
      .filter(Boolean)
      .join("; ");
  }
  if (typeof detail === "object") {
    const d = detail as { msg?: unknown; detail?: unknown };
    if (typeof d.msg === "string") return d.msg;
    try {
      return JSON.stringify(detail);
    } catch {
      return "";
    }
  }
  return String(detail);
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: authHeaders(),
    cache: "no-store",
  });
  return handle<T>(res, path);
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: authHeaders(true),
    body: JSON.stringify(body),
  });
  return handle<T>(res, path);
}

async function postBlob(path: string, body: unknown): Promise<Blob> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: authHeaders(true),
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    clearAuth();
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("인증이 필요합니다.");
  }
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { detail?: unknown };
    throw new Error(errorDetailToString(e?.detail) || `API ${res.status} ${res.statusText} — ${path}`);
  }
  return res.blob();
}

/** GET 으로 파일(블롭)을 받는다 — PDF 처럼 본문 없이 내려받는 문서용. */
async function getBlob(path: string): Promise<Blob> {
  const res = await fetch(`${API_BASE}${path}`, { headers: authHeaders(), cache: "no-store" });
  if (res.status === 401) {
    clearAuth();
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("인증이 필요합니다.");
  }
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { detail?: unknown };
    throw new Error(typeof e.detail === "string" ? e.detail : `요청 실패 (${res.status})`);
  }
  return res.blob();
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "PUT",
    headers: authHeaders(true),
    body: JSON.stringify(body),
  });
  return handle<T>(res, path);
}

async function patch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "PATCH",
    headers: authHeaders(true),
    body: JSON.stringify(body),
  });
  return handle<T>(res, path);
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  return handle<T>(res, path);
}

async function postForm<T>(path: string, body: FormData, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: authHeaders(),
    body,
    signal,
  });
  return handle<T>(res, path);
}

export function fetchRfqOverview(customerId?: number): Promise<RfqOverview> {
  const q = customerId ? `?customer_id=${customerId}` : "";
  return get<RfqOverview>(`/api/admin/rfq-overview${q}`);
}

export function fetchCustomers(): Promise<CustomerOption[]> {
  return get<CustomerOption[]>("/api/admin/customers");
}

/** 문서 당사자 칸 선택지 — 그 회사명으로 등록된 담당자(+대표 메일)·이메일·주소 전부. */
export type PartyOptions = {
  contacts: { name: string; email: string }[];
  emails: string[];
  addresses: string[];
};
export function fetchCustomerPartyOptions(name: string): Promise<PartyOptions> {
  return get<PartyOptions>(`/api/admin/customers/party-options?name=${encodeURIComponent(name)}`);
}

/** 거래선 태그 제안 — company 를 주면 그 회사만. */
export function fetchVendorTagSuggestions(company = ""): Promise<{ rows: VendorTagSuggestionRow[] }> {
  return get<{ rows: VendorTagSuggestionRow[] }>(
    `/api/admin/settings/vendors/tag-suggestions?company=${encodeURIComponent(company)}`
  );
}

/** 제안을 태그에 넣는다(accept) 또는 다시 묻지 않게 접는다(dismiss). */
// 메일 한 통 전문 — 태그 제안 근거(한 문장)를 펼쳐 앞뒤 내용까지 확인할 때.
export function fetchMailMessage(id: number): Promise<MailMessageFull> {
  return get<MailMessageFull>(`/api/admin/mail/message/${id}`);
}

export function decideVendorTag(
  action: "accept" | "dismiss",
  body: { company: string; kind: "maker" | "category"; ref_id: number }
): Promise<{ ok: boolean; updated: number }> {
  return post(`/api/admin/settings/vendors/tag-suggestions/${action}`, body);
}

/** 상단바 알림 — mine=1 이면 본인 담당 딜만(Finance 알림은 권한 있으면 항상). */
export function fetchNotifications(mine: boolean): Promise<NotificationData> {
  return get<NotificationData>(`/api/admin/notifications?mine=${mine ? 1 : 0}`);
}

export function globalSearch(q: string): Promise<SearchData> {
  return get<SearchData>(`/api/admin/search?q=${encodeURIComponent(q)}`);
}

// ── 거래선 한눈 요약(전역 검색 → 회사) ─────────────────────────────────────
export type PartnerKind = "customer" | "vendor" | "maker";
export type PartnerProject = {
  rfq_id: number; project_no: string; title: string; customer: string; vessel: string;
  received: string; days: number | null; stage: number; status: string;
  state: "open" | "won" | "done" | "lost"; closed_reason: string;
  items_n: number; items: string[]; po_nos: string[]; order_value: Record<string, number>;
};
export type PartnerVendorRfq = {
  vrfq_id: number; rfq_id: number; project_no: string; title: string; customer: string; vrfq_no: string;
  sent: string; days: number | null; to: string; items_n: number; items: string[];
  quotes: { vq_id: number; no: string; received: string; reply_days: number | null; currency: string; total: number | null; valid_until: string }[];
  declined: boolean; ordered: boolean; stage: number; status: string; deal_lost: boolean;
  /** 견적 불가 통보 — 일시·회신까지 걸린 일수·사유(3단계 활동기록). */
  decline: { date: string; after_days: number | null; reason: string; pic: string } | null;
};
export type PartnerSummary = {
  kind: PartnerKind; today: string; money_visible: boolean;
  info: {
    name: string; country: string[]; address: string[]; emails: string[]; phones: string[]; website: string;
    people: { name: string; email: string; phone: string }[]; record_ids: number[];
  };
  projects?: PartnerProject[];
  vessels?: string[];
  makers?: string[];
  rfqs?: PartnerVendorRfq[];
  stats?: { asked: number; replied: number; waiting: number; declined: number; avg_reply_days: number | null; pos: number };
  vendors?: { name: string; country: string; key: string }[];
  money?: {
    // 고객
    orders: number; order_value: Record<string, number>; invoiced: Record<string, number>;
    received: Record<string, number>; outstanding: Record<string, number>; overdue: Record<string, number>;
    open_ar: { ar_id: number; order_id: number; rfq_id: number; project_no: string; invoice_no: string; invoice_date: string;
      currency: string; amount: number; outstanding: number; due: string; days_overdue: number }[];
    // 거래선
    po_value: Record<string, number>;
    pos: { po_id: number; po_no: string; date: string; currency: string; amount: number; rfq_id: number; project_no: string }[];
    payable: Record<string, number>;
    open_ap: { ap_id: number; bill_no: string; currency: string; outstanding: number; due: string }[];
  };
};
export function fetchPartnerSummary(kind: PartnerKind, name: string): Promise<PartnerSummary> {
  return get(`/api/admin/partners/summary?kind=${kind}&name=${encodeURIComponent(name)}`);
}

export function fetchRfqDetail(id: number): Promise<RfqDetail> {
  return get<RfqDetail>(`/api/admin/rfq/${id}`);
}

/** 프로젝트 ↔ 공유 드라이브 폴더. enabled=false 면 서버에 드라이브 연동이 설정되지 않은 것. */
export type RfqDriveFolder = { enabled: boolean; folder_id: string; folder_url: string };
export function fetchRfqDriveFolder(rfqId: number): Promise<RfqDriveFolder> {
  return get<RfqDriveFolder>(`/api/admin/rfq/${rfqId}/drive-folder`);
}
/** 서버에 드라이브 연동이 켜져 있는가(신규 RFQ 화면의 첨부 칸 표시용). */
export function fetchDriveEnabled(): Promise<{ enabled: boolean }> {
  return get<{ enabled: boolean }>("/api/admin/drive/enabled");
}
export type DriveUploadResult = {
  folder_url: string;
  rfq_folder_url: string;
  /** 이번 업로드로 새로 만든 폴더(프로젝트 폴더·01 RFQ). */
  created?: string[];
  saved: { name: string; url: string }[];
  skipped: { name: string; reason: string }[];
  failed: { name: string; reason: string }[];
};
/** 이 파일보다 크면 보내지 않는다(서버도 같은 기준으로 건너뛴다). */
export const DRIVE_MAX_UPLOAD = 50 * 1024 * 1024;
/** 접수 첨부를 프로젝트 폴더 `01 RFQ` 에 올린다. 메신저 대화(intakeText)는 `00 접수내용.md`. */
export function uploadRfqDriveFiles(
  rfqId: number, files: File[], intakeText = "", createFolder = false
): Promise<DriveUploadResult> {
  const fd = new FormData();
  for (const f of files) fd.append("files", f, f.name || "file");
  fd.append("intake_text", intakeText);
  // 폴더가 없을 때 만들어도 되는가 — 사람이 체크했을 때만(아니면 서버가 409).
  fd.append("create_folder", createFolder ? "true" : "false");
  return postForm<DriveUploadResult>(`/api/admin/rfq/${rfqId}/drive-files`, fd);
}
/** RFQ 후보 — 받은 메일에서 찾은 새 RFQ(services/rfq_detect.py). 승인해야 프로젝트가 선다. */
export type RfqCandidate = {
  id: number;
  email_id: number;
  status: "pending" | "approved" | "rejected";
  confidence: number;
  /** 판정 근거 한 줄(한국어). */
  reason: string;
  subject: string;
  from_name: string;
  from_addr: string;
  sent_at: string;
  /** 이 메일을 읽어 온 사서함(sales@ · samcho@). */
  account: string;
  attachments: string[];
  preview: string;
  body: string;
  customer_id: number;
  customer_name: string;
  customer_contact: string;
  customer_short: string;
  /** 명부에 없을 때 메일에서 읽은 회사 이름. */
  customer_guess: string;
  vessel_id: number;
  vessel: string;
  item_title: string;
  work_type: "PARTS" | "SERVICE";
  folder_name: string;
  rfq_id: number;
  rfq_no: string;
  folder_url: string;
};
export function fetchRfqCandidates(status = "pending"): Promise<{ rows: RfqCandidate[] }> {
  return get(`/api/admin/rfq-candidates?status=${encodeURIComponent(status)}`);
}
export function runRfqDetection(): Promise<{ judged: number; candidates: number }> {
  return post("/api/admin/rfq-candidates/run", {});
}
export function rejectRfqCandidate(id: number): Promise<{ ok: boolean }> {
  return post(`/api/admin/rfq-candidates/${id}/reject`, {});
}
export type RfqApproveResult = {
  ok: boolean;
  rfq_id: number;
  rfq_no: string;
  folder_url: string;
  created?: string[];
  saved: { name: string; url: string }[];
  skipped: { name: string; reason: string }[];
  failed: { name: string; reason: string }[];
  drive_error: string;
};
export function approveRfqCandidate(
  id: number,
  body: {
    customer_id?: number;
    new_customer?: { name: string; contact?: string; email?: string; short_name?: string };
    vessel_id?: number;
    vessel_name?: string;
    project_title: string;
    work_type: "PARTS" | "SERVICE";
    customer_rfq_no?: string;
    /** 드라이브 폴더(+01 RFQ)를 만들고 메일 본문·첨부 저장 — 체크했을 때만. */
    save_to_drive?: boolean;
  }
): Promise<RfqApproveResult> {
  return post(`/api/admin/rfq-candidates/${id}/approve`, body);
}

/** 드라이브에 남기는 발행 문서 종류 → 서버가 하위 폴더(02 QTN·03 PO·04 INV)를 고른다. */
export type DriveDoc =
  | "quotation" | "vendor_po" | "pi" | "ci" | "pl" | "sa" | "sm" | "tax_invoice" | "credit_note";
/** 사람이 **다운로드한 그 파일**을 프로젝트 폴더에 한 벌 남긴다(기다리지 않는다).
 *  ref: "qtn:ID" · "order:ID" · "rfq:ID" · "vpo:ID" · "cn:ID" — 문서가 속한 프로젝트를 찾는 열쇠.
 *  드라이브가 실패해도 다운로드는 이미 끝났다 — 콘솔에만 남긴다. 미리보기에서는 부르지 않는다.
 *  같은 내용을 다시 받으면 서버가 건너뛰고, 내용이 바뀐 재발행은 " (2)" 로 따로 남는다. */
// 2026-11-10 사용자 요청으로 다운로드 시 드라이브 자동 저장을 멈췄다(서버도 DRIVE_AUTO_ARCHIVE=1 일 때만 받는다).
const DRIVE_AUTO_ARCHIVE = false;

export function archiveIssuedDoc(blob: Blob, filename: string, ref: string, doc: DriveDoc): void {
  if (!DRIVE_AUTO_ARCHIVE) return;
  const fd = new FormData();
  fd.append("file", blob, filename);
  fd.append("ref", ref);
  fd.append("doc", doc);
  postForm<{ status: string; name?: string }>("/api/admin/drive/archive", fd)
    .then((r) => console.info(`[drive] ${filename}: ${r.status}${r.name && r.name !== filename ? ` → ${r.name}` : ""}`))
    .catch((e) => console.warn(`[drive] ${filename} not archived`, e));
}
/** 화면에 띄운 미리보기(blob: 주소)를 그대로 내려받을 때 — 그 파일을 드라이브에도 남긴다. */
export function archiveIssuedDocUrl(objectUrl: string, filename: string, ref: string, doc: DriveDoc): void {
  fetch(objectUrl)
    .then((r) => r.blob())
    .then((b) => archiveIssuedDoc(b, filename, ref, doc))
    .catch((e) => console.warn(`[drive] ${filename} not archived`, e));
}
/** 견적 저장 창 — 02 QTN 아래 어디에 저장되는지(드라이브에 쓰지 않는다). ref: qtn:ID · vq:ID. */
export type DriveTarget = {
  project: string;
  /** 02 QTN 폴더의 실제 이름. */
  sub: string;
  /** 02 QTN 안에 이미 있는 폴더들. */
  existing: string[];
  /** 기본 폴더 이름 — 고객사명/공급사명(같은 회사 폴더가 있으면 그 이름). */
  party: string;
};
export function fetchDriveTarget(rfqId: number, ref: string): Promise<DriveTarget> {
  return get<DriveTarget>(`/api/admin/rfq/${rfqId}/drive-target?ref=${encodeURIComponent(ref)}`);
}
export type DriveSaveResult = {
  folder_url: string;
  path: string;
  created: string[];
  saved: { name: string; url: string; same: boolean }[];
  skipped: { name: string; reason: string }[];
  failed: { name: string; reason: string }[];
};
/** 문서 파일을 프로젝트 폴더에 저장 — 사람이 창에서 누른 것만. 하위 폴더는 ref 로 서버가 정한다
 *  (qtn·vq=02 QTN, vpo=03 PO, order·rfq=04 INV). */
export function saveToDrive(
  rfqId: number, folders: string[], files: { blob: Blob; name: string }[], ref = ""
): Promise<DriveSaveResult> {
  const fd = new FormData();
  for (const f of files) fd.append("files", f.blob, f.name);
  for (const n of folders) fd.append("folders", n);
  if (ref) fd.append("ref", ref);
  return postForm<DriveSaveResult>(`/api/admin/rfq/${rfqId}/drive-save`, fd);
}
/** "폴더 만들기" 확인 창 — 만들어질 폴더 이름·위치·하위 폴더(드라이브에 쓰지 않는다). */
export type DriveSubKey = "RFQ" | "QTN" | "PO" | "INV";
export type RfqDriveFolderPreview = {
  linked: boolean;
  name: string;
  root: "PARTS" | "SERVICE";
  /** 같은 이름의 (어느 딜에도 안 걸린) 폴더가 이미 있어 그것을 잇게 된다. */
  reuse_existing: boolean;
  folder_url: string;
  subfolders: { key: DriveSubKey; name: string }[];
};
export function previewRfqDriveFolder(rfqId: number): Promise<RfqDriveFolderPreview> {
  return get<RfqDriveFolderPreview>(`/api/admin/rfq/${rfqId}/drive-folder/preview`);
}
/** "폴더 만들기" — 사람이 확인 창에서 승인했을 때만. 멱등(이미 있으면 그 폴더를 잇는다).
 *  created = 이번에 새로 만든 폴더(이미 있던 것은 빠진다). 드라이브 실패는 502. */
export function createRfqDriveFolder(
  rfqId: number, opts: { name?: string; subfolders?: DriveSubKey[] } = {}
): Promise<RfqDriveFolder & { folder_name: string; created: string[] }> {
  return post(`/api/admin/rfq/${rfqId}/drive-folder`, opts);
}
/** 드라이브에 이미 있는 프로젝트 폴더 — 이 딜과 이름이 비슷한 순. linked_to = 다른 딜이 쓰는 중. */
export type DriveFolderCandidate = {
  id: string; name: string; where: string; url: string; linked_to: string; current: boolean; score: number;
};
export function fetchDriveFolderCandidates(rfqId: number): Promise<{ root: "PARTS" | "SERVICE"; folders: DriveFolderCandidate[] }> {
  return get(`/api/admin/rfq/${rfqId}/drive-folder/candidates`);
}
/** 기존 폴더 연결(링크 또는 ID) — 드라이브에는 아무것도 쓰지 않는다. */
export function linkRfqDriveFolder(
  rfqId: number, folder: string, replace = false
): Promise<RfqDriveFolder & { folder_name: string }> {
  return put(`/api/admin/rfq/${rfqId}/drive-folder/link`, { folder, replace });
}
/** 연결만 푼다 — 폴더·파일은 그대로. */
export function unlinkRfqDriveFolder(rfqId: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/rfq/${rfqId}/drive-folder/link`);
}

export function createRfq(body: {
  customer_id: number;
  vessel_id?: number;
  customer_rfq_no?: string;
  contact_person?: string;
  cc_contact_ids?: number[];
  rfq_no?: string;
  received_at?: string;
  project_title?: string;
  work_type?: string;
  request_channel?: string;
  consultant_id?: number;
  consultant_rate?: number | null;
  notes?: string;
  // lid = 라인 ID. 수정 때 받은 값을 그대로 돌려보내야 그 줄의 이름이 유지된다
  // (새 줄은 비워 두면 서버가 붙인다). 이 값이 왕복하지 않으면 벤더 RFQ·견적·채택이
  // 가리키던 줄이 저장할 때마다 사라진다.
  items: { part_no: string; description: string; type?: string; serial_no?: string; qty: number; remark?: string; category_id?: number | null; row_kind?: string; lid?: string }[];
  source_files?: { name: string; media_type?: string; item_count: number; at?: string }[];
  /** Copy as new 의 원본 딜 id — 메일 이력 묶음을 원본과 잇는다(수신시각은 복사 시각). */
  copy_of?: number;
}): Promise<{ ok: boolean; id: number; rfq_no: string }> {
  return post("/api/admin/rfq", body);
}

/** 같은 딜에 다시 온 RFQ 추가 — 지금 RFQ 는 이력이 되고 새 RFQ 가 그 자리에 선다. */
export function addRfqRound(rfqId: number, body: {
  received_at: string;
  customer_rfq_no?: string;
  request_channel?: string;
  customer_id?: number;
  notes?: string;
  items: RfqItemBody[];
  source_files?: { name: string; media_type?: string; item_count: number; at?: string }[];
}): Promise<{ ok: boolean; round_no: number }> {
  return post(`/api/admin/rfq/${rfqId}/rounds`, body);
}
export type RfqItemBody = { part_no: string; description: string; type?: string; serial_no?: string; maker?: string; grade?: string; qty: number; unit?: string; remark?: string; category_id?: number | null; applied_to?: number | null; row_kind?: string; lid?: string };
/** 새로 받은 RFQ 문서의 줄 → 이 딜의 같은 품목 이름(lid). 못 찾은 줄은 "". 저장하지 않는다. */
export function matchRfqRoundItems(rfqId: number, items: { part_no: string; description: string; type?: string; serial_no?: string; qty: number }[]): Promise<{ lids: string[] }> {
  return post(`/api/admin/rfq/${rfqId}/rounds/match`, { items });
}
/** 마지막 RFQ 를 지우고 앞선 RFQ 로 되돌린다(roundNo 는 지금 RFQ 여야 한다). */
export function removeRfqRound(rfqId: number, roundNo: number): Promise<{ ok: boolean; round_no: number }> {
  return del(`/api/admin/rfq/${rfqId}/rounds/${roundNo}`);
}

export function updateRfq(
  rfqId: number,
  body: {
    customer_id?: number;
    vessel_id?: number;
    customer_rfq_no?: string;
    rfq_no?: string;
    contact_person?: string;
    // 대표(customer_id) 외에 함께 받은 담당자 — 보내면 목록 전체 교체.
    cc_contact_ids?: number[];
    project_title?: string;
    work_type?: string;
    request_channel?: string;
    // 0 → 소개자 연결 해제. 요율은 음수를 '비우기'(컨설턴트 기본율로 되돌림)로 읽는다.
    consultant_id?: number;
    consultant_rate?: number;
    notes?: string;
    received_at?: string;
    assignee_id?: number;
    // lid = 라인 ID(위 createRfq 주석 참고). 받은 값을 그대로 돌려보낸다.
    items?: { part_no: string; description: string; type?: string; serial_no?: string; qty: number; remark?: string; category_id?: number | null; row_kind?: string; lid?: string }[];
    /** false = 이름 없는 줄을 앞선 RFQ 품목과 자동으로 잇지 않는다(줄마다 정해서 보낼 때). */
    match_lines?: boolean;
    source_files?: { name: string; media_type?: string; item_count: number; at?: string }[];
  }
): Promise<{ ok: boolean; id: number }> {
  return patch(`/api/admin/rfq/${rfqId}`, body);
}

export function fetchAssignableUsers(): Promise<{ id: number; username: string }[]> {
  return get<{ id: number; username: string }[]>("/api/admin/assignable-users");
}

export function addRfqStageNote(
  rfqId: number,
  stage: number,
  payload: { text: string; datetime?: string; party?: string; person?: string; channel?: string; direction?: string; star?: boolean; pic?: string }
): Promise<{ ok: boolean; stage: number; notes: StageNote[] }> {
  return post(`/api/admin/rfq/${rfqId}/stage-note`, { stage, ...payload });
}

export function updateRfqStageNote(
  rfqId: number,
  stage: number,
  index: number,
  payload: { text: string; datetime?: string; party?: string; person?: string; channel?: string; direction?: string; star?: boolean; pic?: string }
): Promise<{ ok: boolean; stage: number; notes: StageNote[] }> {
  return post(`/api/admin/rfq/${rfqId}/stage-note-update`, { stage, index, ...payload });
}

export function deleteRfqStageNote(
  rfqId: number,
  stage: number,
  index: number
): Promise<{ ok: boolean; stage: number; notes: StageNote[] }> {
  return post(`/api/admin/rfq/${rfqId}/stage-note-delete`, { stage, index });
}

export function assignRfqNo(
  rfqId: number,
  body: { mode: "auto" | "manual"; rfq_no?: string }
): Promise<{ ok: boolean; rfq_no: string }> {
  return post(`/api/admin/rfq/${rfqId}/assign-no`, body);
}

// 자동채번 미리보기 — 다음에 생성될 K-Maris RFQ No.(할당하지 않음).
export function fetchNextRfqNo(): Promise<{ rfq_no: string }> {
  return get(`/api/admin/rfq/next-no?_=${Date.now()}`);
}

/** 이 딜에 이미 낸 견적 한 장 — 새 견적 번호 칸 아래에 서고, 골라서 재견적을 시작한다. */
export type ExistingQuote = {
  id: number;
  qtn_no: string;
  sent: string;
  currency: string;
  amount: number;
  discount_pct: number;
  status: string;
};

// 자동채번 미리보기 — 다음에 생성될 Quotation No.(KMS-QUO-yymm-nnn, 할당하지 않음).
// rfqId 를 주면 이 딜의 기존 견적 개정 번호 추천(suggestions)도 함께 온다.
export function fetchNextQuotationNo(
  rfqId?: number
): Promise<{ qtn_no: string; suggestions?: { qtn_no: string; note: string }[]; existing?: ExistingQuote[] }> {
  return get(`/api/admin/quotation/next-no?${rfqId ? `rfq_id=${rfqId}&` : ""}_=${Date.now()}`);
}

// 자동채번 미리보기 — 다음에 생성될 K-Maris (Vendor) P/O No.(KMS-ORD-yymm-nnn, 할당하지 않음).
export function fetchNextPoNo(): Promise<{ po_no: string }> {
  return get(`/api/admin/vendor-po/next-no?_=${Date.now()}`);
}

export function updateRfqLevel(
  rfqId: number,
  followUpLevel: string
): Promise<{ ok: boolean; follow_up_level: string }> {
  return put(`/api/admin/rfq/${rfqId}/level`, { follow_up_level: followUpLevel });
}

// 딜 종결(취소/실주) 토글. cancelled=true → 종결, false → 재활성.
// 종결 시 사유(reason 코드 + 기타 직접입력 note)를 함께 보낸다.
export function setRfqCancelled(
  rfqId: number,
  cancelled: boolean,
  reason?: string,
  reasonNote?: string,
  /** 종결·재활성이 실제로 일어난 일시 "YYYY-MM-DDTHH:MM"(KST). 비우면 서버가 지금으로. */
  at?: string
): Promise<{ ok: boolean; cancelled: boolean; close_reason?: string; close_reason_note?: string; closed_at?: string }> {
  return put(`/api/admin/rfq/${rfqId}/cancel`, {
    cancelled,
    reason: reason ?? null,
    reason_note: reasonNote ?? null,
    at: at || null,
  });
}

/** 지금 시각을 datetime-local 입력값("YYYY-MM-DDTHH:MM", 브라우저 현지시각)으로. */
export function nowLocalDateTime(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 딜 종결 사유 — Close deal 사유 선택·배지 표시 공용.
//
// 갈래는 실제로 닫힌 건들을 묶어서 정했다(2026-09 기준 39건). 한동안 사유의 절반 이상이
// "기타 + 직접 입력"이었는데, 그 자유 서술을 읽어 보면 가격·납기·메이커 직거래처럼 같은
// 말이 반복된다 — 세어 볼 수 있는 갈래는 코드로 세우고, 그 안의 사정은 노트로 남긴다.
//   badge: 목록의 좁은 칸에 들어갈 짧은 이름(라벨은 사유 선택 화면에서 쓰는 긴 문장)
//   tone : 배지 색 갈래(.close-badge.tone-<tone>)
// 코드 이름은 옛 데이터와 맞춘다 — schedule·slow_response·no_quote·other 는 이미 저장돼
// 있어 바꾸면 그 건들의 사유가 통째로 미아가 된다(라벨만 오늘의 말로 고쳐 쓴다).
export const CLOSE_REASONS: {
  code: string;
  label: string;
  badge: string;
  tone: string;
}[] = [
  { code: "price", label: "Price — lost on price", badge: "Price", tone: "price" },
  { code: "slow_response", label: "Response — slower than competitors", badge: "Response", tone: "resp" },
  { code: "no_quote", label: "No quote — unable to quote or source", badge: "No quote", tone: "noq" },
  { code: "lead_time", label: "Lead time — delivery too late", badge: "Lead time", tone: "lead" },
  { code: "direct_deal", label: "Direct deal — maker or another vendor took it", badge: "Direct deal", tone: "direct" },
  { code: "schedule", label: "On hold — cancelled, postponed or gone quiet", badge: "On hold", tone: "hold" },
  { code: "superseded", label: "Re-issued — moved to another project", badge: "Re-issued", tone: "reiss" },
  { code: "other", label: "Other (specify)", badge: "Other", tone: "other" },
];
// 사유는 여러 갈래가 겹친다 — "메이커가 직접 견적을 냈고, 그쪽이 1/3 가격이었다"는
// 한 갈래로 줄이면 둘 중 하나가 통째로 사라진다. 저장은 코드를 쉼표로 이은 한 칸
// ("price,direct_deal") — 마케팅 활동 유형이 쓰는 방식과 같다. 한 갈래만 담긴 옛 값도
// 그대로 통과한다(쉼표가 없으면 배열 길이 1).
/** 저장값 → 코드 배열. */
export function closeReasonCodes(value?: string | null): string[] {
  return value ? value.split(",").map((x) => x.trim()).filter(Boolean) : [];
}
/** 코드 배열 → 저장값. 배지 차례(CLOSE_REASONS 순)로 줄 세워 붙인다 — 고른 순서대로
 *  두면 같은 조합이 행마다 다른 차례로 보인다. */
export function joinCloseReasons(codes: string[]): string {
  const known = CLOSE_REASONS.filter((o) => codes.includes(o.code)).map((o) => o.code);
  const rest = codes.filter((c) => c && !CLOSE_REASONS.some((o) => o.code === c));
  return [...known, ...rest].join(",");
}
/** 사람이 읽는 긴 이름. 여러 갈래면 " · " 로 잇는다. */
export function closeReasonLabel(value?: string | null): string {
  return closeReasonCodes(value)
    .map((c) => CLOSE_REASONS.find((r) => r.code === c)?.label || c)
    .join(" · ");
}
/** 목록 배지용 짧은 이름 + 색 갈래. 모르는 코드(옛 데이터·수기)는 코드 그대로 중립색으로. */
export function closeReasonBadge(code?: string | null): { text: string; tone: string } {
  const hit = CLOSE_REASONS.find((r) => r.code === code);
  if (hit) return { text: hit.badge, tone: hit.tone };
  return { text: code ? code : "Closed", tone: "other" };
}
/** 저장값 → 배지 목록(갈래마다 하나). 사유가 없으면 빈 배열. */
export function closeReasonBadges(value?: string | null): { code: string; text: string; tone: string }[] {
  return closeReasonCodes(value).map((c) => ({ code: c, ...closeReasonBadge(c) }));
}

export function updateRfqStageDate(
  rfqId: number,
  stage: number,
  value: string | null
): Promise<{ ok: boolean; stage_dates: Record<string, string> }> {
  return put(`/api/admin/rfq/${rfqId}/stage-date`, { stage, value });
}

export function deleteRfq(rfqId: number): Promise<{ ok: boolean; rfq_no: string }> {
  return del(`/api/admin/rfq/${rfqId}`);
}

export function parseRfqPdf(file: File, signal?: AbortSignal): Promise<RfqOcrResult> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<RfqOcrResult>("/api/admin/ocr/rfq", fd, signal);
}

// 명함(사진·캡쳐·PDF) 인식 — Customer/Vendor 등록 폼 자동 입력용.
export function parseBusinessCard(file: File): Promise<BusinessCardOcr> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<BusinessCardOcr>("/api/admin/ocr/business-card", fd);
}

// 홈페이지 주소 → 등록 폼 값(회사명·주소·연락처·소개·취급품목·로고). 저장은 하지 않는다.
export function fetchSiteProfile(website: string, kind: "customer" | "vendor" | "maker"): Promise<SiteProfile> {
  return post<SiteProfile>("/api/admin/partners/site-profile", { website, kind });
}

// 고지서·거래명세서(사진·캡쳐·PDF) 인식 — Add payable 폼 자동 입력용(저장은 하지 않는다).
export function parsePayableBill(file: File): Promise<PayableBillOcr> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<PayableBillOcr>("/api/admin/finance/payables/ocr", fd);
}

/** 공급사 거래명세서·청구서(PDF·이미지) → 9단계 AP 폼 초안(저장 안 함). */
export function parseVendorBill(file: File): Promise<import("./types").VendorBillOcr> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm("/api/admin/ap/ocr", fd);
}

export function parseOrderPdf(file: File, signal?: AbortSignal): Promise<OrderOcrResult> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<OrderOcrResult>("/api/admin/ocr/order", fd, signal);
}

export function fetchPipeline(
  customerId?: number,
  owner?: { mine?: boolean; assignee?: number }
): Promise<PipelineData> {
  const p = new URLSearchParams();
  if (customerId) p.set("customer_id", String(customerId));
  if (owner?.mine) p.set("mine", "1");
  if (owner?.assignee) p.set("assignee", String(owner.assignee));
  const qs = p.toString();
  return get<PipelineData>(`/api/admin/pipeline${qs ? `?${qs}` : ""}`);
}

export function fetchDashboard(): Promise<DashboardData> {
  return get<DashboardData>("/api/admin/dashboard");
}

// Partners › Network — 고객·K-MARIS·거래선·메이커 관계망과 취약 신호.
export function fetchPartnerNetwork(months = 12): Promise<import("./types").PartnerNetwork> {
  return get(`/api/admin/partners/network?months=${months}`);
}

// 관계망 노드 하나의 월별 추이(상세 패널 그래프).
export function fetchNetworkTrend(node: string, months = 12): Promise<import("./types").NetTrend> {
  return get(`/api/admin/partners/network/trend?node=${encodeURIComponent(node)}&months=${months}`);
}

// 관계망 판정 기준값 — 조회/저장. 빈 객체를 저장하면 기본값으로 돌아간다.
export function fetchNetworkThresholds(): Promise<{
  values: import("./types").NetThresholds;
  defaults: import("./types").NetThresholds;
  ranges: Record<string, [number, number]>;
}> {
  return get("/api/admin/partners/network/thresholds");
}
export function saveNetworkThresholds(
  values: Partial<import("./types").NetThresholds>,
): Promise<{ values: import("./types").NetThresholds }> {
  return put("/api/admin/partners/network/thresholds", values);
}

export function fetchStatistics(months = 12): Promise<StatisticsData> {
  return get<StatisticsData>(`/api/admin/statistics?months=${months}`);
}

// 금액 KPI 감사 — Orders Won/Quoted/Revenue 가 어떤 오더·견적·AR 에서 왔는지 행 단위.
export function fetchStatisticsDebug(month?: string): Promise<StatDebugData> {
  const q = month ? `?month=${encodeURIComponent(month)}` : "";
  return get<StatDebugData>(`/api/admin/statistics-debug${q}`);
}

export function fetchVendors(): Promise<VendorOption[]> {
  return get<VendorOption[]>("/api/admin/vendors");
}

export function fetchPoOverview(): Promise<{ rows: PoRow[] }> {
  return get<{ rows: PoRow[] }>("/api/admin/po-overview");
}

export function fetchPoDetail(id: number): Promise<PoDetail> {
  return get<PoDetail>(`/api/admin/order/${id}`);
}

export function fetchPoWorkOptions(): Promise<PoWorkOptions> {
  return get<PoWorkOptions>("/api/admin/po-work-options");
}

export function createOrder(body: {
  customer_id: number;
  vessel_id?: number | null;
  quotation_id?: number | null;
  rfq_id?: number | null;
  po_no?: string;
  date?: string;
  currency?: string;
  trade_type?: string;
  promised_delivery?: string | null;
  discount_pct?: number | null;
  items: PoWorkItem[];
  terms?: QuotationTerms;
  source_files?: RfqSourceFile[];
}): Promise<{ ok: boolean; id: number; project_no: string }> {
  return post("/api/admin/orders", body);
}

export function createPurchaseOrder(body: {
  order_id: number;
  vendor_id: number;
  po_no?: string;
  date?: string;
  currency?: string;
  items: PoWorkItem[];
  terms?: QuotationTerms;
  source_files?: RfqSourceFile[];
}): Promise<{ ok: boolean; id: number; po_no: string }> {
  return post("/api/admin/vendor-pos", body);
}

// ── 단계 이메일(2·4·6) 공통 ────────────────────────────────────────────────
// 세 단계 모두 DocSendPanel 하나를 쓰고, 서버도 같은 폼 필드를 받는다.
// 본문은 body/notes/signature 세 조각으로 보내고 서버가 합친다(중복 서명 방지).
// 첨부는 multipart — 생성 문서(견적서 등)는 서버가 붙이고, files 는 사용자가 더한 것.
export interface DocEmailPreview {
  to: string;
  from?: string;
  subject: string;
  body: string;
  signature?: string;
  smtp_configured: boolean;
}

export interface DocEmailSend {
  to: string;
  from?: string;
  cc?: string;
  subject: string;
  body: string;
  notes?: string;
  signature?: string;
  includeSignature?: boolean;
  format?: "pdf" | "xlsx";
  /** 생성 문서(견적서 등)를 첨부할지. false 면 서버가 문서를 만들지 않는다. */
  includeDocument?: boolean;
  files?: File[];
}

function docEmailFormData(p: DocEmailSend): FormData {
  const fd = new FormData();
  fd.append("to", p.to);
  fd.append("from_email", p.from ?? "");
  fd.append("cc", p.cc ?? "");
  fd.append("subject", p.subject);
  fd.append("body", p.body);
  fd.append("notes", p.notes ?? "");
  fd.append("signature", p.signature ?? "");
  fd.append("include_signature", String(p.includeSignature ?? true));
  fd.append("format", p.format ?? "pdf");
  fd.append("include_document", String(p.includeDocument ?? true));
  for (const f of p.files ?? []) fd.append("files", f);
  return fd;
}

/** 표(HTML) 서명의 입력 필드. 여러 줄 칸(이메일·주소 등)은 배열로 오간다. */
export interface SignatureFields {
  closing: string;
  name: string;
  title: string;
  mobile_label: string;
  mobile: string;
  emails: string[];
  website: string;
  address: string[];
  tagline: string[];
  services: string[];
  disclaimer: string;
}

/** 담당자 이메일 서명 — 발송 화면 기본값(개인 → 회사 → 내장 기본 순으로 해석된 값).
 *  fields 는 표 서명의 입력값(없으면 폼을 채울 출발값), has_fields 로 구분한다.
 *  userId 를 주면 그 담당자의 서명을 본다(발송 화면의 서명 선택, 관리자의 대리 편집). */
export function fetchEmailSignature(lang: "en" | "ko", userId?: number | null): Promise<{
  lang: string;
  user_id: number;
  signature: string;
  is_personal: boolean;
  fields: SignatureFields;
  has_fields: boolean;
  html: string;
}> {
  const q = userId == null ? "" : `&user_id=${userId}`;
  return get(`/api/admin/settings/email-signature?lang=${lang}${q}`);
}

/** 담당자별 서명 목록 — 발송 화면에서 누구 이름으로 서명할지 고르는 선택지.
 *  평문까지 함께 와서 고르는 즉시 서명칸을 바꿀 수 있다. */
export interface SignatureOwner {
  user_id: number;
  username: string;
  name: string;
  signature: string;
  is_default: boolean;   // 개인 서명 없이 회사/내장 기본을 쓰는 사람
}
export function fetchEmailSignatures(
  lang: "en" | "ko" = "en"
): Promise<{ lang: string; me: number; rows: SignatureOwner[] }> {
  return get(`/api/admin/email/signatures?lang=${lang}`);
}

/** 개인 서명 저장(이후 모든 단계의 기본 서명). fields 를 주면 표 서명으로 저장한다.
 *  userId 는 관리자가 다른 담당자의 서명을 대신 만들 때만 준다. */
export function saveEmailSignature(
  lang: "en" | "ko",
  signature: string,
  fields?: SignatureFields | null,
  userId?: number | null
): Promise<{ ok: boolean; user_id: number; signature: string; html: string }> {
  return put(`/api/admin/settings/email-signature`, {
    lang,
    signature,
    fields,
    user_id: userId ?? null,
  });
}

/** 편집 중인 서명 필드 → 발송에 쓰일 HTML/평문 그대로(저장 전 미리보기). */
export function previewEmailSignature(
  lang: "en" | "ko",
  fields: SignatureFields
): Promise<{ html: string; text: string }> {
  return post(`/api/admin/settings/email-signature/preview`, { lang, fields });
}

export function previewVendorPo(poId: number, lang: "en" | "ko"): Promise<VendorPoPreview> {
  return post(`/api/admin/vendor-pos/${poId}/preview`, { lang, notes: "" });
}

export function sendVendorPo(p: DocEmailSend & { poId: number }) {
  return postForm<{ ok: boolean; sent_date: string }>(
    `/api/admin/vendor-pos/${p.poId}/send`,
    docEmailFormData(p)
  );
}

export function vendorPoPdfUrl(poId: number): string {
  return `${API_BASE}/api/admin/vendor-pos/${poId}/pdf`;
}

export function vendorPoXlsxUrl(poId: number): string {
  return `${API_BASE}/api/admin/vendor-pos/${poId}/xlsx`;
}

export function fetchQuotationOverview(customerId?: number): Promise<{ rows: QtnRow[] }> {
  const q = customerId ? `?customer_id=${customerId}` : "";
  return get<{ rows: QtnRow[] }>(`/api/admin/quotation-overview${q}`);
}

// ── 견적 줄 원장 — 딜의 견적별 줄 상태(발주·열림·놓침·만료). 서버 _core.quote_line_ledger ──
export type QuoteLineState = "open" | "ordered" | "lost" | "expired" | "draft";
export type QuoteLedgerLine = {
  key: string;
  lid: string;
  part_no: string;
  description: string;
  qty: number | null;
  unit: string;
  amount: number;
  status: QuoteLineState;
  orders: { order_id: number; po_no: string; other_quote: boolean }[];
  note: string;
  marked_at: string;
};
export type QuoteLedgerQuote = {
  id: number;
  qtn_no: string;
  status: string;
  /** Won · Partially won · Open · Expired · Lost · Draft */
  label: string;
  valid_until: string;
  expired: boolean;
  currency: string;
  sent_at: string;
  counts: Record<QuoteLineState, number> & { total: number };
  open_amount: number;
  lines: QuoteLedgerLine[];
};
export type QuoteLedger = {
  quotes: QuoteLedgerQuote[];
  open_lines: number;
  open_amount: Record<string, number>;
  orders: { id: number; po_no: string }[];
};

export function fetchQuoteLines(rfqId: number): Promise<QuoteLedger> {
  return get<QuoteLedger>(`/api/admin/quotation-lines/${rfqId}`);
}

/** 견적 줄 표식 — status "lost"(놓침) · "open"(다시 열기) · ""(표식 지우기). 새 원장을 돌려준다. */
export function markQuoteLines(qtnId: number, keys: string[], status: "lost" | "open" | "", note = ""): Promise<QuoteLedger> {
  return post<QuoteLedger>(`/api/admin/quotations/${qtnId}/line-status`, { keys, status, note });
}

export function fetchVrfqOverview(): Promise<{ rows: VrfqRow[] }> {
  return get<{ rows: VrfqRow[] }>("/api/admin/vrfq-overview");
}

export function fetchVendorQuoteOverview(): Promise<{
  rows: VendorQuoteOverviewRow[];
}> {
  return get<{ rows: VendorQuoteOverviewRow[] }>(
    `/api/admin/vendor-quote-overview?_=${Date.now()}`
  );
}

export function fetchDocumentsOverview(): Promise<{ rows: DocRow[] }> {
  return get<{ rows: DocRow[] }>("/api/admin/documents-overview");
}

/** 발행 문서 대장(PI·CI·PL) — 문서 1건 = 1행. Dashboard › Documents 탭. */
export type RegistryDocRow = {
  key: string;
  type: "PI" | "CI" | "PL";
  id: number;
  doc_no: string;
  date: string;
  currency: string;
  amount: number | null;
  item_count: number;
  order_id: number | null;
  rfq_id: number | null;
  customer: string;
  vessel: string;
  project_title: string;
  project_no: string;
  assignee: string;
  po_no: string;
};

export function fetchDocumentsRegistry(): Promise<{ rows: RegistryDocRow[] }> {
  return get<{ rows: RegistryDocRow[] }>("/api/admin/documents-registry");
}

export function fetchDocumentDetail(orderId: number): Promise<DocumentDetail> {
  return get<DocumentDetail>(`/api/admin/documents/${orderId}`);
}

export function updateDocumentMilestone(
  orderId: number,
  field: "consignee_confirmed_date" | "vendor_docs_sent_date",
  value: boolean
): Promise<{ ok: boolean; value: string }> {
  return post(`/api/admin/documents/${orderId}/milestone`, { field, value });
}

/** 문서 API 의 대상 — 고객 P/O(오더) 단위이거나, 아직 오더가 없는 프로젝트(딜) 단위.
 *  Proforma Invoice 는 4단계(견적 발송·선급금 청구)에서도 만드는데 그때는 오더가 없어
 *  딜에 달아 둔다. 서버가 같은 한 장으로 이어 주므로 화면은 어느 쪽으로 불러도 된다. */
/** ciId: 포장별로 나눈 CI 중 어느 것(CI·PL·Shipping Mark 내려받기). 없으면 대표 CI. */
export type DocTarget = { orderId: number; ciId?: number } | { rfqId: number; quotationId?: number };

export function docApiBase(t: DocTarget): string {
  return "orderId" in t ? `/api/admin/documents/${t.orderId}` : `/api/admin/projects/${t.rfqId}`;
}
/** 4단계(프로젝트) PI 는 보고 있는 견적 탭을 함께 보낸다 — 견적마다 P/O·PI 가 따로인 딜. */
const projQ = (t: DocTarget) => ("rfqId" in t && t.quotationId ? `?quotation_id=${t.quotationId}` : "");

/** 4단계 Proforma Invoice 화면의 문서 문맥 — 오더 상세와 같은 모양(오더 없으면 order.id = 0). */
export function fetchProjectDocContext(rfqId: number, quotationId?: number): Promise<DocumentDetail> {
  return get<DocumentDetail>(`/api/admin/projects/${rfqId}/doc-context${projQ({ rfqId, quotationId })}`);
}

export function saveProformaInvoice(
  target: DocTarget,
  body: {
    pi_no?: string;
    date?: string;
    currency: string;
    vat_rate: number;
    items: DocumentWorkItem[];
    shipping: Record<string, string>;
    terms?: Record<string, string>;
  }
): Promise<{ ok: boolean; id: number; pi_no: string }> {
  return post(`${docApiBase(target)}/pi${projQ(target)}`, body);
}

export function deleteProformaInvoice(target: DocTarget): Promise<{ ok: boolean }> {
  return del(`${docApiBase(target)}/pi${projQ(target)}`);
}

export function saveCommercialInvoice(
  orderId: number,
  body: {
    ci_no?: string;
    date?: string;
    currency: string;
    vat_rate: number;
    items: DocumentWorkItem[];
    shipping: Record<string, string>;
    terms?: Record<string, string>;
  },
  /** ciId = 고친 CI(0 이면 대표 CI). isNew = 다음 포장용 CI 를 한 장 더 만든다. */
  opt: { ciId?: number; isNew?: boolean } = {}
): Promise<{ ok: boolean; id: number; ci_no: string }> {
  return post(`/api/admin/documents/${orderId}/ci${ciQuery(opt.ciId, opt.isNew)}`, body);
}

/** 포장별 분리 발행 — 어느 CI(와 그 PL)를 다루는지 쿼리로 넘긴다(없으면 대표 CI). */
export function ciQuery(ciId?: number, isNew?: boolean): string {
  if (isNew) return "?new=true";
  return ciId ? `?ci_id=${ciId}` : "";
}

export function deleteCommercialInvoice(orderId: number, ciId?: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/documents/${orderId}/ci${ciQuery(ciId)}`);
}

// 단계(7~11) 초기화 — 이 오더에서 해당 단계의 완료 근거를 한 번에 제거해 앞 단계로 되돌린다.
export function resetStage(orderId: number, stage: number): Promise<{ ok: boolean }> {
  return post(`/api/admin/documents/${orderId}/reset-stage/${stage}`, {});
}

export function saveServiceStage(
  orderId: number,
  stage: number,
  data: Record<string, unknown>,
  complete = true
): Promise<{ ok: boolean }> {
  return post(`/api/admin/documents/${orderId}/service`, { stage, data, complete });
}

export function deleteServiceStage(orderId: number, stage: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/documents/${orderId}/service/${stage}`);
}

export function savePackingList(
  orderId: number,
  body: {
    pl_no?: string;
    date?: string;
    items: DocumentWorkItem[];
    packing_info?: string;
    shipping?: Record<string, string>;
  },
  ciId?: number
): Promise<{ ok: boolean; id: number; pl_no: string }> {
  return post(`/api/admin/documents/${orderId}/pl${ciQuery(ciId)}`, body);
}

export function deletePackingList(orderId: number, ciId?: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/documents/${orderId}/pl${ciQuery(ciId)}`);
}

export function saveTaxInvoice(
  orderId: number,
  body: {
    tax_no?: string;
    date?: string;
    supply_type: string;
    buyer_business_no: string;
    vat_rate: number;
    items?: DocumentWorkItem[];
  }
): Promise<{ ok: boolean; id: number; tax_no: string; ar_id: number }> {
  return post(`/api/admin/documents/${orderId}/tax`, body);
}

export function documentDownloadUrl(
  target: DocTarget,
  kind: "pi/pdf" | "pi/xlsx" | "ci/pdf" | "ci/xlsx" | "sm/pdf" | "sm/xlsx" | "pl/pdf" | "pl/xlsx" | "tax/xlsx"
): string {
  const q = "orderId" in target ? (/^(ci|pl|sm)\//.test(kind) ? ciQuery(target.ciId) : "") : projQ(target);
  return `${API_BASE}${docApiBase(target)}/${kind}${q}`;
}

// ── 배송비(딜) — 견적 · 실제 비용(Finance 지급) · 고객 청구 ─────────────────────
export type FreightPayer = "" | "buyer" | "rebill" | "included";
export type FreightPayable = {
  id: number;
  counterparty: string;
  description: string;
  amount: number;
  vat_amount: number;
  supply_amount: number;
  currency: string;
  bill_date: string;
  due_date: string;
  paid: boolean;
  paid_date: string;
  overdue: boolean;
};
export type FreightRowSave = {
  order_id: number | null;
  /** 포장(CI). null = 선적 전체. */
  ci_id: number | null;
  carrier: string;
  vendor_id: number | null;
  service: string;
  quote_no: string;
  quote_date: string;
  valid_until: string;
  transit: string;
  weight: string;
  tracking_no: string;
  bill_no: string;
  currency: string;
  /** 공급가액(부가세 별도). */
  amount: number;
  vat_amount: number;
  awarded: boolean;
  notes: string;
};
export type FreightBank = {
  bank_name: string; bank_account: string; bank_holder: string; swift: string;
  from: "payable" | "vendor" | "previous";
};
export type FreightRow = Omit<FreightRowSave, "order_id" | "ci_id"> & {
  id: number;
  order_id: number;
  ci_id: number;
  vendor: string;
  filename: string;
  /** 실제 비용(지급 등록분) 또는 견적 금액의 원화. */
  cost_krw: number;
  /** Finance 지급에 등록된 실제 비용. */
  payable: (FreightPayable & { bank?: FreightBank | null; notes?: string }) | null;
  /** 계좌가 아직 없을 때 미리 채울 계좌(거래선 명부·지난번 같은 운송사). */
  bank_hint?: FreightBank | null;
};
export type Freight = {
  rfq_id: number;
  info: { payer: FreightPayer; account_no: string; note: string };
  orders: { id: number; po_no: string; incoterms: string; packages: { ci_id: number; ci_no: string }[] }[];
  rows: FreightRow[];
  docs: { kind: "pi" | "ci"; id: number; order_id: number; no: string; date: string; currency: string; freight: number; packing: number; insurance: number;
    /** 이 문서의 운임을 청구액으로 읽는다(기본 CI, 화면에서 바꿀 수 있다). */
    counted: boolean }[];
  ar: {
    id: number; order_id: number; kind: string; freight_only: boolean; invoice_no: string; date: string; due_date: string;
    currency: string; amount: number; freight: number; paid_amount: number; outstanding: number; paid: boolean; paid_date: string;
    /** 다음 오더 때 받기(고객과 합의) — 같은 고객사 다음 PI·CI 에 한 줄로 얹는다. */
    carry_next?: boolean; carry_note?: string; carried_in?: CarryPlace[];
  }[];
  /** 이 딜에 직접 등록됐지만 배송비 줄에 안 걸린 지급 — 이중 등록 방지용. */
  other_payables: FreightPayable[];
  /** 벤더 청구서에 얹혀 온 운임(이미 원가). */
  vendor_freight: { vendor: string; bill_no: string; currency: string; freight: number }[];
  currency: string;
  /** 청구 통화 1 = ? KRW. */
  krw_per: number;
  /** 고른 문서의 운임이 매출채권(AR)에 선 상태 — main 본 청구 · extra 배송비 청구서 · unbilled 아직 없음. */
  billing: { order_id: number; currency: string; amount: number; main: number; extra: number; unbilled: number; has_main: boolean; main_paid: boolean }[];
  totals: { cost_krw: number; paid_krw: number; charged_krw: number; collected_krw: number };
};
const frtBase = (rfqId: number) => `/api/admin/projects/${rfqId}/freight`;
export function fetchFreight(rfqId: number): Promise<Freight> {
  return get<Freight>(frtBase(rfqId));
}
export function saveFreightInfo(rfqId: number, info: Freight["info"]): Promise<{ ok: boolean }> {
  return put(`/api/admin/projects/${rfqId}/freight-info`, info);
}
/** id 0 = 새 견적. */
export function saveFreight(rfqId: number, id: number, body: FreightRowSave): Promise<{ ok: boolean; id: number }> {
  return id ? put(`${frtBase(rfqId)}/${id}`, body) : post(frtBase(rfqId), body);
}
export function deleteFreight(rfqId: number, id: number): Promise<{ ok: boolean }> {
  return del(`${frtBase(rfqId)}/${id}`);
}
export type FreightParse = {
  carrier: string; service: string; doc_no: string; quote_date: string; valid_until: string; transit: string;
  weight: string; tracking_no: string; bill_no: string; bill_date: string; due_date: string; currency: string;
  amount: number; vat_amount: number;
  /** 청구서에 찍힌 입금 계좌 전부(은행이 여럿일 수 있다). */
  accounts?: { bank_name: string; bank_account: string; bank_holder: string }[];
  /** 입금자명 규칙·지로번호·전자납부번호 등 납부할 때 필요한 것. */
  pay_ref?: string;
};
/** 운송사 견적서·청구서 읽기 — 저장하지 않는다. */
export function parseFreight(file: File): Promise<FreightParse> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<FreightParse>("/api/admin/documents-freight/parse", fd);
}
export function uploadFreightFile(rfqId: number, id: number, file: File): Promise<{ ok: boolean; filename: string }> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm(`${frtBase(rfqId)}/${id}/file`, fd);
}
export function freightFileUrl(rfqId: number, id: number): string {
  return `${API_BASE}${frtBase(rfqId)}/${id}/file`;
}
/** 실제 배송비를 Finance 지급에 등록·수정(payable_id = 이미 있는 지급을 잇는다). */
export function saveFreightPayable(
  rfqId: number,
  id: number,
  body: {
    payable_id?: number; supply_amount?: number; vat_amount?: number; currency?: string;
    bill_no?: string; bill_date?: string; due_date?: string;
    bank_name?: string; bank_account?: string; bank_holder?: string; pay_ref?: string;
  }
): Promise<{ ok: boolean; payable_id: number }> {
  return post(`${frtBase(rfqId)}/${id}/payable`, body);
}
export function removeFreightPayable(rfqId: number, id: number): Promise<{ ok: boolean }> {
  return del(`${frtBase(rfqId)}/${id}/payable`);
}
/** 이 PI·CI 의 운임을 청구액에 넣을지. */
export function pickFreightDoc(rfqId: number, body: { kind: "pi" | "ci"; doc_id: number; include: boolean }): Promise<{ ok: boolean }> {
  return put(`/api/admin/projects/${rfqId}/freight-charge-doc`, body);
}
/** 고객 청구 — PI·CI 의 Freight 칸 또는 배송비만 별도 청구서(AR). */
export function chargeFreight(
  rfqId: number,
  body: { target: "pi" | "ci" | "invoice"; doc_id?: number; order_id?: number; amount: number; currency?: string; due_date?: string; description?: string }
): Promise<{ ok: boolean; ar_updated?: boolean; ar_manual?: boolean; invoice_no?: string; ar_id?: number }> {
  return post(`/api/admin/projects/${rfqId}/freight-charge`, body);
}

// ── 다음 오더 때 받기(Carry-over) — ktms/routers/carry_over.py ──────────────────
/** 이월 줄이 실린 PI·CI 한 장. */
export type CarryPlace = { kind: "pi" | "ci"; id: number; no: string; rfq_id: number; project_no: string; amount: number | null; currency: string };
/** 아직 받지 못한 '다음 오더 때 받기' 청구서. */
export type CarryOver = {
  ar_id: number; rfq_id: number; project_no: string; project_title: string; invoice_no: string; kind: string;
  description: string; currency: string; outstanding: number; note: string; customer?: string; carried_in: CarryPlace[];
};
export function setCarryNext(arId: number, on: boolean, note = ""): Promise<{ ok: boolean; carry_next: boolean; carry_note: string }> {
  return post(`/api/admin/ar/${arId}/carry-next`, { on, note });
}
export function fetchCarryOvers(rfqId: number): Promise<{ items: CarryOver[] }> {
  return get(`/api/admin/projects/${rfqId}/carry-overs`);
}

// ── 9) POD(인도 증빙) 파일 + 단계 완료 콜 ─────────────────────────────────────
export function uploadPod(
  orderId: number,
  file: File,
  /** 포장(CI)별 POD. 0 = 오더 전체의 한 건. */
  ciId = 0
): Promise<{ ok: boolean; id: number; filename: string; uploaded_at: string }> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm(`/api/admin/documents/${orderId}/pod${ciId ? `?ci_id=${ciId}` : ""}`, fd);
}

/** 운송사 POD(DHL 등)를 읽은 값 — 저장하지 않는다. 안 찍힌 칸은 빈 글자. */
export type PodParse = {
  carrier: string;
  waybill_no: string;
  ship_status: string;
  delivered_date: string;
  delivered_time: string;
  signed_by: string;
  destination: string;
  service: string;
  picked_date: string;
  picked_time: string;
  origin: string;
  piece_ids: string;
  shipper_ref: string;
  document_type: string;
};
export function parsePod(file: File): Promise<PodParse> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<PodParse>("/api/admin/documents-pod/parse", fd);
}

/** proofId 를 빼면 가장 최근 파일. */
export function podDownloadUrl(orderId: number, proofId = 0): string {
  return `${API_BASE}/api/admin/documents/${orderId}/pod/file${proofId ? `?proof_id=${proofId}` : ""}`;
}

/** proofId 를 빼면 이 오더의 POD 전부. */
export function deletePod(orderId: number, proofId = 0): Promise<{ ok: boolean; deleted: number }> {
  return del(`/api/admin/documents/${orderId}/pod${proofId ? `?proof_id=${proofId}` : ""}`);
}

/** POD 화면 메모 + 인도 기록 저장 — 파일과 독립(파일을 지워도 남는다).
 *  info = 오더 전체 기록, packages = 포장(CI id)별 기록. 뺀 것은 그대로 둔다. */
export function savePodNotes(
  orderId: number,
  notes: string,
  rec: { info?: Record<string, string>; packages?: Record<string, Record<string, string>> } = {}
): Promise<{ ok: boolean; notes: string }> {
  return post(`/api/admin/documents/${orderId}/pod/notes`, { notes, ...rec });
}

/** 11·12 등 수동 완료 단계 토글 — 완료 시 현황판 단계가 해당 단계로 진행. */
/** 9단계 안의 '고객 세금계산서 발행' 표시(옛 10단계) — stage_dates["tax"]. */
export function setTaxIssued(
  orderId: number,
  done: boolean,
  at?: string
): Promise<{ ok: boolean; stage: number; done: boolean }> {
  return post(`/api/admin/orders/${orderId}/tax-issued`, {
    done,
    at: at ?? null,
  });
}

export function completeOrderStage(
  orderId: number,
  stage: number,
  done: boolean,
  at?: string
): Promise<{ ok: boolean; stage: number; done: boolean }> {
  return post(`/api/admin/orders/${orderId}/stage/${stage}/complete`, {
    done,
    at: at ?? null,
  });
}

export function fetchVendorPoOverview(): Promise<{ rows: VendorPoRow[] }> {
  return get<{ rows: VendorPoRow[] }>("/api/admin/vendor-po-overview");
}

export function fetchArOverview(): Promise<ArData> {
  return get<ArData>("/api/admin/ar-overview");
}

// ── Finance(재무) — 수금/미수·지급대장·캘린더 ─────────────────────────────────
/** month(YYYY-MM)는 '실제로 오간 돈' 집계에만 걸린다 — 잔액 KPI 는 늘 오늘 기준. */
export function fetchFinanceSummary(month = ""): Promise<FinanceSummary> {
  return get<FinanceSummary>(
    `/api/admin/finance/summary${month ? `?month=${encodeURIComponent(month)}` : ""}`
  );
}
export function fetchFinanceReceivables(): Promise<{ rows: FinanceReceivable[]; fx: FxQuote }> {
  return get<{ rows: FinanceReceivable[]; fx: FxQuote }>("/api/admin/finance/receivables");
}
export function fetchFinancePayables(): Promise<{ rows: FinancePayable[]; fx: FxQuote }> {
  return get<{ rows: FinancePayable[]; fx: FxQuote }>("/api/admin/finance/payables");
}
/** 이 오더가 속한 딜에 직접 걸린 지급(벤더 P/O 없는 매입) — 프로젝트 9·10단계 Payable 탭용. */
export function fetchDealPayables(orderId: number): Promise<DealPayables> {
  return get<DealPayables>(`/api/admin/finance/deal-payables/${orderId}`);
}
export function createFinancePayable(body: FinancePayableSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/finance/payables", body);
}
export function updateFinancePayable(id: number, body: FinancePayableSave): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/finance/payables/${id}`, body);
}
export function deleteFinancePayable(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/finance/payables/${id}`);
}
// ── 기타 수입(수동 등록) — 지급대장과 같은 규약 ─────────────────────────────────
export function createFinanceIncome(body: FinanceIncomeSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/finance/incomes", body);
}
export function updateFinanceIncome(id: number, body: FinanceIncomeSave): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/finance/incomes/${id}`, body);
}
export function deleteFinanceIncome(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/finance/incomes/${id}`);
}
/** 입금 표시 토글. paidOn = 실제 입금일(예정일과 달라도 됨). */
export function receiveFinanceIncome(
  id: number,
  paid: boolean,
  occurrence?: string,
  paidOn?: string
): Promise<{ ok: boolean }> {
  return post(`/api/admin/finance/incomes/${id}/receive`, {
    paid,
    occurrence: occurrence ?? null,
    paid_on: paidOn ?? null,
  });
}
/** 납부 표시 토글. paidOn = 실제 납부일(예정일과 달라도 됨, 미지정 시 서버가 오늘로). */
export function payFinancePayable(
  id: number,
  paid: boolean,
  occurrence?: string,
  paidOn?: string
): Promise<{ ok: boolean }> {
  return post(`/api/admin/finance/payables/${id}/pay`, {
    paid,
    occurrence: occurrence ?? null,
    paid_on: paidOn ?? null,
  });
}
// 캘린더 칸 하나의 상세 — source 는 이벤트의 source(수동 지급은 비어 있어 "payable").
export function fetchFinanceCalendarItem(
  source: string, refId: number, occurrence?: string | null,
): Promise<import("./types").FinanceCalendarItem> {
  const occ = occurrence ? `&occurrence=${encodeURIComponent(occurrence)}` : "";
  return get(`/api/admin/finance/calendar/item?source=${encodeURIComponent(source)}&ref_id=${refId}${occ}`);
}
// 프로젝트 요약 — 고객·선박·견적·P/O·품목·거래선·청구/수금·마진을 한 번에.
export function fetchProjectSummary(rfqId: number): Promise<import("./types").ProjectSummary> {
  return get(`/api/admin/finance/project-summary/${rfqId}`);
}
// 지급 건 하나의 수취 계좌 / 거래선 회사의 계좌(같은 이름의 담당자 줄 전부).
export function saveFinancePayableBank(
  id: number, bank: Omit<import("./types").BankAccount, "swift">,
): Promise<{ ok: boolean }> {
  return put(`/api/admin/finance/payables/${id}/bank`, bank);
}
// ── 지급처 명부(Payees) — ktms/routers/payees.py ──────────────────────────────
/** 딜 밖의 수취인(임대인·세무대리인·공단·국세청·급여 등)과 그 계좌. 지급과는 이름으로 잇는다. */
export type Payee = {
  id: number; name: string; category: string;
  bank_name: string; bank_account: string; bank_holder: string; swift: string;
  biz_no: string; contact: string; notes: string;
  /** 이 이름으로 등록된 지급 수 · 가장 최근 예정일 · 이번만 다른 계좌를 적은 지급 수. */
  payments: number; last_due: string; overrides: number;
};
export type PayeeSave = Omit<Payee, "id" | "payments" | "last_due" | "overrides">;
export function fetchPayees(): Promise<{ rows: Payee[] }> {
  return get("/api/admin/finance/payees");
}
export function createPayee(body: PayeeSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/finance/payees", body);
}
export function updatePayee(id: number, body: PayeeSave): Promise<{ ok: boolean; renamed_payments: number }> {
  return put(`/api/admin/finance/payees/${id}`, body);
}
export function deletePayee(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/finance/payees/${id}`);
}
/** 통장 사본·사업자등록증·고지서·명함(사진·PDF) → Add payee 폼 초안(저장 안 함). */
export function parsePayeeDoc(file: File): Promise<Omit<PayeeSave, never>> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm("/api/admin/finance/payees/ocr", fd);
}
export function savePayeeBank(id: number, bank: import("./types").BankAccount): Promise<{ ok: boolean }> {
  return put(`/api/admin/finance/payees/${id}/bank`, bank);
}
export function saveVendorBank(
  name: string, bank: import("./types").BankAccount,
): Promise<{ ok: boolean; updated: number }> {
  return put("/api/admin/finance/vendor-bank", { name, ...bank });
}

export function fetchFinanceCalendar(start: string, end: string): Promise<{ rows: FinanceCalendarEvent[]; start: string; end: string }> {
  return get<{ rows: FinanceCalendarEvent[]; start: string; end: string }>(
    `/api/admin/finance/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`
  );
}
export function fetchFinanceClosing(start: string, end: string, year: number): Promise<FinanceClosing> {
  return get<FinanceClosing>(
    `/api/admin/finance/closing?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&year=${year}`
  );
}
/** full=true 면 칸별 내역을 접지 않고 전부 받는다(표 안에 줄로 펼쳐 보는 화면용). */
export function fetchFinanceProfit(year: number, full = false): Promise<FinanceProfit> {
  return get<FinanceProfit>(`/api/admin/finance/profit?year=${year}${full ? "&detail=full" : ""}`);
}
export function fetchFinanceConsulting(): Promise<{ rows: FinanceConsultingRow[]; usd_krw: number }> {
  return get<{ rows: FinanceConsultingRow[]; usd_krw: number }>("/api/admin/finance/consulting");
}
export function fetchFinanceCashflow(
  unit: "month" | "week",
  count: number,
  /** null = 저장된 기준 잔고에서 서버가 굴린다. */
  opening: number | null,
  includePo: boolean,
  currency = "KRW",
  start = "",
  /** 연체(예정일이 지난 미정산)를 잔고에 태울지 — 기본은 흐름 밖에 세워 둔다. */
  includeOverdue = false,
  /**
   * 예정(아직 안 오간 돈)을 잔고에 태울지 — 기본은 세워 둔다. 끄면 잔고가 통장을 그대로
   * 비추고(실제로 오간 돈만), 켜면 앞으로의 부족을 미리 보는 예측이 된다.
   * 연체는 예정의 부분집합이라 이걸 끄면 includeOverdue 는 뜻을 잃는다(서버가 함께 끈다).
   */
  includeExpected = false
): Promise<FinanceCashflow> {
  return get<FinanceCashflow>(
    `/api/admin/finance/cashflow?unit=${unit}&count=${count}` +
      (opening === null ? "" : `&opening=${opening}`) +
      `&include_po=${includePo ? 1 : 0}&currency=${encodeURIComponent(currency)}` +
      `&include_overdue=${includeOverdue ? 1 : 0}` +
      `&include_expected=${includeExpected ? 1 : 0}` +
      (start ? `&start=${encodeURIComponent(start)}` : "")
  );
}
/** 환전(계좌 간 통화 이동) 목록 — 실현 환차손익 포함. */
export function fetchFinanceTransfers(): Promise<{ rows: FinanceTransfer[] }> {
  return get("/api/admin/finance/transfers");
}
export function createFinanceTransfer(body: FinanceTransferSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/finance/transfers", body);
}
export function updateFinanceTransfer(id: number, body: FinanceTransferSave): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/finance/transfers/${id}`, body);
}
export function deleteFinanceTransfer(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/finance/transfers/${id}`);
}
/** 통화별 기준 잔고(그 날 마감 통장 잔고). */
export function fetchFinanceBalanceAnchors(): Promise<FinanceBalanceAnchors> {
  return get("/api/admin/finance/balance-anchors");
}
export function saveFinanceBalanceAnchor(currency: string, asOf: string, amount: number): Promise<{ ok: boolean }> {
  return put(`/api/admin/finance/balance-anchors/${encodeURIComponent(currency)}`, { as_of: asOf, amount });
}
/** on 날짜 마감 기준 KTMS 장부 잔고 — 통장과 맞춰 보는 용도. */
export function fetchFinanceLedgerBalance(currency: string, on: string): Promise<FinanceLedgerBalance> {
  return get(`/api/admin/finance/balance?currency=${encodeURIComponent(currency)}&on=${encodeURIComponent(on)}`);
}
/**
 * 현금흐름 한 구간의 건별 내역.
 * first=창의 첫 칸(앞선 연체를 흡수하는 칸)인지, bucket=여섯 갈래 중 하나만 볼 때.
 */
export function fetchFinanceCashflowItems(
  start: string,
  end: string,
  currency = "KRW",
  includePo = false,
  first = false,
  bucket: CashBucket | "" = ""
): Promise<FinanceCashflowItems> {
  return get<FinanceCashflowItems>(
    `/api/admin/finance/cashflow/items?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}` +
      `&currency=${encodeURIComponent(currency)}&include_po=${includePo ? 1 : 0}&first=${first ? 1 : 0}` +
      (bucket ? `&bucket=${bucket}` : "")
  );
}

// ── 마케팅 활동(잠정 고객사) ──────────────────────────────────────────────────
export type MarketingSave = {
  customer_id?: number | null;
  prospect_name?: string;
  contact_person?: string;
  recipient_email?: string;
  activity_date?: string;
  channel?: string;
  activity_type?: string;
  subject?: string;
  notes?: string;
  next_action_date?: string;
  email_bounced?: boolean;
  reply_status?: string;
  reply_date?: string;
  reply_note?: string;
  reply_email_id?: number | null;
  owner_id?: number | null;
};

/** 대화 한 통 — 우리가 보낸 것(out)과 상대가 보낸 것(in)이 같은 모양으로 선다. */
export type MarketingThreadMail = {
  id: number;
  direction: "in" | "out";
  subject: string;
  from_addr: string;
  from_name: string;
  to: string[];
  sent_at: string;
  body: string;
  truncated: boolean;
  attachments: string[];
  /** 자동 감지가 이 활동의 분류 근거로 삼은 그 한 통인가. */
  detected: boolean;
};

/** 편집창에서 열어 보는 대화 — 그 수신 주소와 오간 메일 전부(발송일 그 뒤로).
 *  활동이 들고 있는 reply_email_id 는 첫 답장 한 통뿐이라, 그 뒤의 왕복은 메일함에서
 *  다시 세워 온다. 읽기만 하는 값이다 — 여기서 활동에 새로 붙이지 않는다. */
export type MarketingThread = {
  address: string;
  since: string;
  detected_id: number;
  counts: { in: number; out: number };
  /** 통수가 상한을 넘어 접힌 옛 메일 수(최근 것부터 남긴다). */
  omitted: number;
  messages: MarketingThreadMail[];
};

/** 답장 자동 감지 결과 — 메일함에서 새로 담은 통수 + 붙인 건수와 분류별 내역. */
export type MarketingDetectResult = {
  ok: boolean;
  checked: number;
  linked: number;
  classified: Record<string, number>;
  unclassified: number;
  no_reply: number;
  /** 메일함 직접 조회 결과. error 가 있으면 메일함을 못 열었다는 뜻(분류는 그대로 돈다). */
  scanned?: {
    scanned?: number;
    picked?: number;
    stored?: number;
    dup?: number;
    skipped?: number;
    error?: string;
  } | null;
};

export function fetchMarketing(): Promise<{ rows: MarketingRow[] }> {
  return get<{ rows: MarketingRow[] }>("/api/admin/marketing");
}
export function fetchMarketingOverview(): Promise<MarketingOverview> {
  return get<MarketingOverview>("/api/admin/marketing-overview");
}
export function createMarketing(body: MarketingSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/marketing", body);
}
export function updateMarketing(
  id: number,
  body: MarketingSave
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/marketing/${id}`, body);
}
export function deleteMarketing(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/marketing/${id}`);
}
/** 이미 담아 둔 수신 메일에서 홍보 메일의 답장을 찾아 활동에 붙인다(메일을 새로
 *  가져오지는 않는다 — 그건 Mail 의 Sync 몫). */
export function detectMarketingReplies(): Promise<MarketingDetectResult> {
  return post("/api/admin/marketing/detect-replies", {});
}
export function fetchMarketingThread(id: number): Promise<MarketingThread> {
  return get<MarketingThread>(`/api/admin/marketing/${id}/thread`);
}

// ── 홍보 이메일(회사소개·브로슈어) 발송 + 첨부 자료 라이브러리 ────────────────────
export type MarketingAsset = {
  id: number;
  label: string;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
};

export function fetchMarketingAssets(): Promise<{ rows: MarketingAsset[] }> {
  return get<{ rows: MarketingAsset[] }>("/api/admin/marketing-assets");
}

export function uploadMarketingAsset(
  file: File,
  label = ""
): Promise<{ ok: boolean; id: number }> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("label", label);
  return postForm("/api/admin/marketing-assets", fd);
}

export function deleteMarketingAsset(id: number): Promise<{ ok: boolean; deleted: number }> {
  return del(`/api/admin/marketing-assets/${id}`);
}

// 첨부 자료 표시 이름(label) 변경 — 파일 자체는 그대로 두고 목록 표시명만 수정.
export function renameMarketingAsset(id: number, label: string): Promise<{ ok: boolean; id: number; label: string }> {
  return patch(`/api/admin/marketing-assets/${id}`, { label });
}

export function marketingAssetDownloadUrl(id: number): string {
  return `${API_BASE}/api/admin/marketing-assets/${id}/file`;
}

// 첨부 자료 미리보기용 — 인증 헤더로 blob 을 받아 object URL 을 만든다.
// blob 의 MIME 은 응답 Content-Type(예: application/pdf) 이므로 iframe/img 로 인라인 표시 가능.
// (다운로드 강제하는 Content-Disposition 헤더는 blob URL 에는 영향 없음.) 호출측이 revoke.
export async function fetchMarketingAssetObjectUrl(id: number): Promise<string> {
  const res = await fetch(marketingAssetDownloadUrl(id), { headers: authHeaders() });
  if (!res.ok) throw new Error(`미리보기 실패 (${res.status})`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// 첨부 자료 다운로드 — 인증 헤더가 필요하므로 fetch→blob 방식으로 내려받는다.
export async function downloadMarketingAsset(id: number, filename: string): Promise<void> {
  const res = await fetch(marketingAssetDownloadUrl(id), { headers: authHeaders() });
  if (!res.ok) throw new Error(`다운로드 실패 (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "asset";
  a.click();
  URL.revokeObjectURL(url);
}

// 제목·본문은 수신자 이름 자리에 {{contact}} 토큰이 남아 있는 '원본'으로 내려온다
// (실제 이름 치환은 작성 화면에서 — 수신자를 바꾸면 즉시 따라 바뀌게 하려고).
export function marketingComposeDefaults(opts: {
  kind?: "intro" | "brochure";
  lang?: "en" | "ko";
  /** 고른 템플릿 판(빈 값 = 기본 판). */
  name?: string;
}): Promise<{
  from: string;
  subject: string;
  body: string;
  signature: string;
  saved: boolean;
  smtp_configured: boolean;
  name?: string;
  versions?: string[];
}> {
  const p = new URLSearchParams({ kind: opts.kind ?? "intro", lang: opts.lang ?? "en" });
  if (opts.name) p.set("name", opts.name);
  return get(`/api/admin/marketing/compose-defaults?${p.toString()}`);
}

// 홍보 메일 제목·본문을 사용자 템플릿으로 저장(종류 × 언어별). 다음 작성 시 기본값으로 로드.
export function saveMarketingTemplate(input: {
  kind: "intro" | "brochure";
  lang: "en" | "ko";
  subject: string;
  body: string;
  /** 저장할 판 이름(빈 값 = 기본 판). */
  name?: string;
}): Promise<{ ok: boolean; name?: string }> {
  return put("/api/admin/marketing/compose-template", input);
}

// 저장한 홍보 메일 템플릿 삭제 → 내장 기본값으로 복귀.
export function resetMarketingTemplate(
  kind: "intro" | "brochure", lang: "en" | "ko", name = ""
): Promise<{ ok: boolean }> {
  const q = new URLSearchParams({ kind, lang });
  if (name) q.set("name", name);
  return del(`/api/admin/marketing/compose-template?${q.toString()}`);
}

// 자주 쓰는 CC 주소록(팀 공용) — 작성 화면에서 클릭으로 골라 넣는다.
export type CcPreset = { email: string; label: string };

export function fetchCcPresets(): Promise<{ rows: CcPreset[] }> {
  return get("/api/admin/marketing/cc-presets");
}

// 목록 전체 교체(추가·삭제 모두 이 경로).
export function saveCcPresets(rows: CcPreset[]): Promise<{ ok: boolean; rows: CcPreset[] }> {
  return put("/api/admin/marketing/cc-presets", { rows });
}

// 수신자 한 명 = 메일 한 통. 여러 명을 주면 서버가 인사말({{contact}})을 각자
// 이름으로 바꿔 따로 보낸다(서로의 주소는 노출되지 않는다).
export type MarketingRecipient = {
  email: string;
  customer_id: number | null;
  prospect_name: string;
  contact_person: string;
};

export function sendMarketingEmail(input: {
  to: string;
  recipients?: MarketingRecipient[];
  subject: string;
  body: string;
  signature?: string;
  includeSignature?: boolean;
  cc?: string;
  from?: string;
  customerId?: number | null;
  prospectName?: string;
  contactPerson?: string;
  lang?: "en" | "ko";
  assetIds?: number[];
  files?: File[];
}): Promise<{
  ok: boolean;
  id: number;
  sent_date: string;
  sent: string[];
  failed: string[];
}> {
  const fd = new FormData();
  fd.append("to", input.to);
  fd.append("recipients", JSON.stringify(input.recipients ?? []));
  fd.append("subject", input.subject ?? "");
  fd.append("body", input.body ?? "");
  fd.append("signature", input.signature ?? "");
  fd.append("include_signature", String(input.includeSignature ?? true));
  fd.append("cc", input.cc ?? "");
  fd.append("from_email", input.from ?? "");
  fd.append("customer_id", input.customerId ? String(input.customerId) : "");
  fd.append("prospect_name", input.prospectName ?? "");
  fd.append("contact_person", input.contactPerson ?? "");
  fd.append("lang", input.lang ?? "en");
  fd.append("asset_ids", (input.assetIds ?? []).join(","));
  for (const f of input.files ?? []) fd.append("files", f);
  return postForm("/api/admin/marketing/send", fd);
}

// ── 일정(Schedule) ────────────────────────────────────────────────────────────
export type ScheduleSave = {
  date?: string;
  title?: string;
  event_type?: string;
  notes?: string;
  customer_id?: number | null;
  /** 'HH:MM' — 끝 시간은 선택. */
  time_start?: string;
  time_end?: string;
  location?: string;
  /** online / offline / ""(안 고름). */
  location_mode?: string;
  /** 참석자 — 한 줄에 한 명. */
  attendees?: string;
  agenda?: { text: string; result: string; cat?: string }[];
  /** planned(예정) / done(진행 완료) / cancelled(취소). */
  status?: string;
  /** 진행 내용(회의록). */
  minutes?: string;
  /** 결과·후속 조치. */
  outcome?: string;
  /** 출장 보고서 — 출장이 아닌 일정은 보내지 않는다(서버가 적어 둔 값을 지킨다). */
  trip?: TripReport;
};

// 출장 보고서 시트 캡쳐(이미지·PDF) 인식 — 지금 탭의 칸을 채우는 데 쓴다(저장은 하지 않는다).
export function parseTripSheet(file: File, sheet: TripSheet): Promise<TripReportOcr | TripRowsOcr<Record<string, unknown>>> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("sheet", sheet);
  return postForm("/api/admin/schedule/trip-ocr", fd);
}
export function fetchSchedule(): Promise<{ rows: ScheduleRow[] }> {
  return get<{ rows: ScheduleRow[] }>("/api/admin/schedule");
}
export function createSchedule(body: ScheduleSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/schedule", body);
}
export function updateSchedule(
  id: number,
  body: ScheduleSave
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/schedule/${id}`, body);
}
export function deleteSchedule(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/schedule/${id}`);
}

export function fetchSettingsCustomers(): Promise<SettingsCustomer[]> {
  return get<SettingsCustomer[]>("/api/admin/settings/customers");
}
export function fetchSettingsVendors(): Promise<SettingsVendor[]> {
  return get<SettingsVendor[]>("/api/admin/settings/vendors");
}
// ── Maker(제조사) — 담당자가 없어 회사 단위 일괄편집도 없다(거래선과 다른 점). ──
export function fetchSettingsMakers(): Promise<SettingsMaker[]> {
  return get<SettingsMaker[]>("/api/admin/settings/makers");
}
export function createSettingsMaker(body: Omit<SettingsMaker, "id">): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/makers", body);
}
/** 회사 단위 값을 같은 이름의 메이커 레코드 전부에 반영(거래선과 같은 규약). */
export function updateMakerCompanyInfo(
  body: CompanyInfoSave
): Promise<CompanyInfoSaved> {
  return put("/api/admin/settings/makers/company-info", body);
}
/** 이 메이커를 거래선 명부에도 세우고(멱등) 그 거래선을 돌려준다 — 메이커에 직접
 *  RFQ 를 보낼 때. 견적 수신·P/O·지급이 모두 거래선을 타고 흐르기 때문이다. */
export function registerMakerAsVendor(
  id: number
): Promise<{ ok: boolean; created: boolean; vendor: VendorOption }> {
  return post(`/api/admin/settings/makers/${id}/as-vendor`, {});
}
/** 이미 있는 회사(rowId = 그 회사의 한 줄)에 담당자 한 명을 더한다 — 회사 값은 그 줄을
 *  본뜨고 사람 값만 새로(Copy as new 와 같은 결과). 발신 화면의 Contact 칸에서 쓴다. */
export type NewContactInput = { contact: string; duty: string; email: string; contact_phone: string };
export function addPartnerContact(
  kind: "vendors" | "makers",
  rowId: number,
  body: NewContactInput
): Promise<{ ok: boolean; id: number; name: string }> {
  return post(`/api/admin/settings/${kind}/${rowId}/add-contact`, body);
}
export function updateSettingsMaker(id: number, body: Omit<SettingsMaker, "id">): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/makers/${id}`, body);
}
export function deleteSettingsMaker(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/makers/${id}`);
}

/** 인쇄할 표 — 화면이 보고 있는 목록 그대로(검색·필터로 좁힌 결과 포함)를 넘긴다. */
export type PrintBook = {
  title: string;
  subtitle?: string;
  /** 문서 머리 제목 — 비우면 "<TITLE> LIST". 목록이 아닌 표(견적 비교표)가 쓴다. */
  heading?: string;
  /** 표 위에 서는 항목·값 쌍(문서처럼 머리 정보가 있는 표). 값이 비면 찍히지 않는다. */
  info?: [string, string][];
  /** 한 장 요약 — 세로 A4, 회사 머리 없이, 글자를 줄여 가능한 한 한 장에 담는다. */
  compact?: boolean;
  columns: { label: string; width?: number; align?: "left" | "center" | "right" }[];
  rows: string[][];
};
export function printBookXlsx(book: PrintBook): Promise<Blob> {
  return postBlob("/api/admin/settings/partners/print.xlsx", book);
}
export function printBookPdf(book: PrintBook): Promise<Blob> {
  return postBlob("/api/admin/settings/partners/print.pdf", book);
}

/* ── 명부 엑셀 업로드 ────────────────────────────────────────────────────── */
export type PartnerImportKind = "customers" | "vendors" | "makers";
export type PartnerImportField = { key: string; label: string; multi: boolean };
/** 파일에서 꺼낸 표 그대로 — 열의 뜻(mapping)은 화면에서 고칠 수 있다. */
export type PartnerImportSheet = {
  kind: PartnerImportKind;
  title: string;
  filename: string;
  header_row: number;
  headers: string[];
  rows: string[][];
  mapping: string[];
  fields: PartnerImportField[];
};
export type PartnerImportChange = {
  field: string; label: string; multi: boolean; from: string; to: string;
};
export type PartnerImportRow = {
  i: number;
  name: string;
  contact: string;
  action: "new" | "update" | "same" | "error";
  target_id: number | null;
  error: string;
  changes: PartnerImportChange[];
  /** 같은 회사의 기존 줄에서 물려받은 회사 단위 칸(사업자번호·홈페이지 등). */
  inherited: string[];
  /** 이미 등록된 회사에 담당자로 합류 — 회사명은 명부에 적힌 철자를 그대로 쓴다. */
  joined: boolean;
};
export type PartnerImportPlan = {
  kind: PartnerImportKind;
  title: string;
  rows: PartnerImportRow[];
  summary: { new: number; update: number; same: number; error: number };
  fields: PartnerImportField[];
  applied?: {
    created: number; updated: number; skipped: number;
    failed: { i: number; name: string; error: string }[];
  };
};

export function readPartnerImport(file: File, kind: PartnerImportKind): Promise<PartnerImportSheet> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("kind", kind);
  return postForm<PartnerImportSheet>("/api/admin/settings/partners/import/read", fd);
}

/** dry_run=true 면 계산만(미리보기), false 면 accept 한 줄을 저장한다. */
export function applyPartnerImport(body: {
  kind: PartnerImportKind;
  headers: string[];
  rows: string[][];
  mapping: string[];
  overwrite: boolean;
  dry_run: boolean;
  accept?: number[];
}): Promise<PartnerImportPlan> {
  return post<PartnerImportPlan>("/api/admin/settings/partners/import/apply", body);
}

/* ── 명부 사이 옮기기·복사 ───────────────────────────────────────────────── */
export type PartnerTransferResult = {
  ok: boolean;
  mode: "copy" | "move";
  /** 실제로 옮겨지거나 복사된 회사 이름. */
  done: string[];
  /** 새로 만들어진 줄 수(담당자 단위 — 메이커로 갈 때는 회사당 1). */
  created: number;
  /** 건너뛴 회사와 그 까닭(거래 기록이 걸렸거나, 저쪽에 이미 있거나). */
  skipped: { name: string; reason: string }[];
};

/** 고른 회사를 다른 명부로 복사(원본 유지)하거나 옮긴다(원본 삭제). 회사 단위다 —
 *  그 회사의 담당자는 모두 함께 간다. */
export function transferPartners(body: {
  source: PartnerImportKind;
  target: PartnerImportKind;
  names: string[];
  mode: "copy" | "move";
}): Promise<PartnerTransferResult> {
  return post<PartnerTransferResult>("/api/admin/settings/partners/transfer", body);
}

/** 고른 회사를 명부에서 지운 결과. 거래 기록이 걸린 회사는 지우지 않고 까닭을 돌려준다. */
export type PartnerDeleteResult = {
  ok: boolean;
  /** 실제로 지워진 회사 이름. */
  done: string[];
  /** 지워진 줄 수(담당자 단위 — 회사 하나가 여러 줄일 수 있다). */
  removed: number;
  /** 건너뛴 회사와 그 까닭(거래 기록이 걸렸거나, 명부에 없거나). */
  skipped: { name: string; reason: string }[];
};

/** 고른 회사를 명부에서 지운다(회사 단위 — 그 회사의 담당자가 모두 함께 지워진다). */
export function deletePartners(body: {
  kind: PartnerImportKind;
  names: string[];
}): Promise<PartnerDeleteResult> {
  return post<PartnerDeleteResult>("/api/admin/settings/partners/delete", body);
}

export function fetchSettingsVessels(): Promise<SettingsVessel[]> {
  return get<SettingsVessel[]>("/api/admin/settings/vessels");
}
export function fetchSettingsItems(): Promise<SettingsItem[]> {
  return get<SettingsItem[]>("/api/admin/settings/items");
}
export function fetchSettingsUsers(): Promise<SettingsUser[]> {
  return get<SettingsUser[]>("/api/admin/settings/users");
}
export function fetchCompanyProfile(): Promise<CompanyProfile> {
  return get<CompanyProfile>("/api/admin/settings/company");
}
export function updateCompanyProfile(body: CompanyProfile): Promise<{ ok: boolean }> {
  return put("/api/admin/settings/company", body);
}
export function createSettingsCustomer(body: {
  name: string;
  contact?: string;
  duty?: string;
  contact_phone?: string;
  email?: string;
  country?: string;
  address?: string;
  tax_id?: string;
  tax_invoice_email?: string;
  specialization?: string;
  website?: string;
  note?: string;
  payment_terms?: string;
  logo?: string;
  addresses?: string[];
  emails?: string[];
  phones?: string[];
  regions?: string[];
}): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/customers", body);
}
export function updateSettingsCustomer(
  id: number,
  body: Omit<SettingsCustomer, "id">
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/customers/${id}`, body);
}
export function deleteSettingsCustomer(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/customers/${id}`);
}
// 회사 공통정보(주소·사업자번호·결제조건·로고)를 같은 회사명의 담당자 레코드 전체에 일괄 반영.
// 값을 넘긴 필드만 바뀐다(빈 문자열 = 지우기). rename = 회사명 자체 변경.
// addresses = 본사·지사 주소 목록(첫 값=대표) — 서버가 대표를 flat address 로 미러링한다.
/** 회사 공통정보 저장의 결과 — 몇 줄에 닿았나, 그리고 저쪽 명부에는 몇 줄에 닿았나. */
export type CompanyInfoSaved = {
  ok: boolean;
  updated: number;
  name: string;
  /** 명부별로 함께 고친 줄 수(sync 를 보냈을 때만). */
  synced?: Partial<Record<PartnerImportKind, number>>;
  /** 대리점 표시를 붙이고 뗀 거래선 줄 수(agencies 를 보냈을 때만). */
  agencies?: { added: number; removed: number } | null;
};
export type CompanyInfoSave = {
  name: string;
  rename?: string;
  addresses?: string[];
  tax_id?: string;
  tax_invoice_email?: string;
  payment_terms?: string;
  specialization?: string;
  /** 취급 분류(거래선 전용) — 회사 단위 값이라 여기서 함께 저장한다. */
  category_ids?: number[];
  /** 대 줄 수 있는 제조사(거래선 전용, makers.id) — 분류와 같은 회사 단위 값. */
  maker_ids?: number[];
  website?: string;
  note?: string;
  logo?: string;
  /** 대금을 보낼 계좌(거래선 전용, 회사 단위) — Finance 캘린더 상세 창과 같은 칸. */
  bank_name?: string;
  bank_account?: string;
  bank_holder?: string;
  bank_swift?: string;
  /** 같은 이름으로 다른 명부에도 서 있는 그 회사에 이 변경을 함께 옮길 곳
   *  ("customers" | "vendors" | "makers"). 주소·홈페이지·로고·소개와 회사명만 간다 —
   *  취급분류·Makes·결제조건은 명부마다 묻는 것이 달라 저쪽 값을 덮지 않는다. */
  sync?: PartnerImportKind[];
  /** 이 제조사를 대 주는 거래선(회사 이름) — 메이커 창에서만 보낸다.
   *  값이 저장되는 자리는 여전히 거래선의 'Makers supplied'(maker_ids)다: 서버가 그
   *  칸을 이 목록에 맞춰 붙이고 뗀다. 보내지 않으면(undefined) 건드리지 않는다. */
  agencies?: string[];
  /** 고객사의 역할(Owner·Ship manager…) — 고객 창에서만 보낸다. 안 보내면 건드리지 않는다. */
  roles?: string[];
  /** 약칭(고객사 전용) — 드라이브 프로젝트 폴더명의 고객사 칸. 안 보내면 건드리지 않는다. */
  short_name?: string;
};
/** 선박 데이터(등록 선주·ISM 관리사)가 가리키지만 아직 안 붙은 고객사 역할. */
export type CustomerRoleSuggestion = {
  company: string;
  current: string[];
  suggest: { role: string; vessels: string[] }[];
};
export function fetchCustomerRoleSuggestions(): Promise<{ rows: CustomerRoleSuggestion[] }> {
  return get<{ rows: CustomerRoleSuggestion[] }>("/api/admin/settings/customers/role-suggestions");
}
/** 이 회사가 실제로 다뤄 본 분류 — 태그의 첫 값을 제안하는 데 쓴다(거래 실적에서). */
export type VendorCategorySuggestion = {
  company: string;
  categories: { id: number; path: string; kind: string; count: number; last: string }[];
};
export function fetchVendorCategorySuggestions(): Promise<{ rows: VendorCategorySuggestion[] }> {
  return get<{ rows: VendorCategorySuggestion[] }>(
    "/api/admin/settings/vendors/category-suggestions"
  );
}
/** Company info 창의 프로젝트 이력 한 줄 — 배지(개수)를 눌러 펼친 표. */
export type CompanyProject = {
  rfq_id: number;
  project_no: string;
  customer_rfq_no: string;
  title: string;
  customer: string;
  vessel: string;
  date: string;
  stage: number;
  stage_label: string;
  lost: boolean;
  /** 벤더 쪽 — 견적이 돌아왔나, 처음 보낸 날. */
  answered?: boolean;
  sent?: string;
  /** 고객 쪽 — 오더로 이어졌나. */
  won?: boolean;
};
export function fetchCompanyProjects(
  kind: "vendors" | "customers", name: string,
): Promise<{ rows: CompanyProject[] }> {
  return get<{ rows: CompanyProject[] }>(
    `/api/admin/settings/${kind}/projects?name=${encodeURIComponent(name)}`
  );
}
/** 홈페이지를 읽어 낸 태그 후보 — 쓰지는 않았고, 고르는 것은 사람이 한다. */
export type PartnerScan = {
  name: string;
  website: string;
  /** 실제로 읽은 쪽들 — 첫 화면만 읽혔는지 안쪽까지 들어갔는지 보인다. */
  pages: { url: string; chars: number }[];
  /** 함께 읽은 그림 수. 글이 통째로 그림인 사이트에서만 0 이 아니다. */
  images: number;
  makers: { id: number; name: string; country: string }[];
  categories: { id: number; code: string; path: string }[];
  /** 홈페이지에는 있는데 우리 제조사 명부에는 없는 브랜드 — 명부에 올릴 거리다. */
  unlisted_brands: string[];
  /** 무엇을 근거로 골랐는지(한국어). 고를 게 없을 때는 왜 없는지가 적힌다. */
  evidence: string;
  /** 회사 소개 한 문장 — About 칸에 넣을 수 있다. */
  summary: string;
  /** 못 읽었을 때의 사유. 비어 있으면 성공. */
  error: string;
};
/** 거래선·제조사의 홈페이지를 읽어 태그 후보를 받는다(서버는 DB 를 건드리지 않는다).
 *  website 를 주면 명부의 주소 대신 그 주소를 읽는다 — 첫 화면이 비어 있는 사이트에서
 *  취급품목 쪽 주소를 직접 넣어 볼 수 있다. */
export function scanPartnerWebsite(
  kind: "vendor" | "maker",
  rowId: number | null,
  website = "",
  name = ""
): Promise<PartnerScan> {
  // 아직 등록 전(+ New 폼)이면 행이 없다 — 주소·이름만으로 읽는 길로 간다.
  if (rowId == null) {
    return post<PartnerScan>("/api/admin/partners/scan-website", { website, name, kind });
  }
  return post<PartnerScan>(
    `/api/admin/settings/${kind === "maker" ? "makers" : "vendors"}/${rowId}/scan-website`,
    { website }
  );
}
export type PartnerSiteFind = {
  website: string;
  company: string;
  /** 검색에서 확인된 것 — 홈페이지가 없는 회사에 쓴다. */
  region: string;
  products: string;
  categories: { id: number; code: string; path: string }[];
  reason: string;
};
/** 회사 이름 → 공식 홈페이지(웹 검색). 자신 없으면 website 가 빈 값으로 온다. */
export function findPartnerWebsite(
  name: string,
  kind: "vendor" | "maker"
): Promise<PartnerSiteFind> {
  return post("/api/admin/partners/find-website", { name, kind });
}
/** 이 거래선의 견적·발주 줄에 적힌 메이커(unlisted = 명부에 없는 이름). */
export function fetchVendorMakerHistory(company: string): Promise<{
  makers: { id: number; name: string; kind: "po" | "quote"; count: number }[];
  unlisted: { name: string; count: number }[];
}> {
  return get(`/api/admin/settings/vendors/maker-history?company=${encodeURIComponent(company)}`);
}
export function updateCustomerCompanyInfo(
  body: CompanyInfoSave
): Promise<CompanyInfoSaved> {
  return put("/api/admin/settings/customers/company-info", body);
}
export function updateVendorCompanyInfo(
  body: CompanyInfoSave
): Promise<CompanyInfoSaved> {
  return put("/api/admin/settings/vendors/company-info", body);
}
export function createSettingsVendor(body: {
  name: string;
  contact?: string;
  duty?: string;
  contact_phone?: string;
  email?: string;
  specialization?: string;
  website?: string;
  note?: string;
  country?: string;
  address?: string;
  payment_terms?: string;
  logo?: string;
  addresses?: string[];
  emails?: string[];
  phones?: string[];
  regions?: string[];
  category_ids?: number[];
  maker_ids?: number[];
}): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/vendors", body);
}
export function updateSettingsVendor(
  id: number,
  body: Omit<SettingsVendor, "id">
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/vendors/${id}`, body);
}
export function deleteSettingsVendor(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/vendors/${id}`);
}
export function createSettingsVessel(body: {
  name: string;
  imo?: string;
  vessel_type?: string;
  ais_flag?: string;
  customer_id?: number;
  engine_type?: string;
  hull_no?: string;
  registered_owner?: string;
  ism_manager?: string;
  owner_checked?: string;
}): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/vessels", body);
}
export function updateSettingsVessel(
  id: number,
  body: Omit<SettingsVessel, "id" | "customer" | "sanctions">
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/vessels/${id}`, body);
}

/** IMO → 선종·기국·등록 선주·ISM 관리사(Claude 웹 검색, 출처 포함) + 제재 명부 확인. 저장하지 않는다. */
export type VesselLookupResult = {
  imo: string;
  name: string | null;
  vessel_type: string | null;
  flag: string | null;
  registered_owner?: string | null;
  ism_manager?: string | null;
  confidence: "high" | "medium" | "low";
  note: string;
  sources: { title: string; url: string }[];
  sanctions: VesselSanction[];
};
export function lookupVessel(imo: string, name = ""): Promise<VesselLookupResult> {
  return post<VesselLookupResult>("/api/admin/settings/vessels/lookup", { imo, name });
}
/** 품목 줄 → HS 코드 추천(지난 문서·품목 마스터, 없으면 Claude). 저장하지 않는다. */
export type HsSuggestLine = {
  no: number;
  part_no: string;
  description: string;
  maker: string;
  code: string;
  alt: string;
  source: "current" | "history" | "master" | "saved" | "ai" | "";
  confidence: "high" | "medium" | "low" | "";
  reason: string;
};
export type HsSuggestResult = {
  lines: HsSuggestLine[];
  distinct: number;
  sources: { title: string; url: string }[];
  note: string;
};
export function suggestHsCodes(
  lines: { part_no?: string; description?: string; maker?: string; hs_code?: string }[],
  excludeDoc = "",
): Promise<HsSuggestResult> {
  return post<HsSuggestResult>("/api/admin/hs-suggest", { lines, exclude_doc: excludeDoc });
}
/** 국문 메모 → 견적서 Remark / T&C 영문 문장 추천. 저장하지 않는다. */
export type ClauseSuggestion = { source: string; options: string[] };
export function suggestClauses(
  text: string,
  kind: "remark" | "terms",
  /** 이미 적힌 한 행을 문장으로 — 나누지 않고 한 항목으로 받는다. */
  single = false,
  /** en = 영문 문장으로(국문→영문), ko = 국문 문장으로(영문→국문). */
  lang: "en" | "ko" = "en"
): Promise<{ points: ClauseSuggestion[] }> {
  return post<{ points: ClauseSuggestion[] }>("/api/admin/clause-suggest", { text, kind, single, lang });
}
export type SanctionsStatus = {
  updated_at: string;
  lists: Record<string, { fetched_at: string; vessels: number }>;
  errors: Record<string, string>;
};
export function fetchSanctionsStatus(): Promise<SanctionsStatus> {
  return get<SanctionsStatus>("/api/admin/settings/vessels/sanctions-status");
}
/** IMO 하나를 제재 명부에만 맞춰 본다(웹 조회 없이 즉시). */
export function checkVesselSanctions(
  imo: string
): Promise<{ imo: string; sanctions: VesselSanction[]; updated_at: string }> {
  return get(`/api/admin/settings/vessels/sanctions-check?imo=${encodeURIComponent(imo)}`);
}
export function deleteSettingsVessel(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/vessels/${id}`);
}

// 소개자(컨설턴트) 마스터 — 선박·품목과 같은 규약의 CRUD.
export function fetchSettingsConsultants(): Promise<SettingsConsultant[]> {
  return get<SettingsConsultant[]>("/api/admin/settings/consultants");
}
export function createSettingsConsultant(body: Omit<SettingsConsultant, "id">): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/consultants", body);
}
export function updateSettingsConsultant(
  id: number,
  body: Omit<SettingsConsultant, "id">
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/consultants/${id}`, body);
}
export function deleteSettingsConsultant(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/consultants/${id}`);
}

export function createSettingsItem(body: Omit<SettingsItem, "id">): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/items", body);
}
export function updateSettingsItem(id: number, body: Omit<SettingsItem, "id">): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/items/${id}`, body);
}
export function deleteSettingsItem(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/items/${id}`);
}
/** 고른 품목들을 Parts↔Service 로 옮긴다. */
export function setSettingsItemsType(ids: number[], item_type: "part" | "service"): Promise<{ ok: boolean; updated: number }> {
  return post(`/api/admin/settings/items/set-type`, { ids, item_type });
}

// ── 이메일 템플릿(담당자별 초안) ──────────────────────────────────────────────
export type EmailTplRow = {
  subject_tpl: string;
  body_tpl: string;
  options: { item_cols?: string[] };
} | null;
export type EmailTemplatesData = {
  doc_type: string;
  is_admin: boolean;
  // 편집 가능한 이메일 종류(탭) — 서버가 카탈로그를 그대로 내려준다.
  doc_types: { key: string; label: string }[];
  tokens: string[];
  item_cols: { key: string; label_en: string; label_ko: string }[];
  default_item_cols: string[];
  defaults: Record<"en" | "ko", { subject_tpl: string; body_tpl: string }>;
  user: Record<"en" | "ko", EmailTplRow>;
  company: Record<"en" | "ko", EmailTplRow>;
  /** 지금 열어 둔 판 이름(빈 문자열 = 기본 판). */
  name?: string;
  /** 이 사람이 저장해 둔 판 이름들(기본 판은 이름이 없어 목록에 없다). */
  versions?: Record<"en" | "ko", string[]>;
};
export function fetchEmailTemplates(docType = "vendor_rfq", name = ""): Promise<EmailTemplatesData> {
  const q = new URLSearchParams({ doc_type: docType });
  if (name) q.set("name", name);
  return get<EmailTemplatesData>(`/api/admin/settings/email-templates?${q.toString()}`);
}
export function saveEmailTemplate(body: {
  scope: "user" | "company";
  doc_type: string;
  lang: "en" | "ko";
  subject_tpl: string;
  body_tpl: string;
  options: { item_cols: string[] };
  /** 저장할 판 이름(빈 값 = 기본 판). 회사 기본값은 판을 나누지 않는다. */
  name?: string;
  /** 이름만 바꿔 저장할 때의 옛 이름 — 주면 새로 만들지 않고 그 판을 고친다. */
  rename_from?: string;
}): Promise<{ ok: boolean; scope: string; lang: string; name?: string }> {
  return put("/api/admin/settings/email-templates", body);
}
export function deleteEmailTemplate(
  scope: "user" | "company",
  docType: string,
  lang: "en" | "ko",
  name = ""
): Promise<{ ok: boolean }> {
  const q = new URLSearchParams({ scope, doc_type: docType, lang });
  if (name) q.set("name", name);
  return del(`/api/admin/settings/email-templates?${q.toString()}`);
}
export function previewEmailTemplate(body: {
  doc_type: string;
  lang: "en" | "ko";
  subject_tpl: string;
  body_tpl: string;
  options: { item_cols: string[] };
  // body_html = 실제 발송 HTML 파트와 같은 렌더 결과(수신자가 보는 모습)
}): Promise<{ subject: string; body: string; body_html?: string }> {
  return post("/api/admin/settings/email-templates/preview", body);
}
/** 편집 중인 본문(+서명)을 발송용 HTML 로 렌더 — 발송 화면 미리보기용.
 *  서명 처리도 발송과 같은 규칙(저장된 표 서명 그대로면 표, 손댔으면 평문)이다. */
export function renderEmailPreview(
  text: string,
  signature = "",
  includeSignature = true
): Promise<{ html: string }> {
  return post("/api/admin/email/render-preview", {
    text,
    signature,
    include_signature: includeSignature,
  });
}

// ── 품목 분류 트리(대>중>소) ──────────────────────────────────────────────────
export function fetchItemCategories(): Promise<ItemCategory[]> {
  return get<ItemCategory[]>("/api/admin/settings/item-categories");
}
export function createItemCategory(body: {
  name: string;
  parent_id?: number | null;
  sort_order?: number;
  active?: boolean;
}): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/item-categories", body);
}
export function updateItemCategory(
  id: number,
  body: { name?: string; sort_order?: number; active?: boolean }
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/item-categories/${id}`, body);
}
export function deleteItemCategory(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/item-categories/${id}`);
}

/** 품목 식별키 → 마스터 분류. 품목표 Category 셀이 마스터 분류를 그대로 비추는 데 쓴다. */
export type ItemCategoryMap = Record<
  string,
  { item_id: number; category_id: number | null; category_path: string }
>;
export function fetchItemCategoryMap(): Promise<ItemCategoryMap> {
  return get<ItemCategoryMap>("/api/admin/settings/item-category-map");
}

// ── Item price ledger (품목별 구매가·판매가 이력) ─────────────────────────────
export function fetchItemLedger(): Promise<ItemLedger> {
  return get<ItemLedger>("/api/admin/settings/item-ledger");
}
export function fetchItemPriceHistory(params: {
  item_id?: number;
  part_no?: string;
  description?: string;
}): Promise<ItemPriceRow[]> {
  const qs = new URLSearchParams();
  if (params.item_id != null) qs.set("item_id", String(params.item_id));
  if (params.part_no != null) qs.set("part_no", params.part_no);
  if (params.description != null) qs.set("description", params.description);
  return get<ItemPriceRow[]>(`/api/admin/settings/item-ledger/history?${qs.toString()}`);
}
export function rebuildItemLedger(): Promise<{ ok: boolean; rows: number }> {
  return post("/api/admin/settings/item-ledger/rebuild", {});
}
/** 거래 이력이 한 번도 없는 품목 마스터를 일괄 삭제. 되돌릴 수 없다. */
export function purgeUnusedItems(): Promise<{ ok: boolean; removed: number }> {
  return post("/api/admin/settings/items/purge-unused", {});
}
export function assignItemLedgerCategory(body: {
  category_id: number | null;
  item_id?: number;      // 기존 마스터 재분류
  part_no?: string;      // 미연결 품목 배정(신규 생성/연결)
  description?: string;
  maker?: string;
}): Promise<{ ok: boolean; item_id: number; stamped: number }> {
  return post("/api/admin/settings/item-ledger/assign", body);
}
/** 여러 품목을 한 분류로 일괄 배정(목록에서 체크한 행들). 한 트랜잭션으로 처리된다. */
export function assignItemLedgerCategoryBulk(body: {
  category_id: number | null;
  targets: {
    item_id?: number;
    part_no?: string;
    description?: string;
    maker?: string;
  }[];
}): Promise<{ ok: boolean; assigned: number; stamped: number; skipped: number }> {
  return post("/api/admin/settings/item-ledger/assign-bulk", body);
}

/** 선박 도면 보기 — 분류 트리 전부 + 품목 + 각 품목이 나온 프로젝트를 한 번에.
    화면이 한 페이지에 배 한 척을 그리므로 분류별로 나눠 받지 않는다. */
export function fetchItemShipMap(): Promise<ShipMap> {
  return get<ShipMap>("/api/admin/settings/item-ledger/ship-map");
}

/** 미분류 품목의 분류 제안(적용 전 미리보기). pending = 아직 분류가 빈 품목 수. */
export function previewAutoClassify(): Promise<{
  proposals: AutoCategoryProposal[];
  pending: number;
}> {
  return get("/api/admin/settings/item-ledger/auto-classify");
}
/** 목록에서 체크한 품목만 분류 제안(미적용). */
export function previewAutoClassifyFor(targets: {
  item_id?: number | null; part_no?: string; description?: string; maker?: string; hint?: string;
}[], keepAll = false): Promise<{ proposals: AutoCategoryProposal[]; pending: number }> {
  // keepAll: 제안을 못 찾은 품목도(category_id 0/null) 딜 문맥과 함께 돌려받는다 — 개별 배정 창용.
  return post("/api/admin/settings/item-ledger/auto-classify/preview", { targets, keep_all: keepAll });
}
/** 고른 제안을 반영한다 — 행마다 제 분류로(일괄 배정과 달리 하나의 분류가 아니다). */
export function applyAutoClassify(body: {
  targets: {
    item_id?: number | null;
    part_no?: string;
    description?: string;
    maker?: string;
    category_id: number;
  }[];
}): Promise<{ ok: boolean; assigned: number; stamped: number; skipped: number }> {
  return post("/api/admin/settings/item-ledger/auto-classify", body);
}

export function createSettingsUser(body: {
  username: string;
  email?: string;
  password?: string;
  role: string;
  is_active: boolean;
}): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/settings/users", body);
}
export function updateSettingsUser(
  id: number,
  body: {
    username: string;
    email?: string;
    password?: string;
    role: string;
    is_active: boolean;
  }
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/settings/users/${id}`, body);
}
export function deleteSettingsUser(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/settings/users/${id}`);
}
// ── 역할 권한 매트릭스 (admin 전용) ──────────────────────────────────────────
export type RolePermRow = {
  role: string;
  perms: PermGrid;
  scope: "own" | "all";
  edit_scope: "own" | "all";
  download: boolean;
  editable: boolean;
};
export type PermissionsConfig = {
  roles: RolePermRow[];
  modules: string[];
  actions: string[];
  view_only: string[];
};

export function fetchRolePermissions(): Promise<PermissionsConfig> {
  return get<PermissionsConfig>("/api/admin/settings/permissions");
}
export function updateRolePermissions(body: {
  role: string;
  perms: PermGrid;
  scope: string;
  edit_scope: string;
  download: boolean;
}): Promise<{ ok: boolean; role: string; perms: PermGrid; scope: string; edit_scope: string; download: boolean }> {
  return put("/api/admin/settings/permissions", body);
}

export function changeMyPassword(
  oldPassword: string,
  newPassword: string
): Promise<{ ok: boolean }> {
  return post("/api/admin/me/password", {
    old_password: oldPassword,
    new_password: newPassword,
  });
}

export function arSoaXlsxUrl(status?: string, currency?: string): string {
  const p = new URLSearchParams();
  if (status && status !== "전체") p.set("status", status);
  if (currency && currency !== "전체") p.set("currency", currency);
  const qs = p.toString();
  return `${API_BASE}/api/admin/ar/soa.xlsx${qs ? `?${qs}` : ""}`;
}

// setTotal=true 면 amount 가 '지금까지 받은 총액'(멱등) — 같은 값을 다시 보내도 수금이
// 겹쳐 쌓이지 않고, 잘못 들어간 금액도 올바른 총액으로 고쳐 저장된다(0 = 수금 취소).
export function recordArPayment(
  arId: number,
  amount: number,
  dueDate?: string,
  setTotal = false,
  /** 실제로 돈이 들어온 날 — 수취수수료 환율의 기준일. 비우면 서버가 오늘로 본다. */
  paidOn?: string,
  /** 외화 입금에서 은행이 수수료를 떼고 넣어 주었는가(그만큼 모자란 입금도 완납으로 본다). */
  bankFee = true
): Promise<{
  ok: boolean;
  paid_amount: number;
  status: string;
  /** 완납 판정에 얹은 수취수수료(입금 통화). 원화 건은 0. */
  bank_fee: number;
  paid_date: string;
}> {
  return post(`/api/admin/ar/${arId}/payment`, {
    amount,
    due_date: dueDate ?? null,
    set_total: setTotal,
    paid_on: paidOn ?? null,
    bank_fee: bankFee,
  });
}

// 세금계산서(대금청구서) 문서 필드 — 선택적으로 함께 저장된다.
type ArDocFields = {
  invoice_no?: string;
  invoice_date?: string;
  vat_rate?: number;
  items?: TaxInvoiceItem[];
  charges?: DocCharges;
  remarks?: string;
  // 청구처(BILL TO) 오버라이드 — 비우면 고객 마스터값을 사용.
  bill_to_tax_id?: string;
  bill_to_contact?: string;
  bill_to_email?: string;
  bill_to_phone?: string;
};

export function createArRecord(body: {
  order_id: number;
  ci_no?: string;
  invoice_amount: number;
  paid_amount?: number;
  currency: string;
  due_date?: string;
  status?: string;
  notes?: string;
  /** 본 계약 청구(main) / 추가비용 청구(extra). 생략하면 main. */
  kind?: "main" | "extra";
} & ArDocFields): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/ar", body);
}

export function updateArRecord(
  arId: number,
  body: {
    order_id: number;
    ci_no?: string;
    invoice_amount: number;
    paid_amount?: number;
    currency: string;
    due_date?: string;
    status?: string;
    notes?: string;
  } & ArDocFields
): Promise<{ ok: boolean; id: number; status: string }> {
  return put(`/api/admin/ar/${arId}`, body);
}

// ── 클레임(납품 후 하자·사고) · 크레딧 노트 ────────────────────────────────────
/** 이 딜(또는 이 고객 P/O)의 클레임 — 각 건에 발행한 크레딧 노트가 함께 실려 온다. */
export function fetchClaims(params: { rfqId?: number; orderId?: number }): Promise<{ rows: ClaimRow[] }> {
  const q = new URLSearchParams();
  if (params.rfqId) q.set("rfq_id", String(params.rfqId));
  if (params.orderId) q.set("order_id", String(params.orderId));
  return get<{ rows: ClaimRow[] }>(`/api/admin/claims?${q.toString()}`);
}

export type ClaimSaveBody = {
  rfq_id?: number;
  order_id?: number;
  claim_no?: string;
  occurred_date?: string;
  reported_date?: string;
  site?: string;
  title?: string;
  description?: string;
  status?: string;
  costs?: ClaimCost[];
};

export function createClaim(body: ClaimSaveBody): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/claims", body);
}

export function updateClaim(claimId: number, body: ClaimSaveBody): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/claims/${claimId}`, body);
}

export function deleteClaim(claimId: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/claims/${claimId}`);
}

/** 상계할 수 있는 청구서 목록 — 그 고객의 청구서 전부(같은 오더 건이 맨 위). */
export function fetchArCandidates(
  orderId: number
): Promise<{ rows: ArCandidate[]; customer_id: number; customer: string }> {
  return get(`/api/admin/claims/ar-candidates?order_id=${orderId}`);
}

export type CreditNoteSaveBody = {
  claim_id?: number;
  ar_id: number;
  cn_no?: string;
  issue_date?: string;
  currency?: string;
  amount: number;
  /** 1 발행통화 = ? 청구서통화. 통화가 같으면 서버가 1 로 본다. */
  fx_rate?: number;
  /** 비우면 서버가 amount × fx_rate 로 채운다. */
  applied_amount?: number;
  vat_rate?: number;
  vat_amount?: number;
  reason?: string;
  /** 감액 내역 줄(청구서 통화). 한 줄이라도 보내면 그 합이 상계액이 된다. */
  items?: CreditNoteItem[];
  vessel_name?: string;
  settlement_method?: string;
  cash_refund?: string;
  rate_basis?: string;
  fx_quotation?: string;
  /** SET-OFF / OFFSET TERMS — 한 줄 = 한 조항. 비우면 서버가 표준 3조항을 쓴다. */
  terms?: string[];
};

/** 크레딧 노트 발행 — 대상 청구서의 미수가 그만큼 줄어든다. */
export function createCreditNote(
  body: CreditNoteSaveBody
): Promise<{ ok: boolean; id: number; ar_credit_amount: number }> {
  return post("/api/admin/credit-notes", body);
}

export function updateCreditNote(
  cnId: number,
  body: CreditNoteSaveBody
): Promise<{ ok: boolean; id: number; ar_credit_amount: number }> {
  return put(`/api/admin/credit-notes/${cnId}`, body);
}

/** 크레딧 노트 PDF(감액 증서) — 고객에게 보낼 한 장(미리보기도 이 파일을 쓴다). */
export function fetchCreditNotePdf(cnId: number): Promise<Blob> {
  return getBlob(`/api/admin/credit-notes/${cnId}/pdf`);
}

/** 크레딧 노트 Excel — PDF 와 같은 서식·같은 값. */
export function fetchCreditNoteXlsx(cnId: number): Promise<Blob> {
  return getBlob(`/api/admin/credit-notes/${cnId}/xlsx`);
}

/** 클레임 대장 — 사건별 당사부담·상계·현금지급·미정산(전부 KRW 환산). */
export function fetchFinanceClaims(year = 0): Promise<FinanceClaimsData> {
  return get<FinanceClaimsData>(`/api/admin/finance/claims${year ? `?year=${year}` : ""}`);
}

/** 크레딧 노트 취소 — 상계가 풀려 그만큼 미수가 되살아난다. */
export function deleteCreditNote(cnId: number): Promise<{ ok: boolean; ar_credit_amount: number }> {
  return del(`/api/admin/credit-notes/${cnId}`);
}

/** TAX INVOICE(대금청구서) PDF 미리보기 — 현재 편집값으로 렌더(미저장). Blob 반환. */
export function previewTaxInvoicePdf(
  orderId: number,
  body: {
    invoice_no?: string;
    invoice_date?: string;
    due_date?: string;
    currency?: string;
    vat_rate?: number;
    items?: TaxInvoiceItem[];
    charges?: DocCharges;
    remarks?: string;
    bill_to_tax_id?: string;
    bill_to_contact?: string;
    bill_to_email?: string;
    bill_to_phone?: string;
  }
): Promise<Blob> {
  return postBlob(`/api/admin/documents/${orderId}/tax/pdf`, body);
}

export function deleteArRecord(arId: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/ar/${arId}`);
}

// ── 매입 청구(AP) — 벤더 대금청구서/거래명세서·전자세금계산서 수취 ────────────────
/** rfq_id 를 함께 준다 — 청구 품목을 3단계의 공급사 견적에서 끌어올 때 쓴다. */
export function fetchApByOrder(orderId: number): Promise<{ rows: ApByOrderRow[]; rfq_id: number }> {
  return get<{ rows: ApByOrderRow[]; rfq_id: number }>(`/api/admin/ap/by-order/${orderId}`);
}

export function createApRecord(body: ApSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/ap", body);
}

export function updateApRecord(
  apId: number,
  body: ApSave
): Promise<{ ok: boolean; id: number; status: string }> {
  return put(`/api/admin/ap/${apId}`, body);
}

export function deleteApRecord(apId: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/ap/${apId}`);
}

export function recordApPayment(
  apId: number,
  amount: number,
  dueDate?: string
): Promise<{ ok: boolean; paid_amount: number; status: string }> {
  return post(`/api/admin/ap/${apId}/payment`, {
    amount,
    due_date: dueDate ?? null,
  });
}

export function createVendorRfq(
  rfqId: number,
  vendorId: number
): Promise<{ ok: boolean; id: number; vendor: string }> {
  return post(`/api/admin/rfq/${rfqId}/vendor-rfq`, { vendor_id: vendorId });
}

// 2단계 거래선 추천 — 1단계 품목의 분류·품번을 벤더의 취급품목·거래이력에 맞춰 본 결과.
// reasons 는 순위의 근거를 사람이 읽을 수 있게 풀어 놓은 것(고르는 건 사람이 한다).
export type VendorSuggestReason = {
  /** part=같은 품번을 다뤄 봤다 · category=같은 분류에서 거래했다 ·
   *  declared=그 분류를 취급한다고 밝혀 뒀다 · agent=그것을 만드는 제조사의 대리점이다 ·
   *  spec=취급품목·회사소개 글귀가 겹친다. 색이 곧 근거의 세기다(globals.css). */
  kind: "part" | "category" | "maker" | "declared" | "agent" | "spec";
  /** 카드에 보일 짧은 연관 낱말(품번·분류·제조사…). 문장은 text — 마우스를 올리면 뜬다. */
  tag?: string;
  text: string;
};
export type VendorSuggestion = {
  /** 거래선 명부의 회사인가, 메이커 명부의 회사(직접 문의)인가. id·contact_ids 는 그 명부의 것. */
  party?: "vendor" | "maker";
  id: number;
  name: string;
  contact?: string;
  email: string;
  // 같은 회사의 담당자 레코드 전부(첫 값 = 대표 id). 카드 한 장 = 회사 하나.
  contact_ids?: number[];
  contacts?: { id: number; contact: string; email: string }[];
  logo?: string;
  specialization?: string;
  score: number;
  strength?: "high" | "medium" | "low";
  deals: number;
  last_date: string;
  reasons: VendorSuggestReason[];
};
export type VendorSuggestData = {
  // 품목에서 읽어 낸 분류(guessed = 마스터에 없어 추론한 것).
  categories: { id: number; name: string; path: string; items: number; guessed: boolean }[];
  vendors: VendorSuggestion[];
  items: number;
  already_sent: number;
};

export function fetchVendorSuggestions(rfqId: number): Promise<VendorSuggestData> {
  return get<VendorSuggestData>(`/api/admin/rfq/${rfqId}/vendor-suggestions`);
}

// 발신 화면에서 선택·편집한 품목(오버라이드). 없으면 RFQ 원본을 사용.
export type VendorRfqItemOverride = {
  part_no: string;
  description: string;
  qty: number;
  unit?: string;
  remark?: string;
};

export function previewVendorRfq(
  rfqId: number,
  vendorIds: number[],
  lang: "en" | "ko",
  notes: string,
  rfqNo?: { mode: "auto" | "manual"; value: string },
  items?: VendorRfqItemOverride[]
): Promise<{ previews: VendorRfqPreview[]; smtp_configured: boolean }> {
  return post(`/api/admin/rfq/${rfqId}/vendor-rfq-preview`, {
    vendor_ids: vendorIds,
    lang,
    notes,
    rfq_no_mode: rfqNo?.mode ?? "auto",
    rfq_no: rfqNo?.value ?? "",
    items,
  });
}

export function sendVendorRfq(
  rfqId: number,
  items: { vendor_id: number; to: string; subject: string; body: string }[],
  rfqNo?: { mode: "auto" | "manual"; value: string },
  sentAt?: string,
  rfqItems?: VendorRfqItemOverride[]
): Promise<{
  ok: boolean;
  saved: number;
  rfq_no: string;
}> {
  return post(`/api/admin/rfq/${rfqId}/vendor-rfq-send`, {
    items,
    rfq_no_mode: rfqNo?.mode ?? "auto",
    rfq_no: rfqNo?.value ?? "",
    sent_at: sentAt ?? "",
    rfq_items: rfqItems,
  });
}

export function vendorRfqXlsxUrl(rfqId: number, vendorId: number): string {
  return `${API_BASE}/api/admin/rfq/${rfqId}/vendor-rfq-xlsx/${vendorId}`;
}

// 단일 Vendor RFQ(레코드 id 기준) — 상세편집 DocSendPanel용 문서·이메일
export function vendorRfqPdfUrl(vrfqId: number): string {
  return `${API_BASE}/api/admin/vendor-rfq/${vrfqId}/pdf`;
}
export function vendorRfqSheetXlsxUrl(vrfqId: number): string {
  return `${API_BASE}/api/admin/vendor-rfq/${vrfqId}/xlsx`;
}
export function previewVendorRfqEmail(
  vrfqId: number,
  lang: "en" | "ko"
): Promise<DocEmailPreview> {
  return post(`/api/admin/vendor-rfq/${vrfqId}/email-preview`, { lang });
}
export function sendVendorRfqEmail(p: DocEmailSend & { vrfqId: number }) {
  return postForm<{ ok: boolean; sent_date: string }>(
    `/api/admin/vendor-rfq/${p.vrfqId}/send`,
    docEmailFormData(p)
  );
}

export function createVendorQuote(
  rfqId: number,
  vendorRfqId: number,
  vendorQuoteNo: string,
  amount: number,
  currency: string,
  items?: VendorQuoteItem[],
  receivedAt?: string,
  notes?: string,
  terms?: QuotationTerms,
  sourceFiles?: RfqSourceFile[],
  fxRate?: number | null,
  validUntil?: string
): Promise<{ ok: boolean; id: number; vendor_quote_no: string } & StampResult> {
  return post<{ ok: boolean; id: number; vendor_quote_no: string } & StampResult>(`/api/admin/rfq/${rfqId}/vendor-quote`, {
    vendor_rfq_id: vendorRfqId,
    vendor_quote_no: vendorQuoteNo,
    amount,
    currency,
    items,
    received_at: receivedAt,
    notes,
    terms,
    source_files: sourceFiles,
    fx_rate: fxRate,
    valid_until: validUntil,
  }).then((r) => {
    dropVendorQuoteCaches();
    return r;
  });
}

/** 거래조건 칸의 선택지 — 지금까지 문서에 적힌 값(많이 쓴 순). 키: incoterms ·
 *  delivery_place · payment_terms · packing · warranty. */
export function fetchTermValues(): Promise<Record<string, string[]>> {
  return get(`/api/admin/term-values`);
}

/** 이 프로젝트 문서(QTN·PO·ORD·VQ)에 적힌 Remark 줄 — 최근 순. */
export type RemarkHistoryRow = { text: string; n: number; kinds: string[]; last: string; doc: string };
export function fetchRemarkHistory(rfqId: number): Promise<RemarkHistoryRow[]> {
  return get(`/api/admin/remark-history?rfq_id=${rfqId}`);
}

/** 저장 때 서버가 붙인 라인 ID 결과 — 몇 줄을 딜의 줄에 이었고, 몇 줄은 못 이었나. */
export type StampResult = { stamped?: number; unmatched?: number };

/** 라인 지정 드롭다운의 선택지 — 딜의 이름 붙은 품목 줄. */
export type LineOption = { lid: string; part_no: string; description: string; qty: number };

/** 받은 견적 줄을 딜의 줄(lid)에 자동으로 짝지어 본다(저장하지 않음). 저장할 때도
 *  서버가 같은 규칙을 한 번 더 돌린다 — 이 호출은 저장 전에 화면에 보여 주려는 것. */
export function matchVendorQuoteLines(
  rfqId: number,
  vendorRfqId: number | null,
  items: VendorQuoteItem[]
): Promise<{
  items: VendorQuoteItem[];
  matches: { index: number; lid: string; how: "part" | "code" | "desc" | "only" | "order" }[];
  unmatched: number[];
  lines: LineOption[];
  /** 이 벤더에게 물어본 줄 — 드롭다운에서 앞에 세운다. */
  asked: string[];
}> {
  return post(`/api/admin/rfq/${rfqId}/match-lines`, { vendor_rfq_id: vendorRfqId, items });
}

// vendor_quote_no·currency 는 견적서 머리글에서 읽은 값 — 못 찾으면 null/빈칸.
export type VendorQuoteParseResult = {
  items: Partial<VendorQuoteItem>[];
  vendor_quote_no?: string | null;
  currency?: string | null;
  /** 견적서에 적힌 유효기간 — 만료일(YYYY-MM-DD) 또는 일수. 없으면 null. */
  valid_until?: string | null;
  validity_days?: number | null;
  /** 견적서 꼬리의 거래조건(Remarks / Other Conditions) — 3단계 Terms & Conditions 를 채운다. */
  incoterms?: string | null;
  delivery_place?: string | null;
  payment_terms?: string | null;
  packing?: string | null;
  warranty?: string | null;
  remarks?: string | null;
};

export function parseVendorQuoteFile(file: File, signal?: AbortSignal): Promise<VendorQuoteParseResult> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm<VendorQuoteParseResult>("/api/admin/vendor-quote-parse", fd, signal);
}

// 해당일의 고시환율(수출입은행) 조회. source: "exim"(고시값) | "fixed"(폴백 고정환율).
// rate=매매기준율(계산용), tts=살 때(전신환 보내실 때), ttb=팔 때(전신환 받으실 때).
export function fetchFxRate(
  date: string,
  cur = "USD"
): Promise<{
  rate: number;
  /** 고시 단위 — JPY(100) 처럼 100단위로 고시되는 통화가 있다. 1단위당 환율은 rate/unit.
   *  구 백엔드는 이 값을 안 보낸다(없으면 1). */
  unit?: number;
  tts: number | null;
  ttb: number | null;
  date_used: string;
  cur: string;
  source: "exim" | "fixed";
  // 폴백 사유 — no_key(키 미설정) · bad_key(키 거부) · quota(일일한도) ·
  // network(요청 실패) · data_code(코드 오류) · no_data(그 날짜 고시 없음).
  reason?: "" | "no_key" | "bad_key" | "quota" | "network" | "data_code" | "no_data";
}> {
  const q = new URLSearchParams({ date: (date || "").slice(0, 10), cur }).toString();
  return get(`/api/admin/fx-rate?${q}`);
}

export function fetchRfqVendorQuotes(
  rfqId: number
): Promise<{ vendor_quotes: VendorQuoteForImport[] }> {
  return get(`/api/admin/rfq/${rfqId}/vendor-quotes`);
}

export function createCustomerQuote(
  rfqId: number,
  currency: string,
  amount: number,
  items?: CustomerQuoteItem[],
  validUntil?: string,
  remarks?: string,
  terms?: QuotationTerms,
  qtnNo?: string,
  sentAt?: string,
  costCurrency?: string,
  roundDigits?: number,
  discountPct?: number,
  fxRate?: number | null,
  vendorQuoteId?: number | null,
  marginPct?: number
): Promise<{ ok: boolean; id: number; qtn_no: string }> {
  return post<{ ok: boolean; id: number; qtn_no: string }>(`/api/admin/rfq/${rfqId}/customer-quote`, {
    qtn_no: qtnNo,
    currency,
    cost_currency: costCurrency,
    round_digits: roundDigits,
    margin_pct: marginPct,
    discount_pct: discountPct,
    fx_rate: fxRate,
    amount,
    items,
    sent_at: sentAt,
    valid_until: validUntil,
    remarks,
    terms,
    vendor_quote_id: vendorQuoteId ?? null,
  }).then((r) => {
    dropQuotationCaches();
    return r;
  });
}

export function quotationPdfUrl(qtnId: number, docType = "quotation"): string {
  return `${API_BASE}/api/admin/quotations/${qtnId}/pdf?doc_type=${encodeURIComponent(docType)}`;
}

export function quotationXlsxUrl(qtnId: number, docType = "quotation"): string {
  return `${API_BASE}/api/admin/quotations/${qtnId}/xlsx?doc_type=${encodeURIComponent(docType)}`;
}

/** 한 딜의 고객 견적 여러 장을 한 장으로 합친 확인용 통합본(저장하지 않는다). */
export function combinedQuotationUrl(rfqId: number, format: "pdf" | "xlsx", ids: number[] = []): string {
  const q = ids.length ? `?ids=${ids.join(",")}` : "";
  return `${API_BASE}/api/admin/rfq/${rfqId}/quotations/combined/${format}${q}`;
}

export function previewQuotationEmail(
  qtnId: number,
  lang: "en" | "ko"
): Promise<DocEmailPreview> {
  return post(`/api/admin/quotations/${qtnId}/email-preview`, { lang });
}

export function sendQuotationEmail(p: DocEmailSend & { qtnId: number; docType?: string }) {
  const fd = docEmailFormData(p);
  fd.append("doc_type", p.docType ?? "quotation");
  return postForm<{ ok: boolean; sent_date: string }>(`/api/admin/quotations/${p.qtnId}/send`, fd);
}

// ── 목록 행 클릭 상세(보기·수정·삭제) ───────────────────────────────────────

export function fetchVendorRfqDetail(id: number): Promise<VendorRfqDetail> {
  return get<VendorRfqDetail>(`/api/admin/vendor-rfq/${id}`);
}

export function updateVendorRfq(
  id: number,
  body: {
    vendor_id?: number;
    sent_date?: string;
    sent_at?: string;
    sent_to_email?: string;
    status?: string;
    items?: { part_no: string; description: string; qty: number; unit?: string; remark?: string }[];
  }
): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/vendor-rfq/${id}`, body);
}

export function deleteVendorRfq(id: number): Promise<{ ok: boolean; id: number }> {
  return del(`/api/admin/vendor-rfq/${id}`);
}

// 이 Vendor RFQ 의 '견적 불가' 표시를 토글한다(프로젝트 Vendor 필드 취소선 처리용).
export function toggleVendorRfqDecline(
  vrfqId: number,
  body?: { datetime?: string; reason?: string }
): Promise<{ ok: boolean; declined: boolean; status: string }> {
  return post(`/api/admin/vendor-rfq/${vrfqId}/toggle-decline`, body ?? {});
}

/** 견적 불가 통보의 일시·사유(값은 3단계 활동기록의 그 줄에 산다). */
export type VendorRfqDecline = { found: boolean; datetime: string; reason: string; pic: string };
export function fetchVendorRfqDecline(vrfqId: number): Promise<VendorRfqDecline> {
  return get<VendorRfqDecline>(`/api/admin/vendor-rfq/${vrfqId}/decline`);
}
/** 견적 불가 사유·일시 고치기 — 활동기록의 그 줄을 고친다(새 줄을 쌓지 않는다). */
export function updateVendorRfqDecline(
  vrfqId: number,
  body: { datetime?: string; reason?: string }
): Promise<{ ok: boolean; datetime: string; reason: string }> {
  return put(`/api/admin/vendor-rfq/${vrfqId}/decline`, body);
}

// ── 라인 소싱 보드 · 라인별 채택(2·3단계) ────────────────────────────────────

/** 이 딜의 품목 줄 × 물어본 곳 현황표. 2단계(어디까지 나갔나)와 3단계(어디서 살까)가
 *  같은 표를 본다 — 두 화면이 보는 사실이 다르면 안 되기 때문이다. */
export function fetchLineBoard(rfqId: number): Promise<LineBoard> {
  return get<LineBoard>(`/api/admin/rfq/${rfqId}/line-board`);
}

/** 벤더 견적에서 같은 라인에 달린 여러 줄의 뜻 — 세트(합산) 또는 대안(따로 비교). */
export function saveLineMode(
  rfqId: number,
  body: { vendor_quote_id: number; lid: string; mode: "set" | "alt" }
): Promise<LineBoard> {
  return put<LineBoard>(`/api/admin/rfq/${rfqId}/line-mode`, body).then((r) => {
    invalidateCache("rfq:line-board:");
    return r;
  });
}

/** 줄별 매입처 채택 저장. 보낸 줄만 반영하고, vendor_quote_id 를 비우면 그 줄은 취소한다.
 *  응답은 저장 뒤의 보드 전체라 화면이 다시 조회하지 않아도 된다. */
export function saveLineAwards(
  rfqId: number,
  awards: { lid: string; vendor_quote_id: number | null; alt?: number | null; reason?: string }[]
): Promise<LineBoard & { ok: boolean; saved: number; cleared: number }> {
  return put<LineBoard & { ok: boolean; saved: number; cleared: number }>(
    `/api/admin/rfq/${rfqId}/line-awards`,
    { awards }
  ).then((r) => {
    invalidateCache("rfq:line-board:");   // 개요의 채택 표시
    return r;
  });
}

/** 채택된 줄을 문서용 품목으로 — 4단계 고객 견적이 불러다 쓴다. */
export function fetchAwardedItems(rfqId: number): Promise<AwardedItems> {
  return get<AwardedItems>(`/api/admin/rfq/${rfqId}/awarded-items`);
}

export function fetchVendorQuoteDetail(id: number): Promise<VendorQuoteDetail> {
  return get<VendorQuoteDetail>(`/api/admin/vendor-quote/${id}`);
}

export function updateVendorQuote(
  id: number,
  body: {
    vendor_quote_no?: string;
    received_date?: string;
    received_at?: string;
    valid_until?: string;
    currency?: string;
    notes?: string;
    items?: VendorQuoteItem[];
    terms?: QuotationTerms;
    fx_rate?: number | null;
    source_files?: RfqSourceFile[];
  }
): Promise<{ ok: boolean; vendor_quote_no: string; currency?: string } & StampResult> {
  return put<{ ok: boolean; vendor_quote_no: string; currency?: string } & StampResult>(
    `/api/admin/vendor-quote/${id}`,
    body
  ).then((r) => {
    dropVendorQuoteCaches();
    return r;
  });
}

export function deleteVendorQuote(
  id: number
): Promise<{ ok: boolean; vendor_quote_no: string }> {
  return del<{ ok: boolean; vendor_quote_no: string }>(`/api/admin/vendor-quote/${id}`).then((r) => {
    dropVendorQuoteCaches();
    return r;
  });
}

/**
 * 견적을 고쳐 쓰면 그 견적을 읽고 있던 캐시를 버린다.
 *
 * 개요(Items 표)는 견적 상세를 `quotation:<id>` 로, 견적 목록을 `po:work-options` 로 캐시해
 * 두고 15초 안에 다시 마운트되면 재요청을 생략한다. 저장하고 곧바로 Overview 로 넘어가는
 * 건 몇 초짜리 동작이라 늘 그 15초 안에 들어가고, 그래서 방금 바꾼 원가 출처(벤더 견적
 * 링크)가 표에 반영되지 않은 채로 보였다 — "연결했는데 안 바뀐다".
 */
function dropQuotationCaches() {
  invalidateCache("quotation:");
  invalidateCache("po:work-options");
  invalidateCache("term-values");   // 새로 적은 Place 등이 다음 선택지에 서게
}

/** 벤더 견적을 고쳐 쓰면 개요가 읽는 수신 견적 목록도 버린다(번호·금액·통화가 바뀐다). */
function dropVendorQuoteCaches() {
  invalidateCache("rfq:vendor-quotes:");
  invalidateCache("rfq:line-board:");   // 개요의 품목별 받은 견적 줄
  dropQuotationCaches();   // 견적 머리의 매입측 번호가 이 목록에서 온다
}

export function fetchCustomerQuotationDetail(
  id: number
): Promise<CustomerQuotationDetail> {
  return get<CustomerQuotationDetail>(`/api/admin/quotation/${id}`);
}

export function updateCustomerQuotation(
  id: number,
  body: {
    qtn_no?: string;
    currency?: string;
    cost_currency?: string;
    round_digits?: number;
    margin_pct?: number;      // Pricing 밴드 기본 마진(%) — 다시 열 때 그대로 복원
    discount_pct?: number;
    fx_rate?: number | null;
    items?: CustomerQuoteItem[];
    sent_at?: string;
    valid_until?: string;
    status?: string;
    terms?: QuotationTerms;
    vendor_quote_id?: number | null; // 원가 출처 벤더 견적. null 이면 링크 해제.
  }
): Promise<{ ok: boolean; qtn_no: string }> {
  return put<{ ok: boolean; qtn_no: string }>(`/api/admin/quotation/${id}`, body).then((r) => {
    dropQuotationCaches();
    return r;
  });
}

export function deleteCustomerQuotation(
  id: number
): Promise<{ ok: boolean; qtn_no: string }> {
  return del<{ ok: boolean; qtn_no: string }>(`/api/admin/quotation/${id}`).then((r) => {
    dropQuotationCaches();
    return r;
  });
}

export function updateOrder(
  id: number,
  body: {
    customer_id?: number;
    vessel_id?: number;
    po_no?: string;
    date?: string;
    currency?: string;
    trade_type?: string;
    promised_delivery?: string | null;
    discount_pct?: number; // 보내면 교체(0 = 할인 없음), 안 보내면 그대로
    items?: PoWorkItem[];
    terms?: QuotationTerms;
    source_files?: RfqSourceFile[];
  }
): Promise<{ ok: boolean; id: number; project_no: string }> {
  return put(`/api/admin/orders/${id}`, body);
}

export function deleteOrder(id: number): Promise<{ ok: boolean; project_no: string }> {
  return del(`/api/admin/orders/${id}`);
}

export function fetchVendorPoDetail(id: number): Promise<PurchaseOrderDetail> {
  return get<PurchaseOrderDetail>(`/api/admin/vendor-pos/${id}`);
}

export function updatePurchaseOrder(
  id: number,
  body: {
    vendor_id?: number;
    po_no?: string;
    date?: string;
    sent_date?: string;
    currency?: string;
    status?: string;
    items?: PoWorkItem[];
    terms?: QuotationTerms;
    source_files?: RfqSourceFile[];
  }
): Promise<{ ok: boolean; id: number; po_no: string }> {
  return put(`/api/admin/vendor-pos/${id}`, body);
}

export function deletePurchaseOrder(
  id: number
): Promise<{ ok: boolean; po_no: string }> {
  return del(`/api/admin/vendor-pos/${id}`);
}

// ── 프로젝트 메일 이력 ────────────────────────────────────────────────────────
// 메일 본체는 회사 메일함에 있고, KTMS 는 거래처와 오간 것만 담아 딜에 붙여 둔다.
// summarize=true 면 아직 요약이 없는 메일을 이 호출에서 만든다(느리다 — 버튼에만 쓴다).
// 새 메일 요약은 동기화가 이미 채워 두므로 화면을 열 때는 false 로 곧장 받는다.
export function fetchProjectMail(rfqId: number, summarize = false): Promise<ProjectMail> {
  return get<ProjectMail>(`/api/admin/mail/project/${rfqId}${summarize ? "?summarize=1" : ""}`);
}
export function fetchMailStatus(): Promise<MailStatus> {
  return get<MailStatus>("/api/admin/mail/status");
}
// 등록되지 않은 상대 — 이 주소들의 메일은 지금 저장되지 않고 버려진다.
// links 는 그중 이미 딜에 붙여 둔 주소(그 주소의 메일은 담긴다).
export function fetchMailUnknownAddresses(): Promise<{
  rows: MailUnknownAddr[];
  links: MailAddrLink[];
}> {
  return get("/api/admin/mail/unknown-addresses");
}
// 거래처가 아닌 주소(뉴스레터·알림)를 목록에서 내린다 — 다음 동기화에서도 세지 않는다.
export function ignoreMailUnknownAddress(
  addr: string
): Promise<{ ok: boolean; rows: MailUnknownAddr[]; links: MailAddrLink[] }> {
  return post("/api/admin/mail/unknown-addresses/ignore", { addr });
}
// 이 주소의 메일은 이 딜의 것 — 거래처 등록 없이 붙인다. 붙이는 즉시 (1) 이미 담겨
// 있던 미분류 메일을 이 딜로 옮기고 (2) 메일함에서 지난 메일을 주소로 찾아 담는다.
export function attachMailAddressToProject(
  addr: string,
  rfqId: number
): Promise<MailAttachResult> {
  return post("/api/admin/mail/unknown-addresses/attach", { addr, rfq_id: rfqId });
}
// 미등록 주소를 고객·벤더로 올린다. partyId 를 주면 이미 있는 레코드에 주소만 더하고,
// 비우면 name 으로 새 레코드를 만든다. 등록 즉시 그 주소의 지난 메일을 찾아 담는다.
export function registerMailAddress(body: {
  addr: string;
  kind: "customer" | "vendor";
  party_id?: number;
  name?: string;
  contact?: string;
}): Promise<MailRegisterResult> {
  return post("/api/admin/mail/unknown-addresses/register", body);
}
// 붙여 둔 주소를 뗀다 — 앞으로 오는 메일만 멈추고, 이미 담은 이력은 지우지 않는다.
export function detachMailAddress(
  addr: string
): Promise<{ ok: boolean; rows: MailUnknownAddr[]; links: MailAddrLink[] }> {
  return post("/api/admin/mail/unknown-addresses/detach", { addr });
}
export function syncMail(): Promise<MailSyncResult> {
  return post<MailSyncResult>("/api/admin/mail/sync", {});
}
export function buildProjectMailRollup(rfqId: number): Promise<{ ok: boolean; rollup: string }> {
  return post(`/api/admin/mail/project/${rfqId}/rollup`, {});
}
// 업무일지 주간 캘린더 — 기간 안의 딜 메일을 날짜별로 훑기 위한 가벼운 목록.
export function fetchMailByDate(days = 120): Promise<{ days: number; rows: MailDateRow[] }> {
  return get(`/api/admin/mail/by-date?days=${days}`);
}
// 대시보드 Mail 탭 — 딜별 요약 카드를 한 번에. AI 는 부르지 않으므로 빠르다.
export function fetchMailDigest(days = 14): Promise<MailDigest> {
  return get<MailDigest>(`/api/admin/mail/digest?days=${days}`);
}
// 요약이 없거나 낡은 카드의 AI 롤업을 채운다(딜당 호출 1회라 상한을 두고 나눠 부른다).
// rfqIds 로 "지금 화면에서 요약이 빈 카드"를 짚어 준다 — 카드가 될 자격에는 단계
// 이벤트도 걸리는데 서버는 그걸 모르므로, 비워 두면 엉뚱한 딜의 요약을 만들 수 있다.
export function refreshMailDigests(
  rfqIds: number[] = [],
  limit = 10
): Promise<{ ok: boolean; written: number; remaining: number }> {
  return post("/api/admin/mail/digest/refresh", { rfq_ids: rfqIds, limit });
}
// 미분류 메일 — 대화(groups) 단위로 온다. 본문은 미리보기 길이까지만 실려 온다.
// filed=true 면 '딜 아님'으로 내려 둔 대화를 대신 본다(되돌리기용).
export function fetchUnmatchedMail(
  limit = 200,
  filed = false
): Promise<{ count: number; groups: UnmatchedMailGroup[]; filed: number; promo: number }> {
  return get(`/api/admin/mail/unmatched?limit=${limit}${filed ? "&filed=1" : ""}`);
}
// KTMS 밖에서 보낸 홍보 메일로 보이는 대화(제안만 — 등록은 logMailAsPromo).
export function fetchPromoCandidates(): Promise<{ count: number; groups: PromoCandidateGroup[] }> {
  return get("/api/admin/mail/promo-candidates");
}
// 고른 대화의 발신 메일을 홍보 발송으로 마케팅 표에 올린다(수신자 한 명당 한 줄).
export function logMailAsPromo(ids: number[]): Promise<MailPromoLogResult> {
  return post<MailPromoLogResult>("/api/admin/mail/promo", { ids });
}
// 홍보가 아니라고 내린다(value=false 면 다시 후보로).
export function dismissPromoCandidate(
  ids: number[],
  value = true
): Promise<{ ok: boolean; updated: number }> {
  return put("/api/admin/mail/promo-dismiss", { ids, value });
}
// 이 대화는 어느 딜에도 속하지 않는다(회사 소개·인사·자동회신) — 미분류 함에서 내린다.
// value=false 로 되돌린다. 지우는 게 아니라 표시만 바꾸는 것이다.
export function markMailNotDeal(
  ids: number[],
  value = true
): Promise<{ ok: boolean; updated: number; unmatched: number }> {
  return put("/api/admin/mail/not-deal", { ids, whole_thread: true, value });
}
// 근거(같은 대화·문서번호·같은 제목)가 분명한 미분류 메일을 서버가 스스로 붙인다.
export function autoMatchMail(): Promise<MailAutoMatchResult> {
  return post<MailAutoMatchResult>("/api/admin/mail/auto-match", {});
}
// 한 문의에서 갈라진 형제 딜의 메일 묶음 — groupWith=null 이면 이 딜을 묶음에서 뺀다.
// 메일 자체는 옮기지 않는다(읽을 때만 묶음이 펼쳐진다).
export function setProjectMailGroup(
  rfqId: number,
  groupWith: number | null
): Promise<{ ok: boolean; group: number[] }> {
  return put(`/api/admin/mail/project/${rfqId}/group`, { group_with: groupWith });
}

// rfqId=null 이면 연결을 끊어 미분류로 되돌린다. 기본은 같은 스레드 전체.
// ids 를 함께 넘기면 그 메일들(=화면에서 묶어 보여 준 대화 전체)이 같이 옮겨진다.
export function assignMail(
  msgId: number,
  rfqId: number | null,
  wholeThread = true,
  ids: number[] = []
): Promise<{ ok: boolean; updated: number; spread: number }> {
  return put(`/api/admin/mail/${msgId}/assign`, {
    rfq_id: rfqId,
    whole_thread: wholeThread,
    ids,
  });
}

// ── 경비 청구(Expense claims) — ktms/routers/expenses.py ─────────────────────────
/** 경비 청구 줄 — 개인 돈으로 쓴 사용 건 하나. amount 는 부가세 포함. */
export type ExpenseLine = {
  id: string; date: string; category: string; detail: string; place: string;
  amount: number; vat: number; rfq_id: number | null; receipt_id: number | null;
  trip_key?: string; trip_title?: string; note: string; project_no?: string;
};
export type ExpenseClaimStatus = "draft" | "submitted" | "approved" | "rejected";
export type ExpenseClaim = {
  id: number; user_id: number; claimant: string; month: string; status: ExpenseClaimStatus; note: string;
  lines: ExpenseLine[]; total: number; vat: number; count: number;
  submitted_at: string; approved_at: string; approver: string; reject_note: string;
  payable_id: number; paid: boolean; paid_date: string; due_date: string;
  mine: boolean; can_edit: boolean; can_approve: boolean;
};
export function fetchExpenseClaims(scope: "mine" | "all"): Promise<{ rows: ExpenseClaim[]; categories: string[]; can_approve: boolean }> {
  return get(`/api/admin/expenses?scope=${scope}`);
}
export function createExpenseClaim(month: string): Promise<ExpenseClaim> {
  return post("/api/admin/expenses", { month });
}
export function saveExpenseClaim(id: number, body: { lines: ExpenseLine[]; note: string; claimant?: string }): Promise<ExpenseClaim> {
  return put(`/api/admin/expenses/${id}`, body);
}
export function deleteExpenseClaim(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/expenses/${id}`);
}
export function expenseClaimAction(id: number, action: "submit" | "approve" | "reject" | "reopen", body: Record<string, string> = {}): Promise<ExpenseClaim> {
  return post(`/api/admin/expenses/${id}/${action}`, body);
}
/** 영수증을 청구서에 붙이고 읽어 낸 줄 초안을 받는다(줄 저장은 화면이 한다). */
export function uploadExpenseReceipt(claimId: number, file: File, read = true): Promise<{
  receipt_id: number; filename: string; warning: string;
  fields: { date?: string | null; place?: string | null; detail?: string | null; category?: string; amount?: number | null; vat?: number | null; currency?: string | null };
}> {
  const fd = new FormData();
  fd.append("file", file);
  return postForm(`/api/admin/expenses/${claimId}/receipts?read=${read ? 1 : 0}`, fd);
}
export function fetchExpenseReceipt(receiptId: number): Promise<Blob> {
  return getBlob(`/api/admin/expenses/receipts/${receiptId}`);
}
/** 출장 보고서 경비 시트의 개인 결제분 → 내 경비 청구서(사용일의 달). */
export function expensesFromTrip(eventId: number): Promise<{
  ok: boolean; added: number; skipped_corporate: number; skipped_already: number; skipped_submitted: number; months: string[];
}> {
  return post(`/api/admin/expenses/from-trip/${eventId}`, {});
}

// ── Finance 캘린더 할 일(금액 없는 기한 — 세무 신고·세무사 자료 전달 등) ─────────────
export type FinanceTask = {
  id: number;
  title: string;
  category: string;
  assignee: string;
  due_date: string;
  recurrence: "none" | "monthly" | "quarterly" | "yearly";
  recur_until: string;
  remind_days: number;
  done: boolean;
  done_on: string;
  notes: string;
  preset: string;
  owner: string;
};
export type FinanceTaskSave = {
  title: string;
  category: string;
  assignee: string;
  due_date: string;
  recurrence: FinanceTask["recurrence"];
  recur_until: string;
  remind_days: number;
  notes: string;
};
export type FinanceTaskOccurrence = {
  task_id: number;
  date: string;
  title: string;
  category: string;
  assignee: string;
  recurrence: FinanceTask["recurrence"];
  done: boolean;
  done_on: string;
  overdue: boolean;
  notes: string;
};
export type FinanceTaskPreset = {
  key: string;
  title: string;
  category: string;
  recurrence: FinanceTask["recurrence"];
  day: number;
  months: number[];
  first_due: string;
  default: boolean;
  notes: string;
  added: boolean;
};
export function fetchFinanceTasks(): Promise<{ rows: FinanceTask[]; categories: string[] }> {
  return get("/api/admin/finance/tasks");
}
export function fetchFinanceTaskOccurrences(start: string, end: string): Promise<{ rows: FinanceTaskOccurrence[] }> {
  return get(`/api/admin/finance/tasks/occurrences?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
}
export function createFinanceTask(body: FinanceTaskSave): Promise<{ ok: boolean; id: number }> {
  return post("/api/admin/finance/tasks", body);
}
export function updateFinanceTask(id: number, body: FinanceTaskSave): Promise<{ ok: boolean; id: number }> {
  return put(`/api/admin/finance/tasks/${id}`, body);
}
export function deleteFinanceTask(id: number): Promise<{ ok: boolean }> {
  return del(`/api/admin/finance/tasks/${id}`);
}
export function markFinanceTask(id: number, done: boolean, occurrence?: string, doneOn?: string): Promise<{ ok: boolean }> {
  return post(`/api/admin/finance/tasks/${id}/done`, { done, occurrence: occurrence ?? null, done_on: doneOn ?? null });
}
export function fetchFinanceTaskPresets(): Promise<{ rows: FinanceTaskPreset[] }> {
  return get("/api/admin/finance/tasks/presets");
}
export function addFinanceTaskPresets(keys: string[]): Promise<{ ok: boolean; added: number }> {
  return post("/api/admin/finance/tasks/presets", { keys });
}
