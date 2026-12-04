"use client";

import { COL_MENU_W } from "@/components/common/tableHeadMenu";
import CloseReasonDialog, { ReactivateDialog } from "@/components/common/CloseReasonDialog";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  fetchPipeline,
  fetchRfqCandidates,
  fetchRfqOverview,
  fetchPoWorkOptions,
  fetchCustomers,
  fetchSettingsVessels,
  addRfqStageNote,
  updateRfqStageNote,
  deleteRfqStageNote,
  updateRfq,
  fetchAssignableUsers,
  CLOSE_REASONS,
  closeReasonLabel,
  closeReasonBadge,
  closeReasonBadges,
  closeReasonCodes,
} from "@/lib/api";
import { useCachedData, invalidateCache } from "@/lib/useCachedData";
import {
  vendorOf,
  vendorBadgesOf,
  vendorsOf,
  vendorEntriesOf,
  resolveSteps,
  fmtStageDate,
  stageDateOf,
  stageSegClass,
  INTERNAL_STAGE_COUNT,
  buildStageChain,
  joinDot,
  activityParties,
  activityPersons,
} from "@/lib/deal";
import { INFO_FIELDS, DEFAULT_INFO_FIELDS } from "@/components/common/dealFields";
import { lastActivityISO, daysSinceISO } from "@/lib/activity";
import { sortByDocNo } from "@/lib/sort";
import { isOnScrollbar } from "@/lib/scrollbar";
import { ViewModeProvider, stagePaneText, type ViewMode } from "@/lib/viewMode";
import { useColumnLayout } from "@/components/common/useColumnLayout";
import { ColumnResizer, ColumnsButton, dragHandleProps } from "@/components/common/tableLayout";
import type { PipelineRow, CustomerOption, SettingsVessel, StageNote } from "@/lib/types";
import WorkTypeBadge from "@/components/WorkTypeBadge";
import CustomerName from "@/components/common/CustomerName";
import RecordStrip from "@/components/common/RecordStrip";
import FilterSelect from "@/components/common/FilterSelect";
import ActivityNoteForm, {
  initialNoteValue,
  type ActivityNoteValue,
} from "@/components/common/ActivityNoteForm";
import { useCustomerLogo } from "@/lib/customerLogos";
import VendorName from "@/components/common/VendorName";
import VendorMonograms from "@/components/common/VendorMonograms";
import ProjectNo from "@/components/common/ProjectNo";
import ProjectJumpMenu from "@/components/common/ProjectJumpMenu";
import { ReopenedTag } from "@/components/common/QuoteLedger";
import { orderSeqLabel } from "@/lib/orderSeq";
import PrepaidTag from "@/components/common/PrepaidTag";
import RfqActionTabs from "@/components/RfqActionTabs";
import NewRfqForm from "@/components/screens/NewRfqForm";
import { PoActionTabs } from "@/components/screens/PoScreen";
import { DocumentsOverview } from "@/components/screens/DocumentsScreen";
import { ArOverview } from "@/components/screens/ArScreen";
import ProjectOverviewScreen from "@/components/screens/ProjectOverviewScreen";
import DriveFolderChip from "@/components/common/DriveFolderChip";
import DealPartiesLine from "@/components/common/DealPartiesLine";
import FloatingHScroll from "@/components/common/FloatingHScroll";
import { tr } from "@/lib/labels";
import { getUser, can, isOwnScoped, canEditAnyDeal } from "@/lib/auth";

// 고객확인용 7단계(RFQ 3 + Order 4) — 내부확인용과 동일한 표를 쓰되 단계만 7개.
const CUSTOMER_STEPS = [
  "RFQ Received",
  "Preparing Quotation",
  "Quotation Submitted",
  "Order Confirmed",
  "Under Production",
  "In Transit",
  "Delivered",
];
// 내부 10단계 → 고객 7단계 매핑(인덱스 = 내부단계-1). 필요 시 경계 조정.
const CUSTOMER_STAGE_MAP = [1, 2, 2, 3, 4, 5, 6, 7, 7, 7];
function customerStage(internal: number): number {
  if (internal <= 0) return 0;
  return CUSTOMER_STAGE_MAP[Math.min(internal, INTERNAL_STAGE_COUNT) - 1] ?? 0;
}

// 내부 10단계 → 5개 중분류(영역): RFQ 1–2 / Quote 3–4 / PO 5–6 / Docs 7–8 / AR 9–10.
// (2026-10 옛 10단계 Tax Invoice 를 9단계 Billing · Tax Invoice 로 흡수 — 9·10 은 AR 화면.)
const STAGE_PHASES: { label: string; count: number }[] = [
  { label: "RFQ", count: 2 },
  { label: "Quote", count: 2 },
  { label: "PO", count: 2 },
  { label: "Documents", count: 2 },
  { label: "AR", count: 2 },
];
// 5개 중분류 accent(보드 컬럼과 동일) — 타임라인 점 색상에 사용.
// RFQ~AR 중분류 색은 구분하지 않고 단일 파란색으로 통일(보드 컬럼과 동일).
const PHASE_ACCENTS = ["#0055a8", "#0055a8", "#0055a8", "#0055a8", "#0055a8"];

/** 현재 단계(stage)가 속한 중분류 인덱스. 미시작(0)이면 -1. */
function phaseIndexOfStage(stage: number): number {
  if (stage <= 0) return -1;
  let acc = 0;
  for (let i = 0; i < STAGE_PHASES.length; i++) {
    acc += STAGE_PHASES[i].count;
    if (stage <= acc) return i;
  }
  return STAGE_PHASES.length - 1;
}

/** ISO('YYYY-MM-DD…') → 관리번호와 같은 6자리 yymmdd(예: "260703"). 없으면 빈칸. */
function fmtYYMMDD(iso: string): string {
  const m = (iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[1].slice(2) + m[2] + m[3] : "";
}

/** ISO('YYYY-MM-DD…') → "yy-mm-dd". 시각까지는 필요 없는 자리(단계 저장일)에 쓴다. */
function fmtYMD(iso: string): string {
  const m = (iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1].slice(2)}-${m[2]}-${m[3]}` : "";
}

type Tab = "customer" | "internal";
type WorkspaceArea = "rfq" | "po" | "documents" | "ar";
type StageTabKey = number;

export default function ProjectsScreen({ onFill }: { onFill?: (fill: boolean) => void }) {
  const [tab, setTab] = useState<Tab>("internal");
  // 신규 RFQ 등록 팝업 — 화면 우측 하단 버튼으로 연다.
  const [newRfqOpen, setNewRfqOpen] = useState(false);
  // 메일함에서 찾은 RFQ 후보 수 — 0 이면 버튼을 띄우지 않는다.
  const [rfqInbox, setRfqInbox] = useState(0);
  useEffect(() => {
    fetchRfqCandidates("pending").then((r) => setRfqInbox(r.rows.length)).catch(() => setRfqInbox(0));
  }, []);
  // 딥링크(?rfq=<id> | ?order=<id> [&stage=N]) — 대시보드·전역검색 등에서 넘어오면
  // 내부확인용 목록의 해당 프로젝트 팝업을 그 단계로 연다. (모든 단계 작업의 단일 진입점)
  const router = useRouter();
  const params = useSearchParams();
  const deepRfq = params.get("rfq");
  const deepOrder = params.get("order");
  const deepStage = params.get("stage");
  const deepVrfq = params.get("vrfq");
  // ?ap=<po_id> — 지급대장에서 벤더 청구서 번호를 눌러 온 경우. 9단계를 AP(지급) 탭 +
  // 그 벤더 P/O 가 선택된 상태로 연다.
  const deepAp = params.get("ap");
  // ?claim=1 — 클레임 대장에서 눌러 온 경우. 10단계를 클레임 탭으로 연다.
  const deepClaim = params.get("claim");
  const deepView = params.get("view");
  // ?back=<주소> — 어디서 눌러 왔는지. 팝업을 닫으면 그 자리로 되돌려 보낸다(지급대장에서
  // 청구서 번호를 누른 사람은 프로젝트 목록이 아니라 보던 대장으로 돌아가야 한다).
  const deepBack = params.get("back");
  const [deepLink, setDeepLink] = useState<{
    rfqId: number | null;
    orderId: number | null;
    stage: number | null;
    vrfqId: number | null;
    apPoId: number | null;
    claim: boolean;
    view: "work" | "overview";
    back: string | null;
  } | null>(null);
  useEffect(() => {
    if (!deepRfq && !deepOrder) return;
    setTab("internal");
    setDeepLink({
      rfqId: deepRfq ? Number(deepRfq) : null,
      orderId: deepOrder ? Number(deepOrder) : null,
      stage: deepStage ? Number(deepStage) : null,
      vrfqId: deepVrfq ? Number(deepVrfq) : null,
      apPoId: deepAp ? Number(deepAp) : null,
      claim: deepClaim === "1",
      view: deepView === "overview" ? "overview" : "work",
      // 같은 사이트 안의 주소만 받는다 — 밖으로 튕겨 나갈 여지를 두지 않는다.
      back: deepBack && deepBack.startsWith("/") && !deepBack.startsWith("//") ? deepBack : null,
    });
    // URL 정리 — 새로고침마다 같은 팝업이 다시 열리지 않도록 파라미터를 제거한다.
    router.replace("/project", { scroll: false });
  }, [deepRfq, deepOrder, deepStage, deepVrfq, deepAp, deepClaim, deepView, deepBack, router]);
  // 내부확인용·고객확인용 모두 통합 파이프라인(rows) 사용. 단계 체계만 12 vs 7로 다름.
  const {
    data: pipeline,
    error: pipeError,
    refresh: refreshPipeline,
  } = useCachedData("pipeline", () => fetchPipeline());
  // 편집 셀렉터용 고객사·선박 목록(카드 공통). 미리 로드해 두면 수정 진입 즉시 기존 값이 보인다.
  const { data: customers } = useCachedData("settings:customers", fetchCustomers);
  const { data: vessels } = useCachedData("settings:vessels", fetchSettingsVessels);

  // 삭제 등 변경 후: 파이프라인 목록 새로고침 + 대시보드 캐시 무효화
  function reloadPipeline() {
    invalidateCache("dashboard");
    return refreshPipeline();
  }

  // 내부확인용·고객확인용 전환 — 같은 딜 목록을 누구 눈으로 보느냐의 차이라 페이지 탭이
  // 아니라 표 도구줄 맨 앞의 전환 버튼으로 둔다(페이지 탭은 Projects 의 Pipeline|Activity|…).
  const audienceToggle = (
    <span className="pl-view-toggle" role="tablist" aria-label="Audience">
      <button type="button" className={tab === "internal" ? "on" : ""} aria-pressed={tab === "internal"}
        onClick={() => setTab("internal")} title="Internal view — stage work, amounts, margin">
        Internal
      </button>
      <button type="button" className={tab === "customer" ? "on" : ""} aria-pressed={tab === "customer"}
        onClick={() => setTab("customer")} title="Customer view — 7 customer stages, no amounts">
        Customer
      </button>
    </span>
  );

  return (
    <>

      {tab === "customer" && (
        <>
          {/* 고객 트래킹용 현황 — 내부확인용과 동일한 표, 단계만 7단계(고객 추적) */}
          {pipeError && !pipeline ? (
            <div className="state error">API error: {pipeError.message}</div>
          ) : !pipeline ? (
            <div className="state">Loading…</div>
          ) : pipeline.rows.length === 0 ? (
            <div className="state">No deals registered.</div>
          ) : (
            <PipelineTable
              tableId="projects-customer"
              rows={pipeline.rows}
              steps={CUSTOMER_STEPS}
              stageOf={(r) => customerStage(r.stage)}
              // 금액 없는 구성 — 이 탭은 고객에게 보이는 정보를 확인하는 용도라
              // 매입가·마진이 화면에 있으면 안 된다(화면공유·이미지 내보내기 포함).
              columns={PIPELINE_COLUMNS_NO_MONEY}
              customers={customers ?? []}
              vessels={vessels ?? []}
              onChanged={reloadPipeline}
              // 실주 사유는 내부 기록이다 — 고객에게 보이는 확인용 화면에는 적지 않는다.
              showCloseReason={false}
              onFill={onFill}
              toolbarLead={audienceToggle}
            />
          )}
        </>
      )}

      {tab === "internal" && (
        <>
          {/* 통합 파이프라인 — RFQ표·PO표를 흡수한 단일 목록. 행 클릭 시 상세 모달 */}
          {pipeError && !pipeline ? (
            <div className="state error">API error: {pipeError.message}</div>
          ) : !pipeline ? (
            <div className="state">Loading…</div>
          ) : pipeline.rows.length === 0 ? (
            <div className="state">No deals registered.</div>
          ) : (
            <PipelineTable
              tableId="projects-internal"
              rows={pipeline.rows}
              steps={pipeline.steps}
              customers={customers ?? []}
              vessels={vessels ?? []}
              onChanged={reloadPipeline}
              openRfqId={deepLink?.rfqId ?? null}
              openOrderId={deepLink?.orderId ?? null}
              openStage={deepLink?.stage ?? null}
              openVrfqId={deepLink?.vrfqId ?? null}
              openApPoId={deepLink?.apPoId ?? null}
              openClaim={deepLink?.claim ?? false}
              openView={deepLink?.view ?? "work"}
              openBack={deepLink?.back ?? null}
              onFill={onFill}
              toolbarLead={audienceToggle}
            />
          )}
        </>
      )}

      {/* 메일함에서 찾은 새 RFQ 후보 — 있을 때만 New RFQ 버튼 위에 뜬다. 누르면 메일 정리함의
          RFQ 후보 함으로 가서 승인 한 번에 프로젝트·드라이브 폴더를 세운다. */}
      {can("rfq", "create") && rfqInbox > 0 ? (
        <Link className="progress-fab rfq-inbox-fab" href="/project?tab=mail&queue=rfq"
              title="New RFQs found in the mailbox — review and approve">
          📥 {rfqInbox} RFQ{rfqInbox === 1 ? "" : "s"} in mail
        </Link>
      ) : null}
      {/* 신규 RFQ 등록 — 화면 우측 하단 플로팅 버튼 → 기본정보 입력 팝업. */}
      {can("rfq", "create") ? (
        <button
          type="button"
          className="progress-fab"
          onClick={() => setNewRfqOpen(true)}
          title="Register a new RFQ"
        >
          + New RFQ
        </button>
      ) : null}
      {newRfqOpen ? (
        <PipelineModal
          isNew
          r={blankPipelineRow()}
          steps={pipeline?.steps ?? []}
          customers={customers ?? []}
          vessels={vessels ?? []}
          onChanged={reloadPipeline}
          onClose={() => setNewRfqOpen(false)}
        />
      ) : null}
    </>
  );
}

/** 신규 프로젝트용 빈 PipelineRow — "+ New RFQ" 팝업을 기존 프로젝트 모달과 동일한
 *  껍데기(단계 탭·좌측 정보·우측 상세)로 열기 위한 시드. 저장 전까지 rfq_id=0. */
function blankPipelineRow(): PipelineRow {
  return {
    rfq_id: 0,
    order_id: 0,
    customer_rfq_no: "",
    kmaris_rfq_no: "",
    work_type: "부품공급",
    trade_type: "수출",
    customer: "",
    customer_id: 0,
    vessel: "",
    vessel_id: 0,
    project_title: "",
    received_at: "",
    first_rfq_at: "",
    project_no: "",
    assignee: "",
    assignee_id: 0,
    item_count: 0,
    first_item: "",
    crfq_at: "",
    vrfq_vendors: "",
    vrfq_at: "",
    vquote_no: "",
    vquote_at: "",
    vendor_amount: "",
    cquote_no: "",
    cquote_at: "",
    customer_amount: "",
    sales_total: "",
    purchase_total: "",
    margin_amount: "",
    margin_pct: null,
    vessels: "",
    customer_po_nos: "",
    order_amount: "",
    customer_po_no: "",
    customer_po_at: "",
    vendor_po_no: "",
    vendor_po_at: "",
    vendor: "",
    vendor_email: "",
    stage: 0,
    status: "",
    stage_dates: {},
    stage_auto: {},
    stage_notes: {},
  };
}

// 상세편집 단계 제목의 보조 설명(괄호) — 발신/수신 주체를 회색으로 덧붙인다.
// 단계 제목 본문(steps[])은 짧게 유지하고, 이 자격 문구는 상세 헤더에서만 표기.
const STAGE_TITLE_QUALIFIER: Record<number, string> = {
  1: "from Customer",
  2: "to Vendor",
  3: "from Vendor",
  4: "to Customer",
  5: "from Customer",
  6: "to Vendor",
};

/** 완료한 단계 라벨: "N. 라벨" (stage가 0이면 "미시작"). */
function doneStageLabel(stage: number, steps: string[]): string {
  if (stage <= 0) return "Not started";
  return `${stage}. ${steps[stage - 1] ?? ""}`;
}

/**
 * 단계 시각화 — 얇은 진행 바 한 줄 + "완료 단계 · 저장일 · 경과일" 한 줄.
 *
 * 구간 이름표(RFQ·Quote·…)·N/11 카운터·다음 단계 안내는 뺐다. 목록에서 실제로 묻는 건
 * "어디까지 왔나 · 그게 언제였나 · 얼마나 멈춰 있나" 셋이고, 앞의 셋은 바와 완료 라벨이
 * 이미 답한다. 나머지 안내는 행을 눌러 여는 상세 팝업이 맡는다.
 */
function StageBar({
  stage,
  steps,
  savedAt,
  lastAt,
  row,
}: {
  stage: number;
  steps: string[];
  savedAt: string;
  lastAt?: string;
  /** 단계별 완료·선입금 표시의 근거(내부 10단계일 때만 쓴다). */
  row?: PipelineRow;
}) {
  const total = steps.length;
  const filled = Math.max(0, Math.min(stage, total));
  const done = doneStageLabel(stage, steps);
  // 내부 10단계에서만 중분류로 그룹핑(고객확인용 7단계는 기존 평면 바 유지).
  const grouped = total === INTERNAL_STAGE_COUNT;
  // 경과일 = 마지막 활동(단계 저장·노트·추가 RFQ 발송/견적 수신) 이후 오늘까지.
  // 단계 저장일만 보면 같은 단계에 머문 채 벤더를 더 붙인 딜이 방치된 것으로 보인다.
  // 오래 멈춘 딜은 배지 색이 앰버→레드로 짙어진다.
  const age = daysSinceISO(lastAt || savedAt);
  const day = fmtYMD(savedAt);
  const lv = ageLevel(age);
  return (
    <div className="pl-stage">
      {grouped ? (
        <span className="pl-stage-segs grouped">
          {STAGE_PHASES.map((p, pi) => {
            const start = STAGE_PHASES.slice(0, pi).reduce((s, x) => s + x.count, 0);
            return (
              <span key={p.label} className="seg-group" style={{ flexGrow: p.count }} title={p.label}>
                {Array.from({ length: p.count }).map((_, k) => {
                  const gi = start + k;
                  return <span key={gi} className={stageSegClass(row, gi, filled, total)} />;
                })}
              </span>
            );
          })}
        </span>
      ) : (
        <span className="pl-stage-segs">
          {Array.from({ length: total }).map((_, i) => (
            <span key={i} className={stageSegClass(row, i, filled, total)} />
          ))}
        </span>
      )}
      <div className="pl-stage-meta">
        <span className="pl-stage-done" title={done}>{done}</span>
        {grouped && row ? <PrepaidTag row={row} /> : null}
        {row ? <ReopenedTag row={row} /> : null}
        {day ? (
          <span className="pl-stage-when" title={fmtStageDate(savedAt)}>{day}</span>
        ) : null}
        {age != null ? (
          <span
            className={`pl-stage-age${lv ? ` lv-${lv}` : ""}`}
            title={`${age} days since last activity`}
          >
            {age}d
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** 정렬·필터가 걸리는 개별 필드. 화면의 열(ColKey)보다 잘게 나뉜다. */
type FieldKey =
  | "received_at"
  | "customer"
  | "vendor"
  | "work_type"
  | "vessel"
  | "project_title"
  | "stage"
  | "close_reason"
  | "assignee"
  | "margin_pct";

/**
 * 화면의 열 = 관련 필드를 묶은 그룹. 한 셀 안에 여러 줄로 쌓는다(다행 레이아웃).
 * 열을 잘게 쪼개 두면 프로젝트명·벤더명·이중통화 금액이 좁은 칸에서 단어 중간에
 * 잘려서, 필드를 읽는 순서(무엇→누구→얼마)대로 묶었다.
 */
type ColKey =
  | "project"
  | "customer"
  | "vendor"
  | "stage"
  | "closed"
  | "amounts"
  | "assignee";

const PIPELINE_COLUMNS: { key: ColKey; label: string }[] = [
  { key: "project", label: "Project" },
  { key: "customer", label: "Customer" },
  { key: "vendor", label: "Vendor" },
  { key: "stage", label: "Stage" },
  // 종결 사유 — 단계와 한 칸에 겹쳐 두면 "어디까지 갔나"와 "왜 멈췄나"가 서로를 밀어내고,
  // 무엇보다 사유로 걸러 볼 수가 없다(필터는 열 단위로 걸린다).
  { key: "closed", label: "Reason" },
  { key: "amounts", label: "Amounts" },
  { key: "assignee", label: "PIC" },
];

/** 금액·종결사유를 뺀 구성 — 고객확인용 탭. 매입가·마진은 고객에게 보일 수 없고,
 *  실주 사유는 내부 기록이다(화면공유·이미지 내보내기 포함). */
const PIPELINE_COLUMNS_NO_MONEY = PIPELINE_COLUMNS.filter(
  (c) => c.key !== "amounts" && c.key !== "closed"
);

/**
 * 그룹 열이 품는 정렬 기준. 여러 필드를 한 열에 접었으므로 메뉴가 필드별 정렬을 제공해야
 * 접기 전에 있던 기능이 사라지지 않는다.
 * 금액(Sales·Purchase)은 정렬 대상이 아니다 — 서버가 "USD 8,000 KRW 12,347,280" 같은
 * 이중통화 '문자열'만 내려줘서, 통화가 섞인 행들을 숫자로 비교할 방법이 없다. 마진율만
 * 숫자(margin_pct)라 정렬이 가능하다.
 */
const COL_SORTS: Record<ColKey, { key: FieldKey; label: string }[]> = {
  project: [
    { key: "received_at", label: "Project No." },
    { key: "project_title", label: "Title" },
  ],
  customer: [{ key: "customer", label: "Customer" }],
  vendor: [{ key: "vendor", label: "Vendor" }],
  stage: [{ key: "stage", label: "Stage" }],
  closed: [{ key: "close_reason", label: "Reason" }],
  amounts: [{ key: "margin_pct", label: "Margin %" }],
  assignee: [{ key: "assignee", label: "PIC" }],
};

/** 그룹 열이 품는 패싯 필터(값 목록). 수신일 범위는 project 열이 따로 렌더한다. */
const COL_FILTERS: Record<ColKey, FieldKey[]> = {
  project: ["work_type", "vessel"],
  customer: ["customer"],
  vendor: ["vendor"],
  stage: ["stage"],
  closed: ["close_reason"],
  amounts: [],
  assignee: ["assignee"],
};

/** 필터 섹션 제목 — 한 메뉴에 목록이 둘 이상 들어가면 무엇을 고르는지 밝혀야 한다. */
const FIELD_LABEL: Partial<Record<FieldKey, string>> = {
  work_type: "Type",
  vessel: "Vessel",
  customer: "Customer",
  vendor: "Vendor",
  stage: "Stage",
  close_reason: "Reason",
  assignee: "PIC",
};

// 컬럼 key → 기본 폭 CSS 클래스(table-layout: fixed 기준폭).
// 폭을 지정하지 않은 열(Amounts)이 남는 폭을 모두 흡수한다 — globals.css 의 col.plc-* 참고.
const PLC_CLASS: Record<ColKey, string> = {
  project: "plc-project",
  customer: "plc-customer",
  vendor: "plc-vendor",
  stage: "plc-stage",
  closed: "plc-closed",
  amounts: "plc-amounts",
  assignee: "plc-assignee",
};

/** 한 행에서 필드별 텍스트 값(검색·문자열 정렬용). */
function cellText(r: PipelineRow, key: FieldKey, steps: string[]): string {
  switch (key) {
    case "received_at":
      // 정렬/검색은 화면에 표시되는 관리번호(yymmdd-nn) 기준.
      return r.project_no || "";
    case "customer":
      return r.customer || "";
    case "vendor":
      return vendorOf(r);
    case "work_type":
      return r.work_type || "부품공급";
    case "vessel":
      return r.vessel || "";
    case "project_title":
      return r.project_title || "";
    case "stage":
      return doneStageLabel(r.stage, steps);
    case "close_reason":
      // 정렬은 배지 이름 기준 — 화면에서 묶여 보이는 덩어리와 줄 세우는 축이 같아야 한다.
      // 갈래가 여럿이면 붙여서 비교한다(첫 배지가 사실상의 기준이 된다).
      return r.cancelled
        ? closeReasonCodes(r.close_reason).map((c) => closeReasonBadge(c).text).join(" ")
        : "";
    case "assignee":
      return r.assignee || "";
    case "margin_pct":
      // 숫자 정렬 경로로 빠지므로 문자열은 쓰이지 않는다(검색 blob 용 표기만).
      return r.margin_pct != null ? String(r.margin_pct) : "";
  }
}

type SortDir = "asc" | "desc";

/** 통합 파이프라인 테이블 — 프로젝트 1건 = 1행(셀 안은 여러 줄). 헤더 클릭 정렬 + 컬럼별
 *  필터, 행 클릭 시 상세 모달.
 *  열: 프로젝트(번호·타입·선박·제목) · 고객사(+담당자) · 벤더 · 단계 · 금액 · PIC */
function PipelineTable({
  rows,
  steps,
  customers,
  vessels,
  onChanged,
  stageOf = (r) => r.stage,
  tableId = "projects-internal",
  columns = PIPELINE_COLUMNS,
  openRfqId = null,
  openOrderId = null,
  openStage = null,
  openVrfqId = null,
  openApPoId = null,
  openClaim = false,
  openView = "work",
  openBack = null,
  showCloseReason = true,
  onFill,
  toolbarLead,
}: {
  rows: PipelineRow[];
  steps: string[];
  customers: CustomerOption[];
  vessels: SettingsVessel[];
  onChanged: () => void | Promise<unknown>;
  // 단계 체계 추상화: 내부확인용=10단계(r.stage), 고객확인용=7단계(매핑값)
  stageOf?: (r: PipelineRow) => number;
  // 컬럼 커스터마이즈 저장 키(내부/고객 뷰 별도).
  // 열이 8개 단일필드 → 6개 그룹으로 바뀌면서 progress-* 에서 projects-* 로 갈아탔다.
  // 옛 키를 그대로 쓰면 customer·vendor·stage·assignee 는 key 가 같아 살아남는 바람에,
  // 좁은 단일필드용으로 저장해 둔 폭이 다행 그룹 열에 그대로 먹어 답답해진다.
  tableId?: string;
  // 표시할 열 구성. 고객확인용은 금액을 뺀 구성을 넘긴다 — tableId 로 분기하지 않고
  // 명시적으로 받는다. 저장키 이름이 바뀌어도 매입가·마진이 새지 않게.
  columns?: { key: ColKey; label: string }[];
  // 딥링크: rfq_id(우선) 또는 order_id 로 해당 프로젝트 팝업을 openStage 단계로 1회 자동 오픈.
  openRfqId?: number | null;
  openOrderId?: number | null;
  openStage?: number | null;
  openVrfqId?: number | null;
  // 딥링크로 9단계 진입 시 초점 벤더 P/O id(AP 탭 + 그 P/O 선택).
  openApPoId?: number | null;
  /** 10단계를 클레임 탭으로 연다(클레임 대장에서 눌러 온 경우). */
  openClaim?: boolean;
  openView?: "work" | "overview";
  /** 딥링크로 왔을 때 팝업을 닫으면 돌아갈 주소(없으면 이 목록에 남는다). */
  openBack?: string | null;
  /** 종결 사유를 표에 적을지. 고객확인용 탭은 false — 실주 사유는 내부 기록이다. */
  showCloseReason?: boolean;
  /**
   * 표 보기일 때만 페이지를 화면 높이에 못 박아 달라고 위(page)에 알린다.
   * 보드는 칸마다 길이가 달라 페이지째 굴러야 하므로 못 박으면 아래가 잘린다.
   */
  onFill?: (fill: boolean) => void;
  /** 도구줄 맨 앞에 놓을 것(Internal/Customer 전환). */
  toolbarLead?: React.ReactNode;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [initialModalView, setInitialModalView] = useState<"work" | "overview">("work");
  // 딥링크로 열 때만 지정 단계로 진입. 수동 오픈 시엔 null → 해당 프로젝트의 현재 단계로.
  const [deepStage, setDeepStage] = useState<number | null>(null);
  // 딥링크로 2단계 진입 시 초점 벤더 RFQ id(그 벤더 상세를 바로 선택).
  const [deepVrfqId, setDeepVrfqId] = useState<number | null>(null);
  // 딥링크로 9단계 진입 시 초점 벤더 P/O id(지급대장에서 청구서 번호를 눌러 온 경우).
  const [deepApPoId, setDeepApPoId] = useState<number | null>(null);
  // 딥링크로 10단계 진입 시 클레임 탭으로 열지 여부(클레임 대장에서 눌러 온 경우).
  const [deepClaim, setDeepClaim] = useState(false);
  // 딥링크가 가리키는 고객 P/O(오더) — 한 프로젝트에 오더가 여럿일 때 그 문서의 오더를 연다.
  const [deepOrderId, setDeepOrderId] = useState<number | null>(null);
  // 딥링크 1회 소비 가드(행 로드 지연·재렌더 시 닫은 팝업이 다시 열리지 않도록).
  const deepConsumed = useRef(false);
  // 딥링크로 들어온 사람이 돌아갈 자리. 목록에서 직접 연 팝업은 돌아갈 곳이 없으므로 비운다.
  const backRef = useRef<string | null>(null);
  const backRouter = useRouter();
  // 목록·상세 모달 공용 오픈 헬퍼(수동 오픈은 지정 단계 없음).
  const openRow = useCallback((id: number) => {
    setInitialModalView("work");
    setSelectedId(id);
    setDeepStage(null);
    setDeepVrfqId(null);
    setDeepApPoId(null);
    setDeepClaim(false);
    setDeepOrderId(null);
    backRef.current = null;
  }, []);
  const openOverview = useCallback((id: number) => {
    setInitialModalView("overview");
    setSelectedId(id);
    setDeepStage(null);
    setDeepVrfqId(null);
    setDeepApPoId(null);
    setDeepClaim(false);
    setDeepOrderId(null);
    backRef.current = null;
  }, []);
  useEffect(() => {
    if (deepConsumed.current) return;
    if (!openRfqId && !openOrderId) return;
    if (rows.length === 0) return; // 목록 로드 대기
    const id =
      openRfqId ?? rows.find((r) => r.order_id === openOrderId)?.rfq_id ?? null;
    // (rfq 를 함께 받으므로 대표 오더가 아닌 문서도 프로젝트를 찾는다)
    if (!id) return;
    deepConsumed.current = true;
    setInitialModalView(openView);
    setSelectedId(id);
    setDeepStage(openStage && openStage > 0 ? openStage : null);
    setDeepVrfqId(openVrfqId && openVrfqId > 0 ? openVrfqId : null);
    setDeepApPoId(openApPoId && openApPoId > 0 ? openApPoId : null);
    setDeepClaim(!!openClaim);
    setDeepOrderId(openOrderId && openOrderId > 0 ? openOrderId : null);
    backRef.current = openBack || null;
  }, [openRfqId, openOrderId, openStage, openVrfqId, openApPoId, openClaim, openView, openBack, rows]);
  // 목록 표시 방식: 표(table) / 칸반 보드(board). 같은 데이터·같은 상세 모달 재사용.
  const [view, setView] = useState<"table" | "board">("board");
  // 목록에서 사유 배지를 눌러 고치는 딜(없으면 닫힘). 딜 팝업을 거치지 않는 지름길 —
  // 39건을 훑다가 잘못 분류된 것이 보이면 그 자리에서 고치는 편이 자연스럽다.
  const [reasonEdit, setReasonEdit] = useState<PipelineRow | null>(null);
  // 표 보기에서만 화면 높이를 못 박는다(가로 막대를 표 발밑·화면 안에 두려고).
  // 표를 떠날 때(보드 전환·언마운트)는 반드시 되돌린다 — 안 그러면 다음 화면이 잘린다.
  useEffect(() => {
    onFill?.(view === "table");
    return () => onFill?.(false);
  }, [view, onFill]);
  // 현황판 전체 미리보기(A4 가로 이미지) 팝업 열림 여부.
  const [previewOpen, setPreviewOpen] = useState(false);
  // 보드 카드 밀도: 상세(false) / 간략(true). 간략이면 모든 카드를 한 줄 요약으로 접어 전체를 한눈에.
  const [boardCompact, setBoardCompact] = useState<boolean>(
    () => typeof window !== "undefined" && window.localStorage.getItem("ktms:board-compact") === "1"
  );
  useEffect(() => {
    if (typeof window !== "undefined")
      window.localStorage.setItem("ktms:board-compact", boardCompact ? "1" : "0");
  }, [boardCompact]);
  // 기본 정렬: 관리번호(Project No.) 내림차순 — 최근 프로젝트가 맨 위.
  const [sortKey, setSortKey] = useState<FieldKey | null>("received_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [dragKey, setDragKey] = useState<string | null>(null);
  // 컬럼 폭·순서·표시여부 (localStorage 저장)
  const layout = useColumnLayout(tableId, columns);
  const drag = { active: dragKey, set: setDragKey };
  const orderedColumns = layout.visibleKeys
    .map((k) => columns.find((c) => c.key === k))
    .filter((c): c is { key: ColKey; label: string } => !!c);
  // 담당자(PIC) 범위: sales 는 서버에서 본인 건만 내려오므로 항상 잠금 표시.
  // admin/viewer 는 "내 담당만" 토글로 본인(username) 건만 클라이언트 필터.
  const me = getUser();
  const salesScoped = isOwnScoped();
  // 툴바 멀티 선택 필터(Activity 화면과 동일한 FilterSelect 폼). 빈 배열=전체.
  // Status 기본은 Active — 종결(취소·실주)/완료(Done)는 기본으로 접는다("Closed / Done" 선택 시 표시).
  const [tbAssignee, setTbAssignee] = useState<string[]>([]);
  const [tbStatus, setTbStatus] = useState<string[]>(["active"]);
  const [tbCustomer, setTbCustomer] = useState<string[]>([]);
  const [tbVendor, setTbVendor] = useState<string[]>([]);
  // 패싯 필터: 값 여러 개를 고르면 그중 하나라도 맞는 행(OR). 빈 배열=미적용(전체).
  // 툴바 FilterSelect 와 같은 규약 — 빈 문자열("")은 "미지정" 값 자체를 의미한다.
  const [fWorkType, setFWorkType] = useState<string[]>([]);
  const [fCustomer, setFCustomer] = useState<string[]>([]);
  const [fVendor, setFVendor] = useState<string[]>([]);
  const [fVessel, setFVessel] = useState<string[]>([]);
  const [fAssignee, setFAssignee] = useState<string[]>([]);
  const [fStage, setFStage] = useState<string[]>([]); // 단계 번호 문자열
  const [fCloseReason, setFCloseReason] = useState<string[]>([]); // 종결 사유 코드("" = 진행 중)
  const [fFrom, setFFrom] = useState(""); // 수신일 From "YYYY-MM-DD"
  const [fTo, setFTo] = useState(""); // 수신일 To
  // 헤더 클릭 시 뜨는 컬럼 메뉴(정렬+필터). fixed 위치라 가로 스크롤에 잘리지 않는다.
  const [openCol, setOpenCol] = useState<ColKey | null>(null);
  // 값 목록이 길 때(고객·벤더·선박) 쓰는 메뉴 안 검색어. 메뉴를 새로 열면 비운다.
  const [menuQuery, setMenuQuery] = useState("");
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  function openMenu(key: ColKey, e: React.MouseEvent<HTMLElement>) {
    setMenuQuery("");
    if (openCol === key) {
      setOpenCol(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = COL_MENU_W;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    setMenuPos({ left, top: rect.bottom + 4 });
    setOpenCol(key);
  }
  function applySort(key: FieldKey, dir: SortDir) {
    setSortKey(key);
    setSortDir(dir);
    setOpenCol(null);
  }

  // 필드별 필터 값/세터/활성여부 — 메뉴에서 공통 사용
  function fieldValue(key: FieldKey): string[] {
    switch (key) {
      case "customer": return fCustomer;
      case "vendor": return fVendor;
      case "work_type": return fWorkType;
      case "vessel": return fVessel;
      case "assignee": return fAssignee;
      case "stage": return fStage;
      case "close_reason": return fCloseReason;
      default: return [];
    }
  }
  function setFieldValue(key: FieldKey, next: string[]) {
    switch (key) {
      case "customer": setFCustomer(next); break;
      case "vendor": setFVendor(next); break;
      case "work_type": setFWorkType(next); break;
      case "vessel": setFVessel(next); break;
      case "assignee": setFAssignee(next); break;
      case "stage": setFStage(next); break;
      case "close_reason": setFCloseReason(next); break;
    }
    // 메뉴는 열어 둔다 — 복수 선택은 한 번에 하나씩 찍어 쌓는 동작이라, 고를 때마다
    // 닫히면 같은 메뉴를 값 수만큼 다시 열어야 한다. 닫기는 바깥 클릭/머리글 재클릭.
  }
  /** 값 하나를 켜고 끈다(다중 선택). */
  function toggleFieldValue(key: FieldKey, v: string) {
    const cur = fieldValue(key);
    setFieldValue(key, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  }
  function isFieldFiltered(key: FieldKey): boolean {
    if (key === "received_at") return !!(fFrom || fTo);
    return fieldValue(key).length > 0;
  }
  /** 그룹 열 머리글의 '필터 걸림' 표시 — 품고 있는 필드 중 하나라도 걸려 있으면 활성. */
  function isColFiltered(key: ColKey): boolean {
    if (key === "project" && (fFrom || fTo)) return true;
    return COL_FILTERS[key].some(isFieldFiltered);
  }

  // 드롭다운 옵션: 현재 데이터에 실제 존재하는 값만(한글 정렬). 빈 값은 "" 으로 포함(미지정).
  function distinct(getVal: (r: PipelineRow) => string): string[] {
    return Array.from(new Set(rows.map(getVal))).sort((a, b) => a.localeCompare(b, "ko"));
  }
  const workTypeOpts = distinct((r) => r.work_type || "부품공급");
  const customerOpts = distinct((r) => r.customer || "");
  // 벤더는 한 딜에 여럿이다(물어본 곳 + 발주한 곳). 칸 값 전체를 한 항목으로 세우면
  // 고를 수 있는 것이 그 조합뿐이라 "A 가 낀 딜"을 고르는 길이 없다 — 이름 하나가 한
  // 항목이고, 한 이름이라도 걸리면 그 딜이 남는다(툴바 필터가 이미 그렇게 센다).
  const rowVendors = (r: PipelineRow) => {
    const v = vendorsOf(r);
    return v.length ? v : [""];   // 벤더가 없는 딜도 "미지정"으로 고를 수 있어야 한다
  };
  const vendorOpts = Array.from(new Set(rows.flatMap(rowVendors)))
    .sort((a, b) => a.localeCompare(b, "ko"));
  const vesselOpts = distinct((r) => r.vessel || "");
  const assigneeOpts = distinct((r) => r.assignee || "");
  // 한 딜이 여러 갈래로 닫힐 수 있으므로 필터도 "하나라도 걸리면 남는다"로 센다
  // (벤더 필터와 같은 규약). 진행 중인 딜은 ""(Still open) 한 칸으로 묶는다.
  const rowCloseReasons = (r: PipelineRow): string[] => {
    if (!r.cancelled) return [""];
    const codes = closeReasonCodes(r.close_reason);
    return codes.length ? codes : ["(none)"];
  };
  // 단계 옵션: 데이터에 존재하는 stage 번호를 오름차순으로
  const stageOpts = Array.from(new Set(rows.map((r) => stageOf(r)))).sort((a, b) => a - b);
  // 종결 사유 옵션: 실제로 쓰인 코드만, 배지 차례(CLOSE_REASONS 순)대로. 진행 중인 딜은
  // 사유가 없으므로 "" 한 칸으로 묶어 고를 수 있게 둔다 — 사유 열에서 "아직 안 닫힌 것"을
  // 고르는 길이 없으면 이 열의 필터는 반쪽이다.
  const closeReasonOpts = (() => {
    const used = new Set(rows.flatMap(rowCloseReasons));
    const known = CLOSE_REASONS.map((o) => o.code).filter((c) => used.has(c));
    // 목록에 없는 옛 코드(수기·폐기된 갈래)도 있으면 뒤에 붙인다 — 골라서 고치러 가야 한다.
    const unknown = Array.from(used).filter(
      (c) => c && !CLOSE_REASONS.some((o) => o.code === c)
    );
    return [
      ...known,
      ...unknown.filter((c) => c !== "(none)"),
      ...(used.has("(none)") ? ["(none)"] : []),
      ...(used.has("") ? [""] : []),
    ];
  })();

  // 메뉴 값 목록(데이터 고유값). 날짜·필터없는 필드는 빈 배열.
  // "All"(선택 해제) 줄은 메뉴가 목록 위에 따로 그린다 — 값이 아니라 명령이라서.
  function colOptions(key: FieldKey): { v: string; label: string; tone?: string }[] {
    switch (key) {
      case "customer":
        return customerOpts.map((v) => ({ v, label: v || "Unspecified" }));
      case "vendor":
        return vendorOpts.map((v) => ({ v, label: v || "Unspecified" }));
      case "work_type":
        return workTypeOpts.map((v) => ({ v, label: tr(v) }));
      case "vessel":
        return vesselOpts.map((v) => ({ v, label: v || "No vessel" }));
      case "assignee":
        return assigneeOpts.map((v) => ({ v, label: v || "Unspecified" }));
      case "stage":
        return stageOpts.map((s) => ({ v: String(s), label: doneStageLabel(s, steps) }));
      case "close_reason":
        return closeReasonOpts.map((c) => {
          if (!c) return { v: "", label: "Still open" };
          if (c === "(none)") return { v: c, label: "Closed · no reason", tone: "other" };
          return { v: c, label: closeReasonBadge(c).text, tone: closeReasonBadge(c).tone };
        });
      default:
        return [];
    }
  }

  const filtersActive =
    fWorkType.length > 0 ||
    fCustomer.length > 0 ||
    fVendor.length > 0 ||
    fVessel.length > 0 ||
    fAssignee.length > 0 ||
    fStage.length > 0 ||
    fCloseReason.length > 0 ||
    fFrom !== "" ||
    fTo !== "";

  function resetFilters() {
    setFWorkType([]);
    setFCustomer([]);
    setFVendor([]);
    setFVessel([]);
    setFAssignee([]);
    setFStage([]);
    setFCloseReason([]);
    setFFrom("");
    setFTo("");
  }

  // 수신일(received_at "YYYY-MM-DDTHH:MM")의 날짜부가 [from, to] 범위인지. 날짜 없으면 범위 지정 시 제외.
  function inDateRange(received: string): boolean {
    if (!fFrom && !fTo) return true;
    const d = (received || "").slice(0, 10);
    if (!d) return false;
    if (fFrom && d < fFrom) return false;
    if (fTo && d > fTo) return false;
    return true;
  }

  // 1) 필터: 선택한 조건들의 교집합(AND). 툴바 멀티 선택(tb*)은 배열 안 값 중 하나라도 일치(OR).
  const myName = me?.username || "";
  let displayRows = rows.filter(
    (r) =>
      (fWorkType.length === 0 || fWorkType.includes(r.work_type || "부품공급")) &&
      (fCustomer.length === 0 || fCustomer.includes(r.customer || "")) &&
      (fVendor.length === 0 || rowVendors(r).some((v) => fVendor.includes(v))) &&
      (fVessel.length === 0 || fVessel.includes(r.vessel || "")) &&
      (fAssignee.length === 0 || fAssignee.includes(r.assignee || "")) &&
      (fStage.length === 0 || fStage.includes(String(stageOf(r)))) &&
      (fCloseReason.length === 0 ||
        rowCloseReasons(r).some((c) => fCloseReason.includes(c))) &&
      // 영업 계정은 항상 자기 딜만. 그 외엔 Assignee 멀티 필터(빈 배열=전체).
      (salesScoped
        ? (r.assignee || "") === myName
        : tbAssignee.length === 0 || tbAssignee.includes(r.assignee || "")) &&
      (tbCustomer.length === 0 || tbCustomer.includes(r.customer || "")) &&
      (tbVendor.length === 0 || rowVendors(r).some((v) => tbVendor.includes(v))) &&
      inDateRange(r.received_at)
  );
  // 2) 정렬: 단계·마진율은 숫자, 그 외는 표시 문자열(한글 로케일)
  if (sortKey) {
    const key = sortKey;
    const dir = sortDir === "asc" ? 1 : -1;
    displayRows = [...displayRows].sort((a, b) => {
      let cmp: number;
      if (key === "stage") {
        cmp = stageOf(a) - stageOf(b);
      } else if (key === "margin_pct") {
        // 마진율이 없는 행(견적 전·매입 미정)은 방향과 무관하게 항상 아래로 — 정렬을
        // 걸었을 때 빈 행이 상단을 차지하면 비교하려던 숫자가 화면에서 밀려난다.
        const av = a.margin_pct, bv = b.margin_pct;
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        cmp = av - bv;
      } else {
        cmp = cellText(a, key, steps).localeCompare(cellText(b, key, steps), "ko");
      }
      return cmp * dir;
    });
  }

  // 3) 종결(취소·실주) + 완료(Done) 프로젝트 접기 — 표·보드 공통.
  //    Done 은 내부 10단계 뷰에서만 존재(마지막 단계 도달). 고객 7단계 뷰는 취소만 대상.
  const isDone = (r: PipelineRow) =>
    steps.length === INTERNAL_STAGE_COUNT && stageOf(r) >= INTERNAL_STAGE_COUNT;
  // Status = active(진행) / done(완료) / closed(취소·실주). 별개 항목으로 선택.
  const statusOf = (r: PipelineRow): string => (r.cancelled ? "closed" : isDone(r) ? "done" : "active");
  const cancelledCount = displayRows.filter((r) => r.cancelled).length;
  const doneCount = displayRows.filter((r) => !r.cancelled && isDone(r)).length;
  const showCancelled = tbStatus.includes("closed"); // 보드 Closed 칸
  const showDone = tbStatus.includes("done");         // 보드 Done 칸
  // 표(table): 선택한 상태만 남긴다(빈 배열=전체).
  const visibleRows =
    tbStatus.length === 0 ? displayRows : displayRows.filter((r) => tbStatus.includes(statusOf(r)));
  const tableRows = visibleRows;
  const shownRows = visibleRows;

  // 새로고침 후에도 rfq_id로 다시 찾으므로 모달이 최신 값으로 유지된다(삭제되면 null → 자동 닫힘).
  const selected = rows.find((r) => r.rfq_id === selectedId) ?? null;

  // 인접 프로젝트 전환 — 이웃 집합은 "현재 보이는 행"(shownRows: 표=tableRows, 보드=displayRows)
  // 이되, 순서는 표 정렬과 무관하게 프로젝트 번호 오름차순으로 고정한다. 그래야 ←=이전(작은
  // 번호), →=다음(큰 번호)이 표를 어떻게 정렬해도 늘 같은 방향으로 읽힌다(001 ← 002 → 003).
  // dir: -1=이전(작은 번호), +1=다음(큰 번호). 양 끝에선 순환한다 — 마지막에서 다음은 처음,
  // 처음에서 이전은 마지막(끝없이 훑을 수 있게). 전환 시 딥링크 단계는 비운다.
  const navigateSelected = useCallback(
    (dir: -1 | 1) => {
      setSelectedId((cur) => {
        if (cur == null) return cur;
        const ordered = [...shownRows].sort(byProjectNo);
        const idx = ordered.findIndex((r) => r.rfq_id === cur);
        if (idx < 0) return cur;
        const n = ordered.length;
        return ordered[(((idx + dir) % n) + n) % n].rfq_id;
      });
      setDeepStage(null);
    },
    [shownRows]
  );
  // ▾ 바로가기 — ‹ › 와 같은 집합·순서(지금 목록, 번호순). 검색은 전체 딜에서.
  const jumpListed = useMemo(() => [...shownRows].sort(byProjectNo), [shownRows]);
  const jumpAll = useMemo(() => [...rows].sort(byProjectNo), [rows]);
  const jumpTo = useCallback((id: number) => {
    setSelectedId(id);
    setDeepStage(null);
  }, []);

  /**
   * 헤더 클릭 시 뜨는 컬럼 메뉴: 정렬 + 필터.
   * 그룹 열이라 한 메뉴가 여러 필드를 담는다 — 정렬 기준이 둘 이상이면 기준별로 ▲▼ 를
   * 주고, 필터 목록이 둘 이상이면 각 목록에 필드 이름표를 붙인다. 그래야 Vessel·Type 처럼
   * Project 열 안으로 접힌 필드도 고르는 곳이 남는다.
   */
  function renderColMenu(col: ColKey) {
    const sorts = COL_SORTS[col];
    const filters = COL_FILTERS[col];
    const showDate = col === "project";
    // 정렬 기준에 이름표를 붙일지 — 기준이 여럿이거나, 하나뿐이어도 그 이름이 열 이름과
    // 다를 때(Amounts 열은 'Margin %' 로만 정렬된다). 맨 Ascending/Descending 만 두면
    // 무엇을 기준으로 줄 세우는지 알 수 없다.
    const colLabel = columns.find((c) => c.key === col)?.label ?? "";
    const sortCaps = sorts.length > 1 || (sorts[0] && sorts[0].label !== colLabel);
    return (
      <>
        <div className="pl-menu-backdrop" onClick={() => setOpenCol(null)} />
        <div
          className="pl-col-menu"
          style={{ left: menuPos.left, top: menuPos.top, width: COL_MENU_W }}
          role="menu"
        >
          {sorts.map((s) => (
            <div key={s.key} className="pl-menu-sort">
              {/* 기준 이름이 열 이름과 같고 하나뿐이면 이름표 없이 — 기존과 같은 모양. */}
              {sortCaps ? <span className="pl-menu-cap">{s.label}</span> : null}
              <button
                className={sortKey === s.key && sortDir === "asc" ? "on" : ""}
                onClick={() => applySort(s.key, "asc")}
              >
                <span className="ic">▲</span> {sortCaps ? "Asc" : "Ascending"}
              </button>
              <button
                className={sortKey === s.key && sortDir === "desc" ? "on" : ""}
                onClick={() => applySort(s.key, "desc")}
              >
                <span className="ic">▼</span> {sortCaps ? "Desc" : "Descending"}
              </button>
            </div>
          ))}

          {filters.map((f) => {
            const opts = colOptions(f);
            if (opts.length === 0) return null;
            const sel = fieldValue(f);
            // 검색칸은 목록이 길 때만 — 값이 몇 개뿐인 열에서는 읽을 것만 한 줄 늘린다.
            const searchable = opts.length > 8;
            const q = menuQuery.trim().toLowerCase();
            const shownOpts = q ? opts.filter((o) => o.label.toLowerCase().includes(q)) : opts;
            return (
              <div key={f}>
                <div className="pl-menu-divider" />
                {/* 필드 이름 + 고른 개수 — 목록이 길면 스크롤에 가려 무엇을 몇 개 골랐는지
                    안 보인다. 개수는 메뉴를 닫지 않고도 확인할 수 있어야 한다. */}
                {filters.length > 1 || sel.length ? (
                  <span className="pl-menu-cap">
                    {FIELD_LABEL[f]}
                    {sel.length ? <span className="pl-menu-cnt">{sel.length} selected</span> : null}
                  </span>
                ) : null}
                {searchable ? (
                  <input
                    className="pl-menu-search"
                    type="search"
                    value={menuQuery}
                    autoFocus
                    placeholder={`Search ${opts.length} values`}
                    onChange={(e) => setMenuQuery(e.target.value)}
                    aria-label="Search values"
                  />
                ) : null}
                <div className="pl-menu-list">
                  {/* All = 값이 아니라 '선택 해제' 명령. 아무것도 안 골랐을 때가 곧 전체다. */}
                  <button
                    className={`pl-menu-opt${sel.length === 0 ? " on" : ""}`}
                    onClick={() => setFieldValue(f, [])}
                  >
                    <span className="chk">{sel.length === 0 ? "✓" : ""}</span>
                    <span className="lbl">All</span>
                  </button>
                  {shownOpts.length === 0 ? <div className="pl-menu-none">No match</div> : null}
                  {shownOpts.map((o) => (
                    <button
                      key={o.v}
                      className={`pl-menu-opt${sel.includes(o.v) ? " on" : ""}`}
                      onClick={() => toggleFieldValue(f, o.v)}
                      role="menuitemcheckbox"
                      aria-checked={sel.includes(o.v)}
                    >
                      <span className="chk">{sel.includes(o.v) ? "✓" : ""}</span>
                      {/* 사유는 목록에서 색 덩어리로 읽히므로 고르는 자리도 같은 배지로. */}
                      <span className="lbl">
                        {o.tone ? (
                          <span className={`close-badge tone-${o.tone}`}>{o.label}</span>
                        ) : (
                          o.label
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          {showDate ? (
            <>
              <div className="pl-menu-divider" />
              <div className="pl-menu-date">
                <span className="pl-menu-cap">Received range</span>
                <input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} aria-label="Received from" />
                <span className="pl-menu-tilde">~</span>
                <input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} aria-label="Received to" />
                {fFrom || fTo ? (
                  <button
                    className="pl-menu-clear"
                    onClick={() => {
                      setFFrom("");
                      setFTo("");
                    }}
                  >
                    Clear range
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="pl-toolbar">
        {toolbarLead}
        {/* 필터 — Activity 화면과 동일한 멀티 선택 드롭다운 폼(FilterSelect). */}
        {salesScoped ? (
          <span className="pl-scope-badge" title="Sales accounts see only their own deals">
            🔒 My deals only
          </span>
        ) : (
          <FilterSelect label="Assignee" allLabel="All PICs"
            options={assigneeOpts.map((a) => ({ value: a, label: a || "Unspecified" }))}
            selected={tbAssignee} onChange={setTbAssignee} />
        )}
        {/* Status: 기본 Active. Done(완료)·Closed(취소·실주)를 별개 항목으로 선택. */}
        <FilterSelect label="Status" allLabel="Any status"
          options={[
            { value: "active", label: "Active" },
            { value: "done", label: `Done${doneCount ? ` (${doneCount})` : ""}` },
            { value: "closed", label: `Closed${cancelledCount ? ` (${cancelledCount})` : ""}` },
          ]}
          selected={tbStatus} onChange={setTbStatus} />
        <FilterSelect label="Customer" allLabel="All customers"
          options={customerOpts.map((c) => ({ value: c, label: c || "Unspecified" }))}
          selected={tbCustomer} onChange={setTbCustomer} />
        <FilterSelect label="Vendor" allLabel="All vendors"
          options={vendorOpts.map((v) => ({ value: v, label: v || "Unspecified" }))}
          selected={tbVendor} onChange={setTbVendor} />
        {filtersActive ? (
          <button type="button" className="pl-filter-reset" onClick={resetFilters}>
            Reset filters
          </button>
        ) : null}
        <span className="pl-search-count">
          {shownRows.length} / {rows.length}
        </span>
        {view === "table" ? <ColumnsButton cols={columns} layout={layout} /> : null}
        {view === "board" ? (
          <span className="pl-view-toggle" role="group" aria-label="카드 밀도">
            <button
              type="button"
              className={!boardCompact ? "on" : ""}
              aria-pressed={!boardCompact}
              onClick={() => setBoardCompact(false)}
              title="카드를 상세하게 표시"
            >
              ▤ Detailed
            </button>
            <button
              type="button"
              className={boardCompact ? "on" : ""}
              aria-pressed={boardCompact}
              onClick={() => setBoardCompact(true)}
              title="모든 카드를 한 줄 요약으로 접어 전체를 한눈에"
            >
              ▬ Compact
            </button>
          </span>
        ) : null}
        {view === "board" ? (
          <button
            type="button"
            className="btn sm pl-preview-btn"
            onClick={() => setPreviewOpen(true)}
            title="현황판 전체를 A4 가로 1장으로 미리보기 · 이미지 저장"
          >
            🖼 Preview
          </button>
        ) : null}
        <span className="pl-view-toggle" role="tablist" aria-label="View mode">
          <button
            type="button"
            className={view === "table" ? "on" : ""}
            aria-pressed={view === "table"}
            onClick={() => setView("table")}
          >
            ▤ Table
          </button>
          <button
            type="button"
            className={view === "board" ? "on" : ""}
            aria-pressed={view === "board"}
            onClick={() => setView("board")}
          >
            ▦ Board
          </button>
        </span>
      </div>

      {view === "board" ? (
        <PipelineBoard
          rows={displayRows}
          steps={steps}
          stageOf={stageOf}
          selectedId={selectedId}
          onSelect={openRow}
          onOverview={openOverview}
          compact={boardCompact}
          showCancelled={showCancelled}
          showDone={showDone}
        />
      ) : (
      /* pl-scroll — 표 상자 안에서 위아래·좌우를 굴린다. 페이지째 굴리면 열 이름이
         사라지고, 무엇보다 가로 막대가 문서 맨 아래에 생겨 마지막 줄까지 내려가야
         오른쪽 칸(PIC·금액)을 옆으로 밀 수 있다. */
      <div className="pl-table-wrap pl-scroll">
        <table className="pipeline customizable">
          <colgroup>
            {orderedColumns.map((c) => {
              const w = layout.widths[c.key];
              return (
                <col
                  key={c.key}
                  className={PLC_CLASS[c.key]}
                  style={w ? { width: w, minWidth: w } : undefined}
                />
              );
            })}
            {/* 개요 열 — 사용자가 옮기거나 숨기는 열(PIPELINE_COLUMNS) 밖에 고정으로 둔다.
                행 어디를 눌러도 편집 팝업이 열리므로, 읽기 전용 개요로 갈 문은 따로 필요하다. */}
          </colgroup>
          <thead>
            <tr>
              {orderedColumns.map((c) => {
                // 그룹 열 — 품고 있는 정렬 기준 중 하나라도 걸려 있으면 정렬된 열로 표시.
                const sorted = COL_SORTS[c.key].some((s) => s.key === sortKey);
                const filtered = isColFiltered(c.key);
                return (
                  <th
                    key={c.key}
                    className={`pl-th${openCol === c.key ? " open" : ""}${
                      sorted || filtered ? " active" : ""
                    }${dragKey === c.key ? " dragging" : ""}`}
                    aria-sort={
                      sorted ? (sortDir === "asc" ? "ascending" : "descending") : "none"
                    }
                  >
                    <button
                      type="button"
                      className="pl-th-btn"
                      onClick={(e) => openMenu(c.key, e)}
                      {...dragHandleProps(c.key, layout, drag)}
                    >
                      <span className="pl-th-label">{c.label}</span>
                      {filtered ? <span className="pl-th-dot" title="Filter applied" /> : null}
                      <span className="pl-th-caret">
                        {sorted ? (sortDir === "asc" ? "▲" : "▼") : "▾"}
                      </span>
                    </button>
                    {/* 금액 열 머리 아래의 소제목 — 셀과 같은 4열 그리드라 숫자와 줄이 맞는다.
                        줄마다 이름표를 붙이면 한 화면에 같은 단어가 수십 번 반복되므로,
                        머리글에 한 번만 둔다. */}
                    {c.key === "amounts" ? (
                      <div className="pl-amt-row pl-amt-head">
                        <span>Purchase</span>
                        <span>Sales</span>
                        <span>Margin</span>
                        <span className="pl-amt-pct">Rate</span>
                      </div>
                    ) : null}
                    <ColumnResizer onResize={(px) => layout.setWidth(c.key, px)} onResizeEnd={layout.commitWidths} />
                  </th>
                );
              })}
              {/* 정렬·필터·리사이즈가 없는 고정 열이라 pl-th 머리 장치를 붙이지 않는다. */}
            </tr>
          </thead>
          <tbody>
            {tableRows.length === 0 ? (
              <tr>
                <td className="pl-empty" colSpan={orderedColumns.length}>
                  No deals match the filters.
                </td>
              </tr>
            ) : (
              tableRows.map((r) => {
                const isService = (r.work_type || "부품공급") === "서비스";
                return (
                  <tr
                    key={`p-${r.rfq_id}`}
                    className={`${isService ? "service " : ""}${
                      r.cancelled ? "closed " : ""
                    }${selectedId === r.rfq_id ? "sel" : ""}`}
                    onClick={() => openRow(r.rfq_id)}
                  >
                    {orderedColumns.map((c) => (
                      <PipelineCell
                        key={c.key}
                        colKey={c.key}
                        r={r}
                        steps={steps}
                        stage={stageOf(r)}
                        onOverview={() => openOverview(r.rfq_id)}
                        showCloseReason={showCloseReason}
                        onEditCloseReason={() => setReasonEdit(r)}
                      />
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      )}

      {openCol ? renderColMenu(openCol) : null}

      {/* 목록에서 바로 고치는 종결 사유 — 딜 팝업의 것과 같은 다이얼로그다. */}
      {reasonEdit ? (
        <CloseReasonDialog
          rfqId={reasonEdit.rfq_id}
          mode="edit"
          initialCode={reasonEdit.close_reason}
          initialNote={reasonEdit.close_reason_note}
          initialAt={reasonEdit.closed_at}
          onSaved={onChanged}
          onClose={() => setReasonEdit(null)}
        />
      ) : null}

      {selected ? (
        <PipelineModal
          r={selected}
          steps={steps}
          customers={customers}
          vessels={vessels}
          onChanged={onChanged}
          initialStage={deepStage}
          initialVrfqId={deepVrfqId}
          initialApPoId={deepApPoId}
          initialClaim={deepClaim}
          initialOrderId={deepOrderId}
          initialView={initialModalView}
          onNavigate={navigateSelected}
          jump={{ listed: jumpListed, all: jumpAll, onPick: jumpTo }}
          onClose={() => {
            setSelectedId(null);
            setDeepStage(null);
            setDeepVrfqId(null);
            // 다른 화면에서 눌러 들어온 팝업이면 그 자리로 돌려보낸다 — 여기 남으면
            // 보던 목록의 갈래·기간·스크롤을 다시 찾아 들어가야 한다.
            const back = backRef.current;
            backRef.current = null;
            if (back) backRouter.push(back);
          }}
        />
      ) : null}

      {previewOpen ? (
        <BoardPreviewModal
          rows={displayRows}
          steps={steps}
          stageOf={stageOf}
          showCancelled={showCancelled}
          showDone={showDone}
          compact={boardCompact}
          onClose={() => setPreviewOpen(false)}
        />
      ) : null}
    </>
  );
}

/** 프로젝트 번호 오름차순 비교(P-011 < P-012 < P-100). 번호가 없으면(신규 등) kmaris_rfq_no
 *  로 대체하고, 그것도 없으면 뒤로 보낸다. numeric 옵션으로 "011" vs "012" 를 수로 비교한다. */
export function byProjectNo(a: PipelineRow, b: PipelineRow): number {
  const an = a.project_no || a.kmaris_rfq_no || "";
  const bn = b.project_no || b.kmaris_rfq_no || "";
  if (!an && !bn) return 0;
  if (!an) return 1;
  if (!bn) return -1;
  return an.localeCompare(bn, undefined, { numeric: true });
}

/** 대응 경과일 → 긴급도 레벨(배지 글자·음영색). 오래 방치될수록 진해진다.
 *  ~6일 기본(중립) · 7~13일 notice(연노랑) · 14~29일 warn(앰버) · 30일+ urgent(레드). */
function ageLevel(days: number | null): "" | "notice" | "warn" | "urgent" {
  if (days == null) return "";
  if (days >= 30) return "urgent";
  if (days >= 14) return "warn";
  if (days >= 7) return "notice";
  return "";
}

/** 카드에 표시되는 대표 금액(order→customer→vendor 순). 헤더 합계도 이 값을 합산해
 *  "헤더 합 = 보이는 카드 합"이 되도록 카드와 동일 규칙을 쓴다. */
function cardAmount(r: PipelineRow): string {
  return r.order_amount || r.customer_amount || r.vendor_amount || "";
}

/** 이중통화 문자열("KRW 24,776,000 USD 16,053")을 통화별 숫자로 파싱해 acc에 누적.
 *  각 통화는 같은 금액의 다른 표기이므로 통화별로 따로 합산하면 환율 혼용 없이 일관된다. */
function accAmount(acc: Record<string, number>, value: string): void {
  const re = /([A-Z]{3})\s*([\d,]+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value))) {
    const n = Number(m[2].replace(/,/g, ""));
    if (Number.isFinite(n)) acc[m[1]] = (acc[m[1]] ?? 0) + n;
  }
}

/** 큰 금액을 헤더에 들어가도록 압축 표기($134K, ₩207M). */
function compactMoney(cur: string, n: number): string {
  const sym = cur === "USD" ? "$" : cur === "KRW" ? "₩" : `${cur} `;
  const abs = Math.abs(n);
  let v: string;
  if (abs >= 1e9) v = `${(n / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  else if (abs >= 1e6) v = `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  else if (abs >= 1e3) v = `${Math.round(n / 1e3)}K`;
  else v = String(Math.round(n));
  return `${sym}${v}`;
}

/** 컬럼 카드들의 대표 금액을 통화별로 합산해 "$210K · ₩325M" 압축 문자열로. 없으면 "". */
function columnSum(cards: PipelineRow[]): string {
  const acc: Record<string, number> = {};
  for (const r of cards) accAmount(acc, cardAmount(r));
  // USD·KRW 우선 노출(무역/원화 순), 그 외 통화가 있으면 뒤에 이어붙인다.
  const order = ["USD", "KRW", ...Object.keys(acc).filter((c) => c !== "USD" && c !== "KRW")];
  return order
    .filter((c) => acc[c])
    .map((c) => compactMoney(c, acc[c]))
    .join(" · ");
}

type BoardCol = {
  label: string;
  variant?: "done" | "cancelled";
  match: (r: PipelineRow) => boolean;
};

/** 내부 10단계 보드의 컬럼 정의(Closed·RFQ·Quote·PO·Documents·AR·Done). 보드/미리보기 공용.
 *  stage 는 "끝낸 마지막 단계"라, Documents 칸(7·8)에는 청구·세금계산서를 기다리는 딜까지
 *  들어 있고 AR 칸(9)은 세금계산서까지 끝나 수금을 기다리는 딜이다. */
function groupedBoardColumns(stageOf: (r: PipelineRow) => number): BoardCol[] {
  return [
    { label: "Closed", variant: "cancelled", match: (r) => !!r.cancelled },
    { label: "RFQ", match: (r) => !r.cancelled && stageOf(r) <= 2 },
    { label: "Quote", match: (r) => !r.cancelled && stageOf(r) >= 3 && stageOf(r) <= 4 },
    { label: "PO", match: (r) => !r.cancelled && stageOf(r) >= 5 && stageOf(r) <= 6 },
    { label: "Documents", match: (r) => !r.cancelled && stageOf(r) >= 7 && stageOf(r) <= 8 },
    { label: "AR", match: (r) => !r.cancelled && stageOf(r) === 9 },
    { label: "Done ✓", variant: "done", match: (r) => !r.cancelled && stageOf(r) >= INTERNAL_STAGE_COUNT },
  ];
}

/**
 * 칸반 보드 — 테이블과 동일한 데이터(displayRows)를 단계 영역별 컬럼으로 시각화.
 * 12단계는 4개 중분류(RFQ&Quotation·PO·Documents·AR)로, 고객 7단계는 단계별 컬럼으로.
 * 카드 클릭 시 테이블과 동일한 상세 모달(onSelect)을 연다.
 */
function PipelineBoard({
  rows,
  steps,
  stageOf,
  selectedId,
  onSelect,
  onOverview,
  compact,
  showCancelled,
  showDone,
}: {
  rows: PipelineRow[];
  steps: string[];
  stageOf: (r: PipelineRow) => number;
  selectedId: number | null;
  onSelect: (id: number) => void;
  onOverview: (id: number) => void;
  compact: boolean;
  // 종결(Closed)·완료(Done) 칸을 각각 표시할지. 둘 다 false면 진행 중 칸만(기본값).
  showCancelled: boolean;
  showDone: boolean;
}) {
  // 카드별 접힘 예외: 글로벌 밀도와 반대로 뒤집힌 카드 id 집합.
  // 글로벌 토글이 바뀌면 예외를 초기화해 전체가 새 기본값을 따르게 함.
  const [flipped, setFlipped] = useState<Set<number>>(() => new Set());
  useEffect(() => {
    setFlipped(new Set());
  }, [compact]);
  const toggleCard = useCallback((id: number) => {
    setFlipped((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const grouped = steps.length === INTERNAL_STAGE_COUNT;
  // 종결(취소/실주) 딜은 진행 컬럼에서 빼고 별도 Closed 존(RFQ 좌측 맨 앞)으로 모은다.
  // 완료(10단계 Payment Completed)는 AR 을 떠나 Done 컬럼으로 종결 처리한다.
  const allCols: BoardCol[] = grouped
    ? groupedBoardColumns(stageOf)
    : steps.map((label, i) => ({
        label: `${i + 1}. ${label}`,
        match: (r: PipelineRow) => !r.cancelled && stageOf(r) === i + 1,
      }));
  // 종결(cancelled)·완료(done) 칸은 각 Status 선택 시에만 노출한다.
  const cols = allCols.filter((c) =>
    c.variant === "cancelled" ? showCancelled : c.variant === "done" ? showDone : true,
  );

  // 단계별 하위 열 수(1~5) — 단계 이름을 키로 사용자별 저장. 미지정이면 카드 4장마다 1열(최대 5).
  const [subCols, setSubCols] = useState<Record<string, number>>(() => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(window.localStorage.getItem("ktms:board-cols") || "{}") || {};
    } catch {
      return {};
    }
  });
  const setColCount = useCallback((label: string, n: number) => {
    setSubCols((prev) => {
      const next = { ...prev };
      if (n > 0) next[label] = n;
      else delete next[label];
      try {
        window.localStorage.setItem("ktms:board-cols", JSON.stringify(next));
      } catch {
        /* 저장 불가(사파리 개인 창 등) — 이번 세션만 유지 */
      }
      return next;
    });
  }, []);

  // 좌우 이동 — 보드 양 옆 세로면의 투명 버튼과 ← → 키가 같은 스크롤을 공유한다.
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  // 보드 높이를 화면 아래 끝에 맞춘다 — 가로 스크롤바가 첫 화면에 보이고,
  // 넘치는 카드는 단계 안에서만 세로 스크롤된다(단계 헤더는 그대로 고정).
  const [boardH, setBoardH] = useState<number | null>(null);
  const fitHeight = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    // 보드 아래에 붙는 페이지 여백(패딩 등)을 실측해 빼야 문서 전체 세로 스크롤이 생기지 않는다.
    // 먼저 화면 끝까지 늘려 놓고, 그래도 문서가 넘치는 만큼(=보드 아래 여백)을 다시 뺀다.
    const top = el.getBoundingClientRect().top + window.scrollY;
    let h = Math.floor(window.innerHeight - top);
    el.style.height = `${h}px`;
    const overflow = document.documentElement.scrollHeight - window.innerHeight;
    if (overflow > 0) h -= overflow;
    h = Math.max(320, h);
    el.style.height = `${h}px`;
    setBoardH(h);
  }, []);
  useLayoutEffect(() => {
    fitHeight();
    window.addEventListener("resize", fitHeight);
    return () => window.removeEventListener("resize", fitHeight);
  }, [fitHeight]);
  // 데이터가 늦게 들어와 위쪽(툴바 등) 높이가 바뀌어도 다시 맞춘다.
  useEffect(() => {
    fitHeight();
  }, [fitHeight, rows.length, cols.length, compact]);
  const syncEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft < max - 4 });
  }, []);
  const scrollByX = useCallback((dir: 1 | -1, page = false) => {
    const el = scrollerRef.current;
    if (!el) return;
    // 키는 한 열씩(≈242+12), 가장자리 버튼은 화면 한 폭씩 밀어 준다.
    const step = page ? Math.max(254, el.clientWidth * 0.85) : 254;
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  }, []);
  // 컬럼 수·창 크기가 바뀌면 남은 스크롤 여유를 다시 계산(버튼 노출 여부).
  useEffect(() => {
    syncEdges();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncEdges);
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncEdges, cols.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // 입력 중이거나 팝업(.pl-modal-backdrop)이 떠 있으면 기본 동작에 맡긴다.
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector(".pl-modal-backdrop")) return;
      e.preventDefault();
      scrollByX(e.key === "ArrowRight" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scrollByX]);

  return (
    <div className="pl-board-wrap">
      <button
        type="button"
        className={`pl-board-nav left${edge.left ? "" : " off"}`}
        onClick={() => scrollByX(-1, true)}
        tabIndex={-1}
        aria-hidden="true"
        title="이전 단계로 (←)"
      >
        ‹
      </button>
      <button
        type="button"
        className={`pl-board-nav right${edge.right ? "" : " off"}`}
        onClick={() => scrollByX(1, true)}
        tabIndex={-1}
        aria-hidden="true"
        title="다음 단계로 (→)"
      >
        ›
      </button>
      <div
        className="pl-board"
        ref={scrollerRef}
        onScroll={syncEdges}
        style={boardH ? { height: boardH } : undefined}
      >
        {cols.map((col, ci) => {
          const cards = rows.filter((r) => col.match(r));
          // Cancelled 존은 종결 딜이 하나도 없으면 아예 표시하지 않는다(평소 보드는 깔끔하게).
          if (col.variant === "cancelled" && cards.length === 0) return null;
          const chosen = subCols[col.label] ?? 0;
          const nSub = Math.min(chosen || Math.min(5, Math.ceil(cards.length / 4)), Math.max(1, cards.length));
          return (
            <section
              key={ci}
              // 카드가 없는 단계는 자리만 지키도록 폭을 1/3로 줄인다(.is-empty).
              className={`pl-board-col${col.variant ? ` ${col.variant}` : ""}${
                cards.length === 0 ? " is-empty" : ""
              }`}
              style={{ "--sub-cols": nSub } as React.CSSProperties}
            >
              <header className="pl-board-head">
                {/* 단계 작업은 카드 클릭 → 프로젝트 팝업에서 처리(별도 작업 페이지 없음). */}
                <span className="pl-board-title" title={col.label}>{col.label}</span>
                {/* 진행 금액 합계 — 견적 이후 단계만(RFQ는 금액 미확정, 종결/완료 존은 제외). */}
                {!col.variant && col.label !== "RFQ" && columnSum(cards) ? (
                  <span className="pl-board-sum" title="Total amount in this stage">
                    {columnSum(cards)}
                  </span>
                ) : null}
                {cards.length > 0 ? (
                  <select
                    className="pl-board-cols"
                    value={chosen}
                    onChange={(e) => setColCount(col.label, Number(e.target.value))}
                    title="이 단계의 카드 배치 열 수"
                    aria-label={`${col.label} 배치 열 수`}
                  >
                    <option value={0}>Auto</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n}열
                      </option>
                    ))}
                  </select>
                ) : null}
                <span className="pl-board-count">{cards.length}</span>
              </header>
              <div className="pl-board-list">
                {cards.length === 0 ? (
                  <div className="pl-board-empty">—</div>
                ) : (
                  cards.map((r) => (
                    <BoardCard
                      key={`b-${r.rfq_id}`}
                      r={r}
                      steps={steps}
                      stage={stageOf(r)}
                      sel={selectedId === r.rfq_id}
                      compact={compact !== flipped.has(r.rfq_id)}
                      onClick={() => onSelect(r.rfq_id)}
                      onOverview={() => onOverview(r.rfq_id)}
                      onToggle={() => toggleCard(r.rfq_id)}
                    />
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** 현황판 전체를 A4 가로 1장으로 미리보기 + PNG 내려받기.
 *  클릭한 시점의 필터/정렬 결과(displayRows)를 그대로 담아 한눈에 보여준다. */
function BoardPreviewModal({
  rows,
  steps,
  stageOf,
  showCancelled,
  showDone,
  compact,
  onClose,
}: {
  rows: PipelineRow[];
  steps: string[];
  stageOf: (r: PipelineRow) => number;
  showCancelled: boolean;
  showDone: boolean;
  compact: boolean;
  onClose: () => void;
}) {
  const A4_W = 1400;
  const A4_H = 990; // 1400/990 ≈ 1.414 (A4 가로 비율)
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    function fit() {
      // 가로 폭 기준으로 최대한 넓게(최대 1.4배까지 확대). 높이가 넘치면 팝업 안에서 세로 스크롤.
      const s = Math.min(1.4, (window.innerWidth - 40) / A4_W);
      setScale(s > 0.2 ? s : 0.4);
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // 실제 보드와 동일한 컬럼 규칙: Closed/Done 은 각 Status 선택 시에만, Closed 는 딜 있을 때만.
  const allCols = groupedBoardColumns(stageOf);
  const cols = allCols
    .filter((c) => (c.variant === "cancelled" ? showCancelled : c.variant === "done" ? showDone : true))
    .filter((c) => c.variant !== "cancelled" || rows.some((r) => c.match(r)));
  const shownCount = rows.filter((r) => cols.some((c) => c.match(r))).length;
  const today = new Date().toISOString().slice(0, 10);
  const counts = cols.map((c) => rows.filter((r) => c.match(r)).length);
  const countsKey = counts.join(",");

  // 한 장에 모든 딜이 들어가게 맞춘다. A4 높이는 정해져 있어 카드가 많은 단계(9장 등)를
  // 세로로만 쌓으면 아래가 잘린다 — 단계 안에서 R장마다 옆 열로 넘기고(perCol),
  // 그래도 넘치면 전체를 줄인다(fit). R 은 줄이는 배율이 가장 작아지는(=글자가 가장
  // 커지는) 값으로 고른다. 카드 높이는 지금 그려진 카드에서 잰다.
  const fitRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const maxN = Math.max(1, ...counts);
  const [plan, setPlan] = useState<{ perCol: number; fit: number }>({ perCol: maxN, fit: 1 });
  useLayoutEffect(() => {
    const box = fitRef.current;
    const live = liveRef.current;
    if (!box || !live) return;
    const availW = box.clientWidth;
    const availH = box.clientHeight;
    const cards = Array.from(live.querySelectorAll<HTMLElement>(".pl-board-list > :not(.pl-board-empty)"));
    const cardH = cards.length ? Math.max(...cards.map((c) => c.offsetHeight)) : 120;
    const CARD_W = compact ? 200 : 240; // 카드 한 장이 읽히는 최소 폭(배율 1 기준)
    const GAP = 8;
    const HEAD = 52; // 단계 머리 + 목록 위아래 여백
    const COL_GAP = 10;
    let best = { perCol: maxN, fit: 0 };
    for (let r = maxN; r >= 1; r--) {
      const subs = counts.map((n) => (n ? Math.ceil(n / r) : 0.34));
      const needW = subs.reduce((a, b) => a + b, 0) * (CARD_W + GAP) + COL_GAP * (counts.length - 1);
      const needH = HEAD + r * cardH + (r - 1) * GAP;
      const f = Math.min(1, availW / needW, availH / needH);
      if (f > best.fit + 0.01) best = { perCol: r, fit: f };
    }
    setPlan(best);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countsKey, compact, rows]);
  // 계획대로 그린 뒤 실제 높이를 재서, 그래도 넘치면 그만큼 더 줄인다(줄이기만 — 왕복 방지).
  useLayoutEffect(() => {
    const box = fitRef.current;
    const live = liveRef.current;
    if (!box || !live) return;
    const need = live.scrollHeight * plan.fit;
    if (need > box.clientHeight + 1) {
      // 같은 커밋에서 위 효과가 새 계획을 정했으면 그쪽이 이긴다(옛 배치로 잰 값이라).
      setPlan((p) => (p === plan ? { ...p, fit: Math.max(0.2, (p.fit * box.clientHeight) / need) } : p));
    }
  }, [plan]);

  async function download() {
    if (!frameRef.current) return;
    setBusy(true);
    try {
      const { toPng } = await import("html-to-image");
      const url = await toPng(frameRef.current, {
        width: A4_W,
        height: A4_H,
        pixelRatio: 2,
        backgroundColor: "#ffffff",
        cacheBust: true,
      });
      const a = document.createElement("a");
      a.href = url;
      a.download = `KMARIS-progress-${today}.png`;
      a.click();
    } catch {
      /* 캡처 실패 시 조용히 무시 */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="pl-modal-backdrop board-prev-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (isOnScrollbar(e.currentTarget, e.clientX, e.clientY)) return; // 스크롤바 드래그
        onClose();
      }}
      role="presentation"
    >
      <div className="board-prev" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="board-prev-bar">
          <b>Board overview · A4 landscape</b>
          <span className="board-prev-actions">
            <button className="btn primary" onClick={download} disabled={busy}>
              {busy ? "Rendering…" : "⬇ Download PNG"}
            </button>
            <button className="btn" onClick={onClose}>Close</button>
          </span>
        </div>
        <div className="board-prev-scroll">
          <div className="board-prev-vp" style={{ width: A4_W * scale, height: A4_H * scale }}>
            <div className="board-prev-scale" style={{ transform: `scale(${scale})` }}>
              <div ref={frameRef} className="board-prev-a4" style={{ width: A4_W, height: A4_H }}>
              <div className="board-prev-pghead">
                <span className="board-prev-brand">K-MARIS · Progress (Internal)</span>
                <span className="board-prev-meta">{today} · {shownCount} deals</span>
              </div>
              {/* 실제 Progress 보드와 동일한 컬럼·카드 마크업(BoardCard)을 그대로 재사용해
                  A4 프레임에 맞춘다(스크롤/상호작용은 board-prev-live 오버라이드로 정적화). */}
              <div className="board-prev-fit" ref={fitRef}>
              <div
                ref={liveRef}
                className="pl-board board-prev-live"
                style={{ width: `${100 / plan.fit}%`, transform: `scale(${plan.fit})` }}
              >
                {cols.map((col, ci) => {
                  const cards = rows.filter((r) => col.match(r));
                  const subs = Math.max(1, Math.ceil(cards.length / plan.perCol));
                  return (
                    <section
                      key={ci}
                      className={`pl-board-col${col.variant ? ` ${col.variant}` : ""}${
                        cards.length === 0 ? " is-empty" : ""
                      }`}
                      style={
                        cards.length
                          ? ({
                              flexGrow: subs,
                              "--prev-subs": subs,
                              "--prev-rows": Math.min(plan.perCol, cards.length),
                            } as React.CSSProperties)
                          : undefined
                      }
                    >
                      <header className="pl-board-head">
                        <span className="pl-board-title" title={col.label}>{col.label}</span>
                        {!col.variant && col.label !== "RFQ" && columnSum(cards) ? (
                          <span className="pl-board-sum">{columnSum(cards)}</span>
                        ) : null}
                        <span className="pl-board-count">{cards.length}</span>
                      </header>
                      <div className="pl-board-list">
                        {cards.length === 0 ? (
                          <div className="pl-board-empty">—</div>
                        ) : (
                          cards.map((r) => (
                            <BoardCard
                              key={`prev-${r.rfq_id}`}
                              r={r}
                              steps={steps}
                              stage={stageOf(r)}
                              sel={false}
                              compact={compact}
                              onClick={() => {}}
                              onOverview={() => {}}
                              onToggle={() => {}}
                            />
                          ))
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  );
}

/** 보드 1장 = 거래 1건. 관리번호·고객·선박·진행바·PIC·경과일·금액.
 *  compact=true 면 관리번호·고객·진행바만 남긴 한 줄 요약으로 접힘. */
function BoardCard({
  r,
  steps,
  stage,
  sel,
  compact,
  onClick,
  onOverview,
  onToggle,
}: {
  r: PipelineRow;
  steps: string[];
  stage: number;
  sel: boolean;
  compact: boolean;
  onClick: () => void;
  onOverview: () => void;
  onToggle: () => void;
}) {
  const isService = (r.work_type || "부품공급") === "서비스";
  const total = steps.length;
  const filled = Math.max(0, Math.min(stage, total));
  // PO 이후 단계는 고객 P/O(오더) 합산액(order_amount)을 우선 표시. 견적 단계는 견적액.
  const amount = r.order_amount || r.customer_amount || r.vendor_amount || "";
  // 경과일 = 최근 활동(단계 완료/노트) 이후 며칠. 방치 감지에 first_rfq_at 보다 정확.
  const age = daysSinceISO(lastActivityISO(r));
  const barTitle = `${filled}/${total} ${steps[filled - 1] ?? ""}`;
  // 현재(최종 진행) 단계의 날짜: 수동 저장값 우선, 없으면 자동 동기화값. yymmdd로 표기.
  // 조회는 내부 단계번호(r.stage) 기준 — Customer 탭에서 filled가 재매핑돼도 정확.
  const stageDate = fmtYYMMDD(stageDateOf(r, r.stage));
  // 종결 상태: 취소(회색+리본) / 완료(10단계 Payment Completed → 초록 체크).
  const cancelled = !!r.cancelled;
  const done = !cancelled && filled >= total;
  // 대응 경과일에 따른 배지 색상 레벨(오래될수록 앰버→레드). 종결·완료 카드는 중립 유지.
  const ageLv = cancelled || done ? "" : ageLevel(age);
  const ageTitle = age != null ? `${age} days since last activity` : undefined;
  // 간략 카드: 고객 로고 + 프로젝트명(없으면 고객명)으로 인지성 확보.
  const logo = useCustomerLogo()(r.customer || "");
  const compactLabel = r.project_title || r.customer || "—";
  // 접힘/펼침 화살표(카드 클릭=상세 팝업과 분리하려고 별도 버튼 + stopPropagation).
  const chevron = (
    <button
      type="button"
      className="pl-card-toggle"
      aria-label={compact ? "카드 펼치기" : "카드 접기"}
      aria-expanded={!compact}
      title={compact ? "펼치기" : "접기"}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {compact ? "▸" : "▾"}
    </button>
  );
  // 개요 바로가기 — 보드가 기본 뷰라 표에만 두면 대부분의 사용자에겐 없는 것과 같다.
  // 화살표와 같은 이유로 stopPropagation(카드 클릭은 편집 팝업).
  const overview = (
    <Link
      className="pl-card-ov"
      href={`/project/${r.rfq_id}`}
      onClick={(e) => e.stopPropagation()}
      title={`Open ${r.project_no || "project"} overview (read-only)`}
      aria-label={`Open ${r.project_no || "project"} overview`}
    >
      ⤢
    </Link>
  );
  // 번호 자체도 개요로 가는 문. ⤢ 는 카드를 짚어야 드러나서(평소 color:transparent) 처음 보는
  // 사람에겐 없는 것과 같다 — 번호는 늘 보이고 이미 파랗다. 카드는 role="button"인 div라
  // 버튼 중첩이 아니고, 카드 클릭(편집 팝업)을 막으려면 여기도 stopPropagation.
  const projectNo = (
    <button
      type="button"
      className="pl-card-no"
      onClick={(e) => { e.stopPropagation(); onOverview(); }}
      title={`Open ${r.project_no || "project"} overview`}
    >
      <ProjectNo value={r.project_no} />
    </button>
  );
  // CLOSED 리본에 얹는 사유 — 카드에는 한 줄을 더 놓을 자리가 없어 툴팁으로 돌린다.
  const closedTitle = (() => {
    if (!cancelled) return undefined;
    const label = closeReasonLabel(r.close_reason);
    const note = (r.close_reason_note || "").trim();
    if (!label && !note) return "Closed";
    return r.close_reason === "other" ? note || label : note ? `${label} — ${note}` : label;
  })();
  const cardProps = {
    role: "button" as const,
    tabIndex: 0,
    className: `pl-card${compact ? " compact" : ""}${sel ? " sel" : ""}${isService ? " service" : ""}${cancelled ? " cancelled" : ""}${done ? " done" : ""}`,
    onClick,
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    },
  };

  if (compact) {
    return (
      <div {...cardProps}>
        {cancelled ? <span className="pl-card-ribbon" title={closedTitle}>CLOSED</span> : null}
        <div className="pl-card-nrow">
          {projectNo}
          {chevron}
        </div>
        <div className="pl-card-crow">
          {logo ? <img className="cust-logo" src={logo} alt="" /> : null}
          <span className="pl-card-proj-c" title={`${compactLabel}${r.customer ? ` · ${r.customer}` : ""}`}>
            {compactLabel}
          </span>
          {age != null ? <span className={`pl-card-age${ageLv ? ` lv-${ageLv}` : ""}`} title={ageTitle}>{age}d</span> : null}
        </div>
        <div className="pl-card-bar" title={barTitle}>
          {Array.from({ length: total }).map((_, i) => (
            <span key={i} className={stageSegClass(r, i, filled, total)} />
          ))}
        </div>
        {vendorOf(r) ? (
          <div className="pl-card-vrow">
            <VendorMonograms value={vendorOf(r)} statuses={vendorBadgesOf(r)} />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div {...cardProps}>
      {cancelled ? <span className="pl-card-ribbon" title={closedTitle}>CLOSED</span> : null}
      <div className="pl-card-top">
        {projectNo}
        <span className="pl-card-top-r">
          <span className={`pl-card-pic${r.assignee ? "" : " none"}`}>{r.assignee || "—"}</span>
          <WorkTypeBadge type={r.work_type} />
          {chevron}
        </span>
      </div>
      {r.project_title ? (
        <div className="pl-card-proj" title={r.project_title}>{r.project_title}</div>
      ) : null}
      {(() => {
        // 고객명 + 선박(오더 여럿이면 " · "로 이어)을 한 줄의 보조 메타로 병합.
        const vs = (r.vessels || r.vessel).split("\n").filter(Boolean).join(" · ");
        return (
          <div className="pl-card-meta" title={`${r.customer || "—"}${vs ? ` · ${vs}` : ""}`}>
            {r.customer ? <CustomerName name={r.customer} /> : <span className="muted">—</span>}
            {vs ? <span className="pl-card-meta-vessel"> · {vs}</span> : null}
          </div>
        );
      })()}
      {/* 고객사 담당자(좌, 회색) + 연결 vendor 배지(우 끝단). 둘 중 하나라도 있으면 표시. */}
      {r.contact_person || vendorOf(r) ? (
        <div className="pl-card-contact-row">
          <span className="pl-card-contact" title={r.contact_person || undefined}>
            {r.contact_person || ""}
          </span>
          <VendorMonograms value={vendorOf(r)} statuses={vendorBadgesOf(r)} />
        </div>
      ) : null}
      <div className="pl-card-bar" title={barTitle}>
        {Array.from({ length: total }).map((_, i) => (
          <span key={i} className={stageSegClass(r, i, filled, total)} />
        ))}
      </div>
      <div className="pl-card-stageline">
        <span className="pl-card-stage">
          {steps[filled - 1] ?? ""}
          {stageDate ? <span className="pl-card-stage-date"> ({stageDate})</span> : null}
          {total === INTERNAL_STAGE_COUNT ? <PrepaidTag row={r} /> : null}
          <ReopenedTag row={r} />
        </span>
        {age != null ? <span className={`pl-card-age${ageLv ? ` lv-${ageLv}` : ""}`} title={ageTitle}>{age}d</span> : null}
      </div>
      {(() => {
        // 추가비용 잔액 — 단계 판정에서 빠져 있어 딜은 '수금 완료'로 남는다. 그래서
        // 여기 표시가 없으면 끝난 딜 안에 받을 돈·줄 돈이 조용히 숨는다.
        const ar = r.extra_ar_outstanding ?? 0;
        if (!amount && ar <= 0) return null;
        return (
          <div className="pl-card-amt-row">
            {amount ? <div className="pl-card-amt" title={amount}>{amount}</div> : null}
            {ar > 0 ? (
              <span className="pl-extra-badge" title="Extra charge still unpaid by the customer">
                +USD {Math.round(ar).toLocaleString()}
              </span>
            ) : null}
          </div>
        );
      })()}
    </div>
  );
}

/** 파이프라인 테이블 셀 — 컬럼 key 에 따라 내용/클래스를 렌더(순서 변경에 대응). */
/**
 * 이중통화 금액("USD 8,000 KRW 12,347,280")을 통화코드 → 표시 조각으로 흩는다.
 * 매입·매출·마진은 같은 딜을 같은 환율로 환산한 값이라, 통화를 키로 잡아야 세 값이
 * 한 줄에서 서로 맞는 짝끼리 선다(서버가 내려주는 통화 순서는 필드마다 다르다).
 */
function amountByCur(v?: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (v || "").trim().split(/\s+(?=[A-Z]{3}\s)/)) {
    const m = part.match(/^([A-Z]{3})\s/);
    if (m) out[m[1]] = part;
  }
  return out;
}

/** 금액 줄의 통화 순서 — 먼저 넘긴 필드(매출)의 순서를 따르고, 거기 없는 통화를 뒤에 잇는다.
 *  앞선 통화가 그 딜의 기준 통화이고, 뒤따르는 통화는 환산값이라 회색으로 낮춰 쓴다. */
function currencyOrder(...maps: Record<string, string>[]): string[] {
  const out: string[] = [];
  for (const m of maps) for (const k of Object.keys(m)) if (!out.includes(k)) out.push(k);
  return out;
}

/**
 * 금액 한 덩이 — 매입 · 매출 · 마진 · 마진율을 통화마다 한 줄로 쌓는다.
 * 기준 통화가 첫 줄, 환산 통화가 회색 둘째 줄(머리글의 4칸 눈금과 줄이 맞는다).
 * 딜 한 줄과 벤더별 줄이 같은 부품을 쓴다 — 같은 숫자가 자리마다 다르게 생기면
 * 무엇을 보고 있는지 두 번 읽어야 한다.
 */
function MoneyLines({
  purchase,
  sales,
  margin,
  pct,
  single = false,
}: {
  purchase?: string | null;
  sales?: string | null;
  margin?: string | null;
  pct?: number | null;
  /** 첫 통화 한 줄만 — 품목별 줄처럼 여럿이 쌓이는 자리에서 환산 줄을 뺀다. */
  single?: boolean;
}) {
  const pur = amountByCur(purchase);
  const sal = amountByCur(sales);
  const mar = amountByCur(margin);
  const all = currencyOrder(sal, pur, mar);
  const curs = single ? all.slice(0, 1) : all;
  if (curs.length === 0) return <span className="muted">—</span>;
  return (
    <>
      {curs.map((c, i) => (
        <div key={c} className={`pl-amt-row${i ? " sub" : ""}`}>
          <span>{pur[c] || "—"}</span>
          <span>{sal[c] || "—"}</span>
          <span>{mar[c] || "—"}</span>
          <span className="pl-amt-pct">{pct != null ? `${pct}%` : "—"}</span>
        </div>
      ))}
    </>
  );
}

/**
 * 품목별 금액 — 1단계 RFQ 에 적힌 품목 수와 순서 그대로, 품목마다 받은 견적을 한 줄씩.
 *
 * 업체별 견적서 총액을 나란히 세우던 목록은 업체마다 다른 품목을 견적한 딜에서 뜻을
 * 잃었다(커플링 한 줄만 견적한 곳이 "lowest"가 되고 마진이 97.9% 로 찍혔다). 견줄 것은
 * 같은 품목의 값끼리다. 판매가는 그 품목 머리 줄에, 마진은 업체 줄마다 "그 판매가에
 * 이 원가"로 — 고객 견적이 원가로 쓴 곳은 ★. 맨 위 Total 은 고객 견적에 들어간 품목만.
 */
function ItemAmounts({ data }: { data: NonNullable<PipelineRow["item_quotes"]> }) {
  const t = data.total;
  return (
    <td className="pl-td-amounts pl-amt-items">
      {t ? (
        <div className="pl-amt-group">
          <div className="pl-amt-vend low" title="Quoted items only — each item's cost-source quote (or the lowest)">
            <span className="pl-amt-vend-name">Total · quoted items</span>
            {data.fx ? (
              <span className="pl-amt-fx" title="USD↔KRW rate used here — the quotation's FX">
                FX 1 USD = {Math.round(data.fx).toLocaleString()} KRW
              </span>
            ) : null}
          </div>
          <MoneyLines purchase={t.purchase} sales={t.sales} margin={t.margin} pct={t.margin_pct} />
        </div>
      ) : null}
      {data.items.map((it) => {
        const name = it.description || it.part_no || "—";
        return (
          <div key={it.lid} className="pl-amt-item">
            <div className="pl-amt-item-head" title={[it.part_no, it.description].filter(Boolean).join(" · ")}>
              <span className="pl-amt-item-no">{it.no}</span>
              <span className="pl-amt-item-name">{name}</span>
              <span className="pl-amt-item-qty">
                ×{Number(it.qty)}
                {it.unit ? ` ${it.unit}` : ""}
              </span>
            </div>
            {it.quotes.length === 0 ? (
              <>
                {it.sales ? <MoneyLines sales={it.sales} single /> : null}
                <div className="pl-amt-none">
                  {it.asked ? `asked ${it.asked} · no quote yet` : "not asked yet"}
                </div>
              </>
            ) : (
              it.quotes.map((q, i) => (
                <div key={i} className="pl-amt-q">
                  <div
                    className={`pl-amt-vend${q.src ? " low" : ""}`}
                    title={q.quote_no ? `${q.vendor} · quote ${q.quote_no}` : q.vendor}
                  >
                    {q.src ? <span className="pl-amt-star" aria-label="cost source">★</span> : null}
                    <span className="pl-amt-vend-name">{q.vendor}</span>
                    {q.note ? <span className="pl-amt-note" title={q.note}>{q.note}</span> : null}
                    {q.lowest ? (
                      <span className="pl-amt-low" title="Lowest quote for this item">lowest</span>
                    ) : null}
                  </div>
                  {/* 판매가는 품목당 하나라 첫 줄에만 — 줄마다 찍으면 같은 숫자가 쌓인다. */}
                  <MoneyLines
                    purchase={q.purchase}
                    sales={i === 0 ? it.sales : ""}
                    margin={q.margin}
                    pct={q.margin_pct}
                    single
                  />
                </div>
              ))
            )}
          </div>
        );
      })}
    </td>
  );
}

/**
 * 종결 사유 한 줄(표) — 갈래는 배지로, 그 안의 사정은 적어 둔 그대로 옆에 붙인다.
 * 갈래(배지)는 세기 위한 것이고 서술형 노트는 읽기 위한 것이라, 둘 중 하나를 고르게
 * 하지 않고 나란히 둔다. 누르면 사유를 고친다(행 클릭=딜 팝업과 겹치지 않게 stopPropagation).
 */
function ClosedReasonTag({ r, onEdit }: { r: PipelineRow; onEdit?: () => void }) {
  const badges = closeReasonBadges(r.close_reason);
  const note = (r.close_reason_note || "").trim();
  const label = closeReasonLabel(r.close_reason) || "No reason recorded";
  // 종결일은 날짜만(yy-mm-dd) — 몇 시에 닫았는지는 목록에서 읽을 일이 없다.
  const when = fmtYMD(r.closed_at || "");
  const full = [label, note].filter(Boolean).join(" — ");
  return (
    <button
      type="button"
      className="pl-td-closed"
      title={`${full}${when ? ` · closed ${when}` : ""}${onEdit ? " · click to edit" : ""}`}
      onClick={(e) => {
        if (!onEdit) return;
        e.stopPropagation();
        onEdit();
      }}
      disabled={!onEdit}
    >
      <span className="pl-td-closed-top">
        {/* 갈래가 여럿이면 여럿을 다 세운다 — 대표 하나만 남기면 나머지는 없던 일이 된다. */}
        {badges.length ? (
          badges.map((b) => (
            <span key={b.code} className={`close-badge tone-${b.tone}`}>
              ⊘ {b.text}
            </span>
          ))
        ) : (
          <span className="close-badge tone-other">⊘ Closed</span>
        )}
        {when ? <span className="pl-td-closed-at">{when}</span> : null}
      </span>
      {/* 적어 둔 사정은 접지 않고 줄을 바꾼다(최대 3줄) — 좁은 칸에서 한 줄로 자르면
          "Maker(Viking Engineering) - Vessel…" 처럼 정작 이유가 잘려 나간다. */}
      {note ? <span className="pl-td-closed-note">{note}</span> : null}
    </button>
  );
}

/**
 * 그룹 열 한 칸 — 묶인 필드를 여러 줄로 쌓는다.
 * 관리번호·타입·선박이 윗줄, 프로젝트명이 아랫줄인 식으로 "무엇인가"를 한 덩어리로 읽게 한다.
 */
function PipelineCell({
  colKey,
  r,
  steps,
  stage,
  onOverview,
  showCloseReason = true,
  onEditCloseReason,
}: {
  colKey: ColKey;
  r: PipelineRow;
  steps: string[];
  stage: number;
  onOverview: () => void;
  /** 종결 사유를 단계 칸에 적을지 — 고객확인용 탭에서는 끈다(실주 사유는 내부 기록이다). */
  showCloseReason?: boolean;
  /** 사유 배지를 눌렀을 때. 없으면 배지는 읽기 전용. */
  onEditCloseReason?: () => void;
}) {
  switch (colKey) {
    case "project": {
      // 선박은 오더별로 여러 척일 수 있다(vessels = 줄바꿈 구분).
      const vessels = (r.vessels || r.vessel || "").split("\n").filter(Boolean).join(" · ");
      return (
        <td className="pl-td-project">
          <div className="pl-idline">
            <button
              type="button"
              className="pl-project-no-btn"
              onClick={(e) => { e.stopPropagation(); onOverview(); }}
              title={`Open ${r.project_no || "project"} overview`}
            >
              <ProjectNo value={r.project_no} />
            </button>
            <WorkTypeBadge type={r.work_type} />
            {(r.rfq_round ?? 1) > 1 ? <span className="rfq-round-tag" title={`RFQ #${r.rfq_round} received ${(r.round_at || "").replace("T", " ")}`}>RFQ #{r.rfq_round}</span> : null}
            {vessels ? <span className="pl-vessel">{vessels}</span> : null}
          </div>
          <div className="pl-title">
            {r.project_title || <span className="muted">No title</span>}
          </div>
          {r.received_at ? <div className="pl-received">{fmtStageDate(r.received_at)}</div> : null}
        </td>
      );
    }
    case "customer":
      return (
        <td className="pl-td-customer">
          <div className="strong">
            {r.customer ? <CustomerName name={r.customer} /> : "No customer"}
          </div>
          <div className="pl-contact">
            {r.contact_person || <span className="muted">—</span>}
          </div>
        </td>
      );
    case "vendor": {
      // 물어본 곳들을 상태대로 세운다 — 견적을 준 곳은 체크(✓), 아직 기다리는 곳은
      // 회색, 못 준다고 한 곳·끝내 답이 없던 곳은 취소선. 견적을 낸 딜에서 "이 값이
      // 어느 곳 견적으로 만들어졌나"를 딜을 열지 않고 셀 수 있어야 한다.
      const vends = vendorEntriesOf(r);
      return (
        <td className="pl-td-vendor">
          {vends.length ? <VendorName entries={vends} /> : <span className="muted">—</span>}
        </td>
      );
    }
    case "stage":
      return (
        <td className="pl-td-stage">
          {/* 저장일 조회는 내부 단계번호(r.stage) 기준 — Customer 탭에서 바가 7단계로
              재매핑돼도 "이 딜이 마지막으로 움직인 날"은 같아야 한다. */}
          <StageBar
            stage={stage}
            steps={resolveSteps(steps, r.work_type)}
            savedAt={stageDateOf(r, r.stage)}
            lastAt={lastActivityISO(r)}
            row={r}
          />
        </td>
      );
    case "closed":
      // 종결건만 채워지는 칸. 진행 중인 딜에 "—" 를 찍으면 목록의 절반이 대시로 덮인다.
      return (
        <td className="pl-td-closed-cell">
          {r.cancelled && showCloseReason ? (
            <ClosedReasonTag r={r} onEdit={onEditCloseReason} />
          ) : null}
        </td>
      );
    case "amounts": {
      // 발주 전, 받은 견적이 있으면 품목(RFQ 줄) 순서대로 — 품목마다 받은 견적을 그 밑에.
      if (r.item_quotes?.items.length) return <ItemAmounts data={r.item_quotes} />;
      // 두 곳 이상에서 견적을 받은 딜(발주 전)은 곳마다 한 덩이 — 값이 다를 것이 뻔한데
      // 목록이 가장 싼 것 하나로 접어 버리면 얼마 차이인지 보려고 딜을 열어야 한다.
      const lines = r.quote_lines ?? [];
      if (lines.length >= 2) {
        return (
          <td className="pl-td-amounts">
            {lines.map((ln, i) => (
              <div key={i} className="pl-amt-group">
                <div
                  className={`pl-amt-vend${ln.lowest ? " low" : ""}`}
                  title={ln.quote_no ? `${ln.vendor} · quote ${ln.quote_no}` : ln.vendor}
                >
                  <span className="pl-amt-vend-name">{ln.vendor}</span>
                  {/* 딜의 매입·마진으로 잡히는 값이 어느 줄에서 나왔는지 — 가장 싼 곳이다.
                      표시가 없으면 나머지 줄의 마진이 왜 목록 숫자와 다른지 읽히지 않는다. */}
                  {ln.lowest ? (
                    <span className="pl-amt-low" title="Lowest quote — the deal's purchase and margin use this one">
                      lowest
                    </span>
                  ) : null}
                </div>
                <MoneyLines
                  purchase={ln.purchase}
                  sales={ln.sales}
                  margin={ln.margin}
                  pct={ln.margin_pct}
                />
              </div>
            ))}
          </td>
        );
      }
      return (
        <td className="pl-td-amounts">
          <MoneyLines
            purchase={r.purchase_total}
            sales={r.sales_total}
            margin={r.margin_amount}
            pct={r.margin_pct}
          />
        </td>
      );
    }
    case "assignee":
      return <td className="pl-td-pic">{r.assignee || <span className="muted">—</span>}</td>;
    default:
      return <td />;
  }
}

// 모달 크기 상태 — 사용자가 드래그로 지정한 '선호 크기'(원본)를 저장하고, 표시할 땐
// 현재 뷰포트에 맞춰 클램프+가운데 정렬한다. 모바일에서 열려 축소된 값을 그대로 저장하지
// 않으므로, 모바일↔PC 를 오가도 팝업이 좁게 굳지 않는다.
const MODAL_SIZE_KEY = "ktms:proj-modal-size";
function readModalPref(): { w: number; h: number } | null {
  if (typeof window === "undefined") return null;
  try {
    const s = JSON.parse(window.localStorage.getItem(MODAL_SIZE_KEY) || "null");
    const w = Number(s?.w), h = Number(s?.h);
    // 리사이즈 최소값(560×360) 미만은 옛 버그로 모바일에서 축소·저장된 손상값 → 폐기하고
    // 기본(중앙·큰) 레이아웃으로 복귀시킨다.
    if (w >= 560 && h >= 360) return { w, h };
    if (s) window.localStorage.removeItem(MODAL_SIZE_KEY);
  } catch {
    /* ignore malformed */
  }
  return null;
}
function computeModalBox(pref: { w: number; h: number } | null) {
  if (!pref || typeof window === "undefined") return null;
  const w = Math.min(pref.w, window.innerWidth - 24);
  const h = Math.min(pref.h, window.innerHeight - 24);
  return { w, h, left: Math.max(12, (window.innerWidth - w) / 2), top: Math.max(12, (window.innerHeight - h) / 2) };
}

/** 통합 파이프라인 상세 모달 — 테이블 행 클릭 시 전 구간 문서 체인을 팝업으로 보여준다.
 *  헤더: RFQ No. · 업무 타입 · 고객사 · 선박 · 프로젝트 제목 + 닫기
 *  본문: 핵심 메타 + 6구간 문서 체인 + 12단계 완료 일시 + RFQ/P·O 작업 바로가기 */
export function PipelineModal({
  r,
  steps,
  customers,
  vessels,
  onChanged,
  onClose,
  onNavigate,
  jump,
  isNew,
  initialStage = null,
  initialVrfqId = null,
  initialApPoId = null,
  initialClaim = false,
  initialOrderId = null,
  initialView = "work",
}: {
  r: PipelineRow;
  steps: string[];
  customers: CustomerOption[];
  vessels: SettingsVessel[];
  onChanged: () => void | Promise<unknown>;
  onClose: () => void;
  // 인접 프로젝트로 전환(-1=이전, +1=다음). 부모가 "현재 보이는 목록 순서"로 이웃을 계산해
  // selectedId 를 바꾼다. 주면 ←/→ 방향키와 헤더의 ‹ › 버튼이 활성화된다. 신규 등록 모드엔 없다.
  onNavigate?: (dir: -1 | 1) => void;
  /** 머리의 ▾ — 번호·제목으로 다른 딜에 바로 건너간다. */
  jump?: { listed: PipelineRow[]; all: PipelineRow[]; onPick: (rfqId: number) => void };
  // isNew: 신규 RFQ 등록 모드 — 저장된 프로젝트가 없으므로 좌측/딜 액션은 안내로 대체하고
  // 우측 상세 자리에 신규 RFQ 기본정보 입력 폼(NewRfqForm)을 넣는다.
  isNew?: boolean;
  // 딥링크로 열 때 진입할 단계(1~11). null 이면 프로젝트의 현재 단계로 연다.
  initialStage?: number | null;
  // 딥링크로 2단계 진입 시 초점 벤더 RFQ id(그 벤더 상세를 바로 선택).
  initialVrfqId?: number | null;
  // 딥링크로 9단계 진입 시 초점 벤더 P/O id(AP 탭 + 그 P/O 의 청구서를 바로 연다).
  initialApPoId?: number | null;
  // 딥링크로 10단계 진입 시 클레임 탭으로 열지 여부(클레임 대장에서 눌러 온 경우).
  initialClaim?: boolean;
  // 딥링크가 가리키는 고객 P/O(오더) id — 6단계 이후 화면이 이 오더 기준으로 열린다.
  initialOrderId?: number | null;
  initialView?: "work" | "overview";
}) {
  const isNewProject = !!isNew;
  const backdropMouseDown = useRef(false);
  // 신규 등록 모드에서 폼이 들고 있는 업무타입 — 저장 전이라도 모달 테마(파랑/초록)를
  // 선택한 업무타입에 맞추려고 NewRfqForm 에서 끌어올린다.
  const [newWorkType, setNewWorkType] = useState("부품공급");
  // 딜 종결(취소/실주) 토글 — 종결 시 보드 Cancelled 존으로, 재활성 시 진행 컬럼으로 복귀.
  const [cancelBusy, setCancelBusy] = useState(false);
  // 종결 사유 고르기·고치기 모달(CloseReasonDialog), 재활성 일시 모달(ReactivateDialog).
  // 둘 다 사건 일시를 받아 활동기록에 그 시각으로 남긴다.
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reactivateOpen, setReactivateOpen] = useState(false);
  function toggleCancelled() {
    if (isNewProject || cancelBusy) return;
    if (!r.cancelled) setReasonOpen(true);
    else setReactivateOpen(true);
  }
  // 담당자(PIC) 재지정 — 우측 상단 PIC 칩에서 어느 단계에서도 변경
  // (admin·Manager — 남의 딜도 고칠 수 있는 역할만, 인수인계용).
  const canEditPic = !isNewProject && canEditAnyDeal() && can("rfq", "edit");
  const [picUsers, setPicUsers] = useState<{ id: number; username: string }[]>([]);
  const [picBusy, setPicBusy] = useState(false);
  useEffect(() => {
    if (!canEditPic) return;
    let alive = true;
    fetchAssignableUsers()
      .then((u) => { if (alive) setPicUsers(u); })
      .catch(() => { if (alive) setPicUsers([]); });
    return () => { alive = false; };
  }, [canEditPic]);
  async function reassignPic(id: number) {
    if (picBusy || id === (r.assignee_id || 0)) return;
    setPicBusy(true);
    try {
      await updateRfq(r.rfq_id, { assignee_id: id });
      await onChanged();
    } finally {
      setPicBusy(false);
    }
  }
  // 좌측 정보 패널에 표시할 항목 선택(체크박스 메뉴). localStorage 로 유지.
  const [infoFields, setInfoFields] = useState<string[]>(() => {
    if (typeof window === "undefined") return DEFAULT_INFO_FIELDS;
    try {
      const arr = JSON.parse(window.localStorage.getItem("ktms:proj-info-fields") || "null");
      if (!Array.isArray(arr) || !arr.length) return DEFAULT_INFO_FIELDS;
      // 신규 도입 필드는 저장된 목록에 없으므로, 기존 사용자에게도 1회만 덧붙인다.
      // (이후 사용자가 지우면 그 의사를 존중 — 마커로 재추가를 막는다.)
      if (window.localStorage.getItem("ktms:proj-info-fields-mig1") !== "1") {
        window.localStorage.setItem("ktms:proj-info-fields-mig1", "1");
        const add = ["sales_amount", "purchase_amount", "margin"].filter((k) => !arr.includes(k));
        return add.length ? [...arr, ...add] : arr;
      }
      return arr;
    } catch {
      return DEFAULT_INFO_FIELDS;
    }
  });
  const [fieldsMenuOpen, setFieldsMenuOpen] = useState(false);
  const fieldsMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (typeof window !== "undefined")
      window.localStorage.setItem("ktms:proj-info-fields", JSON.stringify(infoFields));
  }, [infoFields]);
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (fieldsMenuRef.current && !fieldsMenuRef.current.contains(e.target as Node))
        setFieldsMenuOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);
  function toggleInfoField(key: string) {
    setInfoFields((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }
  // 단계 상세 표시: 단계별 그룹(stages, 편집 가능) / 시간순 여정(timeline, 읽기전용)
  const [selectedStage, setSelectedStage] = useState<StageTabKey>(
    Math.min(Math.max(initialStage || r.stage || 1, 1), INTERNAL_STAGE_COUNT)
  );
  // 2단계 진입 시 선택할 벤더 RFQ id — 개요의 특정 "RFQ Sent" 로그(또는 딥링크)에서 지정.
  const [focusVrfqId, setFocusVrfqId] = useState<number | null>(initialVrfqId ?? null);
  // 9단계 진입 시 선택할 벤더 P/O id — 지급대장(Payables)에서 청구서 번호를 눌러 온 경우.
  const [focusApPoId, setFocusApPoId] = useState<number | null>(initialApPoId ?? null);
  // 클레임 대장에서 눌러 온 경우 — 10단계를 클레임 탭으로 연다(그 뒤엔 사용자의 선택이 우선).
  const [focusClaim, setFocusClaim] = useState(initialClaim);
  // 딥링크가 가리키는 고객 P/O — 프로젝트에 오더가 여럿이면 이 오더를 골라 연다.
  const [focusOrderId, setFocusOrderId] = useState<number | null>(initialOrderId ?? null);
  // 팝업 안 화면 전환: 단계 작업(work) ↔ 프로젝트 개요(overview).
  // 기억하지 않고 늘 work 로 연다 — 팝업을 여는 목적은 대개 단계를 진행시키는 것이라,
  // overview 로 굳어 있으면 작업하려던 사람이 매번 한 번 더 눌러야 한다.
  // 오래 읽는 용도는 페이지(/project/<id>)가 맡는다.
  const [modalView, setModalView] = useState<"work" | "overview">(initialView);

  /** 단계 화면 표시 모드(읽기/편집).
   *  디폴트는 "저장한 적 있나" 기준 — 한 번이라도 저장한 단계(스트립 카드에 일시가 찍히는 단계)와
   *  이미 지나온 단계는 읽기로 연다(무엇을 입력했는지 확인하러 열기 때문). 아직 빈 단계만
   *  편집으로 연다(채우러 열기 때문). 사용자가 바꾸면 그 단계에선 그 선택을 따른다. */
  // 단계별 저장 흔적을 11자리 문자열("11000…")로 굳혀 둔다 — 목록이 갱신돼 r 이 새 객체로 와도
  // 내용이 같으면 defaultViewMode 의 정체성이 유지돼, 편집 중인 사람이 읽기모드로 밀려나지 않는다.
  const savedStages = Array.from({ length: 11 }, (_, i) => (stageDateOf(r, i + 1) ? "1" : "0")).join("");
  const defaultViewMode = useCallback(
    (no: number): ViewMode => (no < (r.stage || 1) || savedStages[no - 1] === "1" ? "read" : "edit"),
    [r.stage, savedStages]
  );
  const [stageMode, setStageMode] = useState<ViewMode>(() => defaultViewMode(initialStage || r.stage || 1));
  // 읽기 화면을 텍스트로 복사할 때의 원본 — 값이 <input> 안이라 마우스 선택으로는 안 잡힌다.
  const stagePaneRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  // 단계 머리 "⋯" 메뉴(Copy·Print) 열림.
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [moreOpen]);
  // 거래 상대 줄은 단계 본문을 내리면 접는다 — 맨 위로 돌아오면 다시 편다. 접고 펴는
  // 문턱을 벌려 둔다(60↓/2↑): 줄이 접히면 본문 창이 그만큼 길어져 스크롤 위치가 당겨지는데,
  // 문턱이 하나면 그 당김으로 다시 펴지고 또 접히며 떨린다.
  const [partiesHidden, setPartiesHidden] = useState(false);
  useEffect(() => {
    const el = stagePaneRef.current;
    if (!el) return;
    const onScroll = () => {
      const y = el.scrollTop;
      setPartiesHidden((h) => (h ? y > 2 : y > 60));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  });
  const copyStageText = useCallback(async () => {
    const text = stagePaneText(stagePaneRef.current);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* 클립보드 권한이 없으면 조용히 넘어간다 — 인쇄로도 같은 내용을 낼 수 있다. */
    }
  }, []);
  // 단계(또는 프로젝트)를 옮기면 그 단계의 디폴트로 되돌린다 — 한 단계에서 편집을 켰다고
  // 나머지 열 단계까지 편집으로 열리면 "확인하러 들어간다"는 읽기모드의 취지가 사라진다.
  useEffect(() => {
    setStageMode(defaultViewMode(selectedStage));
  }, [selectedStage, r.rfq_id, defaultViewMode]);
  /** 개요의 단계 줄·문서번호 클릭 → 그 단계의 작업 화면으로. 개요에서 짚은 곳을 바로 편집.
   *  vrfqId 를 주면(2단계 RFQ Sent 로그) 그 벤더 RFQ 를, orderId 를 주면(Items 묶음의
   *  P/O·C/I 번호) 그 선박의 고객 P/O 를 선택해 연다. */
  const openStageFromOverview = useCallback((no: number, vrfqId?: number, orderId?: number) => {
    setSelectedStage(Math.min(Math.max(no, 1), INTERNAL_STAGE_COUNT));
    setFocusVrfqId(vrfqId ?? null);
    setFocusApPoId(null);
    setFocusClaim(false);
    setFocusOrderId(orderId ?? null);
    setModalView("work");
  }, []);

  // 인접 프로젝트 전환 — 부모가 같은 모달을 다른 r 로 다시 그린다(리마운트 안 함).
  // 프로젝트가 바뀌면 그 프로젝트의 현재 단계로 맞춘다. 보던 뷰(작업/개요)는 그대로 둬서
  // 개요를 훑던 사람은 계속 개요로, 작업하던 사람은 계속 작업으로 이웃을 넘긴다.
  const prevRfqId = useRef(r.rfq_id);
  useEffect(() => {
    if (prevRfqId.current === r.rfq_id) return;
    prevRfqId.current = r.rfq_id;
    setSelectedStage(Math.min(Math.max(r.stage || 1, 1), INTERNAL_STAGE_COUNT));
    setFocusVrfqId(null);
    setFocusApPoId(null);
    setFocusClaim(false);
    setFocusOrderId(null);
  }, [r.rfq_id, r.stage]);

  // ←/→ 방향키로 이웃 프로젝트 전환. 입력 중(텍스트칸·선택·메모)엔 커서 이동이 우선이라
  // 가로채지 않는다. Close deal 사유 모달이 열려 있을 때도 비활성(그 안에서 조작 중).
  useEffect(() => {
    if (!onNavigate || isNewProject) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (reasonOpen) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      e.preventDefault();
      onNavigate?.(e.key === "ArrowLeft" ? -1 : 1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNavigate, isNewProject, reasonOpen]);

  /** E = 편집, R·Esc = 읽기. 읽기모드는 입력란이 전부 잠겨 있어 손이 마우스로 갈 일이 없다 —
   *  훑다가 고칠 곳을 찾았을 때 키 하나로 넘어가는 게 이 화면의 실제 동선이다.
   *  입력 중일 땐 가로채지 않는다(Esc 는 콤보박스 닫기 등 그 칸의 몫). */
  useEffect(() => {
    if (isNewProject) return;
    function onKey(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (reasonOpen) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "e") setStageMode("edit");
      else if (k === "r" || e.key === "Escape") setStageMode("read");
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isNewProject, reasonOpen]);

  const rSteps = resolveSteps(steps, r.work_type || "부품공급");
  /** Shift+←/→ = 단계 이동(맨 ←/→ 는 이웃 프로젝트 전환이 쓴다), Ctrl+S = 이 단계 저장.
   *  Ctrl+S 는 입력 중에도 받는다 — 칸에 커서를 둔 채 저장하는 것이 실제 동선이다.
   *  저장은 단계 창 바닥 저장 줄의 주 단추(.form-actions .btn.primary)를 대신 눌러 준다 —
   *  단계마다 저장 동작이 달라도 화면에 보이는 그 단추가 곧 "이 단계의 저장"이다. */
  useEffect(() => {
    if (isNewProject) return;
    function onKey(e: KeyboardEvent) {
      if (reasonOpen) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (stageMode !== "edit") return;
        const pane = stagePaneRef.current;
        const btn = Array.from(pane?.querySelectorAll<HTMLButtonElement>(".form-actions .btn.primary") ?? [])
          .find((b) => !b.disabled && b.offsetParent !== null);
        btn?.click();
        return;
      }
      if (!e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      setSelectedStage((st) =>
        e.key === "ArrowLeft" ? Math.max(st - 1, 1) : Math.min(st + 1, rSteps.length));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isNewProject, reasonOpen, stageMode, rSteps.length]);

  /** 단계별 스크롤 위치 기억 — 3단계 비교표 중간을 보다가 1단계를 확인하고 돌아오면
   *  다시 맨 위부터 내려가야 했다. 프로젝트·단계별로 마지막 위치를 적어 두고 돌아오면 되돌린다.
   *  단계 내용은 늦게(데이터를 받은 뒤) 그려지므로 높이가 찰 때까지 잠깐 다시 시도한다. */
  const scrollMemo = useRef(new Map<string, number>());
  const scrollKey = `${r.rfq_id}:${selectedStage}`;
  const scrollKeyRef = useRef(scrollKey);
  useEffect(() => {
    const el = stagePaneRef.current;
    if (!el) return;
    scrollKeyRef.current = scrollKey;
    const want = scrollMemo.current.get(scrollKey) ?? 0;
    let tries = 0;
    let timer = 0;
    const restore = () => {
      if (scrollKeyRef.current !== scrollKey) return;
      if (el.scrollHeight - el.clientHeight >= want || tries >= 15) {
        el.scrollTop = want;
        return;
      }
      tries += 1;
      timer = window.setTimeout(restore, 100);
    };
    restore();
    const onScroll = () => {
      if (scrollKeyRef.current === scrollKey) scrollMemo.current.set(scrollKey, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
    };
  }, [scrollKey]);
  // 모바일 전용: 프로젝트 정보/단계 상세를 동시에 띄우면 좁아, 탭으로 하나씩 전환.
  // (데스크톱은 좌우 2단으로 함께 보이므로 이 값은 CSS 상 무시된다.)
  const [mobilePane, setMobilePane] = useState<"info" | "stage">("stage");
  // 상단 단계 스트립 — 모바일에선 가로 스크롤. 선택 단계를 화면 중앙으로 자동 스크롤한다.
  const stageStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stageStripRef.current;
    if (!strip) return;
    const btn = strip.querySelector<HTMLElement>(`[data-stage="${selectedStage}"]`);
    // 실제로 넘칠 때(모바일 가로 스크롤)만 중앙 정렬 이동 — 데스크톱은 no-op.
    if (btn && strip.scrollWidth > strip.clientWidth + 4) {
      const sr = strip.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const target = strip.scrollLeft + (br.left - sr.left) - (strip.clientWidth - br.width) / 2;
      strip.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
    }
  }, [selectedStage]);
  // 좌측 기본정보 패널: 구분선 드래그로 폭 조절 + 토글 버튼으로 숨김. localStorage 로 유지.
  const layoutRef = useRef<HTMLDivElement>(null);
  const [infoWidth, setInfoWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 300;
    const v = Number(window.localStorage.getItem("ktms:proj-info-w"));
    return v >= 200 && v <= 620 ? v : 300;
  });
  const [infoCollapsed, setInfoCollapsed] = useState<boolean>(
    () => typeof window !== "undefined" && window.localStorage.getItem("ktms:proj-info-collapsed") === "1"
  );
  // 상단 단계 스트립: 토글로 납작한(번호+작은 제목) 바로 접기. localStorage 로 유지.
  const [stagesCollapsed, setStagesCollapsed] = useState<boolean>(
    () => typeof window !== "undefined" && window.localStorage.getItem("ktms:proj-stages-collapsed") === "1"
  );
  useEffect(() => {
    if (typeof window !== "undefined") window.localStorage.setItem("ktms:proj-info-w", String(infoWidth));
  }, [infoWidth]);
  useEffect(() => {
    if (typeof window !== "undefined")
      window.localStorage.setItem("ktms:proj-info-collapsed", infoCollapsed ? "1" : "0");
  }, [infoCollapsed]);
  useEffect(() => {
    if (typeof window !== "undefined")
      window.localStorage.setItem("ktms:proj-stages-collapsed", stagesCollapsed ? "1" : "0");
  }, [stagesCollapsed]);

  function startInfoDrag(e: React.MouseEvent) {
    if (infoCollapsed) return;
    e.preventDefault();
    document.body.style.userSelect = "none";
    const onMove = (ev: MouseEvent) => {
      const rect = layoutRef.current?.getBoundingClientRect();
      if (!rect) return;
      setInfoWidth(Math.max(200, Math.min(620, ev.clientX - rect.left)));
    };
    const onUp = () => {
      document.body.style.userSelect = "";
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  // 모달 크기 조절: 테두리/모서리를 잡고 드래그(8방향). 크기는 localStorage 로 기억하고
  // 열 때마다 그 크기로 화면 중앙에 배치한다. 미조절 상태(null)면 CSS 기본(중앙 정렬).
  const modalRef = useRef<HTMLDivElement>(null);
  // 사용자가 드래그로 확정한 '선호 크기'(원본) — 저장/복원의 기준. 표시 박스는 여기서 파생.
  const prefSizeRef = useRef<{ w: number; h: number } | null>(readModalPref());
  const [modalBox, setModalBox] = useState<{ left: number; top: number; w: number; h: number } | null>(
    () => computeModalBox(prefSizeRef.current)
  );
  // 뷰포트 크기 변경(모바일↔PC 전환, 브라우저 리사이즈) 시 선호 크기에서 다시 계산해
  // 항상 화면에 맞게 클램프+중앙 정렬한다. (축소된 값을 저장하지 않으므로 원래 크기로 복귀)
  useEffect(() => {
    function onResize() {
      setModalBox(computeModalBox(prefSizeRef.current));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  function startResize(dir: string, e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const el = modalRef.current;
    if (!el) return;
    const r0 = el.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, left: r0.left, top: r0.top, w: r0.width, h: r0.height };
    const MINW = 560;
    const MINH = 360;
    const maxW = window.innerWidth - 16;
    const maxH = window.innerHeight - 16;
    const cursor = getComputedStyle(e.currentTarget as Element).cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = cursor;
    let lastSize = { w: start.w, h: start.h };
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      let { left, top, w, h } = start;
      if (dir.includes("e")) w = start.w + dx;
      if (dir.includes("s")) h = start.h + dy;
      if (dir.includes("w")) { w = start.w - dx; left = start.left + dx; }
      if (dir.includes("n")) { h = start.h - dy; top = start.top + dy; }
      if (w < MINW) { if (dir.includes("w")) left = start.left + (start.w - MINW); w = MINW; }
      if (h < MINH) { if (dir.includes("n")) top = start.top + (start.h - MINH); h = MINH; }
      w = Math.min(w, maxW);
      h = Math.min(h, maxH);
      // 최소 120px 는 화면 안에 남겨 완전히 사라지지 않게 한다.
      left = Math.min(Math.max(left, 120 - w), window.innerWidth - 120);
      top = Math.min(Math.max(top, 8), window.innerHeight - 60);
      lastSize = { w, h };
      setModalBox({ left, top, w, h });
    };
    const onUp = () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      // 드래그로 확정된 '실제' 크기만 선호 크기로 저장(뷰포트에 맞춰 축소된 값은 저장하지 않음).
      prefSizeRef.current = { w: Math.round(lastSize.w), h: Math.round(lastSize.h) };
      try {
        window.localStorage.setItem(MODAL_SIZE_KEY, JSON.stringify(prefSizeRef.current));
      } catch {
        /* ignore quota/serialization errors */
      }
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
  }
  // 헤더를 잡고 드래그해 팝업 위치를 옮긴다(크기 유지). 버튼·선택 등 조작 요소 위에선 시작 안 함.
  // .pl-selectable(프로젝트 번호·제목·선박명) 위에서도 시작하지 않는다 — 드래그를 걸면
  // preventDefault 가 블록지정을 막아 제목을 복사할 수 없다. 제목 옆 빈 자리는 그대로 손잡이.
  function startDrag(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, .pl-selectable")) return;
    e.preventDefault();
    const el = modalRef.current;
    if (!el) return;
    const r0 = el.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, left: r0.left, top: r0.top, w: r0.width, h: r0.height };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      const left = Math.min(Math.max(start.left + dx, 120 - start.w), window.innerWidth - 120);
      const top = Math.min(Math.max(start.top + dy, 8), window.innerHeight - 60);
      setModalBox({ left, top, w: start.w, h: start.h });
    };
    const onUp = () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
  }
  const RESIZE_DIRS = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;

  // 프로젝트 정보 편집·삭제는 우측 1단계(RFQ Received) 패널에서 처리한다.
  // 좌측 패널은 읽기전용 요약(+ 표시 항목 선택)만 담당한다.

  const isService = (isNewProject ? newWorkType : r.work_type || "부품공급") === "서비스";
  const chain = buildStageChain(r, rSteps);
  // Prev·Next 는 한 덩이 — 좁은 화면에서 줄이 바뀌어도 둘이 갈라지지 않게.
  // 넓은 화면은 단계 머리, 좁은 화면은 고정되는 전환 탭 줄에 놓인다.
  const stageMove = (
    <span className="stage-pane-move">
      <button
        type="button"
        className="stage-pane-prev"
        onClick={() => setSelectedStage((s) => Math.max(s - 1, 1))}
        disabled={selectedStage <= 1}
        aria-label="Previous stage"
        title={selectedStage > 1 ? `Prev: ${selectedStage - 1}. ${rSteps[selectedStage - 2] ?? ""}` : undefined}
      >
        <span aria-hidden>← </span><span className="spm-word">Prev</span>
      </button>
      <button
        type="button"
        className="stage-pane-next"
        onClick={() => setSelectedStage((s) => Math.min(s + 1, rSteps.length))}
        disabled={selectedStage >= rSteps.length}
        aria-label="Next stage"
        title={selectedStage < rSteps.length ? `Next: ${selectedStage + 1}. ${rSteps[selectedStage] ?? ""}` : undefined}
      >
        <span className="spm-word">Next</span><span aria-hidden> →</span>
      </button>
    </span>
  );

  function onBackdropMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    // 오버레이 스크롤바를 잡은 것은 배경 클릭이 아니다 — 끌어서 화면을 내릴 수 있게 둔다.
    backdropMouseDown.current =
      e.target === e.currentTarget && !isOnScrollbar(e.currentTarget, e.clientX, e.clientY);
  }

  function onBackdropClick(e: React.MouseEvent<HTMLDivElement>) {
    if (backdropMouseDown.current && e.target === e.currentTarget) {
      onClose();
    }
    backdropMouseDown.current = false;
  }

  function areaForStage(no: number): WorkspaceArea {
    if (no <= 4) return "rfq";
    if (no <= 6) return "po";
    if (no <= 8) return "documents";
    // 9·10단계는 업무유형·거래유형과 무관하게 AR/AP 화면으로 통일한다.
    // (수출·부품 딜의 홈택스 xlsx 편집기는 9단계 AR/AP 옆 Tax Invoice Data 탭으로 이동)
    return "ar";
  }

  return (
    <div
      className={`pl-modal-backdrop${isService ? " service" : ""}`}
      onMouseDown={onBackdropMouseDown}
      onClick={onBackdropClick}
      role="presentation"
    >
      <div
        ref={modalRef}
        className={`pl-modal pl-modal--resizable${isService ? " service" : ""}`}
        style={
          modalBox
            ? {
                position: "fixed",
                left: modalBox.left,
                top: modalBox.top,
                width: modalBox.w,
                height: modalBox.h,
                maxWidth: "none",
                maxHeight: "none",
                margin: 0,
              }
            : undefined
        }
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {RESIZE_DIRS.map((d) => (
          <span
            key={d}
            className={`pl-resize-h ${d}`}
            onPointerDown={(e) => startResize(d, e)}
            aria-hidden
          />
        ))}
        <div className="pl-modal-head pl-modal-head--drag" onPointerDown={startDrag}>
          {/* 인접 프로젝트 전환 — 헤더 맨 앞의 ‹ › (방향키와 같은 동작). 목록 순서대로 앞뒤 딜. */}
          {!isNewProject && onNavigate ? (
            <span className="pl-modal-nav" role="group" aria-label="Adjacent projects">
              <button
                type="button"
                className="pl-nav-btn"
                onClick={() => onNavigate(-1)}
                title="Previous project (←)"
                aria-label="Previous project"
              >
                ‹
              </button>
              <button
                type="button"
                className="pl-nav-btn"
                onClick={() => onNavigate(1)}
                title="Next project (→)"
                aria-label="Next project"
              >
                ›
              </button>
              {jump ? (
                <ProjectJumpMenu listed={jump.listed} all={jump.all} currentId={r.rfq_id} onPick={jump.onPick} />
              ) : null}
            </span>
          ) : null}
          {isNewProject ? (
            <span className="intl-title">
              <b>New Customer RFQ</b>
              <span className="pl-proj-name">Register a new project</span>
            </span>
          ) : (
            <span className="intl-title">
              {/* pl-selectable: 드래그 손잡이에서 빼 블록지정·복사가 되게 한다(번호·제목·선박명). */}
              <b className="pl-selectable"><ProjectNo value={r.project_no} /></b>
              <WorkTypeBadge type={r.work_type} />
              {(r.rfq_round ?? 1) > 1 ? (
                <span className="rfq-round-tag" title={`The customer sent the RFQ again — RFQ #${r.rfq_round} received ${(r.round_at || "").replace("T", " ")}`}>RFQ #{r.rfq_round}</span>
              ) : null}
              {r.project_title ? <span className="pl-proj-name pl-selectable">{r.project_title}</span> : null}
              {r.vessels || r.vessel ? (
                <span className="pl-proj-vessel pl-selectable">
                  · {(r.vessels || r.vessel).split("\n").filter(Boolean).join(" · ")}
                </span>
              ) : null}
            </span>
          )}
          <span className="pl-head-right">
            {/* 작업 ↔ 개요 전환 — 같은 프로젝트를 "이번 단계 작업"과 "상황 전체"로 오간다.
                예전엔 여기서 /project/<id> 로 페이지를 통째로 떠났는데, 돌아오면 열어 둔
                단계와 스크롤을 잃었다. 공유·인쇄가 필요한 사람은 개요 뷰의 ↗ 로 나간다. */}
            {!isNewProject ? (
              <span className="pl-modal-viewtoggle" role="tablist" aria-label="Modal view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={modalView === "work"}
                  className={modalView === "work" ? "on" : ""}
                  onClick={() => setModalView("work")}
                  title="Work the stages of this project"
                >
                  ✎ Work
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={modalView === "overview"}
                  className={modalView === "overview" ? "on" : ""}
                  onClick={() => setModalView("overview")}
                  title="Read the whole project at a glance"
                >
                  ▤ Overview
                </button>
              </span>
            ) : null}
            {/* 공유 드라이브의 이 프로젝트 폴더 — 열기, 없으면 만들기. */}
            {!isNewProject ? <DriveFolderChip rfqId={r.rfq_id} /> : null}
            <span className={`pl-pic-chip${canEditPic ? " editable" : ""}`}>
              <span className="pl-pic-label">PIC</span>
              {canEditPic ? (
                <select
                  className="pl-pic-select"
                  value={r.assignee_id || 0}
                  disabled={picBusy}
                  onChange={(e) => reassignPic(Number(e.target.value))}
                  title="Reassign PIC (admin only)"
                >
                  <option value={0}>Unassigned</option>
                  {picUsers.map((u) => (
                    <option key={u.id} value={u.id}>{u.username}</option>
                  ))}
                  {/* 현재 담당자가 후보 목록에 없으면(비활성 등) 유지되도록 fallback 옵션 */}
                  {r.assignee_id && !picUsers.some((u) => u.id === r.assignee_id) ? (
                    <option value={r.assignee_id}>{r.assignee || `User #${r.assignee_id}`}</option>
                  ) : null}
                </select>
              ) : (
                r.assignee || "—"
              )}
            </span>
            {!isNewProject && r.cancelled ? (() => {
              // 'Other' 는 노트가 사유 자체. 그 외 사유는 라벨 뒤에 노트(있으면)를 붙인다.
              const label = closeReasonLabel(r.close_reason);
              const note = (r.close_reason_note || "").trim();
              const text = r.close_reason
                ? (r.close_reason === "other" ? note || label : note ? `${label} — ${note}` : label)
                : "No reason recorded";
              // 누르면 사유를 고친다 — 잘못 고른 갈래를 되돌리려고 딜을 되살렸다 다시
              // 닫으면 종결일시가 오늘로 바뀌어 "언제 놓친 건"인지가 사라진다.
              return (
                <button
                  type="button"
                  className="pl-close-reason"
                  title={`${text}${r.closed_at ? ` · closed ${r.closed_at.replace("T", " ")}` : ""} · click to edit`}
                  onClick={() => setReasonOpen(true)}
                  disabled={cancelBusy}
                >
                  ⊘ {text}
                  {r.closed_at ? ` · ${r.closed_at.slice(2, 16).replace("T", " ")}` : ""}{" "}
                  <span className="pl-close-reason-pen">✎</span>
                </button>
              );
            })() : null}
            {!isNewProject ? (
              <button
                type="button"
                className={`pl-modal-cancel${r.cancelled ? " reactivate" : ""}`}
                onClick={toggleCancelled}
                disabled={cancelBusy}
                title={r.cancelled ? "Reactivate this project" : "Mark this deal as closed"}
              >
                {cancelBusy ? "…" : r.cancelled ? "↺ Reactivate" : "⊘ Close deal"}
              </button>
            ) : null}
            <button
              type="button"
              className="pl-modal-close"
              onClick={onClose}
              aria-label="Close"
            >
              ×
            </button>
          </span>
        </div>

        {/* 종결 사유 — 닫을 때 고르고, 닫힌 뒤에도 머리의 배지를 눌러 고친다. */}
        {reasonOpen && !isNewProject ? (
          <CloseReasonDialog
            rfqId={r.rfq_id}
            mode={r.cancelled ? "edit" : "close"}
            initialCode={r.cancelled ? r.close_reason : ""}
            initialNote={r.cancelled ? r.close_reason_note : ""}
            initialAt={r.cancelled ? r.closed_at : ""}
            onSaved={onChanged}
            onClose={() => setReasonOpen(false)}
          />
        ) : null}
        {reactivateOpen && !isNewProject ? (
          <ReactivateDialog
            rfqId={r.rfq_id}
            closedAt={r.closed_at}
            onSaved={onChanged}
            onClose={() => setReactivateOpen(false)}
          />
        ) : null}

        {/* 개요 뷰 — 팝업 안에서 프로젝트 전체를 읽는다. 단계 스트립과 좌우 2단 작업
            패널을 대신한다(개요가 같은 단계 타임라인을 더 자세히 갖고 있어 스트립이
            겹친다). pl-modal-body 는 overflow:hidden 이라 스크롤 컨테이너를 따로 둔다. */}
        {modalView === "overview" && !isNewProject ? (
          <div className="pl-modal-ov">
            <ProjectOverviewScreen
              rfqId={r.rfq_id}
              embedded
              onOpenStage={openStageFromOverview}
              onActivityChanged={onChanged}
            />
            {/* 인쇄·공유는 URL 이 필요한 일이라 페이지 개요로 보낸다. 팝업 안에서
                window.print() 를 부르면 백드롭과 뒤 화면까지 같이 인쇄된다. */}
          </div>
        ) : null}

        {/* 단계 스트립 — 진행상태(완료 음영/현재)와 탐색(선택)을 통합하고, 각 단계의
            주요 결과물(번호·Vendor·금액 등)과 완료 일시를 카드에 함께 노출한다.
            우측 토글로 납작한(번호+작은 제목) 바로 접어 세로 공간을 아낀다. */}
        {/* 거래 상대(고객·벤더·거래구분) — 개요 머리의 그 줄을 작업 화면에도 고정해 둔다. */}
        {modalView === "work" && !isNewProject ? (
          <div className={`deal-parties-wrap${partiesHidden ? " hidden" : ""}`}>
            <DealPartiesLine row={r} />
          </div>
        ) : null}
        {modalView === "work" ? (
        <div className={`project-stage-tabs-row${stagesCollapsed ? " collapsed" : ""}`}>
          {/* 폰 전용 요약 스트립 — 카드 10장 대신 중분류 5묶음 + 칸 10개. 단계명은 바로 아래 전환 탭에 있다. */}
          <div className="stage-mini" role="tablist" aria-label="Project stages">
            <div className="stage-mini-groups">
              {STAGE_PHASES.map((p, pi) => {
                const from = STAGE_PHASES.slice(0, pi).reduce((s, x) => s + x.count, 0) + 1;
                const cells = chain.filter((c) => c.no >= from && c.no < from + p.count);
                return (
                  <div key={p.label} className={`stage-mini-group${phaseIndexOfStage(selectedStage) === pi ? " on" : ""}`}>
                    <span className="stage-mini-phase">{p.label}</span>
                    <div className="stage-mini-cells">
                      {cells.map((c) => {
                        const no = c.no;
                        const done = no <= r.stage || !!r.stage_done?.includes(no);
                        const sp = (no === 9 || no === 10) && !c.skip ? r.money_split?.[no === 9 ? "9" : "10"] : undefined;
                        const half = !!sp && !done && (sp.ar || sp.ap);
                        const cls = [
                          "stage-mini-cell",
                          done ? "done" : "",
                          half ? "half" : "",
                          c.skip ? "skip" : "",
                          selectedStage === no ? "on" : "",
                        ].filter(Boolean).join(" ");
                        return (
                          <button
                            key={no}
                            type="button"
                            className={cls}
                            aria-pressed={selectedStage === no}
                            aria-label={`${no}. ${c.label}`}
                            title={c.label}
                            onClick={() => setSelectedStage(no)}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {/* 단계 이동 ‹ › — 단계 머리의 Prev/Next 를 스트립 양 끝으로 옮겼다(같은 일을 두 곳에서 하지 않게). */}
          <button
            type="button"
            className="stage-strip-move"
            onClick={() => setSelectedStage((s) => Math.max(s - 1, 1))}
            disabled={selectedStage <= 1}
            aria-label="Previous stage"
            title={selectedStage > 1 ? `Prev: ${selectedStage - 1}. ${rSteps[selectedStage - 2] ?? ""} (Shift+←)` : undefined}
          >
            ‹
          </button>
          <div className="project-stage-tabs" role="tablist" aria-label="Project stages" ref={stageStripRef}>
          {chain.map((c) => {
            const no = c.no;
            const isDoneStage = no <= r.stage || !!r.stage_done?.includes(no);
            // 9·10 은 AR·AP 둘 다 끝나야 완료 — 한쪽만 끝났으면 그쪽 절반(위=AR, 아래=AP)을
            // 채우고 AR/AP 칩으로 어느 쪽인지 밝힌다.
            const sp = (no === 9 || no === 10) && !c.skip ? r.money_split?.[no === 9 ? "9" : "10"] : undefined;
            const half = sp && !isDoneStage && (sp.ar || sp.ap) ? (sp.ar ? "half-ar" : "half-ap") : "";
            const cls = [
              selectedStage === no ? "on" : "",
              isDoneStage ? "done" : "",
              half ? `half ${half}` : "",
              no === r.stage ? "current" : "",
              c.skip ? "skip" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={no}
                type="button"
                data-stage={no}
                className={cls}
                aria-pressed={selectedStage === no}
                onClick={() => setSelectedStage(no)}
                title={[c.value ? `${c.label} — ${c.value}` : c.label,
                        no === 7 && r.freight_todo ? `Freight: ${r.freight_todo} (Freight tab)` : ""].filter(Boolean).join("\n")}
              >
                <span className="st-head">
                  <span className="st-no">{no}</span>
                  <b className="st-label">{c.label}</b>
                </span>
                {half && sp ? (
                  <span className="st-split" aria-label={`Receivable ${sp.ar ? "done" : "open"}, payable ${sp.ap ? "done" : "open"}`}>
                    <i className={sp.ar ? "ok" : ""} title={sp.ar ? "Customer side (AR) done" : "Customer side (AR) not done yet"}>AR {sp.ar ? "✓" : "·"}</i>
                    <i className={sp.ap ? "ok" : ""} title={sp.ap ? "Vendor side (AP) done" : "Vendor side (AP) not done yet"}>AP {sp.ap ? "✓" : "·"}</i>
                  </span>
                ) : (
                  <em className="st-val">{c.skip ? "N/A" : c.value || ""}</em>
                )}
                <time className="st-at">{c.at ? fmtStageDate(c.at) : ""}</time>
              </button>
            );
          })}
          </div>
          <button
            type="button"
            className="stage-strip-move"
            onClick={() => setSelectedStage((s) => Math.min(s + 1, rSteps.length))}
            disabled={selectedStage >= rSteps.length}
            aria-label="Next stage"
            title={selectedStage < rSteps.length ? `Next: ${selectedStage + 1}. ${rSteps[selectedStage] ?? ""} (Shift+→)` : undefined}
          >
            ›
          </button>
          <button
            type="button"
            className="stage-tabs-toggle"
            onClick={() => setStagesCollapsed((v) => !v)}
            title={stagesCollapsed ? "Expand stage details" : "Collapse stages"}
            aria-label={stagesCollapsed ? "Expand stage details" : "Collapse stages"}
            aria-pressed={stagesCollapsed}
          >
            {stagesCollapsed ? "▾" : "▴"}
          </button>
        </div>
        ) : null}

        {modalView === "work" ? (
        <div className="pl-modal-body">
          <div className="intl-detail">
            {/* 모바일 전환 탭 — 좁은 화면에서만 노출(데스크톱은 CSS 로 숨김). */}
            <div className="pl-pane-bar">
            <div className="pl-pane-tabs" role="tablist" aria-label="Panel">
              <button
                type="button"
                role="tab"
                aria-selected={mobilePane === "info"}
                className={mobilePane === "info" ? "on" : ""}
                onClick={() => setMobilePane("info")}
              >
                Project info
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobilePane === "stage"}
                className={mobilePane === "stage" ? "on" : ""}
                onClick={() => setMobilePane("stage")}
              >
                {selectedStage}. {rSteps[selectedStage - 1] ?? "Detail"}
              </button>
            </div>
            {/* 좁은 화면에선 이 줄만 고정되므로 단계 이동도 여기 둔다(단계 머리의 것은 CSS 로 감춘다). */}
            {!isNewProject && mobilePane === "stage" ? stageMove : null}
            </div>
            <div
              className={`project-workspace-layout mobile-pane-${mobilePane}${infoCollapsed ? " info-collapsed" : ""}`}
              ref={layoutRef}
              style={{
                gridTemplateColumns: infoCollapsed
                  ? "0 0 minmax(0, 1fr)"
                  : `${infoWidth}px 14px minmax(0, 1fr)`,
              }}
            >
              <aside className="project-info-pane" hidden={infoCollapsed}>
            {isNewProject ? (
            <div className="intl-new-hint">
              <p>Fill in the basic info on the right and click <b>Create RFQ</b>.</p>
              <p className="muted">Once created, this project appears on the board with its stages.</p>
            </div>
          ) : (
            <>
              {/* 표시 항목 선택 메뉴(⚙). 편집·삭제는 우측 1단계 패널에서 처리. */}
              <div className="intl-meta-head">
                <span className="intl-meta-title">Project info</span>
                <div className="intl-fields-menu-wrap" ref={fieldsMenuRef}>
                  <button
                    type="button"
                    className="intl-fields-btn"
                    onClick={() => setFieldsMenuOpen((v) => !v)}
                    title="Choose fields to show"
                    aria-label="Choose fields to show"
                  >
                    ⚙
                  </button>
                  {fieldsMenuOpen ? (
                    <div className="pl-cols-menu intl-fields-menu">
                      <div className="pl-cols-menu-head">Show fields</div>
                      <div className="pl-cols-menu-list">
                        {INFO_FIELDS.map((f) => (
                          <label key={f.key} className="pl-cols-menu-item">
                            <input
                              type="checkbox"
                              checked={infoFields.includes(f.key)}
                              onChange={() => toggleInfoField(f.key)}
                            />
                            {f.label}
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
              <dl className="intl-meta">
                {INFO_FIELDS.filter((f) => infoFields.includes(f.key)).map((f) => (
                  <div key={f.key}>
                    <dt>{f.label}</dt>
                    <dd>{f.render(r)}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}

          {!isNewProject && r.next_action ? (
            <div className={`pl-next-banner lv-${r.next_level || "normal"}`}>
              <span className="pl-next-label">Next action</span>
              <span className="pl-next-text">{r.next_action}</span>
            </div>
          ) : null}

          {!isNewProject ? (
            <div className="intl-activity">
              <div className="intl-activity-head">
                Activity log
                <span className="intl-activity-stage">
                  {selectedStage}. {rSteps[selectedStage - 1] ?? ""}
                </span>
              </div>
              <StageNotes
                rfqId={r.rfq_id}
                stage={selectedStage}
                notes={r.stage_notes?.[String(selectedStage)] ?? []}
                onChanged={onChanged}
                parties={activityParties(r)}
                persons={activityPersons(r)}
              />
            </div>
          ) : null}
              </aside>

              {/* 드래그로 좌우 폭 조절 + 토글 버튼으로 좌측 패널 숨김/표시. */}
              <div
                className="ws-divider"
                onMouseDown={startInfoDrag}
                role="separator"
                aria-orientation="vertical"
                title={infoCollapsed ? undefined : "Drag to resize"}
              >
                <button
                  type="button"
                  className="ws-divider-toggle"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => setInfoCollapsed((v) => !v)}
                  title={infoCollapsed ? "Show project info" : "Hide project info"}
                  aria-label={infoCollapsed ? "Show project info" : "Hide project info"}
                >
                  {infoCollapsed ? "›" : "‹"}
                </button>
              </div>

              <section className="project-stage-pane" ref={stagePaneRef}>
            {/* 넓은 표의 가로 스크롤바가 화면 아래에 숨어 있을 때 창 바닥에 대역 스크롤바를 띄운다. */}
            <FloatingHScroll paneRef={stagePaneRef} />
            {/* 단계 상세 공통 헤더 — 모든 단계에서 동일한 위치·서체의 제목(좌) +
                다음 단계로 이동하는 → 버튼(우상단). 11개 단계 UI 일관성의 기준. */}
            <div className="stage-pane-head">
              <h3 className="stage-pane-title">
                {/* 왼쪽 정보 칸을 접어 두면 펼치는 단추가 제목 앞에 선다 — 접힌 칸이 50px 기둥으로 남지 않게. */}
                {infoCollapsed && !isNewProject ? (
                  <button
                    type="button"
                    className="stage-info-open"
                    onClick={() => setInfoCollapsed(false)}
                    title="Show project info"
                    aria-label="Show project info"
                  >
                    ☰
                  </button>
                ) : null}
                <span className="stage-pane-no">{selectedStage}</span>
                <span>{rSteps[selectedStage - 1] ?? ""}</span>
                {STAGE_TITLE_QUALIFIER[selectedStage] ? (
                  <span className="stage-pane-qual">({STAGE_TITLE_QUALIFIER[selectedStage]})</span>
                ) : null}
              </h3>
              {!isNewProject ? (
                <div className="stage-pane-nav">
                  {/* 읽기 ↔ 편집. 같은 화면을 껍데기만 바꿔 보여주므로 입력 중이던 값은 유지된다. */}
                  <div className="stage-mode-toggle" role="group" aria-label="View mode">
                    <button
                      type="button"
                      className={stageMode === "read" ? "on" : ""}
                      aria-pressed={stageMode === "read"}
                      onClick={() => setStageMode("read")}
                      title="Read — see what was entered, without editing (R)"
                    >
                      <span aria-hidden>👁 </span>Read
                    </button>
                    <button
                      type="button"
                      className={stageMode === "edit" ? "on" : ""}
                      aria-pressed={stageMode === "edit"}
                      onClick={() => setStageMode("edit")}
                      title="Edit — change and save this stage (E) · Save with Ctrl+S"
                    >
                      <span aria-hidden>✎ </span>Edit
                    </button>
                  </div>
                  {stageMode === "read" ? (
                    <div className="stage-more" ref={moreRef}>
                      <button
                        type="button"
                        className="stage-read-act"
                        onClick={() => setMoreOpen((v) => !v)}
                        aria-haspopup="menu"
                        aria-expanded={moreOpen}
                        title="More — copy or print this stage"
                      >
                        {copied ? "Copied" : "⋯"}
                      </button>
                      {moreOpen ? (
                        <div className="stage-more-menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setMoreOpen(false); copyStageText(); }}
                            title="Values sit inside input boxes, so dragging over them copies nothing"
                          >
                            Copy as text
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setMoreOpen(false); window.print(); }}
                          >
                            Print this screen
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            {isNewProject ? (
              <div className="project-work-panel embedded-workspace embedded-detail">
                <NewRfqForm
                  embedded
                  onWorkTypeChange={setNewWorkType}
                  onCreated={() => {
                    onChanged();
                    onClose();
                  }}
                  onCancel={onClose}
                />
              </div>
            ) : (
              <ViewModeProvider mode={stageMode} setMode={setStageMode}>
                <WorkspacePanel
                  stage={selectedStage}
                  area={areaForStage(selectedStage)}
                  row={r}
                  focusVrfqId={focusVrfqId}
                  focusApPoId={focusApPoId}
                  focusClaim={focusClaim}
                  focusOrderId={focusOrderId}
                  onChanged={onChanged}
                />
              </ViewModeProvider>
            )}
              </section>
            </div>
          </div>
        </div>
        ) : null}
      </div>
    </div>
  );
}

function WorkspacePanel({
  stage,
  area,
  row,
  focusVrfqId,
  focusApPoId,
  focusClaim,
  focusOrderId,
  onChanged,
}: {
  stage: number;
  area: WorkspaceArea;
  row: PipelineRow;
  focusVrfqId?: number | null;
  focusApPoId?: number | null;
  /** 10단계를 클레임 탭으로 열지 — 클레임 대장 딥링크. */
  focusClaim?: boolean;
  /** 딥링크가 가리키는 고객 P/O(오더) — 이 프로젝트의 오더면 그 오더를 선택해 연다. */
  focusOrderId?: number | null;
  onChanged: () => void | Promise<unknown>;
}) {
  // 이 프로젝트(RFQ)의 고객 P/O(오더)들 — 6~10단계는 어느 P/O 기준으로 진행할지 선택.
  const { data: poOptions } = useCachedData("po:work-options", fetchPoWorkOptions);
  // 복수 P/O는 K-Maris PO 번호 오름차순(숫자 빠른 순)으로 좌→우 배치.
  const projectOrders = useMemo(
    () => sortByDocNo((poOptions?.orders ?? []).filter((o) => o.rfq_id === row.rfq_id), (o) => o.po_no, (o) => o.id),
    [poOptions, row.rfq_id]
  );
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  // 임베드된 문서/AR 뷰의 리마운트 키(orderId 별로 고정). 단계 초기화 바 제거 후 setter 는 불필요.
  const [docReloadKey] = useState(0);
  // 기본 선택: 딥링크 오더(그 문서가 속한 P/O) > 대표 오더(row.order_id) > 첫 오더.
  // 딥링크 오더를 먼저 보는 이유 — 미수/지급 목록에서 특정 청구서를 눌러 왔는데 대표
  // 오더가 열리면 다른 P/O 의 청구서를 보게 된다.
  useEffect(() => {
    setSelectedOrderId((cur) => {
      if (focusOrderId && projectOrders.some((o) => o.id === focusOrderId)) return focusOrderId;
      if (cur != null && projectOrders.some((o) => o.id === cur)) return cur;
      if (row.order_id > 0 && projectOrders.some((o) => o.id === row.order_id)) return row.order_id;
      return projectOrders[0]?.id ?? (row.order_id > 0 ? row.order_id : null);
    });
  }, [projectOrders, row.order_id, focusOrderId]);

  const effectiveOrderId = selectedOrderId ?? (row.order_id > 0 ? row.order_id : 0);

  // 6단계 이상 + 고객 P/O가 2건 이상일 때만 상단 P/O 선택기 노출.
  // (5단계는 CustomerPoTab 자체에 P/O 선택기가 있어 중복 표시하지 않는다.)
  const picker =
    stage >= 6 && projectOrders.length > 1 ? (
      <div className="embedded-record-bar wp-po-picker pane-row">
        <span className="wp-po-picker-label">P/O</span>
        <RecordStrip ariaLabel="Customer POs" activeKey={effectiveOrderId}>
          {projectOrders.map((o) => (
            <button
              key={o.id}
              type="button"
              className={o.id === effectiveOrderId ? "on" : ""}
              onClick={() => setSelectedOrderId(o.id)}
              title={`Order ${orderSeqLabel(projectOrders, o.id, row.project_no)} — in the order it was received`}
            >
              <span className="po-seq">{orderSeqLabel(projectOrders, o.id, row.project_no)}</span>
              {o.po_no || o.vessel || `PO ${o.id}`}
            </button>
          ))}
        </RecordStrip>
      </div>
    ) : null;

  if (area === "rfq") {
    return <ProjectRfqWorkspace row={row} stage={stage} focusVrfqId={focusVrfqId} onChanged={onChanged} />;
  }
  if (area === "po") {
    return (
      <>
        {picker}
        <ProjectPoWorkspace row={row} stage={stage} orderId={effectiveOrderId} onChanged={onChanged} />
      </>
    );
  }
  if (area === "documents") {
    const docStage = Math.min(Math.max(stage, 7), 8);
    return effectiveOrderId > 0 ? (
      <>
        {picker}
        <div className="project-work-panel embedded-workspace">
          <Suspense fallback={<div className="state">Loading details…</div>}>
            <DocumentsOverview
              key={docReloadKey}
              initialOrderId={effectiveOrderId}
              initialStage={docStage}
              initialView={row.work_type === "서비스" ? "service" : "parts"}
              onChanged={onChanged}
            />
          </Suspense>
        </div>
      </>
    ) : (
      <MissingOrderPanel />
    );
  }
  // AR 영역 단계 = 실제 파이프라인 단계(서비스/내수 9단계 청구도 여기로 옴). 9~10으로 한정.
  const arStage = Math.max(9, Math.min(stage, 10));
  return effectiveOrderId > 0 ? (
    <>
      {picker}
      <div className="project-work-panel embedded-workspace stage-fill">
        <Suspense fallback={<div className="state">Loading details…</div>}>
          <ArOverview
            key={docReloadKey}
            initialOrderId={effectiveOrderId}
            initialStage={arStage as 9 | 10}
            initialApPoId={focusApPoId ?? null}
            initialDocTab={focusClaim ? "claim" : undefined}
            onChanged={onChanged}
          />
        </Suspense>
      </div>
    </>
  ) : (
    <MissingOrderPanel />
  );
}

function ProjectRfqWorkspace({
  row,
  stage,
  focusVrfqId,
  onChanged,
}: {
  row: PipelineRow;
  stage: number;
  focusVrfqId?: number | null;
  onChanged: () => void | Promise<unknown>;
}) {
  const { data: overview, refresh } = useCachedData("rfq:overview:", () => fetchRfqOverview());
  const rows = overview?.rows ?? [];
  const load = useCallback(() => {
    invalidateCache("dashboard");
    invalidateCache("pipeline");
    onChanged();
    return refresh();
  }, [onChanged, refresh]);
  const initialTab = stage <= 1 ? "new" : stage === 2 ? "vrfq" : stage === 3 ? "vquote" : "cquote";
  return (
    <div className="project-work-panel embedded-workspace stage-fill">
      <RfqActionTabs
        rfqId={row.rfq_id}
        rows={rows}
        onSelect={() => undefined}
        onChanged={load}
        initialTab={initialTab}
        focusVrfqId={focusVrfqId}
        embedded
      />
    </div>
  );
}

function ProjectPoWorkspace({
  row,
  stage,
  orderId,
  onChanged,
}: {
  row: PipelineRow;
  stage: number;
  // 상위(WorkspacePanel)에서 선택된 고객 P/O(오더). 6단계 Vendor P/O가 이 오더 기준으로 발행된다.
  orderId: number;
  onChanged: () => void | Promise<unknown>;
}) {
  const { data: options, refresh } = useCachedData("po:work-options", fetchPoWorkOptions);
  const load = useCallback(() => {
    invalidateCache("dashboard");
    invalidateCache("pipeline");
    onChanged();
    return refresh();
  }, [onChanged, refresh]);
  if (!options) return <div className="state">Loading details…</div>;
  return (
    <div className="project-work-panel embedded-workspace">
      <PoActionTabs
        options={options}
        deepOrderId={orderId > 0 ? orderId : null}
        deepRfqId={row.rfq_id}
        initialTab={stage >= 6 ? "vendor" : "customer"}
        onChanged={load}
        embedded
      />
    </div>
  );
}

function MissingOrderPanel() {
  return (
    <div className="project-work-panel">
      <div className="project-work-empty">
        Customer P/O is not created yet. Create or register the order before working on this area.
      </div>
    </div>
  );
}

/** 단계별 코멘트/활동이력 — 일시·상대·수단·내용 구조화 입력 + 기록 표시/수정/삭제. */
/**
 * 거래 여정 타임라인 — 단계 완료 일시 + 모든 단계 노트를 시간순으로 병합해
 * 하나의 세로 타임라인으로. 단계별 그룹(pl-chain)과 달리 "언제 무슨 일이 있었나"를
 * 시간순으로 보여준다(읽기전용). 점 색상은 4개 중분류(phase)로 구분.
 */
function DealTimeline({
  chain,
  stageNotes,
  steps,
}: {
  chain: { no: number; label: string; value: string; at: string; skip: boolean }[];
  stageNotes: Record<string, StageNote[]> | undefined;
  steps: string[];
}) {
  type Ev = {
    key: string; sort: number; at: string; kind: "stage" | "note";
    no: number; label: string; value?: string; note?: StageNote;
  };
  const parse = (s: string) => {
    const t = Date.parse((s || "").replace(" ", "T"));
    return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
  };
  const events: Ev[] = [];
  chain.forEach((c) => {
    if (c.skip || !c.at) return;
    events.push({ key: `s${c.no}`, sort: parse(c.at), at: c.at, kind: "stage", no: c.no, label: c.label, value: c.value });
  });
  Object.entries(stageNotes ?? {}).forEach(([k, notes]) => {
    const no = Number(k);
    (notes ?? []).forEach((n, i) => {
      const at = n.datetime || n.at || "";
      events.push({ key: `n${k}-${i}`, sort: parse(at), at, kind: "note", no, label: steps[no - 1] ?? "", note: n });
    });
  });
  events.sort((a, b) => a.sort - b.sort);

  if (events.length === 0) {
    return (
      <div className="pl-tl-empty">
        No dated activity yet. Stage completions and notes will appear here in order.
      </div>
    );
  }
  return (
    <div className="pl-timeline">
      {events.map((e) => {
        const accent = PHASE_ACCENTS[Math.max(0, phaseIndexOfStage(e.no))] ?? PHASE_ACCENTS[0];
        return (
          <div className={`pl-tl-item ${e.kind}`} key={e.key}>
            <span
              className="pl-tl-dot"
              style={{ background: e.kind === "stage" ? accent : "var(--surface, #fff)", borderColor: accent }}
            />
            <div className="pl-tl-body">
              <div className="pl-tl-head">
                <span className="pl-tl-stage" style={{ color: accent }}>
                  {e.no}. {e.label}
                </span>
                <span className="pl-tl-at">{e.at ? fmtStageDate(e.at) : ""}</span>
              </div>
              {e.kind === "stage" ? (
                <div className="pl-tl-text done">
                  Stage completed{e.value ? ` · ${e.value}` : ""}
                </div>
              ) : (
                <div className="pl-tl-text">
                  {e.note?.direction === "in" ? (
                    <span className="pl-tl-dir in" title="Received (수신)">↓ </span>
                  ) : e.note?.direction === "out" ? (
                    <span className="pl-tl-dir out" title="Sent (발신)">↑ </span>
                  ) : null}
                  {e.note?.party || e.note?.person || e.note?.channel ? (
                    <span className="pl-tl-meta">{joinDot(e.note?.party, e.note?.person, e.note?.channel)} </span>
                  ) : null}
                  {e.note?.text || ""}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StageNotes({
  rfqId,
  stage,
  notes,
  onChanged,
  parties,
  persons,
}: {
  rfqId: number;
  stage: number;
  notes: StageNote[];
  onChanged: () => void;
  parties: string[];
  persons: string[];
}) {
  const writable = can("rfq", "edit");
  const [adding, setAdding] = useState(false);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  // 입력 폼은 Activity 페이지와 같은 공용 컴포넌트를 쓴다(담당자·★ 포함, 일시는 분 단위).
  const [form, setForm] = useState<ActivityNoteValue>(() => initialNoteValue());
  const [busy, setBusy] = useState(false);

  function beginAdd() {
    setEditIndex(null);
    setForm(initialNoteValue());
    setAdding(true);
  }
  function beginEdit(i: number, n: StageNote) {
    setAdding(false);
    setForm(initialNoteValue({
      text: n.text,
      datetime: n.datetime || n.at || "",
      direction: (n.direction as "" | "in" | "out") || "",
      party: n.party || "",
      person: n.person || "",
      channel: n.channel || "",
      star: !!n.star,
      pic: n.pic || "",
    }));
    setEditIndex(i);
  }

  function payload() {
    return {
      text: form.text.trim(),
      datetime: form.datetime,
      direction: form.direction || undefined,
      party: form.party || undefined,
      person: form.person || undefined,
      channel: form.channel || undefined,
      star: form.star,
      pic: form.pic.trim() || undefined,
    };
  }

  async function submitAdd() {
    if (!form.text.trim()) return;
    setBusy(true);
    try {
      await addRfqStageNote(rfqId, stage, payload());
      setAdding(false);
      onChanged();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Failed to add activity");
    } finally {
      setBusy(false);
    }
  }

  async function submitEdit(index: number) {
    if (!form.text.trim()) return;
    setBusy(true);
    try {
      await updateRfqStageNote(rfqId, stage, index, payload());
      setEditIndex(null);
      onChanged();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove(index: number) {
    if (!window.confirm("Delete this activity log entry?")) return;
    try {
      await deleteRfqStageNote(rfqId, stage, index);
      onChanged();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Delete failed");
    }
  }

  return (
    <div className="pl-notes">
      {notes.map((n, i) =>
        editIndex === i ? (
          <ActivityNoteForm
            key={i}
            value={form}
            onChange={setForm}
            onSubmit={() => submitEdit(i)}
            onCancel={() => setEditIndex(null)}
            submitLabel="Save"
            busy={busy}
            partyPresets={parties}
            personPresets={persons}
          />
        ) : (
          <div className={`pl-note${n.star ? " star" : ""}`} key={i}>
            <div className="pl-note-meta">
              {/* ★·담당자는 입력 폼(공용)이 받는 값이라 여기서도 보여준다 — 안 그러면 넣어도 사라진 것처럼 보인다. */}
              {n.star ? <span className="pl-note-star" title="중요">★</span> : null}
              <span className="pl-note-at">{fmtStageDate(n.datetime || n.at)}</span>
              {n.party ? <span className="pl-note-tag party">{n.party}</span> : null}
              {n.person ? <span className="pl-note-tag person">{n.person}</span> : null}
              {n.channel ? <span className="pl-note-tag channel">{n.channel}</span> : null}
              {n.direction === "in" ? (
                <span className="pl-note-tag dir in" title="Received (수신)">↓ In</span>
              ) : n.direction === "out" ? (
                <span className="pl-note-tag dir out" title="Sent (발신)">↑ Out</span>
              ) : null}
              {n.pic ? <span className="pl-note-tag pic" title="담당자(작성자)">{n.pic}</span> : null}
              {writable ? (
                <span className="pl-note-actions">
                  <button
                    className="pl-note-edit"
                    title="Edit"
                    onClick={() => beginEdit(i, n)}
                  >
                    ✎
                  </button>
                  <button className="pl-note-del" title="Delete" onClick={() => remove(i)}>
                    ×
                  </button>
                </span>
              ) : null}
            </div>
            <div className="pl-note-text">{n.text}</div>
          </div>
        )
      )}
      {!writable ? null : adding ? (
        <ActivityNoteForm
          value={form}
          onChange={setForm}
          onSubmit={submitAdd}
          onCancel={() => setAdding(false)}
          submitLabel="Add"
          busy={busy}
          partyPresets={parties}
          personPresets={persons}
        />
      ) : (
        <button className="pl-note-toggle" onClick={beginAdd}>
          + Activity log
        </button>
      )}
    </div>
  );
}
