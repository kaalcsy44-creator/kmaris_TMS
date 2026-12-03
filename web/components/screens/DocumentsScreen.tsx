"use client";

import AmountInput from "@/components/common/AmountInput";
import { filenameFromDisposition } from "@/lib/download";
import DecimalsSelect, { decimalsOf } from "@/components/common/DecimalsSelect";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  archiveIssuedDoc,
  archiveIssuedDocUrl,
  type DriveDoc,
  documentDownloadUrl,
  fetchDocumentDetail,
  fetchProjectDocContext,
  saveProformaInvoice,
  deleteProformaInvoice,
  saveCommercialInvoice,
  deleteCommercialInvoice,
  savePackingList,
  deletePackingList,
  saveTaxInvoice,
  updateDocumentMilestone,
  uploadPod,
  podDownloadUrl,
  deletePod,
  saveServiceStage,
  deleteServiceStage,
  fetchCompanyProfile,
  fetchCustomers,
  fetchCustomerPartyOptions,
  suggestHsCodes,
  type PartyOptions,
} from "@/lib/api";
import { getToken, can, canEditDeal, editBlockReason } from "@/lib/auth";
import { useResizable } from "@/lib/useResizable";
import type { DocTarget } from "@/lib/api";
import type { DocRow, DocumentDetail, DocumentWorkItem, PiSource } from "@/lib/types";
import { fetchDocumentsOverview, fetchCarryOvers, type CarryOver } from "@/lib/api";
import { useCachedData, invalidateCache } from "@/lib/useCachedData";
import { tr } from "@/lib/labels";
import Modal from "@/components/common/Modal";
import { ModalTitle } from "@/components/common/BaseMeta";
import ProjectNo from "@/components/common/ProjectNo";
import CurrencyToggle from "@/components/common/CurrencyToggle";
import HsCodeField from "@/components/common/HsCodeField";
import PodTab from "@/components/screens/PodTab";
import FreightPanel from "@/components/screens/FreightPanel";
import DriveSaveButton from "@/components/common/DriveSaveButton";
import { docDriveRequest, driveFileName, promptDriveSave } from "@/lib/driveSave";
import { useEditGate } from "@/lib/viewMode";
import {
  amountInputValue,
  DeleteSelectedButton,
  deleteSelectedRows,
  DualCurrencyAmount,
  dualCurrencyText,
  ExcludedCountNote,
  ExcludeSelectedButton,
  fxRateText,
  includedRows,
  includedSeqNos,
  isRowExcluded,
  useItemGridKeys,
  CopyRowsButton,
  ItemGridHint,
  ItemSelectCell,
  ItemSelectHeaderCell,
  itemRowClass,
  parseAmountInput,
  roundTo,
  useRowSelection,
  MoveRowsButtons,
  moneyText,
} from "@/components/common/itemTable";
import {
  useItemGrid,
  ItemTh,
  ItemGridStyle,
  ItemColsButton,
  igSpan,
  grandFootSegments,
  type ItemCol,
} from "@/components/common/itemGrid";

const today = () => new Date().toISOString().slice(0, 10);

// 문서 편집 권한 = 역할 권한(documents.edit) × 담당(PIC) 소유권. 없으면 읽기전용.
function canEditDoc(data: DocumentDetail | null | undefined): boolean {
  return can("documents", "edit") && canEditDeal(data?.order.assignee_id);
}

type StageTab = "s7" | "s8" | "s9";
type WorkView = "parts" | "service";

// 문서 종류 → 표시 라벨(작업 모달 제목 등).
type DocKind = "pi" | "spi" | "ci" | "sm" | "pl" | "frt" | "pod" | "tax";
const KIND_CFG: Record<DocKind, { label: string }> = {
  pi: { label: "Proforma Invoice" },
  // 서비스 딜의 Proforma Invoice — 같은 저장 자리(오더당 PI 1건)에 서비스 서식으로 입력한다.
  spi: { label: "Proforma Invoice" },
  ci: { label: "Commercial Invoice" },
  sm: { label: "Shipping Mark" },
  pl: { label: "Packing List" },
  frt: { label: "Freight" },
  pod: { label: "POD" },
  tax: { label: "Tax Invoice" },
};

type SvcStage = 7 | 8 | 9;

// 프로젝트 팝업(진행현황) 내 문서 작업 — 이 오더의 문서(CI/PL/SA/POD/Tax) 또는 서비스
// 단계를 인라인으로 편집한다. 전역 목록·신규 등록은 진행현황 통합 목록으로 이전됨.
export function DocumentsOverview({
  initialOrderId = null,
  initialStage = null,
  initialView = null,
  onChanged,
}: {
  initialOrderId?: number | null;
  initialStage?: number | null;
  initialView?: WorkView | null;
  /** 상위(프로젝트 팝업)의 파이프라인 새로고침 — 단계 완료가 즉시 단계 칩에 반영되게 한다. */
  onChanged?: () => void;
} = {}) {
  const stageFromProp = (s: number | null): StageTab =>
    s === 8 ? "s8" : s === 9 ? "s9" : "s7";
  const [workView, setWorkView] = useState<WorkView>(initialView === "service" ? "service" : "parts");
  const [stage, setStage] = useState<StageTab>(stageFromProp(initialStage));
  const [readyDoc, setReadyDoc] = useState<"pi" | "ci" | "sm" | "pl" | "frt">("ci"); // 7단계 하위(Proforma(선택)/CI/PL/Shipping Mark)
  const [svcDoc, setSvcDoc] = useState<"ready" | "pi">("ready"); // 서비스 7단계 하위(준비사항/Proforma)

  const { data: overview, refresh } = useCachedData(
    "documents:overview",
    fetchDocumentsOverview
  );
  const orders = overview?.rows ?? [];
  const orderId = initialOrderId ?? 0;

  // 딥링크(업무유형·단계) 변화 시 동기화.
  useEffect(() => {
    if (initialView === "service" || initialView === "parts") setWorkView(initialView);
  }, [initialView]);
  useEffect(() => {
    if (initialStage && initialStage >= 7 && initialStage <= 9) setStage(stageFromProp(initialStage));
  }, [initialStage]);

  function load() {
    invalidateCache("dashboard");
    invalidateCache("pipeline");
    // 캐시 무효화만으로는 이미 떠 있는 상위 화면이 다시 부르지 않는다(POD 업로드 등으로
    // 단계가 올라가도 단계 칩이 그대로였던 원인).
    onChanged?.();
    return refresh();
  }

  const svcStage: SvcStage = stage === "s7" ? 7 : stage === "s8" ? 8 : 9;

  if (!orderId) {
    return (
      <div className="project-work-panel">
        <div className="project-work-empty">No order for this project yet.</div>
      </div>
    );
  }
  const projectNo = orders.find((o) => o.id === orderId)?.project_no;
  if (workView === "service") {
    // 7단계는 준비 사항 입력과 선(先)청구용 Proforma Invoice 두 갈래 —
    // 물품 딜의 7단계가 CI·PL·Shipping Mark 로 갈리는 것과 같은 자리다.
    return (
      <div className="action-tabs embedded">
        {svcStage === 7 ? (
          <div className="pane-tabs" role="tablist" aria-label="Service readiness">
            <button className={svcDoc === "ready" ? "on" : ""} onClick={() => setSvcDoc("ready")}>
              Service Readiness
            </button>
            <button className={svcDoc === "pi" ? "on" : ""} onClick={() => setSvcDoc("pi")}>
              Proforma Invoice
            </button>
          </div>
        ) : null}
        {svcStage === 7 && svcDoc === "pi" ? (
          <DocEditorModal
            key="spi"
            orderId={orderId}
            kind="spi"
            projectNo={projectNo}
            onClose={load}
            onChanged={load}
            inline
          />
        ) : (
          <ServiceEditorModal
            orderId={orderId}
            svc={svcStage}
            projectNo={projectNo}
            onClose={load}
            onChanged={load}
            inline
          />
        )}
      </div>
    );
  }
  const kind: DocKind = stage === "s7" ? readyDoc : stage === "s8" ? "pod" : "tax";
  return (
    <div className="action-tabs embedded">
      {stage === "s7" ? (
        <div className="pane-tabs" role="tablist" aria-label="Delivery documents">
          <button className={readyDoc === "pi" ? "on" : ""} onClick={() => setReadyDoc("pi")}>
            Proforma Invoice
          </button>
          <button className={readyDoc === "ci" ? "on" : ""} onClick={() => setReadyDoc("ci")}>
            Commercial Invoice
          </button>
          {/* 탭 순서는 실제 발행 순서(PI → CI → PL) 그대로 — 케이스 마킹·선적통보는 그 뒤. */}
          <button className={readyDoc === "pl" ? "on" : ""} onClick={() => setReadyDoc("pl")}>
            Packing List
          </button>
          <button className={readyDoc === "sm" ? "on" : ""} onClick={() => setReadyDoc("sm")}>
            Shipping Mark
          </button>
          {/* 배송비 — 견적·실제 비용(Finance)·고객 청구를 한 자리에서. */}
          <button className={readyDoc === "frt" ? "on" : ""} onClick={() => setReadyDoc("frt")}>
            🚚 Freight
          </button>
        </div>
      ) : null}
      <DocEditorModal
        key={kind}
        orderId={orderId}
        kind={kind}
        projectNo={projectNo}
        onClose={load}
        onChanged={load}
        inline
      />
    </div>
  );
}

// ── 서비스 업무 7·8·9단계 (구 8 'Arrangement'는 7 Readiness 로 흡수) ─────────────
const SVC_CFG: Record<SvcStage, { label: string; btn: string; done: (r: DocRow) => boolean }> = {
  7: { label: "Service Readiness", btn: "Service Readiness", done: (r) => r.svc_ready_done },
  8: { label: "Service Complete · Report", btn: "Service Report", done: (r) => r.has_pod },
  9: { label: "Billing · Statement", btn: "Billing · Statement", done: (r) => r.svc_billed },
};

// 서비스 단계별 입력 스키마(7·8). 9는 청구 폼으로 별도 처리.
//  - 칸을 평면으로 늘어놓지 않고 섹션(카드)으로 묶는다. 한 카드 = 한 가지 사실
//    (범위 / 파견 / 준비물)이라, 열 수를 카드마다 고정해도 빈 칸이 생기지 않는다.
//  - cols 는 그 카드의 고정 열 수. auto-fit 격자는 "가장 많이 든 줄"이 열 수를 정해
//    한 칸짜리 줄이 화면 폭의 80%를 비웠다.
type SvcField = {
  key: string;
  label: string;
  type?: "text" | "date" | "number" | "textarea" | "select";
  options?: string[];
  placeholder?: string;
  /** 여러 줄 입력의 높이 — 목록성 값(스페어·작업내역)은 넉넉히. */
  tall?: boolean;
  /** 두 칸을 쓰는 항목 — 날짜와 같은 폭을 주면 앞머리만 보이는 값(숙소·담당자명)에.
   *  줄의 끝칸이 비는 것도 이걸로 메운다. */
  span?: 2;
};
type SvcSection = { title: string; cols: 2 | 3 | 4; fields: SvcField[] };

const SERVICE_TYPES = ["Inspection", "Repair", "Commissioning", "Overhaul", "Survey", "Other"];

const SVC_SECTIONS: Record<7 | 8, SvcSection[]> = {
  7: [
    {
      title: "Service scope",
      cols: 4,
      fields: [
        { key: "service_type", label: "Service type", type: "select", options: SERVICE_TYPES },
        { key: "scheduled_from", label: "Scheduled from", type: "date" },
        { key: "scheduled_to", label: "Scheduled to", type: "date" },
        { key: "location", label: "Location (port / yard / onboard)", placeholder: "Zhoushan, China" },
        { key: "scope", label: "Scope", type: "textarea", tall: true,
          placeholder: "What is contracted — e.g. crane wire renewal, load test, class witness" },
      ],
    },
    {
      // 구 8 'Service Arrangement' 흡수 — 파견/비자/숙소/현장연락.
      title: "Dispatch",
      cols: 4,
      fields: [
        // 라벨이 "Dispatch from" 이면 바로 위 Location 탓에 출발'지'로 읽힌다 — 날짜임을 못박는다.
        { key: "dispatch_from", label: "Depart on", type: "date" },
        { key: "dispatch_to", label: "Return on", type: "date" },
        // 송장의 man_power 로 넘어가는 값이라 이름이 아니라 인원수다(serviceInfoDefaults 참조).
        { key: "engineers", label: "Engineers (persons)", type: "number", placeholder: "2" },
        { key: "visa_status", label: "Visa / permit status", placeholder: "Visa issued · 90 days" },
        { key: "accommodation", label: "Accommodation / logistics", span: 2, placeholder: "Hotel + yard shuttle" },
        { key: "site_contact", label: "On-site contact", placeholder: "Name · +86 ..." },
        // 날짜 두 칸과 겹치던 'Confirmed schedule' — 일정의 정본은 위 날짜이고
        // 이 칸은 그 날짜로 못 적는 단서(기상 조건·현지 확정 회신 등)만 받는다.
        { key: "confirmed_schedule", label: "Schedule note", placeholder: "Confirmed by yard on 08-21" },
      ],
    },
    {
      title: "Preparation",
      cols: 2,
      fields: [
        { key: "materials", label: "Required spares / tools", type: "textarea", tall: true },
        { key: "notes", label: "Notes", type: "textarea" },
      ],
    },
  ],
  8: [
    {
      title: "Service result",
      cols: 4,
      fields: [
        // 7단계는 기간(from~to)인데 8단계가 날짜 하나뿐이면 예정 대비 실적을 비교할 수
        // 없고 Man-hours 를 검증할 근거도 없다 — 실제 수행 기간을 그대로 받는다.
        { key: "performed_from", label: "Performed from", type: "date" },
        { key: "performed_to", label: "Performed to", type: "date" },
        { key: "engineers", label: "Engineers (persons)", type: "number", placeholder: "2" },
        { key: "man_hours", label: "Man-hours", type: "number", placeholder: "96" },
      ],
    },
    {
      title: "Report",
      cols: 2,
      fields: [
        { key: "work_summary", label: "Work performed summary", type: "textarea", tall: true },
        { key: "findings", label: "Findings / recommendations", type: "textarea", tall: true },
      ],
    },
    {
      title: "Acceptance",
      cols: 3,
      fields: [
        // 구 customer_accepted 는 "이름 / 날짜"를 한 칸에 받아 정렬도 검색도 안 됐다.
        { key: "accepted_by", label: "Accepted by (name)", span: 2, placeholder: "Chief Engineer" },
        { key: "accepted_date", label: "Accepted on", type: "date" },
        { key: "notes", label: "Notes", type: "textarea" },
      ],
    },
  ],
};

/** 이 단계에서 쓰는 모든 칸(저장·초기화용 평면 목록). */
function svcFields(svc: 7 | 8): SvcField[] {
  return SVC_SECTIONS[svc].flatMap((s) => s.fields);
}

/** 예전에 저장해 둔 값을 지금 칸 이름으로 옮겨 읽는다(저장본은 건드리지 않는다).
 *  칸 이름을 바꿀 때 DB를 손대면 배포 순서에 따라 값이 잠깐 사라지므로,
 *  읽는 쪽에서만 옛 이름을 받아 준다. 저장하면 새 이름으로 다시 쓰인다. */
function svcLegacyValue(svc: 7 | 8, key: string, saved: Record<string, unknown>): string {
  const str = (k: string) => String(saved[k] ?? "").trim();
  if (svc === 8) {
    // performed_date(단일 날짜) → performed_from
    if (key === "performed_from" && !str("performed_from")) return str("performed_date");
    // customer_accepted("이름 / 날짜" 한 칸) → 이름·날짜로 가른다.
    if (key === "accepted_by" && !str("accepted_by")) return splitAcceptance(str("customer_accepted")).name;
    if (key === "accepted_date" && !str("accepted_date")) return splitAcceptance(str("customer_accepted")).date;
  }
  return "";
}

/** "Chief Engineer / 2026-09-04" 처럼 한 칸에 적혀 있던 인수 확인을 이름과 날짜로 가른다.
 *  날짜로 읽히는 조각이 있으면 그것만 날짜로 빼고 나머지를 이름으로 둔다. */
function splitAcceptance(v: string): { name: string; date: string } {
  if (!v) return { name: "", date: "" };
  const m = v.match(/(\d{4}-\d{2}-\d{2})/);
  if (!m) return { name: v, date: "" };
  const name = v.replace(m[1], "").replace(/[\/,·\-\s]+$/, "").replace(/^[\/,·\s]+/, "").trim();
  return { name, date: m[1] };
}

// 서비스 단계 편집기(모달 없는 본문) — 상세 로드 후 단계별 폼 렌더. 신규/수정 공용.
function ServiceStageEditor({
  orderId,
  svc,
  onChanged,
  onClose,
  hideInfo,
}: {
  orderId: number;
  svc: SvcStage;
  onChanged: () => void;
  onClose: () => void;
  hideInfo?: boolean;
}) {
  const [data, setData] = useState<DocumentDetail | null>(orderId ? null : emptyDocDetail());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function load() {
    if (!orderId) {
      setData(emptyDocDetail()); // 오더 미선택 → 빈 폼
      return;
    }
    setLoading(true);
    setError(null);
    fetchDocumentDetail(orderId)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Error"))
      .finally(() => setLoading(false));
  }
  useEffect(load, [orderId]);

  function afterChange() {
    load();
    onChanged();
  }

  return (
    <>
      {error ? <div className="state error">API error: {error}</div> : null}
      {loading && !data ? <div className="state">Loading details…</div> : null}
      {data ? (
        <>
          {hideInfo ? null : <DocOrderInfo order={data.order} />}
          {svc === 9 ? (
            <ServiceBillingForm key={`svc9-${data.order.id}`} data={data} onChanged={afterChange} onClose={onClose} />
          ) : (
            <ServiceStageForm key={`svc${svc}-${data.order.id}`} data={data} svc={svc} onChanged={afterChange} onClose={onClose} />
          )}
        </>
      ) : null}
    </>
  );
}

// 서비스 단계 작업 모달(행 클릭 수정용) — 편집기를 모달로 감싼다.
function ServiceEditorModal({
  orderId,
  svc,
  projectNo,
  onClose,
  onChanged,
  inline,
}: {
  orderId: number;
  svc: SvcStage;
  projectNo?: string;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const title = `${SVC_CFG[svc].label}${projectNo ? ` — ${projectNo}` : ""}`;
  return (
    <Modal title={<ModalTitle label={title} projectNo={projectNo} />} onClose={onClose} wide inline={inline}>
      <ServiceStageEditor orderId={orderId} svc={svc} onChanged={onChanged} onClose={onClose} hideInfo={inline} />
    </Modal>
  );
}

// 8단계 리포트 파일 업로드 — Auto-fill 과 동일한 tool-btn 스타일(컴팩트), Pending 아래 배치.
// 이 파일이 곧 8단계의 완료 근거다(그래서 8단계엔 완료 체크박스를 두지 않는다).
function ServiceReportUpload({ data, onChanged }: { data: DocumentDetail; onChanged: () => void }) {
  const pod = data.pod;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !data.order.id) return;
    setBusy(true);
    setErr(null);
    try {
      await uploadPod(data.order.id, file);
      onChanged();
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    const res = await fetch(podDownloadUrl(data.order.id), {
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    });
    if (!res.ok) {
      setErr("Download failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = pod?.filename || "Service Report";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function remove() {
    if (!confirm("Delete the report file?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deletePod(data.order.id);
      onChanged();
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-tools" style={{ marginBottom: 14 }}>
      <label className={`tool-btn${pod ? " on" : ""}`} style={{ cursor: busy ? "default" : "pointer" }}>
        📄 {busy ? "Uploading…" : pod ? "Replace" : "Upload"}
        <input type="file" hidden accept=".pdf,image/*" onChange={onPick} disabled={busy} />
      </label>
      {/* 버튼 이름은 짧게, 설명은 버튼 옆 회색 작은 글씨로. */}
      <span className="hint-inline" style={{ alignSelf: "center" }}>
        Service report file — PDF · image. Uploading completes stage 8.
      </span>
      {pod ? (
        <span className="hint-inline" style={{ alignSelf: "center" }}>
          📎 {pod.filename}
          <button type="button" className="btn" onClick={download} disabled={busy} style={{ marginLeft: 8 }}>
            Download
          </button>
          <button type="button" className="btn danger" onClick={remove} disabled={busy} style={{ marginLeft: 6 }}>
            Delete
          </button>
        </span>
      ) : null}
      {err ? <span className="action-err">{err}</span> : null}
    </div>
  );
}

// 서비스 7·8단계 — 섹션으로 묶은 구조화 입력 + (8단계) 리포트 파일.
// 9단계(청구)는 ServiceBillingForm 이 따로 맡는다 — 그래서 여기 svc 는 7|8 뿐이다.
function ServiceStageForm({
  data,
  svc,
  onChanged,
  onClose,
}: {
  data: DocumentDetail;
  svc: 7 | 8;
  onChanged: () => void;
  onClose: () => void;
}) {
  const stage = svc;
  const sections = SVC_SECTIONS[stage];
  const fields = svcFields(stage);
  const saved = data.order.service_info?.[String(svc)] ?? {};
  const hasSaved = !!data.order.service_info?.[String(svc)];
  // 8단계는 7단계에 이미 적어 둔 사실(기간·투입 인원)을 물려받는다 — 같은 딜에서
  // 예정과 실적을 각각 손으로 옮겨 적게 하면 둘이 어긋나고, 어긋난 쪽이 정본이 된다.
  const s7 = (data.order.service_info?.["7"] || {}) as Record<string, unknown>;
  const [form, setForm] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of fields) {
      init[f.key] = String(saved[f.key] ?? "") || svcLegacyValue(stage, f.key, saved as Record<string, unknown>);
    }
    if (stage === 8 && !hasSaved) {
      const from7 = (k: string) => String(s7[k] ?? "").trim();
      if (!init.performed_from) init.performed_from = from7("scheduled_from");
      if (!init.performed_to) init.performed_to = from7("scheduled_to");
      if (!init.engineers) init.engineers = from7("engineers");
    }
    return init;
  });
  const done = Boolean(data.stage_done[String(svc) as "7" | "8"]) || (svc === 8 && !!data.pod);
  const [complete, setComplete] = useState(done); // 7단계: 저장 시 단계 완료 여부
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));

  function set(key: string, v: string) {
    setForm((p) => ({ ...p, [key]: v }));
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      // 8단계(Complete·Report)의 완료 근거는 리포트 파일(POD)이다. 그래서 완료 체크박스를
      // 두지 않는데, 예전에는 여기서 complete=false 를 보내는 바람에 저장할 때마다
      // 백엔드가 set_manual_stage(..., 8, None) 로 남아 있던 완료 표시까지 지웠다.
      // 지금 값을 그대로 돌려보내 "입력 저장"이 단계 상태를 바꾸지 않게 한다.
      const keepDone = Boolean(data.stage_done[String(svc) as "7" | "8"]);
      await saveServiceStage(data.order.id, svc, form, svc === 8 ? keepDone : complete);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm("Delete this stage's entry?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteServiceStage(data.order.id, svc);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="doc-tab">
      <div className="milestone-row" style={{ marginBottom: 12 }}>
        <span className={`ar-badge${done ? "" : " overdue"}`}>{done ? "Done" : "Pending"}</span>
      </div>

      <fieldset {...fieldsetProps}>
      {svc === 8 ? <ServiceReportUpload data={data} onChanged={onChanged} /> : null}
      {svc === 8 ? <ServiceContextLine s7={s7} /> : null}

      {sections.map((sec) => (
        <div className="stage-card" key={sec.title}>
          <div className="form-section-title">{sec.title}</div>
          <div className={`form-grid form-grid--cols${sec.cols}`}>
            {sec.fields.map((f) => (
              <SvcFieldInput key={f.key} field={f} value={form[f.key] ?? ""} onChange={(v) => set(f.key, v)} />
            ))}
          </div>
        </div>
      ))}

      {/* 완료 체크박스는 7단계 전용 — 8단계의 완료 근거는 리포트 파일이다. */}
      {svc === 7 ? (
        <label className="stage-complete-check">
          <input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} />
          <span>Mark this stage as complete</span>
        </label>
      ) : null}
      </fieldset>

      <div className="form-actions stage-actions" style={{ marginTop: 14 }}>
        {!editable ? (
          readMode ? null : <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
        ) : (
          <button className="btn primary" disabled={busy || data.order.id === 0} onClick={save}>
            {busy ? "Working…" : "Save"}
          </button>
        )}
        <button className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        {hasSaved && editable ? (
          <button className="btn danger" disabled={busy} onClick={remove}>
            Delete
          </button>
        ) : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </div>
  );
}

// 서비스 9단계(Billing · Statement) — 청구 요금 내역 입력 → 저장 시 AR 레코드 자동 생성.
// 단계 번호는 9다. 예전엔 10을 읽고 썼는데, 백엔드는 7·8·9만 받으므로 저장이 400으로
// 떨어졌고 목록의 svc_billed(=service_info["9"])도 영영 켜지지 않았다.
function ServiceBillingForm({ data, onChanged, onClose }: { data: DocumentDetail; onChanged: () => void; onClose: () => void }) {
  const saved = data.order.service_info?.["9"] ?? {};
  const savedText = (key: string, fallback = "") => String(saved[key] ?? fallback);
  const savedItems = Array.isArray(saved.items) ? (saved.items as DocumentWorkItem[]) : [];
  const [labor, setLabor] = useState(savedText("labor_cost"));
  const [travel, setTravel] = useState(savedText("travel_cost"));
  const [material, setMaterial] = useState(savedText("material_cost"));
  const [other, setOther] = useState(savedText("other_cost"));
  const [currency, setCurrency] = useState(savedText("currency", "USD"));
  const [vatRate, setVatRate] = useState(savedText("vat_rate", "0"));
  const [items, setItems] = useState<DocumentWorkItem[]>(
    normalizeItems(savedItems.length ? savedItems : data.order.items)
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));

  const itemTotal = useMemo(() => includedRows(items).reduce((sum, item) => sum + num(item.amount), 0), [items]);
  const extraTotal = useMemo(
    () => num(labor) + num(travel) + num(material) + num(other),
    [labor, travel, material, other]
  );
  const total = itemTotal + extraTotal;
  const billed = !!data.order.service_info?.["9"];

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await saveServiceStage(data.order.id, 9, {
        labor_cost: labor,
        travel_cost: travel,
        material_cost: material,
        other_cost: other,
        currency,
        vat_rate: vatRate,
        items,
      });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm("Delete the billing entry? (the linked AR record will be removed)")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteServiceStage(data.order.id, 9);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="doc-tab">
      <div className="milestone-row" style={{ marginBottom: 12 }}>
        <span className={`ar-badge${billed ? "" : " overdue"}`}>{billed ? "Billed" : "Pending"}</span>
      </div>
      <fieldset {...fieldsetProps}>
      <div className="form-grid">
        <label className="form-field">
          <span>Currency</span>
          <CurrencyToggle value={currency} onChange={setCurrency} />
        </label>
        <Field label="VAT Rate" value={String(vatRate)} onChange={setVatRate} type="number" />
      </div>
      <ItemEditor
        items={items}
        setItems={setItems}
        packing={false}
        currency={currency}
        tableId="svc-billing-items"
        headerActions={
          <button className="btn sm" disabled={busy} onClick={() => setItems(normalizeItems(data.order.items))}>
            Load order items
          </button>
        }
      />
      <div className="sub-h" style={{ marginTop: 14 }}>Additional cost</div>
      <div className="form-grid">
        <Field label="Labor cost" value={String(labor)} onChange={setLabor} type="number" />
        <Field label="Travel cost" value={String(travel)} onChange={setTravel} type="number" />
        <Field label="Material cost" value={String(material)} onChange={setMaterial} type="number" />
        <Field label="Other cost" value={String(other)} onChange={setOther} type="number" />
      </div>
      </fieldset>
      <div className="form-actions stage-actions" style={{ marginTop: 14 }}>
        {!editable ? (
          readMode ? null : <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
        ) : (
          <button className="btn primary" disabled={busy || data.order.id === 0} onClick={save}>
            {busy ? "Working…" : "Save billing + register AR"}
          </button>
        )}
        <span className="hint-inline">Total {dualCurrencyText(total, currency)} · {fxRateText()}</span>
        {billed && editable ? (
          <button className="btn danger" disabled={busy} onClick={remove} style={{ marginLeft: "auto" }}>
            Delete
          </button>
        ) : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
      <p className="hint-inline" style={{ display: "block", marginTop: 6 }}>
        Saving creates/updates the AR record for this order; collection & payment are tracked in the <b>AR</b> menu.
      </p>
    </div>
  );
}

// 서비스 단계 입력 필드 1개(텍스트/날짜/숫자/멀티라인/셀렉트).
function SvcFieldInput({
  field,
  value,
  onChange,
}: {
  field: SvcField;
  value: string;
  onChange: (v: string) => void;
}) {
  if (field.type === "textarea") {
    // 여러 줄 칸은 한 줄을 통째로 쓴다. 높이는 값의 성격에 따라 — 스페어 목록·작업내역은
    // 78px 이면 세 줄 만에 잘려 안쪽 스크롤이 생겼다.
    return (
      <label className="form-field form-field--full">
        <span>{field.label}</span>
        <textarea
          className={`po-textarea ${field.tall ? "mid" : "small"}`}
          value={value}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    );
  }
  const spanCls = field.span === 2 ? " form-field--span2" : "";
  if (field.type === "select") {
    return (
      <label className={`form-field${spanCls}`}>
        <span>{field.label}</span>
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select…</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <Field
      label={field.label}
      value={value}
      onChange={onChange}
      type={field.type ?? "text"}
      placeholder={field.placeholder}
      span2={field.span === 2}
    />
  );
}

/** 8단계 머리의 한 줄 요약 — 7단계에 적어 둔 종류·장소·예정 기간.
 *  리포트를 쓰는 사람이 "무슨 일로 어디에 갔는지"를 보려고 단계를 오가지 않게 한다. */
function ServiceContextLine({ s7 }: { s7: Record<string, unknown> }) {
  const str = (k: string) => String(s7[k] ?? "").trim();
  const from = str("scheduled_from");
  const to = str("scheduled_to");
  const period = from && to && from !== to ? `${from} ~ ${to}` : from || to;
  const parts = [str("service_type"), str("location"), period].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p className="hint-inline svc-context" style={{ display: "block", marginBottom: 12 }}>
      From stage 7 — {parts.join(" · ")}
    </p>
  );
}

// 오더 작업 모달 — 클릭한 문서 한 종류의 편집기만 띄운다(다른 단계 탭은 보이지 않음).
// 문서 편집기 본문(모달 없음) — 상세 로드 후 종류별 편집기 렌더. 행 클릭·신규 추가 공용.
function DocEditorContent({
  orderId,
  kind,
  onChanged,
  hideInfo,
}: {
  orderId: number;
  kind: DocKind;
  onChanged: () => void;
  hideInfo?: boolean;
}) {
  const [data, setData] = useState<DocumentDetail | null>(orderId ? null : emptyDocDetail());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function load() {
    if (!orderId) {
      setData(emptyDocDetail()); // 오더 미선택 → 빈 폼
      return;
    }
    setLoading(true);
    setError(null);
    fetchDocumentDetail(orderId)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Error"))
      .finally(() => setLoading(false));
  }

  useEffect(load, [orderId]);

  function afterChange() {
    load();
    onChanged();
  }

  return (
    <>
      {error ? <div className="state error">API error: {error}</div> : null}
      {loading && !data ? <div className="state">Loading details…</div> : null}
      {data ? (
        <>
          {hideInfo ? null : <DocOrderInfo order={data.order} />}
          {kind === "pi" ? (
            <ProformaInvoiceTab key={`pi-${data.order.id}-${data.pi?.id ?? 0}`} data={data} onChanged={afterChange} target={{ orderId: data.order.id }} />
          ) : kind === "spi" ? (
            <ServiceProformaInvoiceTab key={`spi-${data.order.id}-${data.pi?.id ?? 0}`} data={data} onChanged={afterChange} target={{ orderId: data.order.id }} />
          ) : kind === "ci" || kind === "sm" || kind === "pl" ? (
            <PackageDocs kind={kind} data={data} onChanged={afterChange} />
          ) : kind === "frt" ? (
            <FreightPanel rfqId={data.order.rfq_id ?? 0} orderId={data.order.id} canEdit={canEditDoc(data)}
                          carriers={CARRIER_OPTIONS.filter((c) => c !== "TBD")} onChanged={onChanged} />
          ) : kind === "pod" ? (
            <PodTab key={`pod-${data.order.id}`} data={data} onChanged={afterChange} rule={incotermRule((data.order.doc_defaults?.incoterms || "").trim())} carriers={CARRIER_OPTIONS.filter((c) => c !== "TBD")} canEdit={canEditDoc(data)} />
          ) : (
            <TaxInvoiceTab key={`tax-${data.order.id}-${data.tax?.id ?? 0}`} data={data} onChanged={afterChange} />
          )}
        </>
      ) : null}
    </>
  );
}

// ── 포장(패키지)별 분리 발행 ─────────────────────────────────────────────────
// 한 P/O 를 여러 포장으로 나눠 보내면 포장마다 CI·PL·Shipping Mark 를 따로 낸다(2026-11-17).
// CI 한 벌 = 포장 하나, PL·Shipping Mark 는 그 CI 에 딸린다. 첫 벌이 대표 CI —
// 9단계 세금계산서·AR 은 대표 CI 에 붙는다(청구는 P/O 하나에 한 번).
export type PkgSel = {
  /** 고른 CI id(새 포장 작성 중이면 0). */
  ciId: number;
  /** 몇 번째 포장(1부터). 번호 자동 규칙(-CI-2, -PL-2)에 쓴다. */
  setNo: number;
  isNew: boolean;
  /** 새 포장 CI 의 초기값(당사자·운송·조건)을 빌려 올 대표 CI. */
  template: DocumentDetail["ci"];
};

// CI·PL·Shipping Mark 탭은 탭을 바꿀 때마다 새로 그려진다 — 고른 포장을 오더별로 기억한다.
const pkgChoice = new Map<number, number | "new">();

function PackageDocs({ kind, data, onChanged }: { kind: "ci" | "sm" | "pl"; data: DocumentDetail; onChanged: () => void }) {
  const cis = data.cis ?? (data.ci ? [{ ...data.ci, pl: data.pl }] : []);
  const [sel, setSelState] = useState<number | "new">(() => {
    const v = pkgChoice.get(data.order.id);
    if (v === "new" && kind === "ci") return "new";
    return typeof v === "number" && cis.some((c) => c.id === v) ? v : (cis[0]?.id ?? 0);
  });
  // 새 포장 CI 를 저장하고 다시 불러오면 그 CI 를 고른 상태로 둔다.
  const prevCount = useRef(cis.length);
  useEffect(() => {
    if (cis.length > prevCount.current && sel === "new") setSel(cis[cis.length - 1].id);
    else if (typeof sel === "number" && sel && !cis.some((c) => c.id === sel)) setSel(cis[0]?.id ?? 0);
    prevCount.current = cis.length;
  }, [cis.length]); // eslint-disable-line react-hooks/exhaustive-deps
  function setSel(v: number | "new") {
    pkgChoice.set(data.order.id, v);
    setSelState(v);
  }

  const isNew = sel === "new" || cis.length === 0;
  const idx = isNew ? -1 : Math.max(0, cis.findIndex((c) => c.id === sel));
  const cur = isNew ? null : cis[idx];
  const pkg: PkgSel = {
    ciId: cur?.id ?? 0,
    setNo: isNew ? cis.length + 1 : idx + 1,
    isNew: cis.length > 0 && isNew,
    template: cis[0] ?? null,
  };
  const view: DocumentDetail = cur ? { ...data, ci: cur, pl: cur.pl } : { ...data, ci: null, pl: null };
  const canSplit = kind === "ci" && cis.length > 0 && data.order.id > 0 && canEditDoc(data);
  const showBar = cis.length > 1 || sel === "new" || canSplit;

  return (
    <>
      {showBar ? (
        <div className="pkg-bar" role="tablist" aria-label="Packages">
          <span className="pkg-bar-label">Packages</span>
          {cis.map((c, i) => (
            <button
              key={c.id}
              type="button"
              className={`pkg-chip${!isNew && c.id === cur?.id ? " on" : ""}`}
              onClick={() => setSel(c.id)}
              title={i === 0 ? "Main CI — the tax invoice / billing (stage 9) is attached to this one" : undefined}
            >
              #{i + 1} · {c.ci_no || "CI"}{c.pl ? " · PL ✓" : ""}
            </button>
          ))}
          {sel === "new" ? (
            <button type="button" className="pkg-chip on">#{cis.length + 1} · new</button>
          ) : null}
          {canSplit && sel !== "new" ? (
            <button
              type="button"
              className="pkg-chip add"
              onClick={() => setSel("new")}
              title="Shipping in several packages? Issue a separate Commercial Invoice + Packing List for the next package"
            >
              ＋ Add package (separate CI · PL)
            </button>
          ) : null}
          {sel === "new" ? (
            <span className="hint-inline">
              New package — items not yet on any CI are loaded. Save to create its CI, then fill its Packing List / Shipping Mark.
            </span>
          ) : cis.length > 1 ? (
            <span className="hint-inline">Each package has its own CI · PL · Shipping Mark. Billing (stage 9) uses #1.</span>
          ) : null}
        </div>
      ) : null}
      {kind === "ci" ? (
        <CommercialInvoiceTab key={`ci-${data.order.id}-${pkg.ciId}-${pkg.isNew}`} data={view} pkg={pkg} onChanged={onChanged} />
      ) : kind === "sm" ? (
        <ShippingMarksTab key={`sm-${data.order.id}-${pkg.ciId}`} data={view} pkg={pkg} onChanged={onChanged} />
      ) : (
        <PackingListTab key={`pl-${data.order.id}-${pkg.ciId}-${view.pl?.id ?? 0}`} data={view} pkg={pkg} onChanged={onChanged} />
      )}
    </>
  );
}

// ── 포장별 금액 나누기 — 오더 전체 대비 다른 포장 CI 에 넣은 몫과 남은 금액 ───────────────
type ChargeKey = "items" | "discount" | "charges" | "total";
type Money = Record<ChargeKey, number>;
const SPLIT_ROWS: { key: ChargeKey; label: string }[] = [
  { key: "items", label: "Items total" },
  { key: "discount", label: "Discount (−)" },
  { key: "charges", label: "Freight, Packing, Insurance, etc." },
  { key: "total", label: "Total invoice value" },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 문서 한 장의 금액 — 발행 PDF 와 같은 계산(제외 행 빼고, 할인 차감, VAT 가산). */
function invoiceMoney(items: DocumentWorkItem[] | undefined, terms: Record<string, string> | undefined, vatRate: number | string): Money {
  const { goods, other } = splitCarry(items || []);
  const it = includedRows(goods).reduce((s, i) => s + num(i.amount), 0);
  const d = Math.abs(num(terms?.discount));
  const ch = num(terms?.freight) + num(terms?.packing) + num(terms?.insurance);
  const base = it - d + ch;
  return { items: it, discount: d, charges: ch, total: base * (1 + num(vatRate) / 100) + other };
}

type PackageSplit = {
  /** 여러 포장일 때만 패널을 보인다. */
  show: boolean;
  /** 오더 전체 금액의 출처 — PI 가 있으면 PI(운임 등 부대비용까지 실린 한 장), 없으면 P/O. */
  wholeFrom: "PI" | "P/O";
  /** 오더 전체. 모르는 칸(P/O 에는 운임 등이 없다)은 null. */
  whole: Record<ChargeKey, number | null>;
  /** 이 CI 를 뺀 다른 포장 CI 들의 합. */
  others: Money;
  otherCount: number;
  /** 이 CI 를 넣기 전의 남은 금액(= 전체 − 다른 CI). 전체를 모르면 null. */
  remainingBefore: Record<ChargeKey, number | null>;
};

function packageSplit(data: DocumentDetail, ciId: number): PackageSplit {
  const cis = data.cis || [];
  const others = cis.filter((c) => c.id !== ciId);
  const sum: Money = { items: 0, discount: 0, charges: 0, total: 0 };
  for (const c of others) {
    const m = invoiceMoney(c.items, c.terms, c.vat_rate);
    for (const k of Object.keys(sum) as ChargeKey[]) sum[k] += m[k];
  }
  let whole: Record<ChargeKey, number | null>;
  let wholeFrom: "PI" | "P/O";
  if (data.pi) {
    whole = invoiceMoney(data.pi.items, data.pi.terms, data.pi.vat_rate);
    wholeFrom = "PI";
  } else {
    const it = includedRows(data.order.items || []).reduce((s, i) => s + num(i.amount), 0);
    const d = Math.abs(num(data.order.doc_defaults?.discount));
    // P/O 에는 운임·포장비·보험료가 없다 — 모르는 값으로 두고, 총액도 부대비용을 모르니 비운다.
    whole = { items: it, discount: d, charges: null, total: null };
    wholeFrom = "P/O";
  }
  const remainingBefore = Object.fromEntries(
    (Object.keys(sum) as ChargeKey[]).map((k) => [k, whole[k] == null ? null : (whole[k] as number) - sum[k]]),
  ) as Record<ChargeKey, number | null>;
  return { show: cis.length > 1, wholeFrom, whole, others: sum, otherCount: others.length, remainingBefore };
}

function PackageSplitPanel({ split, current, currency }: { split: PackageSplit; current: Money; currency: string }) {
  const f = (n: number | null) =>
    n == null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return (
    <div className="pkg-split">
      <div className="pkg-split-head">
        <b>Split across packages</b>
        <span className="hint-inline">
          Whole order = {split.wholeFrom === "PI" ? "Proforma Invoice" : "customer P/O (charges unknown — add them on the PI)"} ·
          “Left” = whole − other packages − this CI. Amounts in {currency}.
        </span>
      </div>
      <table className="pkg-split-table">
        <thead>
          <tr>
            <th />
            <th>Whole order ({split.wholeFrom})</th>
            <th>Other packages ({split.otherCount})</th>
            <th>This CI</th>
            <th>Left</th>
          </tr>
        </thead>
        <tbody>
          {SPLIT_ROWS.map(({ key, label }) => {
            const rb = split.remainingBefore[key];
            const left = rb == null ? null : round2(rb - current[key]);
            const state = left == null ? "" : Math.abs(left) < 0.005 ? " ok" : left < 0 ? " over" : " open";
            return (
              <tr key={key} className={key === "total" ? "grand" : undefined}>
                <th>{label}</th>
                <td>{f(split.whole[key] == null ? null : round2(split.whole[key] as number))}</td>
                <td>{f(round2(split.others[key]))}</td>
                <td>{f(round2(current[key]))}</td>
                <td className={`left${state}`}>
                  {left == null ? "—" : Math.abs(left) < 0.005 ? "0 ✓" : f(left)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// 오더 작업 모달(행 클릭 수정용).
function DocEditorModal({
  orderId,
  kind,
  projectNo,
  onClose,
  onChanged,
  inline,
}: {
  orderId: number;
  kind: DocKind;
  projectNo?: string;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const title = `${KIND_CFG[kind].label}${projectNo ? ` — ${projectNo}` : ""}`;
  return (
    <Modal title={<ModalTitle label={title} projectNo={projectNo} />} onClose={onClose} wide inline={inline}>
      <DocEditorContent orderId={orderId} kind={kind} onChanged={onChanged} hideInfo={inline} />
    </Modal>
  );
}

/** 4단계(Quote Sent)의 Proforma Invoice 탭 — 7단계와 **같은 한 장**을 같은 편집기로 연다.
 *
 *  고객이 선급금을 치르려면 P/O 를 내기 전에 PI 부터 필요할 때가 있어 견적 단계에도 둔다.
 *  그때는 아직 오더가 없으므로 저장 대상이 오더가 아니라 프로젝트(딜)다 — 서버가 그 PI 를
 *  딜에 달아 두었다가 고객 P/O 가 등록되면 오더에 붙이므로, 7단계에서 열면 여기서 쓰던
 *  문서가 그대로 나온다(반대도 같다). 편집 권한은 7단계와 같은 문서 권한을 따른다 —
 *  단계가 다를 뿐 만지는 문서가 같기 때문이다. */
export function ProjectProformaInvoice({
  rfqId,
  onChanged,
  quotationId,
}: {
  rfqId: number;
  /** 상위(프로젝트 팝업)의 새로고침 — 저장이 단계 칩·목록에 바로 반영되게 한다. */
  onChanged?: () => void;
  /** 4단계에서 보고 있는 견적 탭 — P/O 전 새 PI 는 이 견적 품목으로 시작한다. */
  quotationId?: number;
}) {
  const [data, setData] = useState<DocumentDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function load() {
    if (!rfqId) return;
    setLoading(true);
    setError(null);
    // 견적 탭마다 그 견적의 PI — 견적이 여러 장(→ P/O 여러 건)인 딜은 P/O 전 PI 도 견적마다 따로다.
    fetchProjectDocContext(rfqId, quotationId)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Error"))
      .finally(() => setLoading(false));
  }

  useEffect(load, [rfqId, quotationId]);

  function afterChange() {
    invalidateCache("dashboard");
    invalidateCache("pipeline");
    invalidateCache("documents:overview");
    load();
    onChanged?.();
  }

  if (error) return <div className="state error">API error: {error}</div>;
  if (!data) return <div className="state">{loading ? "Loading details…" : ""}</div>;
  // 서비스 딜은 7단계와 마찬가지로 서비스 서식(작업 내용·장소·인원)으로 받는다.
  const service = data.order.work_type === "서비스";
  const key = `ppi-${data.order.id}-${data.pi?.id ?? 0}-${quotationId ?? 0}`;
  // P/O 전·저장 전 PI 는 서버의 "대표 견적" 대신 지금 보고 있는 견적 탭으로 시작한다 —
  // 한 딜에 견적서가 여러 장이고 품목 범위가 서로 다를 수 있다.
  const prefQ = !data.order.id && !data.pi ? data.pi_sources?.quotes.find((q) => q.id === quotationId) : undefined;
  const view: DocumentDetail = prefQ
    ? {
        ...data,
        order: {
          ...data.order,
          items: prefQ.items,
          quotation_no: prefQ.label,
          doc_defaults: { ...(data.order.doc_defaults || {}), currency: prefQ.currency, discount: prefQ.discount } as typeof data.order.doc_defaults,
        },
      }
    : data;
  const target = { rfqId, quotationId };
  return (
    <>
      {data.order.id ? (
        <div className="hint-inline doc-link-note">
          This PI belongs to customer P/O <b>{data.order.po_no || `#${data.order.id}`}</b> — the same document opens in stage 7 for that P/O.
        </div>
      ) : null}
      {service ? (
        <ServiceProformaInvoiceTab key={key} data={view} onChanged={afterChange} target={target} />
      ) : (
        <ProformaInvoiceTab key={key} data={view} onChanged={afterChange} target={target} preferQuoteId={quotationId} />
      )}
    </>
  );
}

/** Incoterms 2020 규칙별 인도 지점 — 매도인(우리) 위험·책임이 끝나는 곳과 그 증빙.
 *  "EXW (Ex Works)" 처럼 라벨이 붙어 와도 앞 3글자 코드로 찾는다. */
function incotermRule(
  incoterms: string
): { point: string; evidence: string; placeHint: string; partyHint: string } | null {
  const code = incoterms.trim().slice(0, 3).toUpperCase();
  const sea = (point: string) => ({
    point,
    evidence: "On-board B/L or mate's receipt",
    placeHint: "Port of loading",
    partyHint: "Vessel / shipping line",
  });
  const carrier = (point: string) => ({
    point,
    evidence: "Transport document (B/L · AWB · CMR) or forwarder's receipt",
    placeHint: "Place of handover to carrier",
    partyHint: "Carrier / forwarder",
  });
  const dest = (point: string) => ({
    point,
    evidence: "Signed POD / delivery note from consignee",
    placeHint: "Named destination",
    partyHint: "Consignee / buyer's agent",
  });
  switch (code) {
    case "EXW":
      return {
        point: "Goods placed at the buyer's disposal at our / vendor's premises (not loaded).",
        evidence: "Pickup receipt signed by buyer's carrier",
        placeHint: "Our / vendor's warehouse",
        partyHint: "Buyer / buyer's carrier",
      };
    case "FCA":
      return carrier("Goods handed to the buyer's nominated carrier at the named place.");
    case "CPT":
      return carrier("Goods handed to the first carrier (we pay freight to destination; risk passes here).");
    case "CIP":
      return carrier("Goods handed to the first carrier (we pay freight + insurance; risk passes here).");
    case "FAS":
      return { ...sea("Goods placed alongside the vessel at the port of loading."), evidence: "Dock receipt / mate's receipt" };
    case "FOB":
      return sea("Goods loaded on board the vessel at the port of loading.");
    case "CFR":
    case "CNF":
      return sea("Goods on board at the port of loading (we pay freight; risk passes on loading).");
    case "CIF":
      return sea("Goods on board at the port of loading (we pay freight + insurance; risk passes on loading).");
    case "DAP":
      return dest("Goods arrive at the named destination, ready for unloading.");
    case "DPU":
      return dest("Goods unloaded at the named destination.");
    case "DDP":
      return dest("Goods delivered at the named destination, import-cleared and duties paid.");
    default:
      return null;
  }
}

function OrderMilestones({ data, onChanged }: { data: DocumentDetail; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable } = useEditGate(canEditDoc(data));

  async function toggle(field: "consignee_confirmed_date" | "vendor_docs_sent_date", value: boolean) {
    setBusy(true);
    try {
      await updateDocumentMilestone(data.order.id, field, value);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="milestone-row">
      <button
        className="btn"
        disabled={busy || !editable}
        onClick={() => toggle("consignee_confirmed_date", !data.order.consignee_confirmed_date)}
      >
        Customer confirmed {data.order.consignee_confirmed_date || "pending"}
      </button>
      <button
        className="btn"
        disabled={busy || !editable}
        onClick={() => toggle("vendor_docs_sent_date", !data.order.vendor_docs_sent_date)}
      >
        Vendor docs confirmed {data.order.vendor_docs_sent_date || "pending"}
      </button>
    </div>
  );
}

/** PI 번호 자동값 — 앞 단계 문서번호 + "-PI".
 *  7단계는 고객 P/O 번호, 4단계는 아직 P/O 가 없으므로 고객 견적번호를 앞에 세운다. */
/**
 * PI "Load…" 고르기 창 — 딜의 고객 P/O 전부와 고객 견적 전부에서 하나를 골라 그 품목(줄 선택)을
 * PI 로 불러온다. 견적서마다 품목 범위가 다르고 P/O 도 일부씩 오므로 대표 문서 하나로는 못 정한다.
 */
function PiSourcePickModal({
  sources,
  initialKey,
  hasItems,
  onLoad,
  onClose,
  title = "Load items into Proforma Invoice",
  hint = "Pick a customer P/O (or, before the P/O, a quotation) and the lines to invoice.",
  lineNote,
}: {
  sources: { orders: PiSource[]; quotes: PiSource[] };
  initialKey: string;
  hasItems: boolean;
  title?: string;
  hint?: string;
  /** 줄 옆에 붙일 표시(예: 이미 다른 포장 CI 에 실림) — 값이 있으면 기본 선택에서 뺀다. */
  lineNote?: (it: DocumentWorkItem) => string | null;
  onLoad: (src: PiSource, kind: "order" | "quote", rows: DocumentWorkItem[], append: boolean) => void;
  onClose: () => void;
}) {
  const all = [
    ...sources.orders.map((s) => ({ key: `order:${s.id}`, kind: "order" as const, s })),
    ...sources.quotes.map((s) => ({ key: `quote:${s.id}`, kind: "quote" as const, s })),
  ];
  const [key, setKey] = useState(all.some((x) => x.key === initialKey) ? initialKey : all[0]?.key ?? "");
  const cur = all.find((x) => x.key === key) ?? null;
  const rows = cur ? cur.s.items || [] : [];
  const defaultPicked = (rs: DocumentWorkItem[]) =>
    new Set(rs.map((it, i) => (it.excluded || lineNote?.(it) ? -1 : i)).filter((i) => i >= 0));
  const [picked, setPicked] = useState<Set<number>>(() => defaultPicked(rows));
  const [append, setAppend] = useState(false);
  useEffect(() => {
    setPicked(defaultPicked(cur ? cur.s.items || [] : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const allOn = rows.length > 0 && rows.every((_, i) => picked.has(i));
  const total = (items: DocumentWorkItem[], only?: Set<number>) =>
    items.reduce((s, it, i) => s + ((only ? only.has(i) : !it.excluded) ? num(it.amount) : 0), 0);
  const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  function toggle(i: number) {
    setPicked((prev) => {
      const n = new Set(prev);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }

  return (
    <Modal title={title} onClose={onClose} form wide>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%" }}>
        <div className="hint-inline">{hint}</div>
        <div style={{ overflowX: "auto" }}>
          <table className="mini" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th style={{ width: 28 }} />
                <th>Source</th>
                <th>No.</th>
                <th>Date</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Items</th>
                <th style={{ textAlign: "right" }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {all.map((x) => (
                <tr
                  key={x.key}
                  onClick={() => setKey(x.key)}
                  style={{ cursor: "pointer", background: x.key === key ? "var(--accent-soft, #eef4ff)" : undefined }}
                >
                  <td><input type="radio" checked={x.key === key} onChange={() => setKey(x.key)} /></td>
                  <td>{x.kind === "order" ? "Customer P/O" : "Quotation"}</td>
                  <td><b>{x.s.label}</b></td>
                  <td>{x.kind === "quote" && x.s.sent_date ? `${x.s.date || "—"} · sent ${x.s.sent_date}` : x.s.date || "—"}</td>
                  <td>{tr(x.s.status)}</td>
                  <td style={{ textAlign: "right" }}>{(x.s.items || []).filter((it) => !it.excluded).length}</td>
                  <td style={{ textAlign: "right" }}>{x.s.currency} {fmt(total(x.s.items || []))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {cur ? (
          <div style={{ overflowX: "auto", maxHeight: "50vh", overflowY: "auto" }}>
            <table className="mini" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th style={{ width: 28 }}>
                    <input
                      type="checkbox"
                      checked={allOn}
                      onChange={() => setPicked(allOn ? new Set() : new Set(rows.map((_, i) => i)))}
                    />
                  </th>
                  <th>Part No.</th>
                  <th>Description</th>
                  <th style={{ textAlign: "right" }}>Qty</th>
                  <th>Unit</th>
                  <th style={{ textAlign: "right" }}>Unit price</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((it, i) => (
                  <tr key={i} onClick={() => toggle(i)} style={{ cursor: "pointer", opacity: picked.has(i) ? 1 : 0.55 }}>
                    <td>
                      <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} onClick={(e) => e.stopPropagation()} />
                    </td>
                    <td>{it.part_no}</td>
                    <td>
                      {it.description}
                      {it.excluded ? <span className="hint-inline"> · excluded in source</span> : null}
                      {lineNote?.(it) ? <span className="hint-inline"> · {lineNote(it)}</span> : null}
                    </td>
                    <td style={{ textAlign: "right" }}>{it.qty}</td>
                    <td>{it.unit}</td>
                    <td style={{ textAlign: "right" }}>{it.unit_price == null ? "" : fmt(num(it.unit_price))}</td>
                    <td style={{ textAlign: "right" }}>{it.amount == null ? "" : fmt(num(it.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="hint-inline">No customer P/O or quotation in this project yet.</div>
        )}
        <div className="form-actions" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span><b>{picked.size}</b> line(s) · {cur?.s.currency} {fmt(total(rows, picked))}</span>
          {hasItems ? (
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={append} onChange={(e) => setAppend(e.target.checked)} />
              Append to current items (instead of replacing)
            </label>
          ) : null}
          <button
            className="btn primary"
            disabled={!cur || picked.size === 0}
            onClick={() =>
              cur && onLoad(cur.s, cur.kind, rows.filter((_, i) => picked.has(i)).map((it) => ({ ...it, excluded: undefined })), append)
            }
          >
            Load {picked.size} line(s)
          </button>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

/** 문서 줄 같음 판정 — 라인 ID 우선, 없으면 품번+품명. */
function ciLineKey(it: DocumentWorkItem): string {
  const lid = (it.lid || "").trim();
  if (lid) return `lid:${lid}`;
  return `pn:${(it.part_no || "").trim().toLowerCase()}|${(it.description || "").trim().toLowerCase()}`;
}

function docAutoPiNo(data: DocumentDetail): string {
  const base = data.order.po_no || data.order.quotation_no || "";
  return base ? `${base}-PI` : "";
}

// Proforma Invoice(선택) — 선적 전 발행하는 견적성 송장. Commercial Invoice 와 동일한
// Basic info + Item list 구성이나 별도 레코드(pi)에 저장되며 하위 문서를 만들지 않는다.
function ProformaInvoiceTab({
  data,
  onChanged,
  target,
  preferQuoteId,
}: {
  data: DocumentDetail;
  /** 4단계에서 보고 있는 견적 탭 — P/O 전 Load 창의 기본 선택. */
  preferQuoteId?: number;
  onChanged: () => void;
  /** 저장·발행 대상 — 7단계는 오더, 4단계는 아직 오더가 없어 프로젝트(딜). 서버가 같은 한 장으로 잇는다. */
  target: DocTarget;
}) {
  // PI 번호 자동생성 규칙 = P/O 번호 + "-PI" (Commercial Invoice 의 "-CI" 와 같은 방식).
  // 4단계에선 아직 P/O 가 없어 견적번호를 대신 쓴다 — 규칙("<앞 문서번호>-PI")은 그대로다.
  const autoPiNo = docAutoPiNo(data);
  const [piNo, setPiNo] = useState(data.pi?.pi_no || autoPiNo);
  const [piMode, setPiMode] = useState<"auto" | "manual">(
    data.pi?.pi_no && data.pi.pi_no !== autoPiNo ? "manual" : "auto",
  );
  const [date, setDate] = useState(data.pi?.date || today());
  // 통화·거래조건·선적 장소는 상위 단계(고객 P/O·견적)에서 정한 값을 이어받는다(빈 칸만).
  const [currency, setCurrency] = useState(data.pi?.currency || data.order.doc_defaults?.currency || "USD");
  const [vatRate, setVatRate] = useState(data.pi?.vat_rate ?? 0);
  // 문서 기본 HS = **저장된 기본값**(shipping.hs_code). 저장된 문서가 있는데 첫 줄 코드를 기본값으로
  // 삼으면, 그 코드와 같은 줄을 모두 빈칸(=기본값)으로 바꾼 뒤 기본값은 저장된 빈 값으로 덮여
  // 줄별 HS 가 화면에서 사라지고 다시 저장하면 지워진다(2026-11-17 P-049). 새 문서일 때만 첫 줄에서 고른다.
  const firstHs = data.pi
    ? (data.pi.shipping?.hs_code || "")
    : (data.order.items || []).find((i) => i.hs_code)?.hs_code || "";
  const [items, setItems] = useState<DocumentWorkItem[]>(lineHsItems(data.pi?.items || data.order.items, firstHs));
  function initialTerms(): Record<string, string> {
    return docDefaultTerms(data.order, data.pi?.terms);
  }
  function initialShipping(): Record<string, string> {
    return fillMarkBlanks({
      hs_code: firstHs,
      ...defaultMarkFields(data.order),
      ...docDefaultShipping(data.order, initialTerms().incoterms || "", data.pi?.shipping),
    }, data.order);
  }
  const [shipping, setShipping] = useState<Record<string, string>>(initialShipping());
  const [terms, setTerms] = useState<Record<string, string>>(initialTerms());
  // 총액 할인(양수 금액) — 저장값이 없으면 견적의 할인액(doc_defaults.discount)을 이어받는다.
  const initialDiscount = () => data.pi?.terms?.discount ?? data.order.doc_defaults?.discount ?? "";
  const [discount, setDiscount] = useState<string>(initialDiscount());
  const [freight, setFreight] = useState(data.pi?.terms?.freight || "");
  const [packing, setPacking] = useState(data.pi?.terms?.packing || "");
  const [insurance, setInsurance] = useState(data.pi?.terms?.insurance || "");
  const [busy, setBusy] = useState(false);
  const [pickOpen, setPickOpen] = useState(false); // Load P/O… / Load quote… 고르기 창
  // Total invoice value = 품목 소계 + Freight + Packing + Insurance + VAT (선적 전 견적성 송장).
  // 소계는 문서에서 제외한 행을 뺀 금액(발행 PDF·Excel 과 같은 기준).
  // 미수 이월 줄(carry_ar_id)은 품목표에서 빼 VAT 아래 "Other" 로 — 할인·VAT 계산에도 넣지 않는다.
  const { goods, carry, other } = useMemo(() => splitCarry(items), [items]);
  const setGoods = (next: DocumentWorkItem[]) => setItems([...next, ...carry]);
  const subtotal = useMemo(() => includedRows(goods).reduce((sum, i) => sum + num(i.amount), 0), [goods]);
  const extras = num(freight) + num(packing) + num(insurance) - Math.abs(num(discount));
  const vatAmount = (subtotal + extras) * (num(vatRate) / 100);
  const totalInvoiceValue = subtotal + extras + vatAmount + other;
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));
  // 저장 가능 대상인가 — 7단계는 오더가 있어야 하고, 4단계(프로젝트 대상)는 오더 전에도 저장한다.
  const canSave = "rfqId" in target || data.order.id > 0;

  async function save() {
    setBusy(true);
    try {
      // 줄에 적은 HS Code 가 우선, 빈 줄은 문서 기본값.
      const outItems = items.map((it) => ({ ...it, hs_code: it.carry_ar_id ? "" : it.hs_code || shipping.hs_code || "" }));
      const outShipping = { ...shipping, shipping_marks: composeShippingMarks(shipping) };
      const outTerms = { ...terms, discount, freight, packing, insurance };
      await saveProformaInvoice(target, { pi_no: piNo, date, currency, vat_rate: vatRate, items: outItems, shipping: outShipping, terms: outTerms });
      promptDriveSave(docDriveReqFor(target, data, "pi", piNo));
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setPiNo(data.pi?.pi_no || autoPiNo);
    setPiMode(data.pi?.pi_no && data.pi.pi_no !== autoPiNo ? "manual" : "auto");
    setDate(data.pi?.date || today());
    setCurrency(data.pi?.currency || data.order.doc_defaults?.currency || "USD");
    setVatRate(data.pi?.vat_rate ?? 0);
    setItems(lineHsItems(data.pi?.items || data.order.items, firstHs));
    setShipping(initialShipping());
    setTerms(initialTerms());
    setDiscount(initialDiscount());
    setFreight(data.pi?.terms?.freight || "");
    setPacking(data.pi?.terms?.packing || "");
    setInsurance(data.pi?.terms?.insurance || "");
  }

  async function del() {
    if (!data.pi) return;
    if (!confirm("Delete this Proforma Invoice?")) return;
    setBusy(true);
    try {
      await deleteProformaInvoice(target);
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="doc-tab">
      <fieldset {...fieldsetProps}>
      <div className="doc-cols">
      <div className="doc-col">
      {/* 입력 순서·이름은 발행되는 Proforma Invoice 서식 그대로. */}
      <div className="sub-h" style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <span>Invoice information</span>
        <span className="hint-inline" style={{ fontWeight: 400 }}>
          <b>Optional</b> pre-shipment document · saved independently of the Commercial Invoice
        </span>
      </div>
      <div className="form-grid doc-form-grid">
        <label className="form-field">
          <span>Invoice No.</span>
          {piMode === "auto" ? (
            <select value="auto" onChange={(e) => { if (e.target.value === "manual") setPiMode("manual"); }}>
              <option value="auto">{autoPiNo ? `${autoPiNo} (auto)` : "Auto-generate"}</option>
              <option value="manual">Manual entry…</option>
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input value={piNo} onChange={(e) => setPiNo(e.target.value)} placeholder="PI No.…" autoFocus style={{ flex: 1 }} />
              <button type="button" className="btn sm" onClick={() => { setPiMode("auto"); setPiNo(autoPiNo); }} title="Use auto number">auto</button>
            </div>
          )}
        </label>
        <Field label="Invoice Date" value={date} onChange={setDate} type="date" />
        <ReadonlyField label="PO No." value={data.order.po_no || ""} />
      </div>
      <PartiesSection order={data.order} shipping={shipping} setShipping={setShipping} buyerOnly />
      <p className="hint-inline" style={{ marginTop: 6 }}>
        Leave a buyer field empty to print the grey value — the contact registered for this deal on the RFQ, with the rest
        from the customer master.
      </p>
      <div className="sub-h doc-sec-h">Shipping information</div>
      <div className="form-grid doc-form-grid">
        <ShippingFields shipping={shipping} setShipping={setShipping} terms={terms} setTerms={setTerms} />
        <label className="form-field">
          <span>Currency</span>
          <CurrencyToggle value={currency} onChange={setCurrency} />
        </label>
        <VatRateSelect value={String(vatRate)} onChange={(v) => setVatRate(num(v))} />
        <HsCodeField value={shipping.hs_code || ""} onChange={(v) => setShipping({ ...shipping, hs_code: v })} items={includedRows(goods)} docNo={data.pi?.pi_no || ""} onApplyLines={(byNo) => setGoods(applyLineHs(goods, byNo))} />
      </div>
      <DocDefaultsHint order={data.order} />
      </div>
      </div>
      <CarryOverBanner rfqId={data.order.rfq_id} items={items} setItems={setItems} currency={currency} editable={editable} setTerms={setTerms} />
      <ItemEditor
        items={goods}
        setItems={setGoods}
        packing={false}
        currency={currency}
        tableId="pi-items"
        hsDefault={shipping.hs_code || ""}
        hsDocNo={data.pi?.pi_no || ""}
        decimals={decimalsOf(terms.decimals)}
        onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d == null ? "" : String(d) }))}
        headerActions={
          <button
            className="btn sm"
            disabled={busy}
            onClick={() => (data.pi_sources ? setPickOpen(true) : setGoods(normalizeItems(data.order.items)))}
            title="Pick a customer P/O or quotation of this project and the lines to invoice"
          >
            {data.order.id ? "Load P/O…" : "Load quote…"}
          </button>
        }
        // Freight/Packing/Insurance/VAT 를 품목표 tfoot 안에 넣는다(참조 양식).
        // Items total − Discount = Subtotal(할인 후 물품가) → + Freight + Packing + Insurance + VAT = Total.
        footerRows={invoiceFooterRows({ subtotal, discount, setDiscount, freight, setFreight, packing, setPacking, insurance, setInsurance, vatRate, vatAmount, totalInvoiceValue, currency, mergeCharges: true, other })}
      />
      {pickOpen && data.pi_sources ? (
        <PiSourcePickModal
          sources={data.pi_sources}
          initialKey={data.order.id ? `order:${data.order.id}` : preferQuoteId ? `quote:${preferQuoteId}` : ""}
          hasItems={goods.some((it) => (it.part_no || "").trim() || (it.description || "").trim())}
          onLoad={(src, kind, rows, append) => {
            const loaded = normalizeItems(rows);
            setGoods(append ? [...goods.filter((it) => (it.part_no || "").trim() || (it.description || "").trim()), ...loaded] : loaded);
            if (!append) {
              if (src.currency) setCurrency(src.currency);
              setDiscount(src.discount || "");
              // P/O 전 PI 의 자동 번호(<견적번호>-PI)는 고른 견적을 따른다 — 저장 전일 때만.
              if (kind === "quote" && !data.order.id && piMode === "auto" && !data.pi?.pi_no && !src.label.startsWith("Quotation #")) {
                setPiNo(`${src.label}-PI`);
              }
            }
            setPickOpen(false);
          }}
          onClose={() => setPickOpen(false)}
        />
      ) : null}
      {/* 입력 순서 = 발행 문서 순서: 합계 → REMARK → PACKING INFORMATION → BANK INFORMATION. */}
      <PiOptionalSections terms={terms} setTerms={setTerms} />
      <BankInfoSection currency={currency} />
      </fieldset>
      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left">
          <DocPreviewButton target={target} kind="pi/pdf" filename="Proforma Invoice.pdf" disabled={!data.pi} xlsxKind="pi/xlsx" />
          <DriveSaveButton rfqId={docDriveRfqId(target, data)} folder="04 INV" disabled={!data.pi}
                           build={() => docDriveReqFor(target, data, "pi", data.pi?.pi_no || piNo)} />
        </div>
        <div className="doc-actions-center">
          <span className="hint-inline">Total invoice value {dualCurrencyText(totalInvoiceValue, currency)} · {fxRateText()}</span>
        </div>
        <div className="doc-actions-right">
          {editable ? (
            <>
              {data.pi ? (
                <button className="btn danger" disabled={busy} onClick={del}>
                  Delete
                </button>
              ) : null}
              <button className="btn" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy || !canSave} onClick={save}>
                Save
              </button>
            </>
          ) : (
            <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Proforma Invoice 선택 블록 — REMARK · PACKING INFORMATION.
 *  제목 오른쪽 끝 체크박스로 켜고 끈다. 입력란은 늘 보이고, 꺼 두면 비활성(내용은 남아 있다).
 *  켠 블록만 발행 문서(PDF·Excel)의 합계 아래·BANK INFORMATION 위에 제목과 함께 찍힌다.
 *
 *  PACKING 은 입력은 세부 칸(개수·포장 종류·W×D×H·G/W·N/W)으로 받고, 문서에 찍을 문장은
 *  여기서 만들어 pi_packing_total / pi_packages 에 넣는다 — 서버(pi_optional_sections)는 그 문장만
 *  읽으므로 출력 형식은 그대로다. 세부 칸은 다시 열어 고칠 수 있게 pi_packing_rows(JSON)에 둔다.
 *  terms 가 문자열 맵이라 켜짐은 "1"/"" 로 저장한다. */
type PiPackRow = { type: string; w: string; d: string; h: string; gw: string; nw: string };
const PI_MAX_PACKAGES = 30;
const blankPack = (): PiPackRow => ({ type: "", w: "", d: "", h: "", gw: "", nw: "" });

function readPackRows(terms: Record<string, string>): PiPackRow[] {
  try {
    const v = JSON.parse(terms.pi_packing_rows || "[]");
    if (Array.isArray(v) && v.length) return v.map((x) => ({ ...blankPack(), ...(x || {}) }));
  } catch {
    /* 깨진 값이면 빈 한 줄로 시작 */
  }
  return [blankPack()];
}

/** "Wooden Case" ×2 → "2 Wooden Cases" (Box → Boxes). */
function pluralPack(n: number, word: string): string {
  if (n === 1) return `1 ${word}`;
  return `${n} ${/(s|x|ch|sh)$/i.test(word) ? `${word}es` : `${word}s`}`;
}

/** 세부 칸 → 문서 문장. Total: "2 Packages (1 Wooden Case + 1 Carton Box)",
 *  Package: "50 × 50 × 60 cm / Approx. 60 kg G/W / Approx. 55 kg N/W" (빈 칸은 뺀다). */
function packTexts(rows: PiPackRow[]): { total: string; packages: string[] } {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const t = r.type.trim();
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const kinds = [...counts].map(([t, n]) => pluralPack(n, t)).join(" + ");
  const n = rows.length;
  const total = `${n} Package${n === 1 ? "" : "s"}${kinds ? ` (${kinds})` : ""}`;
  const packages = rows.map((r) => {
    const bits: string[] = [];
    const dims = [r.w, r.d, r.h].map((x) => x.trim());
    if (dims.every(Boolean)) bits.push(`${dims.join(" × ")} cm`);
    if (r.gw.trim()) bits.push(`Approx. ${r.gw.trim()} kg G/W`);
    if (r.nw.trim()) bits.push(`Approx. ${r.nw.trim()} kg N/W`);
    return bits.join(" / ");
  });
  return { total, packages };
}

function PiSectionHead({ title, on, onToggle }: { title: string; on: boolean; onToggle: (v: boolean) => void }) {
  return (
    <div className="sub-h doc-sec-h pi-sec-head">
      <span>{title}</span>
      <label className="pi-sec-check" title={on ? "Printed on the Proforma Invoice" : "Not printed — check to include"}>
        <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        <span>Include</span>
      </label>
    </div>
  );
}

function PiOptionalSections({
  terms,
  setTerms,
}: {
  terms: Record<string, string>;
  setTerms: (fn: (t: Record<string, string>) => Record<string, string>) => void;
}) {
  const set = (key: string, value: string) => setTerms((t) => ({ ...t, [key]: value }));
  const remarkOn = !!terms.pi_remark_on;
  const packingOn = !!terms.pi_packing_on;
  const rows = readPackRows(terms);
  function setRows(next: PiPackRow[]) {
    const { total, packages } = packTexts(next);
    setTerms((t) => ({
      ...t,
      pi_packing_rows: JSON.stringify(next),
      pi_packing_total: total,
      pi_packages: packages.join("\n"),
    }));
  }
  const setCount = (n: number) =>
    setRows(n <= rows.length ? rows.slice(0, n) : [...rows, ...Array.from({ length: n - rows.length }, blankPack)]);
  const patch = (i: number, key: keyof PiPackRow, v: string) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  const preview = packTexts(rows);
  return (
    <div className="pi-optional">
      <PiSectionHead title="Remark" on={remarkOn} onToggle={(v) => set("pi_remark_on", v ? "1" : "")} />
      <fieldset className="pi-sec-body" disabled={!remarkOn}>
        <textarea
          className="po-textarea small"
          rows={3}
          value={terms.pi_remark || ""}
          onChange={(e) => set("pi_remark", e.target.value)}
          placeholder="One line per bullet (•) — e.g. DDP terms are not applicable due to uncertainties in local import clearance…"
        />
      </fieldset>

      <PiSectionHead
        title="Packing information"
        on={packingOn}
        onToggle={(v) => {
          // 켤 때 세부 칸에서 문장을 한 번 만들어 둔다(손대지 않고 저장해도 개수 줄이 찍히게).
          if (v) setRows(rows);
          set("pi_packing_on", v ? "1" : "");
        }}
      />
      <fieldset className="pi-sec-body" disabled={!packingOn}>
        <div className="pi-pack-top">
          <label className="form-field">
            <span>Total packages</span>
            <select value={rows.length} onChange={(e) => setCount(Number(e.target.value))}>
              {Array.from({ length: PI_MAX_PACKAGES }, (_, k) => k + 1).map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          </label>
          <div className="pi-pack-preview" title="Printed as">
            <span className="hint-inline">Prints as</span> <b>{preview.total}</b>
          </div>
        </div>
        <table className="pi-pack-table">
          <thead>
            <tr>
              <th>Package</th>
              <th>Package type</th>
              <th>Dimension W × D × H (cm)</th>
              <th>G/W (kg)</th>
              <th>N/W (kg)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="pi-pack-no">Package {i + 1}</td>
                <td>
                  <PackingKindSelect value={r.type} onChange={(v) => patch(i, "type", v)} />
                </td>
                <td>
                  <span className="pack-dim">
                    <input className="num" value={r.w} onChange={(e) => patch(i, "w", e.target.value)} placeholder="W" />
                    <em>×</em>
                    <input className="num" value={r.d} onChange={(e) => patch(i, "d", e.target.value)} placeholder="D" />
                    <em>×</em>
                    <input className="num" value={r.h} onChange={(e) => patch(i, "h", e.target.value)} placeholder="H" />
                  </span>
                </td>
                <td><input className="num" value={r.gw} onChange={(e) => patch(i, "gw", e.target.value)} /></td>
                <td><input className="num" value={r.nw} onChange={(e) => patch(i, "nw", e.target.value)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint-inline" style={{ marginTop: 6 }}>
          Linked with the Packing List total row (package count · type · size · G/W · N/W) — whichever you save
          last updates the other. With one CI the PL total = all packages; when packages are split into
          separate CIs, Package 1 ↔ PL-1, Package 2 ↔ PL-2…
        </p>
      </fieldset>
    </div>
  );
}

// 서비스 딜의 Proforma Invoice — templates/'proforma invoice_sample_service.xlsx' 서식.
// 저장 자리는 물품용과 같고(오더당 PI 1건), 받는 값이 다르다: 용역은 배로 부치는 물건이
// 아니라 사람이 나가는 일이라, 선적항·B/L·Incoterms 자리에 작업 내용·장소·인원·기간·
// 현지 대리점이 들어간다. 발행 서식(PDF·Excel)도 딜의 업무구분을 보고 서버가 갈라 준다.
function ServiceProformaInvoiceTab({
  data,
  onChanged,
  target,
}: {
  data: DocumentDetail;
  onChanged: () => void;
  target: DocTarget;
}) {
  // PI 번호 규칙은 물품용과 같다 — P/O 번호(4단계는 견적번호) + "-PI".
  const autoPiNo = docAutoPiNo(data);
  const [piNo, setPiNo] = useState(data.pi?.pi_no || autoPiNo);
  const [piMode, setPiMode] = useState<"auto" | "manual">(
    data.pi?.pi_no && data.pi.pi_no !== autoPiNo ? "manual" : "auto",
  );
  const [date, setDate] = useState(data.pi?.date || today());
  const [currency, setCurrency] = useState(data.pi?.currency || data.order.doc_defaults?.currency || "USD");
  const [items, setItems] = useState<DocumentWorkItem[]>(normalizeItems(data.pi?.items || data.order.items));

  // 서비스 정보의 빈 칸은 7단계 Service Readiness 에 이미 적어 둔 값으로 채운다 —
  // 같은 내용을 두 번 입력하지 않도록. 저장된 PI 값이 있으면 언제나 그 값이 이긴다.
  function initialShipping(): Record<string, string> {
    return fillMarkBlanks({
      ...defaultMarkFields(data.order),
      ...serviceInfoDefaults(data.order),
      ...(data.pi?.shipping || {}),
    }, data.order);
  }
  function initialTerms(): Record<string, string> {
    return docDefaultTerms(data.order, data.pi?.terms);
  }
  const [shipping, setShipping] = useState<Record<string, string>>(initialShipping());
  const [terms, setTerms] = useState<Record<string, string>>(initialTerms());
  const [busy, setBusy] = useState(false);
  // 참조 양식대로 합계는 TOTAL INVOICE VALUE 한 줄 — 용역엔 운임·포장비·보험료가 없다.
  const total = useMemo(() => includedRows(items).reduce((sum, i) => sum + num(i.amount), 0), [items]);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));
  // 저장 가능 대상인가 — 7단계는 오더가 있어야 하고, 4단계(프로젝트 대상)는 오더 전에도 저장한다.
  const canSave = "rfqId" in target || data.order.id > 0;

  async function save() {
    setBusy(true);
    try {
      await saveProformaInvoice(target, {
        pi_no: piNo, date, currency, vat_rate: 0, items, shipping, terms,
      });
      promptDriveSave(docDriveReqFor(target, data, "pi", piNo));
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setPiNo(data.pi?.pi_no || autoPiNo);
    setPiMode(data.pi?.pi_no && data.pi.pi_no !== autoPiNo ? "manual" : "auto");
    setDate(data.pi?.date || today());
    setCurrency(data.pi?.currency || data.order.doc_defaults?.currency || "USD");
    setItems(normalizeItems(data.pi?.items || data.order.items));
    setShipping(initialShipping());
    setTerms(initialTerms());
  }

  async function del() {
    if (!data.pi) return;
    if (!confirm("Delete this Proforma Invoice?")) return;
    setBusy(true);
    try {
      await deleteProformaInvoice(target);
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  const setShip = (key: string) => (v: string) => setShipping({ ...shipping, [key]: v });

  return (
    <div className="doc-tab">
      <fieldset {...fieldsetProps}>
      <div className="doc-cols">
      <div className="doc-col">
      {/* 입력 순서·이름은 발행되는 Proforma Invoice(서비스) 서식 그대로. */}
      <div className="sub-h" style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <span>Invoice information</span>
        <span className="hint-inline" style={{ fontWeight: 400 }}>
          <b>Optional</b> pre-service document · issued before the job starts
        </span>
      </div>
      <div className="form-grid doc-form-grid">
        <label className="form-field">
          <span>Invoice No.</span>
          {piMode === "auto" ? (
            <select value="auto" onChange={(e) => { if (e.target.value === "manual") setPiMode("manual"); }}>
              <option value="auto">{autoPiNo ? `${autoPiNo} (auto)` : "Auto-generate"}</option>
              <option value="manual">Manual entry…</option>
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input value={piNo} onChange={(e) => setPiNo(e.target.value)} placeholder="PI No.…" autoFocus style={{ flex: 1 }} />
              <button type="button" className="btn sm" onClick={() => { setPiMode("auto"); setPiNo(autoPiNo); }} title="Use auto number">auto</button>
            </div>
          )}
        </label>
        <Field label="Invoice Date" value={date} onChange={setDate} type="date" />
        <ReadonlyField label="PO No." value={data.order.po_no || ""} />
      </div>
      <PartiesSection order={data.order} shipping={shipping} setShipping={setShipping} buyerOnly />
      <p className="hint-inline" style={{ marginTop: 6 }}>
        Leave a buyer field empty to print the grey value — the contact registered for this deal on the RFQ, with the rest
        from the customer master.
      </p>
      <div className="sub-h doc-sec-h">Service information</div>
      <div className="form-grid doc-form-grid">
        <Field label="Vessel / IMO No." value={shipping.sm_vessel || ""} onChange={setShip("sm_vessel")} />
        <Field label="Service Description" value={shipping.service_description || ""} onChange={setShip("service_description")} wide />
        <Field label="Service Location" value={shipping.service_location || ""} onChange={setShip("service_location")} />
        <Field label="Man Power" value={shipping.man_power || ""} onChange={setShip("man_power")} placeholder="2 Engineers" />
        {/* 확정 전에는 'TBD / On or before 01-Sep-2026' 처럼 적으므로 날짜가 아닌 자유 입력. */}
        <Field label="Service Date" value={shipping.service_date || ""} onChange={setShip("service_date")} placeholder="TBD / On or before …" />
        <Field label="Estimated Duration" value={shipping.duration || ""} onChange={setShip("duration")} placeholder="2 Days" />
        <Field label="Vessel Schedule" value={shipping.vessel_schedule || ""} onChange={setShip("vessel_schedule")} placeholder="TBD" />
        <Field label="Local Agent" value={shipping.local_agent || ""} onChange={setShip("local_agent")} placeholder="TBD" />
        <label className="form-field">
          <span>Currency</span>
          <CurrencyToggle value={currency} onChange={setCurrency} />
        </label>
        <ComboField label="Payment Terms" value={terms.payment_terms || ""} onChange={(v) => setTerms({ ...terms, payment_terms: v })} options={PAYMENT_OPTIONS} />
      </div>
      <DocDefaultsHint order={data.order} />
      </div>
      </div>
      <ItemEditor
        items={items}
        setItems={setItems}
        packing={false}
        currency={currency}
        tableId="svc-pi-items"
        decimals={decimalsOf(terms.decimals)}
        onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d == null ? "" : String(d) }))}
        headerActions={
          <button className="btn sm" disabled={busy} onClick={() => setItems(normalizeItems(data.order.items))}>
            {data.order.id ? "Load order items" : "Load quote items"}
          </button>
        }
        footerRows={[
          { label: "Total invoice value", grand: true, value: <><DualCurrencyAmount value={total} currency={currency} /><span className="fx-note">{fxRateText()}</span></> },
        ]}
      />
      {/* 입력 순서 = 발행 문서 순서: 합계 → REMARK → PACKING INFORMATION → BANK INFORMATION. */}
      <PiOptionalSections terms={terms} setTerms={setTerms} />
      <BankInfoSection currency={currency} />
      </fieldset>
      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left">
          <DocPreviewButton target={target} kind="pi/pdf" filename="Proforma Invoice.pdf" disabled={!data.pi} xlsxKind="pi/xlsx" />
          <DriveSaveButton rfqId={docDriveRfqId(target, data)} folder="04 INV" disabled={!data.pi}
                           build={() => docDriveReqFor(target, data, "pi", data.pi?.pi_no || piNo)} />
        </div>
        <div className="doc-actions-center">
          <span className="hint-inline">Total invoice value {dualCurrencyText(total, currency)} · {fxRateText()}</span>
        </div>
        <div className="doc-actions-right">
          {editable ? (
            <>
              {data.pi ? (
                <button className="btn danger" disabled={busy} onClick={del}>
                  Delete
                </button>
              ) : null}
              <button className="btn" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy || !canSave} onClick={save}>
                Save
              </button>
            </>
          ) : (
            <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/** 7단계 Service Readiness 에 적어 둔 내용 → 서비스 송장의 서비스 정보 초깃값.
 *  같은 사실을 두 번 입력하지 않게 하는 것이 목적이라, 확실히 대응되는 칸만 옮긴다. */
function serviceInfoDefaults(order: DocumentDetail["order"]): Record<string, string> {
  const s7 = (order.service_info?.["7"] || {}) as Record<string, unknown>;
  const str = (k: string) => String(s7[k] ?? "").trim();
  const from = str("scheduled_from");
  const to = str("scheduled_to");
  const period = from && to && from !== to ? `${from} ~ ${to}` : from || to;
  return {
    service_description: str("scope") || order.project_title || "",
    service_location: str("location"),
    man_power: str("engineers"),
    // 일정의 정본은 7단계의 날짜 두 칸이다. confirmed_schedule 은 '일정 메모'로
    // 성격이 바뀌었으므로, 날짜가 없을 때만 예전 값을 받아 쓴다.
    service_date: period || str("confirmed_schedule"),
    duration: "",
    vessel_schedule: "",
    local_agent: "",
  };
}

function CommercialInvoiceTab({ data, pkg, onChanged }: { data: DocumentDetail; pkg: PkgSel; onChanged: () => void }) {
  // CI 번호 자동생성 규칙 = P/O 번호 + "-CI"(포장 2부터 "-CI-2"). 값이 없거나 규칙과 같으면 자동, 아니면 직접입력.
  const autoCiNo = data.order.po_no ? `${data.order.po_no}-CI${pkg.setNo > 1 ? `-${pkg.setNo}` : ""}` : "";
  // 새 포장 CI — 품목은 아직 어느 CI 에도 안 실린 것, 당사자·운송·조건은 대표 CI 에서 빌려 온다
  // (포장 규격·케이스 수는 포장마다 다르므로 빼고).
  const tpl = pkg.isNew ? pkg.template : null;
  const tplShipping = tpl ? Object.fromEntries(Object.entries(tpl.shipping || {})
    .filter(([k]) => !Object.values(PACKING_TOTAL_KEYS).includes(k) && k !== "shipping_marks")) : undefined;
  const baseItems = data.ci?.items || (pkg.isNew ? data.ci_remaining : undefined) || data.order.items;
  const [ciNo, setCiNo] = useState(data.ci?.ci_no || autoCiNo);
  const [ciMode, setCiMode] = useState<"auto" | "manual">(
    data.ci?.ci_no && data.ci.ci_no !== autoCiNo ? "manual" : "auto",
  );
  const [date, setDate] = useState(data.ci?.date || today());
  // 통화·거래조건·선적 장소는 상위 단계(고객 P/O·견적)에서 정한 값을 이어받는다(빈 칸만).
  const [currency, setCurrency] = useState(data.ci?.currency || tpl?.currency || data.order.doc_defaults?.currency || "USD");
  const [vatRate, setVatRate] = useState(data.ci?.vat_rate ?? tpl?.vat_rate ?? 0);
  // HS Code — 문서 기본값(shipping.hs_code) + 줄별 코드(item.hs_code, 비우면 기본값). lineHsItems 참고.
  // 문서 기본 HS = 저장된 기본값(위 PI 탭 주석 참고 — 첫 줄 코드를 쓰면 줄별 HS 가 사라진다).
  const firstHs = data.ci
    ? (data.ci.shipping?.hs_code || "")
    : (baseItems || []).find((i) => i.hs_code)?.hs_code || tpl?.shipping?.hs_code || "";
  const [items, setItems] = useState<DocumentWorkItem[]>(lineHsItems(baseItems, firstHs));
  // Load P/O… 고르기 창 — 이 오더(P/O)의 줄 중 이번 포장에 실린 것만 고른다.
  const [pickOpen, setPickOpen] = useState(false);
  const ciPoSource: PiSource = {
    id: data.order.id,
    label: data.order.po_no || `Order #${data.order.id}`,
    date: data.order.date || "",
    status: data.order.status || "",
    currency: data.order.doc_defaults?.currency || currency,
    discount: "",
    items: data.order.items || [],
  };
  // 다른 포장 CI 에 이미 실린 줄 → 그 CI 번호.
  const onOtherCi = useMemo(() => {
    const m = new Map<string, string>();
    (data.cis || []).forEach((c, i) => {
      if (data.ci && c.id === data.ci.id && !pkg.isNew) return;
      for (const it of c.items || []) {
        if (it.excluded) continue;
        const k = ciLineKey(it);
        if (!m.has(k)) m.set(k, c.ci_no || `CI ${i + 1}`);
      }
    });
    return m;
  }, [data.cis, data.ci, pkg.isNew]);
  // Incoterms · Payment Terms — CI/PDF/Excel 의 Shipping Information 에 출력.
  // 새 포장은 대표 CI 의 조건을 잇되 부대비용·할인은 비운다(대표 CI 에 이미 실렸다).
  function initialTerms(): Record<string, string> {
    const tt = tpl ? { ...(tpl.terms || {}), discount: "", freight: "", packing: "", insurance: "" } : undefined;
    return docDefaultTerms(data.order, data.ci?.terms ?? tt);
  }
  function initialShipping(): Record<string, string> {
    return fillMarkBlanks({
      hs_code: firstHs,
      ...defaultMarkFields(data.order),
      // 저장값 우선 + 빈 운송·장소 칸은 상위 단계 값(없으면 기존 기본값)으로 채운다.
      ...docDefaultShipping(data.order, initialTerms().incoterms || "", data.ci?.shipping ?? tplShipping),
    }, data.order, pkg.template, data.ci?.id);
  }
  const [shipping, setShipping] = useState<Record<string, string>>(initialShipping());
  const [terms, setTerms] = useState<Record<string, string>>(initialTerms());
  // 총액 할인(양수 금액) — 저장값이 없으면 견적의 할인액(doc_defaults.discount)을 이어받는다.
  // 새 포장(2번째 CI~)은 할인을 비운다 — 견적 할인은 대표 CI 에 이미 실렸다.
  // 포장별로 금액을 나눌 때 — 오더 전체(PI, 없으면 P/O)에서 다른 포장 CI 에 이미 넣은 몫을 뺀 나머지.
  // 새 포장 CI 는 할인·운임·포장비·보험료를 이 나머지로 시작한다(남은 게 없으면 빈칸).
  const split = useMemo(() => packageSplit(data, pkg.ciId), [data, pkg.ciId]);
  const remainingInit = (k: ChargeKey) => {
    const r = split.remainingBefore[k];
    return r != null && r > 0.005 ? String(round2(r)) : "";
  };
  const initialDiscount = () => data.ci?.terms?.discount
    ?? (pkg.isNew ? remainingInit("discount") : data.order.doc_defaults?.discount ?? "");
  // CI 는 부대비용을 한 줄(freight 칸)로 받는다 — 새 포장의 그 줄 = 남은 부대비용 합계.
  const initialCharge = (k: "freight" | "packing" | "insurance") =>
    data.ci?.terms?.[k] || (pkg.isNew && k === "freight" ? remainingInit("charges") : "");
  const [discount, setDiscount] = useState<string>(initialDiscount());
  const [freight, setFreight] = useState(initialCharge("freight"));
  const [packing, setPacking] = useState(initialCharge("packing"));
  const [insurance, setInsurance] = useState(initialCharge("insurance"));
  const [busy, setBusy] = useState(false);
  // Total invoice value = 품목 소계 + Freight + Packing + Insurance + VAT.
  // 소계는 문서에서 제외한 행을 뺀 금액(발행 PDF·Excel 과 같은 기준).
  // 미수 이월 줄(carry_ar_id)은 품목표에서 빼 VAT 아래 "Other" 로 — 할인·VAT 계산에도 넣지 않는다.
  const { goods, carry, other } = useMemo(() => splitCarry(items), [items]);
  const setGoods = (next: DocumentWorkItem[]) => setItems([...next, ...carry]);
  const subtotal = useMemo(() => includedRows(goods).reduce((sum, i) => sum + num(i.amount), 0), [goods]);
  const extras = num(freight) + num(packing) + num(insurance) - Math.abs(num(discount));
  const vatAmount = (subtotal + extras) * (num(vatRate) / 100);
  const totalInvoiceValue = subtotal + extras + vatAmount + other;
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));

  async function save() {
    setBusy(true);
    try {
      // 줄에 적은 HS Code 가 우선, 빈 줄은 문서 기본값.
      const outItems = items.map((it) => ({ ...it, hs_code: it.carry_ar_id ? "" : it.hs_code || shipping.hs_code || "" }));
      // 구조화 Shipping Mark → PDF 출력용 문자열로 합성해 함께 저장.
      const outShipping = { ...shipping, shipping_marks: composeShippingMarks(shipping) };
      const outTerms = { ...terms, discount, freight, packing, insurance };
      await saveCommercialInvoice(data.order.id, { ci_no: ciNo, date, currency, vat_rate: vatRate, items: outItems, shipping: outShipping, terms: outTerms },
        { ciId: pkg.ciId, isNew: pkg.isNew });
      // 새 포장 CI 는 저장 전엔 id 가 없어 어느 CI 인지 가리킬 수 없다 — 그때는 단추로 저장한다.
      if (!pkg.isNew) promptDriveSave(docDriveReqFor({ orderId: data.order.id, ciId: pkg.ciId }, data, "ci", ciNo));
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  // 저장하지 않은 편집을 마지막 저장값으로 되돌린다.
  function cancel() {
    setCiNo(data.ci?.ci_no || autoCiNo);
    setCiMode(data.ci?.ci_no && data.ci.ci_no !== autoCiNo ? "manual" : "auto");
    setDate(data.ci?.date || today());
    setCurrency(data.ci?.currency || tpl?.currency || data.order.doc_defaults?.currency || "USD");
    setVatRate(data.ci?.vat_rate ?? tpl?.vat_rate ?? 0);
    setItems(lineHsItems(baseItems, firstHs));
    setShipping(initialShipping());
    setTerms(initialTerms());
    setDiscount(initialDiscount());
    setFreight(initialCharge("freight"));
    setPacking(initialCharge("packing"));
    setInsurance(initialCharge("insurance"));
  }

  async function del() {
    if (!data.ci) return;
    if (!confirm("Delete this Commercial Invoice? (its Packing List is also removed)")) return;
    setBusy(true);
    try {
      await deleteCommercialInvoice(data.order.id, pkg.ciId);
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="doc-tab">
      <fieldset {...fieldsetProps}>
      <div className="doc-cols">
      <div className="doc-col">
      {/* 입력 순서·이름은 발행되는 Commercial Invoice 서식 그대로 —
          머리표(Invoice No./Date/PO No.) → Consignee·Buyer → Shipping information. */}
      <div className="sub-h">Invoice information</div>
      <div className="form-grid doc-form-grid">
        <label className="form-field">
          <span>Invoice No.</span>
          {ciMode === "auto" ? (
            <select value="auto" onChange={(e) => { if (e.target.value === "manual") setCiMode("manual"); }}>
              <option value="auto">{autoCiNo ? `${autoCiNo} (auto)` : "Auto-generate"}</option>
              <option value="manual">Manual entry…</option>
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input value={ciNo} onChange={(e) => setCiNo(e.target.value)} placeholder="CI No.…" autoFocus style={{ flex: 1 }} />
              <button type="button" className="btn sm" onClick={() => { setCiMode("auto"); setCiNo(autoCiNo); }} title="Use auto number">auto</button>
            </div>
          )}
        </label>
        <Field label="Invoice Date" value={date} onChange={setDate} type="date" />
        <ReadonlyField label="PO No." value={data.order.po_no || ""} />
      </div>
      <PartiesSection order={data.order} shipping={shipping} setShipping={setShipping} />
      <p className="hint-inline" style={{ marginTop: 6 }}>
        Cleared fields print the grey value. Consignee defaults to the contact registered for this deal on the RFQ, with the
        rest from the customer master. Buyer: "Same as consignee" fills it from the consignee — edit any field to make it
        different; "Different" starts from the customer master. The consignee company is shared with the Shipping Mark tab (C/O line).
      </p>
      <div className="sub-h doc-sec-h">Shipping information</div>
      <div className="form-grid doc-form-grid">
        <ShippingFields shipping={shipping} setShipping={setShipping} terms={terms} setTerms={setTerms} />
        <label className="form-field">
          <span>Currency</span>
          <CurrencyToggle value={currency} onChange={setCurrency} />
        </label>
        <VatRateSelect value={String(vatRate)} onChange={(v) => setVatRate(num(v))} />
        <HsCodeField value={shipping.hs_code || ""} onChange={(v) => setShipping({ ...shipping, hs_code: v })} items={includedRows(goods)} docNo={data.ci?.ci_no || ""} onApplyLines={(byNo) => setGoods(applyLineHs(goods, byNo))} />
      </div>
      <DocDefaultsHint order={data.order} />
      </div>
      </div>
      <CarryOverBanner rfqId={data.order.rfq_id} items={items} setItems={setItems} currency={currency} editable={editable} />
      <ItemEditor
        items={goods}
        setItems={setGoods}
        packing={false}
        currency={currency}
        tableId="ci-items"
        hsDefault={shipping.hs_code || ""}
        hsDocNo={data.ci?.ci_no || ""}
        decimals={decimalsOf(terms.decimals)}
        onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d == null ? "" : String(d) }))}
        headerActions={
          <>
            {pkg.setNo > 1 || pkg.isNew ? (
              <button className="btn sm" disabled={busy} onClick={() => setGoods(normalizeItems(data.ci_remaining || []))}
                title="Order items not yet on any other package's CI">
                Load remaining items
              </button>
            ) : null}
            <button className="btn sm" disabled={busy} onClick={() => setPickOpen(true)}
              title="Pick the lines of this customer P/O to put on this CI">
              Load P/O…
            </button>
          </>
        }
        // Freight/Packing/Insurance/VAT 를 품목표 tfoot 안(리스트 하단·Total 위)에 넣는다.
        // Items total − Discount = Subtotal(할인 후 물품가) → + Freight + Packing + Insurance + VAT = Total.
        footerRows={invoiceFooterRows({ subtotal, discount, setDiscount, freight, setFreight, packing, setPacking, insurance, setInsurance, vatRate, vatAmount, totalInvoiceValue, currency, mergeCharges: true, other })}
      />
      {pickOpen ? (
        <PiSourcePickModal
          title="Load P/O lines into Commercial Invoice"
          hint="Pick the lines of this customer P/O shipped in this package. Lines already on another package's CI are marked and left unticked."
          sources={{ orders: [ciPoSource], quotes: [] }}
          initialKey={`order:${ciPoSource.id}`}
          hasItems={goods.some((it) => (it.part_no || "").trim() || (it.description || "").trim())}
          lineNote={(it) => {
            const on = onOtherCi.get(ciLineKey(it));
            return on ? `on ${on}` : null;
          }}
          onLoad={(_src, _kind, rows, append) => {
            const loaded = normalizeItems(rows);
            setGoods(append ? [...goods.filter((it) => (it.part_no || "").trim() || (it.description || "").trim()), ...loaded] : loaded);
            setPickOpen(false);
          }}
          onClose={() => setPickOpen(false)}
        />
      ) : null}
      {split.show || pkg.isNew ? (
        <PackageSplitPanel
          split={split}
          current={invoiceMoney(items, { discount, freight, packing, insurance }, vatRate)}
          currency={currency}
        />
      ) : null}
      <MissingWarning missing={data.ci?.missing || []} />
      </fieldset>
      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left">
          <DocPreviewButton target={{ orderId: data.order.id, ciId: pkg.ciId }} kind="ci/pdf" filename="Commercial Invoice.pdf" disabled={!data.ci} xlsxKind="ci/xlsx" />
          <DriveSaveButton rfqId={data.order.rfq_id ?? 0} folder="04 INV" disabled={!data.ci || pkg.isNew}
                           build={() => docDriveReqFor({ orderId: data.order.id, ciId: pkg.ciId }, data, "ci", data.ci?.ci_no || ciNo)} />
        </div>
        <div className="doc-actions-center">
          <span className="hint-inline">Total invoice value {dualCurrencyText(totalInvoiceValue, currency)} · {fxRateText()}</span>
        </div>
        <div className="doc-actions-right">
          {editable ? (
            <>
              {data.ci ? (
                <button className="btn danger" disabled={busy} onClick={del}>
                  Delete
                </button>
              ) : null}
              <button className="btn" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy || data.order.id === 0} onClick={save}>
                Save
              </button>
            </>
          ) : (
            <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

// Shipping Mark 전용 탭 — 케이스 마킹(sm_*) 입력. 값은 CI 레코드의 shipping 에 저장되며
// 저장은 기존 CI 엔드포인트를 재사용(다른 CI 필드는 그대로 보존하고 sm_* 만 갱신).
function ShippingMarksTab({ data, pkg, onChanged }: { data: DocumentDetail; pkg: PkgSel; onChanged: () => void }) {
  const [shipping, setShipping] = useState<Record<string, string>>(fillMarkBlanks({
    ...defaultMarkFields(data.order),
    ...(data.ci?.shipping || {}),
  }, data.order, pkg.template, data.ci?.id));
  const [busy, setBusy] = useState(false);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));

  // CI 의 다른 필드(문서번호·품목·조건 등)는 그대로 보존하고 shipping 의 sm_* 만 갱신.
  async function persist() {
    if (!data.ci) return;
    const outShipping = { ...(data.ci.shipping || {}), ...shipping, shipping_marks: composeShippingMarks(shipping) };
    await saveCommercialInvoice(data.order.id, {
      ci_no: data.ci.ci_no,
      date: data.ci.date,
      currency: data.ci.currency,
      vat_rate: data.ci.vat_rate,
      items: data.ci.items || [],
      shipping: outShipping,
      terms: data.ci.terms || {},
    }, { ciId: pkg.ciId });
  }

  async function save() {
    if (!data.ci) return;
    setBusy(true);
    try {
      await persist();
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setShipping(fillMarkBlanks({ ...defaultMarkFields(data.order), ...(data.ci?.shipping || {}) }, data.order, pkg.template, data.ci?.id));
  }

  if (!data.ci) {
    return <div className="state">Create a Commercial Invoice first.</div>;
  }

  return (
    <div className="doc-tab">
      <fieldset {...fieldsetProps}>
        <ShippingMarksSection shipping={shipping} setShipping={setShipping} attnHint={data.order.customer_contact || ""} />
      </fieldset>
      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left">
          <DocPreviewButton
            target={{ orderId: data.order.id, ciId: pkg.ciId }}
            kind="sm/pdf"
            filename="Shipping Mark.pdf"
            disabled={!data.ci || busy}
            xlsxKind="sm/xlsx"
            beforeOpen={editable && data.order.id !== 0 ? persist : undefined}
          />
        </div>
        <div className="doc-actions-center" />
        <div className="doc-actions-right">
          {editable ? (
            <>
              <button className="btn" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy || data.order.id === 0} onClick={save}>
                Save
              </button>
            </>
          ) : (
            <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

// Packing List 선적정보/Marks 필드 정책 —
//  · READONLY: CI 와 동일한 확정 정보. 입력란 없이 값만 표시하고 저장하지 않아 항상 CI 를 따라간다.
//  · EDITABLE(운송 + 포장 실측): CI 값을 불러와 두되 PL 에서 수정 가능. 이 키들만 pl.shipping 에 저장.
const PL_READONLY_KEYS = new Set([
  "port_loading", "port_discharge",
  "sm_type", "sm_vessel", "sm_consignee", "sm_po_no", "sm_ref_no", "sm_desc",
  "sm_final_dest", "sm_origin",
]);
// 케이스 마킹(sm_*)은 Shipping Mark 탭에서 CI 에 저장하므로 PL 은 운송 정보만 자체 저장한다.
const PL_EDITABLE_KEYS = ["carrier", "bl_awb_no", "etd", "eta"];

function PackingListTab({ data, pkg, onChanged }: { data: DocumentDetail; pkg: PkgSel; onChanged: () => void }) {
  // Packing List 는 자체 번호·발행일이 없다 — 송장(Commercial Invoice)에 딸려 나가는 서류라
  // 머리표에 송장번호·송장일자를 싣는다. 저장·파일명·문서 현황 목록에 쓸 식별자만 있으면 되므로
  // 번호는 "P/O 번호-PL", 날짜는 송장일자로 자동으로 정한다(입력란 없음).
  const plNo = data.pl?.pl_no || (data.order.po_no ? `${data.order.po_no}-PL${pkg.setNo > 1 ? `-${pkg.setNo}` : ""}` : "");
  const date = data.pl?.date || data.ci?.date || today();
  const [packingInfo, setPackingInfo] = useState(data.pl?.packing_info || "");
  // 품목은 CI 를 따른다 — CI 에서 '제외'한 줄(다른 포장으로 가는 것)은 PL 에 싣지 않는다.
  // 저장된 PL 은 서버가 이미 CI 에 맞춰 준다(품목·수량은 CI, 포장 실측만 PL).
  // 다음 오더 때 받기로 얹은 줄은 돈일 뿐 실어 보내는 물건이 아니다 — 포장명세에서 뺀다.
  const ciShipItems = (data.ci?.items || []).filter((i) => !i.excluded && !i.carry_ar_id);
  const seed = data.pl?.items || (data.ci ? ciShipItems : data.order.items);
  const [items, setItems] = useState<DocumentWorkItem[]>(normalizeItems(seed, true));
  // 선적정보·Shipping Mark — CI 값을 기본 상속하고, PL 이 저장한 값이 있으면 그것을 우선.
  // 사용자가 수정한 항목만 PL 로 저장되며 나머지는 CI 를 따라간다.
  function initialShipping(): Record<string, string> {
    const base: Record<string, string> = {
      port_loading: "Busan, Republic of Korea",
      port_discharge: "",
      carrier: "TBD",
      bl_awb_no: "TBD",
      etd: "",
      eta: "",
      ...defaultMarkFields(data.order),
      ...(data.ci?.shipping || {}), // CI 상속
      ...(data.pl?.shipping || {}), // PL 자체 저장값 우선
    };
    return fillMarkBlanks(base, data.order, pkg.template, data.ci?.id);
  }
  const [shipping, setShipping] = useState<Record<string, string>>(initialShipping);
  const [busy, setBusy] = useState(false);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));

  // 선적 전체 포장 규격(케이스 수·중량·치수·용적)은 Shipping Mark 와 같은 칸이라 CI 에 저장한다 —
  // 그래야 두 탭이 같은 값을 보고, 어느 쪽에서 고쳐도 마크와 Packing List 가 같이 움직인다.
  async function saveSharedPackingTotals() {
    if (!data.ci) return;
    const ciShipping = { ...(data.ci.shipping || {}) };
    let changed = false;
    for (const key of Object.values(PACKING_TOTAL_KEYS)) {
      const value = shipping[key] ?? "";
      if ((ciShipping[key] ?? "") !== value) {
        ciShipping[key] = value;
        changed = true;
      }
    }
    if (!changed) return;
    await saveCommercialInvoice(data.order.id, {
      ci_no: data.ci.ci_no,
      date: data.ci.date,
      currency: data.ci.currency,
      vat_rate: data.ci.vat_rate,
      items: data.ci.items || [],
      shipping: { ...ciShipping, shipping_marks: composeShippingMarks(ciShipping) },
      terms: data.ci.terms || {},
    }, { ciId: pkg.ciId });
  }

  async function save() {
    setBusy(true);
    try {
      // 수정 가능한 키만 PL 에 저장 → 확정 정보는 저장하지 않아 항상 CI 를 상속(라이브).
      // Shipping Mark 문자열은 백엔드가 병합된 sm_* 로 재구성하므로 여기서 저장하지 않는다.
      const outShipping: Record<string, string> = {};
      for (const k of PL_EDITABLE_KEYS) {
        if (shipping[k] !== undefined && shipping[k] !== "") outShipping[k] = shipping[k];
      }
      await savePackingList(data.order.id, { pl_no: plNo, date, items, packing_info: packingInfo, shipping: outShipping }, pkg.ciId);
      await saveSharedPackingTotals();
      promptDriveSave(docDriveReqFor({ orderId: data.order.id, ciId: pkg.ciId }, data, "pl", plNo));
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setPackingInfo(data.pl?.packing_info || "");
    setItems(normalizeItems(seed, true));
    setShipping(initialShipping());
  }

  async function del() {
    if (!data.pl) return;
    if (!confirm("Delete this Packing List?")) return;
    setBusy(true);
    try {
      await deletePackingList(data.order.id, pkg.ciId);
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  if (!data.ci) {
    return <div className="state">Create a Commercial Invoice first.</div>;
  }

  return (
    <div className="doc-tab">
      <fieldset {...fieldsetProps}>
      <div className="doc-cols">
      <div className="doc-col">
      {/* 입력 순서·이름은 발행되는 Packing List 서식 그대로 — 서식의 머리표는 이 서류가 딸린
          송장(Commercial Invoice)의 번호·발행일을 싣는다(Packing List 자체 번호·날짜는 없다). */}
      <div className="sub-h">Packing list information</div>
      <div className="form-grid doc-form-grid">
        <ReadonlyField label="Invoice No." value={data.ci?.ci_no || ""} />
        <ReadonlyField label="Invoice Date" value={data.ci?.date || ""} />
        <ReadonlyField label="PO No." value={data.order.po_no || ""} />
      </div>
      <PartiesSection order={data.order} shipping={shipping} setShipping={setShipping} readonly />
      <div className="sub-h doc-sec-h">Shipping information</div>
      <div className="form-grid doc-form-grid">
        <ShippingFields shipping={shipping} setShipping={setShipping} terms={data.ci?.terms || {}} readonlyKeys={PL_READONLY_KEYS} />
      </div>
      <p className="hint-inline" style={{ marginTop: 6 }}>
        회색 항목은 Commercial Invoice 값을 그대로 표시합니다(수정 불가). 운송 정보만 이 Packing List 에서 수정·저장됩니다. 케이스 마킹은 Shipping Mark 탭에서 관리합니다.
      </p>
      </div>
      </div>
      <ItemEditor
        items={items}
        setItems={setItems}
        packing
        tableId="pl-items"
        headerActions={
          <button className="btn sm" disabled={busy} onClick={() => setItems(normalizeItems(data.ci ? ciShipItems : data.order.items, true))}>
            Load CI items
          </button>
        }
        // 상자 하나에 여러 품목이 들어가는 선적 — 합계행에 전체 포장 규격을 직접 적는다.
        packingTotals={{
          values: packingTotalsOf(shipping),
          onChange: (patch) => setShipping({ ...shipping, ...packingTotalsPatch(patch) }),
          kindPlaceholder: data.ci?.terms?.packing_type || "",
        }}
      />
      <p className="hint-inline" style={{ marginTop: 6 }}>
        품목·수량·단위는 이 포장의 <b>Commercial Invoice 를 따라갑니다</b>(CI 를 고치면 PL 도 바뀝니다). PL 에서는 포장 실측(개수·종류·N.W.·G.W.·용적·치수)과 비고만 저장됩니다.
      </p>
      <p className="hint-inline" style={{ marginTop: 6 }}>
        여러 품목이 상자 하나에 들어가면 품목별로 나누지 말고 <b>합계행에 전체 포장 규격</b>(개수·종류·N.W.·G.W.·용적·L×W×H cm)을
        적으세요. 비워 두면 품목별 입력의 합계(회색 안내값)가 문서에 나갑니다. 이 값은 <b>Shipping Mark 탭의 케이스 수·중량·치수와 같은 값</b>이라
        한쪽에서 고치면 양쪽 다 바뀝니다. <b>Proforma Invoice 의 Packing information 과도 연동</b>됩니다 — 저장하면 PI 포장 정보가 이 값으로
        맞춰지고, PI 에서 고쳐 저장하면 이 합계행이 바뀝니다(CI 를 포장별로 나눴으면 Package 1 ↔ PL-1, Package 2 ↔ PL-2). 용적은 치수를 적으면 자동으로 계산해 보여줍니다.
      </p>
      <label className="form-field" style={{ marginTop: 16 }}>
        <span>Packing Information</span>
        <textarea
          className="wrapcell"
          rows={2}
          value={packingInfo}
          placeholder="예: Cartons in 5 pallets"
          onChange={(e) => setPackingInfo(e.target.value)}
        />
      </label>
      <MissingWarning missing={data.pl?.missing || []} />
      </fieldset>
      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left">
          <DocPreviewButton target={{ orderId: data.order.id, ciId: pkg.ciId }} kind="pl/pdf" filename="Packing List.pdf" disabled={!data.pl} xlsxKind="pl/xlsx" />
          <DriveSaveButton rfqId={data.order.rfq_id ?? 0} folder="04 INV" disabled={!data.pl}
                           build={() => docDriveReqFor({ orderId: data.order.id, ciId: pkg.ciId }, data, "pl", data.pl?.pl_no || plNo)} />
        </div>
        <div className="doc-actions-center" />
        <div className="doc-actions-right">
          {editable ? (
            <>
              {data.pl ? (
                <button className="btn danger" disabled={busy} onClick={del}>
                  Delete
                </button>
              ) : null}
              <button className="btn" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy} onClick={save}>
                Save
              </button>
            </>
          ) : (
            <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

function TaxInvoiceTab({ data, onChanged }: { data: DocumentDetail; onChanged: () => void }) {
  const [taxNo, setTaxNo] = useState(data.tax?.tax_no || "");
  const [date, setDate] = useState(data.tax?.date || today());
  const [supplyType, setSupplyType] = useState("Export / Zero-rated");
  const [buyerNo, setBuyerNo] = useState(data.order.customer_tax_id || "");
  const [vatRate, setVatRate] = useState(0);
  // 포장별로 CI 를 나눴으면 청구 품목은 모든 CI 를 합친 것(청구는 P/O 하나에 한 번).
  const allCiItems = (data.cis && data.cis.length > 1)
    ? data.cis.flatMap((c) => c.items || [])
    : data.ci?.items;
  const [items, setItems] = useState<DocumentWorkItem[]>(normalizeItems(data.tax?.items || allCiItems || data.order.items));
  const [busy, setBusy] = useState(false);
  const currency = data.ci?.currency || "USD";
  const total = useMemo(() => includedRows(items).reduce((sum, item) => sum + num(item.amount), 0), [items]);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다 — 저장·삭제 버튼도 함께 사라진다.
  const { editing: editable, readMode, fieldsetProps } = useEditGate(canEditDoc(data));

  async function save() {
    setBusy(true);
    try {
      await saveTaxInvoice(data.order.id, {
        tax_no: taxNo,
        date,
        supply_type: supplyType,
        buyer_business_no: buyerNo,
        vat_rate: vatRate,
        items,
      });
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  if (!data.ci) {
    return <div className="state">Create a Commercial Invoice first.</div>;
  }

  return (
    <div className="doc-tab">
      <fieldset {...fieldsetProps}>
      <div className="form-grid doc-form-grid">
        <Field label="Tax No." value={taxNo} onChange={setTaxNo} />
        <Field label="Issue Date" value={date} onChange={setDate} type="date" />
        <Field label="Supply Type" value={supplyType} onChange={setSupplyType} />
        <Field label="Buyer Business No." value={buyerNo} onChange={setBuyerNo} />
        <VatRateSelect value={String(vatRate)} onChange={(v) => setVatRate(num(v))} />
      </div>
      <ItemEditor
        items={items}
        setItems={setItems}
        packing={false}
        currency={currency}
        tableId="tax-items"
        headerActions={
          <button className="btn sm" disabled={busy} onClick={() => setItems(normalizeItems(allCiItems || data.order.items))}>
            Load CI items
          </button>
        }
      />
      </fieldset>
      <div className="form-actions stage-actions">
        {editable ? (
          <button className="btn primary" disabled={busy} onClick={save}>
            Create Tax Invoice Data + register AR
          </button>
        ) : (
          <span className="hint-inline">{editBlockReason("documents", data.order.assignee_id)}</span>
        )}
        <DownloadButton orderId={data.order.id} kind="tax/xlsx" disabled={!data.tax} label="Download Tax XLSX" />
        <span className="hint-inline">Total {dualCurrencyText(total, currency)} · {fxRateText()}</span>
      </div>
    </div>
  );
}

// ── 문서 서식(Proforma / Commercial Invoice / Packing List)과 같은 묶음·이름 ──
// 실제 발행 문서는 「머리표(Invoice No./Date/PO No.) → CONSIGNEE·BUYER →
// SHIPPING INFORMATION → 품목표」 순서라, 입력 화면도 같은 순서·같은 이름으로 나눈다.

/** BANK INFORMATION — Proforma Invoice 하단 송금 계좌. 회사 정보(Settings)에서 그대로
 *  인쇄되는 값이라 여기서는 무엇이 찍히는지만 보여준다(수정은 Settings · Company). */
function BankInfoSection({ currency }: { currency: string }) {
  const { data: company } = useCachedData("settings:company", fetchCompanyProfile);
  const foreign = (currency || "USD").toUpperCase() !== "KRW";
  const holder = (foreign ? company?.fx_bank_holder : company?.bank_holder) || company?.company_name_en || "";
  const bank = (foreign ? company?.fx_bank_name : company?.bank_name) || "";
  // 은행 주소는 해외 송금용이라 외화계좌에만 있다 — 문서엔 은행명 다음 줄에 찍힌다.
  const bankAddress = foreign ? company?.fx_bank_address || "" : "";
  const account = (foreign ? company?.fx_bank_account : company?.bank_account) || "";
  return (
    <>
      <div className="sub-h doc-sec-h">Bank information</div>
      <div className="form-grid doc-form-grid">
        <ReadonlyField label="Remittee's name" value={holder} />
        <ReadonlyField label="Bank Name" value={bank} />
        <ReadonlyField label="Swift Code" value={company?.swift || ""} />
        <ReadonlyField label="Remittee's Account No." value={account} />
        {foreign ? (
          <ReadonlyField label="Bank Address" value={bankAddress} wide />
        ) : null}
      </div>
      <p className="hint-inline" style={{ marginTop: 6 }}>
        {foreign ? "Foreign-currency account" : "KRW account"} from Settings · Company — edit it there.
      </p>
    </>
  );
}

/** CONSIGNEE · BUYER — 수하인(포워더·선사 대리점)과 매수인은 서로 다른 회사일 수 있어
 *  네 칸(회사명·주소·담당자·이메일)을 각각 따로 받는다.
 *  · 수하인: 기본 입력. 고객 마스터 값이 기본이고, 이 문서에서만 다르게 찍을 때 덮어쓴다.
 *  · 매수인: 다를 때만 적는다. 비운 칸은 수하인 값을 그대로 찍는다(백엔드 doc_parties).
 *  Proforma Invoice 는 수하인 칸이 없어 매수인의 기본값이 곧 고객 마스터다. */
// 칸 이름은 문서와 같게 — 어느 당사자인지는 좌우 블록 제목이 말해준다.
// 배치는 한 블록 안에서 [회사명·담당자·이메일] 한 줄, [주소] 한 줄(wide) — 주소만 길다.
// 주소는 고객사에 본사·지사가 여러 곳이면 그중에서 골라 찍는다(비우면 대표 주소).
type PartyField = {
  key: string; label: string; wide?: boolean;
  master: (o: DocumentDetail["order"]) => string;
  options?: (o: DocumentDetail["order"]) => string[];
};
const PARTY_MASTER: Omit<PartyField, "key">[] = [
  { label: "Company Name", master: (o) => o.customer || "" },
  { label: "Contact", master: (o) => o.customer_contact || "" },
  { label: "Email / Phone", master: (o) => o.customer_email || "" },
  { label: "Address", wide: true, master: (o) => o.customer_address || "", options: (o) => o.customer_addresses ?? [] },
];
// 수하인 회사명은 Shipping Mark 의 C/O 와 같은 값(sm_consignee)을 그대로 쓴다.
const CONSIGNEE_FIELDS: PartyField[] = ["sm_consignee", "consignee_contact", "consignee_email", "consignee_address"]
  .map((key, i) => ({ key, ...PARTY_MASTER[i] }));
const BUYER_FIELDS: PartyField[] = ["buyer_name", "buyer_contact", "buyer_email", "buyer_address"]
  .map((key, i) => ({ key, ...PARTY_MASTER[i] }));

/** 발행 문서처럼 수하인·매수인을 좌우 두 칸으로 나눠 세운다(각 칸은 독립된 당사자 블록). */
function PartiesSection({
  order,
  shipping,
  setShipping,
  readonly,
  buyerOnly,
}: {
  order: DocumentDetail["order"];
  shipping: Record<string, string>;
  setShipping: (v: Record<string, string>) => void;
  /** Packing List 처럼 Commercial Invoice 값을 그대로 따라가는 화면은 읽기전용. */
  readonly?: boolean;
  /** Proforma Invoice — 선적 전 문서라 수하인을 받지 않는다. 매수인 한 블록만 한 줄로 세운다.
   *  (수하인을 비워 두면 발행 문서는 매수인을 수하인 자리에 그대로 찍는다 — doc_parties.) */
  buyerOnly?: boolean;
}) {
  // 수하인 칸은 고객 마스터 값을 회색 안내가 아니라 실제 글자로 채워 보여준다. 한 번 손댄 칸만
  // 적은 값 그대로(지우면 빈칸 + 회색 안내 — 비운 칸은 여전히 마스터 값으로 인쇄된다).
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  // 인쇄될 값 — 적은 값, 없으면 기본값(수하인: 고객 마스터 / 매수인: 수하인). 백엔드 doc_parties 와 같은 규칙.
  const consigneeVal = CONSIGNEE_FIELDS.map(({ key, master }) => shipping[key] || master(order));
  const fallback = (i: number) => (buyerOnly ? BUYER_FIELDS[i].master(order) : consigneeVal[i]);
  // 매수인 Same / Different 토글 — 저장값은 그대로(매수인 칸이 비면 Same).
  // · Same: 매수인 칸은 비워 두고 입력란엔 수하인 값을 실제 글자로 채워 보여준다. 거기서 한 칸이라도
  //   고치면 네 칸을 수하인 값으로 채운 뒤 그 칸만 바꿔 Different 로 넘어간다.
  // · Different: 처음 고르면 고객 마스터 값으로 채운다(수하인이 포워더일 때 매수인은 보통 고객사).
  const hasBuyer = BUYER_FIELDS.some(({ key }) => shipping[key]);
  const [diffPick, setDiffPick] = useState<boolean | null>(null);
  const differs = diffPick ?? hasBuyer;
  const fillBuyer = (val: (i: number) => string) =>
    setShipping({ ...shipping, ...Object.fromEntries(BUYER_FIELDS.map(({ key }, i) => [key, val(i)])) });
  const pickSame = () => {
    setDiffPick(false);
    fillBuyer(() => "");
  };
  const pickDifferent = () => {
    setDiffPick(true);
    if (!hasBuyer) fillBuyer((i) => BUYER_FIELDS[i].master(order));
  };
  const buyerToggle = (
    <div className="seg-toggle" role="group" aria-label="Buyer">
      <button type="button" className={differs ? "" : "on"} onClick={pickSame}>Same as consignee</button>
      <button type="button" className={differs ? "on" : ""} onClick={pickDifferent}>Different</button>
    </div>
  );
  // 여러 칸을 한 번에 — 회사를 고르면 담당자·메일·주소가, 담당자를 고르면 메일이 따라 바뀐다.
  const setMany = (fields: PartyField[], mirror?: boolean) => (patch: Record<number, string>) => {
    if (mirror) {
      setDiffPick(true);
      fillBuyer((j) => (j in patch ? patch[j] : consigneeVal[j]));
      return;
    }
    const next = new Set(touched);
    const upd: Record<string, string> = {};
    for (const [i, v] of Object.entries(patch)) {
      const key = fields[Number(i)].key;
      upd[key] = v;
      next.add(key);
    }
    setTouched(next);
    setShipping({ ...shipping, ...upd });
  };
  const block = (title: string, fields: PartyField[], base: (i: number) => string, row?: boolean, mirror?: boolean, head?: ReactNode, prefill?: boolean) => (
    <section className="doc-party">
      <div className="sub-h doc-party-head">{title}{head}</div>
      <div className={`form-grid doc-party-grid${row ? " doc-party-grid--row" : ""}`}>
        {readonly
          ? fields.map(({ key, label, wide }, i) => (
              <ReadonlyField key={key} label={label} value={shipping[key] || base(i)} wide={wide && !row} />
            ))
          : (
            <PartyPickFields
              order={order}
              fields={fields}
              row={row}
              values={fields.map(({ key }, i) =>
                mirror ? base(i) : shipping[key] || (prefill && !touched.has(key) ? base(i) : ""))}
              placeholders={fields.map((_, i) => (mirror ? "" : base(i)))}
              onSet={setMany(fields, mirror)}
            />
          )}
      </div>
    </section>
  );
  if (buyerOnly) {
    return <div className="doc-parties doc-parties--single">{block("Buyer", BUYER_FIELDS, fallback, true)}</div>;
  }
  return (
    <div className="doc-parties">
      {block("Consignee", CONSIGNEE_FIELDS, (i) => CONSIGNEE_FIELDS[i].master(order), false, false, undefined, true)}
      {readonly
        ? block("Buyer (if different)", BUYER_FIELDS, fallback)
        : block("Buyer", BUYER_FIELDS, fallback, false, !differs, buyerToggle)}
    </div>
  );
}

/** 당사자 블록의 네 칸(회사·담당자·메일·주소) — 각 칸은 직접 입력 + ▾ 로 등록값 고르기.
 *  선택지는 "지금 칸에 적힌 회사"로 등록된 고객 레코드 전부에서 모은다(레코드1=담당자1).
 *  회사를 목록에서 고르면 그 회사의 첫 담당자·메일·주소로 나머지 칸을 채우고,
 *  담당자를 고르면 그 사람의 대표 메일로 e-mail 칸을 맞춘다. */
function PartyPickFields({
  order,
  fields,
  row,
  values,
  placeholders,
  onSet,
}: {
  order: DocumentDetail["order"];
  fields: PartyField[];
  row?: boolean;
  values: string[];
  placeholders: string[];
  onSet: (patch: Record<number, string>) => void;
}) {
  const { data: customers } = useCachedData("settings:customers", fetchCustomers);
  const companies = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of customers ?? []) {
      const n = (c.name || "").trim();
      if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [customers]);

  const company = (values[0] || placeholders[0] || "").trim();
  const [opts, setOpts] = useState<PartyOptions | null>(null);
  useEffect(() => {
    if (!company) { setOpts(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      fetchCustomerPartyOptions(company)
        .then((o) => { if (alive) setOpts(o); })
        .catch(() => { if (alive) setOpts(null); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [company]);

  // 서버 조회가 아직이거나 실패해도, 이 딜의 고객사라면 상세에 실려 온 값으로 고를 수 있게.
  const isOrderCustomer = company.toLowerCase() === (order.customer || "").trim().toLowerCase();
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => (x || "").trim()).filter(Boolean))];
  const contactList = opts?.contacts ?? (isOrderCustomer
    ? uniq([order.customer_contact || "", ...(order.customer_contacts ?? []).map((c) => c.name)]).map((n) => ({ name: n, email: "" }))
    : []);
  const lists: string[][] = [
    companies,
    contactList.map((c) => c.name),
    uniq([...(opts?.emails ?? []), ...(isOrderCustomer ? [order.customer_email || "", ...(order.customer_emails ?? [])] : [])]),
    uniq([...(opts?.addresses ?? []), ...(isOrderCustomer ? [order.customer_address || "", ...(order.customer_addresses ?? [])] : [])]),
  ];

  async function pickCompany(name: string) {
    let o: PartyOptions | null = null;
    try { o = await fetchCustomerPartyOptions(name); } catch { o = null; }
    if (o) setOpts(o);
    const c0 = o?.contacts[0];
    onSet({
      0: name,
      1: c0?.name || "",
      2: c0?.email || o?.emails[0] || "",
      3: o?.addresses[0] || "",
    });
  }

  function pick(i: number, v: string) {
    if (i === 0) { void pickCompany(v); return; }
    if (i === 1) {
      const em = contactList.find((c) => c.name === v)?.email;
      onSet(em ? { 1: v, 2: em } : { 1: v });
      return;
    }
    onSet({ [i]: v });
  }

  return (
    <>
      {fields.map(({ key, label, wide }, i) => (
        <PickField
          key={key}
          label={label}
          value={values[i]}
          placeholder={placeholders[i]}
          options={lists[i]}
          wide={wide && !row}
          onChange={(v) => onSet({ [i]: v })}
          onPick={(v) => pick(i, v)}
        />
      ))}
    </>
  );
}

/** 입력칸 + ▾ — 값이 차 있어도 등록된 선택지를 전부 펼쳐 보여 준다
 *  (datalist 는 적힌 글자로 걸러 버려 값이 있으면 목록이 사실상 안 보였다). */
function PickField({
  label,
  value,
  placeholder,
  options,
  wide,
  onChange,
  onPick,
}: {
  label: string;
  value: string;
  placeholder?: string;
  options: string[];
  wide?: boolean;
  onChange: (v: string) => void;
  onPick: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = value || placeholder || "";
  return (
    <div className={`form-field pick-field${wide ? " form-field--wide" : ""}`}>
      <span>{label}</span>
      <div
        className="pick-field-box"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
        }}
      >
        <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        <button
          type="button"
          className="pick-field-toggle"
          title={options.length ? "Choose a registered value" : "No registered values"}
          disabled={!options.length}
          onClick={() => setOpen((v) => !v)}
        >
          ▾
        </button>
        {open && options.length ? (
          <ul className="pick-field-list" role="listbox">
            {options.map((o) => (
              <li key={o}>
                <button
                  type="button"
                  className={o === current ? "on" : ""}
                  onClick={() => { onPick(o); setOpen(false); }}
                >
                  {o}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

// SHIPPING INFORMATION 입력 필드들 — 래핑 그리드 없이 Field 조각만 반환해 상위 폼
// 그리드에 함께 배치(문서정보와 같은 트랙에 정렬)한다. 순서·이름은 발행 문서와 동일.
function ShippingFields({
  shipping,
  setShipping,
  terms,
  setTerms,
  readonlyKeys,
}: {
  shipping: Record<string, string>;
  setShipping: (v: Record<string, string>) => void;
  // 거래조건(Incoterms/Payment Terms/Packing) — setTerms 가 없으면 읽기전용으로 표시한다.
  terms?: Record<string, string>;
  setTerms?: (v: Record<string, string>) => void;
  // 이 키들은 입력란 대신 읽기전용 텍스트로 표시(Packing List 의 확정 정보). 없으면 전부 편집 가능.
  readonlyKeys?: Set<string>;
}) {
  const set = (key: string) => (v: string) => setShipping({ ...shipping, [key]: v });
  const setTerm = (key: string) => (v: string) => setTerms?.({ ...(terms || {}), [key]: v });
  const ro = (key: string) => readonlyKeys?.has(key);
  const t = terms || {};
  return (
    <>
      {ro("sm_vessel")
        ? <ReadonlyField label="Vessel / IMO No." value={shipping.sm_vessel || ""} />
        : <Field label="Vessel / IMO No." value={shipping.sm_vessel || ""} onChange={set("sm_vessel")} />}
      {ro("carrier")
        ? <ReadonlyField label="Carrier" value={shipping.carrier || ""} />
        : <ComboField label="Carrier" value={shipping.carrier || ""} onChange={set("carrier")} options={CARRIER_OPTIONS} />}
      {ro("bl_awb_no")
        ? <ReadonlyField label="B/L or AWB No." value={shipping.bl_awb_no || ""} />
        : <ComboField label="B/L or AWB No." value={shipping.bl_awb_no || ""} onChange={set("bl_awb_no")} options={BL_AWB_OPTIONS} />}
      {ro("port_loading")
        ? <ReadonlyField label="Place of Departure" value={shipping.port_loading || ""} />
        : <ComboField label="Place of Departure" value={shipping.port_loading || ""} onChange={set("port_loading")} options={PORT_OPTIONS} />}
      {ro("port_discharge")
        ? <ReadonlyField label="Place of Destination" value={shipping.port_discharge || ""} />
        : <ComboField label="Place of Destination" value={shipping.port_discharge || ""} onChange={set("port_discharge")} options={PORT_OPTIONS} />}
      {ro("etd")
        ? <ReadonlyField label="ETD" value={shipping.etd || ""} />
        : <Field label="ETD" value={shipping.etd || ""} onChange={set("etd")} type="date" />}
      {ro("eta")
        ? <ReadonlyField label="ETA" value={shipping.eta || ""} />
        : <Field label="ETA" value={shipping.eta || ""} onChange={set("eta")} type="date" />}
      {/* Incoterms 는 규칙 + 지정 장소 두 칸 — 인쇄 시 "EXW (Ex Works) Busan, Republic of Korea" 로 이어 찍는다. */}
      {setTerms
        ? <ComboField label="Incoterms" value={t.incoterms || ""} onChange={setTerm("incoterms")} options={INCOTERMS_OPTIONS} />
        : <ReadonlyField label="Incoterms" value={t.incoterms || ""} />}
      {setTerms
        ? <ComboField
            label={placeIsDestination(t.incoterms || "") ? "Incoterms place (destination)" : "Incoterms place"}
            value={t.delivery_place || ""}
            onChange={setTerm("delivery_place")}
            options={PORT_OPTIONS}
          />
        : <ReadonlyField label="Incoterms place" value={t.delivery_place || ""} />}
      {setTerms
        ? <ComboField label="Payment Terms" value={t.payment_terms || ""} onChange={setTerm("payment_terms")} options={PAYMENT_OPTIONS} />
        : <ReadonlyField label="Payment Terms" value={t.payment_terms || ""} />}
      {/* 포장 방법(Carton Box 등) — 하단 합계의 Packing(포장비)과는 다른 값이라 키도 따로. */}
      {setTerms
        ? <ComboField label="Packing" value={t.packing_type || ""} onChange={setTerm("packing_type")} options={PACKING_OPTIONS} />
        : <ReadonlyField label="Packing" value={t.packing_type || ""} />}
      {ro("sm_origin")
        ? <ReadonlyField label="Country of Origin" value={shipping.sm_origin || ""} />
        : <ComboField label="Country of Origin" value={shipping.sm_origin || ""} onChange={set("sm_origin")} options={ORIGIN_OPTIONS} />}
    </>
  );
}

// 선적 마크(Shipping Mark) — 구조화 입력 섹션(Item list 와 동일 위계의 제목).
// 각 항목은 shipping.sm_* 키에 저장하고, 저장 시 composeShippingMarks 로 여러 줄
// 문자열(shipping.shipping_marks)을 만들어 PDF 에 출력한다.
// Shipping Mark 출력물에서 켜고 끄는 부분 — 값 "1" = 숨김(기본은 모두 표시). 백엔드 kmaris_docs·doc_xlsx 와 같은 키.
const SM_PRINT_TOGGLES = [
  { key: "sm_hide_company", label: "K-MARIS company header" },
  { key: "sm_hide_title", label: "SHIPPING MARK title" },
  { key: "sm_hide_ref", label: "REF. NO. / PO NO. / DATE strip" },
  { key: "sm_hide_metrics", label: "N.W. / G.W. / Dimension / Total cases table" },
];

/** 칸 제목 오른쪽의 "Show on mark" 체크 — 그 줄을 마크에 찍을지(값 "1" = 숨김, 기본 표시). */
function ShowOnMark({ k, shipping, setShipping }: {
  k: string;
  shipping: Record<string, string>;
  setShipping: (v: Record<string, string>) => void;
}) {
  return (
    <label className="sm-show">
      <input
        type="checkbox"
        checked={shipping[k] !== "1"}
        onChange={(e) => setShipping({ ...shipping, [k]: e.target.checked ? "" : "1" })}
      />
      Show on mark
    </label>
  );
}

function ShippingMarksSection({
  shipping,
  setShipping,
  readonlyKeys,
  attnHint,
}: {
  shipping: Record<string, string>;
  setShipping: (v: Record<string, string>) => void;
  /** ATTN 칸을 비웠을 때 찍히는 기본 담당자(고객 마스터) — 회색 안내로 보여준다. */
  attnHint?: string;
  // 이 키들은 입력란 대신 읽기전용 텍스트로 표시(Packing List 의 확정 정보). 없으면 전부 편집 가능.
  readonlyKeys?: Set<string>;
}) {
  const set = (key: string) => (v: string) => setShipping({ ...shipping, [key]: v });
  const ro = (key: string) => readonlyKeys?.has(key);
  const handling = (shipping.sm_handling || "").split(",").map((s) => s.trim()).filter(Boolean);
  const toggleHandling = (opt: string) => {
    const next = handling.includes(opt) ? handling.filter((h) => h !== opt) : [...handling, opt];
    setShipping({ ...shipping, sm_handling: next.join(", ") });
  };
  return (
    <div className="sm-section">
      <div className="sub-h">Shipping Mark</div>
      <div className="form-grid doc-form-grid">
        {ro("sm_type")
          ? <ReadonlyField label="Shipping mark type" value={shipping.sm_type ?? ""} />
          : (
            <ComboField
              label="Shipping mark type"
              labelExtra={<ShowOnMark k="sm_hide_type" shipping={shipping} setShipping={setShipping} />}
              value={shipping.sm_type ?? ""}
              onChange={set("sm_type")}
              options={SM_TYPE_OPTIONS}
            />
          )}
        {ro("sm_vessel")
          ? <ReadonlyField label="Vessel Name" value={shipping.sm_vessel ?? ""} />
          : <Field label="Vessel Name" value={shipping.sm_vessel ?? ""} onChange={set("sm_vessel")} />}
        {ro("sm_consignee")
          ? <ReadonlyField label="C/O Company / Ship Agent" value={shipping.sm_consignee ?? ""} />
          : <Field label="C/O Company / Ship Agent" value={shipping.sm_consignee ?? ""} onChange={set("sm_consignee")} />}
        {/* C/O 주소 — Commercial Invoice 의 CONSIGNEE 주소와 같은 칸(consignee_address)이라
            어느 탭에서 고쳐도 함께 바뀐다. 마크에서는 C/O 회사명 바로 아래 줄에 찍힌다. */}
        {ro("consignee_address")
          ? <ReadonlyField label="C/O Address" value={shipping.consignee_address ?? ""} wide />
          : (
            <div className="form-field form-field--wide">
              <span className="sm-label-with-check">
                C/O Address
                <ShowOnMark k="sm_hide_address" shipping={shipping} setShipping={setShipping} />
              </span>
              <input value={shipping.consignee_address ?? ""} onChange={(e) => set("consignee_address")(e.target.value)} />
            </div>
          )}
        {/* ATTN — Commercial Invoice 수하인 담당자(consignee_contact)와 같은 칸. 비우면 고객 담당자(회색 안내)로 찍힌다. */}
        {ro("consignee_contact")
          ? <ReadonlyField label="ATTN (Contact name)" value={shipping.consignee_contact || attnHint || ""} />
          : <Field label="ATTN (Contact name)" value={shipping.consignee_contact ?? ""} onChange={set("consignee_contact")} placeholder={attnHint} />}
        {ro("sm_po_no")
          ? <ReadonlyField label="PO No." value={shipping.sm_po_no ?? ""} />
          : <Field label="PO No." value={shipping.sm_po_no ?? ""} onChange={set("sm_po_no")} />}
        {ro("sm_ref_no")
          ? <ReadonlyField label="Reference No." value={shipping.sm_ref_no ?? ""} />
          : (
            <div className="form-field">
              <span className="sm-label-with-check">
                Reference No.
                <ShowOnMark k="sm_hide_refno" shipping={shipping} setShipping={setShipping} />
              </span>
              <input value={shipping.sm_ref_no ?? ""} onChange={(e) => set("sm_ref_no")(e.target.value)} />
            </div>
          )}
        {ro("sm_desc")
          ? <ReadonlyField label="Description of Goods" value={shipping.sm_desc ?? ""} />
          : <Field label="Description of Goods" value={shipping.sm_desc ?? ""} onChange={set("sm_desc")} />}
        <ComboField label="Case No." value={shipping.sm_case_no ?? ""} onChange={set("sm_case_no")} options={CASE_NO_OPTIONS} />
        <Field label="Total Number of Cases" value={shipping.sm_total_cases ?? ""} onChange={set("sm_total_cases")} type="number" />
        {/* 무게·치수는 넓은 폭이 필요 없어 한 행에 좁은 입력란으로 모아 배치. */}
        <div className="form-field sm-metrics">
          <span>Weight (kg) &amp; Dimension (cm)</span>
          <div className="sm-metrics-row">
            <span className="sm-metric"><em>N.W.</em><input type="number" value={shipping.sm_net_weight ?? ""} onChange={(e) => set("sm_net_weight")(e.target.value)} /></span>
            <span className="sm-metric"><em>G.W.</em><input type="number" value={shipping.sm_gross_weight ?? ""} onChange={(e) => set("sm_gross_weight")(e.target.value)} /></span>
            <span className="sm-metrics-sep" />
            <span className="sm-metric"><em>L</em><input type="number" value={shipping.sm_dim_l ?? ""} onChange={(e) => set("sm_dim_l")(e.target.value)} /></span>
            <em className="sm-times">×</em>
            <span className="sm-metric"><em>W</em><input type="number" value={shipping.sm_dim_w ?? ""} onChange={(e) => set("sm_dim_w")(e.target.value)} /></span>
            <em className="sm-times">×</em>
            <span className="sm-metric"><em>H</em><input type="number" value={shipping.sm_dim_h ?? ""} onChange={(e) => set("sm_dim_h")(e.target.value)} /></span>
          </div>
        </div>
        {ro("sm_final_dest")
          ? <ReadonlyField label="Final Destination" value={shipping.sm_final_dest ?? ""} />
          : <ComboField label="Final Destination" value={shipping.sm_final_dest ?? ""} onChange={set("sm_final_dest")} options={FINAL_DEST_OPTIONS} />}
        <div className="form-field sm-handling">
          <span>Handling Instructions</span>
          <div className="sm-handling-opts">
            {HANDLING_OPTIONS.map((opt) => (
              <label key={opt} className="sm-check">
                <input type="checkbox" checked={handling.includes(opt)} onChange={() => toggleHandling(opt)} />
                <span>{opt}</span>
              </label>
            ))}
          </div>
        </div>
        {/* 출력물(PDF·Excel) 상단 레터헤드·하단 푸터의 K-MARIS 회사 정보 — 화물에 붙일 때 끌 수 있다.
            Packing List 화면(readonlyKeys)에선 이 마크 PDF 와 무관하므로 숨긴다. */}
        {readonlyKeys ? null : (
          <div className="form-field sm-handling">
            <span>Print</span>
            <div className="sm-handling-opts">
              {SM_PRINT_TOGGLES.map(({ key, label }) => (
                <label key={key} className="sm-check">
                  <input
                    type="checkbox"
                    checked={shipping[key] !== "1"}
                    onChange={(e) => setShipping({ ...shipping, [key]: e.target.checked ? "" : "1" })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  wide,
  span2,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  // 비워두면 그대로 인쇄되는 기본값(예: 고객 마스터의 매수인 정보)을 흐리게 보여준다.
  placeholder?: string;
  // 주소처럼 긴 값 — 그리드 한 줄을 통째로 쓴다.
  wide?: boolean;
  // 한 줄을 다 쓰진 않지만 날짜칸 폭으로는 모자란 값 — 두 칸을 쓴다.
  span2?: boolean;
  // 고를 수 있는 값(예: 고객사에 등록된 본사·지사 주소). 직접 입력도 그대로 된다.
  options?: string[];
}) {
  const listId = useId();
  const list = (options ?? []).filter(Boolean);
  return (
    <label className={`form-field${wide ? " form-field--wide" : ""}${span2 ? " form-field--span2" : ""}`}>
      <span>{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        list={list.length ? listId : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {list.length ? (
        <datalist id={listId}>
          {list.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
    </label>
  );
}

// 확정 정보(CI 상속·수정 불가)를 입력란 대신 읽기전용 텍스트로 표시. Packing List 에서
// "값은 CI 를 따라가되 여기서는 못 고침" 을 나타낸다.
function ReadonlyField({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`form-field form-field--ro${wide ? " form-field--wide" : ""}`}>
      <span>{label}</span>
      <div className="ro-value" title={value}>{value || "—"}</div>
    </div>
  );
}

// 자주 쓰는 값 제안 목록(datalist) — 목록 선택도, 직접 입력도 모두 가능한 콤보박스.
const PORT_OPTIONS = [
  "Busan, Republic of Korea", "Busan New Port, Republic of Korea", "Incheon, Republic of Korea",
  "Incheon Airport, Republic of Korea", "Gwangyang, Republic of Korea", "Ulsan, Republic of Korea",
  "Pyeongtaek, Republic of Korea",
  "Shanghai, China", "Ningbo, China", "Qingdao, China", "Zhoushan, China", "Dalian, China", "Hong Kong",
  "Singapore", "Port Klang, Malaysia", "Tokyo, Japan", "Yokohama, Japan", "Kobe, Japan",
  "Kaohsiung, Taiwan", "Ho Chi Minh, Vietnam", "Rotterdam, Netherlands", "Hamburg, Germany",
  "Antwerp, Belgium", "Piraeus, Greece", "Istanbul, Turkey",
  "Los Angeles, United States", "Long Beach, United States", "Houston, United States",
  "Jebel Ali, United Arab Emirates", "Fujairah, United Arab Emirates",
];
const CARRIER_OPTIONS = [
  "TBD", "Maersk", "MSC", "CMA CGM", "HMM", "ONE", "Hapag-Lloyd", "Evergreen", "COSCO", "Yang Ming",
  "ZIM", "PIL", "Wan Hai", "SITC", "KMTC", "Sinokor", "Heung-A Line", "Pan Ocean",
  "Korean Air Cargo", "Asiana Cargo", "Emirates SkyCargo", "Qatar Airways Cargo", "Lufthansa Cargo",
  "Singapore Airlines Cargo", "Cathay Cargo", "DHL", "FedEx", "UPS", "SF Express",
];
const BL_AWB_OPTIONS = [
  "TBD", "To be advised", "Not issued yet", "Original B/L", "Surrendered B/L", "Sea Waybill",
  "House B/L", "Master B/L", "House AWB", "Master AWB", "Express Release", "N/A",
];
const UNIT_OPTIONS = ["PCS", "SET", "EA", "UNIT", "KG", "M", "M2", "M3", "L", "ROLL", "BOX", "PAIR", "LOT"];
// Incoterms® 2020 열한 가지 전부 — 문서의 Incoterms 칸에 그대로 인쇄된다.
const INCOTERMS_OPTIONS = [
  "EXW (Ex Works)", "FCA (Free Carrier)", "FAS (Free Alongside Ship)", "FOB (Free On Board)",
  "CFR (Cost and Freight)", "CIF (Cost, Insurance and Freight)", "CPT (Carriage Paid To)",
  "CIP (Carriage and Insurance Paid To)", "DAP (Delivered at Place)",
  "DPU (Delivered at Place Unloaded)", "DDP (Delivered Duty Paid)",
];
const PAYMENT_OPTIONS = [
  "T/T in advance", "T/T 15 days", "T/T 30 days", "T/T 45 days", "T/T 60 days", "T/T 90 days",
  "50% in advance / 50% before shipment", "L/C at sight", "L/C 30 days", "L/C 60 days",
  "Net 30", "Net 60", "익월말 지급 (End of the following month)", "COD",
];
// 포장 방법(문서의 Shipping Information · Packing 칸). 합계의 Packing(포장비)과 다르다.
const PACKING_OPTIONS = [
  "Carton Box", "Wooden Case", "Wooden Pallet", "Crate", "Drum", "Bulk", "Maker's Original Packing",
];

// ── Shipping Mark 섹션 선택지 ──────────────────────────────────────────────
const SM_TYPE_OPTIONS = ["SHIP'S SPARES IN TRANSIT", "SHIP'S STORES", "COMMERCIAL CARGO"];
const FINAL_DEST_OPTIONS = [
  "Hong Kong", "Singapore", "Shanghai, China", "Ningbo, China", "Tokyo, Japan",
  "Kaohsiung, Taiwan", "Rotterdam, Netherlands", "Hamburg, Germany", "Los Angeles, USA", "Jebel Ali, UAE",
];
// 원산지는 국가명으로 받는다 — Shipping Mark 에는 "MADE IN ..." 으로 찍힌다(originMark).
const ORIGIN_OPTIONS = [
  "Republic of Korea", "China", "Japan", "Taiwan", "Singapore", "Vietnam", "India",
  "Germany", "Netherlands", "Denmark", "Norway", "Sweden", "Finland", "United Kingdom",
  "France", "Italy", "Spain", "Switzerland", "Austria", "Poland", "Turkey",
  "United States", "Canada", "Brazil",
];
const CASE_NO_OPTIONS = ["1-UP", "1 OF 1", "1-2", "1-3", "1-5", "1-10"];
const HANDLING_OPTIONS = ["THIS SIDE UP", "KEEP DRY", "FRAGILE", "HANDLE WITH CARE", "DO NOT STACK", "USE NO HOOKS", "KEEP AWAY FROM HEAT"];

// ── 상위 단계에서 이미 입력한 값 이어받기 ──────────────────────────────────
// 거래조건(Incoterms·Payment Terms·Packing·Place)과 통화는 5단계 고객 P/O 나 3·4단계 견적에서
// 이미 정해진다. 문서에서 같은 값을 다시 입력하게 두면 어긋나기 쉬우므로, 서버가 내려주는
// order.doc_defaults(오더 > 견적 우선순위로 고른 값)로 문서의 "빈 칸만" 채운다.
// 저장된 문서 값이 있으면 언제나 그 값이 이긴다 — 문서에서 고친 내용은 문서에 남는다.

/** Incoterms 의 지정 장소(Place)가 도착지를 뜻하는지 — E·F 조건(EXW·FCA·FAS·FOB)은 출발지,
 *  나머지 C·D 조건(CFR·CIF·CPT·CIP·DAP·DPU·DDP)은 도착지를 가리킨다. 미입력이면 출발지로 본다. */
function placeIsDestination(incoterms: string): boolean {
  const t = (incoterms || "").trim();
  return !!t && !/^(EXW|FCA|FAS|FOB)\b/i.test(t);
}

/** 문서 거래조건 초깃값 — 저장값 우선, 빈 칸만 상위 단계 값으로 채운다. */
function docDefaultTerms(
  order: DocumentDetail["order"],
  saved?: Record<string, string> | null,
): Record<string, string> {
  const d = order.doc_defaults;
  const out: Record<string, string> = { ...(saved || {}) };
  const fill = (key: string, value?: string) => {
    if (value && !String(out[key] || "").trim()) out[key] = value;
  };
  fill("incoterms", d?.incoterms);
  fill("payment_terms", d?.payment_terms);
  // 지정 장소는 규칙과 한 쌍 — 서버가 같은 단계(오더 또는 견적)에서 짝으로 골라 준 값이다.
  fill("delivery_place", d?.delivery_place);
  // 견적·오더의 Packing(포장 방법)은 문서에서 packing_type 칸에 들어간다
  // (문서의 packing 키는 하단 합계의 포장비 금액이라 이름만 같고 뜻이 다르다).
  fill("packing_type", d?.packing);
  return out;
}

/** 선적정보 초깃값 — 저장값 > 상위 단계 값 > 기존 기본값(Busan, Republic of Korea · TBD).
 *  상위 단계의 Place 는 Incoterms 규칙에 따라 출발지/도착지 중 맞는 칸으로 들어간다. */
function docDefaultShipping(
  order: DocumentDetail["order"],
  incoterms: string,
  saved?: Record<string, string> | null,
): Record<string, string> {
  const out: Record<string, string> = {
    port_loading: "",
    port_discharge: "",
    carrier: "TBD",
    bl_awb_no: "TBD",
    etd: "",
    eta: "",
    ...(saved || {}),
  };
  const place = order.doc_defaults?.delivery_place || "";
  const key = placeIsDestination(incoterms) ? "port_discharge" : "port_loading";
  if (place && !String(out[key] || "").trim()) out[key] = place;
  if (!String(out.port_loading || "").trim()) out.port_loading = "Busan, Republic of Korea";
  return out;
}

/** 상위 단계 값을 가져다 썼을 때 그 사실을 알려주는 한 줄 안내. 가져온 값이 없으면 표시하지 않는다. */
function DocDefaultsHint({ order }: { order: DocumentDetail["order"] }) {
  const used = Object.values(order.doc_defaults?.sources || {});
  if (!used.length) return null;
  const stages = [
    used.includes("order") ? "customer P/O (stage 5)" : "",
    used.includes("quotation") ? "quotation (stage 3)" : "",
  ].filter(Boolean).join(" and ");
  return (
    <p className="hint-inline" style={{ marginTop: 6 }}>
      Empty terms and currency are filled from the {stages}. Changing them here affects this document only.
    </p>
  );
}

// 저장값의 빈 칸을 딜 정보로 채운다(백엔드 _ci_doc_shipping 과 같은 규칙) —
// 선박(1단계)·P/O No.(5단계)를 나중에 넣은 딜도, 비운 채 저장한 서류도 이어지도록.
// 수하인(C/O): 2번째 포장부터, 수하인이 비었거나 고객사 기본값 그대로면 대표(1번) CI 의 수하인을 잇는다.
const CONSIGNEE_KEYS = ["sm_consignee", "consignee_contact", "consignee_email", "consignee_address"];
function fillMarkBlanks(
  s: Record<string, string>,
  order: { vessel?: string; po_no?: string; customer?: string },
  rep?: { id?: number; shipping?: Record<string, string> | null } | null,
  selfId?: number,
): Record<string, string> {
  const out = { ...s };
  if (!String(out.sm_vessel || "").trim() && order.vessel) out.sm_vessel = order.vessel;
  if (!String(out.sm_po_no || "").trim() && order.po_no) out.sm_po_no = order.po_no;
  const rsh = rep?.shipping;
  const own = String(out.sm_consignee || "").trim();
  if (rep && rep.id !== selfId && rsh?.sm_consignee && (!own || own === (order.customer || ""))) {
    for (const k of CONSIGNEE_KEYS) out[k] = rsh[k] || "";
  }
  return out;
}

// Shipping Mark 구조화 필드 기본값(오더 정보로 프리필). 저장값이 있으면 덮어쓴다.
function defaultMarkFields(order: { vessel?: string; po_no?: string; customer?: string; kms_order_no?: string }): Record<string, string> {
  return {
    sm_type: "SHIP'S SPARES IN TRANSIT",
    sm_vessel: order.vessel || "",
    sm_consignee: order.customer || "",
    sm_po_no: order.po_no || "",
    // Reference No. = 해당 오더의 KMS-ORD 번호(발주서 P/O No.). 없으면 템플릿 안내값.
    sm_ref_no: order.kms_order_no || "KMS-ORD-yymm-nnn",
    sm_desc: "MARINE SPARE PARTS",
    sm_case_no: "1-UP",
    sm_origin: "Republic of Korea",
  };
}

// 구조화 Shipping Mark 필드 → PDF 출력용 여러 줄 마크 문자열(비어있는 항목은 생략).
// 백엔드 kmaris_docs.compose_shipping_marks·doc_xlsx._compose_marks 와 같은 규약.
function composeShippingMarks(s: Record<string, string>): string {
  const lines: string[] = [];
  const push = (v?: string) => { if (v && v.trim()) lines.push(v.trim()); };
  // 맨 윗줄 = TO MASTER OF <선박명> — 백엔드 master_mark_line 과 같은 규칙(별도 M/V 줄 없음).
  if (s.sm_vessel) push(`TO MASTER OF ${s.sm_vessel.toUpperCase()}`);
  if (s.sm_hide_type !== "1") push(s.sm_type);
  // 수하인 — 회사명 다음에 주소를 줄마다 이어 붙인다(현장에서 인도처를 알 수 있어야 한다).
  if (s.sm_consignee) {
    push(`C/O ${s.sm_consignee}`);
    if (s.sm_hide_address !== "1") (s.consignee_address || "").split("\n").forEach((line) => push(line));
    if (s.consignee_contact) push(`ATTN: ${s.consignee_contact}`);
  }
  if (s.sm_po_no) push(`PO NO.: ${s.sm_po_no}`);
  if (s.sm_ref_no && s.sm_hide_refno !== "1") push(`REF. NO.: ${s.sm_ref_no}`);
  push(s.sm_desc);
  // CASE NO. 는 케이스가 2개 이상일 때만(백엔드 multi_case 와 같은 규칙).
  if (s.sm_case_no && Number(s.sm_total_cases || 0) > 1) push(`CASE NO.: ${s.sm_case_no}`);
  if (s.sm_total_cases) push(`TOTAL: ${s.sm_total_cases} CASE(S)`);
  if (s.sm_net_weight) push(`N.W.: ${s.sm_net_weight} KG`);
  if (s.sm_gross_weight) push(`G.W.: ${s.sm_gross_weight} KG`);
  const dim = [s.sm_dim_l, s.sm_dim_w, s.sm_dim_h];
  // 치수 단위는 cm — Packing List 의 전체 포장 규격과 같은 칸(sm_dim_*)을 쓰므로 단위도 같아야 한다.
  if (dim.some((v) => v && v.trim())) push(`DIM.: ${dim.map((v) => (v && v.trim()) || "-").join(" × ")} CM`);
  if (s.sm_final_dest) push(`FINAL DESTINATION: ${s.sm_final_dest}`);
  // 원산지("MADE IN ...")는 마크에 찍지 않는다(2026-11-20) — 원산지는 CI 의 Country of Origin 칸으로만.
  push(s.sm_handling);
  return lines.join("\n");
}

// 선택 목록 + 직접 입력. 목록은 통화 선택처럼 펼쳐 고르는 드롭다운이다
// (datalist 콤보는 이미 적힌 값으로 목록이 걸러져 전체 선택지를 볼 수 없었다).
// 목록에 없는 값(저장된 값·직접 입력)은 맨 위에 그대로 남겨 고른 상태로 보인다.
const COMBO_MANUAL = "__manual__";
function ComboField({
  label,
  value,
  onChange,
  options,
  labelExtra,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
  /** 제목 오른쪽에 붙일 컨트롤(예: Show on mark 체크). 있으면 바깥을 label 대신 div 로 — label 안 label 을 피한다. */
  labelExtra?: ReactNode;
}) {
  const [manual, setManual] = useState(false);
  const Wrap = labelExtra ? "div" : "label";
  const head = labelExtra
    ? <span className="sm-label-with-check">{label}{labelExtra}</span>
    : <span>{label}</span>;
  if (manual) {
    return (
      <Wrap className="form-field">
        {head}
        <div className="combo-manual">
          <input value={value} autoFocus onChange={(e) => onChange(e.target.value)} />
          <button type="button" className="btn sm" title="Choose from the list" onClick={() => setManual(false)}>
            list
          </button>
        </div>
      </Wrap>
    );
  }
  return (
    <Wrap className="form-field">
      {head}
      <select
        value={value}
        onChange={(e) => {
          if (e.target.value === COMBO_MANUAL) { setManual(true); return; }
          onChange(e.target.value);
        }}
      >
        <option value="">— Select —</option>
        {value && !options.includes(value) ? <option value={value}>{value}</option> : null}
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
        <option value={COMBO_MANUAL}>Type manually…</option>
      </select>
    </Wrap>
  );
}

// VAT 세율 선택(0% 영세율 / 10% 표준). 기존 값이 목록에 없으면 그 값도 노출.
function VatRateSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const known = ["0", "10"];
  return (
    <label className="form-field">
      <span>VAT Rate</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="0">0%</option>
        <option value="10">10%</option>
        {known.includes(value) ? null : <option value={value}>{value}%</option>}
      </select>
    </label>
  );
}

/** 선적 전체의 포장 규격 — 여러 품목이 상자 하나에 들어가면 무게·치수를 품목별로 나눌 수 없어
 *  합계행에 한 번만 적는다. 저장 위치는 Shipping Mark 와 같은 칸(shipping.sm_*)이라
 *  Packing List 와 Shipping Mark 탭이 늘 같은 케이스 수·중량·치수를 본다. */
type PackingTotals = {
  cases: string;
  kind: string;
  net_weight: string;
  gross_weight: string;
  measurement: string;
  dim_l: string;
  dim_w: string;
  dim_h: string;
};

/** PackingTotals 필드 → shipping(sm_*) 키 — Shipping Mark 탭과 공유하는 저장 위치. */
const PACKING_TOTAL_KEYS: Record<keyof PackingTotals, string> = {
  cases: "sm_total_cases",
  kind: "sm_pkg_kind",
  net_weight: "sm_net_weight",
  gross_weight: "sm_gross_weight",
  measurement: "sm_measurement",
  dim_l: "sm_dim_l",
  dim_w: "sm_dim_w",
  dim_h: "sm_dim_h",
};

function packingTotalsOf(shipping: Record<string, string>): PackingTotals {
  const out = {} as PackingTotals;
  for (const [field, key] of Object.entries(PACKING_TOTAL_KEYS)) {
    out[field as keyof PackingTotals] = shipping[key] || "";
  }
  return out;
}

function packingTotalsPatch(patch: Partial<PackingTotals>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, value] of Object.entries(patch)) {
    out[PACKING_TOTAL_KEYS[field as keyof PackingTotals]] = value ?? "";
  }
  return out;
}

/** 치수(cm)로 계산한 용적(m³) — 세 변이 모두 있을 때만. 서버(packing_totals)와 같은 규칙이라
 *  화면에 보여주는 값과 문서에 찍히는 값이 어긋나지 않는다. */
function dimMeasurementText(v: PackingTotals): string {
  return cbmText(v.dim_l, v.dim_w, v.dim_h, v.cases);
}

/** L·W·H(cm) × 포장 개수(없으면 1) → 용적(m³, 소수 4자리). 세 변이 다 있어야 계산한다.
 *  서버(kmaris_docs.cbm)·엑셀 수식과 같은 규칙. */
function cbmText(l: unknown, w: unknown, h: unknown, pkgs?: unknown): string {
  const [a, b, c] = [l, w, h].map((x) => num(x));
  if (!a || !b || !c) return "";
  const m3 = Math.round((a * b * c * (num(pkgs) || 1)) / 100) / 10000; // cm³ → m³
  return m3 ? m3.toFixed(4) : ""; // 관례대로 소수 넷째 자리까지(0.15 → 0.1500)
}

function autoPackingKind(rows: DocumentWorkItem[], fallback?: string): string {
  const kinds = [...new Set(rows.map((it) => (it.pkg_kind || "").trim()).filter(Boolean))];
  return kinds.length === 1 ? kinds[0] : kinds.length ? "Packages" : fallback || "Carton Box";
}

function autoPackingDims(rows: DocumentWorkItem[]): string[] {
  const dims = [...new Set(rows.map((it) => dimParts(it.dimension)).filter((d) => d.every(Boolean)).map((d) => d.join(" x ")))];
  return dims.length === 1 ? dimParts(dims[0]) : ["", "", ""];
}

/** 포장 종류 고르기 — 자주 쓰는 종류 목록(PACKING_OPTIONS). 목록에 없는 저장값도 그대로 보여 준다.
 *  autoLabel 을 주면 빈 값이 "자동" 선택지가 된다(합계행: 품목 종류를 따라간다). */
function PackingKindSelect({
  value,
  onChange,
  autoLabel,
  grid,
}: {
  value: string;
  onChange: (v: string) => void;
  autoLabel?: string;
  grid?: Record<string, number>;
}) {
  const opts = value && !PACKING_OPTIONS.includes(value) ? [value, ...PACKING_OPTIONS] : PACKING_OPTIONS;
  return (
    <select {...grid} value={value} onChange={(e) => onChange(e.target.value)} title="Kind of packages">
      <option value="">{autoLabel || "—"}</option>
      {opts.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

/** 품목 치수는 "L x W x H" 한 문자열로 저장한다(PDF·엑셀이 그대로 읽는 형식). 화면은 세 칸. */
function dimParts(text: unknown): [string, string, string] {
  const parts = String(text ?? "").split(/[x×*]/).map((s) => s.trim());
  return parts.length === 3 ? [parts[0], parts[1], parts[2]] : [String(text ?? "").trim(), "", ""];
}
const dimJoin = (p: string[]) => (p.some((s) => s.trim()) ? p.map((s) => s.trim()).join(" x ") : "");

/** 치수·포장 개수가 바뀐 줄의 용적을 다시 계산한다(세 변이 다 있을 때만 — 아니면 직접 적은 값 유지). */
function withAutoCbm(it: DocumentWorkItem): DocumentWorkItem {
  const [l, w, h] = dimParts(it.dimension);
  const m3 = cbmText(l, w, h, it.pkg_qty);
  return m3 ? { ...it, measurement: m3 } : it;
}

/** PI·CI 품목 — 줄별 HS Code 칸에 싣는다. 예전 저장본은 문서 기본 코드를 전 줄에 찍어 두었으므로,
 *  기본값과 같은 줄은 비워(=기본값 따름) 보여준다. 그래야 기본값을 바꾸면 그 줄들이 함께 따라간다. */
function lineHsItems(src: DocumentWorkItem[] | undefined, docHs: string): DocumentWorkItem[] {
  return normalizeItems(src || []).map((it) => (docHs && it.hs_code === docHs ? { ...it, hs_code: "" } : it));
}

/** HS 추천 결과를 줄마다 넣는다. byNo 의 번호는 추천에 넘긴 "문서에 실리는 줄"(제외 안 한 줄)의 1부터 순번. */
function applyLineHs(items: DocumentWorkItem[], byNo: Record<number, string>): DocumentWorkItem[] {
  let n = 0;
  return items.map((it) => {
    if (isRowExcluded(it)) return it;
    n += 1;
    return byNo[n] ? { ...it, hs_code: byNo[n] } : it;
  });
}

/** PI·CI 품목표 아래 합계 줄 — Items total(할인 전) → Discount → Subtotal(할인 후 물품가)
 *  → Freight·Packing·Insurance → VAT → Total invoice value. 발행 PDF·Excel 과 같은 순서.
 *  편집 화면에선 할인이 없어도 줄을 고정해 둔다(입력 중 줄이 끼어들면 칸 포커스를 잃는다).
 *  문서(PDF·Excel)는 할인이 없을 때 Items total·Discount 줄을 빼고 Subtotal 만 찍는다. */
function invoiceFooterRows(p: {
  subtotal: number; discount: string; setDiscount: (v: string) => void;
  freight: string; setFreight: (v: string) => void; packing: string; setPacking: (v: string) => void;
  insurance: string; setInsurance: (v: string) => void;
  vatRate: number | string; vatAmount: number; totalInvoiceValue: number; currency: string;
  /** CI: Freight·Packing·Insurance 를 한 줄로 받는다(값은 freight 에, 나머지는 비움). */
  mergeCharges?: boolean;
  /** 지난 딜 미수를 함께 받는 몫(carry_ar_id 줄의 합) — VAT 아래 "Other" 한 줄. 0 이면 줄 없음. */
  other?: number;
}) {
  const net = p.subtotal - Math.abs(num(p.discount));
  const charges = num(p.freight) + num(p.packing) + num(p.insurance);
  const chargeRows = p.mergeCharges
    ? [{
        label: "Freight, Packing, Insurance, etc.",
        plain: true,
        value: (
          <AmountInput
            className="foot-charge-input"
            value={p.packing || p.insurance ? String(round2(charges)) : p.freight}
            onChange={(e) => {
              p.setFreight(String(parseAmountInput(e.target.value) ?? ""));
              p.setPacking("");
              p.setInsurance("");
            }}
          />
        ),
      }]
    : [
        { label: "Freight", plain: true, value: <AmountInput className="foot-charge-input" value={p.freight} onChange={(e) => p.setFreight(String(parseAmountInput(e.target.value) ?? ""))} /> },
        { label: "Packing", plain: true, value: <AmountInput className="foot-charge-input" value={p.packing} onChange={(e) => p.setPacking(String(parseAmountInput(e.target.value) ?? ""))} /> },
        { label: "Insurance", plain: true, value: <AmountInput className="foot-charge-input" value={p.insurance} onChange={(e) => p.setInsurance(String(parseAmountInput(e.target.value) ?? ""))} /> },
      ];
  return [
    { label: "Items total", strong: true, value: <DualCurrencyAmount value={p.subtotal} currency={p.currency} /> },
    { label: "Discount (−)", plain: true, value: <AmountInput className="foot-charge-input" value={p.discount} onChange={(e) => p.setDiscount(String(Math.abs(parseAmountInput(e.target.value) ?? 0) || ""))} /> },
    { label: "Subtotal", strong: true, value: <DualCurrencyAmount value={net} currency={p.currency} /> },
    ...chargeRows,
    // VAT — Discount·Freight 줄처럼 통화 없이 숫자만(작은 줄 위계).
    { label: `VAT (${num(p.vatRate)}%)`, plain: true, value: moneyText(p.vatAmount) },
    // 미수 이월 — 품목이 아니라 VAT 다음에 더하는 돈. 내역은 Remark 에 적는다(PDF·Excel 과 같다).
    ...(p.other ? [{ label: "Other (see Remark)", plain: true, value: moneyText(p.other) }] : []),
    { label: "Total invoice value", grand: true, value: <><DualCurrencyAmount value={p.totalInvoiceValue} currency={p.currency} /><span className="fx-note">{fxRateText()}</span></> },
  ];
}

function ItemEditor({
  items,
  setItems,
  packing,
  currency = "USD",
  tableId,
  headerActions,
  footerRows,
  hsDefault,
  hsDocNo,
  packingTotals,
  decimals: decimalsProp = null,
  onDecimals,
}: {
  items: DocumentWorkItem[];
  setItems: (items: DocumentWorkItem[]) => void;
  packing: boolean;
  /** 금액 소수 자릿수(엑셀 0 / 0.0 / 0.00). 안 고르면 0 — 발행 문서 기본과 같다. 금액 문서 전용. */
  decimals?: number | null;
  onDecimals?: (d: number | null) => void;
  currency?: string;
  tableId: string;
  // 품목표 헤더의 "+ Add" 옆에 넣을 보조 액션(예: "Load order items").
  headerActions?: React.ReactNode;
  // Packing List 전용 — 합계행을 입력란으로 바꿔 선적 전체의 포장 규격을 직접 받는다.
  // 비워 두면 품목별 입력의 합계(placeholder 로 보여주는 값)가 그대로 문서에 나간다.
  packingTotals?: {
    values: PackingTotals;
    onChange: (patch: Partial<PackingTotals>) => void;
    /** 포장 종류를 따로 안 적었을 때 문서에 쓰이는 값 — Commercial Invoice 의 Packing. */
    kindPlaceholder?: string;
  };
  // 지정 시(금액 문서 전용) 기본 Total 합계행 대신 이 행들을 표 tfoot 에 렌더 —
  // Proforma Invoice 의 Subtotal/Freight/Packing/Insurance/VAT/Total invoice value 처럼
  // 품목 컬럼(Unit Price=라벨, Amount=값)에 정렬해 표 안에 넣는다.
  /** plain: 채우기 없는 작은 줄(Discount·Freight·VAT) — 발행 PDF·Excel 과 같은 위계. */
  footerRows?: { label: React.ReactNode; value: React.ReactNode; grand?: boolean; strong?: boolean; plain?: boolean }[];
  /** 주면(PI·CI) 줄별 HS Code 칸을 Maker 뒤에 둔다. 값은 문서 기본 HS Code — 빈 줄의 회색 안내값이자
   *  저장 시 빈 줄에 들어가는 값. 줄에 적은 코드가 우선한다. */
  hsDefault?: string;
  /** 지금 편집 중인 문서 번호 — 줄별 HS Suggest 가 이 문서 값을 근거에서 뺀다. */
  hsDocNo?: string;
}) {
  const hs = hsDefault !== undefined && !packing;
  // 줄별 HS Suggest — 그 줄 하나만 묻는다(지난 문서 → 마스터 → 보관된 AI 답 → AI).
  const [hsBusy, setHsBusy] = useState<number | null>(null);
  const [hsNote, setHsNote] = useState<Record<number, string>>({});
  async function suggestRowHs(i: number) {
    const it = items[i];
    if (!it?.part_no && !it?.description) return;
    setHsBusy(i);
    try {
      const r = await suggestHsCodes([{ part_no: it.part_no, description: it.description, maker: it.maker }], hsDocNo || "");
      const ln = r.lines[0];
      const src: Record<string, string> = { history: "Used before", master: "Item master", saved: "Saved AI answer", ai: "AI" };
      if (ln?.code) {
        setItems(items.map((x, k) => (k === i ? { ...x, hs_code: ln.code } : x)));
        setHsNote((n) => ({ ...n, [i]: `${src[ln.source] || ln.source} · ${ln.confidence} — ${ln.reason}${ln.alt ? ` (alt ${ln.alt})` : ""}` }));
      } else {
        setHsNote((n) => ({ ...n, [i]: ln?.reason || "No code found for this line." }));
      }
    } catch (e) {
      setHsNote((n) => ({ ...n, [i]: e instanceof Error ? e.message : "Suggestion failed" }));
    } finally {
      setHsBusy(null);
    }
  }
  const o = hs ? 1 : 0;   // HS 칸이 끼면 Qty 이후 열 번호가 하나씩 밀린다
  // 단가·금액을 발행 자릿수로 반올림(금액 = 반올림 단가 × 수량을 다시 반올림). 안 고르면 0 자리.
  const decimals: number = decimalsProp ?? 0;
  const rnd = (n: number) => (decimals == null ? n : roundTo(n, decimals));
  function patch(i: number, key: keyof DocumentWorkItem, value: string) {
    const next = [...items];
    const item = { ...next[i], [key]: ["qty", "unit_price", "amount"].includes(String(key)) ? parseAmountInput(value) || 0 : value };
    if (!packing && (key === "unit_price" || key === "amount")) item[key] = rnd(num(item[key]));
    if (!packing && (key === "qty" || key === "unit_price")) {
      item.amount = rnd(num(item.qty) * num(item.unit_price));
    }
    next[i] = packing && (key === "dimension" || key === "pkg_qty") ? withAutoCbm(item) : item;
    setItems(next);
  }
  const roundRow = (it: DocumentWorkItem, d: number): DocumentWorkItem => {
    const up = num(it.unit_price);
    if (!up) return { ...it, amount: roundTo(num(it.amount), d) };
    const unit_price = roundTo(up, d);
    return { ...it, unit_price, amount: roundTo(num(it.qty) * unit_price, d) };
  };
  function changeDecimals(d: number | null) {
    onDecimals?.(d);
    if (d == null) return;
    setItems(items.map((it) => roundRow(it, d)));
  }
  // 자릿수를 정해 둔 표에 반올림 안 된 값이 들어오면(Load order items·저장본 다시 열기) 값 자체를
  // 맞춘다 — 칸은 자릿수 서식으로 4,300 이라 보이는데 저장값은 4,300.03 이라 PDF 가 달랐다.
  useEffect(() => {
    if (packing || decimals == null) return;
    const next = items.map((it) => roundRow(it, decimals));
    if (next.some((it, i) => num(it.unit_price) !== num(items[i].unit_price) || num(it.amount) !== num(items[i].amount)))
      setItems(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, decimals, packing]);
  // 합계·행 번호는 "문서에 실리는 행"(제외하지 않은 행)만 기준으로 삼아 발행 문서와 일치시킨다.
  const shown = includedRows(items);
  const seqNos = includedSeqNos(items);
  const total = shown.reduce((sum, item) => sum + num(item.amount), 0);
  // Packing List 합계 — 포장수량·중량·용적 자동합산(빈 값은 0으로 무시).
  const pkgTotal = shown.reduce((s, it) => s + num(it.pkg_qty), 0);
  const nwTotal = shown.reduce((s, it) => s + num(it.net_weight), 0);
  const gwTotal = shown.reduce((s, it) => s + num(it.gross_weight), 0);
  const measTotal = shown.reduce((s, it) => s + num(it.measurement), 0);
  // 합계행 Measurement 칸의 안내값 — 치수를 적었으면 그걸로 계산한 용적을 미리 보여준다.
  const dimMeasurement = packingTotals ? dimMeasurementText(packingTotals.values) : "";
  /** 합계행 치수·케이스 수를 고치면 용적을 다시 계산해 칸에 넣는다 — 전에 저장된 용적이 칸을
   *  차지하고 있으면 자동값(placeholder)이 가려져 치수를 바꿔도 옛 용적이 그대로 남았다.
   *  세 변이 다 있을 때만 덮고, 그 뒤 용적 칸을 직접 고치면 그 값이 우선한다. */
  const packDims = (patch: Partial<PackingTotals>) => {
    if (!packingTotals) return;
    const auto = dimMeasurementText({ ...packingTotals.values, ...patch });
    packingTotals.onChange(auto ? { ...patch, measurement: auto } : patch);
  };
  const fmtNum = (n: number) => (n ? n.toLocaleString(undefined, { maximumFractionDigits: 3 }) : "");
  const fmtM3 = (n: number) => (n ? n.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : "");
  // 합계행 자동값(서버 packing_totals 와 같은 규칙) — 포장 종류: 품목이 모두 같은 종류면 그 이름,
  // 섞였으면 "Packages", 아무도 안 적었으면 Commercial Invoice 의 Packing.
  // 치수: 치수를 적은 품목이 모두 같은 치수면 그 치수(여럿이 다르면 하나로 합칠 수 없어 비운다).
  const autoKind = autoPackingKind(shown, packingTotals?.kindPlaceholder);
  const autoDims = autoPackingDims(shown);
  const sel = useRowSelection(items.length);
  const cur = (currency || "USD").toUpperCase();
  const unitListId = useId();
  const cols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "part_no", label: "Part No." },
    { key: "description", label: "Description", phone: true },
    { key: "maker", label: "Maker" },
    ...(hs ? [{ key: "hs_code", label: "HS Code" }] : []),
    { key: "qty", label: "Qty", className: "num", phone: true },
    { key: "unit", label: "Unit" },
    ...(packing
      ? [
          { key: "pkg_qty", label: "No. of Packages", className: "num", phone: true },
          { key: "pkg_kind", label: "Kind of Packages" },
          { key: "net_weight", label: "N.W. (kg)", className: "num" },
          { key: "gross_weight", label: "G.W. (kg)", className: "num" },
          // 발행 문서와 같은 순서 — Dim.(cm) L·W·H 다음에 Meas.(m³).
          { key: "dimension", label: "Dim. (cm)" },
          { key: "measurement", label: "Meas. (m³)", className: "num" },
        ]
      : [
          { key: "unit_price", label: `Unit Price (${cur})`, className: "num", phone: true },
          // 부대비용(Freight·Packing·Insurance) 입력칸이 합계행의 Amount 칸에 들어가는 문서
          // (PI·CI)에서는 폰에서도 Amount 열을 남긴다 — 접으면 그 입력칸까지 사라진다.
          { key: "amount", label: `Amount (${cur})`, className: "num", phone: Boolean(footerRows) },
        ]),
    { key: "remark", label: "Remark" },
  ];
  // 합계행이 "Total" 한 줄뿐인 문서만 폰에서 합계행을 내린다(총액은 하단 바에 있다).
  // 포장 합계·부대비용처럼 직접 입력하는 칸이 있는 합계행은 그대로 둔다.
  const grid = useItemGrid(tableId, cols, { phoneHideFoot: !packing && !footerRows });
  // 최종 합계행(footerRows 의 grand) 칸 나누기 — [1열~Unit Price 라벨] [Amount 값] [Remark 빈칸].
  const grandSegs = footerRows?.some((r) => r.grand) ? grandFootSegments(grid) : [];
  // fields 순서 = 아래 keys.cell(i, …) 열 번호. Packing List 와 금액 문서는 중간 컬럼 구성이
  // 통째로 달라 열 번호도 갈린다(공통 0..4 뒤가 갈리고 Remark 는 11 또는 7).
  const keys = useItemGridKeys<DocumentWorkItem>({
    items,
    onChange: setItems,
    fields: [
      "part_no", "description", "maker", ...(hs ? ["hs_code" as const] : []), "qty", "unit",
      ...(packing
        ? ["pkg_qty", "pkg_kind", "net_weight", "gross_weight", "dimension", "measurement"]
        : ["unit_price", "amount"]),
      "remark",
    ],
    numeric: ["qty", "unit_price", "amount"],
    blank: () => blankItem(packing),
    headers: [
      "Part No.", "Description", "Maker", ...(hs ? ["HS Code"] : []), "Qty", "Unit",
      ...(packing
        ? ["No. of Packages", "Kind of Packages", "N.W. (kg)", "G.W. (kg)", "Dim. (cm)", "Meas. (m³)"]
        : [`Unit Price (${cur})`, `Amount (${cur})`]),
      "Remark",
    ],
    sel,
    // patch() 와 같은 규칙: 숫자 컬럼의 빈 값은 0 으로 굳히고, 금액 문서는 Amount 를 다시 계산.
    normalizeRow: (it, changed) => {
      const next = { ...it };
      for (const k of ["qty", "unit_price", "amount"] as const) {
        if (changed.includes(k) && (next[k] === null || next[k] === undefined)) next[k] = 0;
      }
      if (!packing && (changed.includes("qty") || changed.includes("unit_price"))) {
        if (changed.includes("unit_price")) next.unit_price = rnd(num(next.unit_price));
        next.amount = rnd(num(next.qty) * num(next.unit_price));
      }
      if (packing && (changed.includes("dimension") || changed.includes("pkg_qty"))) return withAutoCbm(next);
      return next;
    },
  });
  const patchDim = (i: number, axis: number, v: string) => {
    const p = dimParts(items[i].dimension);
    p[axis] = v;
    patch(i, "dimension", dimJoin(p));
  };

  return (
    <div style={{ marginTop: 16 }}>
      <div className="items-head">
        <div className="sub-h">Item list</div>
        <ExcludedCountNote items={items} />
        <div className="items-head-actions">
          {headerActions}
          {!packing && onDecimals ? <DecimalsSelect value={decimals} onChange={changeDecimals} /> : null}
          <ItemColsButton grid={grid} />
          <ItemGridHint />
          <CopyRowsButton grid={keys} sel={sel} />
          <ExcludeSelectedButton items={items} sel={sel} onChange={setItems} />
          <MoveRowsButtons items={items} sel={sel} onChange={setItems} />
          <DeleteSelectedButton sel={sel} onDelete={() => deleteSelectedRows(items, sel, setItems)} />
          <button className="btn sm items-head-add" onClick={() => setItems([...items, blankItem(packing)])}>+ Add</button>
        </div>
      </div>
      <datalist id={unitListId}>
        {UNIT_OPTIONS.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      <div className="table-wrap item-box">
        <ItemGridStyle grid={grid} spans={grandSegs.map((s) => s.keys)} />
        <table className={`mini wide lead-tools ${grid.tableClass}${footerRows ? " doc-charge-foot" : ""}`}>
          <thead>
            <tr>
              <ItemSelectHeaderCell count={items.length} sel={sel} />
              <th className="seq">No.</th>
              <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
              <ItemTh grid={grid} k="description">Description</ItemTh>
              <ItemTh grid={grid} k="maker">Maker</ItemTh>
              {hs ? <ItemTh grid={grid} k="hs_code">HS Code</ItemTh> : null}
              <ItemTh grid={grid} k="qty" className="num">Qty</ItemTh>
              <ItemTh grid={grid} k="unit">Unit</ItemTh>
              {packing ? (
                <>
                  <ItemTh grid={grid} k="pkg_qty" className="num">No. of Packages</ItemTh>
                  <ItemTh grid={grid} k="pkg_kind">Kind of Packages</ItemTh>
                  <ItemTh grid={grid} k="net_weight" className="num">N.W. (kg)</ItemTh>
                  <ItemTh grid={grid} k="gross_weight" className="num">G.W. (kg)</ItemTh>
                  <ItemTh grid={grid} k="dimension">Dim. (cm) L × W × H</ItemTh>
                  <ItemTh grid={grid} k="measurement" className="num">Meas. (m³)</ItemTh>
                </>
              ) : (
                <>
                  <ItemTh grid={grid} k="unit_price" className="num">Unit Price ({cur})</ItemTh>
                  <ItemTh grid={grid} k="amount" className="num">Amount ({cur})</ItemTh>
                </>
              )}
              <ItemTh grid={grid} k="remark">Remark</ItemTh>
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => (
              <tr key={i} className={itemRowClass(i, isRowExcluded(item))}>
                <ItemSelectCell index={i} sel={sel} />
                {/* 제외 행은 번호를 비우고(발행 문서 번호와 어긋나지 않게) 제외 표식만 남긴다. */}
                <td className="seq" title={isRowExcluded(item) ? "Excluded from this document" : undefined}>
                  {seqNos[i] ?? "—"}
                </td>
                <td><textarea {...keys.cell(i, 0)} className="wrapcell" rows={1} value={item.part_no || ""} onChange={(e) => patch(i, "part_no", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 1)} className="desc" rows={1} value={item.description || ""} onChange={(e) => patch(i, "description", e.target.value)} /></td>
                <td><textarea {...keys.cell(i, 2)} className="wrapcell" rows={1} value={item.maker || ""} onChange={(e) => patch(i, "maker", e.target.value)} /></td>
                {hs ? (
                  <td>
                    <div className="hs-cell">
                      <input
                        {...keys.cell(i, 3)}
                        value={item.hs_code || ""}
                        placeholder={hsDefault || ""}
                        title={hsNote[i] || (hsDefault ? `Blank = document default ${hsDefault}` : "HS Code for this line")}
                        onChange={(e) => patch(i, "hs_code", e.target.value)}
                      />
                      <button
                        type="button"
                        className="hs-cell-btn"
                        disabled={hsBusy !== null || (!item.part_no && !item.description)}
                        title={hsNote[i] || "Suggest an HS Code for this line only"}
                        aria-label="Suggest HS Code for this line"
                        onClick={() => suggestRowHs(i)}
                      >
                        {hsBusy === i ? "…" : "✦"}
                      </button>
                    </div>
                  </td>
                ) : null}
                <td><AmountInput {...keys.cell(i, 3 + o)} className="num" value={item.qty} onChange={(e) => patch(i, "qty", e.target.value)} /></td>
                <td><input {...keys.cell(i, 4 + o)} list={unitListId} value={item.unit || "PCS"} onChange={(e) => patch(i, "unit", e.target.value)} /></td>
                {packing ? (
                  <>
                    <td><input {...keys.cell(i, 5)} className="num" value={String(item.pkg_qty ?? "")} onChange={(e) => patch(i, "pkg_qty", e.target.value)} /></td>
                    <td>
                      <PackingKindSelect
                        grid={{ "data-grid-row": i, "data-grid-col": 6 }}
                        value={item.pkg_kind || ""}
                        onChange={(v) => patch(i, "pkg_kind", v)}
                      />
                    </td>
                    <td><input {...keys.cell(i, 7)} className="num" value={String(item.net_weight || "")} onChange={(e) => patch(i, "net_weight", e.target.value)} /></td>
                    <td><input {...keys.cell(i, 8)} className="num" value={String(item.gross_weight || "")} onChange={(e) => patch(i, "gross_weight", e.target.value)} /></td>
                    <td>{/* 치수 L·W·H(cm) — 세 칸을 다 적으면 Meas. 가 L×W×H×Pkgs 로 자동 계산된다. */}
                      {(() => {
                        const d = dimParts(item.dimension);
                        return (
                          <span className="pack-dim">
                            <input {...keys.cell(i, 9)} value={d[0]} placeholder="L" title="Length (cm)" onChange={(e) => patchDim(i, 0, e.target.value)} />
                            <em>×</em>
                            <input value={d[1]} placeholder="W" title="Width (cm)" onChange={(e) => patchDim(i, 1, e.target.value)} />
                            <em>×</em>
                            <input value={d[2]} placeholder="H" title="Height (cm)" onChange={(e) => patchDim(i, 2, e.target.value)} />
                          </span>
                        );
                      })()}
                    </td>
                    <td><input {...keys.cell(i, 10)} className="num" value={String(item.measurement ?? "")} title="Auto: L × W × H × Pkgs ÷ 1,000,000 — editable" onChange={(e) => patch(i, "measurement", e.target.value)} /></td>
                  </>
                ) : (
                  <>
                    <td><AmountInput {...keys.cell(i, 5 + o)} className="num" value={item.unit_price} decimals={decimals} onChange={(e) => patch(i, "unit_price", e.target.value)} /></td>
                    <td><AmountInput {...keys.cell(i, 6 + o)} className="num" value={item.amount} decimals={decimals} onChange={(e) => patch(i, "amount", e.target.value)} /></td>
                  </>
                )}
                <td><textarea {...keys.cell(i, packing ? 11 : 7 + o)} className="wrapcell" rows={1} value={item.remark || ""} onChange={(e) => patch(i, "remark", e.target.value)} /></td>
              </tr>
            ))}
          </tbody>
          {/* 합계행 — 컬럼당 1셀(숨김/폭 조절 정렬 유지). Total=Unit price(8열), 값=Amount(9열). */}
          {!packing ? (
            <tfoot>
              {footerRows ? (
                // 금액 문서 확장 합계(예: Proforma Invoice) — 라벨=8열, 값=9열에 정렬.
                // grand(최종 합계)행은 좌측 셀(1~8열)을 하나로 합쳐 라벨을 넓게 표기.
                footerRows.map((r, idx) =>
                  r.grand ? (
                    // 최종 합계행 — 라벨 칸을 1열~Unit Price 까지 한 셀로 합친다. 숨긴 컬럼은 빼고 세어
                    // colspan 을 잡고, .ig-foot 로 nth-child 폭/숨김 규칙에서 빼는 대신 igSpan 으로 폭을 고정.
                    <tr key={idx} className="foot-grand">
                      {grandSegs.map((s) => (
                        <td
                          key={s.role}
                          className={`ig-foot${s.role === "label" ? " total-label" : s.role === "value" ? " num total-value" : ""}`}
                          colSpan={s.keys.length}
                          {...igSpan(s.keys)}
                        >
                          {s.role === "label" ? r.label : s.role === "value" ? r.value : null}
                        </td>
                      ))}
                    </tr>
                  ) : (
                    <tr key={idx} className={r.strong ? "foot-strong" : r.plain ? "foot-plain" : undefined}>
                      <td></td>{/* 1 sel */}
                      <td></td>{/* 2 No. */}
                      <td></td>{/* 3 part_no */}
                      <td></td>{/* 4 description */}
                      <td></td>{/* 5 maker */}
                      {hs ? <td></td> : null}{/* hs_code */}
                      <td></td>{/* 6 qty */}
                      <td></td>{/* 7 unit */}
                      <td className="total-label">{r.label}</td>{/* 8 unit_price */}
                      <td className="num total-value">{r.value}</td>{/* 9 amount */}
                      <td></td>{/* 10 remark */}
                    </tr>
                  )
                )
              ) : (
                <tr>
                  <td></td>{/* 1 sel */}
                  <td></td>{/* 2 No. */}
                  <td></td>{/* 3 part_no */}
                  <td></td>{/* 4 description */}
                  <td></td>{/* 5 maker */}
                  {hs ? <td></td> : null}{/* hs_code */}
                  <td></td>{/* 6 qty */}
                  <td></td>{/* 7 unit */}
                  <td className="total-label">Total</td>{/* 8 unit_price */}
                  <td className="num total-value">{/* 9 amount */}
                    <DualCurrencyAmount value={total} currency={currency} />
                    <span className="fx-note">{fxRateText()}</span>
                  </td>
                  <td></td>{/* 10 remark */}
                </tr>
              )}
            </tfoot>
          ) : (
            /* Packing 합계행 — 컬럼당 1셀. packingTotals 를 주면 선적 전체 포장 규격을 직접
               입력받고(품목별 합계는 placeholder 로만 보여준다), 안 주면 합산값만 표시한다. */
            <tfoot>
              <tr>
                <td></td>{/* 1 sel */}
                <td></td>{/* 2 No. */}
                <td></td>{/* 3 part_no */}
                <td></td>{/* 4 description */}
                <td></td>{/* 5 maker */}
                {/* 합계 라벨은 Qty 칸에 둔다 — 폰에서 핵심 칸만 남길 때 Unit 은 접히므로,
                    거기 두면 합계줄이 라벨 없이 숫자만 남는다(Qty 는 항상 보인다). */}
                <td className="total-label">Total</td>{/* 6 qty */}
                <td></td>{/* 7 unit */}
                {packingTotals ? (
                  <>
                    <td>{/* 8 pkg_qty */}
                      <input
                        className="num" value={packingTotals.values.cases}
                        placeholder={fmtNum(pkgTotal)} title="Total number of packages"
                        onChange={(e) => packDims({ cases: e.target.value })}
                      />
                    </td>
                    <td>{/* 9 pkg_kind */}
                      <PackingKindSelect
                        value={packingTotals.values.kind}
                        autoLabel={`Auto · ${autoKind}`}
                        onChange={(v) => packingTotals.onChange({ kind: v })}
                      />
                    </td>
                    <td>{/* 10 net_weight */}
                      <input
                        className="num" value={packingTotals.values.net_weight}
                        placeholder={fmtNum(nwTotal)} title="Net weight (kg)"
                        onChange={(e) => packingTotals.onChange({ net_weight: e.target.value })}
                      />
                    </td>
                    <td>{/* 11 gross_weight */}
                      <input
                        className="num" value={packingTotals.values.gross_weight}
                        placeholder={fmtNum(gwTotal)} title="Gross weight (kg)"
                        onChange={(e) => packingTotals.onChange({ gross_weight: e.target.value })}
                      />
                    </td>
                    <td>{/* 12 dimension — L × W × H (cm) */}
                      <span className="pack-dim">
                        <input value={packingTotals.values.dim_l} placeholder={autoDims[0] || "L"} title="Length (cm)"
                          onChange={(e) => packDims({ dim_l: e.target.value })} />
                        <em>×</em>
                        <input value={packingTotals.values.dim_w} placeholder={autoDims[1] || "W"} title="Width (cm)"
                          onChange={(e) => packDims({ dim_w: e.target.value })} />
                        <em>×</em>
                        <input value={packingTotals.values.dim_h} placeholder={autoDims[2] || "H"} title="Height (cm)"
                          onChange={(e) => packDims({ dim_h: e.target.value })} />
                      </span>
                    </td>
                    <td>{/* 13 measurement */}
                      <input
                        className="num" value={packingTotals.values.measurement}
                        placeholder={dimMeasurement || fmtM3(measTotal)} title="Measurement (m³)"
                        onChange={(e) => packingTotals.onChange({ measurement: e.target.value })}
                      />
                    </td>
                  </>
                ) : (
                  <>
                    <td className="num total-value">{fmtNum(pkgTotal)}</td>{/* 8 pkg_qty */}
                    <td>{autoKind}</td>{/* 9 pkg_kind */}
                    <td className="num total-value">{fmtNum(nwTotal)}</td>{/* 10 net_weight */}
                    <td className="num total-value">{fmtNum(gwTotal)}</td>{/* 11 gross_weight */}
                    <td>{autoDims[0] ? autoDims.join(" × ") : ""}</td>{/* 12 dimension */}
                    <td className="num total-value">{fmtM3(measTotal)}</td>{/* 13 measurement */}
                  </>
                )}
                <td></td>{/* 14 remark */}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

function MissingWarning({
  missing,
}: {
  missing: { part_no: string; description: string; order_qty: number; doc_qty: number }[];
}) {
  if (missing.length === 0) return <div className="alert-ok">Document items match the order.</div>;
  return (
    <div className="state error">
      {missing.length} missing or short-quantity item(s):{" "}
      {missing.map((m) => `${m.part_no || m.description} (${m.doc_qty}/${m.order_qty})`).join(", ")}
    </div>
  );
}

function DownloadButton({
  orderId,
  kind,
  label,
  disabled,
}: {
  orderId: number;
  kind: "ci/pdf" | "ci/xlsx" | "sm/pdf" | "sm/xlsx" | "pl/pdf" | "pl/xlsx" | "tax/xlsx";
  label: string;
  disabled: boolean;
}) {
  async function download() {
    const res = await fetch(documentDownloadUrl({ orderId }, kind), {
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    });
    if (!res.ok) throw new Error("download failed");
    const blob = await res.blob();
    const filename = filenameFromDisposition(res, kind.replace("/", "_"));
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    const doc = driveDocOf(kind);
    if (doc) archiveIssuedDoc(blob, filename, driveRefOf({ orderId }), doc);
  }

  return (
    <button className="btn" disabled={disabled} onClick={download}>
      {label}
    </button>
  );
}

// 내려받은 문서를 드라이브 프로젝트 폴더(04 INV)에 남길 때의 종류와 열쇠.
// 홈택스 업로드용 xlsx(tax/xlsx)는 고객에게 나가는 문서가 아니라 남기지 않는다.
function driveDocOf(kind: string): DriveDoc | null {
  const k = kind.split("/")[0];
  return k === "pi" || k === "ci" || k === "pl" || k === "sm" ? k : null;
}
function driveRefOf(t: DocTarget): string {
  return "orderId" in t ? `order:${t.orderId}` : `rfq:${t.rfqId}`;
}

// PI·CI·PL 저장본을 드라이브 04 INV 에 남기는 창 — 저장 직후 묻는 창과 📁 Save to Drive 단추가 함께 쓴다.
const DOC_DRIVE_LABEL = { pi: "Proforma Invoice", ci: "Commercial Invoice", pl: "Packing List" } as const;
function docDriveReqFor(target: DocTarget, data: DocumentDetail, kind: keyof typeof DOC_DRIVE_LABEL, no: string, note = "") {
  const label = DOC_DRIVE_LABEL[kind];
  return docDriveRequest({
    rfqId: "rfqId" in target ? target.rfqId : data.order.rfq_id ?? 0,
    ref: driveRefOf(target),
    label: no || label,
    note,
    files: [
      { name: driveFileName(no, label, "pdf"), url: documentDownloadUrl(target, `${kind}/pdf`) },
      { name: driveFileName(no, label, "xlsx"), url: documentDownloadUrl(target, `${kind}/xlsx`) },
    ],
  });
}
const docDriveRfqId = (target: DocTarget, data: DocumentDetail) =>
  "rfqId" in target ? target.rfqId : data.order.rfq_id ?? 0;

// 문서 미리보기 — 다운로드와 동일한 PDF 를 받아 모달 iframe 으로 인라인 표시한다.
// PDF 는 저장된 문서 기준으로 생성되므로 저장 전에는 비활성(Download 와 동일 규약).
function DocPreviewButton({
  target,
  kind,
  filename,
  disabled,
  xlsxKind,
  beforeOpen,
}: {
  target: DocTarget;
  kind: "pi/pdf" | "ci/pdf" | "sm/pdf" | "pl/pdf";
  filename: string;
  disabled: boolean;
  /** 미리보기 전에 실행(예: 편집 중인 값 저장). */
  beforeOpen?: () => Promise<void>;
  // 지정 시 미리보기 우측상단에 Excel 다운로드 버튼을 노출한다.
  xlsxKind?: "pi/xlsx" | "ci/xlsx" | "sm/xlsx" | "pl/xlsx";
}) {
  const [url, setUrl] = useState<string | null>(null);
  // 저장 파일명 = 서버가 붙인 문서번호(Invoice No. 등). 못 받으면 filename(고정 이름).
  const [saveName, setSaveName] = useState(filename);
  const [busy, setBusy] = useState(false);
  const resize = useResizable({ storageKey: "ktms:doc-preview-size", minW: 360, minH: 280 });

  async function open() {
    setBusy(true);
    try {
      // 미리보기는 서버가 저장된 값으로 그린다 — 화면에서 고친 값이 보이도록 먼저 저장한다.
      if (beforeOpen) await beforeOpen();
      const res = await fetch(documentDownloadUrl(target, kind), {
        headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      });
      if (!res.ok) throw new Error("preview failed");
      setSaveName(filenameFromDisposition(res, filename));
      setUrl(URL.createObjectURL(await res.blob()));
    } catch (e) {
      alert(e instanceof Error ? e.message : "미리보기를 열 수 없습니다.");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (url) URL.revokeObjectURL(url);
    setUrl(null);
  }

  function savePdf() {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = saveName;
    a.click();
    // 미리보기에서 내려받는 순간이 발행이다 — 그 PDF 를 드라이브 04 INV 에도 남긴다.
    const doc = driveDocOf(kind);
    if (doc) archiveIssuedDocUrl(url, saveName, driveRefOf(target), doc);
  }

  async function saveExcel() {
    if (!xlsxKind) return;
    try {
      const res = await fetch(documentDownloadUrl(target, xlsxKind), {
        headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      });
      if (!res.ok) throw new Error("Excel download failed");
      const blob = await res.blob();
      const excelUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = excelUrl;
      a.download = filenameFromDisposition(res, saveName.replace(/\.pdf$/i, ".xlsx"));
      a.click();
      URL.revokeObjectURL(excelUrl);
      const doc = driveDocOf(xlsxKind);
      if (doc) archiveIssuedDoc(blob, a.download, driveRefOf(target), doc);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Excel download failed");
    }
  }

  return (
    <>
      <button className="btn doc-preview-btn" disabled={disabled || busy} onClick={open}>
        {busy ? "Opening…" : "Preview"}
      </button>
      {url && typeof document !== "undefined"
        ? createPortal(
            <div className="doc-preview-backdrop" onClick={close}>
              <div
                ref={resize.ref}
                className="doc-preview-modal pl-modal--resizable"
                style={resize.style}
                onClick={(e) => e.stopPropagation()}
              >
                {resize.handles}
                <div className="doc-preview-head pl-modal-head--drag" {...resize.dragHandleProps}>
                  <span className="doc-preview-title">{filename}</span>
                  <div className="doc-preview-acts">
                    {xlsxKind ? <button className="btn sm" onClick={saveExcel}>Excel Download</button> : null}
                    <button className="btn sm doc-preview-save" onClick={savePdf}>PDF Download</button>
                    <button className="btn sm" onClick={close}>Close</button>
                  </div>
                </div>
                <iframe className="doc-preview-frame" src={url} title="Preview" />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function normalizeItems(items: DocumentWorkItem[], packing = false): DocumentWorkItem[] {
  return (items || []).map((item, idx) => ({
    item_no: item.item_no || idx + 1,
    part_no: item.part_no || "",
    description: item.description || "",
    maker: item.maker || "",
    origin: item.origin || "",
    qty: num(item.qty || 1),
    unit: item.unit || "PCS",
    unit_price: packing ? item.unit_price ?? null : num(item.unit_price || 0),
    amount: packing ? item.amount ?? null : num(item.amount || num(item.qty || 1) * num(item.unit_price || 0)),
    hs_code: item.hs_code || "",
    remark: item.remark || "",
    package: item.package || "",
    pkg_qty: item.pkg_qty ?? "",
    pkg_kind: item.pkg_kind || "",
    net_weight: item.net_weight || "",
    gross_weight: item.gross_weight || "",
    measurement: item.measurement ?? "",
    dimension: item.dimension || "",
    // 문서 제외 표식은 저장값에서 그대로 이어받는다(다시 열어도 제외 상태 유지).
    excluded: !!item.excluded,
  }));
}

function blankItem(packing: boolean): DocumentWorkItem {
  return normalizeItems([{ part_no: "", description: "", qty: 1, unit: "PCS" }], packing)[0];
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// 선택한 오더의 기본정보 — Order 드롭다운과 편집 영역 사이(편집기 상단)에 표시.
// 진행현황 상세 모달과 동일한 intl-meta(대문자 라벨 + 값) 디자인 패턴.
function DocOrderInfo({ order }: { order: DocumentDetail["order"] }) {
  if (!order.id) return null;
  return (
    <dl className="intl-meta" style={{ margin: "0 0 14px" }}>
      <div><dt>Project No.</dt><dd><b><ProjectNo value={order.project_no} /></b></dd></div>
      <div><dt>First RFQ at</dt><dd>{(order.first_rfq_at || "").replace("T", " ") || "—"}</dd></div>
      <div><dt>Type</dt><dd>{tr(order.work_type) || "—"}</dd></div>
      <div><dt>Trade type</dt><dd>{tr(order.trade_type) || "—"}</dd></div>
      <div><dt>Project</dt><dd>{order.project_title || "—"}</dd></div>
      <div><dt>Customer</dt><dd>{order.customer || "—"}</dd></div>
      <div><dt>Vendor</dt><dd>{order.vendor || "—"}</dd></div>
      <div><dt>Vessel</dt><dd>{order.vessel || "—"}</dd></div>
      <div><dt>PO No.</dt><dd>{order.po_no || "—"}</dd></div>
      <div><dt>Items</dt><dd>{order.items.length}</dd></div>
      <div><dt>Customer Tax ID</dt><dd>{order.customer_tax_id || "—"}</dd></div>
    </dl>
  );
}

// 오더 미선택 시 편집 폼을 빈칸으로 보여주기 위한 합성 빈 상세(order.id===0).
function emptyDocDetail(): DocumentDetail {
  return {
    order: {
      id: 0, rfq_id: 0, assignee_id: 0, po_no: "", kms_order_no: "", date: "", status: "",
      customer: "", customer_email: "", customer_address: "", customer_tax_id: "", vessel: "",
      project_title: "", project_no: "", first_rfq_at: "", work_type: "", vendor: "", trade_type: "", service_info: {},
      tracking_token: "", consignee_confirmed_date: "", vendor_docs_sent_date: "",
      items: [],
    },
    pod: null,
    stage_done: { "7": false, "8": false, tax: false, "10": false },
    pi: null, ci: null, pl: null, sa: null, tax: null,
    smtp_configured: false,
  };
}


/** 송장 품목을 물품 줄과 미수 이월 줄(carry_ar_id)로 가른다. 이월 줄은 품목표에 보이지 않고
 *  합계의 VAT 아래 "Other" 로 더해진다(발행 PDF·Excel 의 split_carry_items 와 같은 규칙). */
function splitCarry(items: DocumentWorkItem[]): { goods: DocumentWorkItem[]; carry: DocumentWorkItem[]; other: number } {
  const goods: DocumentWorkItem[] = [];
  const carry: DocumentWorkItem[] = [];
  for (const it of items) (it.carry_ar_id ? carry : goods).push(it);
  const other = includedRows(carry).reduce((s, i) => s + num(i.amount), 0);
  return { goods, carry, other };
}

/** "Other" 줄의 내역 — PI 의 Remark 칸에 들어가는 한 줄. 뺄 때도 이 문장으로 찾아 지운다. */
function carryRemarkLine(c: CarryOver): string {
  const amt = c.outstanding.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const from = [c.project_no, c.invoice_no ? `Inv. ${c.invoice_no}` : ""].filter(Boolean).join(", ");
  return `Other — ${c.description || "Outstanding charge"} ${c.currency} ${amt} carried over from the previous order${from ? ` (${from})` : ""}, payable with this invoice.`;
}

/** PI·CI 편집기 위의 띠 — 이 고객사가 지난 딜에서 "다음 오더 때" 내기로 한 돈(예: P-084 운임 USD 200).
 *  "Add to this invoice" 를 누르면 품목 한 줄(carry_ar_id 표식)로 들어간다. 문서 합계·PDF·Excel 엔 실리고,
 *  이 딜의 받을 돈(AR)에서는 빠진다 — 돈은 원래 딜 청구서에 남아 있으므로, 고객이 이 청구서대로 내면
 *  그중 이 몫은 원래 딜(9단계 AR)에 수금으로 적는다. 통화는 원래 청구서 통화 그대로만 얹는다. */
function CarryOverBanner({ rfqId, items, setItems, currency, editable, setTerms }: {
  rfqId: number; items: DocumentWorkItem[]; setItems: (v: DocumentWorkItem[]) => void;
  currency: string; editable: boolean;
  /** PI: 얹을 때 Remark 칸에 내역 한 줄을 넣고 켠다(뺄 때 그 줄도 지운다). CI 는 Remark 칸이 없어
   *  발행 문서가 내역을 스스로 적는다(carry_remark_lines). */
  setTerms?: (fn: (t: Record<string, string>) => Record<string, string>) => void;
}) {
  const [list, setList] = useState<CarryOver[]>([]);
  useEffect(() => {
    if (!rfqId) return;
    let alive = true;
    fetchCarryOvers(rfqId).then((r) => { if (alive) setList(r.items); }).catch(() => { /* 띠만 안 뜬다 */ });
    return () => { alive = false; };
  }, [rfqId]);
  const here = new Set(items.map((it) => Number(it.carry_ar_id || 0)).filter(Boolean));
  // 이 문서에 이미 실린 줄인데 목록에서 사라진(다 받은) 것도 표식은 남는다 — 띠는 열린 것만 다룬다.
  if (!list.length) return null;
  const money = (n: number, cur: string) =>
    `${cur} ${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  const add = (c: CarryOver) => {
    const what = c.description || "Charge";
    setItems([...items, {
      part_no: "",
      description: `${what} — carried over from ${c.project_no || "previous order"}${c.invoice_no ? ` (Inv. ${c.invoice_no})` : ""}`,
      qty: 1,
      unit: "LOT",
      unit_price: c.outstanding,
      amount: c.outstanding,
      remark: "",
      carry_ar_id: c.ar_id,
    }]);
    const line = carryRemarkLine(c);
    setTerms?.((t) => {
      const cur = String(t.pi_remark || "");
      if (cur.split("\n").some((l) => l.trim() === line)) return { ...t, pi_remark_on: "1" };
      return { ...t, pi_remark_on: "1", pi_remark: cur.trim() ? `${cur.replace(/\s+$/, "")}\n${line}` : line };
    });
  };
  const remove = (c: CarryOver) => {
    setItems(items.filter((it) => Number(it.carry_ar_id || 0) !== c.ar_id));
    const line = carryRemarkLine(c);
    setTerms?.((t) => ({
      ...t,
      pi_remark: String(t.pi_remark || "").split("\n").filter((l) => l.trim() !== line).join("\n"),
    }));
  };
  return (
    <div className="carry-banner">
      <div className="carry-banner-h">⇢ This customer agreed to pay these with their next order</div>
      <ul>
        {list.map((c) => {
          const on = here.has(c.ar_id);
          const elsewhere = c.carried_in.filter((p) => !(on && p.rfq_id === rfqId));
          const sameCur = c.currency.toUpperCase() === (currency || "").toUpperCase();
          return (
            <li key={c.ar_id}>
              <span className="carry-amt">{money(c.outstanding, c.currency)}</span>
              <span>{c.description || "Charge"}</span>
              <a href={`/project?rfq=${c.rfq_id}&stage=9`} className="muted">{[c.project_no, c.invoice_no].filter(Boolean).join(" · ")}</a>
              {c.note ? <span className="hint-inline">“{c.note}”</span> : null}
              {elsewhere.length && !on ? (
                <span className="hint-inline">already on {elsewhere.map((p) => [p.project_no, p.no].filter(Boolean).join(" ")).join(", ")}</span>
              ) : null}
              {on ? (
                <>
                  <span className="ar-badge carry">✓ On this invoice</span>
                  {editable ? <button type="button" className="btn xs" onClick={() => remove(c)}>Remove</button> : null}
                </>
              ) : editable ? (
                <button type="button" className="btn sm primary" disabled={!sameCur} onClick={() => add(c)}
                        title={sameCur ? "Add one line for this amount to the invoice below (save to keep it)"
                          : `This invoice is in ${currency} — the carried amount is in ${c.currency}. Switch the invoice currency to ${c.currency} to add it as is.`}>
                  ＋ Add to this invoice
                </button>
              ) : null}
              {!sameCur && !on && editable ? <span className="hint-inline">{c.currency} only — this invoice is {currency}</span> : null}
            </li>
          );
        })}
      </ul>
      {here.size ? (
        <p className="hint-inline" style={{ margin: "6px 0 0" }}>
          The added amount shows below VAT as &quot;Other&quot; (explained in Remark) — it counts in this document&apos;s total but not in this deal&apos;s receivable. When the customer pays,
          record that part as received on the original deal&apos;s invoice (stage 9).
        </p>
      ) : null}
    </div>
  );
}
