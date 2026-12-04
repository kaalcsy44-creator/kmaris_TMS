"use client";

import AmountInput from "@/components/common/AmountInput";
import DecimalsSelect from "@/components/common/DecimalsSelect";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  fetchVendors,
  fetchRfqDetail,
  fetchRfqVendorQuotes,
  createVendorRfq,
  assignRfqNo,
  fetchNextRfqNo,
  fetchNextQuotationNo,
  type ExistingQuote,
  previewVendorRfq,
  sendVendorRfq,
  vendorRfqXlsxUrl,
  vendorRfqPdfUrl,
  vendorRfqSheetXlsxUrl,
  previewVendorRfqEmail,
  sendVendorRfqEmail,
  createVendorQuote,
  parseVendorQuoteFile,
  type VendorQuoteParseResult,
  createCustomerQuote,
  quotationPdfUrl,
  archiveIssuedDoc,
  combinedQuotationUrl,
  quotationXlsxUrl,
  previewQuotationEmail,
  sendQuotationEmail,
  fetchVrfqOverview,
  fetchVendorQuoteOverview,
  fetchQuotationOverview,
  fetchVendorRfqDetail,
  matchVendorQuoteLines,
  updateVendorRfq,
  deleteVendorRfq,
  toggleVendorRfqDecline,
  fetchVendorRfqDecline,
  updateVendorRfqDecline,
  registerMakerAsVendor,
  fetchVendorQuoteDetail,
  updateVendorQuote,
  deleteVendorQuote,
  fetchCustomerQuotationDetail,
  updateCustomerQuotation,
  deleteCustomerQuotation,
  fetchAwardedItems,
  fetchLineBoard,
  saveLineAwards,
  fetchFxRate,
} from "@/lib/api";
import type { LineOption } from "@/lib/api";
import { confirmDiscard, useDirty, useEditHistory } from "./common/editHistory";
import { getToken, can, canEditDeal, editBlockReason } from "@/lib/auth";
import { tr } from "@/lib/labels";
import type {
  VendorOption,
  RfqRow,
  RfqDetail as RfqDetailT,
  VendorRfqPreview,
  VendorQuoteItem,
  CustomerQuoteItem,
  QuotationTerms,
  VendorQuoteForImport,
  VrfqRow,
  VendorQuoteOverviewRow,
  QtnRow,
  VendorRfqDetail,
  VendorQuoteDetail,
  CustomerQuotationDetail,
  RfqItem,
  RfqSourceFile,
  AwardedItem,
} from "@/lib/types";
import NewRfqForm from "./screens/NewRfqForm";
import WorkTypeBadge from "./WorkTypeBadge";
import FilterTable, { ColumnDef } from "./common/FilterTable";
import { identityColumns, projectNoColumn, statusColumns } from "./common/identityColumns";
import { RoundTag, RoundTodo, latestRoundRow } from "@/components/common/RfqRounds";
import { QuoteLedgerBadge, QuoteLinesPanel } from "@/components/common/QuoteLedger";
import type { QuoteLedger } from "@/lib/api";
import VendorName from "./common/VendorName";
import { invalidateVendorLogos } from "@/lib/vendorLogos";
import { openPartnerPopup, partnerPopupHref } from "@/lib/partnerPopup";
import LineBoard from "./common/LineBoard";
import type { VendorState } from "@/lib/deal";
import VendorSelect from "./common/VendorSelect";
import VendorQuoteMergeModal, { QuoteSourceBand, SourceSyncModal } from "./common/VendorQuoteMerge";
import type { MergeMode } from "./common/VendorQuoteMerge";
import {
  appendItems,
  applySourceChanges,
  attributeLegacySource,
  costConvertible,
  costSources,
  manualLines,
  mergeMessage,
  soleSourceId,
  sourceChanges,
  withoutSource,
} from "@/lib/quoteMerge";
import VendorContactFields, {
  contactIdsFromEmail,
  useWithAddedContacts,
  vendorContactEmails,
} from "./common/VendorContactFields";
import { invalidateCache } from "@/lib/useCachedData";
import VendorSuggest from "./common/VendorSuggest";
import CustomerName from "./common/CustomerName";
import { imageFromClipboard } from "@/lib/imagePaste";
import { orCancelled, useScanCancel } from "@/lib/useScanCancel";
import Modal from "./common/Modal";
import { nowLocalInput } from "./common/ActivityNoteForm";
import BaseMetaRows, { ModalTitle } from "./common/BaseMeta";
import CurrencyToggle from "./common/CurrencyToggle";
import TermsEditor from "./common/TermsEditor";
import DocSendPanel from "./common/DocSendPanel";
import { docFileName, filenameFromDisposition } from "@/lib/download";
import RecordStrip from "./common/RecordStrip";
import DetailTabBar, { DetailTab } from "./common/DetailTabBar";
import { ProjectProformaInvoice } from "./screens/DocumentsScreen";
import { useEditGate, useViewMode } from "@/lib/viewMode";
import SourceFilesList from "./common/SourceFilesList";
import FreightPanel from "./screens/FreightPanel";
import DriveSaveButton from "./common/DriveSaveButton";
import { promptDriveSave, type DriveSaveRequest } from "@/lib/driveSave";
import { withDefaultTerms, TERM_TEXT_KEYS, NO_WARRANTY } from "@/lib/terms";
import { sortByDocNo } from "@/lib/sort";
import DiscountSummary from "./common/DiscountSummary";
import {
  amountInputValue,
  roundTo,
  convertCurrency,
  DeleteSelectedButton,
  deleteSelectedRows,
  DualCurrencyAmount,
  dualCurrencyText,
  fxRateText,
  moneyText,
  useItemGridKeys,
  CopyRowsButton,
  ItemGridHint,
  ItemSelectCell,
  ItemSelectHeaderCell,
  insertOptionRow,
  insertRowBelowSelection,
  OptionTitleRow,
  itemRowClass,
  parseAmountInput,
  roundUp,
  StageTotal,
  USD_KRW_RATE,
  useRowSelection,
  canConvert,
  withCross,
  usdKrwOf,
  type Fx,
  MoveRowsButtons,
} from "./common/itemTable";
import FxRateControl, { FxMode } from "./common/FxRateControl";
import { useItemGrid, ItemTh, ItemGridStyle, ItemColsButton, igSpan, type ItemCol } from "./common/itemGrid";
import { OPTION_ROW_KIND, isOptionRow, countedItems, hasOptions, optionPlan, applyLineAlts, lineGroups, isChargeRow, CHARGE_RE } from "../lib/quoteOptions";
import CategoryCell from "./common/CategoryCell";
import { useMakerOptions } from "./common/MakerCell";
import QuotationPreview from "./QuotationPreview";

/** 현재 시각 "YYYY-MM-DDTHH:MM" (datetime-local 기본값). */
function nowLocalDt(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(
    d.getMinutes()
  )}`;
}

// datetime-local 입력은 "YYYY-MM-DDTHH:mm" 형식만 표시한다.
// 옛 데이터처럼 날짜만("YYYY-MM-DD") 들어오면 자정 시각을 붙여 편집 가능하게 만든다.
function toLocalDt(v?: string): string {
  const s = (v || "").trim();
  if (!s) return "";
  if (s.length === 10) return `${s}T00:00`;
  return s.slice(0, 16);
}

// ── 견적 유효기간 ────────────────────────────────────────────────────────────
// 견적서는 "Sent at 으로부터 N일" 로 정하고 만료일을 함께 적는다. 실무에선 30일이
// 기본이라 신규 견적은 30일로 시드하고, 일수와 날짜 중 아무 쪽이나 고쳐도 다른 쪽이
// 따라오게 한다(상호 동기화). 저장 값은 지금처럼 날짜(valid_until) 하나뿐이다.
const DEFAULT_VALID_DAYS = 30;

/** "YYYY-MM-DDTHH:MM" / "YYYY-MM-DD" 에서 날짜부만. 비면 오늘. */
function dateOnly(v?: string): string {
  const s = (v || "").trim();
  if (s.length >= 10) return s.slice(0, 10);
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 날짜 문자열 + n일. 서머타임 영향이 없도록 UTC 달력으로 계산한다. */
function addDaysToDate(date: string, n: number): string {
  const [y, m, d] = dateOnly(date).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  const p = (x: number) => String(x).padStart(2, "0");
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

/** Auto-fill 로 읽은 견적서의 유효기간 → Valid until. 날짜가 적혀 있으면 그대로,
 *  일수만 있으면(“Validity: 15”) 받은 날부터 센다. 없으면 null. */
function parsedValidUntil(r: VendorQuoteParseResult, receivedAt: string): string | null {
  const vu = (r.valid_until || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(vu)) return vu;
  const n = Number(r.validity_days);
  return r.validity_days != null && Number.isFinite(n) && n > 0 ? addDaysToDate(receivedAt, Math.round(n)) : null;
}

/** 고객 견적서 한 장을 드라이브에 저장하는 창의 내용 — 파일은 서버의 저장본으로 만든다. */
function quotationDriveRequest(
  q: { id: number; rfqId: number; no: string; vessel?: string | null }, note = ""
): DriveSaveRequest {
  const file = (format: "pdf" | "xlsx", on: boolean) => ({
    name: docFileName(q.no || "Quotation", q.vessel, format),
    on,
    get: async () => {
      const url = format === "xlsx" ? quotationXlsxUrl(q.id, "quotation") : quotationPdfUrl(q.id, "quotation");
      const res = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) throw new Error("The quotation file could not be created.");
      return res.blob();
    },
  });
  return {
    rfqId: q.rfqId,
    ref: `qtn:${q.id}`,
    title: `Save ${q.no || "this quotation"} to Google Drive?`,
    files: [file("pdf", true), file("xlsx", true)],
    note,
  };
}

/** 받은 견적을 드라이브에 저장하는 창의 내용 — 벤더가 보낸 원본 파일을 올린다.
 *  Auto-fill 에 넣은 파일은 이미 들고 있으므로 함께 담고, 없으면 창에서 고른다. */
function vendorQuoteDriveRequest(
  q: { id: number; rfqId: number; no: string; vendor: string }, files: File[], onSaved?: () => void
): DriveSaveRequest {
  // 캡쳐 붙여넣기는 이름이 모두 image.png 라 무엇인지 알 수 없다 — 견적번호로 바꿔 담는다.
  const named = files.map((f, i) => {
    const m = f.name.match(/^image\.(png|jpe?g|webp)$/i);
    if (f.name && !m) return f;
    const base = (q.no || `${q.vendor} quote`).replace(/[\\/:*?"<>|]+/g, "-");
    return new File([f], `${base} capture${i ? ` ${i + 1}` : ""}.${m?.[1] || "png"}`, { type: f.type });
  });
  return {
    rfqId: q.rfqId,
    ref: `vq:${q.id}`,
    title: `Save ${q.vendor || "vendor"} quote to Google Drive?`,
    files: [],
    attach: named,
    allowAttach: true,
    onSaved,
  };
}

/** Auto-fill 로 읽은 거래조건을 지금 Terms 에 얹는다 — 견적서에 적힌 칸만 덮고(기본값보다
 *  견적서가 맞다), Remarks 는 이미 적은 줄 뒤에 겹치지 않게 덧붙인다. */
function mergeParsedTerms(t: QuotationTerms, r: VendorQuoteParseResult): QuotationTerms {
  const out: QuotationTerms = { ...t };
  for (const k of ["incoterms", "delivery_place", "payment_terms", "packing", "warranty"] as const) {
    const v = (r[k] || "").trim();
    if (v) out[k] = v;
  }
  const add = (r.remarks || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (add.length) {
    const cur = (t.remarks || "").split("\n").map((l) => l.trim()).filter(Boolean);
    out.remarks = [...cur, ...add.filter((l) => !cur.includes(l))].join("\n");
  }
  return out;
}

/** from → to 사이의 일수(음수 가능). 형식이 이상하면 null. */
function daysBetweenDates(from: string, to: string): number | null {
  const a = dateOnly(from);
  const b = (to || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** 신규 문서의 기본 유효기간(발송일 + 30일). */
/** 고른 벤더 견적들의 유효기간 중 가장 이른 날("YYYY-MM-DD"). 적힌 게 없으면 "". */
function earliestValidUntil(quotes: { valid_until?: string }[]): string {
  const ds = quotes.map((q) => (q.valid_until || "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return ds[0] || "";
}

function defaultValidUntil(sentAt: string): string {
  return addDaysToDate(sentAt, DEFAULT_VALID_DAYS);
}

/** Valid until 입력 — [N]일 + 만료일 두 칸이 서로를 갱신한다.
 *  기준일은 우리 견적이면 발송일(Sent at), 받은 공급사 견적이면 수신일(Quote received at). */
function ValidUntilField({
  sentAt,
  value,
  onChange,
  unitLabel = "days from Sent at",
}: {
  sentAt: string;          // 기준일. 날짜부만 사용한다.
  value: string;           // "YYYY-MM-DD" (빈 값 허용 = 기한 없음)
  onChange: (v: string) => void;
  unitLabel?: string;
}) {
  const base = dateOnly(sentAt);
  const [days, setDays] = useState<string>(() => {
    const d = daysBetweenDates(base, value);
    return d === null ? "" : String(d);
  });
  // 상호 동기화: 날짜가 밖에서(또는 date 입력으로) 바뀌면 일수를 다시 계산하고,
  // 기준일(Sent at)만 움직였으면 일수를 유지한 채 만료일을 같이 민다.
  const prev = useRef({ base, value });
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const baseMoved = prev.current.base !== base;
    const valueMoved = prev.current.value !== value;
    prev.current = { base, value };
    if (baseMoved && !valueMoved) {
      const n = Number(days);
      if (days !== "" && Number.isFinite(n)) onChangeRef.current(addDaysToDate(base, n));
      return;
    }
    if (valueMoved) {
      const d = daysBetweenDates(base, value);
      setDays(d === null ? "" : String(d));
    }
  }, [base, value, days]);

  function onDays(text: string) {
    setDays(text);
    if (text.trim() === "") {
      onChange("");
      return;
    }
    const n = Number(text);
    if (Number.isFinite(n)) onChange(addDaysToDate(base, n));
  }

  return (
    <div className="form-field">
      <label>Valid until</label>
      <div className="valid-until-row">
        <input
          className="vu-days"
          type="number"
          min={0}
          value={days}
          onChange={(e) => onDays(e.target.value)}
          aria-label={`Valid for (${unitLabel})`}
        />
        <span className="vu-unit">{unitLabel}</span>
        <input
          className="vu-date"
          type="date"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label="Valid until (date)"
        />
      </div>
    </div>
  );
}

// 원본 rfq_quotation.py 하단의 작업 segmented control(4탭)을 복원.
const TABS = [
  { key: "new", label: "1. RFQ Received" },
  { key: "vrfq", label: "2. RFQ Sent" },
  { key: "vquote", label: "3. Quote Received" },
  { key: "cquote", label: "4. Quote Sent" },
];

function money(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function RfqActionTabs({
  rfqId,
  rows,
  onSelect,
  onChanged,
  initialTab,
  focusVrfqId,
  embedded,
}: {
  rfqId: number | null;
  rows: RfqRow[];
  onSelect: (id: number | null) => void;
  onChanged: () => void;
  initialTab?: string | null;
  // focusVrfqId: 2단계(vrfq) 진입 시 바로 선택할 벤더 RFQ id — 개요의 "RFQ Sent" 로그에서 지정.
  focusVrfqId?: number | null;
  // embedded: 프로젝트 워크스페이스 내부. 내부 탭바·전역 목록·생성 없이 이 프로젝트(rfqId)의
  // 단건 상세를 인라인으로 표시. 단계(new/vrfq/vquote/cquote)는 initialTab이 결정.
  embedded?: boolean;
}) {
  const validTab = TABS.some((t) => t.key === initialTab) ? (initialTab as string) : "new";
  const [tab, setTab] = useState(validTab);
  const [vendors, setVendors] = useState<VendorOption[]>([]);

  // 딥링크(URL ?tab=&rfq=)로 특정 단계에 직접 들어온 경우에만 1회 자동으로 해당
  // 레코드를 연다. 마운트 시점의 값만 사용하므로, 사용자가 단순히 탭을 전환할 때는
  // (목록 컴포넌트가 remount 되어도) 자동으로 열리지 않는다.
  const [autoOpen, setAutoOpen] = useState<{ tab: string; id: number } | null>(
    rfqId ? { tab: validTab, id: rfqId } : null
  );
  const consumeAutoOpen = useCallback(() => setAutoOpen(null), []);
  const autoFor = (key: string) =>
    autoOpen && autoOpen.tab === key ? autoOpen.id : null;

  // 진행현황 단계 행에서 ?tab=... 으로 들어오면 해당 탭으로 전환.
  useEffect(() => {
    if (initialTab && TABS.some((t) => t.key === initialTab)) setTab(initialTab);
  }, [initialTab]);

  const reloadVendors = useCallback(() => {
    fetchVendors().then(setVendors).catch(() => undefined);
  }, []);
  useEffect(() => {
    fetchVendors().then(setVendors).catch(() => setVendors([]));
  }, []);
  // 메이커에 직접 보내면 그 순간 거래선 명부에 한 줄이 새로 선다 — 처음 받아 둔 목록에는
  // 그 줄이 없어, 다시 받지 않으면 방금 보낸 RFQ 의 Vendor 칸이 빈칸으로 보인다.
  // 로고도 같은 까닭이다 — 이름→로고 캐시에 새 줄이 없으면 칩·표 머리에 로고가 안 나온다.
  const onVrfqChanged = useCallback(() => {
    reloadVendors();
    invalidateVendorLogos();
    onChanged();
  }, [reloadVendors, onChanged]);

  // 프로젝트 워크스페이스: 내부 탭바 없이 이 프로젝트(rfqId)의 해당 단계 상세를 인라인으로.
  if (embedded) {
    const project = rows.find((p) => p.id === rfqId);
    return (
      <div className="action-tabs embedded">
        {tab === "new" && (
          <EmbeddedCustomerRfq rfqId={rfqId} onChanged={onChanged} />
        )}
        {tab === "vrfq" && (
          <EmbeddedVendorRfq rfqId={rfqId} project={project} vendors={vendors} focusId={focusVrfqId} onChanged={onVrfqChanged} />
        )}
        {tab === "vquote" && (
          <EmbeddedVendorQuote rfqId={rfqId} onChanged={onChanged} />
        )}
        {tab === "cquote" && (
          <EmbeddedCustomerQuote rfqId={rfqId} onChanged={onChanged} />
        )}
      </div>
    );
  }

  return (
    <div className="action-tabs">
      <div className="page-tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={tab === t.key ? "on" : ""}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "new" && (
        <CustomerRfqList
          rows={rows}
          autoOpenId={autoFor("new")}
          onAutoConsumed={consumeAutoOpen}
          onSelect={onSelect}
          onChanged={onChanged}
        />
      )}
      {tab === "vrfq" && (
        <VendorRfqList
          projects={rows}
          vendors={vendors}
          onChanged={onVrfqChanged}
          autoEditId={autoFor("vrfq")}
          onAutoConsumed={consumeAutoOpen}
        />
      )}
      {tab === "vquote" && (
        <VendorQuoteList
          projects={rows}
          onChanged={onChanged}
          autoEditId={autoFor("vquote")}
          onAutoConsumed={consumeAutoOpen}
        />
      )}
      {tab === "cquote" && (
        <CustomerQuoteList
          projects={rows}
          onChanged={onChanged}
          autoEditId={autoFor("cquote")}
          onAutoConsumed={consumeAutoOpen}
        />
      )}
    </div>
  );
}

// ── 프로젝트 워크스페이스 임베드 뷰(단건 인라인) ────────────────────────────────
// 각 단계에서 이 프로젝트의 레코드만 조회해 상세 편집 폼을 인라인으로 렌더한다.
// 여러 벤더가 있을 수 있는 vrfq/vquote는 컴팩트 선택기 + 인라인 상세.

/** 읽기모드에서 레코드가 여럿일 때 — 하나씩 골라 넘겨 보는 대신 전부 나란히 펼친다.
 *  벤더 견적 3건을 비교하려고 탭을 왕복하는 게 이 화면의 가장 잦은 헛수고였다.
 *  편집모드에선 쓰지 않는다(같은 폼이 여러 벌 열려 있으면 어느 걸 저장하는지 흐려진다). */
function useCompare(count: number) {
  const { mode } = useViewMode();
  const [on, setOn] = useState(false);
  const canCompare = mode === "read" && count > 1;
  useEffect(() => {
    if (!canCompare) setOn(false);
  }, [canCompare]);
  return { canCompare, comparing: canCompare && on, toggle: () => setOn((v) => !v) };
}

function CompareButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={"btn sm" + (on ? " primary" : "")}
      onClick={onToggle}
      title="Lay every record out side by side instead of one at a time"
    >
      ⊞ Side by side
    </button>
  );
}

function EmptyStage({ text }: { text: string }) {
  return (
    <div className="project-work-panel">
      <div className="project-work-empty">{text}</div>
    </div>
  );
}

// 레코드 선택 탭(벤더 RFQ·견적·발주 등). 여러 개면 칩으로 고른다 — 개수가 늘면
// RecordStrip 이 한 줄을 유지한 채 가로로 스크롤한다.
function RecordPicker<T extends { id: number }>({
  rows,
  selectedId,
  label,
  rowClass,
  onSelect,
}: {
  rows: T[];
  selectedId: number;
  label: (r: T) => React.ReactNode;
  // 레코드별 상태를 칩에도 실어 보낸다(예: 견적 불가 벤더는 취소선).
  rowClass?: (r: T) => string;
  onSelect: (id: number) => void;
}) {
  if (rows.length <= 1) return null;
  return (
    <RecordStrip activeKey={selectedId}>
      {rows.map((r) => (
        <button
          key={r.id}
          type="button"
          className={[r.id === selectedId ? "on" : "", rowClass?.(r) || ""].filter(Boolean).join(" ")}
          onClick={() => onSelect(r.id)}
        >
          {label(r)}
        </button>
      ))}
    </RecordStrip>
  );
}

// 1. Customer RFQ — 프로젝트 자체 레코드이므로 rfqId로 상세 폼을 바로 로드.
function EmbeddedCustomerRfq({ rfqId, onChanged }: { rfqId: number | null; onChanged: () => void }) {
  if (!rfqId) return <EmptyStage text="No Customer RFQ for this project." />;
  return (
    <div className="embedded-detail">
      <NewRfqForm
        autoLoadId={rfqId}
        embedded
        onCreated={onChanged}
        onCancel={() => undefined}
        onDeleted={onChanged}
      />
    </div>
  );
}

// 등록 폼 상단 바(뒤로 가기) — 레코드가 있는데 신규 추가로 진입한 경우.
function EmbeddedAddBar({ label, onBack }: { label: string; onBack?: () => void }) {
  return (
    <div className="embedded-add-head">
      {onBack ? (
        <button type="button" className="btn" onClick={onBack}>
          ← Back
        </button>
      ) : null}
      <span className="form-section-title" style={{ margin: 0 }}>{label}</span>
    </div>
  );
}

// 2. Vendor RFQ — 멀티벤더. 없으면(또는 +New) 등록 폼, 있으면 선택 + 인라인 상세.
function EmbeddedVendorRfq({
  rfqId,
  project,
  vendors,
  focusId,
  onChanged,
}: {
  rfqId: number | null;
  project?: RfqRow;
  vendors: VendorOption[];
  // 개요의 특정 "RFQ Sent" 로그(또는 딥링크)에서 지정한 벤더 RFQ id — 로드되면 그 레코드를 선택.
  focusId?: number | null;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<VrfqRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selId, setSelId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [declining, setDeclining] = useState(false);   // '견적 불가' 통보 일시·사유 입력창
  // 소싱 보드 — 이 딜의 품목 줄이 어디까지 나갔는지.
  // null = 아직 사용자가 정한 적 없음(아래에서 딜을 보고 정한다). true/false = 사용자가 정했다.
  const [board, setBoard] = useState<boolean | null>(null);
  // 보드에서 고른 줄 — 발신 폼이 이 줄만 싣고 열린다.
  const [seedLids, setSeedLids] = useState<string[] | null>(null);
  // 보드를 다시 읽을 구실 — 발신·삭제 뒤에 올린다.
  const [boardSeq, setBoardSeq] = useState(0);
  const load = useCallback(() => {
    fetchVrfqOverview()
      .then((d) => setRows(d.rows))
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  // 이 딜의 품목이 몇 줄인지 — 보드를 처음부터 펴 둘지 정하는 근거.
  // 두세 줄짜리 딜은 한 곳에 통째로 묻는 것이 보통이라 표가 자리만 차지한다.
  const [lineCount, setLineCount] = useState(0);
  useEffect(() => {
    if (!rfqId) return;
    let alive = true;
    fetchRfqDetail(rfqId)
      .then((d) => { if (alive) setLineCount((d.items || []).filter((it) => !isOptionRow(it)).length); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [rfqId]);
  // focusId 가 이 프로젝트의 벤더 RFQ 중 하나면 그 레코드를 선택한다(개요 로그 클릭 진입).
  useEffect(() => {
    if (focusId && rows.some((r) => r.id === focusId && r.rfq_id === rfqId)) setSelId(focusId);
  }, [focusId, rows, rfqId]);
  // 복수 Vendor RFQ는 K-Maris RFQ 번호 오름차순(숫자 빠른 순)으로 좌→우 배치.
  const mine = sortByDocNo(rows.filter((r) => r.rfq_id === rfqId), (r) => r.kmaris_rfq_no, (r) => r.id);
  // 보낸 곳 중 답이 온 곳 — 견적이 걸린 RFQ 는 이름 뒤에 체크(✓), 못 준다고 한 곳은
  // 취소선. 목록 표의 Vendor 칸과 같은 표시를 쓴다(deal.VendorState).
  const vstate = (r: VrfqRow): VendorState =>
    r.quote_count > 0 ? "quoted" : r.status === "견적 불가" ? "declined" : "plain";
  const cmp = useCompare(mine.length);
  // 품목이 여럿인 딜에서는 펴 둔 채로 시작한다 — 그 딜에서는 "어느 줄이 어디로 가나"가
  // 곧 이 단계의 질문이라, 버튼을 찾아 누르게 하면 질문이 화면에서 사라진다.
  const boardOn = board ?? lineCount > 3;
  // 보드에서 줄을 골라 "→ Ask a vendor" 를 누르면 그 줄만 실은 발신 폼으로 넘어간다.
  // 이미 발신 폼에 있으면 폼은 그대로 두고 실린 줄만 바꾼다.
  const askFor = (lids: string[]) => {
    setSeedLids(lids);
    setBoard(false);
    setAdding(true);
  };
  if (!loaded) return <div className="state">Loading details…</div>;

  if (adding || mine.length === 0) {
    return (
      <div className="embedded-detail">
        <div className="embedded-add-head">
          {mine.length ? (
            <button type="button" className="btn" onClick={() => { setAdding(false); setSeedLids(null); }}>← Back</button>
          ) : null}
          {/* 첫 벤더에게 보내는 순간이야말로 "열일곱 줄 중 어느 걸 이 곳에 물을까"를
              정하는 자리다. 여태 이 버튼이 여기 없어서, 정작 필요한 때에 표가 없었다. */}
          <button
            type="button"
            className={"btn sm" + (boardOn ? " primary" : "")}
            onClick={() => setBoard(!boardOn)}
            title="Pick which item lines go to this vendor — and see which ones have not gone anywhere yet"
          >
            ⊞ Lines
          </button>
          {seedLids?.length ? (
            <span className="embedded-add-note">
              {seedLids.length} line(s) picked — “Load customer RFQ” brings back all of them.
            </span>
          ) : null}
        </div>
        {boardOn ? (
          <LineBoard
            rfqId={rfqId ?? 0}
            mode="coverage"
            reloadKey={boardSeq}
            onSendSelected={askFor}
            sendLabel="↓ Put these on the RFQ"
            onChanged={onChanged}
          />
        ) : null}
        <VendorRfqAction
          rfqId={rfqId ?? 0}
          vendors={vendors}
          kmarisNo={project?.crfq_no ?? ""}
          seedLids={seedLids}
          onDone={() => {
            setAdding(false);
            setSeedLids(null);
            setBoardSeq((n) => n + 1);
            load();
            onChanged();
          }}
        />
      </div>
    );
  }
  const selected = mine.find((r) => r.id === selId) ?? latestRoundRow(mine);
  return (
    <div className="embedded-record-wrap">
      <div className="embedded-record-bar pane-row">
        <div className="vrfq-head-left">
          {mine.length > 1 ? (
            <RecordPicker
              rows={mine}
              selectedId={selected.id}
              label={(r) => (
                <>
                  {r.vendor ? <VendorName entries={[{ name: r.vendor, state: vstate(r) }]} /> : `RFQ ${r.id}`}
                  <RoundTag round={r.round} current={r.rfq_round} />
                </>
              )}
              rowClass={(r) => (r.status === "견적 불가" ? "vendor-out-chip" : "")}
              onSelect={setSelId}
            />
          ) : (
            <span className="embedded-record-current">
              {/* 이름을 누르면 그 거래선의 회사 정보 창이 팝업으로 — Partners 까지 가지 않게. */}
              {selected.vendor ? (
                <a
                  href={partnerPopupHref("vendors", selected.vendor)}
                  className="partner-open-link"
                  title={`${selected.vendor} — open company info`}
                  onClick={(e) => { e.preventDefault(); openPartnerPopup("vendors", selected.vendor || ""); }}
                >
                  <VendorName entries={[{ name: selected.vendor, state: vstate(selected) }]} />
                </a>
              ) : (
                <VendorName entries={[{ name: "", state: vstate(selected) }]} />
              )}
              <RoundTag round={selected.round} current={selected.rfq_round} />
            </span>
          )}
          {/* 배지는 선택된 Vendor RFQ 고유 번호(001·002…). 프로젝트 공통 번호가 아님. */}
          <b className="rec-doc-no">{selected.kmaris_rfq_no || project?.vrfq_kmaris_no || ""}</b>
        </div>
        <div className="vrfq-head-right">
          {/* 견적 불가 통보 표시 — 프로젝트 Vendor 필드에서 이 벤더를 취소선(제외) 처리한다.
              견적이 이미 수신된(quote_count>0) 벤더는 표시가 무의미하므로 숨긴다. */}
          {selected.quote_count === 0 ? (
            <button
              type="button"
              className={`btn sm${selected.status === "견적 불가" ? " primary" : ""}`}
              title={selected.status === "견적 불가"
                ? "See or edit the no-quote reason — or unmark it"
                : "Mark this vendor as declined to quote (struck through in the project Vendor field)"}
              // 이미 표시된 건도 창을 연다 — 누르자마자 풀리면 사유를 보러 온 손짓이 표시를
              // 지우고, 다시 표시하면 3단계 기록에 같은 줄이 또 쌓였다.
              onClick={() => setDeclining(true)}
            >
              {selected.status === "견적 불가" ? "No quote ✓" : "No quote"}
            </button>
          ) : null}
          {/* 벤더가 둘 이상이면 "어느 줄이 어디로 갔나"가 곧 이 단계의 질문이 된다. */}
          <button
            type="button"
            className={"btn sm" + (boardOn ? " primary" : "")}
            onClick={() => setBoard(!boardOn)}
            title="Which item lines went to which vendor — and which have not gone anywhere yet"
          >
            ⊞ Lines
          </button>
          {cmp.canCompare ? <CompareButton on={cmp.comparing} onToggle={cmp.toggle} /> : null}
          <button type="button" className="btn primary sm" onClick={() => { setSeedLids(null); setAdding(true); }}>+ Send another</button>
        </div>
      </div>
      <RoundTodo rows={mine} text="not sent to any vendor yet. Press “+ Send another”." />
      {boardOn ? (
        <LineBoard
          rfqId={rfqId ?? 0}
          mode="coverage"
          reloadKey={boardSeq}
          onSendSelected={askFor}
          onChanged={onChanged}
        />
      ) : null}
      {cmp.comparing ? (
        <div className="vm-compare">
          {mine.map((v) => (
            <div className="vm-compare-col" key={v.id}>
              <div className="vm-compare-head">
                <VendorName entries={[{ name: v.vendor || "", state: vstate(v) }]} />
                <b className="rec-doc-no">{v.kmaris_rfq_no || ""}</b>
              </div>
              <VendorRfqDetailModal
                id={v.id}
                vendors={vendors}
                onClose={() => { load(); onChanged(); }}
                onChanged={() => { load(); onChanged(); }}
                inline
              />
            </div>
          ))}
        </div>
      ) : (
        <VendorRfqDetailModal
          id={selected.id}
          vendors={vendors}
          onClose={() => { load(); onChanged(); }}
          onChanged={() => { load(); onChanged(); }}
          inline
        />
      )}
      {declining ? (
        <NoQuoteDialog
          vendor={selected.vendor || ""}
          vrfqId={selected.status === "견적 불가" ? selected.id : null}
          onCancel={() => setDeclining(false)}
          onConfirm={async (datetime, reason) => {
            if (selected.status === "견적 불가") {
              await updateVendorRfqDecline(selected.id, { datetime, reason });
            } else {
              await toggleVendorRfqDecline(selected.id, { datetime, reason });
            }
            setDeclining(false);
            load();
            onChanged();
          }}
          onUnmark={async () => {
            await toggleVendorRfqDecline(selected.id);
            setDeclining(false);
            load();
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

// '견적 불가(No quote)' 통보 — 일시·사유를 받아 활동로그(3단계)에 자동 기록한다.
// 이미 표시된 건(vrfqId)이면 그 기록을 불러와 보여 주고, 고치거나 표시를 풀 수 있다.
function NoQuoteDialog({
  vendor,
  vrfqId,
  onConfirm,
  onCancel,
  onUnmark,
}: {
  vendor: string;
  /** 이미 견적 불가로 표시된 Vendor RFQ — 주면 저장된 일시·사유를 불러온다. */
  vrfqId: number | null;
  onConfirm: (datetime: string, reason: string) => void | Promise<void>;
  onCancel: () => void;
  onUnmark: () => void | Promise<void>;
}) {
  const marked = vrfqId !== null;
  const [datetime, setDatetime] = useState(() => nowLocalInput());
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(marked);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (vrfqId === null) return;
    let alive = true;
    fetchVendorRfqDecline(vrfqId)
      .then((d) => {
        if (!alive) return;
        if (d.datetime) setDatetime(d.datetime.slice(0, 16));
        setReason(d.reason || "");
      })
      .catch(() => undefined)
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [vrfqId]);
  async function run(fn: () => void | Promise<void>) {
    setBusy(true);
    setErr("");
    try { await fn(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Save failed"); }
    finally { setBusy(false); }
  }
  const confirm = () => run(() => onConfirm(datetime, reason.trim()));
  return (
    <Modal title={`No quote — ${vendor || "Vendor"}`} onClose={onCancel} form>
      <div className="form-field">
        <label>Notified at</label>
        <input
          type="datetime-local"
          value={datetime}
          onChange={(e) => setDatetime(e.target.value)}
        />
      </div>
      <div className="form-field">
        <label>Reason</label>
        <textarea
          rows={3}
          value={reason}
          placeholder={loading ? "Loading…" : "e.g. Out of stock / Discontinued / Not our product line"}
          onChange={(e) => setReason(e.target.value)}
          disabled={loading}
          autoFocus
        />
      </div>
      {marked ? (
        <span className="hint-inline">
          Saved in the stage 3 activity log — saving here edits that entry instead of adding a new one.
        </span>
      ) : null}
      <div className="form-actions stage-actions">
        <button type="button" className="btn primary" disabled={busy || loading} onClick={confirm}>
          {busy ? "…" : marked ? "Save" : "Mark no quote"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>{marked ? "Close" : "Cancel"}</button>
        {/* 표시 풀기는 이 창 안에서만 — 버튼 하나로 바로 풀리던 것이 사고의 원인이었다. */}
        {marked ? (
          <button type="button" className="btn danger" disabled={busy || loading}
                  onClick={() => run(onUnmark)}
                  title="The vendor is quoting after all — remove the no-quote mark">
            Unmark no quote
          </button>
        ) : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </Modal>
  );
}

// 3. Vendor Quote — 멀티벤더. 등록 폼(이 프로젝트의 Vendor RFQ에서 선택) 또는 인라인 상세.
function EmbeddedVendorQuote({ rfqId, onChanged }: { rfqId: number | null; onChanged: () => void }) {
  const [rows, setRows] = useState<VendorQuoteOverviewRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selId, setSelId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [vendorRfqs, setVendorRfqs] = useState<RfqDetailT["vendor_rfqs"]>([]);
  // 채택 매트릭스 — 줄마다 어느 벤더 견적에서 살지 고른다.
  // null = 사용자가 아직 정한 적 없음. 견적이 둘 이상이면 그때가 이 화면의 본디
  // 질문("어디서 살까")이라 펴 둔 채로 시작한다.
  const [board, setBoard] = useState<boolean | null>(null);
  const [boardSeq, setBoardSeq] = useState(0);
  const load = useCallback(() => {
    fetchVendorQuoteOverview()
      .then((d) => setRows(d.rows))
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!rfqId) return;
    fetchRfqDetail(rfqId).then((d) => setVendorRfqs(d.vendor_rfqs)).catch(() => setVendorRfqs([]));
  }, [rfqId]);
  // 복수 Vendor Quote는 벤더 견적번호 오름차순(숫자 빠른 순)으로 좌→우 배치.
  const mine = sortByDocNo(rows.filter((r) => r.rfq_id === rfqId), (r) => r.vendor_quote_no, (r) => r.id);
  const cmp = useCompare(mine.length);
  const boardOn = board ?? mine.length > 1;
  if (!loaded) return <div className="state">Loading details…</div>;

  if (adding || mine.length === 0) {
    if (vendorRfqs.length === 0)
      return <EmptyStage text="Send a Vendor RFQ first (stage 2) — a quote is registered against a sent RFQ." />;
    return (
      <div className="embedded-detail">
        <EmbeddedAddBar label="Register a Vendor quote" onBack={mine.length ? () => setAdding(false) : undefined} />
        <VendorQuoteAction
          rfqId={rfqId ?? 0}
          vendorRfqs={vendorRfqs}
          onDone={() => { setAdding(false); setBoardSeq((n) => n + 1); load(); onChanged(); }}
        />
      </div>
    );
  }
  const selected = mine.find((r) => r.id === selId) ?? latestRoundRow(mine);
  return (
    <div className="embedded-record-wrap">
      <div className="embedded-record-bar pane-row">
        {mine.length > 1 ? (
          <RecordPicker
            rows={mine}
            selectedId={selected.id}
            label={(r) => (
              <span className="rec-tab-label">
                {r.vendor ? <VendorName name={r.vendor} /> : `Quote ${r.id}`}
                {r.vendor_quote_no ? <span className="rec-quote-no">{r.vendor_quote_no}</span> : null}
                <RoundTag round={r.round} current={r.rfq_round} />
              </span>
            )}
            onSelect={setSelId}
          />
        ) : (
          <span className="embedded-record-current">
            <VendorName name={selected.vendor || ""} />
            <b className="rec-doc-no">{selected.vendor_quote_no || ""}</b>
            <RoundTag round={selected.round} current={selected.rfq_round} />
          </span>
        )}
        <button
          type="button"
          className={"btn sm" + (boardOn ? " primary" : "")}
          onClick={() => setBoard(!boardOn)}
          title="Compare every quote line by line and pick where to buy each one"
        >
          ⊞ Compare &amp; award
        </button>
        {cmp.canCompare ? <CompareButton on={cmp.comparing} onToggle={cmp.toggle} /> : null}
        <button type="button" className="btn primary sm" onClick={() => setAdding(true)}>+ Register another</button>
      </div>
      <RoundTodo rows={mine} text="no vendor quotation received yet." />
      {boardOn ? (
        <LineBoard
          rfqId={rfqId ?? 0}
          mode="award"
          reloadKey={boardSeq}
          onChanged={onChanged}
        />
      ) : null}
      {cmp.comparing ? (
        <div className="vm-compare">
          {mine.map((q) => (
            <div className="vm-compare-col" key={q.id}>
              <div className="vm-compare-head">
                <VendorName name={q.vendor || ""} />
                <b className="rec-doc-no">{q.vendor_quote_no || ""}</b>
              </div>
              <VendorQuoteDetailModal id={q.id} onClose={() => { load(); onChanged(); }} onChanged={() => { load(); onChanged(); }} inline />
            </div>
          ))}
        </div>
      ) : (
        <VendorQuoteDetailModal id={selected.id} onClose={() => { load(); onChanged(); }} onChanged={() => { load(); onChanged(); }} inline />
      )}
    </div>
  );
}

// 4. Customer Quote — 대개 1건. 없으면 등록 폼, 있으면 인라인 상세.
function EmbeddedCustomerQuote({ rfqId, onChanged }: { rfqId: number | null; onChanged: () => void }) {
  const [rows, setRows] = useState<QtnRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selId, setSelId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  // Cancel(첫 견적) 시 폼을 초기화하려고 remount 하기 위한 key.
  const [formSeq, setFormSeq] = useState(0);
  // 견적 줄 원장 — 칩마다 "Partial 4/14" 같은 꼬리표. loadSeq 가 바뀌면 원장도 다시 읽는다.
  const [ledger, setLedger] = useState<QuoteLedger | null>(null);
  const [loadSeq, setLoadSeq] = useState(0);
  const load = useCallback(() => {
    setLoadSeq((n) => n + 1);
    fetchQuotationOverview()
      .then((d) => setRows(d.rows))
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  // 복수 견적서는 견적번호 오름차순(숫자 빠른 순)으로 좌→우 배치.
  const mine = sortByDocNo(rows.filter((r) => r.rfq_id === rfqId), (r) => r.qtn_no, (r) => r.id);
  const cmp = useCompare(mine.length);
  if (!loaded) return <div className="state">Loading details…</div>;

  if (adding || mine.length === 0) {
    return (
      <div className="embedded-detail">
        <EmbeddedAddBar label="Create & send a Customer quotation" onBack={mine.length ? () => setAdding(false) : undefined} />
        <CustomerQuoteAction
          key={formSeq}
          rfqId={rfqId ?? 0}
          onDone={() => { setAdding(false); load(); onChanged(); }}
          onCancel={mine.length ? () => setAdding(false) : () => setFormSeq((s) => s + 1)}
        />
      </div>
    );
  }
  const selected = mine.find((r) => r.id === selId) ?? latestRoundRow(mine);
  return (
    <div className="embedded-record-wrap">
      <div className="embedded-record-bar pane-row">
        {mine.length > 1 ? (
          <RecordPicker
            rows={mine}
            selectedId={selected.id}
            label={(r) => {
              const lq = ledger?.quotes.find((x) => x.id === r.id);
              return (
                <>
                  {r.qtn_no || `Quote ${r.id}`}
                  <RoundTag round={r.round} current={r.rfq_round} />
                  {lq && lq.label !== "Open" && lq.label !== "Draft" ? <QuoteLedgerBadge q={lq} compact /> : null}
                </>
              );
            }}
            onSelect={setSelId}
          />
        ) : (
          <span className="embedded-record-current">
            <CustomerName name={selected.customer || ""} />
            <b className="rec-doc-no">{selected.qtn_no || ""}</b>
            <RoundTag round={selected.round} current={selected.rfq_round} />
            {(() => {
              const lq = ledger?.quotes.find((x) => x.id === selected.id);
              return lq && lq.label !== "Open" && lq.label !== "Draft" ? <QuoteLedgerBadge q={lq} compact /> : null;
            })()}
          </span>
        )}
        {cmp.canCompare ? <CompareButton on={cmp.comparing} onToggle={cmp.toggle} /> : null}
        {mine.length > 1 && rfqId ? <CombinedQuoteButton rfqId={rfqId} ids={mine.map((r) => r.id)} /> : null}
        <button type="button" className="btn primary sm" onClick={() => setAdding(true)}>+ New quotation</button>
      </div>
      <RoundTodo rows={mine} text="not quoted yet. Press “+ New quotation”." />
      {rfqId ? (
        <QuoteLinesPanel
          rfqId={rfqId}
          canEdit={!editBlockReason("rfq", selected.assignee_id)}
          refreshKey={loadSeq}
          onLedger={setLedger}
        />
      ) : null}
      {cmp.comparing ? (
        <div className="vm-compare">
          {mine.map((q) => (
            <div className="vm-compare-col" key={q.id}>
              <div className="vm-compare-head">
                <b className="rec-doc-no">{q.qtn_no || `Quote ${q.id}`}</b>
              </div>
              <CustomerQuoteDetailModal id={q.id} onClose={() => { load(); onChanged(); }} onChanged={() => { load(); onChanged(); }} inline />
            </div>
          ))}
        </div>
      ) : (
        <CustomerQuoteDetailModal id={selected.id} onClose={() => { load(); onChanged(); }} onChanged={() => { load(); onChanged(); }} inline />
      )}
    </div>
  );
}

/** 견적서가 여러 장인 딜 — 한 장으로 합친 확인용 통합본(PDF 미리보기·인쇄, Excel).
 *  빠뜨린 품목을 따로 재견적한 경우처럼, 고객이 받은 견적 전체를 한 표로 대조하려는 용도.
 *  같은 품목은 뒤 견적이 앞 견적을 갈음한다(서버 _combined_quotation_payload). */
function CombinedQuoteButton({ rfqId, ids }: { rfqId: number; ids: number[] }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function fetchBlob(format: "pdf" | "xlsx"): Promise<Blob> {
    const res = await fetch(combinedQuotationUrl(rfqId, format, ids), {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.detail || "통합본을 만들 수 없습니다.");
    }
    return res.blob();
  }
  async function open() {
    setBusy(true);
    setErr(null);
    try {
      const blob = await fetchBlob("pdf");
      if (url) URL.revokeObjectURL(url);
      setUrl(URL.createObjectURL(blob));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setBusy(false);
    }
  }
  async function download(format: "pdf" | "xlsx") {
    setBusy(true);
    setErr(null);
    try {
      const blob = await fetchBlob(format);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `Combined_Quotation.${format}`;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Download failed");
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (url) URL.revokeObjectURL(url);
    setUrl(null);
  }
  return (
    <>
      <button
        type="button"
        className="btn sm"
        onClick={open}
        disabled={busy}
        title="Merge every quotation of this deal into one document for review / print — a re-quoted item replaces the earlier line"
      >
        {busy && !url ? "Opening…" : "▤ Combined preview"}
      </button>
      {err && !url ? <span className="action-err">{err}</span> : null}
      {url ? (
        <QuotationPreview
          filename="Combined quotation (review copy)"
          pdfUrl={url}
          onClose={close}
          onDownloadPdf={() => download("pdf")}
          onDownloadXlsx={() => download("xlsx")}
          busy={busy}
          err={err}
        />
      ) : null}
    </>
  );
}

// 신규 등록 모달 상단의 '진행중인 프로젝트(RFQ)' 선택기 — 2~4번 탭 등록 폼에서 사용.
// 선택한 프로젝트(RFQ)의 기본 정보 — Active project 드롭다운과 입력 폼 사이에 표시.
function RfqProjectInfo({ project }: { project?: RfqRow }) {
  if (!project) return null;
  return (
    <dl className="intl-meta" style={{ margin: "12px 0" }}>
      <div><dt>First RFQ received</dt><dd>{project.crfq_at || "—"}</dd></div>
      <div><dt>Customer</dt><dd>{project.customer || "—"}</dd></div>
      <div><dt>Work type</dt><dd>{tr(project.work_type)}</dd></div>
      <div><dt>Vessel</dt><dd>{project.vessel || "—"}</dd></div>
      <div><dt>Project title</dt><dd>{project.project_title || "—"}</dd></div>
      <div><dt>Items</dt><dd>{project.item_count}</dd></div>
      <div><dt>Current stage</dt><dd>{project.status || "—"}</dd></div>
      <div><dt>Vendor</dt><dd>{project.vrfq_vendors || "—"}</dd></div>
    </dl>
  );
}

function ProjectPicker({
  projects,
  rfqId,
  onSelect,
}: {
  projects: RfqRow[];
  rfqId: number | null;
  onSelect: (id: number | null) => void;
}) {
  return <ProjectSelect rows={projects} rfqId={rfqId} onSelect={onSelect} />;
}

// ── 1. Customer RFQ 수신 ────────────────────────────────────────────────────
function CustomerRfqList({
  rows,
  autoOpenId,
  onAutoConsumed,
  onSelect,
  onChanged,
}: {
  rows: RfqRow[];
  autoOpenId: number | null;
  onAutoConsumed: () => void;
  onSelect: (id: number | null) => void;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);

  // 딥링크 도착 시 1회만 상세를 연다(탭 전환으로 인한 재오픈 방지).
  useEffect(() => {
    if (!autoOpenId) return;
    setDetailId(autoOpenId);
    onAutoConsumed();
  }, [autoOpenId, onAutoConsumed]);

  const columns: ColumnDef<RfqRow>[] = [
    projectNoColumn<RfqRow>({ projectNo: (r) => r.project_no, firstRfqAt: (r) => r.first_rfq_at }),
    ...identityColumns<RfqRow>({
      customer: (r) => r.customer,
      projectTitle: (r) => r.project_title,
      contactPerson: (r) => r.contact_person || "",
      vessel: (r) => (r.vessel && r.vessel !== "—" ? r.vessel : ""),
      workType: (r) => r.work_type,
      pic: (r) => r.assignee || "",
    }),
    {
      key: "customer_rfq_no",
      label: "Customer RFQ No.",
      text: (r) => r.customer_rfq_no || "",
      render: (r) => r.customer_rfq_no || <span className="dash">—</span>,
    },
    {
      key: "item_count",
      label: "Items",
      numeric: true,
      text: (r) => String(r.item_count),
      sortValue: (r) => r.item_count,
    },
    ...statusColumns<RfqRow>({ level: (r) => r.level || "", status: (r) => r.status || "" }),
  ];

  return (
    <>
      <FilterTable
        tableId="rfq-list"
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        onRowClick={(r) => setDetailId(r.id)}
        defaultSortKey="project_no"
        defaultSortDir="desc"
        empty="No RFQs registered."
        actions={
          can("rfq", "create") ? (
            <button className="btn primary" onClick={() => setAdding(true)}>
              + New
            </button>
          ) : null
        }
      />

      {adding ? (
        <Modal title="New Customer RFQ" onClose={() => setAdding(false)} wide>
          <NewRfqForm
            onCreated={() => {
              setAdding(false);
              onChanged();
            }}
            onCancel={() => setAdding(false)}
          />
        </Modal>
      ) : null}

      {detailId !== null ? (
        <Modal title="Customer RFQ details" onClose={() => setDetailId(null)} wide>
          <NewRfqForm
            autoLoadId={detailId}
            onCreated={() => {
              setDetailId(null);
              onSelect(null);
              onChanged();
            }}
            onCancel={() => {
              setDetailId(null);
              onSelect(null);
            }}
            onDeleted={() => {
              setDetailId(null);
              onSelect(null);
              onChanged();
            }}
          />
        </Modal>
      ) : null}
    </>
  );
}

// ── 2. Vendor RFQ 발신 ──────────────────────────────────────────────────────
function VendorRfqList({
  projects,
  vendors,
  onChanged,
  autoEditId,
  onAutoConsumed,
}: {
  projects: RfqRow[];
  vendors: VendorOption[];
  onChanged: () => void;
  autoEditId?: number | null;
  onAutoConsumed?: () => void;
}) {
  const [rows, setRows] = useState<VrfqRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [pickRfqId, setPickRfqId] = useState<number | null>(null);
  const [autoEdit, setAutoEdit] = useState(false);

  function load() {
    fetchVrfqOverview()
      .then((d) => setRows(d.rows))
      .catch((e) => setError(e instanceof Error ? e.message : "Error"));
  }
  useEffect(load, []);

  // 딥링크(Progress 단계 진입)로만 1회 자동 편집 오픈. 행이 로드된 뒤 처리.
  useEffect(() => {
    if (!autoEditId || rows.length === 0) return;
    const match = rows.find((r) => r.rfq_id === autoEditId);
    if (match) { setAutoEdit(true); setDetailId(match.id); }
    else { setPickRfqId(autoEditId); setAdding(true); }
    onAutoConsumed?.();
  }, [autoEditId, rows, onAutoConsumed]);

  const refresh = () => {
    load();
    onChanged();
  };

  const columns: ColumnDef<VrfqRow>[] = [
    projectNoColumn<VrfqRow>({ projectNo: (r) => r.project_no, firstRfqAt: (r) => r.first_rfq_at }),
    ...identityColumns<VrfqRow>({
      customer: (r) => r.customer,
      projectTitle: (r) => r.project_title || "",
      contactPerson: (r) => r.contact_person || "",
      vessel: (r) => r.vessel,
      workType: (r) => r.work_type,
      pic: (r) => r.assignee || "",
    }),
    { key: "customer_rfq_no", label: "Customer RFQ No.", text: (r) => r.customer_rfq_no || "" },
    { key: "vendor", label: "Vendor", text: (r) => r.vendor || "", filter: "facet", render: (r) => <VendorName name={r.vendor || ""} /> },
    { key: "vendor_email", label: "Recipient email", text: (r) => r.vendor_email || "" },
    { key: "sent_date", label: "Sent date", text: (r) => r.sent_date || "", filter: "date" },
    { key: "item_count", label: "Items", numeric: true, text: (r) => String(r.item_count), sortValue: (r) => r.item_count },
    { key: "quote_count", label: "Quotes received", numeric: true, text: (r) => `${r.quote_count}`, sortValue: (r) => r.quote_count },
    ...statusColumns<VrfqRow>({ level: (r) => r.level || "", status: (r) => r.status || "" }),
  ];

  if (error) return <div className="state error">API error: {error}</div>;

  const kmarisNo = pickRfqId !== null ? projects.find((p) => p.id === pickRfqId)?.crfq_no ?? "" : "";

  return (
    <>
      <FilterTable
        tableId="vendor-rfq-list"
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        onRowClick={(r) => { setAutoEdit(true); setDetailId(r.id); }}
        defaultSortKey="project_no"
        defaultSortDir="desc"
        groupBy={(r) => r.rfq_id ?? `row-${r.id}`}
        groupMergeKeys={["project_no", "customer", "project_title", "contact_person", "vessel", "work_type", "trade_type", "customer_rfq_no"]}
        empty="No Vendor RFQs sent."
        actions={
          <button className="btn primary" onClick={() => { setPickRfqId(null); setAdding(true); }}>
            + New
          </button>
        }
      />

      {adding ? (
        <Modal title="Vendor RFQ Sent" onClose={() => setAdding(false)} wide>
          {/* 대상 = 고객 RFQ가 있고 아직 미수주(고객 P/O 전, stage<5)인 프로젝트.
              이미 Vendor RFQ를 보낸 건도 계속 노출 — 여러 벤더에 반복 발송 가능. */}
          <ProjectPicker projects={projects.filter((p) => p.stage >= 1 && p.stage < 5)} rfqId={pickRfqId} onSelect={setPickRfqId} />
          <RfqProjectInfo project={projects.find((p) => p.id === pickRfqId)} />
          <VendorRfqAction
            rfqId={pickRfqId ?? 0}
            vendors={vendors}
            kmarisNo={kmarisNo}
            onDone={() => {
              setAdding(false);
              refresh();
            }}
          />
        </Modal>
      ) : null}

      {detailId !== null ? (
        <VendorRfqDetailModal
          id={detailId}
          vendors={vendors}
          autoEdit={autoEdit}
          onClose={() => { setDetailId(null); setAutoEdit(false); }}
          onChanged={refresh}
        />
      ) : null}
    </>
  );
}

function VendorRfqDetailModal({
  id,
  vendors: vendorsBase,
  autoEdit,
  onClose,
  onChanged,
  inline,
}: {
  id: number;
  vendors: VendorOption[];
  autoEdit?: boolean;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const [d, setD] = useState<VendorRfqDetail | null>(null);
  const [tab, setTab] = useState<DetailTab>("edit");
  // 프로젝트 모달 내 임베드(inline)에서는 읽기전용 개요를 건너뛰고 바로 편집 화면으로.
  const [editing, setEditing] = useState(!!autoEdit || !!inline);
  // 편집 권한 = 역할 권한(rfq.edit) × 담당(PIC) 소유권. 없으면 읽기전용(뷰어) 모드.
  const canEditThis = can("rfq", "edit") && canEditDeal(d?.assignee_id);
  // 읽기모드에선 권한이 있어도 폼을 잠근다(같은 DOM, 껍데기만 CSS 로 벗김).
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEditThis);
  const canDeleteThis = can("rfq", "delete") && canEditDeal(d?.assignee_id);
  const showEdit = editing && canEditThis;
  const [vendorId, setVendorId] = useState<number | "">("");
  // 고른 담당자들(레코드 id). 첫 사람이 대표 = 저장되는 vendor_id, 나머지는 받는 사람에 함께.
  const [contactIds, setContactIds] = useState<number[]>([]);
  // 보낸 뒤에도 수신처를 메이커로 고칠 수 있다(발신 화면과 같은 Vendor/Maker 두 갈래).
  // 메이커를 고르면 저장하는 순간 그 회사를 거래선 명부에 세우고 그 줄로 바꿔 단다.
  const [party, setParty] = useState<"vendor" | "maker">("vendor");
  const [makerContactIds, setMakerContactIds] = useState<number[]>([]);
  const makers = useMakerOptions();
  const makerOptsBase = useMemo<VendorOption[]>(
    () => makers.map((m) => ({
      id: m.id, name: m.name, contact: m.contact, logo: m.logo || undefined,
      email: (m.emails?.[0] || m.email || "").trim(),
    })),
    [makers]
  );
  // Contact 칸에서 바로 더한 담당자 — 명부를 다시 받기 전에도 칸에 남아 있게 얹는다.
  const [vendors, addVendorOpt] = useWithAddedContacts(vendorsBase);
  const [makerOpts, addMakerOpt] = useWithAddedContacts(makerOptsBase);
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("");
  const [sentAt, setSentAt] = useState("");
  const [items, setItems] = useState<RfqItem[]>([]);
  // K-Maris RFQ No. — 자동생성 / 직접 입력 토글. 미지정이면 auto 기본.
  const [noMode, setNoMode] = useState<"auto" | "manual">("auto");
  const [manualNo, setManualNo] = useState("");
  const [autoNo, setAutoNo] = useState(""); // 자동채번 미리보기(다음 KMS-RFQ 번호)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // 문서 미리보기(Vendor RFQ PDF) — 견적 편집기와 동일한 iframe 모달 사용.
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dlBusy, setDlBusy] = useState(false);
  const [dlErr, setDlErr] = useState<string | null>(null);
  // 저장본을 불러온 횟수 — 되돌리기 이력과 "고친 게 있나"의 기준점이 여기서 새로 선다.
  const [loadTick, setLoadTick] = useState(0);

  // 미지정이면 다음 자동채번 번호를 미리 불러와 토글에서 보여준다.
  useEffect(() => {
    const cur = (d?.kmaris_rfq_no || "").trim();
    if (!d || (cur && cur !== "-")) return;
    fetchNextRfqNo().then((r) => setAutoNo(r.rfq_no)).catch(() => setAutoNo(""));
  }, [d?.kmaris_rfq_no, d]);

  // 저장본 상세를 불러와 편집 상태를 채운다. 최초 진입 + Cancel(편집 되돌리기)에서 재사용.
  const loadDetail = useCallback(() => {
    fetchVendorRfqDetail(id)
      .then((data) => {
        setD(data);
        setVendorId(data.vendor_id || "");
        setEmail(data.vendor_email || "");
        setStatus(data.status || "");
        setSentAt(toLocalDt(data.sent_at));
        setItems(data.items || []);
        setParty("vendor");
        setMakerContactIds([]);
        const cur = (data.kmaris_rfq_no || "").trim();
        const assigned = !!cur && cur !== "-";
        setNoMode(assigned ? "manual" : "auto");
        setManualNo(assigned ? cur : "");
        setLoadTick((n) => n + 1);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Error"));
  }, [id]);

  const readyKey = loadTick ? loadTick : null;
  const hist = useEditHistory({ items }, (v) => setItems(v.items), readyKey);
  const { dirty, markClean } = useDirty(
    { vendorId, makerContactIds, email, status, sentAt, items, noMode, manualNo },
    readyKey
  );
  // Cancel = 편집을 버리고 저장본으로(예전 팝업 모드는 편집 표시만 끄고 고친 값은 남겼다).
  function cancelEdit() {
    if (!confirmDiscard(dirty)) return;
    setErr(null);
    loadDetail();
    if (!inline) setEditing(false);
  }
  function guardedClose() {
    if (confirmDiscard(dirty)) onClose();
  }

  useEffect(() => { loadDetail(); }, [loadDetail]);

  // 저장본과 벤더 목록이 모두 오면 그때 고른 담당자를 되살린다(목록이 늦게 와도, 편집을
  // 되돌려도 저장본 기준으로 돌아온다). 받아 온 명부(vendorsBase)만 본다 — Contact 칸에서
  // 담당자를 더해 목록이 늘 때마다 다시 돌면 방금 체크한 새 사람이 저장본으로 지워진다.
  useEffect(() => {
    setContactIds(contactIdsFromEmail(vendorsBase, d?.vendor_id || "", d?.vendor_email || ""));
  }, [vendorsBase, d]);

  async function loadCustomerRfqItems() {
    if (!d?.rfq_id) return;
    setBusy(true);
    setErr(null);
    try {
      const rfq = await fetchRfqDetail(d.rfq_id);
      setItems(rfq.items || []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load Customer RFQ items");
    } finally {
      setBusy(false);
    }
  }

  // 편집값 저장(모달을 닫지 않음) — save()와 Preview(openPreview) 양쪽에서 재사용.
  async function persist() {
    // 메이커를 골랐으면 그 회사를 거래선 명부에도 세우고(멱등) 그 줄을 이 RFQ 의 벤더로 단다 —
    // 이후 견적 수신·P/O·지급이 거래선을 타고 흐르기 때문이다(발신 화면과 같은 규칙).
    let vid: number | "" = vendorId;
    if (party === "maker" && makerContactIds.length) {
      const r = await registerMakerAsVendor(makerContactIds[0]);
      vid = r.vendor.id;
    }
    await updateVendorRfq(id, {
      vendor_id: vid === "" ? undefined : vid,
      sent_to_email: email,
      status,
      sent_at: sentAt,
      items,
    });
    markClean();
    // K-Maris RFQ No. 배정: manual 은 값이 바뀐 경우만, auto 는 미지정일 때만(오배정 방지).
    if (d?.rfq_id) {
      const cur = (d.kmaris_rfq_no || "").trim();
      const unassigned = !cur || cur === "-";
      if (noMode === "manual" && manualNo.trim() && manualNo.trim() !== cur) {
        await assignRfqNo(d.rfq_id, { mode: "manual", rfq_no: manualNo.trim() });
      } else if (noMode === "auto" && unassigned) {
        await assignRfqNo(d.rfq_id, { mode: "auto" });
      }
    }
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await persist();
      setEditing(false);
      // 메이커로 바꿔 달았으면 벤더가 달라졌다 — 저장본을 다시 읽어 그 줄로 보이게 한다.
      if (party === "maker") loadDetail();
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  // Preview: (편집 권한 있으면) 현재 값을 먼저 저장한 뒤 Vendor RFQ 문서(A4 PDF)를
  // 견적서와 동일한 문서 엔진으로 받아 iframe 모달로 표시한다. 저장본 기준.
  async function fetchDocBlob(format: "pdf" | "xlsx"): Promise<Blob> {
    const url = format === "xlsx" ? vendorRfqSheetXlsxUrl(id) : vendorRfqPdfUrl(id);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error("문서를 생성할 수 없습니다.");
    return res.blob();
  }

  // 문서는 저장본으로 만든다 — 고친 게 있으면 저장할지 묻는다(예전엔 말없이 저장했다).
  async function openPreview() {
    const saveFirst = canWriteNow && dirty && window.confirm(
      "Save your changes before previewing?\n" +
      "OK = save and preview · Cancel = preview the last saved version\n\n" +
      "미리보기 전에 변경 사항을 저장할까요? (취소 = 저장본으로 미리보기)"
    );
    setDlBusy(true);
    setDlErr(null);
    try {
      if (saveFirst) await persist();
      const blob = await fetchDocBlob("pdf");
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (e) {
      setDlErr(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setDlBusy(false);
    }
  }

  function closePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  }

  async function downloadDoc(format: "pdf" | "xlsx") {
    setDlBusy(true);
    setDlErr(null);
    try {
      const blob = await fetchDocBlob(format);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = docFileName(d?.kmaris_rfq_no || "VendorRFQ", d?.vessel, format, `_${d?.vendor || "vendor"}`);
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch (e) {
      setDlErr(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDlBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this Vendor RFQ?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteVendorRfq(id);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  return (
    <Modal title={d ? <ModalTitle label="Vendor RFQ" projectNo={d.project_no} /> : "Vendor RFQ details"} onClose={guardedClose} wide inline={inline}>
      {!d ? (
        <div className="state">Loading details…</div>
      ) : (
        <>
          <DetailTabBar tab={tab} onTab={setTab} />
          {tab === "edit" ? (
          <>
          {/* inline(프로젝트 팝업)에서는 다른 단계처럼 읽기전용 개요 없이 편집 화면을 기본으로.
              편집 권한이 없으면 fieldset 을 비활성화해 뷰어 모드로 보여준다. */}
          {(showEdit || inline) ? (
            <fieldset {...fieldsetProps}>
              {!inline ? (
                <>
                  <div className="form-section-title">Project info</div>
                  <dl className="intl-meta">
                    <BaseMetaRows info={d} />
                    <div><dt>Customer RFQ No.</dt><dd>{d.customer_rfq_no || "—"}</dd></div>
                    <div><dt>K-Maris RFQ No.</dt><dd>{d.kmaris_rfq_no || "—"}</dd></div>
                    <div><dt>Items</dt><dd>{items.length}</dd></div>
                  </dl>
                </>
              ) : null}

              <div className="items-head party-head">
                <div className="form-section-title">
                  {party === "maker" ? "This maker send info" : "This vendor send info"}
                </div>
                <div className="seg-toggle" role="group" aria-label="Who we ask">
                  <button
                    type="button"
                    className={party === "vendor" ? "on" : ""}
                    onClick={() => { setParty("vendor"); setMakerContactIds([]); }}
                  >
                    Vendor
                  </button>
                  <button
                    type="button"
                    className={party === "maker" ? "on" : ""}
                    onClick={() => setParty("maker")}
                  >
                    Maker
                  </button>
                </div>
              </div>
              <div className="form-grid">
                {party === "maker" ? (
                  /* 고르기만 해서는 아무것도 바뀌지 않는다 — Save 하는 순간 거래선으로 선다. */
                  <VendorContactFields
                    label="Maker"
                    vendors={makerOpts}
                    value={makerContactIds}
                    onChange={(ids) => {
                      setMakerContactIds(ids);
                      setEmail(vendorContactEmails(makerOpts, ids));
                    }}
                    addKind="makers"
                    onContactAdded={(opt, ids) => {
                      addMakerOpt(opt);
                      invalidateCache("settings-makers");
                      setMakerContactIds(ids);
                      setEmail(vendorContactEmails([...makerOpts, opt], ids));
                    }}
                  />
                ) : (
                  /* 벤더는 회사로 한 번, 담당자는 그 안에서 따로(여럿 가능) 고른다. */
                  <VendorContactFields
                    vendors={vendors}
                    value={contactIds}
                    onChange={(ids) => {
                      setContactIds(ids);
                      setVendorId(ids[0] ?? "");
                      // 고른 담당자들의 주소로 받는 사람을 채운다(그대로 고쳐 쓸 수 있다).
                      setEmail(vendorContactEmails(vendors, ids));
                    }}
                    addKind="vendors"
                    onContactAdded={(opt, ids) => {
                      addVendorOpt(opt);
                      setContactIds(ids);
                      setVendorId(ids[0] ?? "");
                      setEmail(vendorContactEmails([...vendors, opt], ids));
                    }}
                  />
                )}
                <div className="form-field">
                  <label>K-Maris RFQ No.</label>
                  {d.kmaris_rfq_no && d.kmaris_rfq_no !== "-" ? (
                    <input value={d.kmaris_rfq_no} disabled />
                  ) : noMode === "auto" ? (
                    <select value="auto" onChange={(e) => { if (e.target.value === "manual") setNoMode("manual"); }}>
                      <option value="auto">{autoNo ? `${autoNo} (auto)` : "Auto-generate"}</option>
                      <option value="manual">Manual entry…</option>
                    </select>
                  ) : (
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input value={manualNo} onChange={(e) => setManualNo(e.target.value)} placeholder="KMS-RFQ-…" autoFocus style={{ flex: 1 }} />
                      <button type="button" className="btn sm" onClick={() => setNoMode("auto")} title="Use auto number">auto</button>
                    </div>
                  )}
                </div>
                <div className="form-field">
                  <label>Recipient email</label>
                  <input value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>Sent at</label>
                  <input type="datetime-local" value={sentAt} onChange={(e) => setSentAt(e.target.value)} />
                </div>
              </div>

              <div className="undo-root" data-undo-scope onKeyDownCapture={hist.onKeyDownCapture}>
              <VendorRfqItemEditor
                items={items}
                onChange={setItems}
                headerActions={
                  <>
                    <UndoRedoButtons hist={hist} />
                    {d.rfq_id ? (
                      <button className="btn sm" onClick={loadCustomerRfqItems} disabled={busy} title="Load items from the Customer RFQ">
                        Load customer RFQ
                      </button>
                    ) : null}
                  </>
                }
              />
              </div>
            </fieldset>
          ) : (
            <>
              {!inline ? (
                <>
                  <div className="form-section-title">Project info</div>
                  <dl className="intl-meta">
                    <BaseMetaRows info={d} />
                    <div><dt>Customer RFQ No.</dt><dd>{d.customer_rfq_no || "—"}</dd></div>
                    <div><dt>K-Maris RFQ No.</dt><dd>{d.kmaris_rfq_no || "—"}</dd></div>
                    <div><dt>Contact</dt><dd>{d.customer_contact || "—"}</dd></div>
                    <div><dt>Email</dt><dd>{d.customer_email || "—"}</dd></div>
                    <div><dt>Items</dt><dd>{d.items.length}</dd></div>
                  </dl>
                </>
              ) : null}

              <div className="form-section-title">This vendor send info</div>
              <dl className="intl-meta">
                <div><dt>Vendor</dt><dd>{d.vendor}</dd></div>
                <div><dt>Recipient email</dt><dd>{d.vendor_email || "—"}</dd></div>
                <div><dt>Sent at</dt><dd>{d.sent_at || d.sent_date || "—"}</dd></div>
                <div><dt>Status</dt><dd>{tr(d.status)}</dd></div>
                <div><dt>Quotes received</dt><dd>{d.quote_count}</dd></div>
              </dl>

              <ProjectVendorRfqList rows={d.project_vendor_rfqs || []} />
            </>
          )}

          {/* stage 4·6 견적 편집기와 동일한 푸터 규약: Preview=좌측끝, Delete/Cancel/Save=우측 그룹.
              quote-editor-actions 로 표준 danger-좌측 규약을 무효화한다. */}
          <div className="form-actions stage-actions quote-editor-actions">
            <button className="btn" onClick={openPreview} disabled={busy || dlBusy}>
              {dlBusy && !previewUrl ? "Opening…" : "Preview"}
            </button>
            {!canEditThis && !readMode ? (
              <span className="hint-inline">{editBlockReason("rfq", d?.assignee_id)}</span>
            ) : null}
            <span style={{ marginLeft: "auto" }} />
            {canDeleteThis && !readMode ? (
              <button className="btn danger" onClick={remove} disabled={busy || (showEdit && !inline)}>Delete</button>
            ) : null}
            {/* inline 은 편집 화면이 기본(읽기전용 토글 없음) → Cancel=편집값 되돌리기(저장본 재로드). */}
            {canWriteNow && inline ? (
              <>
                <button className="btn" onClick={cancelEdit} disabled={busy}>Cancel</button>
                <button className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : dirty ? "Save •" : "Save"}</button>
              </>
            ) : canWriteNow && showEdit ? (
              <>
                <button className="btn" onClick={cancelEdit} disabled={busy}>Cancel</button>
                <button className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : dirty ? "Save •" : "Save"}</button>
              </>
            ) : canWriteNow ? (
              <button className="btn" onClick={() => setEditing(true)}>✎ Edit</button>
            ) : null}
          </div>
          {err ? <span className="action-err">{err}</span> : null}
          {dlErr && !previewUrl ? <span className="action-err">{dlErr}</span> : null}
          {previewUrl ? (
            <QuotationPreview
              filename={`${d?.kmaris_rfq_no || "VendorRFQ"}_${d?.vendor || "vendor"}.pdf`}
              pdfUrl={previewUrl}
              onClose={closePreview}
              onDownloadPdf={() => downloadDoc("pdf")}
              onDownloadXlsx={() => downloadDoc("xlsx")}
              xlsxLabel="Excel Download (RFQ form)"
              pdfLabel="PDF Download"
              busy={dlBusy}
              err={dlErr}
            />
          ) : null}
          </>
          ) : (
          /* Vendor 견적요청서(Excel/PDF) 생성 + 벤더 이메일 발송(선택 포맷 첨부). */
          <DocSendPanel
            title="Vendor RFQ · Email to Vendor"
            formats={["xlsx", "pdf"]}
            downloadUrl={(f) => (f === "pdf" ? vendorRfqPdfUrl(d.id) : vendorRfqSheetXlsxUrl(d.id))}
            downloadName={(f) => docFileName(d.kmaris_rfq_no || "VendorRFQ", d.vessel, f, `_${d.vendor || "vendor"}`)}
            onPreview={(lang) => previewVendorRfqEmail(d.id, lang)}
            onSend={(p) => sendVendorRfqEmail({ ...p, vrfqId: d.id })}
            templateType="vendor_rfq"
            rfqId={d.rfq_id}
            docNo={d.kmaris_rfq_no}
            sentAt={d.sent_at || d.sent_date}
            disabled={!canEditThis}
            disabledReason={!canEditThis ? editBlockReason("rfq", d?.assignee_id) : "Generated from the last saved version — save your edits first."}
            onSent={onChanged}
          />
          )}
        </>
      )}
    </Modal>
  );
}

function ProjectVendorRfqList({
  rows,
}: {
  rows: VendorRfqDetail["project_vendor_rfqs"];
}) {
  if (!rows.length) return null;
  return (
    <>
      <div className="form-section-title">Vendor sends for this project</div>
      <div className="table-wrap compact">
        <table className="mini wide">
          <thead>
            <tr>
              <th>Vendor</th>
              <th>Contact</th>
              <th>Sent at</th>
              <th>Quote</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.current ? "sel" : ""}>
                <td>{r.vendor}</td>
                <td>{r.vendor_email || "—"}</td>
                <td>{r.sent_at || "—"}</td>
                <td>{r.quote_count}</td>
                <td>{tr(r.status) || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function VendorRfqItemEditor({
  items,
  onChange,
  headerActions,
}: {
  items: RfqItem[];
  onChange: (items: RfqItem[]) => void;
  // 품목표 헤더의 "+ Add" 옆 보조 액션(예: "Load customer RFQ").
  headerActions?: React.ReactNode;
}) {
  function patch(i: number, key: keyof RfqItem, value: string) {
    onChange(
      items.map((it, idx) =>
        idx === i
          ? {
              ...it,
              [key]: key === "qty" && !isOptionRow(it) ? parseAmountInput(value) || 0 : value,
            }
          : it
      )
    );
  }
  // 새 행의 Unit 은 직전 행을 따라간다(같은 단위가 이어지는 경우가 대부분).
  const blank = (): RfqItem => ({
    part_no: "",
    description: "",
    qty: 1,
    unit: items[items.length - 1]?.unit || "PCS",
    unit_price: null,
    amount: null,
    remark: "",
  });
  const sel = useRowSelection(items.length);
  // 새 품목은 고른 행 바로 아래에 — 선택이 없으면 맨 끝(insertRowBelowSelection).
  function add() {
    onChange(insertRowBelowSelection(items, sel, blank()));
  }
  // 옵션(대안) 구분행 — 제목이 묶을 품목들보다 위에 선다(insertOptionRow).
  function addOption() {
    const row: RfqItem = { ...blank(), row_kind: OPTION_ROW_KIND, description: "", qty: 0, unit: "" };
    onChange(insertOptionRow(items, sel, row, hasOptions(items)));
    sel.clear();
  }
  const cols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "part_no", label: "Part No." },
    { key: "description", label: "Description", phone: true },
    { key: "type", label: "Type" },
    { key: "serial_no", label: "Serial No." },
    { key: "qty", label: "Qty", phone: true },
    { key: "unit", label: "Unit" },
    { key: "remark", label: "Remark" },
  ];
  const grid = useItemGrid("vrfq-items", cols);
  // 옵션 제목행 <td colSpan> 이 덮을 칸 수 — 숨긴 컬럼을 빼고 센다.
  const visibleColSpan = grid.cols.filter((c) => c.fixed || !grid.layout.hidden.has(c.key)).length;
  // fields 순서 = 아래 keys.cell(i, 0..6) 열 번호.
  const keys = useItemGridKeys<RfqItem>({
    items,
    onChange,
    fields: ["part_no", "description", "type", "serial_no", "qty", "unit", "remark"],
    numeric: ["qty"],
    blank,
    headers: ["Part No.", "Description", "Type", "Serial No.", "Qty", "Unit", "Remark"],
    sel,
  });

  return (
    <>
      <div className="items-head">
        <div className="form-section-title">Item list</div>
        <div className="items-head-actions">
          {headerActions}
          <ItemColsButton grid={grid} />
          <ItemGridHint />
          <CopyRowsButton grid={keys} sel={sel} />
          <MoveRowsButtons items={items} sel={sel} onChange={onChange} />
          <DeleteSelectedButton sel={sel} onDelete={() => deleteSelectedRows(items, sel, onChange)} />
          <button
            type="button"
            className="btn sm"
            title="Insert an option divider — above the selected row, or at the top of the list."
            onClick={addOption}
          >
            {sel.count > 0 ? "+ Option above" : "+ Option"}
          </button>
          <button
            className="btn sm items-head-add"
            title={sel.count > 0 ? "Insert a row below the selected row" : "Add a row at the end"}
            onClick={add}
          >
            {sel.count > 0 ? "+ Add below" : "+ Add"}
          </button>
        </div>
      </div>
      <div className="table-wrap compact item-box">
        <ItemGridStyle grid={grid} />
        <table className={`mini wide lead-tools ${grid.tableClass}`}>
          <thead>
            <tr>
              <ItemSelectHeaderCell count={items.length} sel={sel} />
              <th className="seq">No.</th>
              <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
              <ItemTh grid={grid} k="description">Description</ItemTh>
              <ItemTh grid={grid} k="type">Type</ItemTh>
              <ItemTh grid={grid} k="serial_no">Serial No.</ItemTh>
              <ItemTh grid={grid} k="qty">Qty</ItemTh>
              <ItemTh grid={grid} k="unit">Unit</ItemTh>
              <ItemTh grid={grid} k="remark">Remark</ItemTh>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={9} className="mini-empty">No items (service request).</td>
              </tr>
            ) : (
              optionPlan(items).map((entry) => {
                if (entry.kind === "total") return null;   // 값이 없는 표라 소계는 두지 않는다
                const i = entry.index;
                const it = entry.item;
                if (entry.kind === "option")
                  return (
                    <OptionTitleRow
                      key={`o${i}`}
                      index={i}
                      sel={sel}
                      label={`${entry.label.split(".")[0]}.`}
                      value={it.description || ""}
                      colSpan={visibleColSpan - 1}
                      onChange={(v) => patch(i, "description", v)}
                      cellProps={keys.cell(i, 1)}
                    />
                  );
                return (
                <tr key={i} className={itemRowClass(i)}>
                  <ItemSelectCell index={i} sel={sel} />
                  <td className="seq">{entry.seq}</td>
                  <td><textarea {...keys.cell(i, 0)} className="wrapcell" rows={1} value={it.part_no || ""} onChange={(e) => patch(i, "part_no", e.target.value)} /></td>
                  <td><textarea {...keys.cell(i, 1)} className="desc" rows={1} value={it.description || ""} onChange={(e) => patch(i, "description", e.target.value)} /></td>
                  <td><textarea {...keys.cell(i, 2)} className="wrapcell" rows={1} value={it.type ?? ""} onChange={(e) => patch(i, "type", e.target.value)} /></td>
                  <td><textarea {...keys.cell(i, 3)} className="wrapcell" rows={1} value={it.serial_no ?? ""} onChange={(e) => patch(i, "serial_no", e.target.value)} /></td>
                  <td><AmountInput {...keys.cell(i, 4)} className="num" value={it.qty} onChange={(e) => patch(i, "qty", e.target.value)} /></td>
                  <td><input {...keys.cell(i, 5)} value={it.unit || ""} onChange={(e) => patch(i, "unit", e.target.value)} /></td>
                  <td><textarea {...keys.cell(i, 6)} className="wrapcell" rows={1} value={it.remark ?? ""} onChange={(e) => patch(i, "remark", e.target.value)} /></td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── 3. Vendor Quot. 수신 ────────────────────────────────────────────────────
function VendorQuoteList({
  projects,
  onChanged,
  autoEditId,
  onAutoConsumed,
}: {
  projects: RfqRow[];
  onChanged: () => void;
  autoEditId?: number | null;
  onAutoConsumed?: () => void;
}) {
  const [rows, setRows] = useState<VendorQuoteOverviewRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [pickRfqId, setPickRfqId] = useState<number | null>(null);
  const [vendorRfqs, setVendorRfqs] = useState<RfqDetailT["vendor_rfqs"]>([]);

  // 딥링크로만 1회 자동 오픈(탭 전환 시 재오픈 방지).
  useEffect(() => {
    if (!autoEditId || rows.length === 0) return;
    const match = rows.find((r) => r.rfq_id === autoEditId);
    if (match) setDetailId(match.id);
    onAutoConsumed?.();
  }, [autoEditId, rows, onAutoConsumed]);

  function load() {
    fetchVendorQuoteOverview()
      .then((d) => setRows(d.rows))
      .catch((e) => setError(e instanceof Error ? e.message : "Error"));
  }
  useEffect(load, []);

  // 모달에서 프로젝트 선택 시 해당 RFQ의 Vendor RFQ 목록 로드
  useEffect(() => {
    if (pickRfqId === null) {
      setVendorRfqs([]);
      return;
    }
    fetchRfqDetail(pickRfqId)
      .then((d) => setVendorRfqs(d.vendor_rfqs))
      .catch(() => setVendorRfqs([]));
  }, [pickRfqId]);

  const refresh = () => {
    load();
    onChanged();
  };

  const columns: ColumnDef<VendorQuoteOverviewRow>[] = [
    projectNoColumn<VendorQuoteOverviewRow>({ projectNo: (r) => r.project_no, firstRfqAt: (r) => r.first_rfq_at }),
    ...identityColumns<VendorQuoteOverviewRow>({
      customer: (r) => r.customer,
      projectTitle: (r) => r.project_title || "",
      contactPerson: (r) => r.contact_person || "",
      vessel: (r) => r.vessel,
      workType: (r) => r.work_type,
      pic: (r) => r.assignee || "",
    }),
    { key: "vendor_quote_no", label: "Vendor quote no.", text: (r) => r.vendor_quote_no || "" },
    {
      key: "received_at",
      label: "Quote received",
      text: (r) => (r.received_at && r.received_at.length >= 16 ? `${r.received_at.slice(2, 10)} ${r.received_at.slice(11, 16)}` : r.received_date || ""),
      filter: "date",
      sortValue: (r) => Date.parse(r.received_at || r.received_date || "") || 0,
    },
    { key: "vendor", label: "Vendor", text: (r) => r.vendor || "", filter: "facet", render: (r) => <VendorName name={r.vendor || ""} /> },
    { key: "item_count", label: "Items", numeric: true, text: (r) => String(r.item_count), sortValue: (r) => r.item_count },
    {
      key: "amount",
      label: "Amount",
      numeric: true,
      text: (r) => dualCurrencyText(r.amount, r.currency),
      render: (r) => <DualCurrencyAmount value={r.amount} currency={r.currency} />,
      sortValue: (r) => r.amount,
    },
    ...statusColumns<VendorQuoteOverviewRow>({ level: (r) => r.level || "", status: (r) => r.status || "" }),
  ];

  if (error) return <div className="state error">API error: {error}</div>;

  return (
    <>
      <FilterTable
        tableId="vendor-quote-list"
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        onRowClick={(r) => setDetailId(r.id)}
        defaultSortKey="project_no"
        defaultSortDir="desc"
        empty="No Vendor quotes received."
        actions={
          <button className="btn primary" onClick={() => { setPickRfqId(null); setAdding(true); }}>
            + New
          </button>
        }
      />

      {adding ? (
        <Modal title="Register Vendor Quote" onClose={() => setAdding(false)} wide>
          {/* 대상 = Vendor RFQ를 보낸(stage>=2) 미수주 프로젝트. 이미 일부 견적을
              받은 건도 계속 노출 — 여러 벤더에서 추가 견적 수신 가능. */}
          <ProjectPicker projects={projects.filter((p) => p.stage >= 2 && p.stage < 5)} rfqId={pickRfqId} onSelect={setPickRfqId} />
          <RfqProjectInfo project={projects.find((p) => p.id === pickRfqId)} />
          <VendorQuoteAction
            rfqId={pickRfqId ?? 0}
            vendorRfqs={vendorRfqs}
            onDone={() => {
              setAdding(false);
              refresh();
            }}
          />
        </Modal>
      ) : null}

      {detailId !== null ? (
        <VendorQuoteDetailModal id={detailId} onClose={() => setDetailId(null)} onChanged={refresh} />
      ) : null}
    </>
  );
}

function VendorQuoteDetailModal({
  id,
  onClose,
  onChanged,
  inline,
}: {
  id: number;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const [d, setD] = useState<VendorQuoteDetail | null>(null);
  const [no, setNo] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [currency, setCurrency] = useState(DEFAULT_COST_CURRENCY);
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<VendorQuoteItem[]>([]);
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms(null, NO_WARRANTY));
  const [fxRate, setFxRate] = useState<number | null>(null);
  const [fxMode, setFxMode] = useState<FxMode>("auto");
  const [ocrFiles, setOcrFiles] = useState<RfqSourceFile[]>([]); // Auto-fill 소스 파일 목록(영구 보관)
  // 그 파일들의 원본 — 서버에는 이름만 남으므로, 저장한 뒤 드라이브에 올릴 때까지 들고 있는다.
  const rawFiles = useRef<File[]>([]);
  const keptRaw = () => rawFiles.current.filter((f) => ocrFiles.some((o) => o.name === (f.name || "(unnamed)")));
  const [parseMsg, setParseMsg] = useState<string | null>(null);
  const scan = useScanCancel();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showOcr, setShowOcr] = useState(false); // Auto-fill 도구 접힘/펼침(1단계와 동일 포맷)
  const lm = useLineMatch(d?.rfq_id ?? null, d?.vendor_rfq_id ?? null);
  // 저장본을 다시 읽는 횟수(Cancel = 편집 버리기) · 다 불러와 편집을 시작할 수 있는 시점.
  const [loadSeq, setLoadSeq] = useState(0);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  // 편집 권한 = 역할 권한(rfq.edit) × 담당(PIC) 소유권. 없으면 읽기전용.
  const canEditThis = can("rfq", "edit") && canEditDeal(d?.assignee_id);
  // 읽기모드에선 권한이 있어도 폼을 잠근다(같은 DOM, 껍데기만 CSS 로 벗김).
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEditThis);
  const canDeleteThis = can("rfq", "delete") && canEditDeal(d?.assignee_id);

  useEffect(() => {
    setReadyKey(null);
    const ready = `${id}:${loadSeq}`;
    fetchVendorQuoteDetail(id)
      .then((data) => {
        setD(data);
        setNo(data.vendor_quote_no || "");
        setReceivedAt(data.received_at || "");
        setValidUntil(data.valid_until || "");
        setCurrency(data.currency || DEFAULT_COST_CURRENCY);
        setNotes(data.notes || "");
        setItems((data.items || []).map(normalizeVendorQuoteItem));
        setFxRate(typeof data.fx_rate === "number" ? data.fx_rate : null);
        setFxMode(typeof data.fx_rate === "number" ? "manual" : "auto");
        setOcrFiles(Array.isArray(data.source_files) ? data.source_files : []);
        // Payment Terms 미입력이면 벤더 정보에 등록된 기본 결제조건으로 채운다(수정 가능).
        setTerms(withDefaultTerms(seedPaymentTerms(data.terms, data.default_payment_terms), NO_WARRANTY));
        setParseMsg(null);
        setErr(null);
        setReadyKey(ready);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Error"));
  }, [id, loadSeq]);

  // 되돌리기 이력 — 품목표(행 추가·삭제·붙여넣기·Auto-fill 포함).
  const hist = useEditHistory({ items }, (v) => setItems(v.items), readyKey);
  const { dirty, markClean } = useDirty(
    { no, receivedAt, validUntil, currency, notes, items, terms, fxRate, ocrFiles },
    readyKey
  );
  // Cancel = 편집을 버리고 저장본으로. 단계 화면(inline)에서는 창이 그대로라 다시 읽는다 —
  // 예전엔 목록만 다시 읽어서 고친 값이 화면에 그대로 남았다(저장된 것처럼 보였다).
  function cancelEdit() {
    if (!confirmDiscard(dirty)) return;
    if (inline) setLoadSeq((n) => n + 1);
    else onClose();
  }
  function guardedClose() {
    if (confirmDiscard(dirty)) onClose();
  }

  // 복수 파일 지원 — 여러 개를 순차 분석해 아이템을 누적한다(같은 part_no 는 병합).
  async function parseFile(input: File | FileList | null) {
    if (!input) return;
    const files = input instanceof File ? [input] : Array.from(input);
    if (!files.length) return;
    setBusy(true);
    const sig = scan.begin();
    setErr(null);
    setParseMsg(null);
    try {
      let added = 0;
      let ok = 0;
      const newFiles: RfqSourceFile[] = [];
      let next = items;
      for (const file of files) {
        const r = await orCancelled(parseVendorQuoteFile(file, sig), sig);
        if (!r) break;   // 취소 — 먼저 끝난 파일까지만 남긴다
        const parsed = r.items || [];
        // 견적서 머리글의 견적번호는 비어 있을 때만, 통화는 표에 아직 단가가 없을 때만 채운다.
        const pno = (r.vendor_quote_no || "").trim();
        if (pno) setNo((cur) => cur.trim() || pno);
        const pcur = (r.currency || "").toUpperCase();
        if (pcur && VQ_CURRENCIES.includes(pcur) && !next.some((it) => Number(it.cost_price))) setCurrency(pcur);
        // 견적서에 적힌 유효기간·거래조건(Remarks / Other Conditions)도 함께 채운다.
        const pvu = parsedValidUntil(r, receivedAt);
        if (pvu) setValidUntil(pvu);
        setTerms((t) => mergeParsedTerms(t, r));
        added += parsed.length;
        ok++;
        rawFiles.current.push(file);
        newFiles.push({
          name: file.name || "(unnamed)",
          media_type: file.type || "",
          item_count: parsed.length,
          at: nowLocalDt(),
        });
        next = accumulateVendorItems(next, parsed);
        setItems(next);
      }
      scan.end(sig);
      if (sig.aborted && !ok) {
        setParseMsg("Cancelled — nothing was filled.");
        return;
      }
      // 읽어 온 줄은 이름(lid)이 없다 — 딜의 어느 품목 줄인지 바로 짝지어 둔다.
      setItems(await lm.run(next));
      setOcrFiles((prev) => [...prev, ...newFiles]);
      setParseMsg(
        added
          ? `${sig.aborted ? "Cancelled · " : ""}Auto-filled ${added} item(s)${files.length > 1 ? ` from ${ok} files` : ""} — review and edit`
          : "Could not extract items. Enter manually or try another file."
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "File parsing failed");
    } finally {
      setBusy(scan.end(sig));
    }
  }

  // 캡쳐본 붙여넣기(Ctrl+V) → 이미지면 바로 파싱 (편집 권한 없으면 무시)
  function handlePaste(e: React.ClipboardEvent) {
    if (!canEditThis) return;
    const img = imageFromClipboard(e);
    if (img) {
      e.preventDefault();
      parseFile(img);
    }
  }

  async function fillBlanksFromVendorRfq() {
    if (!d) return;
    setBusy(true);
    setErr(null);
    setParseMsg(null);
    try {
      const vrfq = await fetchVendorRfqDetail(d.vendor_rfq_id);
      const r = fillBlanksFromRfq(items, vrfq.items || []);
      setItems(r.items);
      setParseMsg(r.rows ? `Filled blanks on ${r.rows} line(s) from Vendor RFQ — prices kept.` : "Nothing to fill — no blank Part No./Description matched.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load Vendor RFQ items");
    } finally {
      setBusy(false);
    }
  }

  async function loadVendorRfqItems() {
    if (!d) return;
    if (items.some((it) => it.part_no || it.description || Number(it.cost_price))
        && !confirm("Replace ALL current items (including prices) with the Vendor RFQ items?\n\nTo keep prices and fill only empty Part No./Description, use \"Fill blanks from RFQ\".")) return;
    setBusy(true);
    setErr(null);
    setParseMsg(null);
    try {
      const vrfq = await fetchVendorRfqDetail(d.vendor_rfq_id);
      setItems(
        (vrfq.items || []).map((it) =>
          normalizeVendorQuoteItem({
            part_no: it.part_no,
            description: it.description,
            qty: it.qty,
            unit: it.unit,
            cost_price: 0,
            // 물어본 줄의 이름을 그대로 — 떨어뜨리면 이 견적이 딜의 줄과 끊긴다.
            lid: it.lid || "",
          })
        )
      );
      setParseMsg(`Loaded ${vrfq.items.length} item(s) from Vendor RFQ.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load Vendor RFQ items");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await updateVendorQuote(id, {
        vendor_quote_no: no.trim(),
        received_at: receivedAt,
        valid_until: validUntil,
        currency,
        notes,
        items: cleanVendorQuoteItems(items),
        terms,
        fx_rate: fxRate,
        source_files: ocrFiles,
      });
      markClean();
      if (d?.rfq_id) promptDriveSave(driveRequest());
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  const driveRequest = () => vendorQuoteDriveRequest(
    { id, rfqId: d?.rfq_id ?? 0, no: no.trim(), vendor: d?.vendor ?? "" },
    keptRaw(),
    () => { rawFiles.current = []; }
  );

  async function remove() {
    if (!window.confirm("Delete this Vendor quote?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteVendorQuote(id);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  return (
    <Modal title={d ? <ModalTitle label={`Vendor quote — ${d.vendor_quote_no}`} projectNo={d.project_no} /> : "Vendor quote details"} onClose={guardedClose} wide inline={inline}>
      {!d ? (
        <div className="state">Loading details…</div>
      ) : (
        <div onPaste={handlePaste} onKeyDownCapture={hist.onKeyDownCapture}>
          {!inline ? (
            <>
              <div className="form-section-title">Project info</div>
              <dl className="intl-meta">
                <BaseMetaRows info={d} />
                <div><dt>Vendor</dt><dd>{d.vendor}</dd></div>
                <div><dt>Items</dt><dd>{items.length}</dd></div>
              </dl>
            </>
          ) : null}

          <fieldset {...fieldsetProps}>
          <div className="form-section-title">Basic Info</div>
          {/* 좌: 입력 필드 / 우: Auto-fill 도구·소스파일(CSS order 로 우측 배치). */}
          <div className="received-split">
          <aside className="received-tools">
          <div className="form-tools">
            <button
              type="button"
              className={`tool-btn${showOcr ? " on" : ""}`}
              onClick={() => setShowOcr((v) => !v)}
            >
              📄 Auto-fill
            </button>
          </div>
          {showOcr ? (
            <div className="ocr-bar">
              <span className="ocr-bar-label">📄 Vendor quote auto-fill (PDF·Excel·image)</span>
              <input
                type="file"
                multiple
                accept=".pdf,.xlsx,.xls,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/*"
                disabled={busy}
                onChange={(e) => {
                  parseFile(e.target.files);
                  e.target.value = "";
                }}
              />
              {busy ? (
                <>
                  <span className="hint-inline">Analyzing…</span>
                  {scan.active ? <button type="button" className="btn sm ocr-cancel" onClick={scan.cancel}>✕ Cancel</button> : null}
                </>
              ) : parseMsg ? (
                <span className="action-ok">{parseMsg}</span>
              ) : (
                <span className="hint-inline">Upload files (multiple OK) or paste a screenshot with Ctrl+V → items accumulate</span>
              )}
            </div>
          ) : null}
          <SourceFilesList
            files={ocrFiles}
            onRemove={canEditThis ? (i) => setOcrFiles((prev) => prev.filter((_, idx) => idx !== i)) : undefined}
          />
          </aside>
          {/* 좌측: 입력 필드(세로 1열, 성격별 그룹 스택). */}
          <div className="received-fields">
            <div className="form-field">
              <label>Vendor quote no.</label>
              <input value={no} onChange={(e) => setNo(e.target.value)} />
            </div>
            <div className="form-field">
              <label>Quote received at</label>
              <input type="datetime-local" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
            </div>
            <ValidUntilField
              sentAt={receivedAt}
              value={validUntil}
              onChange={setValidUntil}
              unitLabel="days from received"
            />
            <div className="form-field">
              <label>Currency</label>
              <CurrencyToggle value={currency} onChange={setCurrency} />
            </div>
            <FxRateControl
              rate={fxRate}
              onRate={setFxRate}
              mode={fxMode}
              onMode={setFxMode}
              date={receivedAt}
            />
          </div>
          </div>
          {lm.note ? <div className="hint-inline line-match-note">{lm.note}</div> : null}
          <div className="undo-root" data-undo-scope>
          <VendorQuoteItemEditor
            items={items}
            onChange={setItems}
            currency={currency}
            rate={fxRate ?? USD_KRW_RATE}
            lines={lm.lines}
            asked={lm.asked}
            headerActions={
              <>
                <UndoRedoButtons hist={hist} />
                {canWriteNow && items.some((it) => !isOptionRow(it) && !(it.lid || "").trim()) ? (
                  <button
                    className="btn sm"
                    disabled={busy}
                    title="Link lines without a project item automatically (part no. · serial · description)"
                    onClick={async () => setItems(await lm.run(items))}
                  >
                    Auto-link lines
                  </button>
                ) : null}
                {items.some((it) => !isOptionRow(it) && Number(it.cost_price) && !(it.part_no || it.description)) ? (
                  <button
                    className="btn sm"
                    onClick={fillBlanksFromVendorRfq}
                    disabled={busy}
                    title="Keep prices; fill only empty Part No. / Description (by line ID, then by row order)"
                  >
                    Fill blanks from RFQ
                  </button>
                ) : null}
                <button className="btn sm" onClick={loadVendorRfqItems} disabled={busy}>
                  Load Vendor RFQ items
                </button>
              </>
            }
          />
          </div>
          {/* 협의된 총액 할인 — 단가는 받은 그대로 두고 Subtotal − Discount = Final.
              terms.discount_pct 로 저장돼 6단계 발주서 "Load vendor quote" 때 함께 넘어간다. */}
          <DiscountSummary
            subtotal={vqSubtotal(items)}
            discountPct={Number(terms.discount_pct || 0)}
            onDiscountChange={(v) => setTerms((t) => ({ ...t, discount_pct: v }))}
            currency={currency}
            rate={fxRate ?? USD_KRW_RATE}
          />
          <TermsEditor terms={terms} onChange={setTerms} rfqId={d?.rfq_id ?? null} />
          <div className="form-field" style={{ marginTop: 8 }}>
            <label>Notes</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          </fieldset>
          <div className="form-actions stage-actions">
            <StageTotal
              label={terms.discount_pct ? "Final" : "Total"}
              value={vqFinal(items, terms.discount_pct)}
              currency={currency}
              rate={fxRate ?? USD_KRW_RATE}
            />
            {!canEditThis && !readMode ? (
              <span className="hint-inline">{editBlockReason("rfq", d?.assignee_id)}</span>
            ) : null}
            <span style={{ marginLeft: "auto" }} />
            <DriveSaveButton rfqId={d.rfq_id} build={driveRequest} />
            {canDeleteThis && !readMode ? (
              <button className="btn danger" onClick={remove} disabled={busy}>Delete</button>
            ) : null}
            {/* Cancel 은 편집을 버리고 저장본을 다시 읽는 버튼이다 — 읽기모드엔 버릴 편집이
                없으니 "취소할 게 있나?" 만 묻게 된다. 나가는 길은 단계 창의 × 다. */}
            {!readMode ? (
              <button
                className="btn"
                onClick={cancelEdit}
                disabled={busy}
                title={dirty ? "Discard your changes and go back to the saved quote" : "Nothing changed since the last save"}
              >
                Cancel
              </button>
            ) : null}
            {canWriteNow ? (
              <button className="btn primary" onClick={save} disabled={busy}>
                {busy ? "Saving…" : dirty ? "Save •" : "Save"}
              </button>
            ) : null}
          </div>
          {err ? <span className="action-err">{err}</span> : null}
        </div>
      )}
    </Modal>
  );
}

// ── 4. Customer Quot. 발신 ──────────────────────────────────────────────────
function CustomerQuoteList({
  projects,
  onChanged,
  autoEditId,
  onAutoConsumed,
}: {
  projects: RfqRow[];
  onChanged: () => void;
  autoEditId?: number | null;
  onAutoConsumed?: () => void;
}) {
  const [rows, setRows] = useState<QtnRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [pickRfqId, setPickRfqId] = useState<number | null>(null);

  // 딥링크로만 1회 자동 오픈(탭 전환 시 재오픈 방지).
  useEffect(() => {
    if (!autoEditId || rows.length === 0) return;
    const match = rows.find((r) => r.rfq_id === autoEditId);
    if (match) setDetailId(match.id);
    onAutoConsumed?.();
  }, [autoEditId, rows, onAutoConsumed]);

  function load() {
    fetchQuotationOverview()
      .then((d) => setRows(d.rows))
      .catch((e) => setError(e instanceof Error ? e.message : "Error"));
  }
  useEffect(load, []);

  const refresh = () => {
    load();
    onChanged();
  };

  const columns: ColumnDef<QtnRow>[] = [
    projectNoColumn<QtnRow>({ projectNo: (r) => r.project_no, firstRfqAt: (r) => r.first_rfq_at }),
    ...identityColumns<QtnRow>({
      customer: (r) => r.customer,
      projectTitle: (r) => r.project_title || "",
      contactPerson: (r) => r.contact_person || "",
      vessel: (r) => r.vessel,
      workType: (r) => r.work_type,
      pic: (r) => r.assignee || "",
    }),
    {
      key: "qtn_no",
      label: "Quote No.",
      text: (r) => r.qtn_no || "",
      render: (r) => {
        const sent = (r.sent_at || r.sent_date || "").slice(0, 10);
        return (
          <div>
            <div className="m">{r.qtn_no || <span className="dash">—</span>}</div>
            {sent ? <div className="s">Sent: {sent}</div> : null}
          </div>
        );
      },
    },
    { key: "item_count", label: "Items", numeric: true, text: (r) => String(r.item_count), sortValue: (r) => r.item_count },
    {
      key: "amount",
      label: "Total",
      numeric: true,
      text: (r) => dualCurrencyText(r.amount, r.currency),
      render: (r) => <DualCurrencyAmount value={r.amount} currency={r.currency} />,
      sortValue: (r) => r.amount,
    },
    { key: "valid_until", label: "Valid until", text: (r) => r.valid_until || "", filter: "date" },
    ...statusColumns<QtnRow>({ level: (r) => r.level || "", status: (r) => r.status || "" }),
  ];

  if (error) return <div className="state error">API error: {error}</div>;

  return (
    <>
      <FilterTable
        tableId="quotation-list"
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        onRowClick={(r) => setDetailId(r.id)}
        defaultSortKey="project_no"
        defaultSortDir="desc"
        empty="No quotations to display."
        actions={
          <button className="btn primary" onClick={() => { setPickRfqId(null); setAdding(true); }}>
            + New
          </button>
        }
      />

      {adding ? (
        <Modal title="Create & Send Customer Quotation" onClose={() => setAdding(false)} wide>
          {/* 신규 등록 대상 = Vendor 견적까지(3단계) 진행, 고객 견적 미발송 프로젝트 */}
          <ProjectPicker projects={projects.filter((p) => p.stage === 3)} rfqId={pickRfqId} onSelect={setPickRfqId} />
          <RfqProjectInfo project={projects.find((p) => p.id === pickRfqId)} />
          <CustomerQuoteAction
            rfqId={pickRfqId ?? 0}
            onDone={() => {
              setAdding(false);
              refresh();
            }}
          />
        </Modal>
      ) : null}

      {detailId !== null ? (
        <CustomerQuoteDetailModal id={detailId} onClose={() => setDetailId(null)} onChanged={refresh} />
      ) : null}
    </>
  );
}

function CustomerQuoteDetailModal({
  id,
  onClose,
  onChanged,
  inline,
}: {
  id: number;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const [d, setD] = useState<CustomerQuotationDetail | null>(null);
  const [tab, setTab] = useState<DetailTab>("edit");
  const [qtnNo, setQtnNo] = useState("");
  const [currency, setCurrency] = useState(DEFAULT_SALE_CURRENCY);
  const [costCurrency, setCostCurrency] = useState(DEFAULT_COST_CURRENCY);
  const [roundDigits, setRoundDigits] = useState<number>(DEFAULT_ROUND_DIGITS);
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [fxRate, setFxRate] = useState<number | null>(null);
  const [fxMode, setFxMode] = useState<FxMode>("auto");
  const [sentAt, setSentAt] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [status, setStatus] = useState("");
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms());
  // 견적서 헤더 문서 필드(첨부 양식) — terms JSON 안에 저장(마이그레이션 불필요).
  const [messrs, setMessrs] = useState("");
  const [attn, setAttn] = useState("");
  const [refNo, setRefNo] = useState("");
  const [items, setItems] = useState<CustomerQuoteItem[]>([]);
  const [vendorQuotes, setVendorQuotes] = useState<VendorQuoteForImport[]>([]);
  // 출처를 줄에 적기 전에 만든 견적이 안고 있는 문서 링크(Quotation.vendor_quote_id).
  // 새로 싣는 순간부터는 줄의 출처가 정본이 된다.
  const [importVqId, setImportVqId] = useState<number | "">("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [defaultMargin, setDefaultMargin] = useState(DEFAULT_MARGIN_PCT);
  const effRate = fxRate ?? USD_KRW_RATE;
  // USD·KRW 밖 통화의 교차환율(1 SGD = ? USD) — 원가 통화만이 아니라 이 견적에 실리는
  // 모든 통화(SGD 로 받은 공급사 견적 등)를 통화별로 든다. terms.cross_fx(+ 원가 통화는
  // 예전 칸 cost_fx)에 저장한다. 예전엔 EUR→USD 를 1:1 로 환산했다(712 EUR = 712 USD).
  const [crossFx, setCrossFx] = useState<CrossFx>({});
  const crossRef = useRef(crossFx);
  crossRef.current = crossFx;
  const fxAll = fxWithCross(effRate, crossFx);
  // 실을 견적의 통화 중 환율이 없는 외화는 그 자리에서 매매기준율을 받아 채운다(Pricing 에서 고칠 수 있다).
  async function ensureCross(curs: string[]): Promise<Fx> {
    const missing = curs.map((c) => (c || "").toUpperCase())
      .filter((c) => needsCross(c) && !(crossRef.current[c]?.usd && Number(crossRef.current[c]?.usd) > 0));
    if (missing.length) {
      const got = await marketCross(missing, sentAt);
      if (Object.keys(got).length) {
        const next = { ...crossRef.current, ...got };
        crossRef.current = next;
        setCrossFx(next);
      }
    }
    return fxWithCross(effRate, crossRef.current);
  }
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sync = useSourceSync(items, vendorQuotes, setItems, setMsg, setErr);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dlBusy, setDlBusy] = useState(false);
  const [dlErr, setDlErr] = useState<string | null>(null);
  // 편집 권한 = 역할 권한(rfq.edit) × 담당(PIC) 소유권. 없으면 읽기전용.
  const canEditThis = can("rfq", "edit") && canEditDeal(d?.assignee_id);
  // 읽기모드에선 권한이 있어도 폼을 잠근다(같은 DOM, 껍데기만 CSS 로 벗김).
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEditThis);
  const canDeleteThis = can("rfq", "delete") && canEditDeal(d?.assignee_id);
  // 저장본을 다시 읽는 횟수(Cancel = 편집 버리기) · 다 불러와 편집을 시작할 수 있는 시점.
  const [loadSeq, setLoadSeq] = useState(0);
  const [readyKey, setReadyKey] = useState<string | null>(null);

  useEffect(() => {
    setReadyKey(null);
    const ready = `${id}:${loadSeq}`;
    fetchCustomerQuotationDetail(id)
      .then((data) => {
        setD(data);
        setQtnNo(data.qtn_no || "");
        setCurrency(data.currency || DEFAULT_SALE_CURRENCY);
        // cost_currency 컬럼이 생기기 전 견적은 원가·판매가 같은 통화였다 — 그때는 판매 통화를 따른다.
        setCostCurrency(data.cost_currency || data.currency || DEFAULT_COST_CURRENCY);
        setRoundDigits(
          typeof data.round_digits === "number" ? data.round_digits : DEFAULT_ROUND_DIGITS
        );
        // 저장해 둔 Pricing 마진. 이 컬럼이 생기기 전 견적은 값이 없어 품목 마진에서 되살린다.
        setDefaultMargin(
          typeof data.margin_pct === "number" ? data.margin_pct : itemsMargin(data.items) ?? DEFAULT_MARGIN_PCT
        );
        setDiscountPct(Number(data.discount_pct || 0));
        setFxRate(typeof data.fx_rate === "number" ? data.fx_rate : null);
        setFxMode(typeof data.fx_rate === "number" ? "manual" : "auto");
        const sent = toLocalDt(data.sent_at || data.sent_date);
        setSentAt(sent);
        // 기한이 비어 있던 옛 견적은 열 때 기본값(발송일 +30일)으로 채워 보여준다.
        setValidUntil(data.valid_until || defaultValidUntil(sent));
        setStatus(data.status || "");
        // Payment Terms 미입력이면 고객 정보에 등록된 기본 결제조건으로 채운다(수정 가능).
        setTerms(withDefaultTerms(seedPaymentTerms(data.terms, data.default_payment_terms)));
        // 저장해 둔 원가 교차환율(1 EUR = ? USD). 저장본이 있으면 그 값 그대로(직접입력으로 연다) —
        // 열 때마다 오늘 시세로 바뀌면 보낸 견적의 단가가 달라진다.
        setCrossFx(readCrossFx(data.terms));
        // 헤더 문서 필드 — terms JSON 에 저장한 값(Attn 은 미입력 시 담당자 이름 시드).
        setMessrs((data.terms as { messrs?: string })?.messrs || "");
        setAttn((data.terms as { attn?: string })?.attn || "");
        setRefNo((data.terms as { ref_no?: string })?.ref_no || "");
        setItems(data.items || []);
        // 문서에 걸려 있던 원가 출처(옛 견적) — 줄에 출처가 적히기 전에 저장된 것이다.
        const legacyId = typeof data.vendor_quote_id === "number" ? data.vendor_quote_id : "";
        setImportVqId(legacyId);
        setMsg(null);
        setErr(null);
        if (data.rfq_id) {
          fetchRfqVendorQuotes(data.rfq_id)
            .then((r) => {
              setVendorQuotes(r.vendor_quotes);
              // 그 링크를 줄로 옮겨 적는다 — 옛 견적도 "이 원가가 어디서 왔나"를 표와
              // 출처 띠에서 그대로 읽을 수 있게(맞는 줄에만 적고 값은 건드리지 않는다).
              const vq = legacyId === "" ? undefined : r.vendor_quotes.find((v) => v.id === legacyId);
              if (!vq) return;
              const cur = data.cost_currency || data.currency || DEFAULT_COST_CURRENCY;
              setItems((prev) => attributeLegacySource(prev, vq, cur).items);
            })
            .catch(() => setVendorQuotes([]))
            // 옛 링크를 줄로 옮겨 적은 뒤를 저장본으로 — 그 보정이 "고친 것"으로 잡히지 않게.
            .finally(() => setReadyKey(ready));
        } else {
          setVendorQuotes([]);
          setReadyKey(ready);
        }
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Error"));
  }, [id, loadSeq]);

  // 되돌리기 이력 — 품목과 가격 설정을 한 덩어리로(통화만 되돌리고 품목을 두면 숫자가 틀어진다).
  const hist = useEditHistory(
    { items, costCurrency, currency, roundDigits, fxRate, defaultMargin, discountPct, crossFx: usedCross(crossFx, costCurrency, items, currency) },
    (v) => {
      setItems(v.items);
      setCrossFx((p) => ({ ...p, ...v.crossFx }));
      setCostCurrency(v.costCurrency);
      setCurrency(v.currency);
      setRoundDigits(v.roundDigits);
      setFxRate(v.fxRate);
      setDefaultMargin(v.defaultMargin);
      setDiscountPct(v.discountPct);
    },
    readyKey
  );
  // 저장본과 달라졌나 — 폼 전체. Cancel·닫기·미리보기가 이것을 보고 묻는다.
  const { dirty, markClean } = useDirty(
    { qtnNo, currency, costCurrency, roundDigits, defaultMargin, discountPct, fxRate, sentAt,
      validUntil, status, terms, messrs, attn, refNo, items, crossFx: usedCross(crossFx, costCurrency, items, currency) },
    readyKey
  );
  // Cancel = 편집을 버리고 저장본으로. 단계 화면(inline)에서는 창이 그대로라 다시 읽는다.
  function cancelEdit() {
    if (!confirmDiscard(dirty)) return;
    if (inline) setLoadSeq((n) => n + 1);
    else onClose();
  }
  function guardedClose() {
    if (confirmDiscard(dirty)) onClose();
  }

  // 옵션(대안)이 있으면 대표(첫) 옵션만 센다 — 택일하는 안을 더한 금액은 팔 값이 아니다.
  const total = countedItems(items).reduce((sum, it) => sum + Number(it.amount || 0), 0);
  // 센트 아래 꼬리(4,300.0000001)를 남기지 않는다 — 금액으로 할인을 넣으면 율이 무한소수가 된다.
  const finalTotal = Math.round(total * (1 - Number(discountPct || 0) / 100) * 100) / 100;

  // 헤더 문서 필드(Attn/Messrs/Ref No.)는 terms JSON 에 함께 저장한다.
  const termsForSave = (): QuotationTerms => withCostFx({ ...terms, messrs, attn, ref_no: refNo }, costCurrency, crossFx, items, currency);

  // 현재 편집값을 서버에 저장(모달은 닫지 않음). save()·미리보기가 공유.
  async function persist() {
    await updateCustomerQuotation(id, {
      qtn_no: qtnNo,
      currency,
      cost_currency: costCurrency,
      round_digits: roundDigits,
      margin_pct: defaultMargin,
      discount_pct: discountPct,
      fx_rate: fxRate,
      sent_at: sentAt,
      valid_until: validUntil,
      status,
      terms: termsForSave(),
      items,
      // 원가 출처 링크 — 줄에 적힌 출처가 하나면 그 하나, 여럿이면 null(문서 한 장에
      // 벤더 하나를 매다는 자리라 셋을 담을 수 없다. 셋은 줄에 적혀 있다).
      vendor_quote_id: docSourceId(items, importVqId === "" ? null : importVqId),
    });
    markClean();
    onChanged();
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await persist();
      if (d?.rfq_id) promptDriveSave(driveRequest());
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  const driveRequest = (note = "") =>
    quotationDriveRequest({ id, rfqId: d?.rfq_id ?? 0, no: qtnNo || d?.qtn_no || "", vessel: d?.vessel }, note);

  // 인증 GET 으로 문서 blob 을 받아온다(다운로드 엔드포인트는 Bearer 토큰 필요).
  async function fetchDocBlob(format: "pdf" | "xlsx"): Promise<Blob> {
    const url = format === "xlsx" ? quotationXlsxUrl(id, "quotation") : quotationPdfUrl(id, "quotation");
    const res = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error("문서를 생성할 수 없습니다.");
    return res.blob();
  }

  function saveBlob(blob: Blob, format: "pdf" | "xlsx") {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = docFileName(qtnNo || d?.qtn_no || "Quotation", d?.vessel, format);
    a.click();
    URL.revokeObjectURL(objUrl);
  }

  // Preview: 문서는 서버의 저장본으로 만든다. 예전엔 미리보기 전에 말없이 저장해서,
  // 미리보기만 눌러 봐도 편집이 저장되고 Cancel 로 되돌릴 수 없었다 — 이제는 고친 게
  // 있으면 저장할지 묻는다(아니오 = 저장본 그대로 미리보기).
  async function openPreview() {
    const saveFirst = canWriteNow && dirty && window.confirm(
      "Save your changes before previewing?\n" +
      "OK = save and preview · Cancel = preview the last saved version\n\n" +
      "미리보기 전에 변경 사항을 저장할까요? (취소 = 저장본으로 미리보기)"
    );
    setDlBusy(true);
    setDlErr(null);
    try {
      if (saveFirst) await persist();
      const blob = await fetchDocBlob("pdf");
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (e) {
      setDlErr(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setDlBusy(false);
    }
  }

  function closePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  }

  // 미리보기 모달의 다운로드 — 이미 저장된 상태이므로 blob 만 받아 저장한다.
  async function downloadDoc(format: "pdf" | "xlsx") {
    setDlBusy(true);
    setDlErr(null);
    try {
      const blob = await fetchDocBlob(format);
      saveBlob(blob, format);
      // 다운로드 = 발행 — 그 파일을 드라이브 02 QTN 에도 남긴다(미리보기는 남기지 않는다).
      archiveIssuedDoc(blob, `${qtnNo || d?.qtn_no || "Quotation"}.${format}`, `qtn:${id}`, "quotation");
    } catch (e) {
      setDlErr(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDlBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this quotation?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteCustomerQuotation(id);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  // 고른 공급사 견적들을 품목표에 싣는다 — 한 장이면 예전과 같고, 여러 장이면 합쳐 담는다.
  async function loadVendorQuotes(ids: number[], mode: MergeMode) {
    const fx = await ensureCross(vendorQuotes.filter((q) => ids.includes(q.id)).map((q) => q.currency || ""));
    const r = mergeVendorQuotes({
      quotes: vendorQuotes, ids, mode, existing: items,
      defaultMargin, saleCurrency: currency, costCurrency, roundDigits, rate: fx,
    });
    setMergeOpen(false);
    if ("err" in r) {
      setMsg(null);
      setErr(r.err);
      return;
    }
    setItems(r.items);
    setCostCurrency(r.costCurrency);
    // 거래조건은 고른 견적들이 **모두 같게** 적은 것만 옮긴다(한 장이면 그 한 장 전부).
    // 세 곳이 서로 다르게 적은 조건을 겹쳐 쓰면 마지막 한 곳의 조건이 고객에게 나간다 —
    // 그런 칸은 그대로 두고, 같은 값(DESMI 두 건의 "Shanghai, China")은 옮긴다.
    setTerms((prev) => mergeTermsFromVendorQuote(prev, agreedTerms(vendorQuotes.filter((v) => ids.includes(v.id)))));
    // 견적 유효기간 — 벤더 견적의 유효기간을 따라간다(여러 장이면 가장 이른 날: 그 뒤엔 원가가 안 지켜진다).
    const vu = earliestValidUntil(vendorQuotes.filter((v) => ids.includes(v.id)));
    if (vu) setValidUntil(vu);
    // 옛 문서 링크는 여기서 손을 뗀다 — 이제 출처는 줄에 적혀 있다.
    setImportVqId("");
    setMsg(r.msg);
    // 품목은 들어왔지만 기본 마진이 계산 불가 값이면 단가가 원가 그대로 들어온다 — 알려 준다.
    setErr(marginRangeError(defaultMargin));
  }

  // 잘못 부른 견적을 한 번에 되돌린다 — 그 출처에서 온 줄만 걷어낸다.
  function dropSource(vqId: number) {
    const gone = costSources(items).find((x) => x.vq_id === vqId);
    setItems(withoutSource(items, vqId));
    setErr(null);
    setMsg(gone ? `Removed ${gone.lines} line(s) loaded from ${gone.vendor} (${gone.vq_no || "—"}).` : null);
  }
  // 3단계 받은 견적의 총액 할인을 이미 실린 줄의 원가에 입힌다(마진 유지, 단가만 다시).
  async function applySourceDiscount(vqId: number, pct: number) {
    const fx = await ensureCross(vendorQuotes.filter((q) => q.id === vqId).map((q) => q.currency || ""));
    const r = applyVendorDiscount(items, vqId, pct, costCurrency, currency, roundDigits, fx);
    setItems(r.items);
    setErr(null);
    setMsg(r.changed ? `Applied the vendor's ${pct}% discount to ${r.changed} line(s) — costs and prices updated, margins kept. Save to keep.` : null);
  }

  // 3단계에서 줄마다 고른 매입처를 그대로 이 견적에 싣는다. 벤더가 여럿이어도 고객이
  // 받는 견적서는 한 장이라, 여기서 그 여러 곳이 한 줄씩 제자리에 선다.
  async function importAwardedLines() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const rid = d?.rfq_id || 0;
      if (!rid) {
        setErr("This quotation is not linked to a project, so there are no awarded lines to load.");
        return;
      }
      const aw = await fetchAwardedItems(rid);
      if (!aw.items.length) {
        setErr("No lines have been awarded yet — pick a vendor per line in stage 3 (⊞ Compare & award).");
        return;
      }
      // 한 통화면 원가 통화를 그 통화로 맞춘다. 여러 통화에 걸치면 지금 원가 통화로
      // 줄마다 환산해 싣는다 — 환율이 없는 통화가 끼면 마진이 틀어지므로 먼저 말하고 멈춘다.
      const cur = aw.currencies.length === 1 ? aw.currencies[0] || costCurrency : costCurrency;
      const fx = await ensureCross([...aw.currencies, cur]);
      const noRate = aw.currencies.filter((c) => !canConvert(c, cur, fx));
      if (noRate.length) {
        setErr(
          `No exchange rate from ${noRate.join(", ")} to ${cur} — set the cost currency to one of the awarded currencies, or enter the rate.`
        );
        return;
      }
      setCostCurrency(cur);
      setItems(customerQuoteItemsFromAwards(aw.items, defaultMargin, cur, currency, roundDigits, fx));
      const vendors = aw.by_vendor.map((g) => g.vendor).filter(Boolean);
      setMsg(
        `Loaded ${aw.items.length} awarded line(s) from ${vendors.length} vendor(s): ${vendors.join(" · ")}`
        + (aw.currencies.length > 1 ? ` — ${aw.currencies.join(" · ")} converted to ${cur}.` : ".")
      );
      setErr(marginRangeError(defaultMargin));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load the awarded lines");
    } finally {
      setBusy(false);
    }
  }

  // Pricing 밴드에 입력한 값(원가/판매 통화·환율·올림 단위·마진)을 Item list 전체에 한 번에 반영.
  function applyPricing() {
    if (items.length === 0) return;
    // 마진이 계산 불가능한 값이면 아무것도 바꾸지 않고 이유를 알린다(예전에는 마진 없이
    // 원가만 환산돼 "반영이 안 된다"로 보였다).
    const bad = marginRangeError(defaultMargin);
    if (bad) {
      setMsg(null);
      setErr(bad);
      return;
    }
    setErr(null);
    setItems((prev) => applyMarginToAll(prev, defaultMargin, costCurrency, currency, roundDigits, fxAll));
    setMsg(pricingAppliedMsg(items.length, defaultMargin, costCurrency, currency, roundDigits, effRate));
  }

  return (
    <Modal title={d ? <ModalTitle label={`Quotation — ${d.qtn_no}`} projectNo={d.project_no} /> : "Quotation details"} onClose={guardedClose} wide inline={inline}>
      {!d ? (
        <div className="state">Loading details…</div>
      ) : (
        <div className="undo-root" onKeyDownCapture={hist.onKeyDownCapture}>
          {/* 4단계는 견적서(Detail·Email) 옆에 Proforma Invoice 한 칸이 더 붙는다 —
              선급금을 먼저 받아야 하는 거래에서 P/O 전에 내보내는 청구서다.
              7단계(Delivery Readiness)의 Proforma Invoice 와 같은 한 장이라,
              어느 쪽에서 고쳐도 다른 쪽에 그대로 보인다. */}
          <DetailTabBar tab={tab} onTab={setTab} pi={!!d.rfq_id} freight={!!d.rfq_id} />
          {tab === "edit" ? (
          <>
          {!inline ? (
            <>
              <div className="form-section-title">Project info</div>
              <dl className="intl-meta">
                <BaseMetaRows info={d} />
                <div><dt>RFQ No.</dt><dd>{d.rfq_no || "—"}</dd></div>
                <div><dt>Items</dt><dd>{items.length}</dd></div>
              </dl>
            </>
          ) : null}

          <fieldset {...fieldsetProps}>
          {/* 문서 정보 — 견적 식별·일자. 4필드 한 줄. */}
          <div className="stage-card">
          <div className="form-section-title">Basic Info</div>
          {/* 원가 출처(어느 공급사 견적에서 왔나)는 여기 있던 드롭다운이 아니라 품목표 위
              출처 띠에 선다 — 한 견적서가 여러 공급사 견적을 안고 있을 수 있어, 문서 머리에
              벤더 한 곳만 걸어 두면 나머지가 화면에서 사라진다. */}
          <div className="form-grid quote-meta-grid quote-meta-grid--3">
            <div className="form-field">
              <label>Quotation No.</label>
              <input value={qtnNo} onChange={(e) => setQtnNo(e.target.value)} placeholder="KMS-QUO-2606-001" />
            </div>
            <div className="form-field">
              <label>Sent at</label>
              <input type="datetime-local" value={sentAt} onChange={(e) => setSentAt(e.target.value)} />
            </div>
            <ValidUntilField sentAt={sentAt} value={validUntil} onChange={setValidUntil} />
          </div>

          {/* 견적서 헤더 문서 필드(첨부 양식) — Messrs·Attn.·Ref No.
              User(고객)·Ship Name(선박)·Project(프로젝트명)은 딜 정보에서 자동. */}
          <div className="form-grid quote-meta-grid">
            <div className="form-field">
              <label>Messrs</label>
              <input value={messrs} onChange={(e) => setMessrs(e.target.value)} placeholder="Ms. / Mr." />
            </div>
            <div className="form-field">
              <label>Attn.</label>
              <input value={attn} onChange={(e) => setAttn(e.target.value)} placeholder="Contact person" />
            </div>
            <div className="form-field">
              <label>Ref. No.</label>
              <input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="Customer ref." />
            </div>
            <div className="form-field">
              <label>Ship Name</label>
              <input value={d.vessel || ""} readOnly disabled />
            </div>
          </div>
          </div>

          {/* 가격 설정 — 아래 Item list 단가 계산에 직접 반영되므로 표에 붙인 밴드로 둔다. */}
          <div className="pricing-band" data-undo-scope>
            <span className="pb-title">Pricing</span>
            <div className="form-field">
              <label>Cost</label>
              <CurrencyToggle
                value={costCurrency}
                onChange={(c) => { setCostCurrency(c); setItems((prev) => recomputeCustomerQuoteItems(prev, c, currency, roundDigits, fxAll)); }}
              />
            </div>
            <div className="form-field">
              <label>→ Sale</label>
              <CurrencyToggle
                value={currency}
                onChange={(c) => { setCurrency(c); setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, c, roundDigits, fxAll)); }}
              />
            </div>
            {/* USD↔KRW 환율은 KRW 가 낀 환산에서만 값에 들어간다(SGD→USD 같은 환산에서는 지워진다) —
                원가·판매 통화나 실린 줄에 KRW 가 없으면 감춘다(헷갈린다). 값은 그대로 들고 저장한다. */}
            {usesKrw(costCurrency, currency, items) ? (
              <FxRateControl
                label="FX 1 USD ="
                rate={fxRate}
                onRate={(v) => { setFxRate(v); setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, currency, roundDigits, fxWithCross(v ?? USD_KRW_RATE, crossFx))); }}
                mode={fxMode}
                onMode={setFxMode}
                date={sentAt}
              />
            ) : null}
            {/* USD·KRW 밖 통화마다 교차환율 — 원가 통화, 견적서 줄의 출처 통화, 이 딜의 공급사 견적 통화. */}
            <CrossFxControls
              curs={crossCurrencies(costCurrency, items, currency)}
              cross={crossFx}
              date={sentAt}
              onRate={(c, v) => {
                const next = { ...crossRef.current, [c]: { usd: v, mode: crossRef.current[c]?.mode ?? "auto" } };
                crossRef.current = next;
                setCrossFx(next);
                setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, currency, roundDigits, fxWithCross(effRate, next)));
              }}
              onMode={(c, m) => {
                const next = { ...crossRef.current, [c]: { usd: crossRef.current[c]?.usd ?? null, mode: m } };
                crossRef.current = next;
                setCrossFx(next);
              }}
            />
            <div className="form-field">
              <label>Round up to</label>
              <RoundUnitSelect
                value={roundDigits}
                onChange={(d) => { setRoundDigits(d); setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, currency, d, fxAll)); }}
              />
            </div>
            <div className="form-field">
              <label>Margin</label>
              <input
                className={"num" + (isUnreachableMargin(defaultMargin) ? " num-bad" : "")}
                type="number"
                max={MAX_MARGIN_PCT}
                style={{ width: 64 }}
                value={defaultMargin}
                onChange={(e) => setDefaultMargin(Number(e.target.value))}
                title={`Margin on the sale price — unit price = cost ÷ (1 − margin). Must be under ${MAX_MARGIN_PCT}% (50% = twice the cost).`}
              />
              <span className="pb-unit">%</span>
              {/* 마진%가 원가의 몇 배인지 — "마진 100% = 2배"로 오해하기 쉬워 배수를 같이 보여준다. */}
              <MarginFactorHint pct={defaultMargin} />
            </div>
            {/* Apply 는 마지막 설정 줄의 오른쪽 끝(margin-left:auto) — 따로 줄을 끊으면 빈 줄이 하나 생긴다. */}
            {/* 잘못된 마진은 Apply 를 누르기 전에, 버튼 바로 옆에서 알린다. */}
            {isUnreachableMargin(defaultMargin) ? (
              <span className="pb-warn">
                Margin must stay under {MAX_MARGIN_PCT}% — it is measured on the sale price, so 50% sells at twice the cost.
              </span>
            ) : null}
            <button
              type="button"
              className="btn pb-apply"
              onClick={applyPricing}
              disabled={items.length === 0}
              title="Apply the pricing settings above to every item below"
            >
              Apply
            </button>
          </div>
          {/* 원가 출처 띠 — 이 견적서의 원가가 어디서 왔는지(공급사 견적별 줄 수·매입액).
              합쳐 담을 수 있게 된 뒤로 매입처가 한 곳이라는 보장이 없어, 그 사실이 품목표
              바로 위에 늘 서 있어야 한다. */}
          <QuoteSourceBand
            sources={costSources(items)}
            manual={manualLines(items)}
            legacy={legacySourceChip(items, vendorQuotes, importVqId)}
            costCurrency={costCurrency}
            onDrop={canWriteNow ? dropSource : undefined}
            discounts={vqDiscounts(vendorQuotes)}
            onApplyDiscount={canWriteNow ? applySourceDiscount : undefined}
            onOpen={canWriteNow ? () => setMergeOpen(true) : undefined}
            onSync={canWriteNow ? sync.open : undefined}
            disabled={!canWriteNow}
          />
          {sync.modal}
          <div className="undo-root" data-undo-scope>
          <CustomerQuoteItemEditor
            rfqId={d?.rfq_id || 0}
            items={items}
            onChange={setItems}
            currency={currency}
            costCurrency={costCurrency}
            roundDigits={roundDigits}
            rate={effRate}
            fx={fxAll}
            decimals={terms.decimals ?? null}
            onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d }))}
            headerActions={
              <>
                <UndoRedoButtons hist={hist} />
                {/* 받은 견적을 골라 싣는다 — 한 장이면 그 한 장, 여러 장이면 한 표로 합쳐. */}
                <button className="btn sm" onClick={() => setMergeOpen(true)} disabled={vendorQuotes.length === 0}
                        title={vendorQuotes.length === 0
                          ? "No vendor quote has been received for this deal yet"
                          : "Pick one or more received vendor quotes and load their lines into this quotation"}>
                  Load Vendor quote{vendorQuotes.length > 1 ? "s" : ""}
                </button>
                {/* 줄마다 매입처가 다른 딜은 이쪽 — 3단계에서 고른 결과를 그대로 싣는다. */}
                <button className="btn sm" onClick={importAwardedLines} disabled={busy}
                        title="Load the lines you awarded in stage 3 — one row per line, each at its own vendor's price">
                  Load awarded lines
                </button>
              </>
            }
          />
          </div>
          {mergeOpen ? (
            <VendorQuoteMergeModal
              quotes={vendorQuotes}
              items={items}
              costCurrency={costCurrency}
              fx={fxAll}
              onLoad={loadVendorQuotes}
              onClose={() => setMergeOpen(false)}
            />
          ) : null}
          <div className="undo-root" data-undo-scope>
          <DiscountSummary
            subtotal={total}
            discountPct={discountPct}
            onDiscountChange={setDiscountPct}
            currency={currency}
            rate={effRate}
          />
          </div>
          <TermsEditor terms={terms} onChange={setTerms} rfqId={d?.rfq_id ?? null} clauses suggest={vendorTermSuggest(vendorQuotes)} clauseContext={{ validUntil, quoteDate: sentAt }} />
          </fieldset>
          <div className="form-actions stage-actions quote-editor-actions">
            <button className="btn" onClick={openPreview} disabled={busy || dlBusy}>
              {dlBusy && !previewUrl ? "Opening…" : "Preview"}
            </button>
            <DriveSaveButton
              rfqId={d.rfq_id}
              build={() => driveRequest(dirty ? "You have unsaved changes — the last saved version will be stored." : "")}
            />
            <span style={{ margin: "0 auto" }}>
              <StageTotal label="Final" value={finalTotal} currency={currency} rate={effRate} />
            </span>
            {!canEditThis && !readMode ? (
              <span className="hint-inline">{editBlockReason("rfq", d?.assignee_id)}</span>
            ) : null}
            {canDeleteThis && !readMode ? (
              <button className="btn danger" onClick={remove} disabled={busy}>Delete</button>
            ) : null}
            {/* Cancel 은 편집을 버리고 저장본을 다시 읽는 버튼이다 — 읽기모드엔 버릴 편집이
                없으니 "취소할 게 있나?" 만 묻게 된다. 나가는 길은 단계 창의 × 다. */}
            {!readMode ? (
              <button
                className="btn"
                onClick={cancelEdit}
                disabled={busy}
                title={dirty ? "Discard your changes and go back to the saved quotation" : "Nothing changed since the last save"}
              >
                Cancel
              </button>
            ) : null}
            {canWriteNow ? (
              <button className="btn primary" onClick={save} disabled={busy}>
                {busy ? "Saving…" : dirty ? "Save •" : "Save"}
              </button>
            ) : null}
          </div>
          {msg ? <span className="action-ok">{msg}</span> : null}
          {err ? <span className="action-err">{err}</span> : null}
          {dlErr && !previewUrl ? <span className="action-err">{dlErr}</span> : null}
          {previewUrl ? (
            <QuotationPreview
              filename={`${qtnNo || d?.qtn_no || "Quotation"}.pdf`}
              pdfUrl={previewUrl}
              onClose={closePreview}
              onDownloadPdf={() => downloadDoc("pdf")}
              onDownloadXlsx={() => downloadDoc("xlsx")}
              busy={dlBusy}
              err={dlErr}
            />
          ) : null}
          </>
          ) : tab === "pi" && d.rfq_id ? (
          <ProjectProformaInvoice rfqId={d.rfq_id} onChanged={onChanged} quotationId={d.id} />
          ) : tab === "freight" && d.rfq_id ? (
          <FreightPanel rfqId={d.rfq_id} canEdit={can("documents", "edit") && canEditDeal(d.assignee_id)} onChanged={onChanged} />
          ) : (
          /* 견적서 파일 생성(PDF/Excel) + 고객 이메일 발송(선택 포맷 첨부). 저장본 기준. */
          <DocSendPanel
            title="Quotation · Email to Customer"
            formats={["pdf", "xlsx"]}
            downloadUrl={(f) => (f === "xlsx" ? quotationXlsxUrl(id, "quotation") : quotationPdfUrl(id, "quotation"))}
            downloadName={(f) => docFileName(d.qtn_no || "Quotation", d.vessel, f)}
            archive={{ ref: `qtn:${id}`, doc: "quotation" }}
            onPreview={(lang) => previewQuotationEmail(id, lang)}
            onSend={(p) => sendQuotationEmail({ ...p, qtnId: id, docType: "quotation" })}
            rfqId={d.rfq_id}
            docNo={d.qtn_no}
            sentAt={d.sent_at}
            disabled={!canEditThis}
            disabledReason={!canEditThis ? editBlockReason("rfq", d?.assignee_id) : "Generated from the last saved version — save your edits first."}
            onSent={onChanged}
          />
          )}
        </div>
      )}
    </Modal>
  );
}

// 옵션 한 줄을 세그먼트별로 색·굵기를 달리해 표시한다. 기본 <select>는 옵션
// 내부 스타일링을 지원하지 않으므로 커스텀 드롭다운(ProjectSelect)에서 쓴다.
// RFQ번호=회색, 고객사=진하게, 선박명=기본, 프로젝트명=회색.
function ProjectOptionLabel({ r }: { r: RfqRow }) {
  const no = r.crfq_no || r.customer_rfq_no || `RFQ-${r.id}`;
  const vessel = r.vessel && r.vessel !== "—" ? r.vessel : "";
  const title = r.project_title || "";
  return (
    <span className="proj-label">
      <span className="proj-no">{no}</span>
      <span className="proj-sep"> · </span>
      <span className="proj-cust">{r.customer}</span>
      {vessel ? (
        <>
          <span className="proj-sep"> · </span>
          <span className="proj-vessel">{vessel}</span>
        </>
      ) : null}
      {title ? (
        <>
          <span className="proj-sep"> · </span>
          <span className="proj-title">{title}</span>
        </>
      ) : null}
    </span>
  );
}

// 각 탭 상단에 위치하는 "진행중인 프로젝트" 셀렉터. 선택한 RFQ가 2~4번 탭의 작업 대상이 된다.
// 세그먼트별 색 구분을 위해 기본 <select> 대신 커스텀 드롭다운으로 구현했다.
function ProjectSelect({
  rows,
  rfqId,
  onSelect,
}: {
  rows: RfqRow[];
  rfqId: number | null;
  onSelect: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const selected = rows.find((r) => r.id === rfqId) ?? null;

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="project-select">
      <label>Active project</label>
      <div className="proj-combo" ref={ref}>
        <button
          type="button"
          className="proj-combo-btn"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="listbox"
          aria-expanded={open}
        >
          {selected ? (
            <ProjectOptionLabel r={selected} />
          ) : (
            <span className="proj-placeholder">Select…</span>
          )}
          <span className="proj-caret" aria-hidden>
            ▾
          </span>
        </button>
        {open ? (
          <ul className="proj-combo-list" role="listbox">
            <li
              className="proj-combo-item"
              role="option"
              aria-selected={rfqId === null}
              onClick={() => {
                onSelect(null);
                setOpen(false);
              }}
            >
              <span className="proj-placeholder">Select…</span>
            </li>
            {rows.map((r) => (
              <li
                key={r.id}
                className={"proj-combo-item" + (r.id === rfqId ? " on" : "")}
                role="option"
                aria-selected={r.id === rfqId}
                onClick={() => {
                  onSelect(r.id);
                  setOpen(false);
                }}
              >
                <ProjectOptionLabel r={r} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <span className="hint-inline">No projects registered.</span>
      ) : null}
    </div>
  );
}

function VendorRfqAction({
  rfqId,
  vendors: vendorsBase,
  kmarisNo,
  seedLids,
  onDone,
}: {
  rfqId: number;
  vendors: VendorOption[];
  kmarisNo: string;
  // 소싱 보드에서 고른 줄(라인 ID). 주어지면 그 줄만 싣고 연다 — 여태는 열일곱 줄을
  // 전부 불러다 필요 없는 행을 하나씩 지워야 했다.
  seedLids?: string[] | null;
  onDone: () => void;
}) {
  // 편집 뷰와 동일한 Detail/Email 탭 구조.
  const [tab, setTab] = useState<DetailTab>("edit");
  // 편집 뷰와 동일하게 Vendor 는 1개씩 선택(여러 곳은 발신 후 "+ Send another" 로 반복).
  const [vendorId, setVendorId] = useState<number | "">("");
  // 고른 담당자들(레코드 id). 첫 사람이 대표 = 저장되는 vendor_id, 나머지는 받는 사람에 함께.
  const [contactIds, setContactIds] = useState<number[]>([]);
  // 물어보는 곳이 거래선이 아니라 제조사일 때가 있다 — 대리점이 없는 브랜드나 단종품은
  // 메이커에 직접 묻는다. 그때 수신처는 거래선 명부가 아니라 메이커 명부에서 고른다.
  const [party, setParty] = useState<"vendor" | "maker">("vendor");
  const [makerId, setMakerId] = useState<number | "">("");
  // 고른 메이커 담당자들(레코드 id) — 거래선과 같은 규약이다. 첫 사람이 대표(makerId).
  const [makerContactIds, setMakerContactIds] = useState<number[]>([]);
  const makers = useMakerOptions();
  const maker = makerId === "" ? null : makers.find((m) => m.id === makerId) ?? null;
  // 메이커 명부도 레코드 1건 = 담당자 1명이라, 거래선과 같은 두 칸(회사 → 담당자)에 싣는다.
  const makerOptsBase = useMemo<VendorOption[]>(
    () => makers.map((m) => ({
      id: m.id, name: m.name, contact: m.contact, logo: m.logo || undefined,
      email: (m.emails?.[0] || m.email || "").trim(),
    })),
    [makers]
  );
  // Contact 칸에서 바로 더한 담당자 — 명부를 다시 받기 전에도 칸에 남아 있게 얹는다.
  const [vendors, addVendorOpt] = useWithAddedContacts(vendorsBase);
  const [makerOpts, addMakerOpt] = useWithAddedContacts(makerOptsBase);
  const [to, setTo] = useState("");   // Recipient email(벤더 선택 시 자동 채움, 편집 가능)
  const [lang, setLang] = useState<"en" | "ko">("en");
  const [notes, setNotes] = useState("");
  const [previews, setPreviews] = useState<VendorRfqPreview[]>([]);
  // 선택한 프로젝트(Customer RFQ)의 품목 — 벤더에게 보낼 품목을 편집한다(행 삭제로 제외).
  const [rfqItems, setRfqItems] = useState<RfqItem[]>([]);
  // K-Maris RFQ No.는 Vendor RFQ 발신 시 vendor마다 개별로 부여된다(001·002…).
  // 같은 프로젝트라도 "Send another" 시 다음 번호가 나오므로 항상 자동/수동 토글을 노출한다.
  // (unassigned = 프로젝트에 아직 번호가 없음 → 'Create RFQ' 선발번 버튼 노출 판단용.)
  const unassigned = !kmarisNo || kmarisNo === "Not issued" || kmarisNo === "-";
  const [noMode, setNoMode] = useState<"auto" | "manual">("auto");
  const [manualNo, setManualNo] = useState("");
  const [autoNo, setAutoNo] = useState(""); // 자동채번 미리보기(다음 KMS-RFQ 번호)
  const rfqNoArg =
    noMode === "manual"
      ? { mode: "manual" as const, value: manualNo.trim() }
      : { mode: "auto" as const, value: "" };
  const [sentAt, setSentAt] = useState(nowLocalDt());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // 프로젝트 선택 시 해당 Customer RFQ의 품목 목록을 불러온다(수동 재적재 가능).
  useEffect(() => {
    if (!rfqId) {
      setRfqItems([]);
      return;
    }
    let alive = true;
    fetchRfqDetail(rfqId)
      .then((d) => {
        if (!alive) return;
        const all = d.items || [];
        // 보드에서 고른 줄이 있으면 그것만 — 딜의 순서는 그대로 지킨다.
        const pick = seedLids && seedLids.length ? new Set(seedLids) : null;
        setRfqItems(pick ? all.filter((it) => it.lid && pick.has(it.lid)) : all);
      })
      .catch(() => { if (alive) setRfqItems([]); });
    return () => { alive = false; };
  }, [rfqId, seedLids]);

  // 다음 자동채번 번호(vendor별 고유)를 미리 불러와 토글에서 보여준다.
  useEffect(() => {
    let alive = true;
    fetchNextRfqNo().then((r) => { if (alive) setAutoNo(r.rfq_no); }).catch(() => undefined);
    return () => { alive = false; };
  }, [rfqId]);

  // "Load customer RFQ" — Customer RFQ 품목으로 다시 채운다(편집·삭제 후 원복용).
  // 고객 RFQ에 노트가 있으면 "Note to vendor" 초안으로도 함께 불러온다(빈 노트로 덮어쓰진 않음).
  function loadCustomerRfqItems() {
    if (!rfqId) return;
    fetchRfqDetail(rfqId)
      .then((d) => {
        // 보드에서 좁혀 들어왔더라도 이 버튼은 늘 딜 전체를 되돌린다 — 되돌릴 곳이
        // 없으면 좁혀 놓은 화면에서 빠져나갈 길이 없다.
        setRfqItems(d.items || []);
        if (d.notes) setNotes(d.notes);
      })
      .catch(() => undefined);
  }

  // 실제 내용이 있는 품목만 벤더에게 보낸다(행을 삭제해 제외).
  const effectiveItems = rfqItems
    .map(({ part_no, description, type, serial_no, qty, unit, remark, row_kind, lid }) => ({
      part_no: part_no || "",
      description: description || "",
      type: type || "",
      serial_no: serial_no || "",
      qty: qty || 0,
      unit: unit || "",
      remark: remark || "",
      // 옵션 구분행 표식 — 빠뜨리면 나눠 둔 옵션이 발신 문서에서 풀린다.
      row_kind: row_kind || "",
      // 라인 ID — 이 벤더에게 물어본 줄이 딜의 어느 줄인지. 벤더별로 줄을 갈라 보내는
      // 순간 품번·줄 순서로는 되찾을 수 없어, 이 이름이 유일한 실이 된다.
      lid: lid || "",
    }))
    .filter((it) => it.part_no || it.description || it.qty);

  function patchItem(i: number, key: keyof RfqItem, value: string) {
    setRfqItems((prev) =>
      prev.map((it, idx) =>
        idx === i
          ? { ...it, [key]: key === "qty" && !isOptionRow(it) ? parseAmountInput(value) || 0 : value }
          : it
      )
    );
  }
  const blankItem = (): RfqItem => ({
    part_no: "", description: "", qty: 1, unit: "", unit_price: null, amount: null, remark: "",
  });
  const itemSel = useRowSelection(rfqItems.length);
  // 새 품목은 고른 행 바로 아래에 — 선택이 없으면 맨 끝(insertRowBelowSelection).
  function addItem() {
    setRfqItems((prev) => insertRowBelowSelection(prev, itemSel, blankItem()));
  }
  // 옵션(대안) 구분행 — 제목이 묶을 품목들보다 위에 선다(insertOptionRow).
  function addItemOption() {
    const row: RfqItem = { ...blankItem(), row_kind: OPTION_ROW_KIND, description: "", qty: 0, unit: "" };
    setRfqItems((prev) => insertOptionRow(prev, itemSel, row, hasOptions(prev)));
    itemSel.clear();
  }
  const itemGridCols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "part_no", label: "Part No." },
    { key: "description", label: "Description", phone: true },
    { key: "type", label: "Type" },
    { key: "serial_no", label: "Serial No." },
    { key: "qty", label: "Qty", phone: true },
    { key: "unit", label: "Unit" },
    { key: "remark", label: "Remark" },
  ];
  const grid = useItemGrid("vrfq-items", itemGridCols);
  // 옵션 제목행 <td colSpan> 이 덮을 칸 수 — 숨긴 컬럼을 빼고 센다.
  const itemColSpan = grid.cols.filter((c) => c.fixed || !grid.layout.hidden.has(c.key)).length;
  // fields 순서 = 아래 itemKeys.cell(i, 0..6) 열 번호.
  const itemKeys = useItemGridKeys<RfqItem>({
    items: rfqItems,
    onChange: setRfqItems,
    fields: ["part_no", "description", "type", "serial_no", "qty", "unit", "remark"],
    numeric: ["qty"],
    blank: blankItem,
    headers: ["Part No.", "Description", "Type", "Serial No.", "Qty", "Unit", "Remark"],
    sel: itemSel,
  });
  function deleteSelectedItems() {
    if (itemSel.count === 0) return;
    setRfqItems((prev) => prev.filter((_, idx) => !itemSel.selected.has(idx)));
    itemSel.clear();
  }

  // 담당자 선택 → 그 사람들의 주소를 Recipient email 로 자동 채움(편집 뷰와 동일 동작).
  // 여럿을 골라도 발신은 한 건이다 — 대표(첫 사람)가 이 Vendor RFQ 의 벤더로 저장되고,
  // 나머지는 받는 사람 주소에 함께 실린다.
  function pickContacts(ids: number[], list: VendorOption[] = vendors) {
    setContactIds(ids);
    setVendorId(ids[0] ?? "");
    setTo(vendorContactEmails(list, ids));
  }

  // 수신처 종류를 바꾸면 반대쪽 선택은 지운다 — 화면에 보이지 않는 선택이 남아 있다가
  // 엉뚱한 곳으로 발신되지 않도록.
  function switchParty(next: "vendor" | "maker") {
    if (next === party) return;
    setParty(next);
    setContactIds([]);
    setVendorId("");
    setMakerId("");
    setMakerContactIds([]);
    setTo("");
    setPreviews([]);
  }

  // 메이커 담당자 선택 — 여기서는 명부만 고른다(거래선으로 심는 것은 실제로 필요해지는
  // 순간). 여럿을 고르면 그 주소들이 받는 사람에 함께 실린다(거래선과 같다).
  function pickMakerContacts(ids: number[], list: VendorOption[] = makerOpts) {
    setMakerContactIds(ids);
    setMakerId(ids[0] ?? "");
    setVendorId("");          // 앞서 심어 둔 거래선이 있으면 다시 해석한다
    setContactIds([]);
    setPreviews([]);
    setTo(vendorContactEmails(list, ids));
  }

  /** 발신에 쓸 거래선 id. 메이커를 골랐으면 그 회사를 거래선 명부에도 세우고(멱등)
   *  그 id 를 돌려준다 — 견적 수신·P/O·지급이 모두 거래선을 타고 흐르기 때문이다.
   *  고르기만 한 단계에서는 아무것도 심지 않는다: 마음을 바꾼 선택이 명부에 남지 않게. */
  async function ensureVendorId(): Promise<number | null> {
    if (vendorId !== "") return vendorId;
    if (party === "maker" && makerId !== "") {
      const r = await registerMakerAsVendor(makerId);
      setVendorId(r.vendor.id);
      setContactIds([]);
      return r.vendor.id;
    }
    return null;
  }

  // 고른 것이 무엇이든 "물어볼 곳"이 정해졌는가 — 버튼을 열고 닫는 기준.
  const hasRecipient = party === "maker" ? makerId !== "" : vendorId !== "";

  // RFQ 생성 — 케이마리스 RFQ No. 단독 발번(자동생성 / 직접 입력)
  async function generateRfqNo() {
    if (noMode === "manual" && !manualNo.trim()) {
      setErr("Enter the K-Maris RFQ No. or switch to Auto-generate.");
      return;
    }
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const r = await assignRfqNo(
        rfqId,
        noMode === "manual" ? { mode: "manual", rfq_no: manualNo.trim() } : { mode: "auto" }
      );
      setMsg(`K-Maris RFQ No. saved: ${r.rfq_no}`);
      onDone(); // 목록 새로고침 → 발급 상태 반영
    } catch (e) {
      setErr(e instanceof Error ? e.message : "RFQ creation failed");
    } finally {
      setBusy(false);
    }
  }

  async function makePreview() {
    if (!hasRecipient) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const vid = await ensureVendorId();
      if (vid === null) {
        setErr("Select a vendor or a maker.");
        return;
      }
      const r = await previewVendorRfq(rfqId, [vid], lang, notes, rfqNoArg, effectiveItems);
      // 받는 사람은 이 화면에서 고른 담당자들이 정본이다 — 서버 미리보기는 대표 한 명의
      // 주소만 알고 있어, 그대로 두면 함께 고른 담당자가 발송에서 조용히 빠진다.
      setPreviews(r.previews.map((p) => (p.vendor_id === vid && to.trim() ? { ...p, to } : p)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Preview generation failed");
    } finally {
      setBusy(false);
    }
  }

  function patchPreview(i: number, key: keyof VendorRfqPreview, value: string) {
    setPreviews((prev) =>
      prev.map((p, idx) => (idx === i ? { ...p, [key]: value } : p))
    );
  }

  async function downloadXlsx(p: VendorRfqPreview) {
    // POST 로 선택·편집한 품목을 함께 보내 XLSX 양식에 반영한다.
    const res = await fetch(vendorRfqXlsxUrl(rfqId, p.vendor_id), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${getToken()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ items: effectiveItems }),
    });
    if (!res.ok) {
      setErr("XLSX download failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = p.xlsx_filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // 발신 완료 — 선택한 Vendor의 RFQ 발신을 기록(이메일 생성 여부와 무관). 초안이 있으면 그 내용을 함께 보낸다.
  async function sendAll() {
    if (!hasRecipient) {
      setErr("Select a vendor or a maker.");
      return;
    }
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      // 메이커에 직접 보낸 건이면 이 순간 그 회사가 거래선 명부에도 선다 — 다음 단계
      // (견적 수신·P/O·지급)가 딛고 설 자리가 그것뿐이라서다.
      const vid = await ensureVendorId();
      if (vid === null) {
        setErr("Select a vendor or a maker.");
        return;
      }
      const p = previews.find((x) => x.vendor_id === vid);
      const items = [{
        vendor_id: vid,
        to: p?.to ?? to ?? "",
        subject: p?.subject ?? "",
        body: p?.body ?? "",
      }];
      const r = await sendVendorRfq(rfqId, items, rfqNoArg, sentAt || undefined, effectiveItems);
      setMsg(`K-Maris RFQ No. ${r.rfq_no || "-"} · sent (${r.saved} Vendor RFQ recorded)`);
      setPreviews([]);
      pickContacts([]);
      setMakerId("");
      setMakerContactIds([]);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Send failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DetailTabBar tab={tab} onTab={setTab} />
      {tab === "edit" ? (
      <>
      {/* 고르기 전에 "이 품목을 다루는 곳"을 먼저 짚어 준다(연관 낱말은 카드에 적힌다).
          거래선과 메이커가 한 목록에서 겨룬다 — 어느 쪽 카드를 고르든 아래 칸이 따라간다. */}
      {(
        <VendorSuggest
          rfqId={rfqId}
          value={vendorId}
          makerValue={makerId}
          onPick={(v) => {
            const ids = v.contact_ids?.length ? v.contact_ids : [v.id];
            // 메이커 카드면 아래를 Maker 로 돌려 그 회사 담당자를 고른다(직접 문의).
            if (v.party === "maker") {
              setParty("maker");
              pickMakerContacts(ids);
            } else {
              setParty("vendor");
              setMakerId("");
              setMakerContactIds([]);
              pickContacts(ids);
            }
          }}
        />
      )}

      {/* 물어보는 곳이 늘 거래선인 것은 아니다 — 대리점이 없는 브랜드나 단종품은
          제조사에 직접 묻는다. 두 명부는 서로를 대신하지 못해 고르는 자리를 나눈다. */}
      <div className="items-head party-head">
        <div className="form-section-title">
          {party === "maker" ? "This maker send info" : "This vendor send info"}
        </div>
        <div className="seg-toggle" role="group" aria-label="Who we ask">
          <button
            type="button"
            className={party === "vendor" ? "on" : ""}
            onClick={() => switchParty("vendor")}
          >
            Vendor
          </button>
          <button
            type="button"
            className={party === "maker" ? "on" : ""}
            onClick={() => switchParty("maker")}
          >
            Maker
          </button>
        </div>
      </div>

      <div className="form-grid">
        {party === "maker" ? (
          /* 메이커도 회사로 한 번, 담당자는 그 안에서 따로(여럿 가능) 고른다 — 명부가
             거래선과 같이 담당자 한 명이 한 줄이다. */
          <VendorContactFields
            label="Maker"
            vendors={makerOpts}
            value={makerContactIds}
            onChange={(ids) => pickMakerContacts(ids)}
            addKind="makers"
            onContactAdded={(opt, ids) => {
              addMakerOpt(opt);
              invalidateCache("settings-makers");
              pickMakerContacts(ids, [...makerOpts, opt]);
            }}
          />
        ) : (
          /* 벤더는 회사로 한 번, 담당자는 그 안에서 따로(여럿 가능) 고른다. */
          <VendorContactFields
            vendors={vendors}
            value={contactIds}
            onChange={(ids) => pickContacts(ids)}
            addKind="vendors"
            onContactAdded={(opt, ids) => {
              addVendorOpt(opt);
              pickContacts(ids, [...vendors, opt]);
            }}
          />
        )}
        <div className="form-field">
          <label>K-Maris RFQ No.</label>
          {noMode === "auto" ? (
            <select value="auto" onChange={(e) => { if (e.target.value === "manual") setNoMode("manual"); }}>
              <option value="auto">{autoNo ? `${autoNo} (auto)` : "Auto-generate"}</option>
              <option value="manual">Manual entry…</option>
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input value={manualNo} onChange={(e) => setManualNo(e.target.value)} placeholder="KMS-RFQ-…" autoFocus style={{ flex: 1 }} />
              <button type="button" className="btn sm" onClick={() => setNoMode("auto")} title="Use auto number">auto</button>
            </div>
          )}
        </div>
        <div className="form-field">
          <label>Recipient email</label>
          <input
            value={to}
            onChange={(e) => setTo(e.target.value)}
            list={party === "maker" && maker ? "vrfq-maker-emails" : undefined}
          />
          {/* 한 담당자에게 주소가 여럿이면 여기서 고른다(기술문의 창구·본사). */}
          {party === "maker" && maker ? (
            <datalist id="vrfq-maker-emails">
              {(maker.emails || []).map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          ) : null}
        </div>
        <div className="form-field">
          <label>Sent at</label>
          <input
            type="datetime-local"
            value={sentAt}
            onChange={(e) => setSentAt(e.target.value)}
          />
        </div>
      </div>
      {/* 제조사에 직접 물으면 그 회사가 거래선 명부에도 한 줄 선다 — 견적 수신·P/O·
          지급이 거래선을 타고 흐르기 때문이다. 실제로 이 딜에 쓰이는 순간(초안 생성·
          발신 기록)에 심어지므로, 고르기만 하고 그만두면 명부는 그대로다. */}
      {party === "maker" ? (
        <span className="hint-inline">
          {/* 방금 약식 등록한 메이커는 명부(makers)를 다시 받기 전이라 makerOpts 에서 이름을 찾는다. */}
          {makerId !== ""
            ? `${maker?.name || makerOpts.find((o) => o.id === makerId)?.name || "This maker"} joins the vendor list once you draft the email or mark this as sent — the quote, P/O and payment that follow all run through a vendor. Picking it here alone changes nothing.`
            : "Pick the manufacturer you are asking directly. If it is not listed, add it with “+ New maker” at the bottom of the Maker list."}
        </span>
      ) : null}
      {rfqId ? (
        <>
          <div className="items-head">
            <div className="form-section-title">Item list</div>
            <div className="items-head-actions">
              <button className="btn sm" onClick={loadCustomerRfqItems}>Load customer RFQ</button>
              <ItemColsButton grid={grid} />
              <ItemGridHint />
          <CopyRowsButton grid={itemKeys} sel={itemSel} />
              <MoveRowsButtons items={rfqItems} sel={itemSel} onChange={setRfqItems} />
              <DeleteSelectedButton sel={itemSel} onDelete={deleteSelectedItems} />
              <button
                type="button"
                className="btn sm"
                title="Insert an option divider — above the selected row, or at the top of the list."
                onClick={addItemOption}
              >
                {itemSel.count > 0 ? "+ Option above" : "+ Option"}
              </button>
              <button
                className="btn sm items-head-add"
                title={itemSel.count > 0 ? "Insert a row below the selected row" : "Add a row at the end"}
                onClick={addItem}
              >
                {itemSel.count > 0 ? "+ Add below" : "+ Add"}
              </button>
            </div>
          </div>
          <div className="table-wrap compact item-box">
            <ItemGridStyle grid={grid} />
            <table className={`mini wide lead-tools ${grid.tableClass}`}>
              <thead>
                <tr>
                  <ItemSelectHeaderCell count={rfqItems.length} sel={itemSel} />
                  <th className="seq">No.</th>
                  <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
                  <ItemTh grid={grid} k="description">Description</ItemTh>
                  <ItemTh grid={grid} k="type">Type</ItemTh>
                  <ItemTh grid={grid} k="serial_no">Serial No.</ItemTh>
                  <ItemTh grid={grid} k="qty">Qty</ItemTh>
                  <ItemTh grid={grid} k="unit">Unit</ItemTh>
                  <ItemTh grid={grid} k="remark">Remark</ItemTh>
                </tr>
              </thead>
              <tbody>
                {rfqItems.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="mini-empty">No items (service request).</td>
                  </tr>
                ) : (
                  optionPlan(rfqItems).map((entry) => {
                    if (entry.kind === "total") return null;   // 값이 없는 표라 소계는 두지 않는다
                    const i = entry.index;
                    const it = entry.item;
                    if (entry.kind === "option")
                      return (
                        <OptionTitleRow
                          key={`o${i}`}
                          index={i}
                          sel={itemSel}
                          label={`${entry.label.split(".")[0]}.`}
                          value={it.description || ""}
                          colSpan={itemColSpan - 1}
                          onChange={(v) => patchItem(i, "description", v)}
                          cellProps={itemKeys.cell(i, 1)}
                        />
                      );
                    return (
                    <tr key={i} className={itemRowClass(i)}>
                      <ItemSelectCell index={i} sel={itemSel} />
                      <td className="seq">{entry.seq}</td>
                      <td><textarea {...itemKeys.cell(i, 0)} className="wrapcell" rows={1} value={it.part_no || ""} onChange={(e) => patchItem(i, "part_no", e.target.value)} /></td>
                      <td><textarea {...itemKeys.cell(i, 1)} className="desc" rows={1} value={it.description || ""} onChange={(e) => patchItem(i, "description", e.target.value)} /></td>
                      <td><textarea {...itemKeys.cell(i, 2)} className="wrapcell" rows={1} value={it.type ?? ""} onChange={(e) => patchItem(i, "type", e.target.value)} /></td>
                      <td><textarea {...itemKeys.cell(i, 3)} className="wrapcell" rows={1} value={it.serial_no ?? ""} onChange={(e) => patchItem(i, "serial_no", e.target.value)} /></td>
                      <td><AmountInput {...itemKeys.cell(i, 4)} className="num" value={it.qty} onChange={(e) => patchItem(i, "qty", e.target.value)} /></td>
                      <td><input {...itemKeys.cell(i, 5)} value={it.unit || ""} onChange={(e) => patchItem(i, "unit", e.target.value)} /></td>
                      <td><textarea {...itemKeys.cell(i, 6)} className="wrapcell" rows={1} value={it.remark ?? ""} onChange={(e) => patchItem(i, "remark", e.target.value)} /></td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <div className="form-field">
        <label>Note to vendor</label>
        <textarea
          className="po-textarea small"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {/* Create RFQ(선택) · 발신 완료(필수). 이메일 초안은 Email 탭에서 생성. */}
      <div className="form-actions stage-actions">
        <button className="btn" onClick={generateRfqNo} disabled={busy || !unassigned}>
          Create RFQ
        </button>
        <button className="btn primary" onClick={sendAll} disabled={busy || !hasRecipient}>
          Mark as sent
        </button>
        <span className="hint-inline">
          Create RFQ is optional; Mark as sent is required. Draft the email in the Email tab.
        </span>
      </div>
      </>
      ) : (
      <>
      <div className="po-work-note">
        <b>Generate &amp; send the email yourself</b>
        <span>Pick a Vendor (or a Maker) in the Detail tab, choose the language, generate the draft, copy subject/body, attach the Excel form, send it, then Mark as sent. The system does not send mail.</span>
      </div>
      <div className="form-grid">
        <div className="form-field">
          <label>Email language</label>
          <select value={lang} onChange={(e) => setLang(e.target.value as "en" | "ko")}>
            <option value="en">English</option>
            <option value="ko">Korean</option>
          </select>
        </div>
      </div>
      <div className="form-actions stage-actions">
        <button className="btn primary" onClick={makePreview} disabled={busy || !hasRecipient}>
          Generate email
        </button>
      </div>

      {previews.length > 0 ? (
        <div style={{ marginTop: 14 }}>
          {previews.map((p, i) => (
            <div key={p.vendor_id} className="panel" style={{ boxShadow: "none" }}>
              <div className="sub-h">{p.vendor_name}</div>
              <div className="form-grid">
                <div className="form-field">
                  <label>Recipient email</label>
                  <input value={p.to} onChange={(e) => patchPreview(i, "to", e.target.value)} />
                </div>
                <div className="form-field">
                  <label>Subject</label>
                  <input value={p.subject} onChange={(e) => patchPreview(i, "subject", e.target.value)} />
                </div>
              </div>
              <div className="form-field">
                <label>Body</label>
                <textarea
                  className="po-textarea"
                  value={p.body}
                  onChange={(e) => patchPreview(i, "body", e.target.value)}
                />
              </div>
              <button className="btn" onClick={() => downloadXlsx(p)}>
                Download quote form XLSX
              </button>
            </div>
          ))}
          <div className="form-actions">
            <button className="btn" onClick={() => setPreviews([])}>
              Close draft
            </button>
          </div>
        </div>
      ) : (
        <span className="hint-inline">No draft yet — click Generate email.</span>
      )}
      </>
      )}
      {msg ? <span className="action-ok">{msg}</span> : null}
      {err ? <span className="action-err">{err}</span> : null}
    </>
  );
}

function VendorQuoteAction({
  rfqId,
  vendorRfqs,
  onDone,
}: {
  rfqId: number;
  vendorRfqs: RfqDetailT["vendor_rfqs"];
  onDone: () => void;
}) {
  const [vrfqId, setVrfqId] = useState<number | "">("");
  const [no, setNo] = useState("");
  const [receivedAt, setReceivedAt] = useState(nowLocalDt());
  const [validUntil, setValidUntil] = useState("");
  const [currency, setCurrency] = useState(DEFAULT_COST_CURRENCY);
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<VendorQuoteItem[]>([]);
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms(null, NO_WARRANTY));
  const [fxRate, setFxRate] = useState<number | null>(null);
  const [fxMode, setFxMode] = useState<FxMode>("auto");
  const [ocrFiles, setOcrFiles] = useState<RfqSourceFile[]>([]); // Auto-fill 소스 파일 목록(영구 보관)
  // 그 파일들의 원본 — 서버에는 이름만 남으므로, 저장한 뒤 드라이브에 올릴 때까지 들고 있는다.
  const rawFiles = useRef<File[]>([]);
  const keptRaw = () => rawFiles.current.filter((f) => ocrFiles.some((o) => o.name === (f.name || "(unnamed)")));
  const [parseMsg, setParseMsg] = useState<string | null>(null);
  const scan = useScanCancel();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showOcr, setShowOcr] = useState(false); // Auto-fill 도구 접힘/펼침(1단계와 동일 포맷)
  const lm = useLineMatch(rfqId, vrfqId === "" ? null : vrfqId);

  useEffect(() => {
    if (vrfqId === "") {
      setItems([]);
      setOcrFiles([]);
      return;
    }
    setItems([]);
    setOcrFiles([]);
    setParseMsg(null);
  }, [vrfqId]);

  // 복수 파일 지원 — 여러 개를 순차 분석해 아이템을 누적한다(같은 part_no 는 병합).
  async function parseFile(input: File | FileList | null) {
    if (!input) return;
    const files = input instanceof File ? [input] : Array.from(input);
    if (!files.length) return;
    setBusy(true);
    const sig = scan.begin();
    setErr(null);
    setParseMsg(null);
    try {
      let added = 0;
      let ok = 0;
      const newFiles: RfqSourceFile[] = [];
      let next = items;
      for (const file of files) {
        const r = await orCancelled(parseVendorQuoteFile(file, sig), sig);
        if (!r) break;   // 취소 — 먼저 끝난 파일까지만 남긴다
        const parsed = r.items || [];
        // 견적서 머리글의 견적번호는 비어 있을 때만, 통화는 표에 아직 단가가 없을 때만 채운다.
        const pno = (r.vendor_quote_no || "").trim();
        if (pno) setNo((cur) => cur.trim() || pno);
        const pcur = (r.currency || "").toUpperCase();
        if (pcur && VQ_CURRENCIES.includes(pcur) && !next.some((it) => Number(it.cost_price))) setCurrency(pcur);
        // 견적서에 적힌 유효기간·거래조건(Remarks / Other Conditions)도 함께 채운다.
        const pvu = parsedValidUntil(r, receivedAt);
        if (pvu) setValidUntil(pvu);
        setTerms((t) => mergeParsedTerms(t, r));
        added += parsed.length;
        ok++;
        rawFiles.current.push(file);
        newFiles.push({
          name: file.name || "(unnamed)",
          media_type: file.type || "",
          item_count: parsed.length,
          at: nowLocalDt(),
        });
        next = accumulateVendorItems(next, parsed);
        setItems(next);
      }
      scan.end(sig);
      if (sig.aborted && !ok) {
        setParseMsg("Cancelled — nothing was filled.");
        return;
      }
      // 읽어 온 줄은 이름(lid)이 없다 — 딜의 어느 품목 줄인지 바로 짝지어 둔다.
      setItems(await lm.run(next));
      setOcrFiles((prev) => [...prev, ...newFiles]);
      setParseMsg(
        added
          ? `${sig.aborted ? "Cancelled · " : ""}Auto-filled ${added} item(s)${files.length > 1 ? ` from ${ok} files` : ""} — review and edit`
          : "Could not extract items. Enter manually or try another file."
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "File parsing failed");
    } finally {
      setBusy(scan.end(sig));
    }
  }

  // 캡쳐본 붙여넣기(Ctrl+V) → 이미지면 바로 파싱
  function handlePaste(e: React.ClipboardEvent) {
    const img = imageFromClipboard(e);
    if (img) {
      e.preventDefault();
      parseFile(img);
    }
  }

  // "Load Vendor RFQ" — 선택한 Vendor RFQ에 보낸 품목을 그대로 불러와 단가만 입력하게 한다.
  async function fillBlanksFromVendorRfq() {
    if (vrfqId === "") return;
    setBusy(true);
    setErr(null);
    setParseMsg(null);
    try {
      const d = await fetchVendorRfqDetail(vrfqId);
      const r = fillBlanksFromRfq(items, d.items || []);
      setItems(r.items);
      setParseMsg(r.rows ? `Filled blanks on ${r.rows} line(s) from Vendor RFQ — prices kept.` : "Nothing to fill — no blank Part No./Description matched.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load Vendor RFQ items");
    } finally {
      setBusy(false);
    }
  }

  async function loadVendorRfqItems() {
    if (vrfqId === "") return;
    const hasData = items.some((it) => it.part_no || it.description || Number(it.qty) || Number(it.cost_price));
    if (hasData && !confirm("Replace ALL current items (including prices) with the selected Vendor RFQ items?\n\nTo keep prices and fill only empty Part No./Description, use \"Fill blanks from RFQ\".")) return;
    setBusy(true);
    setErr(null);
    setParseMsg(null);
    try {
      const d = await fetchVendorRfqDetail(vrfqId);
      const loaded: VendorQuoteItem[] = (d.items || [])
        .filter((it) => it.part_no || it.description || it.qty)
        .map((it) => ({
          part_no: it.part_no || "",
          description: it.description || "",
          maker: "",
          origin: "",
          qty: it.qty || 1,
          unit: it.unit || "PCS",
          cost_price: null,
          lead_time: "",
          remark: it.remark || "",
          // 우리가 물어본 줄의 이름을 그대로 들고 온다 — 벤더가 답을 자기 품번으로
          // 바꿔 적어도 이 견적의 어느 줄이 딜의 어느 줄인지 흔들리지 않는다.
          lid: it.lid || "",
        }));
      setItems(loaded);
      setParseMsg(
        loaded.length
          ? `Loaded ${loaded.length} item(s) from Vendor RFQ — enter unit prices`
          : "The selected Vendor RFQ has no items."
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load Vendor RFQ items");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (vrfqId === "") return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const clean = cleanVendorQuoteItems(items);
      const amount = clean.reduce(
        (sum, it) => sum + (Number(it.cost_price || 0) * Number(it.qty || 1)),
        0
      );
      const r = await createVendorQuote(
        rfqId,
        vrfqId,
        no.trim(),
        amount,
        currency,
        clean,
        receivedAt,
        notes,
        terms,
        ocrFiles,
        fxRate,
        validUntil
      );
      promptDriveSave(vendorQuoteDriveRequest(
        { id: r.id, rfqId, no: no.trim(), vendor: vendorRfqs.find((v) => v.id === vrfqId)?.vendor ?? "" },
        keptRaw()
      ));
      rawFiles.current = [];
      setMsg(
        `Registered — ${r.vendor_quote_no}` +
          (r.unmatched ? ` · ${r.unmatched} line(s) not linked to a project item — open the quote to pick` : "")
      );
      setNo("");
      setCurrency(DEFAULT_COST_CURRENCY);
      setNotes("");
      setItems([]);
      setTerms(withDefaultTerms(null, NO_WARRANTY));
      setOcrFiles([]);
      setFxRate(null);
      setFxMode("auto");
      setVrfqId("");
      setReceivedAt(nowLocalDt());
      setValidUntil("");
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div onPaste={handlePaste}>
      {vendorRfqs.length === 0 ? (
        <span className="hint-inline">Select a project with a sent Vendor RFQ to enable saving.</span>
      ) : null}
      <>
          <div className="form-section-title">Basic Info</div>
          {/* 좌: 입력 필드 / 우: Auto-fill 도구·소스파일(CSS order 로 우측 배치). */}
          <div className="received-split">
          <aside className="received-tools">
          <div className="form-tools">
            <button
              type="button"
              className={`tool-btn${showOcr ? " on" : ""}`}
              onClick={() => setShowOcr((v) => !v)}
            >
              📄 Auto-fill
            </button>
          </div>
          {showOcr ? (
            <div className="ocr-bar">
              <span className="ocr-bar-label">📄 Vendor quote auto-fill (PDF·Excel·image)</span>
              <input
                type="file"
                multiple
                accept=".pdf,.xlsx,.xls,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/*"
                disabled={busy || vrfqId === ""}
                onChange={(e) => {
                  parseFile(e.target.files);
                  e.target.value = "";
                }}
              />
              {busy ? (
                <>
                  <span className="hint-inline">Analyzing…</span>
                  {scan.active ? <button type="button" className="btn sm ocr-cancel" onClick={scan.cancel}>✕ Cancel</button> : null}
                </>
              ) : parseMsg ? (
                <span className="action-ok">{parseMsg}</span>
              ) : (
                <span className="hint-inline">Select a Vendor RFQ, then upload files (multiple OK) or paste with Ctrl+V → items accumulate</span>
              )}
            </div>
          ) : null}
          <SourceFilesList
            files={ocrFiles}
            onRemove={(i) => setOcrFiles((prev) => prev.filter((_, idx) => idx !== i))}
          />
          </aside>
          {/* 좌측: 입력 필드(세로 1열, 성격별 그룹 스택). */}
          <div className="received-fields">
            <div className="form-field">
              <label>Select Vendor RFQ</label>
              {/* 옵션 라벨이 벤더명이라 벤더 로고를 함께 보여준다(값은 Vendor RFQ id). */}
              <VendorSelect
                value={vrfqId}
                options={[...vendorRfqs]
                  .sort((a, b) => (b.round ?? 1) - (a.round ?? 1)
                    || (b.sent_at ?? "").localeCompare(a.sent_at ?? ""))
                  .map((v) => ({
                  id: v.id,
                  name: v.vendor,
                  search: `${v.lines ?? ""} ${v.first_item ?? ""}`,
                  // 같은 벤더에 여러 번 물은 딜은 이름이 줄줄이 선다 — 보낸 일시·물은 라인·
                  // 첫 품목·견적 등록 여부를 아랫줄에 붙여 어느 RFQ 인지 가려 보게 한다.
                  // 재요청이 있던 딜은 몇 번째 RFQ 로 물은 것인지도 붙인다.
                  label: <VendorRfqOptionLabel v={v} showRound={vendorRfqs.some((x) => (x.round ?? 1) > 1)} />,
                }))}
                placeholder="Select Vendor RFQ…"
                onChange={setVrfqId}
              />
            </div>
            <div className="form-field">
              <label>Vendor quote no.</label>
              <input value={no} onChange={(e) => setNo(e.target.value)} />
            </div>
            <div className="form-field">
              <label>Quote received at</label>
              <input
                type="datetime-local"
                value={receivedAt}
                onChange={(e) => setReceivedAt(e.target.value)}
              />
            </div>
            <ValidUntilField
              sentAt={receivedAt}
              value={validUntil}
              onChange={setValidUntil}
              unitLabel="days from received"
            />
            <div className="form-field">
              <label>Currency</label>
              <CurrencyToggle value={currency} onChange={setCurrency} />
            </div>
            <FxRateControl
              rate={fxRate}
              onRate={setFxRate}
              mode={fxMode}
              onMode={setFxMode}
              date={receivedAt}
            />
          </div>
          </div>

          {lm.note ? <div className="hint-inline line-match-note">{lm.note}</div> : null}
          <VendorQuoteItemEditor
            items={items}
            onChange={setItems}
            currency={currency}
            rate={fxRate ?? USD_KRW_RATE}
            lines={lm.lines}
            asked={lm.asked}
            headerActions={
              <>
              {items.some((it) => !isOptionRow(it) && Number(it.cost_price) && !(it.part_no || it.description)) ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={fillBlanksFromVendorRfq}
                  disabled={busy || vrfqId === ""}
                  title="Keep prices; fill only empty Part No. / Description (by line ID, then by row order)"
                >
                  Fill blanks from RFQ
                </button>
              ) : null}
              <button
                type="button"
                className="btn sm"
                onClick={loadVendorRfqItems}
                disabled={busy || vrfqId === ""}
                title={vrfqId === "" ? "Select a Vendor RFQ first" : "Load items from the selected Vendor RFQ"}
              >
                Load Vendor RFQ items
              </button>
              </>
            }
          />

          {/* 협의된 총액 할인 — 단가는 받은 그대로 두고 Subtotal − Discount = Final.
              terms.discount_pct 로 저장돼 6단계 발주서 "Load vendor quote" 때 함께 넘어간다. */}
          <DiscountSummary
            subtotal={vqSubtotal(items)}
            discountPct={Number(terms.discount_pct || 0)}
            onDiscountChange={(v) => setTerms((t) => ({ ...t, discount_pct: v }))}
            currency={currency}
            rate={fxRate ?? USD_KRW_RATE}
          />
          <TermsEditor terms={terms} onChange={setTerms} rfqId={rfqId} />

          <div className="form-field" style={{ marginTop: 8 }}>
            <label>Notes</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="form-actions stage-actions">
            <StageTotal
              label={terms.discount_pct ? "Final" : "Total"}
              value={vqFinal(items, terms.discount_pct)}
              currency={currency}
              rate={fxRate ?? USD_KRW_RATE}
            />
            <button
              className="btn primary"
              onClick={submit}
              disabled={busy || vrfqId === ""}
            >
              {busy ? "Saving…" : "Save quote"}
            </button>
          </div>
        </>
      {msg ? <span className="action-ok">{msg}</span> : null}
      {err ? <span className="action-err">{err}</span> : null}
    </div>
  );
}

/** 품목표 머리의 되돌리기·다시하기 — 단축키(Ctrl+Z / Ctrl+Y)를 모르는 사람도 쓰게. */
function UndoRedoButtons({ hist }: { hist: { undo: () => boolean; redo: () => boolean; canUndo: boolean; canRedo: boolean } }) {
  return (
    <span className="undo-btns">
      <button type="button" className="btn sm" onClick={hist.undo} disabled={!hist.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
        ↶
      </button>
      <button type="button" className="btn sm" onClick={hist.redo} disabled={!hist.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
        ↷
      </button>
    </span>
  );
}

/**
 * 받은 견적의 줄이 딜의 어느 줄(lid)인지 — 선택지와 자동 짝짓기.
 *
 * Auto-fill 로 읽은 줄은 이름이 없어 개요·소싱 보드에서 품번 추측으로만 이어졌고, 벤더가
 * 품번을 달리 적으면 "안 받은 줄"로 보였다. 파일을 읽은 직후 서버에 한 번 물어 이름을
 * 붙이고(확실한 것만), 못 붙인 줄은 편집기의 Line 칸에서 사람이 고른다.
 * 저장할 때도 서버가 같은 규칙을 한 번 더 돌린다 — 여기는 저장 전에 보여 주려는 것.
 */
function useLineMatch(rfqId: number | null, vrfqId: number | null) {
  const [lines, setLines] = useState<LineOption[]>([]);
  const [asked, setAsked] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setNote(null);
    if (!rfqId) {
      setLines([]);
      setAsked([]);
      return;
    }
    let alive = true;
    matchVendorQuoteLines(rfqId, vrfqId, [])
      .then((r) => {
        if (!alive) return;
        setLines(r.lines);
        setAsked(r.asked);
      })
      .catch(() => {});   // 선택지를 못 받아도 편집은 된다 — Line 칸만 비어 있다
    return () => {
      alive = false;
    };
  }, [rfqId, vrfqId]);

  /** 이름 없는 줄에 이름을 붙인 사본. 실패하면 받은 그대로 돌려준다. */
  async function run(items: VendorQuoteItem[]): Promise<VendorQuoteItem[]> {
    if (!rfqId || !items.some((it) => !isOptionRow(it) && !(it.lid || "").trim())) return items;
    try {
      const r = await matchVendorQuoteLines(rfqId, vrfqId, items);
      setLines(r.lines);
      setAsked(r.asked);
      setNote(
        r.matches.length || r.unmatched.length
          ? `Linked ${r.matches.length} line(s) to project items` +
              (r.unmatched.length ? ` · ${r.unmatched.length} need a pick in the Line column` : "")
          : null
      );
      return r.items.map(normalizeVendorQuoteItem);
    } catch {
      return items;
    }
  }
  return { lines, asked, note, run };
}

function VendorQuoteItemEditor({
  items,
  onChange,
  currency = "USD",
  rate = USD_KRW_RATE,
  headerActions,
  lines,
  asked,
}: {
  items: VendorQuoteItem[];
  onChange: (items: VendorQuoteItem[]) => void;
  currency?: string;
  rate?: number;
  // 품목표 헤더의 "+ Add" 옆 보조 액션(예: "Load Vendor RFQ items").
  headerActions?: React.ReactNode;
  /** 딜의 품목 줄 — 있으면 Line 칸이 드롭다운이 된다(useLineMatch). */
  lines?: LineOption[];
  /** 이 벤더에게 물어본 줄 — 드롭다운 앞쪽에 세운다. */
  asked?: string[];
}) {
  const blank = (): VendorQuoteItem => ({
    part_no: "",
    description: "",
    maker: "",
    origin: "",
    qty: 1,
    unit: "PCS",
    cost_price: 0,
    lead_time: "",
    remark: "",
  });
  function patch(i: number, key: keyof VendorQuoteItem, value: string) {
    onChange(
      items.map((it, idx) => {
        if (idx !== i) return it;
        // 옵션 구분행은 제목(description)만 있는 줄이라 수량·단가를 받지 않는다.
        if (isOptionRow(it)) return key === "description" ? { ...it, description: value } : it;
        if (key === "qty" || key === "cost_price") {
          return { ...it, [key]: parseAmountInput(value) };
        }
        return { ...it, [key]: value };
      })
    );
  }

  const total = countedItems(items).reduce(
    (sum, it) => sum + Number(it.cost_price || 0) * Number(it.qty || 1),
    0
  );
  const sel = useRowSelection(items.length);
  // 새 품목은 고른 행 바로 아래에 — 선택이 없으면 맨 끝(insertRowBelowSelection).
  function add() {
    onChange(insertRowBelowSelection(items, sel, blank()));
  }
  // 옵션(대안) 구분행 — 제목이 묶을 품목들보다 위에 선다(insertOptionRow).
  function addOption() {
    const row: VendorQuoteItem = {
      ...blank(), row_kind: OPTION_ROW_KIND, description: "", qty: 0, unit: "", cost_price: null,
    };
    onChange(insertOptionRow(items, sel, row, hasOptions(items)));
    sel.clear();
  }
  const cur = (currency || "USD").toUpperCase();
  const cols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "lid", label: "Line" },
    { key: "part_no", label: "Part No." },
    { key: "description", label: "Description", phone: true },
    { key: "type", label: "Type" },
    { key: "serial_no", label: "Serial No." },
    { key: "maker", label: "Maker" },
    { key: "origin", label: "Origin" },
    { key: "qty", label: "Qty", className: "num", phone: true },
    { key: "unit", label: "Unit" },
    { key: "unit_price", label: `Unit Price (${cur})`, className: "num", phone: true },
    { key: "amount", label: `Amount (${cur})`, className: "num" },
    { key: "lead_time", label: "Lead Time" },
    { key: "remark", label: "Remark" },
  ];
  const grid = useItemGrid("vquote-items", cols, { phoneHideFoot: true });
  const plan = optionPlan(items);
  // 줄 이름(lid) → 그 이름을 단 행 번호들. 같은 이름이 두 행에 붙으면 비교표·개요는 첫
  // 행만 쓰고 나머지 줄은 사라진다(딜의 다른 줄은 "안 받은 줄"이 된다) — Line 칸이
  // 경고하고, 드롭다운은 이미 쓴 줄에 행 번호를 달아 보여 준다.
  const lidRows = new Map<string, number[]>();
  for (const e of plan) {
    if (e.kind !== "item") continue;
    // 완제품 줄(lids)은 덮는 라인 전부에 이름을 올린다 — 다른 행이 같은 라인을 잡으면 경고가 선다.
    const all = new Set([(e.item.lid || "").trim(), ...(e.item.lids ?? []).map((x) => x.trim())]);
    for (const lid of all) if (lid) lidRows.set(lid, [...(lidRows.get(lid) ?? []), e.seq]);
  }
  // 옵션 제목행 <td colSpan> 이 덮을 칸 수 — 숨긴 컬럼을 빼고 센다.
  const visibleColSpan = grid.cols.filter((c) => c.fixed || !grid.layout.hidden.has(c.key)).length;
  // 엑셀식 편집 — fields 는 아래 keys.cell(i, 0..10) 열 번호와 순서가 같아야 한다.
  // Amount 는 계산 컬럼이라 입력이 없고 열 번호도 차지하지 않으므로 뺀다.
  const keys = useItemGridKeys<VendorQuoteItem>({
    items,
    onChange,
    fields: ["part_no", "description", "type", "serial_no", "maker", "origin", "qty", "unit", "cost_price", "lead_time", "remark"],
    numeric: ["qty", "cost_price"],
    blank,
    headers: ["Part No.", "Description", "Type", "Serial No.", "Maker", "Origin", "Qty", "Unit", `Unit Price (${cur})`, "Lead Time", "Remark"],
    sel,
  });

  return (
    <div className="stage-card stage-card--items">
      <div className="items-head">
        <div className="sub-h">Item list</div>
        <div className="items-head-actions">
          {headerActions}
          <ItemColsButton grid={grid} />
          <ItemGridHint />
          <CopyRowsButton grid={keys} sel={sel} />
          <MoveRowsButtons items={items} sel={sel} onChange={onChange} />
          <DeleteSelectedButton sel={sel} onDelete={() => deleteSelectedRows(items, sel, onChange)} />
          <button
            type="button"
            className="btn sm"
            title="Insert an option divider — above the selected row, or at the top of the list."
            onClick={addOption}
          >
            {sel.count > 0 ? "+ Option above" : "+ Option"}
          </button>
          <button
            className="btn sm items-head-add"
            title={sel.count > 0 ? "Insert a row below the selected row" : "Add a row at the end"}
            onClick={add}
          >
            {sel.count > 0 ? "+ Add below" : "+ Add"}
          </button>
        </div>
      </div>
      <div className="table-wrap item-box">
        <ItemGridStyle grid={grid} />
        <table className={`mini wide lead-tools ${grid.tableClass}`}>
          <thead>
            <tr>
              <ItemSelectHeaderCell count={items.length} sel={sel} />
              <th className="seq">No.</th>
              <ItemTh grid={grid} k="lid">
                <span title="Which project item (stage-1 line) this line answers — linked automatically when possible">Line</span>
              </ItemTh>
              <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
              <ItemTh grid={grid} k="description">Description</ItemTh>
              <ItemTh grid={grid} k="type">Type</ItemTh>
              <ItemTh grid={grid} k="serial_no">Serial No.</ItemTh>
              <ItemTh grid={grid} k="maker">Maker</ItemTh>
              <ItemTh grid={grid} k="origin">Origin</ItemTh>
              <ItemTh grid={grid} k="qty" className="num">Qty</ItemTh>
              <ItemTh grid={grid} k="unit">Unit</ItemTh>
              <ItemTh grid={grid} k="unit_price" className="num">Unit Price ({cur})</ItemTh>
              <ItemTh grid={grid} k="amount" className="num">Amount ({cur})</ItemTh>
              <ItemTh grid={grid} k="lead_time">Lead Time</ItemTh>
              <ItemTh grid={grid} k="remark">Remark</ItemTh>
            </tr>
          </thead>
          <tbody>
            {plan.map((entry) => {
              // 옵션 소계행 — 그 옵션의 원가만 세어 합계행과 같은 칸(Unit Price·Amount)에
              // 세운다. 첫 옵션 앞의 덩어리는 건너뛴다(옵션이 하나면 맨 아래 Total 과 같은
              // 숫자가 두 번 찍힌다).
              if (entry.kind === "total") {
                if (entry.block.no === null) return null;
                const sub = entry.block.items.reduce(
                  (s, it) => s + Number(it.cost_price || 0) * Number(it.qty || 1), 0
                );
                return (
                  <tr className="ig-subtotal-row" key={`t${entry.block.headerIndex}`}>
                    <td />{/* 1 sel */}
                    <td />{/* 2 No. */}
                    <td />{/* lid */}
                    <td />{/* 3 part_no */}
                    <td />{/* 4 description */}
                    <td />{/* 5 type */}
                    <td />{/* 6 serial_no */}
                    <td />{/* 7 maker */}
                    <td />{/* 8 origin */}
                    <td />{/* 9 qty */}
                    <td />{/* 10 unit */}
                    <td className="total-label">{entry.label}</td>{/* 11 unit_price */}
                    <td className="num total-value">{/* 12 amount */}
                      <DualCurrencyAmount value={sub} currency={currency} rate={rate} />
                    </td>
                    <td />{/* 13 lead_time */}
                    <td />{/* 14 remark */}
                  </tr>
                );
              }
              const i = entry.index;
              const it = entry.item;
              if (entry.kind === "option")
                return (
                  <OptionTitleRow
                    key={`o${i}`}
                    index={i}
                    sel={sel}
                    label={`${entry.label.split(".")[0]}.`}
                    value={it.description || ""}
                    colSpan={visibleColSpan - 1}
                    onChange={(v) => patch(i, "description", v)}
                    cellProps={keys.cell(i, 1)}
                  />
                );
              return (
              <tr key={i} className={itemRowClass(i)}>
                <ItemSelectCell index={i} sel={sel} />
                <td className="seq">{entry.seq}</td>
                <td>
                  <LinePick
                    value={it.lid || ""}
                    extra={(it.lids ?? []).filter((x) => x && x !== it.lid)}
                    lines={lines}
                    asked={asked}
                    seq={entry.seq}
                    lidRows={lidRows}
                    onChange={(lid, lids) => onChange(items.map((x, idx) => (idx === i ? { ...x, lid, lids } : x)))}
                  />
                </td>
                <td><textarea {...keys.cell(i, 0)} className="wrapcell" rows={1} value={it.part_no} onChange={(e) => patch(i, "part_no", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 1)} className="desc" rows={1} value={it.description} onChange={(e) => patch(i, "description", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 2)} className="wrapcell" rows={1} value={it.type ?? ""} onChange={(e) => patch(i, "type", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 3)} className="wrapcell" rows={1} value={it.serial_no ?? ""} onChange={(e) => patch(i, "serial_no", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 4)} className="wrapcell" rows={1} value={it.maker ?? ""} onChange={(e) => patch(i, "maker", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 5)} className="wrapcell" rows={1} value={it.origin ?? ""} onChange={(e) => patch(i, "origin", e.target.value)} /></td>
                <td><AmountInput {...keys.cell(i, 6)} className="num" value={it.qty} onChange={(e) => patch(i, "qty", e.target.value)} /></td>
                <td><input {...keys.cell(i, 7)} value={it.unit} onChange={(e) => patch(i, "unit", e.target.value)} /></td>
                <td><AmountInput {...keys.cell(i, 8)} className="num" value={it.cost_price} onChange={(e) => patch(i, "cost_price", e.target.value)} /></td>
                <td className="num">{amountInputValue(Number(it.cost_price || 0) * Number(it.qty || 1))}</td>
                <td><textarea {...keys.cell(i, 9)} className="wrapcell" rows={1} value={it.lead_time ?? ""} onChange={(e) => patch(i, "lead_time", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 10)} className="wrapcell" rows={1} value={it.remark ?? ""} onChange={(e) => patch(i, "remark", e.target.value)} /></td>
              </tr>
              );
            })}
          </tbody>
          {/* 합계행 — 컬럼당 1셀(숨김/폭 조절 정렬 유지). Total=Unit Price(11열), 값=Amount(12열). */}
          <tfoot>
            <tr>
              <td></td>{/* 1 sel */}
              <td></td>{/* 2 No. */}
              <td></td>{/* lid */}
              <td></td>{/* 3 part_no */}
              <td></td>{/* 4 description */}
              <td></td>{/* 5 type */}
              <td></td>{/* 6 serial_no */}
              <td></td>{/* 7 maker */}
              <td></td>{/* 8 origin */}
              <td></td>{/* 9 qty */}
              <td></td>{/* 10 unit */}
              <td className="total-label">Total</td>{/* 11 unit_price */}
              <td className="num total-value">{/* 12 amount */}
                <DualCurrencyAmount value={total} currency={currency} rate={rate} />
                <span className="fx-note">{fxRateText(rate)}</span>
              </td>
              <td></td>{/* 13 lead_time */}
              <td></td>{/* 14 remark */}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/** 견적 한 줄이 딜의 어느 품목 줄인지 고르는 칸. 선택지가 없으면(옛 딜) 이름만 보인다.
 *  비어 있으면 눈에 띄게 둔다 — 이 줄은 개요·소싱 보드에서 어느 품목에도 안 붙는다. */
function LinePick({
  value,
  extra = [],
  lines,
  asked,
  seq,
  lidRows,
  onChange,
}: {
  value: string;
  /** 대표(value) 말고 이 줄이 더 덮는 라인 — 완제품 하나가 딜의 여러 줄을 덮을 때. */
  extra?: string[];
  lines?: LineOption[];
  asked?: string[];
  /** 이 행의 번호(No.) — lidRows 에서 자기 자신을 빼는 데 쓴다. */
  seq?: number;
  /** 줄 이름 → 그 이름을 단 행 번호들(편집기 전체). */
  lidRows?: Map<string, number[]>;
  /** lids = 덮는 라인 전부(대표 포함). 하나뿐이면 undefined — 예전 저장 모양 그대로. */
  onChange: (lid: string, lids: string[] | undefined) => void;
}) {
  // 여러 라인을 한 번에 고르는 창(체크박스) — 하나씩 "+ line" 으로 붙이면 라인이 많을 때 끝이 없다.
  const [multiOpen, setMultiOpen] = useState(false);
  const others = (lid: string) => (lidRows?.get(lid) ?? []).filter((n) => n !== seq);
  const emit = (lid: string, more: string[]) => {
    const rest = lid ? [...new Set(more.filter((x) => x && x !== lid))] : [];
    onChange(lid, rest.length ? [lid, ...rest] : undefined);
  };
  const dupOf = value ? others(value) : [];
  const dupNote = dupOf.length
    ? `Also linked on row ${dupOf.join(", ")} — these rows are compared as one set (sum of qty × price ÷ project qty).`
    : "";
  if (!lines || lines.length === 0)
    return <span className={dupOf.length ? "line-dup" : "muted"} title={dupNote || undefined}>{value || "—"}</span>;
  const askedSet = new Set(asked ?? []);
  const label = (l: LineOption) => {
    const used = others(l.lid);
    return `${l.lid} · ${[l.part_no, l.description].filter(Boolean).join(" · ").slice(0, 60)}` +
      (used.length ? `  (row ${used.join(", ")})` : "");
  };
  const first = lines.filter((l) => askedSet.has(l.lid));
  const rest = lines.filter((l) => !askedSet.has(l.lid));
  const cur = lines.find((l) => l.lid === value);
  const primary = (
    <select
      className={`line-pick${value ? "" : " unlinked"}`}
      value={value}
      title={dupNote || (cur ? label(cur) : value || "Not linked to a project item")}
      onChange={(e) => emit(e.target.value, extra)}
    >
      <option value="">— link —</option>
      {value && !cur ? <option value={value}>{value}</option> : null}
      {first.length && rest.length ? (
        <>
          <optgroup label="Asked this vendor">
            {first.map((l) => (
              <option key={l.lid} value={l.lid}>{label(l)}</option>
            ))}
          </optgroup>
          <optgroup label="Other project items">
            {rest.map((l) => (
              <option key={l.lid} value={l.lid}>{label(l)}</option>
            ))}
          </optgroup>
        </>
      ) : (
        lines.map((l) => (
          <option key={l.lid} value={l.lid}>{label(l)}</option>
        ))
      )}
    </select>
  );
  const multiBtn = (
    <button type="button" className="line-multi-btn" onClick={() => setMultiOpen(true)}
            title="Pick several project lines at once — for one complete item that covers them">
      ☰ Pick lines
    </button>
  );
  // 표 칸 안이 아니라 body 에 띄운다 — 표의 가로 스크롤 상자·행 클릭/키 처리에 걸리지 않게.
  const multiModal = multiOpen && typeof document !== "undefined" ? createPortal(
    <LineMultiPicker
      lines={lines}
      asked={askedSet}
      selected={value ? [value, ...extra] : []}
      label={label}
      onClose={() => setMultiOpen(false)}
      onApply={(picked) => {
        setMultiOpen(false);
        // 대표는 지금 대표가 남아 있으면 그대로, 빠졌으면 딜 순서상 첫 라인.
        const head = picked.includes(value) ? value : (picked[0] ?? "");
        emit(head, picked.filter((x) => x !== head));
      }}
    />,
    document.body
  ) : null;
  if (!value)
    return (
      <div className="line-multi">
        {primary}
        <div className="line-extra">{multiBtn}</div>
        {multiModal}
      </div>
    );
  // 완제품 — 한 줄이 딜의 여러 라인을 덮는다. 대표 라인 아래에 더 덮는 라인을 칩으로 쌓는다.
  const addable = lines.filter((l) => l.lid !== value && !extra.includes(l.lid));
  return (
    <div className="line-multi">
      {multiModal}
      {primary}
      {extra.length || addable.length ? (
        <div className="line-extra">
          {extra.map((x) => {
            const used = others(x);
            const ln = lines.find((l) => l.lid === x);
            return (
              <span key={x} className={`line-chip${used.length ? " line-dup" : ""}`}
                    title={(ln ? label(ln) : x) + (used.length
                      ? `
Also linked on row ${used.join(", ")} — that row's own price wins for ${x}.` : "")}>
                + {x}
                <button type="button" aria-label={`Remove ${x}`}
                        onClick={() => emit(value, extra.filter((y) => y !== x))}>×</button>
              </span>
            );
          })}
          {addable.length ? (
            <select className="line-add" value=""
                    title="This row is one complete item covering several project lines — add the other lines it covers"
                    onChange={(e) => e.target.value && emit(value, [...extra, e.target.value])}>
              <option value="">+ line</option>
              {addable.map((l) => (
                <option key={l.lid} value={l.lid}>{label(l)}</option>
              ))}
            </select>
          ) : null}
          {multiBtn}
        </div>
      ) : null}
    </div>
  );
}

/** 라인 여러 개를 한 번에 — 체크박스 목록. 묶음(이 벤더에게 물어본 줄 / 나머지)마다 전체 선택,
 *  Shift+클릭으로 범위 선택, 검색. 돌려주는 순서는 딜의 라인 순서다. */
function LineMultiPicker({
  lines,
  asked,
  selected,
  label,
  onApply,
  onClose,
}: {
  lines: LineOption[];
  asked: Set<string>;
  selected: string[];
  label: (l: LineOption) => string;
  onApply: (lids: string[]) => void;
  onClose: () => void;
}) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(selected));
  const [q, setQ] = useState("");
  const anchor = useRef<string | null>(null);
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? lines.filter((l) => `${l.lid} ${l.part_no} ${l.description}`.toLowerCase().includes(needle))
    : lines;
  const groups = asked.size && lines.some((l) => !asked.has(l.lid))
    ? [
        { title: "Asked this vendor", rows: shown.filter((l) => asked.has(l.lid)) },
        { title: "Other project items", rows: shown.filter((l) => !asked.has(l.lid)) },
      ]
    : [{ title: "Project items", rows: shown }];
  const order = shown.map((l) => l.lid);

  function click(lid: string, shift: boolean) {
    setSel((prev) => {
      const next = new Set(prev);
      const on = !prev.has(lid);
      // Shift+클릭 — 마지막으로 누른 줄부터 이 줄까지(보이는 순서) 같은 상태로.
      if (shift && anchor.current && order.includes(anchor.current)) {
        const [a, b] = [order.indexOf(anchor.current), order.indexOf(lid)].sort((x, y) => x - y);
        for (const x of order.slice(a, b + 1)) if (on) next.add(x); else next.delete(x);
      } else if (on) next.add(lid);
      else next.delete(lid);
      return next;
    });
    anchor.current = lid;
  }
  function setGroup(rows: LineOption[], on: boolean) {
    setSel((prev) => {
      const next = new Set(prev);
      for (const l of rows) if (on) next.add(l.lid); else next.delete(l.lid);
      return next;
    });
  }
  const picked = lines.map((l) => l.lid).filter((x) => sel.has(x));

  return (
    <Modal title="Pick project lines" onClose={onClose} form maxWidth={620}>
      <div className="lmp">
        <p className="hint-inline">
          Tick every project line this row covers — e.g. one complete air horn priced for the horn,
          heater and valve lines. Shift+click ticks a range. The first ticked line carries the price;
          the rest show as &ldquo;Included in&rdquo; it.
        </p>
        <input className="lmp-search" placeholder="Filter by line, part no. or description"
               value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="lmp-list">
          {groups.map((g) => (g.rows.length ? (
            <div key={g.title} className="lmp-group">
              <div className="lmp-ghead">
                <b>{g.title}</b>
                <button type="button" className="btn sm" onClick={() => setGroup(g.rows, true)}>Select all</button>
                <button type="button" className="btn sm" onClick={() => setGroup(g.rows, false)}>Clear</button>
              </div>
              {g.rows.map((l) => (
                <label key={l.lid} className={`lmp-row${sel.has(l.lid) ? " on" : ""}`}
                       onClick={(e) => { e.preventDefault(); click(l.lid, e.shiftKey); }}>
                  <input type="checkbox" checked={sel.has(l.lid)} readOnly />
                  <span>{label(l)}</span>
                </label>
              ))}
            </div>
          ) : null))}
          {!shown.length ? <div className="hint-inline">No line matches.</div> : null}
        </div>
        <div className="form-actions stage-actions">
          <span className="lmp-count">
            {picked.length} line(s){picked.length ? ` · price on ${picked.includes(selected[0]) ? selected[0] : picked[0]}` : ""}
          </span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => onApply(picked)}>Apply</button>
        </div>
      </div>
    </Modal>
  );
}

// 복수 파일 자동입력용 — 병합 없이 파싱된 항목을 무조건 새 행으로 누적한다.
// 기존 행은 그대로 두되, 빈 placeholder 행만 정리한 뒤 뒤에 이어 붙인다.
function accumulateVendorItems(
  base: VendorQuoteItem[],
  parsed: Partial<VendorQuoteItem>[]
): VendorQuoteItem[] {
  const kept = base.filter((it) => it.part_no.trim() || it.description.trim());
  return [...kept, ...parsed.map(normalizeVendorQuoteItem)];
}

function mergeParsedItems(
  base: VendorQuoteItem[],
  parsed: Partial<VendorQuoteItem>[]
): VendorQuoteItem[] {
  if (!base.length) {
    return parsed.map(normalizeVendorQuoteItem);
  }
  const pmap = new Map(
    parsed
      .filter((p) => p.part_no)
      .map((p) => [String(p.part_no).trim(), p])
  );
  return base.map((row) => {
    const p = pmap.get(row.part_no.trim());
    if (!p) return row;
    return normalizeVendorQuoteItem({ ...row, ...p, maker: p.maker ?? p.manufacturer ?? row.maker });
  });
}

/** 받은 벤더 견적 품목 합계(Subtotal) — 원가(cost_price) × 수량, 옵션 제목·제외 줄 빼고. */
function vqSubtotal(items: VendorQuoteItem[]): number {
  return countedItems(items).reduce((s, it) => s + Number(it.cost_price || 0) * Number(it.qty || 1), 0);
}

/** 받은 벤더 견적 최종 금액 = Subtotal − 협의 할인(terms.discount_pct). DiscountSummary 와 같은 계산. */
function vqFinal(items: VendorQuoteItem[], discountPct: number | null | undefined): number {
  const sub = vqSubtotal(items);
  const disc = Math.round(sub * (Number(discountPct || 0) / 100) * 100) / 100;
  return Math.round((sub - disc) * 100) / 100;
}

function normalizeVendorQuoteItem(raw: Partial<VendorQuoteItem> & { manufacturer?: string }): VendorQuoteItem {
  // 옵션 구분행은 제목만 있는 줄 — 기본 수량 1·단가 0 을 채워 넣으면 품목으로 되살아난다.
  if (isOptionRow(raw))
    return { part_no: "", description: raw.description ?? "", qty: 0, unit: "",
             cost_price: null, row_kind: OPTION_ROW_KIND };
  return {
    item_no: raw.item_no,
    part_no: raw.part_no ?? "",
    description: raw.description ?? "",
    type: raw.type ?? "",
    serial_no: raw.serial_no ?? "",
    maker: raw.maker ?? raw.manufacturer ?? "",
    origin: raw.origin ?? "",
    qty: Number(raw.qty ?? 1) || 1,
    unit: raw.unit ?? "PCS",
    cost_price: raw.cost_price === undefined || raw.cost_price === null ? 0 : Number(raw.cost_price),
    lead_time: raw.lead_time ?? "",
    remark: raw.remark ?? "",
    // 라인 ID 는 정규화가 지우면 안 되는 값이다 — 파일에서 읽어 온 줄에는 없고,
    // 벤더 RFQ 에서 불러온 줄에는 있다.
    lid: raw.lid ?? "",
    // 완제품이 덮는 라인 전부 — 대표(lid) 하나뿐이면 싣지 않는다(예전 저장 모양 그대로).
    ...(raw.lids && raw.lids.length > 1 ? { lids: raw.lids } : {}),
  };
}

function cleanVendorQuoteItems(items: VendorQuoteItem[]): VendorQuoteItem[] {
  return items.map(normalizeVendorQuoteItem).filter((it) => it.part_no || it.description);
}

type RfqSourceItem = {
  part_no?: string; description?: string; type?: string; serial_no?: string; maker?: string;
  qty?: number | null; unit?: string; lid?: string; row_kind?: string;
};

/** 벤더 RFQ 품목으로 받은 견적의 "빈 칸만" 채운다 — 벤더가 품명 없이 번호 순서대로
 *  가격만 보낸 견적을 읽으면 가격만 들어오고 Part No.·Description 이 비는데, 그걸
 *  우리가 보낸 RFQ 에서 되짚어 채운다. 이미 적힌 값(가격·리드타임·리마크 포함)은 건드리지 않는다.
 *  짝짓기: 줄 ID(lid)가 같은 줄이 먼저, 그다음 남은 줄끼리 번호(순서)대로. */
function fillBlanksFromRfq(items: VendorQuoteItem[], src: RfqSourceItem[]): { items: VendorQuoteItem[]; rows: number } {
  const pool = src.filter((s) => !isOptionRow(s as never) && (s.part_no || s.description || s.qty));
  const used = new Set<number>();
  const target = items.map((it) => (isOptionRow(it) ? -1 : 0));
  // 1) lid 로 짝짓기
  const byLid = new Map<string, number>();
  pool.forEach((s, i) => { const l = (s.lid || "").trim(); if (l && !byLid.has(l)) byLid.set(l, i); });
  const match: (number | null)[] = items.map((it, k) => {
    if (target[k] < 0) return null;
    const l = (it.lid || "").trim();
    const i = l ? byLid.get(l) : undefined;
    if (i !== undefined && !used.has(i)) { used.add(i); return i; }
    return null;
  });
  // 2) 남은 줄은 순서대로
  let cur = 0;
  items.forEach((_, k) => {
    if (target[k] < 0 || match[k] !== null) return;
    while (cur < pool.length && used.has(cur)) cur++;
    if (cur < pool.length) { used.add(cur); match[k] = cur++; }
  });
  let rows = 0;
  const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
  const out = items.map((it, k) => {
    const i = match[k];
    if (i === null) return it;
    const s = pool[i];
    const next: VendorQuoteItem = { ...it };
    let changed = false;
    for (const f of ["part_no", "description", "type", "serial_no", "maker", "lid"] as const) {
      const v = (s[f] || "").trim();
      if (v && blank(next[f])) { (next as Record<string, unknown>)[f] = v; changed = true; }
    }
    if (blank(next.unit) && s.unit) { next.unit = s.unit; changed = true; }
    if ((!Number(next.qty)) && Number(s.qty)) { next.qty = Number(s.qty); changed = true; }
    if (changed) rows++;
    return next;
  });
  return { items: out, rows };
}

/** 원가 통화가 USD·KRW 밖이라 교차환율(1 cur = ? USD)이 필요한가. */
function needsCross(cur: string): boolean {
  const c = (cur || "").toUpperCase();
  return !!c && c !== "USD" && c !== "KRW";
}

/** 통화별 교차환율(1 cur = ? USD)과 입력 방식(시세/직접). USD·KRW 는 넣지 않는다. */
type CrossFx = Record<string, { usd: number | null; mode: FxMode }>;

/** USD↔KRW 환율에 통화별 교차환율을 얹은 환산 기준. 값이 하나도 없으면 숫자 그대로. */
function fxWithCross(usdKrw: number, cross: CrossFx): Fx {
  const m: Record<string, number> = {};
  for (const [c, v] of Object.entries(cross)) if (v.usd && v.usd > 0) m[c] = v.usd;
  return Object.keys(m).length ? { usdKrw, cross: m } : usdKrw;
}

/** 실제로 값에 쓰이는 통화의 환율만 — 원가 통화와 줄의 출처 통화. 공급사 견적에만 있는
 *  통화(아직 싣지 않은 SGD 견적)의 시세는 열자마자 들어와도 이 견적의 숫자를 바꾸지 않으므로
 *  '저장 안 된 변경'으로 치지 않는다. */
function usedCross(cross: CrossFx, costCur: string, items: CustomerQuoteItem[], saleCur = ""): CrossFx {
  const used = new Set([(costCur || "").toUpperCase(), (saleCur || "").toUpperCase(),
    ...items.map((it) => (it.src_currency || "").toUpperCase())]);
  return Object.fromEntries(Object.entries(cross).filter(([c]) => used.has(c)));
}

/** 라인 목록을 짧게 — 이어진 번호는 범위로("L01–L14", "L01–L03, L07"). 서버 kmaris_docs.line_range_text 와 같은 규칙. */
function lineRangeText(lids: string[]): string {
  const out: string[] = [];
  let run: { p: string; n: number; x: string }[] = [];
  const flush = () => {
    if (!run.length) return;
    out.push(run.length === 1 ? run[0].x : run.length === 2 ? `${run[0].x}, ${run[1].x}` : `${run[0].x}–${run[run.length - 1].x}`);
    run = [];
  };
  for (const raw of lids) {
    const x = (raw || "").trim();
    if (!x) continue;
    const m = /^([A-Za-z]*)(\d+)$/.exec(x);
    const last = run[run.length - 1];
    if (m && last && last.p === m[1] && last.n === Number(m[2]) - 1) {
      run.push({ p: m[1], n: Number(m[2]), x });
      continue;
    }
    flush();
    run.push({ p: m ? m[1] : x, n: m ? Number(m[2]) : -99, x });
  }
  flush();
  return out.join(", ");
}

/** 이 견적서의 숫자에 KRW 가 끼는가 — 원가·판매 통화, 또는 실린 줄의 출처 통화. */
function usesKrw(costCur: string, saleCur: string, items: CustomerQuoteItem[]): boolean {
  const k = (c?: string | null) => (c || "").toUpperCase() === "KRW";
  return k(costCur) || k(saleCur) || items.some((it) => !isOptionRow(it) && k(it.src_currency));
}

/** 환율 칸을 세울 통화 — 이 견적서에 실제로 쓰인 USD·KRW 밖 통화만: 원가 통화와 실린 줄의
 *  출처 통화. 같은 딜의 다른 견적(아직 안 실은 SGD 견적)의 통화는 보이지 않는다 — 헷갈린다.
 *  그런 견적을 실을 때 그 통화의 시세를 받아 오고(ensureCross), 그때부터 칸이 선다. */
function crossCurrencies(costCur: string, items: CustomerQuoteItem[], saleCur = ""): string[] {
  const all: string[] = [];
  const add = (c?: string | null) => {
    const u = (c || "").toUpperCase();
    if (u && !all.includes(u)) all.push(u);
  };
  add(costCur);
  items.forEach((it) => { if (!isOptionRow(it)) add(it.src_currency); });
  // 원가·판매·줄이 모두 한 통화면 환산이 없다 — 환율 칸도 필요 없다.
  const withSale = [...all];
  const s = (saleCur || "").toUpperCase();
  if (s && !withSale.includes(s)) withSale.push(s);
  if (withSale.length <= 1) return [];
  // 판매 통화가 외화(원가 KRW → 판매 SGD)여도 그 통화의 환율이 있어야 단가를 낸다.
  return withSale.filter(needsCross);
}

/** 아직 환율이 없는 외화의 매매기준율(1 cur = ? USD) — 그 통화의 견적을 실을 때 받아 온다.
 *  FxRateControl 과 같은 계산(같은 날 고시의 cur/KRW ÷ USD/KRW). 고시를 못 받으면 비워 둔다
 *  (폴백 환율끼리 나눈 값은 거짓이라 쓰지 않는다). */
async function marketCross(curs: string[], date: string): Promise<CrossFx> {
  const need = [...new Set(curs.map((c) => (c || "").toUpperCase()))].filter(needsCross);
  const out: CrossFx = {};
  if (!need.length) return out;
  const d = (date || "").slice(0, 10);
  const per = (r: { rate: number; unit?: number }) => r.rate / (r.unit && r.unit > 0 ? r.unit : 1);
  try {
    const usd = await fetchFxRate(d, "USD");
    for (const c of need) {
      try {
        const r = await fetchFxRate(d, c);
        if (r.source === "exim" && usd.source === "exim" && per(usd) > 0)
          out[c] = { usd: Number((per(r) / per(usd)).toFixed(4)), mode: "auto" };
      } catch {
        // 이 통화만 건너뛴다 — 부르는 쪽이 "환율 없음"으로 알린다.
      }
    }
  } catch {
    // USD 고시조차 못 받으면 아무것도 채우지 않는다.
  }
  return out;
}

/** 저장본의 교차환율 — cross_fx(통화별) + 예전 칸 cost_fx(원가 통화 하나). 저장본은 직접입력으로
 *  연다: 열 때마다 오늘 시세로 바뀌면 보낸 견적의 단가가 달라진다. */
function readCrossFx(terms: unknown): CrossFx {
  const t = (terms || {}) as {
    cost_fx?: { cur?: string; usd?: number };
    cross_fx?: Record<string, { usd?: number }>;
  };
  const out: CrossFx = {};
  for (const [c, v] of Object.entries(t.cross_fx || {})) {
    if (v?.usd && Number(v.usd) > 0) out[c.toUpperCase()] = { usd: Number(v.usd), mode: "manual" };
  }
  const cf = t.cost_fx;
  if (cf?.cur && cf.usd && !out[cf.cur.toUpperCase()]) out[cf.cur.toUpperCase()] = { usd: Number(cf.usd), mode: "manual" };
  return out;
}

/** 저장할 거래조건에 교차환율을 싣는다 — cross_fx(통화별 전부) + 원가 통화가 USD·KRW 밖이면
 *  예전 칸 cost_fx 도(서버의 견적 Excel 이 그 칸으로 원가→판매 통화를 환산한다). */
function withCostFx(terms: QuotationTerms, costCur: string, crossAll: CrossFx, items: CustomerQuoteItem[], saleCur = ""): QuotationTerms {
  // 이 견적서에 쓰인 통화의 환율만 남긴다 — 딜의 다른 견적 때문에 받아 둔 환율은 싣지 않는다.
  const cross = usedCross(crossAll, costCur, items, saleCur);
  const { cost_fx: _a, cross_fx: _b, ...rest } = terms as QuotationTerms & { cost_fx?: unknown; cross_fx?: unknown };
  void _a; void _b;
  const saved: Record<string, { usd: number; mode: FxMode }> = {};
  for (const [c, v] of Object.entries(cross)) if (v.usd && v.usd > 0) saved[c] = { usd: v.usd, mode: v.mode };
  const out: QuotationTerms = { ...rest };
  if (Object.keys(saved).length) out.cross_fx = saved;
  const c = (costCur || "").toUpperCase();
  if (needsCross(c) && saved[c]) out.cost_fx = { cur: c, usd: saved[c].usd, mode: saved[c].mode };
  return out;
}

/** 통화마다 교차환율 칸(시세/직접) + 아직 환율이 없는 통화 경고. */
function CrossFxControls({ curs, cross, date, onRate, onMode }: {
  curs: string[];
  cross: CrossFx;
  date: string;
  onRate: (cur: string, usd: number | null) => void;
  onMode: (cur: string, mode: FxMode) => void;
}) {
  const missing = curs.filter((c) => !(cross[c]?.usd && Number(cross[c]?.usd) > 0));
  return (
    <>
      {curs.map((c) => (
        <FxRateControl
          key={c}
          label={`FX 1 ${c} = USD`}
          cur={c}
          per="USD"
          rate={cross[c]?.usd ?? null}
          onRate={(v) => onRate(c, v)}
          mode={cross[c]?.mode ?? "auto"}
          onMode={(m) => onMode(c, m)}
          date={date}
        />
      ))}
      {missing.length ? (
        <span className="pb-warn">
          Enter the {missing.join(" · ")} → USD rate — {missing.join(" · ")} costs are not converted until then.
        </span>
      ) : null}
    </>
  );
}

/** 고른 견적들이 모두 같게 적은 거래조건만 — 값이 하나라도 다르거나 빈 곳이 있으면 뺀다. */
function agreedTerms(quotes: VendorQuoteForImport[]): QuotationTerms | undefined {
  if (quotes.length === 0) return undefined;
  if (quotes.length === 1) return quotes[0].terms;
  const out: Record<string, string> = {};
  TERM_TEXT_KEYS.forEach((k) => {
    const vals = quotes.map((q) => String((q.terms as Record<string, unknown> | undefined)?.[k] ?? "").trim());
    if (vals[0] && vals.every((v) => v === vals[0])) out[k] = vals[0];
  });
  return out as QuotationTerms;
}

/** 이 딜에서 받은 견적들이 적어 보낸 거래조건 값 — Terms 편집기 목록 맨 앞에 세운다. */
function vendorTermSuggest(quotes: VendorQuoteForImport[]): Partial<Record<keyof QuotationTerms, string[]>> {
  const out: Partial<Record<keyof QuotationTerms, string[]>> = {};
  (["incoterms", "delivery_place", "payment_terms", "packing", "warranty"] as const).forEach((k) => {
    const vals = quotes
      .map((q) => String((q.terms as Record<string, unknown> | undefined)?.[k] ?? "").trim())
      .filter(Boolean);
    out[k] = [...new Set(vals)];
  });
  return out;
}

// 공급사 견적의 거래조건을 고객 견적으로 병합 — 값이 있는 항목만 덮어써
// 사용자가 이미 입력한 조건을 빈 값으로 지우지 않는다.
function mergeTermsFromVendorQuote(
  prev: QuotationTerms,
  vqTerms?: QuotationTerms
): QuotationTerms {
  if (!vqTerms) return prev;
  const next = { ...prev };
  // 문자열 조건만 옮긴다 — 견적서 약관 선택(clauses)은 고객 견적 고유값이라 제외.
  TERM_TEXT_KEYS.forEach((k) => {
    const v = vqTerms[k];
    if (v != null && v.trim() !== "") next[k] = v;
  });
  return next;
}

/** 공급사 견적 한 장을 고객 견적 품목으로.
 *
 * 원가는 문서의 원가 통화(costCurrency)로 환산해 싣는다 — 견적서 한 장의 Cost 칸은
 * 한 가지 자로 재야 매입 합계·마진이 말이 되기 때문이다. 벤더가 적어 보낸 숫자와 그
 * 통화는 줄에 그대로 남겨 둔다(src_cost·src_currency): 환율을 고치면 그 숫자에서 다시
 * 환산하고, "이 원가가 어디서 왔나"를 나중에도 되짚을 수 있다.
 */
/** 4단계 "⟳ Sync from vendor quotes" — 3단계에서 고친 L번호·품명·납기·Remark 를 출처 줄에서
 *  다시 가져온다(값은 그대로). 편집기 두 곳(신규·상세)이 같이 쓴다. */
function useSourceSync(
  items: CustomerQuoteItem[],
  vendorQuotes: VendorQuoteForImport[],
  setItems: (v: CustomerQuoteItem[]) => void,
  setMsg: (v: string | null) => void,
  setErr: (v: string | null) => void
) {
  const [state, setState] = useState<ReturnType<typeof sourceChanges> | null>(null);
  const rowNo = (index: number) => items.slice(0, index + 1).filter((it) => !isOptionRow(it)).length;
  return {
    open: () => setState(sourceChanges(items, vendorQuotes)),
    modal: state ? (
      <SourceSyncModal
        changes={state.changes}
        unmatched={state.unmatched}
        missing={state.missing}
        rowNo={rowNo}
        onClose={() => setState(null)}
        onApply={(picked) => {
          setItems(applySourceChanges(items, picked));
          setState(null);
          setErr(null);
          setMsg(`Synced ${picked.length} row(s) from the vendor quotes — prices unchanged. Save to keep.`);
        }}
      />
    ) : null,
  };
}

function customerQuoteItemsFromVendorQuote(
  vq: VendorQuoteForImport,
  defaultMargin: number,
  saleCurrency = "USD",
  roundDigits: number = DEFAULT_ROUND_DIGITS,
  rate: Fx = USD_KRW_RATE,
  costCurrency?: string
): CustomerQuoteItem[] {
  const costCur = (costCurrency || vq.currency || DEFAULT_COST_CURRENCY).toUpperCase();
  // 3단계에서 협의한 총액 할인 — 단가는 할인 전으로 적혀 있으니 원가로 쓸 때 깎는다.
  const vqDisc = Number(vq.terms?.discount_pct || 0);
  return vq.items.map((it): CustomerQuoteItem => {
    // 옵션 구분행은 제목만 있는 줄이라 원가·단가를 계산하지 않고 그대로 옮긴다.
    if (isOptionRow(it))
      return { part_no: "", description: it.description || "", qty: 0, unit: "",
               cost_price: null, margin_pct: null, unit_price: null, amount: null,
               row_kind: OPTION_ROW_KIND };
    const srcCost = Number(it.cost_price ?? 0) * discountFactor(vqDisc);
    const cost = convertCurrency(srcCost, vq.currency, costCur, rate);
    const unit = calcUnitPrice(cost, defaultMargin, costCur, saleCurrency, roundDigits, rate);
    const qty = Number(it.qty || 1);
    const row: CustomerQuoteItem = {
      part_no: it.part_no || "",
      description: it.description || "",
      type: it.type ?? "",
      serial_no: it.serial_no ?? "",
      qty,
      unit: it.unit || "PCS",
      cost_price: cost,
      margin_pct: defaultMargin,
      unit_price: unit,
      amount: unit * qty,
      lead_time: it.lead_time ?? "",
      remark: it.remark ?? "",
      lid: it.lid ?? "",
      // 완제품 — 이 한 줄이 덮는 딜 라인 전부(No. 칸 "L01–L14").
      ...(it.lids && it.lids.length > 1 ? { lids: it.lids } : {}),
      src_vq_id: vq.id,
      src_vendor: vq.vendor || "",
      src_vq_no: vq.vendor_quote_no || "",
      src_currency: (vq.currency || costCur).toUpperCase(),
      src_cost: srcCost,
      ...(discountFactor(vqDisc) < 1 ? { src_discount_pct: vqDisc } : {}),
    };
    return row;
  });
}

/** 채택된 줄(라인별 매입처)을 고객 견적 품목으로.
 *
 * 벤더 견적 한 장에서 통째로 불러오는 길(customerQuoteItemsFromVendorQuote)과 나란히
 * 서는 두 번째 길이다. 열일곱 줄을 A·B·C 세 곳에서 나눠 샀어도 고객이 받는 견적서는
 * 한 장이고, 그 한 장에는 우리가 어디서 샀는지가 드러나지 않아야 한다 — 그래서
 * 벤더가 자기 번호로 바꿔 적어 보낸 품번(vendor_part_no)은 여기서 쓰지 않는다.
 */
function customerQuoteItemsFromAwards(
  rows: AwardedItem[],
  defaultMargin: number,
  costCurrency: string,
  saleCurrency: string,
  roundDigits: number,
  rate: Fx
): CustomerQuoteItem[] {
  return rows.map((it) => {
    // 줄마다 매입처 통화가 다를 수 있다(A 는 KRW, B 는 USD) — 문서의 원가 통화로 환산해
    // 싣고, 받은 값(src_cost·src_currency)은 따로 안고 가 환율이 바뀌면 다시 환산된다.
    const disc = Number(it.discount_pct || 0);
    const srcCost = Number(it.cost_price ?? 0) * discountFactor(disc);
    const cost = convertCurrency(srcCost, it.currency || costCurrency, costCurrency, rate);
    const qty = Number(it.qty || 1);
    const unit = calcUnitPrice(cost, defaultMargin, costCurrency, saleCurrency, roundDigits, rate);
    return {
      part_no: it.part_no || "",
      description: it.description || "",
      type: it.type || "",
      serial_no: it.serial_no || "",
      qty,
      unit: it.unit || "PCS",
      cost_price: cost,
      margin_pct: defaultMargin,
      unit_price: unit,
      amount: unit * qty,
      lead_time: it.lead_time || "",
      remark: it.remark || "",
      category_id: it.category_id ?? null,
      applied_to: it.applied_to ?? null,
      lid: it.lid || "",
      ...(it.lids && it.lids.length > 1 ? { lids: it.lids } : {}),
      // 채택된 줄도 출처를 안고 간다 — 벤더 견적을 합쳐 담는 길과 같은 표식이라
      // 출처 띠·저장 시 문서 링크가 두 길을 가리지 않는다.
      src_vq_id: it.vendor_quote_id || null,
      src_vendor: it.vendor || "",
      src_vq_no: it.vendor_quote_no || "",
      src_currency: (it.currency || costCurrency).toUpperCase(),
      src_cost: srcCost,
      ...(discountFactor(disc) < 1 ? { src_discount_pct: disc } : {}),
    };
  });
}

/** 받은 견적별 총액 할인율(%) — 출처 띠가 "할인 반영됨 / 반영하기"를 가린다. */
function vqDiscounts(quotes: VendorQuoteForImport[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const q of quotes || []) {
    const p = Number(q.terms?.discount_pct || 0);
    if (p > 0) out[q.id] = p;
  }
  return out;
}

/** 벤더 견적 총액 할인율(%) → 원가에 곱할 비율(할인 없음·이상한 값이면 1). */
function discountFactor(pct?: number | null): number {
  const p = Number(pct || 0);
  return p > 0 && p < 100 ? 1 - p / 100 : 1;
}

/** 이미 실린 줄에 그 출처 견적의 할인을 입힌다 — 할인을 3단계에서 나중에 적었거나, 할인을
 *  원가에 반영하기 전에 불러온 견적. 이미 반영한 줄(src_discount_pct)은 건너뛰고, 마진은
 *  그대로 둔 채 단가만 다시 잡는다. */
function applyVendorDiscount(
  items: CustomerQuoteItem[],
  vqId: number,
  pct: number,
  costCur: string,
  saleCur: string,
  roundDigits: number,
  rate: Fx
): { items: CustomerQuoteItem[]; changed: number } {
  const f = discountFactor(pct);
  let changed = 0;
  const out = items.map((it) => {
    if (isOptionRow(it) || Number(it.src_vq_id || 0) !== vqId || Number(it.src_discount_pct || 0) > 0 || f === 1) return it;
    changed += 1;
    const cost = Number(it.cost_price || 0) * f;
    const unit = calcUnitPrice(cost, Number(it.margin_pct || 0), costCur, saleCur, it.round_digits ?? roundDigits, rate);
    return {
      ...it,
      cost_price: cost,
      src_cost: it.src_cost != null ? Number(it.src_cost) * f : it.src_cost,
      src_discount_pct: pct,
      unit_price: unit,
      amount: unit * Number(it.qty || 1),
    };
  });
  return { items: out, changed };
}

/** 고른 공급사 견적들을 한 품목표로 — 4단계의 취합. 편집기 두 곳(신규 작성·상세 수정)이
 *  같은 규칙을 써야 해서 여기 한 번만 적는다.
 *
 * 붙이기(append)면 지금 표 뒤에 잇고, 갈아 끼우기(replace)면 표를 비우고 싣는다. 겹치는
 * 줄은 건너뛴다(lib/quoteMerge.appendItems). 원가 통화는 표가 비어 있을 때만 첫 견적을
 * 따라가고, 이미 값이 실린 표에서는 문서의 통화를 지킨다 — 두 번째 견적을 부르는 일이
 * 첫 번째 견적의 원가를 다른 자로 바꿔 놓아서는 안 된다.
 */
function mergeVendorQuotes(opts: {
  quotes: VendorQuoteForImport[];
  ids: number[];
  mode: MergeMode;
  existing: CustomerQuoteItem[];
  defaultMargin: number;
  saleCurrency: string;
  costCurrency: string;
  roundDigits: number;
  rate: Fx;
}): { items: CustomerQuoteItem[]; costCurrency: string; msg: string } | { err: string } {
  const picked = opts.quotes.filter((q) => opts.ids.includes(q.id));
  if (picked.length === 0) return { err: "Pick at least one vendor quote." };
  const base = opts.mode === "replace" ? [] : opts.existing;
  const hadItems = base.some((it) => !isOptionRow(it));
  // 표가 비어 있으면 첫 견적의 통화를 문서의 원가 통화로 삼는다(예전 동작 그대로).
  const costCur = (hadItems ? opts.costCurrency : picked[0].currency || opts.costCurrency).toUpperCase();
  const bad = picked.filter((q) => !canConvert(q.currency, costCur, opts.rate));
  if (bad.length > 0) {
    const who = bad.map((q) => `${q.vendor} (${(q.currency || "").toUpperCase()})`).join(", ");
    return {
      err: `${who} cannot be converted to ${costCur} yet — enter the rate to USD on the Pricing band `
        + `(FX 1 … = USD), then load again.`,
    };
  }
  let items = base;
  let added = 0;
  let filled = 0;
  const skipped: string[] = [];
  let converted = 0;
  picked.forEach((q) => {
    const rows = customerQuoteItemsFromVendorQuote(
      q, opts.defaultMargin, opts.saleCurrency, opts.roundDigits, opts.rate, costCur
    );
    if ((q.currency || "").toUpperCase() !== costCur) converted += rows.filter((r) => !isOptionRow(r)).length;
    const r = appendItems(items, rows);
    items = r.items;
    added += r.added;
    filled += r.filled;
    skipped.push(...r.skipped);
  });
  // 완제품 줄이 덮은 라인의 빈 줄(딜 품목으로 미리 깔아 둔, 값·출처 없는 줄)은 걷어낸다 —
  // 그 라인은 이제 완제품 한 줄 안에 있다(No. 칸 "L01–L14").
  const coveredBy = new Set<string>();
  items.forEach((it) => (it.lids ?? []).slice(1).forEach((x) => coveredBy.add(x)));
  if (coveredBy.size) {
    items = items.filter((it) => isOptionRow(it) || !coveredBy.has(String(it.lid || ""))
      || Number(it.src_vq_id || 0) > 0 || Number(it.cost_price || 0) > 0);
  }
  return {
    items,
    costCurrency: costCur,
    msg: mergeMessage(
      added,
      picked.map((q) => ({ vendor: q.vendor, vq_no: q.vendor_quote_no })),
      { converted, filled, skipped, options: hasOptions(items) },
      costCur
    ),
  };
}

/** 문서에 매다는 원가 출처 링크(Quotation.vendor_quote_id). 줄에 출처가 적혀 있으면
 *  그쪽이 정본이고 — 한 곳이면 그 한 곳, 여러 곳이면 null — 출처를 적기 전에 만든
 *  옛 견적만 문서에 걸려 있던 옛 링크를 그대로 지킨다. */
function docSourceId(items: CustomerQuoteItem[], legacy: number | null): number | null {
  return costSources(items).length > 0 ? soleSourceId(items) : legacy;
}

/** 문서에만 남아 있는 옛 링크를 띠에 세울지 — 그 견적에서 온 줄이 하나도 없을 때만.
 *  줄이 있으면 그 줄들이 이미 출처 칩으로 서므로 같은 것을 두 번 적지 않는다. */
function legacySourceChip(
  items: CustomerQuoteItem[],
  quotes: VendorQuoteForImport[],
  legacy: number | ""
): { vendor: string; vq_no: string } | null {
  if (legacy === "") return null;
  if (costSources(items).some((s) => s.vq_id === legacy)) return null;
  const vq = quotes.find((v) => v.id === legacy);
  return vq ? { vendor: vq.vendor, vq_no: vq.vendor_quote_no } : null;
}

/** 원가 통화·환율이 바뀌었을 때 이 줄의 원가. 벤더가 준 숫자가 줄에 남아 있으면(src_cost)
 *  그 숫자에서 다시 환산한다 — 환산값을 다시 환산하면 오차가 쌓이고, 통화를 되돌려도
 *  원래 숫자로 돌아오지 않는다. 손으로 고친 원가는 앵커가 지워져 있어 그대로 둔다. */
function anchoredCost(it: CustomerQuoteItem, costCur: string, rate: Fx): number {
  const srcCur = (it.src_currency || "").toUpperCase();
  if (!srcCur || it.src_cost == null || !canConvert(srcCur, costCur, rate)) {
    return Number(it.cost_price || 0);
  }
  return convertCurrency(Number(it.src_cost), srcCur, costCur, rate);
}

// 저장된 거래조건에 Payment Terms 가 비어 있으면 고객/공급사 정보의 기본 결제조건으로
// 채운다. 이미 값이 있으면 그대로 둔다(사용자가 지정한 값 우선).
function seedPaymentTerms(
  terms: QuotationTerms | null | undefined,
  fallback: string | null | undefined
): QuotationTerms {
  const t = terms || {};
  if (t.payment_terms && t.payment_terms.trim()) return t;
  return { ...t, payment_terms: fallback || "" };
}

/** 문서 번호 칸 — 자동채번 번호가 미리 들어가 있고 바로 고칠 수 있다. ▾ 를 누르면
 *  자동 번호와 추천(개정 번호 등)이 펼쳐진다. 자동 번호 그대로면 옆에 (auto) 표시. */
function DocNoField({
  value,
  onChange,
  autoNo,
  suggestions,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  autoNo: string;
  suggestions: { qtn_no: string; note: string }[];
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const isAuto = !!autoNo && value.trim() === autoNo;
  const opts = [
    ...(autoNo ? [{ qtn_no: autoNo, note: "next number (auto)" }] : []),
    ...suggestions.filter((x) => x.qtn_no !== autoNo),
  ];
  return (
    <div className="docno-field" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
    }}>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        onKeyDown={(e) => { if (e.key === "ArrowDown") setOpen(true); if (e.key === "Escape") setOpen(false); }}
      />
      {isAuto ? <span className="docno-auto" title="Assigned when saved — the next free number at that moment">auto</span> : null}
      {opts.length ? (
        <button type="button" className="docno-toggle" aria-label="Suggested numbers" onClick={() => setOpen((o) => !o)}>▾</button>
      ) : null}
      {open && opts.length ? (
        <ul className="docno-menu" role="listbox">
          {opts.map((o) => (
            <li key={o.qtn_no}>
              <button
                type="button"
                className={o.qtn_no === value.trim() ? "on" : ""}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange(o.qtn_no); setOpen(false); }}
              >
                <b>{o.qtn_no}</b>
                <span>{o.note}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CustomerQuoteAction({
  rfqId,
  onDone,
  onCancel,
}: {
  rfqId: number;
  onDone: () => void;
  onCancel?: () => void;
}) {
  // Quotation No. — 자동채번 번호가 미리 들어가 있고 그대로 고칠 수 있다. 자동 번호를
  // 손대지 않고 저장하면 빈 값을 보내 서버가 그 순간의 다음 번호를 매긴다(그사이 누가
  // 같은 번호를 가져가도 겹치지 않게). 드롭다운에는 이 딜 기존 견적의 개정 번호 추천.
  const [qtnNo, setQtnNo] = useState("");
  const [autoNo, setAutoNo] = useState(""); // 자동채번 미리보기(다음 KMS-QUO 번호)
  const [noSuggest, setNoSuggest] = useState<{ qtn_no: string; note: string }[]>([]);
  // 이 딜에 이미 낸 견적들 — 번호 칸 아래에 보이고, 골라서 재견적(내용 복사)을 시작한다.
  const [existingQuotes, setExistingQuotes] = useState<ExistingQuote[]>([]);
  const [revisedFrom, setRevisedFrom] = useState<string>("");
  const [currency, setCurrency] = useState(DEFAULT_SALE_CURRENCY);
  const [costCurrency, setCostCurrency] = useState(DEFAULT_COST_CURRENCY);
  const [roundDigits, setRoundDigits] = useState<number>(DEFAULT_ROUND_DIGITS);
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [fxRate, setFxRate] = useState<number | null>(null);
  const [fxMode, setFxMode] = useState<FxMode>("auto");
  const [sentAt, setSentAt] = useState(nowLocalDt());
  const [items, setItems] = useState<CustomerQuoteItem[]>([]);
  // 유효기간 기본 30일 — 화면에서 일수/날짜 어느 쪽으로든 고칠 수 있다.
  const [validUntil, setValidUntil] = useState(() => defaultValidUntil(nowLocalDt()));
  const [defaultMargin, setDefaultMargin] = useState(DEFAULT_MARGIN_PCT);
  const effRate = fxRate ?? USD_KRW_RATE;
  // USD·KRW 밖 통화의 교차환율(1 SGD = ? USD) — 원가 통화만이 아니라 이 견적에 실리는
  // 모든 통화(SGD 로 받은 공급사 견적 등)를 통화별로 든다. terms.cross_fx(+ 원가 통화는
  // 예전 칸 cost_fx)에 저장한다. 예전엔 EUR→USD 를 1:1 로 환산했다(712 EUR = 712 USD).
  const [crossFx, setCrossFx] = useState<CrossFx>({});
  const crossRef = useRef(crossFx);
  crossRef.current = crossFx;
  const fxAll = fxWithCross(effRate, crossFx);
  // 실을 견적의 통화 중 환율이 없는 외화는 그 자리에서 매매기준율을 받아 채운다(Pricing 에서 고칠 수 있다).
  async function ensureCross(curs: string[]): Promise<Fx> {
    const missing = curs.map((c) => (c || "").toUpperCase())
      .filter((c) => needsCross(c) && !(crossRef.current[c]?.usd && Number(crossRef.current[c]?.usd) > 0));
    if (missing.length) {
      const got = await marketCross(missing, sentAt);
      if (Object.keys(got).length) {
        const next = { ...crossRef.current, ...got };
        crossRef.current = next;
        setCrossFx(next);
      }
    }
    return fxWithCross(effRate, crossRef.current);
  }
  const [terms, setTerms] = useState<QuotationTerms>(
    withDefaultTerms({ remarks: "Bank charges outside Korea shall be borne by Buyer." })
  );
  const [vendorQuotes, setVendorQuotes] = useState<VendorQuoteForImport[]>([]);
  const [importVqId, setImportVqId] = useState<number | "">("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [docType, setDocType] = useState<"quotation" | "proforma_invoice">("quotation");
  const [qtn, setQtn] = useState<{ id: number; qtn_no: string } | null>(null);
  const [email, setEmail] = useState<{ to: string; subject: string; body: string; smtp_configured: boolean } | null>(null);
  const [to, setTo] = useState("");
  // 편집 뷰와 동일한 Detail/Email 탭 구조.
  const [tab, setTab] = useState<DetailTab>("edit");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sync = useSourceSync(items, vendorQuotes, setItems, setMsg, setErr);

  /** 기존 견적의 개정 번호 — 서버 추천("… revised", 이미 있으면 "revised 2")을 먼저 쓴다. */
  function revisedNoOf(no: string): string {
    // 같은 뿌리(004 · 004 revised · 004 revised 2…)는 한 번호로 이어진다 — 서버가 이미 쓰인
    // 번호를 건너뛴 다음 개정 번호를 뿌리별로 하나 준다.
    const base = (v: string) => v.replace(/\s*(?:revised|rev\.?)\s*\d*\s*$/i, "").trim().toUpperCase();
    const hit = noSuggest.find((x) => base(x.qtn_no) === base(no));
    return hit ? hit.qtn_no : `${no.replace(/\s*(?:revised|rev\.?)\s*\d*\s*$/i, "")} revised`;
  }
  // 재견적 — 고른 견적의 품목·가격 설정·조건을 그대로 옮기고 번호를 개정 번호로. 발송일과
  // 유효기간은 오늘 기준으로 새로 잡는다(옛 견적의 기한을 물려받으면 이미 지난 날짜일 수 있다).
  async function reviseFrom(q: ExistingQuote) {
    if (items.some((it) => Number(it.cost_price || 0) > 0 || Number(it.unit_price || 0) > 0)
        && !confirm(`Replace the lines and pricing below with ${q.qtn_no || "that quotation"}?`)) return;
    setBusy(true);
    setErr(null);
    try {
      const data = await fetchCustomerQuotationDetail(q.id);
      setCurrency(data.currency || DEFAULT_SALE_CURRENCY);
      setCostCurrency(data.cost_currency || data.currency || DEFAULT_COST_CURRENCY);
      setRoundDigits(typeof data.round_digits === "number" ? data.round_digits : DEFAULT_ROUND_DIGITS);
      setDefaultMargin(typeof data.margin_pct === "number" ? data.margin_pct : itemsMargin(data.items) ?? DEFAULT_MARGIN_PCT);
      setDiscountPct(Number(data.discount_pct || 0));
      setFxRate(typeof data.fx_rate === "number" ? data.fx_rate : null);
      setFxMode(typeof data.fx_rate === "number" ? "manual" : "auto");
      setCrossFx(readCrossFx(data.terms));
      setTerms(withDefaultTerms(data.terms || {}));
      setItems(data.items || []);
      setQtnNo(revisedNoOf(q.qtn_no));
      setRevisedFrom(q.qtn_no);
      setMsg(`Copied ${q.qtn_no} — change the discount (or anything else) and save as ${revisedNoOf(q.qtn_no)}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load that quotation");
    } finally {
      setBusy(false);
    }
  }

  // 자동채번 미리보기(다음 Quotation No.) 로드.
  useEffect(() => {
    fetchNextQuotationNo(rfqId || undefined)
      .then((r) => {
        setAutoNo(r.qtn_no);
        setNoSuggest(r.suggestions ?? []);
        setExistingQuotes(r.existing ?? []);
        setQtnNo((cur) => cur || r.qtn_no);
      })
      .catch(() => setAutoNo(""));
  }, [rfqId]);

  // RFQ 품목 정보로 기본 seed (cost 없음) — 공급사 견적을 불러오면 cost 가 채워진다.
  useEffect(() => {
    if (!rfqId) {
      setItems([]);
      setVendorQuotes([]);
      return;
    }
    fetchRfqDetail(rfqId)
      .then((d) =>
        setItems(
          // 딜의 품목을 값이 비어 있는 자리로 먼저 깔아 둔다. 라인 ID·분류를 함께 옮기는
          // 것은 공급사 견적을 부를 때 이 자리를 제 이름으로 되찾기 위해서다 — 품번만으로
          // 맞추면 벤더가 품번을 제 번호로 바꿔 적은 줄이 새 줄로 하나 더 선다.
          d.items.map((it) => ({
            part_no: it.part_no,
            description: it.description,
            qty: Number(it.qty || 1),
            unit: it.unit || "PCS",
            cost_price: 0,
            margin_pct: DEFAULT_MARGIN_PCT,
            unit_price: 0,
            amount: 0,
            lid: it.lid || "",
            category_id: it.category_id ?? null,
            applied_to: it.applied_to ?? null,
            row_kind: it.row_kind || "",
          }))
        )
      )
      .catch(() => setItems([]));
    fetchRfqVendorQuotes(rfqId)
      .then((d) => setVendorQuotes(d.vendor_quotes))
      .catch(() => setVendorQuotes([]));
  }, [rfqId]);

  // 고른 공급사 견적들의 품목·cost_price 를 불러와 기본 마진을 적용한다. 여러 장을 고르면
  // 한 품목표로 합쳐 담고, 딜 품목으로 미리 깔아 둔 빈 줄은 제자리에서 값이 채워진다.
  async function loadVendorQuotes(ids: number[], mode: MergeMode) {
    const fx = await ensureCross(vendorQuotes.filter((q) => ids.includes(q.id)).map((q) => q.currency || ""));
    const r = mergeVendorQuotes({
      quotes: vendorQuotes, ids, mode, existing: items,
      defaultMargin, saleCurrency: currency, costCurrency, roundDigits, rate: fx,
    });
    setMergeOpen(false);
    if ("err" in r) {
      setMsg(null);
      setErr(r.err);
      return;
    }
    setItems(r.items);
    setCostCurrency(r.costCurrency);
    // 거래조건은 고른 견적들이 **모두 같게** 적은 것만 옮긴다(한 장이면 그 한 장 전부).
    // 세 곳이 서로 다르게 적은 조건을 겹쳐 쓰면 마지막 한 곳의 조건이 고객에게 나간다 —
    // 그런 칸은 그대로 두고, 같은 값(DESMI 두 건의 "Shanghai, China")은 옮긴다.
    setTerms((prev) => mergeTermsFromVendorQuote(prev, agreedTerms(vendorQuotes.filter((v) => ids.includes(v.id)))));
    // 견적 유효기간 — 벤더 견적의 유효기간을 따라간다(여러 장이면 가장 이른 날: 그 뒤엔 원가가 안 지켜진다).
    const vu = earliestValidUntil(vendorQuotes.filter((v) => ids.includes(v.id)));
    if (vu) setValidUntil(vu);
    setImportVqId("");
    setMsg(r.msg);
    // 품목은 들어왔지만 기본 마진이 계산 불가 값이면 단가가 원가 그대로 들어온다 — 알려 준다.
    setErr(marginRangeError(defaultMargin));
  }

  // 잘못 부른 견적을 한 번에 되돌린다 — 그 출처에서 온 줄만 걷어낸다.
  function dropSource(vqId: number) {
    const gone = costSources(items).find((x) => x.vq_id === vqId);
    setItems(withoutSource(items, vqId));
    setErr(null);
    setMsg(gone ? `Removed ${gone.lines} line(s) loaded from ${gone.vendor} (${gone.vq_no || "—"}).` : null);
  }
  // 3단계 받은 견적의 총액 할인을 이미 실린 줄의 원가에 입힌다(마진 유지, 단가만 다시).
  async function applySourceDiscount(vqId: number, pct: number) {
    const fx = await ensureCross(vendorQuotes.filter((q) => q.id === vqId).map((q) => q.currency || ""));
    const r = applyVendorDiscount(items, vqId, pct, costCurrency, currency, roundDigits, fx);
    setItems(r.items);
    setErr(null);
    setMsg(r.changed ? `Applied the vendor's ${pct}% discount to ${r.changed} line(s) — costs and prices updated, margins kept. Save to keep.` : null);
  }

  // 3단계에서 줄마다 고른 매입처를 그대로 이 견적에 싣는다. 한 벤더에서 다 사는 딜이면
  // 위쪽 "Load Vendor quote" 로 족하고, 줄마다 매입처가 다르면 이쪽이다 — 벤더가 셋이어도
  // 고객이 받는 견적서는 한 장이고, 그 한 장에 세 곳의 값이 한 줄씩 제자리에 선다.
  async function importAwardedLines() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const aw = await fetchAwardedItems(rfqId);
      if (!aw.items.length) {
        setErr("No lines have been awarded yet — pick a vendor per line in stage 3 (⊞ Compare & award).");
        return;
      }
      // 한 통화면 원가 통화를 그 통화로 맞춘다. 여러 통화에 걸치면 지금 원가 통화로
      // 줄마다 환산해 싣는다 — 환율이 없는 통화가 끼면 마진이 틀어지므로 먼저 말하고 멈춘다.
      const cur = aw.currencies.length === 1 ? aw.currencies[0] || costCurrency : costCurrency;
      const fx = await ensureCross([...aw.currencies, cur]);
      const noRate = aw.currencies.filter((c) => !canConvert(c, cur, fx));
      if (noRate.length) {
        setErr(
          `No exchange rate from ${noRate.join(", ")} to ${cur} — set the cost currency to one of the awarded currencies, or enter the rate.`
        );
        return;
      }
      setCostCurrency(cur);
      setItems(customerQuoteItemsFromAwards(aw.items, defaultMargin, cur, currency, roundDigits, fx));
      const vendors = aw.by_vendor.map((g) => g.vendor).filter(Boolean);
      setMsg(
        `Loaded ${aw.items.length} awarded line(s) from ${vendors.length} vendor(s): ${vendors.join(" · ")}`
        + (aw.currencies.length > 1 ? ` — ${aw.currencies.join(" · ")} converted to ${cur}.` : ".")
      );
      setErr(marginRangeError(defaultMargin));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load the awarded lines");
    } finally {
      setBusy(false);
    }
  }

  // Pricing 밴드에 입력한 값(원가/판매 통화·환율·올림 단위·마진)을 Item list 전체에 한 번에 반영.
  function applyPricing() {
    if (items.length === 0) return;
    // 마진이 계산 불가능한 값이면 아무것도 바꾸지 않고 이유를 알린다(예전에는 마진 없이
    // 원가만 환산돼 "반영이 안 된다"로 보였다).
    const bad = marginRangeError(defaultMargin);
    if (bad) {
      setMsg(null);
      setErr(bad);
      return;
    }
    setErr(null);
    setItems((prev) => applyMarginToAll(prev, defaultMargin, costCurrency, currency, roundDigits, fxAll));
    setMsg(pricingAppliedMsg(items.length, defaultMargin, costCurrency, currency, roundDigits, effRate));
  }

  // 옵션(대안)이 있으면 대표(첫) 옵션만 센다 — 택일하는 안을 더한 금액은 팔 값이 아니다.
  const total = countedItems(items).reduce((sum, it) => sum + Number(it.amount || 0), 0);
  // 센트 아래 꼬리(4,300.0000001)를 남기지 않는다 — 금액으로 할인을 넣으면 율이 무한소수가 된다.
  const finalTotal = Math.round(total * (1 - Number(discountPct || 0) / 100) * 100) / 100;

  async function submit() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const r = await createCustomerQuote(rfqId, currency, finalTotal, items, validUntil, undefined, withCostFx(terms, costCurrency, crossFx, items, currency), qtnNo.trim() === autoNo ? "" : qtnNo.trim(), sentAt, costCurrency, roundDigits, discountPct, fxRate, docSourceId(items, importVqId === "" ? null : importVqId), defaultMargin);
      setQtn({ id: r.id, qtn_no: r.qtn_no });
      // 파일명에 선박명이 들어간다 — 이 폼은 딜 정보를 들고 있지 않아 저장본에서 읽는다.
      fetchCustomerQuotationDetail(r.id)
        .then((q) => promptDriveSave(quotationDriveRequest({ id: r.id, rfqId, no: r.qtn_no, vessel: q.vessel })))
        .catch(() => {});
      setMsg(`Sent — ${r.qtn_no}`);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Send failed");
    } finally {
      setBusy(false);
    }
  }

  async function makeEmailPreview() {
    if (!qtn) return;
    setBusy(true);
    setErr(null);
    try {
      const p = await previewQuotationEmail(qtn.id, "en");
      setEmail(p);
      setTo(p.to);
      setSubject(p.subject);
      setBody(p.body);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Email preview failed");
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    if (!qtn) return;
    const res = await fetch(quotationPdfUrl(qtn.id, docType), {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      setErr("PDF download failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // 견적서는 서버가 붙인 "견적번호 선박명.pdf" 를 쓴다(PI 는 종전대로 _pi 꼬리).
    a.download = docType === "quotation"
      ? filenameFromDisposition(res, `${qtn.qtn_no}.pdf`)
      : `${qtn.qtn_no}_${docType}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
    archiveIssuedDoc(blob, a.download, `qtn:${qtn.id}`, docType === "quotation" ? "quotation" : "pi");
  }

  async function sendEmail() {
    if (!qtn) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await sendQuotationEmail({ qtnId: qtn.id, to, subject, body, docType });
      setMsg(`Email sent: ${r.sent_date}`);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Email sending failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <DetailTabBar tab={tab} onTab={setTab} />
      {tab === "edit" ? (
      <>
      {/* 문서 정보 — 견적 식별·일자. 4필드 한 줄. */}
      <div className="stage-card">
      <div className="form-section-title">Basic Info</div>
      {/* 원가 출처는 품목표 위 출처 띠에 선다 — 한 견적서가 공급사 견적 여러 장을 안을 수
          있어, 문서 머리에 벤더 한 곳만 걸어 두면 나머지가 화면에서 사라진다. */}
      <div className="form-grid quote-meta-grid quote-meta-grid--3">
        <div className="form-field">
          <label>Quotation No.</label>
          <DocNoField
            value={qtnNo}
            onChange={setQtnNo}
            autoNo={autoNo}
            suggestions={noSuggest}
            placeholder="KMS-QUO-yymm-nnn"
          />
        </div>
        <div className="form-field">
          <label>Sent at</label>
          <input type="datetime-local" value={sentAt} onChange={(e) => setSentAt(e.target.value)} />
        </div>
        <ValidUntilField sentAt={sentAt} value={validUntil} onChange={setValidUntil} />
      </div>
      {existingQuotes.length ? (
        <div className="qtn-existing">
          <span className="qtn-existing-t">Earlier quotations in this project</span>
          {existingQuotes.map((q) => (
            <span key={q.id} className={`qtn-existing-chip${revisedFrom === q.qtn_no ? " on" : ""}`}>
              <b>{q.qtn_no || `#${q.id}`}</b>
              <span className="qtn-existing-meta">
                {[q.sent, `${q.currency} ${q.amount.toLocaleString()}`, q.discount_pct ? `−${q.discount_pct}%` : ""]
                  .filter(Boolean).join(" · ")}
              </span>
              {q.qtn_no ? (
                <>
                  <button
                    type="button"
                    className="qtn-existing-btn"
                    disabled={busy}
                    onClick={() => reviseFrom(q)}
                    title={`Copy its lines, pricing and terms into this new quotation, numbered ${revisedNoOf(q.qtn_no)}`}
                  >
                    Revise
                  </button>
                  <button
                    type="button"
                    className="qtn-existing-btn ghost"
                    onClick={() => setQtnNo(revisedNoOf(q.qtn_no))}
                    title={`Only set the number to ${revisedNoOf(q.qtn_no)} — keep the lines below`}
                  >
                    No. only
                  </button>
                </>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
      </div>

      {/* 가격 설정 — 아래 Item list 단가 계산에 직접 반영되므로 표에 붙인 밴드로 둔다. */}
      <div className="pricing-band">
        <span className="pb-title">Pricing</span>
        <div className="form-field">
          <label>Cost</label>
          <CurrencyToggle
            value={costCurrency}
            onChange={(c) => { setCostCurrency(c); setItems((prev) => recomputeCustomerQuoteItems(prev, c, currency, roundDigits, fxAll)); }}
          />
        </div>
        <div className="form-field">
          <label>→ Sale</label>
          <CurrencyToggle
            value={currency}
            onChange={(c) => { setCurrency(c); setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, c, roundDigits, fxAll)); }}
          />
        </div>
        {/* USD↔KRW 환율은 KRW 가 낀 환산에서만 값에 들어간다(SGD→USD 같은 환산에서는 지워진다) —
            원가·판매 통화나 실린 줄에 KRW 가 없으면 감춘다(헷갈린다). 값은 그대로 들고 저장한다. */}
        {usesKrw(costCurrency, currency, items) ? (
          <FxRateControl
            label="FX 1 USD ="
            rate={fxRate}
            onRate={(v) => { setFxRate(v); setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, currency, roundDigits, fxWithCross(v ?? USD_KRW_RATE, crossFx))); }}
            mode={fxMode}
            onMode={setFxMode}
            date={sentAt}
          />
        ) : null}
        {/* USD·KRW 밖 통화마다 교차환율 — 원가 통화, 견적서 줄의 출처 통화, 이 딜의 공급사 견적 통화. */}
        <CrossFxControls
          curs={crossCurrencies(costCurrency, items, currency)}
          cross={crossFx}
          date={sentAt}
          onRate={(c, v) => {
            const next = { ...crossRef.current, [c]: { usd: v, mode: crossRef.current[c]?.mode ?? "auto" } };
            crossRef.current = next;
            setCrossFx(next);
            setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, currency, roundDigits, fxWithCross(effRate, next)));
          }}
          onMode={(c, m) => {
            const next = { ...crossRef.current, [c]: { usd: crossRef.current[c]?.usd ?? null, mode: m } };
            crossRef.current = next;
            setCrossFx(next);
          }}
        />
        <div className="form-field">
          <label>Round up to</label>
          <RoundUnitSelect
            value={roundDigits}
            onChange={(d) => { setRoundDigits(d); setItems((prev) => recomputeCustomerQuoteItems(prev, costCurrency, currency, d, fxAll)); }}
          />
        </div>
        <div className="form-field">
          <label>Margin</label>
          <input
            className={"num" + (isUnreachableMargin(defaultMargin) ? " num-bad" : "")}
            type="number"
            max={MAX_MARGIN_PCT}
            style={{ width: 64 }}
            value={defaultMargin}
            onChange={(e) => setDefaultMargin(Number(e.target.value))}
            title={`Margin on the sale price — unit price = cost ÷ (1 − margin). Must be under ${MAX_MARGIN_PCT}% (50% = twice the cost).`}
          />
          <span className="pb-unit">%</span>
          {/* 마진%가 원가의 몇 배인지 — "마진 100% = 2배"로 오해하기 쉬워 배수를 같이 보여준다. */}
          <MarginFactorHint pct={defaultMargin} />
        </div>
        {/* Apply 는 마지막 설정 줄의 오른쪽 끝(margin-left:auto) — 따로 줄을 끊으면 빈 줄이 하나 생긴다. */}
        {/* 잘못된 마진은 Apply 를 누르기 전에, 버튼 바로 옆에서 알린다. */}
        {isUnreachableMargin(defaultMargin) ? (
          <span className="pb-warn">
            Margin must stay under {MAX_MARGIN_PCT}% — it is measured on the sale price, so 50% sells at twice the cost.
          </span>
        ) : null}
        <button
          type="button"
          className="btn pb-apply"
          onClick={applyPricing}
          disabled={items.length === 0}
          title="Apply the pricing settings above to every item below"
        >
          Apply
        </button>
      </div>

      {/* 원가 출처 띠 — 이 견적서의 원가가 어느 공급사 견적에서 왔는지, 각각 몇 줄·얼마인지. */}
      <QuoteSourceBand
        sources={costSources(items)}
        manual={manualLines(items)}
        costCurrency={costCurrency}
        onDrop={dropSource}
        discounts={vqDiscounts(vendorQuotes)}
        onApplyDiscount={applySourceDiscount}
        onOpen={() => setMergeOpen(true)}
        onSync={sync.open}
      />
      {sync.modal}
      <CustomerQuoteItemEditor
        rfqId={rfqId}
        items={items}
        onChange={setItems}
        currency={currency}
        costCurrency={costCurrency}
        roundDigits={roundDigits}
        rate={effRate}
        fx={fxAll}
        decimals={terms.decimals ?? null}
        onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d }))}
        headerActions={
          <>
            {/* 받은 견적을 골라 싣는다 — 여러 장을 고르면 한 품목표로 합쳐 담는다. */}
            <button className="btn sm" onClick={() => setMergeOpen(true)} disabled={vendorQuotes.length === 0}
                    title={vendorQuotes.length === 0
                      ? "No vendor quote has been received for this deal yet"
                      : "Pick one or more received vendor quotes and load their lines into this quotation"}>
              Load Vendor quote{vendorQuotes.length > 1 ? "s" : ""}
            </button>
            {/* 한 벤더에서 다 사는 딜이면 왼쪽 버튼이면 된다. 줄마다 매입처가 다르면
                이쪽 — 3단계에서 고른 결과를 그대로 싣는다. */}
            <button className="btn sm" onClick={importAwardedLines} disabled={busy}
                    title="Load the lines you awarded in stage 3 — one row per line, each at its own vendor's price">
              Load awarded lines
            </button>
          </>
        }
      />
      {mergeOpen ? (
        <VendorQuoteMergeModal
          quotes={vendorQuotes}
          items={items}
          costCurrency={costCurrency}
          fx={fxAll}
          onLoad={loadVendorQuotes}
          onClose={() => setMergeOpen(false)}
        />
      ) : null}

      <DiscountSummary
        subtotal={total}
        discountPct={discountPct}
        onDiscountChange={setDiscountPct}
        currency={currency}
        rate={effRate}
      />

      <TermsEditor terms={terms} onChange={setTerms} rfqId={rfqId} clauses suggest={vendorTermSuggest(vendorQuotes)} clauseContext={{ validUntil, quoteDate: sentAt }} />

      <div className="form-actions stage-actions">
        <StageTotal label="Final" value={finalTotal} currency={currency} rate={effRate} />
        <button
          className="btn danger"
          disabled
          title="No saved quotation to delete yet"
          style={{ marginRight: "auto" }}
        >
          Delete
        </button>
        <button className="btn primary" onClick={submit} disabled={busy || items.length === 0}>
          {busy ? "Saving…" : "Save"}
        </button>
        {onCancel ? (
          <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        ) : null}
      </div>
      </>
      ) : (
      <>
      {!qtn ? (
        <span className="hint-inline">Save the quotation in the Detail tab first, then generate the PDF/email here.</span>
      ) : null}
      {qtn ? (
        <div className="panel" style={{ boxShadow: "none" }}>
          <div className="sub-h">Send — {qtn.qtn_no}</div>
          <div className="form-grid">
            <div className="form-field">
              <label>Document type</label>
              <select value={docType} onChange={(e) => setDocType(e.target.value as "quotation" | "proforma_invoice")}>
                <option value="quotation">Quotation</option>
                <option value="proforma_invoice">Proforma Invoice (PI)</option>
              </select>
            </div>
          </div>
          <div className="form-actions stage-actions">
            <button className="btn" onClick={downloadPdf}>Download PDF</button>
            <button className="btn" onClick={makeEmailPreview} disabled={busy}>Preview email</button>
          </div>
        </div>
      ) : null}

      {email ? (
        <div className="panel" style={{ boxShadow: "none" }}>
          {!email.smtp_configured ? <div className="action-err">SMTP not configured: real sending is unavailable.</div> : null}
          <div className="form-grid">
            <div className="form-field">
              <label>Recipient email</label>
              <input value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="form-field">
              <label>Subject</label>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
          </div>
          <div className="form-field">
            <label>Body</label>
            <textarea className="po-textarea" value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <button className="btn primary" onClick={sendEmail} disabled={busy || !to || !email.smtp_configured}>
            {docType === "proforma_invoice" ? "Send PI email" : "Send quotation email"}
          </button>
        </div>
      ) : null}
      </>
      )}
      {msg ? <span className="action-ok">{msg}</span> : null}
      {err ? <span className="action-err">{err}</span> : null}
    </div>
  );
}

/** 한 품목 줄에 들어온 공급사 견적 하나 — 4단계 줄 상세에서 원가를 바꿔 고르는 후보. */
type LineQuoteOption = {
  vendor: string;
  vendor_quote_id: number;
  vendor_quote_no: string;
  /** 할인 전 단가 — 원가로 쓸 때 discount_pct 로 깎는다. */
  unit_cost: number;
  discount_pct: number;
  currency: string;
  lead_time: string;
};

function CustomerQuoteItemEditor({
  rfqId = 0,
  items,
  onChange,
  currency = "USD",
  costCurrency = "USD",
  roundDigits = DEFAULT_ROUND_DIGITS,
  rate = USD_KRW_RATE,
  fx,
  headerActions,
  decimals = null,
  onDecimals,
}: {
  items: CustomerQuoteItem[];
  onChange: (items: CustomerQuoteItem[]) => void;
  /** 금액 소수 자릿수(엑셀 0 / 0.0 / 0.00) — 견적서 PDF·Excel 과 같은 자리. 안 고르면 단가 올림
   *  자릿수(양수일 때만), 그 밖은 0. */
  decimals?: number | null;
  onDecimals?: (d: number | null) => void;
  currency?: string;
  costCurrency?: string;
  roundDigits?: number;
  rate?: number;
  /** 원가 환산 기준 — 원가가 EUR 처럼 USD·KRW 밖이면 교차환율을 함께 담는다. 없으면 rate. */
  fx?: Fx;
  // 품목표 헤더의 "+ Add" 옆 보조 액션(예: "Load Vendor quote").
  headerActions?: React.ReactNode;
  /** 딜 — 줄마다 받은 공급사 견적을 불러와 원가를 바꿔 고르는 데 쓴다(0 이면 기능 숨김). */
  rfqId?: number;
}) {
  const conv: Fx = fx ?? rate;
  // 줄(lid)별로 받은 견적들 — 3단계 비교표와 같은 원천(line-board). 값이 0 인 칸은
  // 견적을 못 낸 것이라 후보에 넣지 않는다.
  const [lineQuotes, setLineQuotes] = useState<Record<string, LineQuoteOption[]>>({});
  const [pickMsg, setPickMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!rfqId) return;
    let alive = true;
    fetchLineBoard(rfqId)
      .then((b) => {
        if (!alive) return;
        const byVrfq = new Map(b.vendors.map((v) => [v.key ?? String(v.vrfq_id), v.vendor]));
        const out: Record<string, LineQuoteOption[]> = {};
        for (const [lid, row] of Object.entries(b.cells)) {
          const opts: LineQuoteOption[] = [];
          for (const [vrfq, c] of Object.entries(row)) {
            if (c.state !== "quoted" || c.unit_cost == null || !(Number(c.unit_cost) > 0) || !c.vendor_quote_id) continue;
            opts.push({
              vendor: byVrfq.get(vrfq) || "",
              vendor_quote_id: c.vendor_quote_id,
              vendor_quote_no: c.vendor_quote_no || "",
              unit_cost: Number(c.unit_cost),
              discount_pct: Number(c.discount_pct || 0),
              currency: (c.currency || "USD").toUpperCase(),
              lead_time: c.lead_time || "",
            });
          }
          if (opts.length) out[lid] = opts;
        }
        setLineQuotes(out);
      })
      .catch(() => { /* 비교 후보가 없을 뿐 — 편집은 그대로 된다 */ });
    return () => { alive = false; };
  }, [rfqId]);
  // 발행 자릿수 — 서버 print_decimals 와 같은 규칙(terms.decimals → 양수 round_digits → 0).
  const dec: number = decimals ?? Math.min(Math.max(roundDigits ?? 0, 0), 3);
  const roundRow = (it: CustomerQuoteItem, d: number): CustomerQuoteItem => {
    if (isOptionRow(it)) return it;
    const up = Number(it.unit_price || 0);
    if (!up) return it.amount == null ? it : { ...it, amount: roundTo(Number(it.amount || 0), d) };
    const unit_price = roundTo(up, d);
    return { ...it, unit_price, amount: roundTo(unit_price * Number(it.qty || 1), d) };
  };
  function changeDecimals(d: number | null) {
    onDecimals?.(d);
    if (d == null) return;
    onChange(items.map((it) => roundRow(it, d)));
  }
  // 반올림 안 된 단가·금액이 들어오면(불러오기·직접 입력) 값 자체를 발행 자릿수로 맞춘다 —
  // 견적서 PDF 는 그 자리로 찍히므로 화면 합계가 문서와 달라지지 않게.
  useEffect(() => {
    const next = items.map((it) => roundRow(it, dec));
    if (next.some((it, i) => Number(it.unit_price || 0) !== Number(items[i].unit_price || 0) || Number(it.amount || 0) !== Number(items[i].amount || 0)))
      onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, dec]);
  // 같은 라인(lid) 줄이 여럿이면 대안(한 줄만 합계)·세트(모두 합계) 표식을 맞춘다 —
  // 표식이 없던 옛 견적도 열면 "대안 · 맨 위 줄만 합계"로 잡힌다(lib/quoteOptions.ts).
  useEffect(() => {
    const next = applyLineAlts(items);
    if (next !== items) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  const groups = lineGroups(items);
  /** 대안 묶음에서 합계에 넣을 줄을 고른다. */
  function pickAlt(i: number) {
    const idx = groups.get(String(items[i]?.lid || "")) || [];
    onChange(items.map((it, k) => (idx.includes(k) ? { ...it, line_mode: "alt", alt_off: k !== i } : it)));
  }
  /** 라인 묶음을 대안 ↔ 세트로 바꾼다. 대안으로 돌아가면 맨 위 줄이 합계에 들어간다. */
  function toggleLineMode(i: number) {
    const idx = groups.get(String(items[i]?.lid || "")) || [];
    const toSet = (items[idx[0]]?.line_mode || "alt") !== "set";
    onChange(items.map((it, k) => (idx.includes(k)
      ? { ...it, line_mode: toSet ? "set" : "alt", alt_off: toSet ? false : k !== idx[0] }
      : it)));
  }
  /** 이 줄의 올림 단위 — 줄에 따로 준 값이 없으면 견적 Pricing 의 "Round up to". */
  const rdOf = (it: CustomerQuoteItem): number => it.round_digits ?? roundDigits;
  /** 줄마다 올림 단위를 바꾼다(null = 견적 기본값으로 되돌림). 원가가 있으면 원가·마진에서
   *  단가를 다시 낸다 — 이미 올린 값을 다시 올리면 더 굵은 단위에서 되돌아갈 수 없어서다.
   *  원가가 없는(단가만 손으로 친) 줄은 지금 단가를 그 단위로 올린다. */
  function patchRound(i: number, d: number | null) {
    onChange(items.map((it, idx) => {
      if (idx !== i || isOptionRow(it)) return it;
      const next: CustomerQuoteItem = { ...it, round_digits: d };
      const cost = Number(next.cost_price || 0);
      const unit = cost > 0
        ? calcUnitPrice(cost, Number(next.margin_pct || 0), costCurrency, currency, rdOf(next), conv)
        : roundUp(Number(next.unit_price || 0), rdOf(next));
      return { ...next, unit_price: unit, amount: unit * Number(next.qty || 1) };
    }));
  }
  /** 줄 상세에서 다른 공급사 견적을 고른다 — 원가·출처·납기를 그 견적으로 바꾸고 그 줄의
   *  마진으로 단가를 다시 잡는다. 3단계 채택에도 같은 선택을 저장해 발주(6단계)가 어긋나지 않게. */
  function pickLineQuote(i: number, opt: LineQuoteOption) {
    const it = items[i];
    if (!it) return;
    if (!canConvert(opt.currency, costCur, conv)) {
      setPickMsg(`No exchange rate from ${opt.currency} to ${costCur} — enter the rate in Pricing first.`);
      return;
    }
    const net = opt.unit_cost * discountFactor(opt.discount_pct);
    const cost = convertCurrency(net, opt.currency, costCur, conv);
    const margin = Number(it.margin_pct ?? 0);
    const unit = calcUnitPrice(cost, margin, costCurrency, currency, rdOf(it), conv);
    onChange(items.map((row, idx) => idx !== i ? row : {
      ...row,
      cost_price: cost,
      unit_price: unit,
      amount: unit * Number(row.qty || 1),
      lead_time: opt.lead_time || row.lead_time || "",
      src_vq_id: opt.vendor_quote_id,
      src_vendor: opt.vendor,
      src_vq_no: opt.vendor_quote_no,
      src_currency: opt.currency,
      src_cost: net,
      src_discount_pct: discountFactor(opt.discount_pct) < 1 ? opt.discount_pct : null,
    }));
    setPickMsg(null);
    if (rfqId && it.lid) {
      saveLineAwards(rfqId, [{ lid: it.lid, vendor_quote_id: opt.vendor_quote_id }])
        .catch((e) => setPickMsg(`Cost changed here, but the stage-3 award was not saved: ${e instanceof Error ? e.message : e}`));
    }
  }
  function patch(i: number, key: keyof CustomerQuoteItem, value: string) {
    onChange(
      items.map((it, idx) => {
        if (idx !== i) return it;
        const next: CustomerQuoteItem = { ...it };
        // 옵션 표시행은 제목(description)만 있는 행이라 금액 재계산 분기를 타지 않는다.
        if (isOptionRow(it)) {
          if (key === "description") next.description = value;
          return next;
        }
        if (key === "qty" || key === "cost_price" || key === "margin_pct" || key === "unit_price" || key === "amount") {
          (next[key] as number | null) = parseAmountInput(value);
        } else {
          (next[key] as string) = value;
        }
        // 원가를 손으로 고쳤으면 그 값은 더 이상 벤더가 준 숫자가 아니다 — 환산 앵커를
        // 놓는다(놓지 않으면 환율·원가 통화를 바꾸는 순간 손으로 고친 값이 되돌아간다).
        if (key === "cost_price") next.src_cost = null;
        if (key === "cost_price" || key === "margin_pct" || key === "qty") {
          const unit = calcUnitPrice(Number(next.cost_price || 0), Number(next.margin_pct || 0), costCurrency, currency, rdOf(next), conv);
          next.unit_price = unit;
          next.amount = unit * Number(next.qty || 1);
        }
        if (key === "unit_price" || key === "qty") {
          next.amount = Number(next.unit_price || 0) * Number(next.qty || 1);
        }
        return next;
      })
    );
  }
  // 분류는 숫자/문자 필드가 아니라 별도 setter — patch() 의 재계산 분기를 타지 않는다.
  function patchCategory(i: number, id: number | null) {
    onChange(items.map((it, idx) => (idx === i ? { ...it, category_id: id } : it)));
  }
  /** 용역이 닿은 계통 — 분류와 달리 품목 마스터로 올리지 않는다(건마다 달라서). */
  function patchApplied(i: number, id: number | null) {
    onChange(items.map((it, idx) => (idx === i ? { ...it, applied_to: id } : it)));
  }
  // 새 품목은 마지막 행의 단위·마진을 이어받아 견적 기준과 맞춘다.
  const blank = (): CustomerQuoteItem => {
    const last = items[items.length - 1];
    return {
      part_no: "",
      description: "",
      qty: 1,
      unit: last?.unit || "PCS",
      cost_price: 0,
      margin_pct: last?.margin_pct ?? 0,
      unit_price: 0,
      amount: 0,
      lead_time: "",
      remark: "",
      category_id: null,
    };
  };
  // 새 품목은 고른 행 바로 아래에 — 선택이 없으면 맨 끝(insertRowBelowSelection).
  function add() {
    onChange(insertRowBelowSelection(items, sel, blank()));
  }
  // 옵션(대안) 구분행 — 이 줄부터 다음 옵션 전까지가 한 안이고, 끝에 그 안의 Total 이 선다.
  // 제목만 있는 행이라 수량·금액은 두지 않는다(lib/quoteOptions.ts).
  function addOption() {
    const row: CustomerQuoteItem = {
      ...blank(),
      row_kind: OPTION_ROW_KIND,
      description: "",
      qty: 0,
      unit: "",
      cost_price: null,
      margin_pct: null,
      unit_price: null,
      amount: null,
    };
    onChange(insertOptionRow(items, sel, row, hasOptions(items)));
    sel.clear();
  }
  // 붙여넣기·Ctrl+D 도 손으로 친 것과 같은 결과가 되도록 patch() 의 재계산 분기를 그대로 옮긴 것.
  const normalizeRow = (it: CustomerQuoteItem, changed: string[]): CustomerQuoteItem => {
    if (isOptionRow(it)) return it;
    const next: CustomerQuoteItem = { ...it };
    if (changed.includes("cost_price")) next.src_cost = null;   // 손으로 들어온 원가 — 앵커를 놓는다
    if (changed.includes("cost_price") || changed.includes("margin_pct") || changed.includes("qty")) {
      const unit = calcUnitPrice(Number(next.cost_price || 0), Number(next.margin_pct || 0), costCurrency, currency, rdOf(next), conv);
      next.unit_price = unit;
      next.amount = unit * Number(next.qty || 1);
    }
    if (changed.includes("unit_price") || changed.includes("qty")) {
      next.amount = Number(next.unit_price || 0) * Number(next.qty || 1);
    }
    return next;
  };
  const costCur = (costCurrency || "USD").toUpperCase();
  const saleCur = (currency || "USD").toUpperCase();
  // 매입 합계(원가×수량, 원가 통화) · 매출 합계(판매 Amount, 판매 통화)를 각각 표기.
  // 이 견적이 실제로 남기는 마진 — 행마다 입력한 마진%가 아니라 합계끼리의 결과다.
  // 둘은 자주 어긋난다: 단가를 올림 단위로 올리고(40% → 40.5%), 행마다 마진을 달리
  // 주고, 어떤 행은 단가를 손으로 고친다. 행 값만 보이면 "40%짜리 견적"이라고 읽지만
  // 정작 확인해야 하는 건 이 한 숫자다. 매입은 판매 통화로 환산해 같은 자로 잰다.
  const sumsOf = (list: CustomerQuoteItem[]) => {
    const purchase = list.reduce((sum, it) => sum + Number(it.cost_price || 0) * Number(it.qty || 1), 0);
    const sales = list.reduce((sum, it) => sum + Number(it.amount || 0), 0);
    const purchaseInSale = convertCurrency(purchase, costCurrency, currency, conv);
    const profit = sales - purchaseInSale;
    return { purchase, sales, purchaseInSale, profit, marginPct: sales > 0 ? (profit / sales) * 100 : null };
  };
  // 한 줄의 실제 마진 % — 합계 마진과 같은 식을 그 줄에만 적용한다. 매출이 0 이면 없음.
  const lineActualMargin = (it: CustomerQuoteItem): number | null => {
    const sales = Number(it.amount || 0);
    if (!(sales > 0)) return null;
    const cost = convertCurrency(Number(it.cost_price || 0) * Number(it.qty || 1), costCurrency, currency, conv);
    return ((sales - cost) / sales) * 100;
  };
  // 옵션(대안)이 있으면 표는 옵션별 Subtotal 로 끊기고, 맨 아래 합계행은 그것들을 모두
  // 더한 Total 이다(lib/quoteOptions.ts · 서버 _counted_rows 와 같은 규칙).
  const plan = optionPlan(items);
  const foot = sumsOf(countedItems(items));
  const purchaseTotal = foot.purchase;
  const total = foot.sales;
  const purchaseInSale = foot.purchaseInSale;
  const profit = foot.profit;
  const marginPct = foot.marginPct;
  const sel = useRowSelection(items.length);
  // 상세(서브행) 펼침 상태 — 품목 인덱스 기준. 행이 지워지면 인덱스가 밀리므로 함께 초기화한다.
  const [openRows, setOpenRows] = useState<Set<number>>(() => new Set());
  const [allOpen, setAllOpen] = useState(false);
  const isOpen = (i: number) => allOpen || openRows.has(i);
  // 전체 펼침(allOpen) 상태에서 캐럿을 누르면 그 행만 접혀야 한다 — 현재 펼쳐진 상태를
  // openRows 로 실체화한 뒤 해당 행만 뒤집는다(안 그러면 나머지가 통째로 접힌다).
  const toggleRow = (i: number) => {
    const base = allOpen ? new Set(items.map((_, idx) => idx)) : openRows;
    const next = new Set(base);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setAllOpen(false);
    setOpenRows(next);
  };
  // 접힌 상태에서도 "이 행엔 상세값이 있다" 를 캐럿에 표시하기 위한 판정.
  // (Lead Time 은 주행 컬럼으로 올라갔으므로 여기서 세지 않는다.)
  const hasDetail = (it: CustomerQuoteItem) =>
    Boolean(it.type || it.serial_no || it.category_id);

  // 주행(main row)은 금액 계산에 쓰이는 컬럼 + 견적서에 그대로 찍히는 Lead Time·Remark 를
  // 둔다. 나머지 부수 필드(Type·Serial No.·Category)는 행을 펼쳤을 때 나오는 서브행으로
  // 내렸다 — 15컬럼이 한 줄에 있어 가로 스크롤이 생기고 Description 이 접히던 걸 없애기 위함.
  // (Lead Time 과 Remark 는 견적서 품목표에 컬럼으로 인쇄되므로 표에서 바로 보이고 채워져야
  // 한다. 특히 납기는 공급사 견적에서 그대로 넘어오는 값이라 서브행에 숨어 있으면 무엇이
  // 실려 왔는지 행마다 펴 봐야 알 수 있었다.)
  const cols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "part_no", label: "Part No." },
    { key: "description", label: "Description" },
    { key: "qty", label: "Qty", className: "num" },
    { key: "unit", label: "Unit" },
    { key: "cost", label: `Cost (${costCur})`, className: "num" },
    { key: "cost_amount", label: `Cost Amount (${costCur})`, className: "num" },
    { key: "margin", label: "Margin % (set)", className: "num" },
    // 실제 마진 — (매출 − 매입[판매통화 환산]) ÷ 매출. 올림·단가 직접 수정까지 반영된 결과라
    // 위의 설정 마진과 다를 수 있다. 계산 칸(입력 없음).
    { key: "actual_margin", label: "Actual margin %", className: "num" },
    // 줄별 올림 단위 — 비워 두면 Pricing 의 "Round up to" 를 따른다.
    { key: "round", label: "Round up" },
    { key: "unit_price", label: `Unit Price (${saleCur})`, className: "num" },
    { key: "amount", label: `Amount (${saleCur})`, className: "num" },
    { key: "lead_time", label: "Lead Time" },
    { key: "remark", label: "Remark" },
    // 원가 출처 — 공급사 견적 여러 장을 한 장에 합쳐 담으면 "이 줄은 어디서 왔나"가 표에서
    // 바로 보여야 한다. 고객에게 나가는 문서에는 찍히지 않는 내부 칸이다(숨길 수 있다).
    { key: "source", label: "Source" },
  ];
  // 폰 접기(phone 표식)를 쓰지 않는 유일한 품목표 — 이 표의 일은 "원가(Purchase) → 마진 →
  // 판매가(Sales)" 를 나란히 놓고 값을 맞추는 것이라, 그중 무엇을 감춰도 표가 제 일을
  // 못 한다. 폰에서도 전 컬럼을 그대로 두고 좌우 스크롤로 본다(좌측 체크박스·No. 는 고정).
  const grid = useItemGrid("cquote-items", cols);
  // 서브행 <td colSpan> 이 덮을 칸 수 — 숨긴 컬럼을 빼고 센다.
  const mainColSpan = grid.cols.filter((c) => c.fixed || !grid.layout.hidden.has(c.key)).length;
  // fields 순서 = keys.cell(i, 0..10) 열 번호. Cost Amount·Amount 는 계산 컬럼이라 뺀다.
  // 주행 필드(0~8)를 앞에, 서브행 필드(9~10)를 뒤에 둔다 — 엑셀에서 여러 컬럼을 한 번에
  // 붙여넣을 때 화면에 보이는 주행 컬럼 순서와 맞아야 값이 제자리에 들어간다.
  const keys = useItemGridKeys<CustomerQuoteItem>({
    items,
    onChange,
    fields: ["part_no", "description", "qty", "unit", "cost_price", "margin_pct", "unit_price", "lead_time", "remark", "type", "serial_no"],
    numeric: ["qty", "cost_price", "margin_pct", "unit_price"],
    blank,
    headers: ["Part No.", "Description", "Qty", "Unit", `Cost (${costCur})`, "Margin %", `Unit Price (${saleCur})`, "Lead Time", "Remark", "Type", "Serial No."],
    sel,
    normalizeRow,
  });

  // 상위 그룹 헤더 — 표시 중인 컬럼을 코드 순서로 훑어 Purchase(Cost·Cost Amount)·
  // Sales(Unit Price·Amount) 구간을 colspan 으로 묶는다(숨김 반영해 항상 정렬 유지).
  const groupOfCol = (key: string): string =>
    key === "cost" || key === "cost_amount" ? "Purchase"
      : key === "unit_price" || key === "amount" ? "Sales"
        : "";
  const groupSegments: { label: string; span: number; keys: string[] }[] = [];
  for (const c of grid.cols) {
    if (!c.fixed && grid.layout.hidden.has(c.key)) continue;
    const label = groupOfCol(c.key);
    const last = groupSegments[groupSegments.length - 1];
    if (last && last.label === label) {
      last.span += 1;
      last.keys.push(c.key);
    } else {
      groupSegments.push({ label, span: 1, keys: [c.key] });
    }
  }

  // 합계행(tfoot)도 colspan 으로 구성한다 — "Total" 라벨을 No.~Unit 구간을 통합한 셀 가운데에
  // 두고, 매입 합계는 Cost Amount 칸, 매출 합계는 Amount 칸에 둔다. 그룹행과 같은 방식으로
  // 숨김 컬럼을 건너뛰어 항상 정렬을 맞춘다(.ig-foot → ItemGridStyle nth-child 규칙에서 제외).
  type FootRole = "label" | "purchase" | "margin" | "sales" | "empty";
  // 합계의 마진은 결과값이라 Actual margin 칸에 둔다(그 칸을 숨겼으면 설정 마진 칸으로).
  const actualHidden = grid.layout.hidden.has("actual_margin");
  const footRole = (key: string): FootRole =>
    key === "cost_amount" ? "purchase"
      : key === "actual_margin" || (key === "margin" && actualHidden) ? "margin"
        : key === "amount" ? "sales"
          : key === "__seq" || key === "part_no" || key === "description" ||
              key === "qty" || key === "unit" ? "label"
            : "empty";
  const footSegments: { role: FootRole; span: number; keys: string[] }[] = [];
  for (const c of grid.cols) {
    if (!c.fixed && grid.layout.hidden.has(c.key)) continue;
    const role = footRole(c.key);
    const last = footSegments[footSegments.length - 1];
    // label·empty 는 연속 구간을 합치고, 값(purchase·margin·sales)은 단일 칸으로 둔다.
    if (last && last.role === role && role !== "purchase" && role !== "margin" && role !== "sales") {
      last.span += 1;
      last.keys.push(c.key);
    } else {
      footSegments.push({ role, span: 1, keys: [c.key] });
    }
  }
  // 그룹 헤더행·합계행은 colspan 으로 직접 만든 셀이라 컬럼 폭 규칙(nth-child)에서 빠진다.
  // 어느 컬럼을 덮는지 알려 주면 ItemGridStyle 이 그 셀 폭도 함께 고정한다(없으면 auto 로 남은
  // 1칸짜리 셀이 컬럼 폭 지정을 무력화해 그 컬럼만 안 좁아진다).
  const gridSpans = [...groupSegments.map((s) => s.keys), ...footSegments.map((s) => s.keys)];
  // 합계 칸을 아주 좁게 줄이면 금액이 여러 줄로 접히는데, 거기에 환율 주석까지 넣으면 행이
  // 지나치게 높아진다. 그 컬럼이 좁을 때는 주석을 접어 둔다(환율은 표 위 컨트롤에도 보인다).
  const footFxVisible = (k: string) => (grid.layout.widths[k] ?? 999) >= 130;

  // 합계 칸(매입 · 마진 · 매출) — 표 아래 합계행과 옵션별 소계행이 같은 함수를 쓴다.
  // 두 줄이 같은 칸에 같은 자로 서야 "이 옵션이 전체에서 얼마인지"를 눈으로 견줄 수 있다.
  const summaryCells = (
    label: React.ReactNode,
    v: ReturnType<typeof sumsOf>,
    fx: boolean,
    cls: string
  ) =>
    footSegments.map((s, fi) => {
      if (s.role === "label")
        return (
          <td key={fi} className={`${cls} foot-total-label`} colSpan={s.span} {...igSpan(s.keys)}>
            {label}
          </td>
        );
      if (s.role === "purchase")
        return (
          <td key={fi} className={`${cls} num total-value foot-purchase`} colSpan={s.span} {...igSpan(s.keys)}>
            <DualCurrencyAmount value={v.purchase} currency={costCurrency} rate={rate} />
            {fx && footFxVisible("cost_amount") ? (
              <span className="fx-note">Purchase · {fxRateText(rate)}</span>
            ) : null}
          </td>
        );
      // 최종 마진 — 매출 합계 기준(= (매출 − 매입) ÷ 매출). 행에 적은 마진%가 아니라
      // 올림·개별 수정까지 반영된 결과라, 손실이면 붉게 세운다.
      if (s.role === "margin")
        return (
          <td
            key={fi}
            className={`${cls} num total-value foot-margin${v.profit < 0 ? " loss" : ""}`}
            colSpan={s.span}
            {...igSpan(s.keys)}
            title={
              v.marginPct == null
                ? undefined
                : `Final margin on the sale total — (${dualCurrencyText(v.sales, currency, rate)}`
                  + ` − ${dualCurrencyText(v.purchaseInSale, currency, rate)}) ÷ sales`
            }
          >
            {v.marginPct == null ? null : (
              <span className="dual-amount">
                <span className="dual-line primary">{v.marginPct.toFixed(1)}%</span>
                <span className="dual-line converted">
                  {moneyText(v.profit)} {saleCur}
                </span>
              </span>
            )}
          </td>
        );
      if (s.role === "sales")
        return (
          <td key={fi} className={`${cls} num total-value foot-sales`} colSpan={s.span} {...igSpan(s.keys)}>
            <DualCurrencyAmount value={v.sales} currency={currency} rate={rate} />
            {fx && footFxVisible("amount") ? (
              <span className="fx-note">Sales · {fxRateText(rate)}</span>
            ) : null}
          </td>
        );
      return <td key={fi} className={cls} colSpan={s.span} {...igSpan(s.keys)} />;
    });


  return (
    <div className="stage-card stage-card--items">
      <div className="items-head">
        <div className="sub-h">Item list</div>
        <div className="items-head-actions">
          {headerActions}
          {onDecimals ? <DecimalsSelect value={dec} onChange={changeDecimals} /> : null}
          {/* 상세 서브행 일괄 펼침 — 개별 행 캐럿(▸)과 별도. */}
          <button
            type="button"
            className={`btn sm${allOpen ? " primary" : ""}`}
            title="Show Type · Serial No. · Category for every row"
            onClick={() => { setAllOpen((v) => !v); setOpenRows(new Set()); }}
          >
            {allOpen ? "Hide details" : "Details"}
          </button>
          <ItemColsButton grid={grid} />
          <ItemGridHint />
          <CopyRowsButton grid={keys} sel={sel} />
          <MoveRowsButtons items={items} sel={sel} onChange={onChange} onMoved={() => setOpenRows(new Set())} />
          <DeleteSelectedButton
            sel={sel}
            onDelete={() => { deleteSelectedRows(items, sel, onChange); setOpenRows(new Set()); }}
          />
          <button
            type="button"
            className="btn sm"
            title={
              sel.count > 0
                ? "Insert an option divider above the selected row — that row and the ones under it become this option."
                : hasOptions(items)
                  ? "Start another option at the end of the list."
                  : "Put an option divider at the top — the items below become Option 1."
            }
            onClick={addOption}
          >
            {sel.count > 0 ? "+ Option above" : "+ Option"}
          </button>
          <button
            className="btn sm items-head-add"
            title={sel.count > 0 ? "Insert a row below the selected row" : "Add a row at the end"}
            onClick={add}
          >
            {sel.count > 0 ? "+ Add below" : "+ Add"}
          </button>
        </div>
      </div>
      <div className="table-wrap item-box">
        <ItemGridStyle grid={grid} spans={gridSpans} />
        <table className={`mini wide lead-tools ${grid.tableClass}`}>
          <thead>
            <tr className="ig-group-row">
              {groupSegments.map((s, gi) => (
                <th
                  key={gi}
                  className={`ig-group${s.label ? ` grp-${s.label.toLowerCase()}` : ""}`}
                  colSpan={s.span}
                  {...igSpan(s.keys)}
                >
                  {s.label}
                </th>
              ))}
            </tr>
            <tr>
              <ItemSelectHeaderCell count={items.length} sel={sel} />
              <th className="seq">No.</th>
              <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
              <ItemTh grid={grid} k="description">Description</ItemTh>
              <ItemTh grid={grid} k="qty" className="num">Qty</ItemTh>
              <ItemTh grid={grid} k="unit">Unit</ItemTh>
              <ItemTh grid={grid} k="cost" className="num th-purchase">Cost ({costCur})</ItemTh>
              <ItemTh grid={grid} k="cost_amount" className="num th-purchase">Cost Amount ({costCur})</ItemTh>
              <ItemTh grid={grid} k="margin" className="num">Margin % (set)</ItemTh>
              <ItemTh grid={grid} k="actual_margin" className="num">Actual margin %</ItemTh>
              <ItemTh grid={grid} k="round">Round up</ItemTh>
              <ItemTh grid={grid} k="unit_price" className="num th-sales">Unit Price ({saleCur})</ItemTh>
              <ItemTh grid={grid} k="amount" className="num th-sales">Amount ({saleCur})</ItemTh>
              <ItemTh grid={grid} k="lead_time">Lead Time</ItemTh>
              <ItemTh grid={grid} k="remark">Remark</ItemTh>
              <ItemTh grid={grid} k="source">Source</ItemTh>
            </tr>
          </thead>
          <tbody>
            {plan.map((entry) => {
              // 옵션 소계행 — 그 옵션의 품목만 세어 매입·마진·매출을 합계행과 같은 칸에 세운다.
              // 첫 옵션 앞에 놓인(=아직 어느 안에도 속하지 않은) 품목 덩어리는 소계를 달지
              // 않는다: 옵션이 하나뿐일 때 그 값이 맨 아래 Total 과 같은 숫자가 되어 한
              // 화면에 두 번 찍힌다.
              if (entry.kind === "total")
                return entry.block.no === null ? null : (
                  <tr className="ig-subtotal-row" key={`t${entry.block.headerIndex}`}>
                    {summaryCells(entry.label, sumsOf(countedItems(entry.block.items)), false, "ig-foot ig-subtotal")}
                  </tr>
                );
              const i = entry.index;
              const it = entry.item;
              // 옵션 구분행 — 제목 한 칸이 표 폭을 다 쓴다(이 줄부터 다음 옵션 전까지가 한 안).
              if (entry.kind === "option")
                return (
                  <OptionTitleRow
                    key={`o${i}`}
                    index={i}
                    sel={sel}
                    label={`${entry.label.split(".")[0]}.`}
                    value={it.description}
                    colSpan={mainColSpan - 1}
                    onChange={(v) => patch(i, "description", v)}
                    cellProps={keys.cell(i, 1)}
                  />
                );
              return (
                <Fragment key={i}>
              <tr className={itemRowClass(i) + (it.alt_off ? " alt-off" : "")}>
                <ItemSelectCell index={i} sel={sel} />
                <td className="seq">
                  <button
                    type="button"
                    className={`item-exp${isOpen(i) ? " on" : ""}${hasDetail(it) ? " has" : ""}`}
                    title={isOpen(i) ? "Hide details" : "Show details (Type · Serial No. · Category)"}
                    onClick={() => toggleRow(i)}
                  >
                    ▸
                  </button>
                  {entry.seq}
                  {it.lid ? (
                    <span className={`seq-lid${(it.lids?.length ?? 0) > 1 ? " seq-lids" : ""}`}
                          title={isChargeRow(it)
                            ? `Charge for ${(it.lids?.length ?? 0) > 1 ? it.lids!.join(", ") : it.lid} — always counted in the Total, never an alternative`
                            : (it.lids?.length ?? 0) > 1
                            ? `One complete item covering ${it.lids!.length} project lines: ${it.lids!.join(", ")} — printed the same way on the quotation`
                            : "Line ID — also printed on the quotation sent to the customer"}>
                      {(it.lids?.length ?? 0) > 1 ? lineRangeText(it.lids!) : it.lid}
                    </span>
                  ) : null}
                  {/* 부대비용(운임 등) — 품목들에 딸린 비용이라 대안으로 묶지 않고 늘 합계에 넣는다.
                      품명으로 가늠하므로 잘못 짚었으면 눌러서 보통 품목으로 돌린다. */}
                  {isChargeRow(it) ? (
                    <button
                      type="button"
                      className="line-charge"
                      title="Charge (freight, packing …) — counted in the Total and never grouped as an alternative of the item with the same line. Click if this row is actually an item."
                      onClick={() => onChange(items.map((x, n) => (n === i ? { ...x, charge: false } : x)))}
                    >
                      CHARGE
                    </button>
                  ) : it.charge === false && CHARGE_RE.test(String(it.description || "")) ? (
                    <button
                      type="button"
                      className="line-charge off"
                      title="Marked as an item. Click to treat it as a charge again."
                      onClick={() => onChange(items.map((x, n) => (n === i ? { ...x, charge: null } : x)))}
                    >
                      item
                    </button>
                  ) : null}
                  {/* 같은 라인이 여러 줄 — 대안이면 합계에 넣을 한 줄을 고르고, 세트면 모두 넣는다. */}
                  {groups.has(String(it.lid || "")) ? (() => {
                    const idx = groups.get(String(it.lid || ""))!;
                    const set = it.line_mode === "set";
                    return (
                      <span className="line-alt">
                        {idx[0] === i ? (
                          <button
                            type="button"
                            className={`line-mode${set ? " set" : ""}`}
                            title={set
                              ? `Set — all ${idx.length} rows of ${it.lid} are added to the total. Click to treat them as alternatives.`
                              : `Alternatives — only the checked row of ${it.lid} is added to the total. Click to add them all up as a set.`}
                            onClick={() => toggleLineMode(i)}
                          >
                            {set ? "SET" : "ALT"}
                          </button>
                        ) : null}
                        {set ? null : (
                          <label className="alt-pick" title={it.alt_off ? "Not in the total — printed as “Alt.”. Click to count this row instead." : "Counted in the total"}>
                            <input type="radio" name={`alt-${it.lid}`} checked={!it.alt_off} onChange={() => pickAlt(i)} />
                            {it.alt_off ? "Alt." : "Total"}
                          </label>
                        )}
                      </span>
                    );
                  })() : null}
                </td>
                <td><textarea {...keys.cell(i, 0)} className="wrapcell" rows={1} value={it.part_no} onChange={(e) => patch(i, "part_no", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 1)} className="desc" rows={1} value={it.description} onChange={(e) => patch(i, "description", e.target.value)} /></td>
                <td><AmountInput {...keys.cell(i, 2)} className="num" value={it.qty} onChange={(e) => patch(i, "qty", e.target.value)} /></td>
                <td><input {...keys.cell(i, 3)} value={it.unit} onChange={(e) => patch(i, "unit", e.target.value)} /></td>
                <td><AmountInput {...keys.cell(i, 4)} className="num" value={it.cost_price} onChange={(e) => patch(i, "cost_price", e.target.value)} /></td>
                <td className="num">{amountInputValue(Number(it.cost_price || 0) * Number(it.qty || 1))}</td>
                {/* 100% 이상은 단가를 낼 수 없는 값이라(원가 그대로 계산됨) 칸을 빨갛게 표시한다. */}
                <td><AmountInput
                  {...keys.cell(i, 5)}
                  className={"num" + (isUnreachableMargin(it.margin_pct) ? " num-bad" : "")}
                  title={isUnreachableMargin(it.margin_pct) ? marginRangeError(Number(it.margin_pct || 0)) ?? "" : undefined}
                  value={it.margin_pct}
                  onChange={(e) => patch(i, "margin_pct", e.target.value)}
                /></td>
                {(() => {
                  const m = lineActualMargin(it);
                  return (
                    <td
                      className={"num actual-margin" + (m != null && m < 0 ? " loss" : "")}
                      title={m == null ? undefined : "(Amount − Cost Amount) ÷ Amount — after round-up and any price you typed in"}
                    >
                      {m == null ? <span className="dash">—</span> : `${m.toFixed(1)}%`}
                    </td>
                  );
                })()}
                {/* 줄별 올림 단위 — "Auto" 는 Pricing 의 Round up to 를 따른다. */}
                <td>
                  <select
                    className={"round-cell" + (it.round_digits != null ? " on" : "")}
                    value={it.round_digits == null ? "" : String(it.round_digits)}
                    title={it.round_digits == null
                      ? `Follows Pricing › Round up to (${roundUnitLabel(roundDigits)})`
                      : `This line rounds up to ${roundUnitLabel(it.round_digits)}`}
                    onChange={(e) => patchRound(i, e.target.value === "" ? null : Number(e.target.value))}
                  >
                    <option value="">Auto ({roundUnitLabel(roundDigits)})</option>
                    {ROUND_DIGIT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </td>
                <td><AmountInput {...keys.cell(i, 6)} className="num" value={it.unit_price} decimals={dec} onChange={(e) => patch(i, "unit_price", e.target.value)} /></td>
                <td className="num">{amountInputValue(it.amount, dec)}</td>
                {/* 납기 — 공급사 견적에서 그대로 넘어오고 견적서 품목표에도 인쇄되는 값. */}
                <td><textarea {...keys.cell(i, 7)} className="wrapcell" rows={1} value={it.lead_time ?? ""} onChange={(e) => patch(i, "lead_time", e.target.value)} /></td>
                {/* 견적서 품목표의 Remark 칸에 그대로 찍히는 값. */}
                <td><textarea {...keys.cell(i, 8)} className="wrapcell" rows={1} value={it.remark ?? ""} onChange={(e) => patch(i, "remark", e.target.value)} /></td>
                {/* 원가 출처 — 읽기만 하는 칸이다. 고객 문서에는 나가지 않는다. */}
                <td className="src-cell">
                  {it.src_vq_id ? (
                    <span
                      className="src-tag"
                      title={
                        `${it.src_vendor || "—"} · ${it.src_vq_no || "—"}`
                        + (it.src_cost != null && (it.src_currency || "").toUpperCase() !== costCur
                          ? ` · quoted ${amountInputValue(it.src_cost)} ${it.src_currency}`
                          : "")
                      }
                    >
                      <VendorName name={it.src_vendor || ""} />
                    </span>
                  ) : (
                    <span className="dash">—</span>
                  )}
                  {(lineQuotes[it.lid || ""]?.length ?? 0) > 1 ? (
                    <button
                      type="button"
                      className="src-alt"
                      title="Compare the quotes for this line and pick the cost"
                      onClick={() => { if (!isOpen(i)) toggleRow(i); }}
                    >
                      {lineQuotes[it.lid || ""].length} quotes ▾
                    </button>
                  ) : null}
                </td>
              </tr>
              {/* 상세 서브행 — 주행에서 내린 부수 필드. 접혀 있으면 렌더하지 않는다.
                  colSpan 은 표시 중인 주행 칸 수와 맞춘다(컬럼을 숨겨도 정렬 유지). */}
              {isOpen(i) ? (
                <tr className="item-subrow">
                  <td colSpan={mainColSpan}>
                    <div className="isr-fields">
                      {/* Lead Time·Remark 는 주행 컬럼으로 올라갔다(견적서 품목표에 그대로 인쇄되는 값). */}
                      <label className="isr-f">
                        <span className="isr-l">1. Type</span>
                        <textarea {...keys.cell(i, 9)} className="wrapcell" rows={1} value={it.type ?? ""} onChange={(e) => patch(i, "type", e.target.value)} />
                      </label>
                      <label className="isr-f">
                        <span className="isr-l">2. Serial No.</span>
                        <textarea {...keys.cell(i, 10)} className="wrapcell" rows={1} value={it.serial_no ?? ""} onChange={(e) => patch(i, "serial_no", e.target.value)} />
                      </label>
                      <span className="isr-f">
                        <span className="isr-l">3. Category</span>
                        <CategoryCell
                          value={it.category_id}
                          partNo={it.part_no}
                          description={it.description}
                          onChange={(id) => patchCategory(i, id)}
                          appliedTo={it.applied_to}
                          onAppliedToChange={(id) => patchApplied(i, id)}
                        />
                      </span>
                    </div>
                    {lineQuotes[it.lid || ""]?.length ? (() => {
                      const opts = lineQuotes[it.lid || ""];
                      const inCost = opts.map((o) =>
                        canConvert(o.currency, costCur, conv) ? convertCurrency(o.unit_cost, o.currency, costCur, conv) : null);
                      const known = inCost.filter((v): v is number => v != null);
                      const low = known.length ? Math.min(...known) : null;
                      return (
                        <div className="lq-pick">
                          <span className="isr-l">4. Cost — quotes for this line</span>
                          <div className="lq-opts">
                            {opts.map((o, k) => {
                              const on = it.src_vq_id === o.vendor_quote_id;
                              const v = inCost[k];
                              return (
                                <button
                                  key={o.vendor_quote_id}
                                  type="button"
                                  className={"lq-opt" + (on ? " on" : "") + (v != null && v === low ? " low" : "")}
                                  onClick={() => pickLineQuote(i, o)}
                                  title={on ? "This line's cost comes from this quote" : `Use ${o.vendor}'s price as the cost (margin ${Number(it.margin_pct ?? 0)}% kept)`}
                                >
                                  <span className="lq-v"><VendorName name={o.vendor} /></span>
                                  <b>{amountInputValue(o.unit_cost)} {o.currency}</b>
                                  {o.currency !== costCur ? (
                                    <span className="lq-conv">{v == null ? "rate n/a" : `≈ ${amountInputValue(v)} ${costCur}`}</span>
                                  ) : null}
                                  {o.lead_time ? <span className="lq-lt">LT {o.lead_time}</span> : null}
                                  {v != null && v === low && opts.length > 1 ? <span className="lq-low">★ lowest</span> : null}
                                  {on ? <span className="lq-on">✔ in use</span> : null}
                                </button>
                              );
                            })}
                          </div>
                          {pickMsg ? <div className="action-err">{pickMsg}</div> : null}
                        </div>
                      );
                    })() : null}
                  </td>
                </tr>
              ) : null}
                </Fragment>
              );
            })}
          </tbody>
          {/* 합계행 — colspan 세그먼트(.ig-foot)로 구성. 라벨은 No.~Unit 통합셀 가운데,
              매입 합계는 Cost Amount 칸, 매출 합계는 Amount 칸. 숨김 컬럼은 건너뛰어 정렬 유지.
              옵션이 있으면 이 줄은 옵션 Subtotal 을 모두 더한 값이고, 화면의 Final·목록의
              금액도 같은 값이다. */}
          <tfoot>
            <tr>{summaryCells("Total", foot, true, "ig-foot")}</tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

// 자릿수(ROUNDUP num_digits) 기본값 — 100단위 올림(2026-12 사용자 요청, 이전엔 1,000단위).
const DEFAULT_ROUND_DIGITS = -2;

// 마진은 앱 전체가 판매가 기준((판매−원가)/판매)이라 100% 이상은 성립하지 않는다
// (단가 = 원가 ÷ (1 − 마진) 에서 분모가 0 이하). 이 경우 계산식은 원가를 그대로 돌려주는데,
// 화면에는 아무 경고가 없어 "Apply 를 눌러도 판매가가 안 바뀐다"로 보였다. 그래서 값이
// 범위를 벗어나면 계산을 조용히 넘기지 않고 아래 문구로 알린다.
const MAX_MARGIN_PCT = 100;

// Pricing 밴드 마진의 최초값 — 저장된 값도, 품목에서 읽을 값도 없을 때만 쓴다.
const DEFAULT_MARGIN_PCT = 30;

// 통화 최초값 — 매입(공급사 견적·원가)은 국내 공급사가 원화로 견적하는 게 보통이라 KRW,
// 매출(고객 견적 판매가)은 선주·해외 고객 상대라 USD 로 시작한다. 저장된 값이 있으면
// 그쪽이 이기고, 화면에서도 언제든 바꿀 수 있다.
const DEFAULT_COST_CURRENCY = "KRW";
const VQ_CURRENCIES = ["USD", "KRW", "CNY", "EUR", "JPY", "SGD"];
const DEFAULT_SALE_CURRENCY = "USD";

// 품목들이 공유하는 마진(%) — 밴드 마진을 따로 저장하기 전에 만든 견적을 다시 열 때,
// 화면에 기본 마진이 찍혀 실제 단가와 어긋나 보이던 걸 막으려고 품목에서 되살린다.
// 행마다 마진이 다르면 가장 많이 쓰인 값을 쓴다(같은 수면 첫 행 기준).
function itemsMargin(items: CustomerQuoteItem[] | undefined | null): number | null {
  const values = (items || []).filter((it) => !isOptionRow(it)).map((it) => Number(it.margin_pct || 0));
  if (values.length === 0) return null;
  const tally = new Map<number, number>();
  for (const v of values) tally.set(v, (tally.get(v) ?? 0) + 1);
  let best = values[0];
  for (const [v, n] of tally) if (n > (tally.get(best) ?? 0)) best = v;
  return best;
}

function isUnreachableMargin(pct: number | null | undefined): boolean {
  return Number(pct || 0) >= MAX_MARGIN_PCT;
}

// 마진% → 원가 대비 판매가 배수. 계산 못 하는 값(≥100%)이나 0에서는 아무것도 안 보여 준다.
function MarginFactorHint({ pct }: { pct: number }) {
  const m = Number(pct || 0);
  if (!m || isUnreachableMargin(m)) return null;
  return <span className="pb-factor">= cost × {(1 / (1 - m / 100)).toFixed(2)}</span>;
}

function marginRangeError(pct: number): string | null {
  if (!isUnreachableMargin(pct)) return null;
  return `Margin ${pct}% is not reachable — margin is measured on the sale price `
    + `(unit price = cost ÷ (1 − margin)), so it must stay under ${MAX_MARGIN_PCT}%. `
    + `Use 50% to sell at twice the cost, 66.7% for three times.`;
}

// 단가 = ROUNDUP( (원가를 판매통화로 환산) / (1 - 마진%), roundDigits ).
// 엑셀 =ROUNDUP(cost/(1-markup), -3) 방식(판매가 기준 마진). costCur/saleCur 로 환율 적용.
function calcUnitPrice(
  cost: number,
  marginPct: number,
  costCur?: string,
  saleCur?: string,
  roundDigits: number = DEFAULT_ROUND_DIGITS,
  rate: Fx = USD_KRW_RATE
) {
  const converted = convertCurrency(cost, costCur, saleCur, rate);
  const denom = 1 - Number(marginPct || 0) / 100;
  // 마진 100% 이상이면 분모가 0 이하 — 값을 낼 수 없어 원가를 그대로 둔다(∞·음수 방지).
  // 이 상태를 사용자가 모르고 지나치지 않게 isUnreachableMargin() 으로 미리 막고 표시한다.
  const priced = denom > 0 ? converted / denom : converted;
  return roundUp(priced, roundDigits);
}

// 단가 올림 단위 선택지 — 값은 Excel ROUNDUP 의 num_digits.
const ROUND_DIGIT_OPTIONS: { value: number; label: string }[] = [
  { value: -3, label: "1,000" },
  { value: -2, label: "100" },
  { value: -1, label: "10" },
  { value: 0, label: "1" },
  { value: 2, label: "0.01" },
];

const roundUnitLabel = (digits: number) =>
  ROUND_DIGIT_OPTIONS.find((o) => o.value === digits)?.label ?? "1";

// Apply 직후 안내 문구 — 어떤 설정이 몇 개 품목에 걸렸는지 그 자리에서 확인할 수 있게.
function pricingAppliedMsg(
  count: number,
  marginPct: number,
  costCur: string,
  saleCur: string,
  roundDigits: number,
  rate: number
): string {
  const fx =
    costCur.toUpperCase() === saleCur.toUpperCase()
      ? ""
      : ` · FX 1 USD = ${rate.toLocaleString(undefined, { maximumFractionDigits: 2 })} KRW`;
  return `Applied to ${count} item(s) — margin ${marginPct}% · ${costCur} → ${saleCur}${fx} · round up to ${roundUnitLabel(roundDigits)}.`;
}

function RoundUnitSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <select className="currency-select" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {ROUND_DIGIT_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

// 모든 품목 마진을 지정값으로 통일하고 단가·금액을 재계산.
function applyMarginToAll(
  items: CustomerQuoteItem[],
  marginPct: number,
  costCur: string,
  saleCur: string,
  roundDigits: number,
  rate: Fx = USD_KRW_RATE
): CustomerQuoteItem[] {
  return items.map((it) => {
    if (isOptionRow(it)) return it;   // 옵션 구분행에는 단가·마진이 없다
    const unit = calcUnitPrice(Number(it.cost_price || 0), marginPct, costCur, saleCur, it.round_digits ?? roundDigits, rate);
    return { ...it, margin_pct: marginPct, unit_price: unit, amount: unit * Number(it.qty || 1) };
  });
}

// 통화·자릿수·마진 변경 시 단가·금액을 판매통화 기준으로 재환산.
// 원가 통화가 바뀌면 원가 칸도 다시 쓴다 — 공급사 견적에서 온 줄은 벤더가 준 숫자에서
// 곧장 환산한다(anchoredCost). 여러 공급사 견적을 합쳐 담은 견적서에서는 이 줄들이
// 저마다 다른 통화로 왔을 수 있어, 화면의 Cost 칸 숫자만으로는 되돌릴 수 없다.
function recomputeCustomerQuoteItems(
  items: CustomerQuoteItem[],
  costCur: string,
  saleCur: string,
  roundDigits: number = DEFAULT_ROUND_DIGITS,
  rate: Fx = USD_KRW_RATE
): CustomerQuoteItem[] {
  return items.map((it) => {
    if (isOptionRow(it)) return it;   // 옵션 구분행에는 단가·마진이 없다
    const cost = anchoredCost(it, costCur, rate);
    const unit = calcUnitPrice(cost, Number(it.margin_pct || 0), costCur, saleCur, it.round_digits ?? roundDigits, rate);
    return { ...it, cost_price: cost, unit_price: unit, amount: unit * Number(it.qty || 1) };
  });
}


/** Vendor RFQ 고르기 한 줄 — 윗줄 벤더명(+RFQ 회차), 아랫줄 "26.11.09 15:13 · L34–L37 (4) ·
 *  Impeller nut · ✓ Quoted". 같은 벤더에 같은 날 두 번 보낸 일도 있어 날짜만으로는 모자라고,
 *  라인 번호가 4단계 견적서·소싱보드와 같은 열쇠라 그것으로 가려 본다. */
function VendorRfqOptionLabel({ v, showRound }: {
  v: RfqDetailT["vendor_rfqs"][number];
  showRound: boolean;
}) {
  const iso = v.sent_at ?? "";
  const when = iso.length >= 16 ? `${iso.slice(2, 4)}.${iso.slice(5, 7)}.${iso.slice(8, 10)} ${iso.slice(11, 16)}` : v.at;
  const n = v.n_items ?? 0;
  const bits = [
    when,
    v.lines ? `${v.lines}${n ? ` (${n})` : ""}` : n ? `${n} item${n > 1 ? "s" : ""}` : "",
    v.first_item ?? "",
  ].filter(Boolean);
  return (
    <span className="vrfq-opt">
      <span className="vrfq-opt-name">
        {v.vendor}
        {showRound ? <RoundTag round={v.round ?? 1} /> : null}
      </span>
      <span className="vrfq-opt-hint" title={bits.join(" · ")}>
        {bits.join(" · ")}
        {v.quotes ? <span className="vrfq-opt-quoted"> · ✓ Quoted{v.quotes > 1 ? ` ×${v.quotes}` : ""}</span> : null}
      </span>
    </span>
  );
}
