"use client";

import AmountInput from "@/components/common/AmountInput";
import { filenameFromDisposition } from "@/lib/download";
import DecimalsSelect from "@/components/common/DecimalsSelect";
import DiscountSummary from "@/components/common/DiscountSummary";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useResizable } from "@/lib/useResizable";
import {
  createOrder,
  createPurchaseOrder,
  fetchPoDetail,
  fetchPoWorkOptions,
  previewVendorPo,
  parseOrderPdf,
  sendVendorPo,
  vendorPoPdfUrl,
  archiveIssuedDoc,
  archiveIssuedDocUrl,
  vendorPoXlsxUrl,
  updateOrder,
  deleteOrder,
  fetchVendorPoDetail,
  updatePurchaseOrder,
  deletePurchaseOrder,
  fetchNextPoNo,
  fetchRfqVendorQuotes,
} from "@/lib/api";
import { getToken, can, canEditDeal, editBlockReason } from "@/lib/auth";
import { useCachedData, invalidateCache } from "@/lib/useCachedData";
import FilterTable, { ColumnDef } from "@/components/common/FilterTable";
import { identityColumns, projectNoColumn } from "@/components/common/identityColumns";
import VendorName from "@/components/common/VendorName";
import VendorSelect from "@/components/common/VendorSelect";
import CustomerName from "@/components/common/CustomerName";
import RecordStrip from "@/components/common/RecordStrip";
import Modal from "@/components/common/Modal";
import { QuoteLedgerBadge } from "@/components/common/QuoteLedger";
import { orderSeqLabel } from "@/lib/orderSeq";
import { fetchQuoteLines, type QuoteLedger } from "@/lib/api";
import BaseMetaRows, { ModalTitle } from "@/components/common/BaseMeta";
import CurrencyToggle from "@/components/common/CurrencyToggle";
import TermsEditor from "@/components/common/TermsEditor";
import ComboBox from "@/components/common/ComboBox";
import DocSendPanel from "@/components/common/DocSendPanel";
import DriveSaveButton from "@/components/common/DriveSaveButton";
import { docDriveRequest, driveFileName, promptDriveSave } from "@/lib/driveSave";
import DetailTabBar, { DetailTab } from "@/components/common/DetailTabBar";
import { sortByDocNo } from "@/lib/sort";
import { TERM_PRESETS } from "@/lib/terms";
import {
  amountInputValue,
  DeleteSelectedButton,
  deleteSelectedRows,
  DualCurrencyAmount,
  ExcludeSelectedButton,
  ExcludedCountNote,
  fxRateText,
  includedRows,
  includedSeqNos,
  isRowExcluded,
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
  roundTo,
  StageTotal,
  useRowSelection,
  MoveRowsButtons,
} from "@/components/common/itemTable";
import { OPTION_ROW_KIND, isOptionRow, countedItems, hasOptions, optionPlan } from "@/lib/quoteOptions";
import { useItemGrid, ItemTh, ItemGridStyle, ItemColsButton, type ItemCol } from "@/components/common/itemGrid";
import CategoryCell from "@/components/common/CategoryCell";
import { tr } from "@/lib/labels";
import type {
  PoDetail as PoDetailT,
  PoWorkItem,
  PoWorkOptions,
  VendorPoPreview,
  PurchaseOrderDetail,
  VendorQuoteForImport,
  QuotationTerms,
  RfqSourceFile,
  VendorOption,
} from "@/lib/types";
import SourceFilesList from "@/components/common/SourceFilesList";
import { withDefaultTerms, NO_WARRANTY } from "@/lib/terms";
import { useEditGate } from "@/lib/viewMode";
import { orCancelled, useScanCancel } from "@/lib/useScanCancel";

type OrderOpt = PoWorkOptions["orders"][number];
type PoOpt = PoWorkOptions["purchase_orders"][number];

// Auto-fill 소스 파일 메타 시각용 로컬 "YYYY-MM-DDTHH:MM".
function nowLocalMeta(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function PoScreen() {
  const params = useSearchParams();
  const orderParam = params.get("order");
  const tabParam = params.get("tab");
  const deepOrderId = orderParam ? Number(orderParam) : null;

  const { data: options, refresh } = useCachedData(
    "po:work-options",
    fetchPoWorkOptions
  );

  // 액션 후: 옵션 새로고침 + 대시보드/파이프라인 캐시 무효화
  function load() {
    invalidateCache("dashboard");
    invalidateCache("pipeline");
    return refresh();
  }

  if (!options) return <div className="state">Loading details…</div>;

  return <PoActionTabs options={options} deepOrderId={deepOrderId} initialTab={tabParam} onChanged={load} />;
}

export function PoActionTabs({
  options,
  deepOrderId,
  deepRfqId,
  initialTab,
  onChanged,
  embedded,
}: {
  options: PoWorkOptions;
  deepOrderId: number | null;
  // 프로젝트 워크스페이스에서 이 프로젝트(RFQ)로 신규 오더를 자동 연결하기 위한 rfq_id.
  deepRfqId?: number | null;
  initialTab?: string | null;
  onChanged: () => void;
  // embedded: 프로젝트 워크스페이스 내부. 내부 탭바·전역 목록·생성 없이 이 프로젝트의
  // 단건 상세를 인라인으로 보여준다. 어느 단계(customer/vendor)인지는 initialTab이 결정.
  embedded?: boolean;
}) {
  const [tab, setTab] = useState(initialTab === "vendor" ? "vendor" : "customer");
  useEffect(() => {
    if (initialTab === "vendor" || initialTab === "customer") setTab(initialTab);
  }, [initialTab]);
  const tabs = [
    { key: "customer", label: "5. P/O Received" },
    { key: "vendor", label: "6. P/O Sent" },
  ];

  return (
    <div className="action-tabs">
      {embedded ? null : (
        <div className="page-tabs">
          {tabs.map((t) => (
            <button
              key={t.key}
              className={tab === t.key ? "on" : ""}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {tab === "customer" ? (
        <CustomerPoTab options={options} deepOrderId={deepOrderId} deepRfqId={deepRfqId} onChanged={onChanged} embedded={embedded} />
      ) : (
        <VendorPoTab options={options} deepOrderId={deepOrderId} onChanged={onChanged} embedded={embedded} />
      )}
    </div>
  );
}

// ── 5. Customer P/O 수신 ────────────────────────────────────────────────────
function CustomerPoTab({
  options,
  deepOrderId,
  deepRfqId,
  onChanged,
  embedded,
}: {
  options: PoWorkOptions;
  deepOrderId: number | null;
  deepRfqId?: number | null;
  onChanged: () => void;
  embedded?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(deepOrderId);

  useEffect(() => {
    setDetailId(deepOrderId);
  }, [deepOrderId]);

  // 프로젝트 워크스페이스: 이 프로젝트(RFQ)의 고객 P/O(오더)들. 여러 건이면 선택기 +
  // '+ Add another P/O'. 없거나 신규 추가면 등록 폼(현재 프로젝트로 자동 연결).
  if (embedded) {
    // 복수 P/O는 K-Maris PO 번호 오름차순(숫자 빠른 순)으로 좌→우 배치.
    const projectOrders = sortByDocNo(
      deepRfqId != null
        ? options.orders.filter((o) => o.rfq_id === deepRfqId)
        : deepOrderId
        ? options.orders.filter((o) => o.id === deepOrderId)
        : [],
      (o) => o.po_no,
      (o) => o.id
    );

    if (projectOrders.length === 0 || adding) {
      return (
        <div className="embedded-detail">
          <div className="embedded-add-head">
            {projectOrders.length ? (
              <button type="button" className="btn" onClick={() => setAdding(false)}>← Back</button>
            ) : null}
            <span className="form-section-title" style={{ margin: 0 }}>Basic Info</span>
          </div>
          <CustomerPoNewForm
            options={options}
            projectRfqId={deepRfqId ?? null}
            onChanged={() => { setAdding(false); onChanged(); }}
          />
        </div>
      );
    }

    const selected = projectOrders.find((o) => o.id === detailId) ?? projectOrders[0];
    return (
      <div className="embedded-po-list">
        <div className="embedded-record-bar pane-row">
          {projectOrders.length > 1 ? (
            <RecordStrip ariaLabel="Customer POs" activeKey={selected.id}>
              {projectOrders.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={o.id === selected.id ? "on" : ""}
                  onClick={() => setDetailId(o.id)}
                  title={`Order ${orderSeqLabel(projectOrders, o.id, o.project_no)} — in the order it was received`}
                >
                  <span className="po-seq">{orderSeqLabel(projectOrders, o.id, o.project_no)}</span>
                  {o.po_no || o.vessel || `PO ${o.id}`}
                </button>
              ))}
            </RecordStrip>
          ) : (
            <span className="embedded-record-current">
              <CustomerName name={selected.customer || ""} />
              <b className="rec-doc-no">{selected.po_no || ""}</b>
            </span>
          )}
          <button type="button" className="btn primary sm" onClick={() => setAdding(true)}>+ Add another P/O</button>
        </div>
        <OrderDetailModal
          orderId={selected.id}
          options={options}
          onClose={onChanged}
          onChanged={onChanged}
          inline
        />
      </div>
    );
  }

  const columns: ColumnDef<OrderOpt>[] = [
    projectNoColumn<OrderOpt>({ projectNo: (o) => o.project_no, firstRfqAt: (o) => o.first_rfq_at }),
    ...identityColumns<OrderOpt>({
      customer: (o) => o.customer,
      projectTitle: (o) => o.project_title || "",
      contactPerson: (o) => o.contact_person || "",
      vessel: (o) => o.vessel,
      workType: (o) => o.work_type,
      tradeType: (o) => o.trade_type,
      pic: (o) => o.assignee || "",
    }),
    {
      key: "po_no",
      label: "PO No.",
      text: (o) => o.po_no || "",
      render: (o) => (
        <div className="proj-cell">
          <div className="pn">{o.po_no || <span className="muted">—</span>}</div>
          {o.date ? <div className="pn-at">{o.date}</div> : null}
        </div>
      ),
    },
    { key: "items", label: "Items", numeric: true, text: (o) => String(o.items.length), sortValue: (o) => o.items.length },
    { key: "status", label: "Status", text: (o) => o.status || "", filter: "facet", render: (o) => <span className="ar-badge">{o.status}</span> },
  ];

  return (
    <>
      <FilterTable
        tableId="po-orders"
        rows={options.orders}
        columns={columns}
        getRowKey={(o) => o.id}
        onRowClick={(o) => setDetailId(o.id)}
        defaultSortKey="project_no"
        defaultSortDir="desc"
        empty="No orders registered."
        actions={
          can("po", "create") ? (
            <button className="btn primary" onClick={() => setAdding(true)}>
              + New order
            </button>
          ) : null
        }
      />

      {adding ? (
        <Modal title="New order" onClose={() => setAdding(false)} wide>
          <CustomerPoNewForm
            options={options}
            onChanged={() => {
              setAdding(false);
              onChanged();
            }}
          />
        </Modal>
      ) : null}

      {detailId !== null ? (
        <OrderDetailModal
          orderId={detailId}
          options={options}
          onClose={() => setDetailId(null)}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
}

// 오더 상세(보기 → 수정 → 저장 / 삭제)
function OrderDetailModal({
  orderId,
  options,
  onClose,
  onChanged,
  inline,
}: {
  orderId: number;
  options: PoWorkOptions;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const order = options.orders.find((o) => o.id === orderId);
  const [detail, setDetail] = useState<PoDetailT | null>(null);
  const [customerId, setCustomerId] = useState<number | "">("");
  const [vesselId, setVesselId] = useState<number | "">("");
  const [poNo, setPoNo] = useState("");
  const [date, setDate] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [tradeType, setTradeType] = useState("수출");
  const [promised, setPromised] = useState("");
  const [items, setItems] = useState<PoWorkItem[]>([]);
  // 총액 할인율(%) — 견적과 같은 Subtotal − Discount = Final. null = 이 칸이 생기기 전 오더:
  // 손대지 않으면 저장할 때도 보내지 않는다(PI/CI 할인 기본값이 계속 견적에서 오도록).
  const [discountPct, setDiscountPct] = useState<number | null>(null);
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms());
  const [ocrFiles, setOcrFiles] = useState<RfqSourceFile[]>([]); // Auto-fill 소스 파일 목록(영구 보관)
  const [ocrBusy, setOcrBusy] = useState(false);
  const scan = useScanCancel();
  const [ocrMsg, setOcrMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showOcr, setShowOcr] = useState(false); // Auto-fill 도구 접힘/펼침(1단계와 동일 포맷)

  // 행 클릭 시 읽기전용 단계를 건너뛰고 바로 편집: 상세를 불러와 필드를 채운다.
  useEffect(() => {
    fetchPoDetail(orderId)
      .then((d) => {
        const cust = options.customers.find((c) => c.name === d.customer);
        // 선박은 id 우선 매칭(이름 정확일치는 취약). id 없으면 이름으로 폴백.
        const ves =
          (d.vessel_id ? options.vessels.find((v) => v.id === d.vessel_id) : undefined) ??
          options.vessels.find((v) => v.name === d.vessel);
        setDetail(d);
        setCustomerId(cust?.id ?? "");
        setVesselId(ves?.id ?? "");
        setPoNo(d.customer_po_no || "");
        setDate(d.customer_po_at || "");
        setTradeType(d.trade_type || "수출");
        setCurrency(d.currency || "USD");
        setPromised(d.promised_delivery || "");
        setItems(d.items.length ? d.items.map(normalizeItem) : [blankItem()]);
        setDiscountPct(d.discount_pct ?? null);
        setTerms(withDefaultTerms(d.terms));
        setOcrFiles(Array.isArray(d.source_files) ? d.source_files : []);
        setOcrMsg(null);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  // "Load customer quote" — 이 프로젝트의 고객 견적(4단계) 품목·금액으로 채운다.
  // (별도 Customer P/O 파일이 없을 때, 견적 그대로 주문 품목으로 불러오기 위함.)
  // 딜에 견적서가 여럿(품목 범위가 서로 다름)일 수 있어 고르기 창에서 견적서·줄을 고른다.
  const [pickOpen, setPickOpen] = useState(false);
  const dealQuotes = useMemo(() => {
    const qno = detail?.quotation_no && detail.quotation_no !== "-" ? detail.quotation_no : "";
    const rno = detail?.rfq_no && detail.rfq_no !== "-" ? detail.rfq_no : "";
    const rid = order?.rfq_id || (rno ? options.rfqs.find((r) => r.rfq_no === rno)?.id : undefined);
    return options.quotations.filter((x) => (rid != null && x.rfq_id === rid) || (qno && x.qtn_no === qno));
  }, [detail, order, options.quotations, options.rfqs]);
  const otherOrders = useMemo(
    () => options.orders.filter((o) => o.id !== orderId && order?.rfq_id && o.rfq_id === order.rfq_id),
    [options.orders, orderId, order]
  );

  function loadCustomerQuoteItems() {
    if (!dealQuotes.length) {
      setErr("Linked customer quotation not found.");
      return;
    }
    setErr(null);
    setPickOpen(true);
  }

  function applyPickedQuote(q: QuoteOpt, rows: PoWorkItem[], append: boolean) {
    setCurrency(q.currency || currency);
    setItems((prev) => {
      const kept = append ? prev.filter((it) => it.part_no.trim() || it.description.trim()) : [];
      const next = [...kept, ...rows];
      return next.length ? next : [blankItem()];
    });
    setDiscountPct(Number(q.discount_pct || 0));
    setOcrMsg(`Loaded ${countedItems(rows).length} line(s) from quotation ${q.qtn_no}${discountNote(q)}.`);
    setPickOpen(false);
  }

  function matchByName<T extends { name: string }>(
    hint: string | null | undefined,
    rows: T[]
  ) {
    if (!hint) return undefined;
    const h = hint.trim().toLowerCase();
    return rows.find((r) => {
      const n = r.name.toLowerCase();
      return h === n || h.includes(n) || n.includes(h);
    });
  }

  // 복수 파일 지원 — 여러 개를 순차 분석해 아이템을 누적하고, 헤더 정보(고객·선박·
  // PO번호·일자·납기)는 첫 유효 추출 1회만 반영해 뒤 파일이 덮어쓰지 않게 한다.
  async function uploadOrderFile(input: File | FileList | null) {
    if (!input) return;
    const files = input instanceof File ? [input] : Array.from(input);
    if (!files.length) return;
    setOcrBusy(true);
    const sig = scan.begin();
    setErr(null);
    setOcrMsg(null);
    try {
      const collected: PoWorkItem[] = [];
      const newFiles: RfqSourceFile[] = [];
      let ok = 0;
      let headerFilled = false;
      let hint = "";
      for (const file of files) {
        const r = await orCancelled(parseOrderPdf(file, sig), sig);
        if (!r) break;   // 취소 — 먼저 끝난 파일까지만 남긴다
        ok++;
        newFiles.push({
          name: file.name || "(unnamed)",
          media_type: file.type || "",
          item_count: r.items?.length ?? 0,
          at: nowLocalMeta(),
        });
        if (!headerFilled) {
          const cust = matchByName(r.customer_hint, options.customers);
          if (cust) setCustomerId(cust.id);
          const vessel = matchByName(r.vessel_name, options.vessels);
          if (vessel) setVesselId(vessel.id);
          if (r.po_no) setPoNo(r.po_no);
          if (r.order_date) setDate(r.order_date);
          if (r.promised_delivery) setPromised(r.promised_delivery);
          if (r.customer_hint) hint = r.customer_hint;
          if (r.customer_hint || r.vessel_name || r.po_no || r.items?.length) headerFilled = true;
        }
        for (const it of r.items ?? []) {
          collected.push(
            normalizeItem({
              part_no: it.part_no ?? "",
              description: it.description ?? "",
              maker: it.maker ?? "",
              qty: it.qty ?? 1,
              unit: it.unit ?? "PCS",
              unit_price: it.unit_price ?? 0,
              amount: (it.qty ?? 1) * (it.unit_price ?? 0),
            })
          );
        }
      }
      if (sig.aborted && !ok) {
        setOcrMsg("Cancelled — nothing was filled.");
        return;
      }
      setOcrFiles((prev) => [...prev, ...newFiles]);
      if (collected.length) {
        setItems((prev) => {
          const kept = prev.filter((it) => it.part_no.trim() || it.description.trim());
          return [...kept, ...collected];
        });
      }
      setOcrMsg(
        `${sig.aborted ? "Cancelled · " : ""}Extracted: +${collected.length} item(s)${files.length > 1 ? ` from ${ok} files` : ""}${
          hint ? ` · Customer hint ${hint}` : ""
        }`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "File parsing failed");
    } finally {
      setOcrBusy(scan.end(sig));
    }
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await updateOrder(orderId, {
        customer_id: customerId === "" ? undefined : customerId,
        vessel_id: vesselId === "" ? 0 : vesselId,
        po_no: poNo,
        date,
        currency,
        trade_type: tradeType,
        promised_delivery: promised || null,
        ...(discountPct != null ? { discount_pct: discountPct } : {}),
        items: cleanItems(items),
        terms,
        source_files: ocrFiles,
      });
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this order?\nIt cannot be deleted if linked to a PO, document, or AR.")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteOrder(orderId);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  // 편집 권한 = 역할 권한(po.edit) × 담당(PIC) 소유권. 없으면 읽기전용.
  const canEditThis = can("po", "edit") && canEditDeal(detail?.assignee_id);
  const canDeleteThis = can("po", "delete") && canEditDeal(detail?.assignee_id);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다.
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEditThis);

  // 선택 고객사에 속한 선박만 노출(고객 미선택이면 전체).
  // 고객사 기준으로 거르되, (a) 현재 선택된 선박과 (b) 이 프로젝트(RFQ)의 선박은
  // 다른 고객사 소속이거나 마스터 등록이 안 돼 있어도 항상 후보에 포함해,
  // 프로젝트 선박이 목록에서 빠져 엉뚱한 선박만 보이는 일이 없도록 한다.
  const projRfq = options.rfqs.find((r) => r.rfq_no === detail?.rfq_no);
  const projVesselId = detail?.vessel_id || projRfq?.vessel_id || 0;
  const projVesselName = (detail?.vessel || projRfq?.vessel || "").trim();
  const vessels = options.vessels.filter(
    (v) =>
      customerId === "" ||
      v.customer_id === customerId ||
      v.id === vesselId ||
      (projVesselId ? v.id === projVesselId : false) ||
      (projVesselName ? v.name === projVesselName : false)
  );
  // 프로젝트 선박 이름이 선박 마스터에 아예 없으면, 안내용(선택 불가) 옵션으로라도
  // 노출해 "이 프로젝트 선박은 미등록"임을 알리고 설정에서 추가하도록 유도한다.
  const projVesselUnregistered =
    !!projVesselName && !vessels.some((v) => v.name === projVesselName);

  return (
    <Modal title={<ModalTitle label="Edit order" projectNo={order?.project_no} />} onClose={onClose} wide inline={inline}>
      {!detail ? (
        <div className="state">Loading details…</div>
      ) : (
        <>
          {/* 인라인(임베드) 상세는 상위 CustomerPoTab이 레코드 바(선택기·+ Add)를
              그리므로 여기서는 중복 표시하지 않는다. */}
          {!inline ? (
            <>
              <div className="form-section-title">Order info</div>
              <dl className="intl-meta">
                <BaseMetaRows info={detail} />
                <div><dt>Customer P/O No.</dt><dd>{detail.customer_po_no || "—"}</dd></div>
                <div><dt>Customer P/O received</dt><dd>{detail.customer_po_at || "—"}</dd></div>
                <div><dt>Customer RFQ No.</dt><dd>{detail.customer_rfq_no || "—"}</dd></div>
                <div><dt>K-Maris RFQ No.</dt><dd>{detail.rfq_no || "—"}</dd></div>
                <div><dt>Quotation No.</dt><dd>{detail.quotation_no || "—"}</dd></div>
                <div><dt>Contact</dt><dd>{detail.customer_contact || "—"}</dd></div>
                <div><dt>Email</dt><dd>{detail.customer_email || "—"}</dd></div>
                <div><dt>Order status</dt><dd>{tr(detail.order_status)}</dd></div>
                <div><dt>Pipeline status</dt><dd>{detail.status || "—"}</dd></div>
                <div><dt>Shipped date</dt><dd>{detail.shipped_date || "—"}</dd></div>
                <div><dt>Delivered date</dt><dd>{detail.delivered_date || "—"}</dd></div>
              </dl>
            </>
          ) : null}

          <fieldset {...fieldsetProps}>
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
              <span className="ocr-bar-label">📄 Customer P/O auto-fill</span>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
                onChange={(e) => {
                  uploadOrderFile(e.target.files);
                  e.target.value = "";
                }}
                disabled={ocrBusy || busy}
              />
              {ocrBusy ? (
                <>
                  <span className="hint-inline">Analyzing…</span>
                  <button type="button" className="btn sm ocr-cancel" onClick={scan.cancel}>✕ Cancel</button>
                </>
              ) : ocrMsg ? (
                <span className="action-ok">{ocrMsg}</span>
              ) : (
                <span className="hint-inline">Upload customer P/O files (multiple OK) → items accumulate</span>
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
            <div className="basic-col">
              <div className="form-field">
                <label>Customer</label>
                <select
                  value={customerId}
                  onChange={(e) => {
                    setCustomerId(e.target.value ? Number(e.target.value) : "");
                    setVesselId("");
                  }}
                >
                  <option value="">— Select customer —</option>
                  {options.customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label>Vessel</label>
                <select
                  value={vesselId}
                  onChange={(e) => setVesselId(e.target.value ? Number(e.target.value) : "")}
                >
                  <option value="">— None —</option>
                  {vessels.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                  {projVesselUnregistered && (
                    <option value="" disabled>
                      {projVesselName} (미등록 — 설정에서 추가)
                    </option>
                  )}
                </select>
              </div>
              <div className="form-field">
                <label>Trade type</label>
                <select value={tradeType} onChange={(e) => setTradeType(e.target.value)}>
                  <option value="수출">{tr("수출")}</option>
                  <option value="내수">{tr("내수")}</option>
                </select>
              </div>
            </div>
            <div className="basic-col">
              <div className="form-field">
                <label>Customer PO No.</label>
                <input value={poNo} onChange={(e) => setPoNo(e.target.value)} />
              </div>
              <div className="form-field">
                <label>Order date</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="form-field">
                <label>Currency</label>
                <CurrencyToggle value={currency} onChange={setCurrency} />
              </div>
              <div className="form-field">
                <label>Promised delivery</label>
                <input type="date" value={promised} onChange={(e) => setPromised(e.target.value)} />
              </div>
            </div>
          </div>
          </div>
          <ItemEditor
            items={items}
            onChange={setItems}
            currency={currency}
            decimals={terms.decimals ?? null}
            onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d }))}
            headerActions={
              canWriteNow ? (
                <button
                  className="btn sm"
                  onClick={loadCustomerQuoteItems}
                  disabled={busy}
                  title="Pick a customer quotation of this project and the lines this P/O covers"
                >
                  Load customer quote
                </button>
              ) : null
            }
          />
          {pickOpen ? (
            <QuotePickModal
              quotes={dealQuotes}
              otherOrders={otherOrders}
              decimals={terms.decimals}
              hasItems={items.some((it) => it.part_no.trim() || it.description.trim())}
              onLoad={applyPickedQuote}
              onClose={() => setPickOpen(false)}
            />
          ) : null}
          <DiscountSummary
            subtotal={orderSubtotal(items)}
            discountPct={discountPct ?? 0}
            onDiscountChange={setDiscountPct}
            currency={currency}
          />
          <TermsEditor terms={terms} onChange={setTerms} rfqId={order?.rfq_id || options.rfqs.find((r) => r.rfq_no === detail?.rfq_no)?.id || null} />
          </fieldset>
          <div className="form-actions stage-actions">
            <StageTotal
              label={discountPct ? "Final" : "Total"}
              value={orderFinal(items, discountPct)}
              currency={currency}
            />
            {!canWriteNow ? (
              readMode ? null : <span className="hint-inline">{editBlockReason("po", detail?.assignee_id)}</span>
            ) : (
              <button className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
            )}
            {/* Cancel 은 편집을 버리고 저장본을 다시 읽는 버튼이다 — 읽기모드엔 버릴 편집이 없다. */}
            {!readMode ? (
              <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            ) : null}
            {canDeleteThis && !readMode ? (
              <button className="btn danger" onClick={remove} disabled={busy}>Delete</button>
            ) : null}
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </>
      )}
    </Modal>
  );
}

// ── 6. Vendor P/O 발신 ──────────────────────────────────────────────────────
function VendorPoTab({
  options,
  deepOrderId,
  onChanged,
  embedded,
}: {
  options: PoWorkOptions;
  deepOrderId?: number | null;
  onChanged: () => void;
  embedded?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const autoRef = useRef<number | null>(null);

  // Progress 6단계 진입 → 해당 오더의 최신 발주서 상세를 1회 자동 오픈.
  useEffect(() => {
    if (!deepOrderId || autoRef.current === deepOrderId) return;
    const match = options.purchase_orders.find((p) => p.order_id === deepOrderId);
    autoRef.current = deepOrderId;
    if (match) setDetailId(match.id);
  }, [deepOrderId, options.purchase_orders]);

  // 프로젝트 워크스페이스: 이 오더의 발주서(POs). 없거나 +New면 등록 폼, 있으면 선택 + 상세.
  if (embedded) {
    if (!deepOrderId || deepOrderId <= 0) {
      return (
        <div className="project-work-panel">
          <div className="project-work-empty">
            Register the Customer P/O (stage 5) first — a Vendor P/O is issued against an order.
          </div>
        </div>
      );
    }
    // 복수 Vendor PO는 K-Maris PO 번호 오름차순(숫자 빠른 순)으로 좌→우 배치.
    const pos = sortByDocNo(
      options.purchase_orders.filter((p) => p.order_id === deepOrderId),
      (p) => p.po_no,
      (p) => p.id
    );
    if (pos.length === 0 || adding) {
      return (
        <div className="embedded-detail">
          <div className="embedded-add-head">
            {pos.length ? (
              <button type="button" className="btn" onClick={() => setAdding(false)}>← Back</button>
            ) : null}
            <span className="form-section-title" style={{ margin: 0 }}>Basic Info</span>
          </div>
          <VendorPoCreate
            options={options}
            selectedOrderId={deepOrderId}
            onChanged={() => { setAdding(false); onChanged(); }}
          />
        </div>
      );
    }
    const selected = pos.find((p) => p.id === detailId) ?? pos[0];
    return (
      <div className="embedded-po-list">
        <div className="embedded-record-bar pane-row">
          {pos.length > 1 ? (
            <RecordStrip ariaLabel="Vendor POs" activeKey={selected.id}>
              {pos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={p.id === selected.id ? "on" : ""}
                  onClick={() => setDetailId(p.id)}
                >
                  {p.vendor || p.po_no || `PO ${p.id}`}
                </button>
              ))}
            </RecordStrip>
          ) : (
            <span className="embedded-record-current">
              <VendorName name={selected.vendor || ""} />
              <b className="rec-doc-no">{selected.po_no || ""}</b>
            </span>
          )}
          <button type="button" className="btn primary sm" onClick={() => setAdding(true)}>+ Issue another</button>
        </div>
        {/* key — 발주서를 바꾸면 폼을 새로 띄운다. 안 그러면 앞 발주서의 늦게 온 응답이
            지금 발주서 칸(PO No. 등)을 덮어 Save 가 "이미 존재하는 PO No." 로 막힌다. */}
        <VendorPoDetailModal
          key={selected.id}
          id={selected.id}
          options={options}
          onClose={onChanged}
          onChanged={onChanged}
          inline
        />
      </div>
    );
  }

  const columns: ColumnDef<PoOpt>[] = [
    projectNoColumn<PoOpt>({ projectNo: (p) => p.project_no, firstRfqAt: (p) => p.first_rfq_at }),
    ...identityColumns<PoOpt>({
      customer: (p) => p.customer,
      projectTitle: (p) => p.project_title || "",
      contactPerson: (p) => p.contact_person || "",
      vessel: (p) => p.vessel,
      workType: (p) => p.work_type,
      tradeType: (p) => p.trade_type,
      pic: (p) => p.assignee || "",
    }),
    { key: "customer_po_no", label: "PO No.", text: (p) => p.customer_po_no || "" },
    { key: "po_no", label: "K-Maris PO No.", text: (p) => p.po_no || "" },
    { key: "vendor", label: "Vendor", text: (p) => p.vendor || "", filter: "facet", render: (p) => <VendorName name={p.vendor || ""} /> },
    { key: "vendor_email", label: "Recipient email", text: (p) => p.vendor_email || "" },
    { key: "sent_date", label: "Sent date", text: (p) => p.sent_date || "", filter: "date" },
    { key: "status", label: "Status", text: (p) => p.status || "", filter: "facet", render: (p) => <span className="ar-badge">{tr(p.status)}</span> },
    { key: "items", label: "Items", numeric: true, text: (p) => String(p.items.length), sortValue: (p) => p.items.length },
  ];

  return (
    <>
      <FilterTable
        tableId="po-purchase-orders"
        rows={options.purchase_orders}
        columns={columns}
        getRowKey={(p) => p.id}
        onRowClick={(p) => setDetailId(p.id)}
        defaultSortKey="project_no"
        defaultSortDir="desc"
        empty="No purchase orders issued."
        actions={
          <>
            {can("po", "edit") ? (
              <button className="btn" onClick={() => setSending(true)} style={{ marginRight: 8 }}>
                ✉ Send email
              </button>
            ) : null}
            {can("po", "create") ? (
              <button className="btn primary" onClick={() => setAdding(true)}>
                + New
              </button>
            ) : null}
          </>
        }
      />

      {adding ? (
        <Modal title="Create PO" onClose={() => setAdding(false)} wide>
          <VendorPoCreate
            options={options}
            selectedOrderId={null}
            onChanged={() => {
              setAdding(false);
              onChanged();
            }}
          />
        </Modal>
      ) : null}

      {sending ? (
        <Modal title="Send PO email" onClose={() => setSending(false)} wide>
          <VendorPoSend
            options={options}
            onChanged={() => {
              setSending(false);
              onChanged();
            }}
          />
        </Modal>
      ) : null}

      {detailId !== null ? (
        <VendorPoDetailModal
          id={detailId}
          options={options}
          onClose={() => setDetailId(null)}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
}

// 발주서(Vendor PO) PDF 미리보기 — 저장본 기준 PDF 를 앱 내 모달(iframe)로 띄운다.
// 7단계 문서의 DocPreviewButton 과 같은 .doc-preview-* 스타일·동작을 재사용한다.
function VendorPoPdfPreviewButton({
  poId,
  filename,
  disabled,
  beforeOpen,
}: {
  poId: number;
  filename: string;
  disabled?: boolean;
  /** 열기 전에 편집 내용을 저장한다 — false 면 열지 않는다. */
  beforeOpen?: () => Promise<boolean>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [saveName, setSaveName] = useState(filename);   // 서버가 붙인 발주서 번호 이름
  const [busy, setBusy] = useState(false);
  const resize = useResizable({ storageKey: "ktms:doc-preview-size", minW: 360, minH: 280 });

  async function open() {
    setBusy(true);
    try {
      if (beforeOpen && !(await beforeOpen())) return;
      const res = await fetch(vendorPoPdfUrl(poId), {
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
    // 미리보기에서 내려받는 순간이 발행이다 — 그 PDF 를 드라이브 03 PO 에도 남긴다.
    archiveIssuedDocUrl(url, saveName, `vpo:${poId}`, "vendor_po");
  }

  // 발주서 Excel — 미리보기(PDF)와 같은 저장본에서 서버가 만든 xlsx 를 내려받는다.
  async function saveExcel() {
    try {
      const res = await fetch(vendorPoXlsxUrl(poId), {
        headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      });
      if (!res.ok) throw new Error("Excel download failed");
      const blob = await res.blob();
      const xlsxUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = xlsxUrl;
      a.download = filenameFromDisposition(res, saveName.replace(/\.pdf$/i, ".xlsx"));
      a.click();
      URL.revokeObjectURL(xlsxUrl);
      archiveIssuedDoc(blob, a.download, `vpo:${poId}`, "vendor_po");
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
                    <button className="btn sm" onClick={saveExcel}>Excel Download</button>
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

// 발주서(PURCHASE ORDER) 문서 양식의 입력칸 — 발행 문서와 같은 순서·같은 묶음으로 묻는다.
// 문서 머리(발주번호 · 발주일자 · 견적번호) → 1. 발주 정보 → 2. 공급자 정보.
// 아래에 6단계의 품목표(3. 발주 품목)와 Terms & Conditions 가 이어진다.
//
// 선박명·프로젝트는 딜에서 정해져 읽기전용. 발행 문서의 나머지 칸은 모두 여기서 고친다 —
// 공급자 담당자·Tel·Email·주소는 같은 회사로 등록된 담당자 레코드들의 값 중에서 고르거나
// 직접 적고(terms.supplier_*), IMO·엔진 형식은 선박 마스터 값을 기본으로 덮어쓸 수 있다.
// 비워 두면 문서는 마스터 값을 찍는다(pdf_svc.build_po_payload).
function PoDocFields({
  vendorId,
  onVendorId,
  vendorChoices,
  quotedFrom,
  poNoField,
  date,
  onDate,
  currency,
  onCurrency,
  terms,
  onTerms,
  vessel,
  vesselImo,
  vesselEngineType,
  projectTitle,
}: {
  vendorId: number | "";
  onVendorId: (id: number | "") => void;
  vendorChoices: VendorOption[];
  /** 이 프로젝트에서 받은 공급사 견적 — Supplier 목록을 견적 준 업체로 좁힌다. */
  quotedFrom?: VendorQuoteForImport[];
  // K-Maris PO No. 칸 — 신규(자동채번 토글)와 편집(직접 입력)의 생김새가 달라 주입받는다.
  poNoField: React.ReactNode;
  date: string;
  onDate: (v: string) => void;
  currency: string;
  onCurrency: (v: string) => void;
  terms: QuotationTerms;
  onTerms: (t: QuotationTerms) => void;
  vessel?: string;
  vesselImo?: string;
  vesselEngineType?: string;
  projectTitle?: string;
}) {
  const vendor = vendorChoices.find((v) => v.id === vendorId);
  // Supplier 목록 — 발주는 견적을 준 업체에 내는 것이라 그 업체들만 보인다(같은 회사의
  // 담당자 레코드가 여럿이면 견적을 보낸 사람 하나). 받은 견적이 없거나 예외로 다른 업체에
  // 내야 하면 "All vendors" 로 전체를 연다. 이미 고른 업체는 목록 밖이어도 남긴다.
  const [showAllVendors, setShowAllVendors] = useState(false);
  const quotedChoices = useMemo(() => {
    const key = (n?: string) => (n || "").trim().toLowerCase();
    const byCompany = new Map<string, VendorOption>();
    for (const q of quotedFrom || []) {
      const v =
        vendorChoices.find((x) => q.vendor_id != null && x.id === q.vendor_id) ||
        vendorChoices.find((x) => key(x.name) === key(q.vendor));
      if (v && !byCompany.has(key(v.name))) byCompany.set(key(v.name), v);
    }
    const out = [...byCompany.values()];
    if (vendor && !out.some((v) => v.id === vendor.id)) out.push(vendor);
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [quotedFrom, vendorChoices, vendor]);
  const limitToQuoted = !showAllVendors && quotedChoices.length > 0;
  const set = (patch: Partial<QuotationTerms>) => onTerms({ ...terms, ...patch });

  // 같은 회사 = 같은 이름의 벤더 레코드(레코드 1건 = 담당자 1명). 그 담당자들의
  // 이름·전화·메일·주소가 선택지다. 고른 담당자 것이 맨 앞에 선다.
  const companyKey = (vendor?.name || "").trim().toLowerCase();
  const siblings = vendor
    ? [vendor, ...vendorChoices.filter((v) => v.id !== vendor.id && (v.name || "").trim().toLowerCase() === companyKey)]
    : [];
  const uniq = (vals: (string | undefined)[]) => {
    const seen = new Set<string>();
    return vals.filter((v): v is string => {
      const k = (v || "").trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const contact = terms.supplier_contact || vendor?.contact || "";
  const phone = terms.supplier_phone || vendor?.phone || "";
  const email = terms.supplier_email || vendor?.email || "";
  const address = terms.supplier_address || vendor?.address || "";
  // 지금 담당자 이름과 맞는 레코드(없으면 고른 벤더) — 그 사람 연락처를 목록 맨 앞에.
  const picked = siblings.find((v) => (v.contact || "").trim() === contact.trim()) || vendor;
  const ordered = picked ? [picked, ...siblings.filter((v) => v.id !== picked.id)] : siblings;
  const contactOpts = uniq(ordered.map((v) => v.contact));
  const phoneOpts = uniq(ordered.flatMap((v) => (v.phones?.length ? v.phones : [v.phone])));
  const emailOpts = uniq(ordered.flatMap((v) => (v.emails?.length ? v.emails : [v.email])));
  const addressOpts = uniq(ordered.flatMap((v) => (v.addresses?.length ? v.addresses : [v.address])));

  const partyOf = (v?: VendorOption): Partial<QuotationTerms> => ({
    supplier_contact: v?.contact || "",
    supplier_phone: v?.phone || "",
    supplier_email: v?.email || "",
    supplier_address: v?.address || "",
  });
  // 공급자를 바꾸면 담당자 칸도 새 공급자의 대표값으로 갈아 끼운다(앞 공급자 값이 남지 않게).
  const changeVendor = (id: number | "") => {
    onVendorId(id);
    onTerms({ ...terms, ...partyOf(vendorChoices.find((v) => v.id === id)) });
  };
  // 등록된 담당자 이름을 고르면 그 사람의 대표 Tel·Email·주소를 함께 채운다.
  const changeContact = (name: string) => {
    const rec = siblings.find((v) => (v.contact || "").trim() === name.trim());
    set(rec && name.trim() ? partyOf(rec) : { supplier_contact: name });
  };

  return (
    <>
      <div className="form-grid form-grid--thirds">
        {poNoField}
        <div className="form-field">
          <label>PO date</label>
          <input type="date" value={date} onChange={(e) => onDate(e.target.value)} />
        </div>
        <div className="form-field">
          <label>Quotation No.</label>
          <input
            value={terms.vendor_quote_no ?? ""}
            onChange={(e) => set({ vendor_quote_no: e.target.value })}
            placeholder="Vendor quotation this order is based on"
          />
        </div>
      </div>

      <div className="form-section-title">1. Order information</div>
      <div className="form-grid form-grid--cols6">
        <div className="form-field">
          <label>Requested date</label>
          <input
            type="date"
            value={terms.requested_date ?? ""}
            onChange={(e) => set({ requested_date: e.target.value })}
          />
        </div>
        <div className="form-field">
          <label>Payment terms</label>
          <ComboBox
            value={terms.payment_terms ?? ""}
            onChange={(v) => set({ payment_terms: v })}
            options={TERM_PRESETS.payment_terms}
          />
        </div>
        <div className="form-field">
          <label>Vessel name</label>
          <input value={vessel || ""} readOnly placeholder="—" />
        </div>
        <div className="form-field">
          <label>IMO No.</label>
          <input
            value={terms.vessel_imo || vesselImo || ""}
            onChange={(e) => set({ vessel_imo: e.target.value })}
            placeholder="—"
          />
        </div>
        <div className="form-field">
          <label>Engine type</label>
          <input
            value={terms.engine_type || vesselEngineType || ""}
            onChange={(e) => set({ engine_type: e.target.value })}
            placeholder="—"
          />
        </div>
        <div className="form-field">
          <label>Currency</label>
          <CurrencyToggle value={currency} onChange={onCurrency} />
        </div>
        <div className="form-field form-field--full">
          <label>Project</label>
          <input value={projectTitle || ""} readOnly placeholder="—" />
        </div>
      </div>

      <div className="form-section-title">2. Supplier information</div>
      <div className="form-grid form-grid--cols4">
        <div className="form-field">
          <label>
            Supplier
            {quotedChoices.length > 0 ? (
              <button
                type="button"
                className="po-vendor-scope"
                onClick={() => setShowAllVendors((v) => !v)}
                title={limitToQuoted ? "Pick a vendor that did not quote on this project" : "Back to vendors that quoted"}
              >
                {limitToQuoted ? "All vendors" : "Quoted only"}
              </button>
            ) : null}
          </label>
          <VendorSelect
            value={vendorId}
            options={limitToQuoted ? quotedChoices : vendorChoices}
            onChange={changeVendor}
            placeholder={limitToQuoted ? "Select a quoted vendor…" : "Select…"}
          />
        </div>
        <div className="form-field">
          <label>Contact</label>
          <ComboBox value={contact} onChange={changeContact} options={contactOpts} placeholder="—" />
        </div>
        <div className="form-field">
          <label>Tel.</label>
          <ComboBox value={phone} onChange={(v) => set({ supplier_phone: v })} options={phoneOpts} placeholder="—" />
        </div>
        <div className="form-field">
          <label>Email</label>
          <ComboBox value={email} onChange={(v) => set({ supplier_email: v })} options={emailOpts} placeholder="—" />
        </div>
        <div className="form-field form-field--span2">
          <label>Address</label>
          <ComboBox value={address} onChange={(v) => set({ supplier_address: v })} options={addressOpts} placeholder="—" />
        </div>
        <div className="form-field form-field--span2">
          <label>Delivery place</label>
          <ComboBox
            value={terms.delivery_place ?? ""}
            onChange={(v) => set({ delivery_place: v })}
            options={TERM_PRESETS.delivery_place}
          />
        </div>
      </div>
      <span className="hint-inline">
        Contact · Tel. · Email · Address: pick from this supplier&apos;s saved contacts or type in — kept on this P/O only.
      </span>
    </>
  );
}

function VendorPoDetailModal({
  id,
  options,
  onClose,
  onChanged,
  inline,
}: {
  id: number;
  options: PoWorkOptions;
  onClose: () => void;
  onChanged: () => void;
  inline?: boolean;
}) {
  const [d, setD] = useState<PurchaseOrderDetail | null>(null);
  const [tab, setTab] = useState<DetailTab>("edit");
  const [vendorId, setVendorId] = useState<number | "">("");
  const [poNo, setPoNo] = useState("");
  const [poDate, setPoDate] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<PoWorkItem[]>([]);
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms());
  const [vendorQuotes, setVendorQuotes] = useState<VendorQuoteForImport[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // 편집 권한 = 역할 권한(po.edit) × 담당(PIC) 소유권. 없으면 읽기전용.
  const canEditThis = can("po", "edit") && canEditDeal(d?.assignee_id);
  const canDeleteThis = can("po", "delete") && canEditDeal(d?.assignee_id);
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다.
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEditThis);

  // 벤더 전체 — 담당자 칸이 같은 회사 레코드를 찾는 데 쓴다. Supplier 목록 자체는
  // PoDocFields 가 받은 견적(quotedFrom)의 업체로 좁힌다.
  const vendorChoices = options.vendors;

  useEffect(() => {
    let stale = false;   // id 가 바뀐 뒤 도착한 옛 응답은 버린다
    fetchVendorPoDetail(id)
      .then((data) => {
        if (stale) return;
        setD(data);
        setVendorId(data.vendor_id || "");
        // 이미 채번되어 저장된 K-Maris PO No.(KMS-ORD-…)를 그대로 보여준다.
        setPoNo(data.po_no || "");
        setPoDate(data.date || "");
        setCurrency(data.currency || "USD");
        setStatus(data.status || "");
        setItems(data.items.length ? data.items.map(normalizeItem) : [blankItem()]);
        setTerms(withDefaultTerms(data.terms, NO_WARRANTY));
        // 이 발주서가 속한 오더의 프로젝트(RFQ)에서 수신한 공급사 견적들.
        const ord = options.orders.find((o) => o.id === data.order_id);
        if (ord) {
          fetchRfqVendorQuotes(ord.rfq_id)
            .then((r) => setVendorQuotes(r.vendor_quotes))
            .catch(() => setVendorQuotes([]));
        } else {
          setVendorQuotes([]);
        }
      })
      .catch((e) => { if (!stale) setErr(e instanceof Error ? e.message : "Error"); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 선택한 공급사 견적의 품목·단가를 발주서 품목으로 불러온다.
  function loadVendorQuote(vq: VendorQuoteForImport) {
    setItems(poItemsFromVendorQuote(vq));
    const v = options.vendors.find((x) => x.name === vq.vendor);
    if (v) setVendorId(v.id);
    // 발주서 머리의 Quotation No. — 이 발주의 근거가 된 견적번호를 그대로 물려받는다.
    // 보증도 그 견적에 적힌 그대로 — 견적에 없으면 빈칸.
    setTerms((t) => ({ ...t, vendor_quote_no: vq.vendor_quote_no || t.vendor_quote_no, warranty: (vq.terms?.warranty || "").trim(),
      // 3단계에서 협의해 적어 둔 총액 할인도 그대로 — 단가는 할인 전, Summary 에서 깎는다.
      discount_pct: Number(vq.terms?.discount_pct || 0) }));
    // 단가를 불러오면 그 단가의 통화도 함께 — 안 그러면 KRW 단가가 USD 로 찍힌다.
    if (vq.currency) setCurrency(vq.currency);
    setErr(null);
  }

  // 편집 중인 값을 서버에 저장(창은 닫지 않는다) — Save 와 Preview(저장본으로 PDF 를 만든다)가 같이 쓴다.
  async function persist() {
    // PO No. 는 사람이 고쳤을 때만 보낸다 — 번호를 안 바꾼 저장이 번호 중복 검사에 걸릴 일이 없게.
    const newNo = poNo.trim();
    await updatePurchaseOrder(id, {
      vendor_id: vendorId === "" ? undefined : vendorId,
      po_no: newNo && newNo !== (d?.po_no || "") ? newNo : undefined,
      date: poDate,
      currency,
      status,
      items: cleanItems(items),
      terms,
    });
    return newNo;
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const newNo = await persist();
      promptDriveSave(vendorPoDriveReq(newNo || d?.po_no || ""));
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  // 발주서 저장본(PDF·Excel)을 드라이브 03 PO / 공급사명 에 남기는 창.
  const poRfqId = options.orders.find((o) => o.id === d?.order_id)?.rfq_id ?? 0;
  const vendorPoDriveReq = (no: string) => docDriveRequest({
    rfqId: poRfqId,
    ref: `vpo:${id}`,
    label: no || "this purchase order",
    files: [
      { name: driveFileName(no, "PurchaseOrder", "pdf"), url: vendorPoPdfUrl(id) },
      { name: driveFileName(no, "PurchaseOrder", "xlsx"), url: vendorPoXlsxUrl(id) },
    ],
  });

  async function remove() {
    if (!window.confirm("Delete this purchase order?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deletePurchaseOrder(id);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  return (
    <Modal title={d ? <ModalTitle label={`Edit purchase order — ${d.po_no}`} projectNo={d.project_no} /> : "PO details"} onClose={onClose} wide inline={inline}>
      {!d ? (
        <div className="state">Loading details…</div>
      ) : (
        <>
          <DetailTabBar tab={tab} onTab={setTab} />
          {tab === "edit" ? (
          <>
          {!inline ? (
            <>
              <div className="form-section-title">Purchase order info</div>
              <dl className="intl-meta">
                <BaseMetaRows info={d} />
                <div><dt>PO No.</dt><dd>{d.customer_po_no || "—"}</dd></div>
                <div><dt>K-Maris PO No.</dt><dd>{d.po_no || "—"}</dd></div>
                <div><dt>Vendor</dt><dd>{d.vendor}</dd></div>
                <div><dt>Recipient email</dt><dd>{d.vendor_email || "—"}</dd></div>
                <div><dt>PO date</dt><dd>{d.date || "—"}</dd></div>
                <div><dt>Status</dt><dd>{tr(d.status)}</dd></div>
                <div><dt>Items</dt><dd>{d.items.length}</dd></div>
              </dl>
            </>
          ) : null}

          <fieldset {...fieldsetProps}>
          <PoDocFields
            vendorId={vendorId}
            onVendorId={setVendorId}
            vendorChoices={vendorChoices}
            quotedFrom={vendorQuotes}
            poNoField={
              <div className="form-field">
                <label>K-Maris PO No.</label>
                <input
                  value={poNo}
                  onChange={(e) => setPoNo(e.target.value)}
                  placeholder="KMS-ORD-…"
                />
              </div>
            }
            date={poDate}
            onDate={setPoDate}
            currency={currency}
            onCurrency={setCurrency}
            terms={terms}
            onTerms={setTerms}
            vessel={d.vessel}
            vesselImo={d.vessel_imo}
            vesselEngineType={d.vessel_engine_type}
            projectTitle={d.project_title}
          />
          <ItemEditor
            vendorPo
            title="3. Order items"
            items={items}
            onChange={setItems}
            currency={currency}
            decimals={terms.decimals ?? null}
            onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d }))}
            headerActions={
              canWriteNow ? (
                <LoadVendorQuoteControl
                  vendorQuotes={vendorQuotes}
                  onLoad={loadVendorQuote}
                  disabled={busy}
                />
              ) : null
            }
          />
          {/* 협의된 총액 할인 — 단가는 그대로, Subtotal − Discount = Final(PDF·Excel 도 같은 줄). */}
          <DiscountSummary
            subtotal={orderSubtotal(items)}
            discountPct={Number(terms.discount_pct || 0)}
            onDiscountChange={(v) => setTerms((t) => ({ ...t, discount_pct: v }))}
            currency={currency}
          />
          {/* Payment Terms·Place 는 위 1·2번 칸에서 이미 물었으므로 여기선 뺀다. */}
          <TermsEditor terms={terms} onChange={setTerms} rfqId={poRfqId || null} omit={["payment_terms", "delivery_place"]} />
          </fieldset>
          {/* 하단 고정바 — 좌(Preview) / 중앙(총액) / 우(Delete·Cancel·Save) 3구역.
              7단계 문서 편집기(.doc-actions)와 동일한 규약. */}
          <div className="form-actions stage-actions doc-actions">
            <div className="doc-actions-left">
              <VendorPoPdfPreviewButton
                poId={id}
                filename={`${d.po_no || "PurchaseOrder"}.pdf`}
                beforeOpen={!canWriteNow ? undefined : async () => {
                  // 미리보기·다운로드는 저장본으로 만든다 — 방금 고친 Remark 등이 빠지지 않게 먼저 저장.
                  setErr(null);
                  try {
                    await persist();
                    return true;
                  } catch (e) {
                    setErr(e instanceof Error ? e.message : "Save failed");
                    return false;
                  }
                }}
              />
              <DriveSaveButton rfqId={poRfqId} folder="03 PO" build={() => vendorPoDriveReq(d.po_no || "")} />
            </div>
            <div className="doc-actions-center">
              <StageTotal
                label={terms.discount_pct ? "Final" : "Total"}
                value={orderFinal(items, terms.discount_pct)}
                currency={currency}
              />
            </div>
            <div className="doc-actions-right">
              {canDeleteThis && !readMode ? (
                <button className="btn danger" onClick={remove} disabled={busy}>Delete</button>
              ) : null}
              {!readMode ? (
                <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              ) : null}
              {!canWriteNow ? (
                readMode ? null : <span className="hint-inline">{editBlockReason("po", d?.assignee_id)}</span>
              ) : (
                <button className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
              )}
              {err ? <span className="action-err">{err}</span> : null}
            </div>
          </div>
          </>
          ) : (
          /* 발주서 파일 생성(PDF/Excel) + 벤더 이메일 발송(선택 포맷 첨부). 저장본 기준. */
          <DocSendPanel
            title="Purchase Order · Email to Vendor"
            formats={["pdf", "xlsx"]}
            downloadUrl={(f) => (f === "xlsx" ? vendorPoXlsxUrl(id) : vendorPoPdfUrl(id))}
            downloadName={(f) => `${d.po_no || "PurchaseOrder"}.${f}`}
            archive={{ ref: `vpo:${id}`, doc: "vendor_po" }}
            onPreview={(lang) => previewVendorPo(id, lang)}
            onSend={(p) => sendVendorPo({ ...p, poId: id })}
            rfqId={options.orders.find((o) => o.id === d.order_id)?.rfq_id ?? null}
            docNo={d.po_no}
            sentAt={d.sent ? d.sent_date || d.date : ""}
            disabled={!canEditThis}
            disabledReason={!canEditThis ? editBlockReason("po", d?.assignee_id) : "Generated from the last saved version — save your edits first."}
            onSent={onChanged}
          />
          )}
        </>
      )}
    </Modal>
  );
}

function CustomerPoNewForm({
  options,
  onChanged,
  projectRfqId,
}: {
  options: PoWorkOptions;
  onChanged: () => void;
  // 프로젝트 워크스페이스(임베드)에서 주어지면 이 RFQ로 자동 연결하고 Link RFQ 셀렉터는 숨긴다.
  projectRfqId?: number | null;
}) {
  const today = new Date().toISOString().slice(0, 10);
  // 기본값은 미선택("") — 사용자가 명시적으로 고객사를 고르도록 한다.
  const [customerId, setCustomerId] = useState<number | "">("");
  const [vesselId, setVesselId] = useState<number | "">("");
  // 임베드 모드면 현재 프로젝트 RFQ로 고정, 아니면 사용자가 Link RFQ에서 선택.
  const [rfqId, setRfqId] = useState<number | "">(projectRfqId ?? "");
  const [poNo, setPoNo] = useState("");
  const [date, setDate] = useState(today);
  const [currency, setCurrency] = useState("USD");
  const [tradeType, setTradeType] = useState("수출");
  const [promised, setPromised] = useState("");
  const [items, setItems] = useState<PoWorkItem[]>([blankItem()]);
  const [discountPct, setDiscountPct] = useState(0); // 총액 할인율(%) — 견적과 같은 뜻
  const [loadedQuoteId, setLoadedQuoteId] = useState<number | null>(null); // Load customer quote 로 불러온 견적
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms());
  const [ocrFiles, setOcrFiles] = useState<RfqSourceFile[]>([]); // Auto-fill 소스 파일 목록(영구 보관)
  const [busy, setBusy] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const scan = useScanCancel();
  const [showOcr, setShowOcr] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [ocrMsg, setOcrMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // 고객사 기준으로 거르되, (a) 현재 선택된 선박과 (b) 연결된 RFQ의 선박은 다른
  // 고객사 소속이거나 미등록이어도 항상 후보에 포함(편집 모달과 동일 규칙).
  const projRfq = options.rfqs.find(
    (r) => r.id === (rfqId === "" ? projectRfqId : rfqId)
  );
  const projVesselId = projRfq?.vessel_id || 0;
  const projVesselName = (projRfq?.vessel || "").trim();
  const vessels = options.vessels.filter(
    (v) =>
      customerId === "" ||
      v.customer_id === customerId ||
      v.id === vesselId ||
      (projVesselId ? v.id === projVesselId : false) ||
      (projVesselName ? v.name === projVesselName : false)
  );
  const projVesselUnregistered =
    !!projVesselName && !vessels.some((v) => v.name === projVesselName);

  // 프로젝트(임베드) 등록 시 해당 RFQ의 고객·선박을 기본값으로 채운다 → 오더에 선박이
  // 비지 않도록. 사용자가 이미 값을 바꿨으면 덮어쓰지 않는다.
  useEffect(() => {
    if (projectRfqId == null) return;
    const rfq = options.rfqs.find((r) => r.id === projectRfqId);
    if (!rfq) return;
    setCustomerId((prev) => (prev === "" ? rfq.customer_id ?? "" : prev));
    setVesselId((prev) => (prev === "" && rfq.vessel_id ? rfq.vessel_id : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRfqId, options.rfqs]);

  function matchByName<T extends { name: string }>(
    hint: string | null | undefined,
    rows: T[]
  ) {
    if (!hint) return undefined;
    const h = hint.trim().toLowerCase();
    return rows.find((r) => {
      const n = r.name.toLowerCase();
      return h === n || h.includes(n) || n.includes(h);
    });
  }

  // 복수 파일 지원 — 여러 개를 순차 분석해 아이템을 누적하고, 헤더 정보는 첫 유효 추출 1회만 반영.
  async function uploadOrderPdf(input: File | FileList | null) {
    if (!input) return;
    const files = input instanceof File ? [input] : Array.from(input);
    if (!files.length) return;
    setOcrBusy(true);
    const sig = scan.begin();
    setErr(null);
    setOcrMsg(null);
    try {
      const collected: PoWorkItem[] = [];
      const newFiles: RfqSourceFile[] = [];
      let ok = 0;
      let headerFilled = false;
      let hint = "";
      for (const file of files) {
        const r = await orCancelled(parseOrderPdf(file, sig), sig);
        if (!r) break;   // 취소 — 먼저 끝난 파일까지만 남긴다
        ok++;
        newFiles.push({
          name: file.name || "(unnamed)",
          media_type: file.type || "",
          item_count: r.items?.length ?? 0,
          at: nowLocalMeta(),
        });
        if (!headerFilled) {
          const cust = matchByName(r.customer_hint, options.customers);
          if (cust) setCustomerId(cust.id);
          const vessel = matchByName(r.vessel_name, options.vessels);
          if (vessel) setVesselId(vessel.id);
          if (r.po_no) setPoNo(r.po_no);
          if (r.order_date) setDate(r.order_date);
          if (r.promised_delivery) setPromised(r.promised_delivery);
          if (r.customer_hint) hint = r.customer_hint;
          if (r.customer_hint || r.vessel_name || r.po_no || r.items?.length) headerFilled = true;
        }
        for (const it of r.items ?? []) {
          collected.push(
            normalizeItem({
              part_no: it.part_no ?? "",
              description: it.description ?? "",
              maker: it.maker ?? "",
              qty: it.qty ?? 1,
              unit: it.unit ?? "PCS",
              unit_price: it.unit_price ?? 0,
              amount: (it.qty ?? 1) * (it.unit_price ?? 0),
            })
          );
        }
      }
      if (sig.aborted && !ok) {
        setOcrMsg("Cancelled — nothing was filled.");
        return;
      }
      setOcrFiles((prev) => [...prev, ...newFiles]);
      if (collected.length) {
        setItems((prev) => {
          const kept = prev.filter((it) => it.part_no.trim() || it.description.trim());
          return [...kept, ...collected];
        });
      }
      setOcrMsg(
        `${sig.aborted ? "Cancelled · " : ""}Extracted: +${collected.length} item(s)${files.length > 1 ? ` from ${ok} files` : ""}${
          hint ? ` · Customer hint ${hint}` : ""
        }`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "OCR extraction failed");
    } finally {
      setOcrBusy(scan.end(sig));
    }
  }

  async function submit() {
    if (customerId === "") return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const r = await createOrder({
        customer_id: customerId,
        vessel_id: vesselId === "" ? null : vesselId,
        // 견적서에서 불러왔으면 그 견적에 잇는다(개요의 Quote → P/O 연결).
        quotation_id: loadedQuoteId,
        rfq_id: rfqId === "" ? null : rfqId,
        po_no: poNo,
        date,
        currency,
        trade_type: tradeType,
        promised_delivery: promised || null,
        discount_pct: discountPct,
        items: cleanItems(items),
        terms,
        source_files: ocrFiles,
      });
      setMsg(`Order created: ${r.project_no}`);
      setPoNo("");
      setPromised("");
      setItems([blankItem()]);
      setDiscountPct(0);
      setLoadedQuoteId(null);
      setTerms(withDefaultTerms());
      setOcrFiles([]);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Order creation failed");
    } finally {
      setBusy(false);
    }
  }

  // 이 프로젝트(임베드) 또는 선택한 Link RFQ의 고객 견적 — 품목·통화를 그대로 불러온다.
  const linkedRfqId = projectRfqId ?? (rfqId === "" ? null : rfqId);
  // 딜의 고객 견적 전부 — 견적서마다 품목 범위가 달라 고르기 창에서 견적서·줄을 고른다.
  const dealQuotes = useMemo(
    () => (linkedRfqId != null ? options.quotations.filter((q) => q.rfq_id === linkedRfqId) : []),
    [linkedRfqId, options.quotations]
  );
  const linkedQuote = dealQuotes[0];
  const otherOrders = useMemo(
    () => (linkedRfqId != null ? options.orders.filter((o) => o.rfq_id === linkedRfqId) : []),
    [linkedRfqId, options.orders]
  );
  const [pickOpen, setPickOpen] = useState(false);

  function loadCustomerQuote() {
    if (!linkedQuote) {
      setErr("Linked customer quotation not found for this project.");
      return;
    }
    setErr(null);
    setPickOpen(true);
  }

  function applyPickedQuote(q: QuoteOpt, rows: PoWorkItem[], append: boolean) {
    setCurrency(q.currency || currency);
    setItems((prev) => {
      const kept = append ? prev.filter((it) => it.part_no.trim() || it.description.trim()) : [];
      const next = [...kept, ...rows];
      return next.length ? next : [blankItem()];
    });
    setDiscountPct(Number(q.discount_pct || 0));
    // 이어 붙이기면 처음 불러온 견적이 대표로 남는다 — 줄마다 출처(src_qtn_id)는 따로 안고 간다.
    setLoadedQuoteId((prev) => (append && prev ? prev : q.id));
    setOcrMsg(`Loaded ${countedItems(rows).length} line(s) from quotation ${q.qtn_no}${discountNote(q)}.`);
    setPickOpen(false);
  }

  return (
    <>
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
          <span className="ocr-bar-label">📄 Auto-fill from order PDF</span>
          <input
            type="file"
            multiple
            accept="application/pdf"
            onChange={(e) => {
              uploadOrderPdf(e.target.files);
              e.target.value = "";
            }}
            disabled={ocrBusy}
          />
          {ocrBusy ? (
            <>
              <span className="hint-inline">AI is analyzing the PDF…</span>
              <button type="button" className="btn sm ocr-cancel" onClick={scan.cancel}>✕ Cancel</button>
            </>
          ) : ocrMsg ? (
            <span className="action-ok">{ocrMsg}</span>
          ) : (
            <span className="hint-inline">
              Upload customer P/O PDFs (multiple OK) → auto-extract customer, PO no., vessel, delivery; items accumulate
            </span>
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
        <div className="basic-col">
          <div className="form-field">
            <label>Customer *</label>
            <select
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value ? Number(e.target.value) : "");
                setVesselId("");
              }}
            >
              <option value="">— Select customer —</option>
              {options.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label>Vessel</label>
            <select
              value={vesselId}
              onChange={(e) => setVesselId(e.target.value ? Number(e.target.value) : "")}
            >
              <option value="">— None —</option>
              {vessels.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
              {projVesselUnregistered && (
                <option value="" disabled>
                  {projVesselName} (미등록 — 설정에서 추가)
                </option>
              )}
            </select>
          </div>
          <div className="form-field">
            <label>Trade type *</label>
            <select value={tradeType} onChange={(e) => setTradeType(e.target.value)}>
              <option value="수출">{tr("수출")}</option>
              <option value="내수">{tr("내수")}</option>
            </select>
          </div>
        </div>
        <div className="basic-col">
          <div className="form-field">
            <label>Customer PO No.</label>
            <input value={poNo} onChange={(e) => setPoNo(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Order date</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Currency</label>
            <CurrencyToggle value={currency} onChange={setCurrency} />
          </div>
          <div className="form-field">
            <label>Promised delivery</label>
            <input
              type="date"
              value={promised}
              onChange={(e) => setPromised(e.target.value)}
            />
          </div>
        </div>
        {/* 임베드(프로젝트 워크스페이스)에선 이 프로젝트로 자동 연결되므로 Link RFQ 셀렉터 불필요. */}
        {projectRfqId == null ? (
          <div className="form-field">
            <label>Link RFQ</label>
            <select value={rfqId} onChange={(e) => setRfqId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">— None —</option>
              {options.rfqs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.rfq_no} · {r.customer} · {r.vessel || "—"} · {tr(r.status)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      </div>

      <ItemEditor
        items={items}
        onChange={setItems}
        currency={currency}
        decimals={terms.decimals ?? null}
        onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d }))}
        headerActions={
          linkedRfqId != null ? (
            <button
              className="btn sm"
              onClick={loadCustomerQuote}
              disabled={busy || !linkedQuote}
              title={linkedQuote ? "Pick a customer quotation of this project and the lines this P/O covers" : "No customer quotation for this project"}
            >
              Load customer quote
            </button>
          ) : null
        }
      />
      {pickOpen ? (
        <QuotePickModal
          quotes={dealQuotes}
          otherOrders={otherOrders}
          decimals={terms.decimals}
          hasItems={items.some((it) => it.part_no.trim() || it.description.trim())}
          onLoad={applyPickedQuote}
          onClose={() => setPickOpen(false)}
        />
      ) : null}

      <DiscountSummary
        subtotal={orderSubtotal(items)}
        discountPct={discountPct}
        onDiscountChange={setDiscountPct}
        currency={currency}
      />

      <TermsEditor terms={terms} onChange={setTerms} rfqId={linkedRfqId} />

      <div className="form-actions stage-actions">
        <StageTotal
          label={discountPct ? "Final" : "Total"}
          value={orderFinal(items, discountPct)}
          currency={currency}
        />
        <button
          className="btn primary"
          onClick={submit}
          disabled={busy || customerId === ""}
        >
          {busy ? "Saving…" : "Create order"}
        </button>
        {msg ? <span className="action-ok">{msg}</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </>
  );
}

function VendorPoCreate({
  options,
  selectedOrderId,
  onChanged,
}: {
  options: PoWorkOptions;
  selectedOrderId: number | null;
  onChanged: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  // 대상 오더가 상위(상단 P/O 선택기)에서 정해지면(embedded) 그 값으로 고정하고
  // 자체 선택기는 숨긴다. 전역 "Create PO" 모달에서는 selectedOrderId 가 없으므로
  // 사용자가 직접 고르도록 드롭다운을 노출한다.
  const fixedOrder = selectedOrderId != null;
  const [orderId, setOrderId] = useState<number | "">(selectedOrderId ?? "");
  const [vendorId, setVendorId] = useState<number | "">("");
  const [poNo, setPoNo] = useState("");
  // K-Maris PO No. 채번: auto(자동 KMS-ORD-yymm-nnn) / manual(직접 입력).
  const [noMode, setNoMode] = useState<"auto" | "manual">("auto");
  const [autoNo, setAutoNo] = useState("");
  const [date, setDate] = useState(today);
  const [currency, setCurrency] = useState("USD");
  const [items, setItems] = useState<PoWorkItem[]>([blankItem()]);
  const [terms, setTerms] = useState<QuotationTerms>(withDefaultTerms(null, NO_WARRANTY));
  const [vendorQuotes, setVendorQuotes] = useState<VendorQuoteForImport[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // 편집 뷰(VendorPoDetailModal)와 동일한 Detail/Email 탭 구조.
  const [tab, setTab] = useState<DetailTab>("edit");
  // 사람이 통화를 직접 고쳤는가 — 고쳤으면 공급사 견적 통화로 다시 덮지 않는다.
  const curTouched = useRef(false);

  const order = options.orders.find((o) => o.id === orderId);
  // 벤더 전체 — 담당자 칸이 같은 회사 레코드를 찾는 데 쓴다. Supplier 목록 자체는
  // PoDocFields 가 받은 견적(quotedFrom)의 업체로 좁힌다.
  const vendorChoices = options.vendors;

  // 상단 P/O 선택기에서 대상 오더가 바뀌면 폼도 그 오더로 맞춘다.
  useEffect(() => {
    if (selectedOrderId != null) setOrderId(selectedOrderId);
  }, [selectedOrderId]);

  useEffect(() => {
    if (order) {
      setItems(order.items.length ? order.items.map(normalizeItem) : [blankItem()]);
      // 잠정 기본값은 오더 통화. 공급사 견적이 있으면 아래에서 그 통화로 바뀐다.
      curTouched.current = false;
      setCurrency(order.currency || "USD");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  // 발주 통화 = 그 공급사가 견적한 통화. 오더(고객 P/O)는 고객에게 판 통화라 다를 수 있다
  // — USD 로 수출하는 딜이라도 국내 공급사에서는 KRW 로 산다. 사람이 통화를 직접 고쳤으면
  // 덮지 않는다.
  useEffect(() => {
    if (vendorId === "") return;
    const v = options.vendors.find((x) => x.id === vendorId);
    const mine = vendorQuotes
      .filter((q) => (q.vendor_id && q.vendor_id === vendorId) || (v && q.vendor === v.name))
      .sort((a, b) => (b.received_at || b.received_date || "").localeCompare(a.received_at || a.received_date || ""));
    // 보증 = 그 공급사가 견적에 적은 보증(없으면 빈칸). 기본값으로 채우지 않는다.
    if (mine.length) setTerms((t) => ({ ...t, warranty: (mine[0].terms?.warranty || "").trim() }));
    if (curTouched.current) return;
    if (mine[0]?.currency) setCurrency(mine[0].currency);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId, vendorQuotes]);

  // 선택 오더의 프로젝트(RFQ)에서 3단계에 수신한 공급사 견적들 — "Load vendor quote"용.
  useEffect(() => {
    if (!order) {
      setVendorQuotes([]);
      return;
    }
    fetchRfqVendorQuotes(order.rfq_id)
      .then((r) => setVendorQuotes(r.vendor_quotes))
      .catch(() => setVendorQuotes([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  // 선택한 공급사 견적의 품목·단가를 발주서 품목으로 불러오고, 수신 벤더도 맞춘다.
  function loadVendorQuote(vq: VendorQuoteForImport) {
    setItems(poItemsFromVendorQuote(vq));
    const v = options.vendors.find((x) => x.name === vq.vendor);
    if (v) setVendorId(v.id);
    // 발주서 머리의 Quotation No. — 이 발주의 근거가 된 견적번호를 그대로 물려받는다.
    // 보증도 그 견적에 적힌 그대로 — 견적에 없으면 빈칸.
    setTerms((t) => ({ ...t, vendor_quote_no: vq.vendor_quote_no || t.vendor_quote_no, warranty: (vq.terms?.warranty || "").trim(),
      // 3단계에서 협의해 적어 둔 총액 할인도 그대로 — 단가는 할인 전, Summary 에서 깎는다.
      discount_pct: Number(vq.terms?.discount_pct || 0) }));
    // 단가를 불러오면 그 단가의 통화도 함께 — 안 그러면 KRW 단가가 USD 로 찍힌다.
    if (vq.currency) {
      setCurrency(vq.currency);
      curTouched.current = true;
    }
    setErr(null);
    setMsg(`Loaded ${vq.items.length} item(s) from vendor quote ${vq.vendor_quote_no} (${vq.vendor}).`);
  }

  // 자동채번 미리보기(다음 K-Maris PO No.) 로드.
  useEffect(() => {
    fetchNextPoNo().then((r) => setAutoNo(r.po_no)).catch(() => setAutoNo(""));
  }, []);

  async function submit() {
    if (orderId === "" || vendorId === "") return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const r = await createPurchaseOrder({
        order_id: orderId,
        vendor_id: vendorId,
        po_no: poNo.trim() || undefined,
        date,
        currency,
        items: cleanItems(items),
        terms,
      });
      setMsg(`PO created: ${r.po_no}`);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "PO creation failed");
    } finally {
      setBusy(false);
    }
  }

  if (options.orders.length === 0) {
    return <div className="empty">No orders registered. Register an order in the P/O Received tab first.</div>;
  }

  return (
    <>
      <DetailTabBar tab={tab} onTab={setTab} />
      {tab === "email" ? (
        <span className="hint-inline">
          Create the P/O in the Detail tab first — the vendor email is generated from the saved P/O.
        </span>
      ) : (
      <>
      {/* 대상 오더는 상단 P/O 선택기가 정한다(embedded). 전역 "Create PO" 모달에서만
          어느 오더에 발주하는지 직접 고른다 — 선박·프로젝트는 그 오더에서 따라온다. */}
      {!fixedOrder ? (
        <div className="form-grid">
          <div className="form-field">
            <label>Select target order</label>
            <select value={orderId} onChange={(e) => setOrderId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">— Select target order —</option>
              {options.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.project_no} · {o.customer} · {o.po_no || "—"} · {tr(o.status)}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      <PoDocFields
        vendorId={vendorId}
        onVendorId={setVendorId}
        vendorChoices={vendorChoices}
        quotedFrom={vendorQuotes}
        poNoField={
          <div className="form-field">
            <label>K-Maris PO No.</label>
            {noMode === "auto" ? (
              <select
                value="auto"
                onChange={(e) => { if (e.target.value === "manual") { setNoMode("manual"); setPoNo(""); } }}
              >
                <option value="auto">{autoNo ? `${autoNo} (auto)` : "Auto-generate"}</option>
                <option value="manual">Manual entry…</option>
              </select>
            ) : (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input value={poNo} onChange={(e) => setPoNo(e.target.value)} placeholder="KMS-ORD-…" autoFocus style={{ flex: 1 }} />
                <button type="button" className="btn sm" onClick={() => { setNoMode("auto"); setPoNo(""); }} title="Use auto number">auto</button>
              </div>
            )}
          </div>
        }
        date={date}
        onDate={setDate}
        currency={currency}
        onCurrency={(v) => { curTouched.current = true; setCurrency(v); }}
        terms={terms}
        onTerms={setTerms}
        vessel={order?.vessel}
        vesselImo={order?.vessel_imo}
        vesselEngineType={order?.vessel_engine_type}
        projectTitle={order?.project_title || order?.project_no}
      />

      {order ? (
        <div className="action-ctx">
          {fixedOrder
            ? <>Customer P/O <b>{order.po_no || "—"}</b> · {order.customer} · {order.items.length} item(s)</>
            : <>Target order: <b>{order.project_no || "—"}</b> · PO No. {order.po_no || "—"} · {order.customer} · {order.vessel || "—"} · {order.items.length} item(s)</>}
        </div>
      ) : null}

      <ItemEditor
        vendorPo
        title="3. Order items"
        items={items}
        onChange={setItems}
        currency={currency}
        decimals={terms.decimals ?? null}
        onDecimals={(d) => setTerms((t) => ({ ...t, decimals: d }))}
        headerActions={
          order ? (
            <LoadVendorQuoteControl
              vendorQuotes={vendorQuotes}
              onLoad={loadVendorQuote}
              disabled={busy}
            />
          ) : null
        }
      />

      {/* Payment Terms·Place 는 위 1·2번 칸에서 이미 물었으므로 여기선 뺀다. */}
      <DiscountSummary
        subtotal={orderSubtotal(items)}
        discountPct={Number(terms.discount_pct || 0)}
        onDiscountChange={(v) => setTerms((t) => ({ ...t, discount_pct: v }))}
        currency={currency}
      />
      <TermsEditor terms={terms} onChange={setTerms} rfqId={order?.rfq_id ?? null} omit={["payment_terms", "delivery_place"]} />

      <div className="form-actions stage-actions">
        <StageTotal
          label={terms.discount_pct ? "Final" : "Total"}
          value={orderFinal(items, terms.discount_pct)}
          currency={currency}
        />
        <button
          className="btn primary"
          onClick={submit}
          disabled={busy || orderId === "" || vendorId === ""}
        >
          {busy ? "Creating…" : "Create PO"}
        </button>
        {msg ? <span className="action-ok">{msg}</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>

      <IssuedPoTable purchaseOrders={options.purchase_orders.filter((p) => p.order_id === orderId)} />
      </>
      )}
    </>
  );
}

function VendorPoSend({
  options,
  onChanged,
}: {
  options: PoWorkOptions;
  onChanged: () => void;
}) {
  const [poId, setPoId] = useState<number | "">(options.purchase_orders[0]?.id ?? "");
  const [lang, setLang] = useState<"en" | "ko">("en");
  const [notes, setNotes] = useState("");
  const [signature, setSignature] = useState("");
  const [preview, setPreview] = useState<VendorPoPreview | null>(null);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const po = options.purchase_orders.find((p) => p.id === poId);

  async function makePreview() {
    if (poId === "") return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      // notes 는 더 이상 본문 템플릿에 짜넣지 않고 발송 시 본문 뒤에 붙는다(단계 이메일과 동일 규칙).
      const p = await previewVendorPo(poId, lang);
      setPreview(p);
      setTo(p.to);
      setSubject(p.subject);
      setBody(p.body);
      setSignature(p.signature ?? "");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Preview generation failed");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (poId === "") return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const r = await sendVendorPo({ poId, to, subject, body, notes, signature });
      setMsg(`Email sent: ${r.sent_date}`);
      setPreview(null);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Email sending failed");
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    if (poId === "") return;
    const res = await fetch(vendorPoPdfUrl(poId), {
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
    a.download = preview?.pdf_filename ?? `${po?.po_no ?? "PurchaseOrder"}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
    archiveIssuedDoc(blob, a.download, `vpo:${poId}`, "vendor_po");
  }

  if (options.purchase_orders.length === 0) {
    return <div className="empty">No purchase orders issued. Create one in the Create PO tab first.</div>;
  }

  return (
    <>
      <div className="form-grid">
        <div className="form-field">
          <label>Select PO to send</label>
          <select
            value={poId}
            onChange={(e) => {
              setPoId(Number(e.target.value));
              setPreview(null);
            }}
          >
            {options.purchase_orders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.po_no} · {p.vendor} · {tr(p.status)}
              </option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label>Email language</label>
          <select value={lang} onChange={(e) => setLang(e.target.value as "en" | "ko")}>
            <option value="en">English</option>
            <option value="ko">Korean</option>
          </select>
        </div>
      </div>

      {po ? (
        <div className="action-ctx">
          PO: <b>{po.po_no}</b> · {po.vendor} · {po.project_no} · {po.items.length} item(s)
        </div>
      ) : null}

      <div className="form-field">
        <label>Note to vendor</label>
        <textarea
          className="po-textarea small"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {!preview ? (
        <div className="form-actions">
          <button className="btn" onClick={makePreview} disabled={busy || poId === ""}>
            {busy ? "Creating…" : "Preview email"}
          </button>
          {err ? <span className="action-err">{err}</span> : null}
        </div>
      ) : (
        <>
          <div className="po-work-note">
            <b>Email preview</b>
            <span>Review and edit the email below before sending. It is recorded only after a successful send.</span>
          </div>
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
            <textarea
              className="po-textarea"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          {!preview.smtp_configured ? (
            <div className="action-err">
              SMTP not configured: without SMTP_USER / SMTP_PASSWORD, real sending is unavailable.
            </div>
          ) : null}
          <div className="form-actions stage-actions">
            <button className="btn" onClick={downloadPdf} disabled={poId === ""}>
              Download PO PDF
            </button>
            <button
              className="btn primary"
              onClick={send}
              disabled={busy || !to || !preview.smtp_configured}
            >
              {busy ? "Sending…" : "Send email"}
            </button>
            <button className="btn" onClick={() => setPreview(null)}>
              Cancel
            </button>
            {msg ? <span className="action-ok">{msg}</span> : null}
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </>
      )}
    </>
  );
}

function IssuedPoTable({
  purchaseOrders,
}: {
  purchaseOrders: PoWorkOptions["purchase_orders"];
}) {
  if (purchaseOrders.length === 0) return null;
  return (
    <>
      <div className="sub-h" style={{ marginTop: 16 }}>
        Issued purchase orders
      </div>
      <table className="mini wide">
        <thead>
          <tr>
            <th>K-Maris PO No.</th>
            <th>Vendor</th>
            <th>PO date</th>
            <th>Status</th>
            <th className="num">Items</th>
          </tr>
        </thead>
        <tbody>
          {purchaseOrders.map((p) => (
            <tr key={p.id}>
              <td>{p.po_no}</td>
              <td>{p.vendor}</td>
              <td>{p.date || "—"}</td>
              <td>{p.status}</td>
              <td className="num">{p.items.length}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function ItemEditor({
  items,
  onChange,
  currency = "USD",
  headerActions,
  title = "Item list",
  decimals: decimalsProp = null,
  onDecimals,
  vendorPo = false,
}: {
  items: PoWorkItem[];
  onChange: (items: PoWorkItem[]) => void;
  currency?: string;
  /** 금액 소수 자릿수(엑셀 0 / 0.0 / 0.00). 안 고르면 0 — 발행 문서 기본과 같다. */
  decimals?: number | null;
  onDecimals?: (d: number | null) => void;
  // 품목표 헤더의 "+ Add" 옆에 넣을 보조 액션(예: "Load order items").
  headerActions?: React.ReactNode;
  // 품목표 제목 — 발주서 폼은 문서 양식의 절 이름("3. Order items")을 쓴다.
  title?: string;
  /** 6단계 발주서 — 발행 문서와 같은 열: Maker 없음, Remark 왼쪽에 Lead time. */
  vendorPo?: boolean;
}) {
  const showMaker = !vendorPo;
  const showLead = vendorPo;
  const decimals: number = decimalsProp ?? 0;
  // 분류는 별도 setter — patch() 의 숫자 파싱 분기를 타지 않는다.
  function patchCategory(i: number, id: number | null) {
    onChange(items.map((it, idx) => (idx === i ? { ...it, category_id: id } : it)));
  }
  /** 용역이 닿은 계통 — 분류와 달리 품목 마스터로 올리지 않는다(건마다 달라서). */
  function patchApplied(i: number, id: number | null) {
    onChange(items.map((it, idx) => (idx === i ? { ...it, applied_to: id } : it)));
  }
  function patch(i: number, key: keyof PoWorkItem, value: string) {
    onChange(
      items.map((it, idx) => {
        if (idx !== i) return it;
        // 옵션 구분행은 제목(description)만 있는 줄이라 수량·금액을 받지 않는다.
        if (isOptionRow(it)) return key === "description" ? { ...it, description: value } : it;
        if (key === "qty" || key === "unit_price" || key === "amount") {
          const n = parseAmountInput(value);
          // 자릿수를 정해 두었으면 금액은 그 자리로 반올림해 저장한다(수량은 그대로).
          const r = n != null && decimals != null && key !== "qty" ? roundTo(n, decimals) : n;
          return { ...it, [key]: r };
        }
        return { ...it, [key]: value };
      })
    );
  }
  // 자릿수를 고르면 지금 있는 단가·금액을 모두 그 자리로 반올림한다. 금액은 반올림한 단가 × 수량을
  // 다시 반올림 — 엑셀에서 =ROUND(단가,n)*수량 으로 잡은 것과 같은 숫자가 되게.
  function changeDecimals(d: number | null) {
    onDecimals?.(d);
    if (d == null) return;
    onChange(items.map((it) => roundPoItem(it, d)));
  }
  // 자릿수를 정해 둔 표에 반올림 안 된 값이 들어오면(불러오기·저장본 다시 열기) 값 자체를 맞춘다 —
  // 칸은 자릿수 서식으로 보이는데 저장값이 다르면 발행 문서 숫자가 화면과 달라진다.
  useEffect(() => {
    if (decimals == null) return;
    const next = items.map((it) => roundPoItem(it, decimals));
    if (next.some((it, i) => Number(it.unit_price ?? 0) !== Number(items[i].unit_price ?? 0) || Number(it.amount ?? 0) !== Number(items[i].amount ?? 0)))
      onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, decimals]);
  // 합계·행번호는 "문서에서 제외"한 행을 뺀 값 — 발행 P/O(PDF)와 같은 숫자가 되게.
  // 옵션(대안)이 있으면 옵션마다 Subtotal 이 서고, 이 합계는 그것들을 모두 더한 값이다.
  const total = countedItems(includedRows(items)).reduce((sum, it) => sum + Number(it.amount || 0), 0);
  const seqNos = includedSeqNos(items);
  const sel = useRowSelection(items.length);
  // 새 품목은 고른 행 바로 아래에 — 선택이 없으면 맨 끝(insertRowBelowSelection).
  function addRow() {
    onChange(insertRowBelowSelection(items, sel, blankItem()));
  }
  // 옵션(대안) 구분행 — 제목이 묶을 품목들보다 위에 선다(insertOptionRow).
  function addOption() {
    const row: PoWorkItem = {
      ...blankItem(), row_kind: OPTION_ROW_KIND, description: "", qty: 0, unit: "",
      unit_price: null, amount: null,
    };
    onChange(insertOptionRow(items, sel, row, hasOptions(items)));
    sel.clear();
  }
  const cur = (currency || "USD").toUpperCase();
  const cols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "part_no", label: "Part No." },
    { key: "description", label: "Description", phone: true },
    { key: "type", label: "Type" },
    { key: "serial_no", label: "Serial No." },
    ...(showMaker ? [{ key: "maker", label: "Maker" }] : []),
    { key: "qty", label: "Qty", className: "num", phone: true },
    { key: "unit", label: "Unit" },
    { key: "unit_price", label: `Unit price (${cur})`, className: "num", phone: true },
    { key: "amount", label: `Amount (${cur})`, className: "num" },
    ...(showLead ? [{ key: "lead_time", label: "Lead time" }] : []),
    { key: "remark", label: "Remark" },
    // 품목 분류(선택) — 고르면 저장 시 품목 마스터 분류로 반영된다. 맨 끝에 두어
    // 합계행(컬럼당 1셀) 구성에만 한 칸 추가하면 된다.
    { key: "category", label: "Category" },
  ];
  // 열 구성이 달라 저장된 폭·순서·숨김을 따로 둔다.
  const grid = useItemGrid(vendorPo ? "vendor-po-items" : "po-items", cols, { phoneHideFoot: true });
  // 옵션 제목행 <td colSpan> 이 덮을 칸 수 — 숨긴 컬럼을 빼고 센다.
  const visibleColSpan = grid.cols.filter((c) => c.fixed || !grid.layout.hidden.has(c.key)).length;
  // fields 순서 = 아래 keys.cell(i, 0..9) 열 번호. 여기 Amount 는 계산 컬럼이 아니라 직접 입력이라
  // fields 에 포함하고 재계산(normalizeRow)도 두지 않는다 — patch() 도 다시 계산하지 않는다.
  const fields: (keyof PoWorkItem)[] = [
    "part_no", "description", "type", "serial_no", ...(showMaker ? ["maker" as const] : []),
    "qty", "unit", "unit_price", "amount", ...(showLead ? ["lead_time" as const] : []), "remark",
  ];
  const fieldHeaders: Partial<Record<keyof PoWorkItem, string>> = {
    part_no: "Part No.", description: "Description", type: "Type", serial_no: "Serial No.",
    maker: "Maker", qty: "Qty", unit: "Unit", unit_price: `Unit price (${cur})`,
    amount: `Amount (${cur})`, lead_time: "Lead time", remark: "Remark",
  };
  // 키보드 이동 열 번호 = fields 안의 순서(열 구성이 바뀌어도 칸과 어긋나지 않게).
  const fc = (k: keyof PoWorkItem) => fields.indexOf(k);
  const keys = useItemGridKeys<PoWorkItem>({
    items,
    onChange,
    fields,
    numeric: ["qty", "unit_price", "amount"],
    blank: blankItem,
    headers: fields.map((f) => fieldHeaders[f] || String(f)),
    sel,
  });

  return (
    <div style={{ marginTop: 16 }}>
      <div className="items-head">
        <div className="sub-h">{title}</div>
        <ExcludedCountNote items={items} />
        <div className="items-head-actions">
          {headerActions}
          {onDecimals ? <DecimalsSelect value={decimals} onChange={changeDecimals} /> : null}
          <ItemColsButton grid={grid} />
          <ItemGridHint />
          <CopyRowsButton grid={keys} sel={sel} />
          <ExcludeSelectedButton items={items} sel={sel} onChange={onChange} />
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
            onClick={addRow}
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
              <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
              <ItemTh grid={grid} k="description">Description</ItemTh>
              <ItemTh grid={grid} k="type">Type</ItemTh>
              <ItemTh grid={grid} k="serial_no">Serial No.</ItemTh>
              {showMaker ? <ItemTh grid={grid} k="maker">Maker</ItemTh> : null}
              <ItemTh grid={grid} k="qty" className="num">Qty</ItemTh>
              <ItemTh grid={grid} k="unit">Unit</ItemTh>
              <ItemTh grid={grid} k="unit_price" className="num">Unit price ({cur})</ItemTh>
              <ItemTh grid={grid} k="amount" className="num">Amount ({cur})</ItemTh>
              {showLead ? <ItemTh grid={grid} k="lead_time">Lead time</ItemTh> : null}
              <ItemTh grid={grid} k="remark">Remark</ItemTh>
              <ItemTh grid={grid} k="category">Category</ItemTh>
            </tr>
          </thead>
          <tbody>
            {optionPlan(items).map((entry) => {
              // 옵션 소계행 — 그 옵션의 금액만 세어 합계행과 같은 칸(Amount)에 세운다.
              // 첫 옵션 앞의 덩어리는 건너뛴다(맨 아래 Total 과 같은 숫자가 두 번 찍힌다).
              if (entry.kind === "total") {
                if (entry.block.no === null) return null;
                const sub = includedRows(entry.block.items)
                  .reduce((s, it) => s + Number(it.amount || 0), 0);
                return (
                  <tr className="ig-subtotal-row" key={`t${entry.block.headerIndex}`}>
                    <td />{/* 1 sel */}
                    <td />{/* 2 No. */}
                    <td />{/* 3 part_no */}
                    <td />{/* 4 description */}
                    <td />{/* 5 type */}
                    <td />{/* 6 serial_no */}
                    {showMaker ? <td /> : null}{/* 7 maker */}
                    <td />{/* 8 qty */}
                    <td />{/* 9 unit */}
                    <td className="total-label">{entry.label}</td>{/* 10 unit_price */}
                    <td className="num total-value">{/* 11 amount */}
                      <DualCurrencyAmount value={sub} currency={currency} />
                    </td>
                    {showLead ? <td /> : null}{/* lead_time */}
                    <td />{/* 12 remark */}
                    <td />{/* 13 category */}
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
              <tr key={i} className={itemRowClass(i, isRowExcluded(it))}>
                <ItemSelectCell index={i} sel={sel} />
                {/* 제외 행은 번호를 비운다 — 발행 P/O 에는 그 줄이 없기 때문. */}
                <td className="seq" title={isRowExcluded(it) ? "Excluded from this document" : undefined}>
                  {seqNos[i] ?? "—"}
                </td>
                <td>
                  <textarea {...keys.cell(i, 0)} className="wrapcell" rows={1} value={it.part_no} onChange={(e) => patch(i, "part_no", e.target.value)} />
                </td>
                <td>
                  <textarea {...keys.cell(i, 1)} className="desc" rows={1} value={it.description} onChange={(e) => patch(i, "description", e.target.value)} />
                </td>
                <td>
                  <textarea {...keys.cell(i, 2)} className="wrapcell" rows={1} value={it.type ?? ""} onChange={(e) => patch(i, "type", e.target.value)} />
                </td>
                <td>
                  <textarea {...keys.cell(i, 3)} className="wrapcell" rows={1} value={it.serial_no ?? ""} onChange={(e) => patch(i, "serial_no", e.target.value)} />
                </td>
                {showMaker ? (
                <td>
                  <textarea {...keys.cell(i, fc("maker"))} className="wrapcell" rows={1} value={it.maker ?? ""} onChange={(e) => patch(i, "maker", e.target.value)} />
                </td>
                ) : null}
                <td>
                  <AmountInput
                    {...keys.cell(i, fc("qty"))}
                    className="num"
                    value={it.qty}
                    onChange={(e) => patch(i, "qty", e.target.value)}
                  />
                </td>
                <td>
                  <input {...keys.cell(i, fc("unit"))} value={it.unit} onChange={(e) => patch(i, "unit", e.target.value)} />
                </td>
                <td>
                  <AmountInput
                    {...keys.cell(i, fc("unit_price"))}
                    className="num"
                    value={it.unit_price}
                    decimals={decimals}
                    onChange={(e) => patch(i, "unit_price", e.target.value)}
                  />
                </td>
                <td>
                  <AmountInput
                    {...keys.cell(i, fc("amount"))}
                    className="num"
                    value={it.amount}
                    decimals={decimals}
                    onChange={(e) => patch(i, "amount", e.target.value)}
                  />
                </td>
                {showLead ? (
                <td>
                  <textarea {...keys.cell(i, fc("lead_time"))} className="wrapcell" rows={1} value={it.lead_time ?? ""} onChange={(e) => patch(i, "lead_time", e.target.value)} />
                </td>
                ) : null}
                <td>
                  <textarea {...keys.cell(i, fc("remark"))} className="wrapcell" rows={1} value={it.remark ?? ""} onChange={(e) => patch(i, "remark", e.target.value)} />
                </td>
                <td>
                  <CategoryCell
                          value={it.category_id}
                          partNo={it.part_no}
                          description={it.description}
                          onChange={(id) => patchCategory(i, id)}
                          appliedTo={it.applied_to}
                          onAppliedToChange={(id) => patchApplied(i, id)}
                        />
                </td>
              </tr>
              );
            })}
          </tbody>
          {/* 합계행 — 컬럼당 1셀(숨김/폭 조절 정렬 유지). Total=Unit price(10열), 값=Amount(11열). */}
          <tfoot>
            <tr>
              <td></td>{/* 1 sel */}
              <td></td>{/* 2 No. */}
              <td></td>{/* 3 part_no */}
              <td></td>{/* 4 description */}
              <td></td>{/* 5 type */}
              <td></td>{/* 6 serial_no */}
              {showMaker ? <td></td> : null}{/* 7 maker */}
              <td></td>{/* 8 qty */}
              <td></td>{/* 9 unit */}
              <td className="total-label">Total</td>{/* 10 unit_price */}
              <td className="num total-value">{/* 11 amount */}
                <DualCurrencyAmount value={total} currency={currency} />
                <span className="fx-note">{fxRateText()}</span>
              </td>
              {showLead ? <td></td> : null}{/* lead_time */}
              <td></td>{/* 12 remark */}
              <td></td>{/* 13 category */}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

// 3단계에서 수신한 공급사 견적 → 발주서 품목으로 변환.
// 공급사 견적의 cost_price 가 발주서의 unit price(= 우리가 벤더에 지불하는 단가)가 된다.
function poItemsFromVendorQuote(vq: VendorQuoteForImport): PoWorkItem[] {
  if (!vq.items.length) return [blankItem()];
  return vq.items.map((it) => {
    const qty = Number(it.qty ?? 1) || 1;
    const cost = it.cost_price == null ? 0 : Number(it.cost_price);
    return {
      part_no: it.part_no ?? "",
      description: it.description ?? "",
      type: it.type ?? "",
      serial_no: it.serial_no ?? "",
      maker: it.maker ?? it.manufacturer ?? "",
      qty,
      unit: it.unit ?? "PCS",
      unit_price: cost,
      amount: qty * cost,
      remark: it.remark ?? "",
      lead_time: (it as { lead_time?: string }).lead_time ?? "",
    };
  });
}

// "Load vendor quote" — 품목표 헤더의 "+ Add" 옆 보조 액션.
// 이 프로젝트에서 수신한 공급사 견적이 여러 건이면 선택기를, 한 건이면 버튼만 노출한다.
function LoadVendorQuoteControl({
  vendorQuotes,
  onLoad,
  disabled,
}: {
  vendorQuotes: VendorQuoteForImport[];
  onLoad: (vq: VendorQuoteForImport) => void;
  disabled?: boolean;
}) {
  const [vqId, setVqId] = useState<number | "">(
    vendorQuotes.length === 1 ? vendorQuotes[0].id : ""
  );
  // 견적 목록이 바뀌면(오더 변경 등) 선택 초기화. 한 건이면 자동 선택.
  useEffect(() => {
    setVqId(vendorQuotes.length === 1 ? vendorQuotes[0].id : "");
  }, [vendorQuotes]);

  if (vendorQuotes.length === 0) return null;

  return (
    <span className="load-vq-control">
      {vendorQuotes.length > 1 ? (
        <select
          className="load-vq-select"
          value={vqId}
          onChange={(e) => setVqId(e.target.value ? Number(e.target.value) : "")}
          title="Choose which received vendor quote to load"
        >
          <option value="">— Select vendor quote —</option>
          {vendorQuotes.map((v) => (
            <option key={v.id} value={v.id}>
              {v.received_date || "—"} · {v.vendor} · {v.vendor_quote_no}
            </option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        className="btn sm"
        disabled={disabled || vqId === ""}
        title="Load items and unit prices from the vendor quote received at stage 3"
        onClick={() => {
          const vq = vendorQuotes.find((v) => v.id === vqId);
          if (vq) onLoad(vq);
        }}
      >
        Load vendor quote
      </button>
    </span>
  );
}

function blankItem(): PoWorkItem {
  return {
    part_no: "",
    description: "",
    maker: "",
    qty: 1,
    unit: "PCS",
    unit_price: 0,
    amount: 0,
    remark: "",
  };
}

function normalizeItem(it: Partial<PoWorkItem>): PoWorkItem {
  const qty = Number(it.qty ?? 1) || 1;
  const unitPrice = it.unit_price ?? 0;
  // 표에 있는 칸은 하나도 빠뜨리지 않는다 — 여기서 빠진 필드는 불러올 때 빈 칸으로 보이고
  // 저장할 때 조용히 지워진다(Type·Serial No.·Category 가 그렇게 사라지고 있었다).
  return {
    part_no: it.part_no ?? "",
    description: it.description ?? "",
    type: it.type ?? "",
    serial_no: it.serial_no ?? "",
    maker: it.maker ?? "",
    qty,
    unit: it.unit ?? "PCS",
    unit_price: unitPrice,
    amount: it.amount ?? qty * Number(unitPrice ?? 0),
    remark: it.remark ?? "",
    lead_time: it.lead_time ?? "",
    category_id: it.category_id ?? null,
    applied_to: it.applied_to ?? null,
    // 제외 표식은 저장·재열람에서 살아남아야 한다(그래야 표에서 되살릴 수 있다).
    ...(it.excluded ? { excluded: true as const } : {}),
    // 옵션 제목 행·라인 ID·출처 견적 — 여기서 떨어지면 저장 때 조용히 사라진다. 라인 ID 가
    // 빠진 오더는 견적 줄 원장이 "어느 줄이 발주됐나"를 셀 수 없다(P-080 이 그랬다).
    ...(it.row_kind ? { row_kind: it.row_kind } : {}),
    ...(it.lid ? { lid: it.lid } : {}),
    ...(it.src_qtn_id ? { src_qtn_id: it.src_qtn_id } : {}),
  };
}

/**
 * 고객 견적 → 오더 품목. 단가는 견적의 판매 단가 그대로 가져오고, 총액 할인은 단가에
 * 먹이지 않고 오더의 할인율(discount_pct)로 따로 이어받는다 — 견적과 똑같이
 * Subtotal − Discount = Final 로 계산해야 오더 Final 이 견적 Final 과 같은 숫자가 된다.
 * (예전엔 할인율을 단가마다 곱해 반올림했더니 줄마다 오차가 쌓여 USD 7,500 이 7,506 이 됐다.)
 */
function quoteItemsForOrder(
  q: { items: PoWorkItem[]; discount_pct?: number; currency?: string },
  decimals?: number | null
): PoWorkItem[] {
  // 같은 라인의 대안 중 합계에서 뺀 줄(alt_off)은 고객이 고르지 않은 안이라 오더로 넘기지 않는다.
  const rows = q.items.filter((it) => !(it as { alt_off?: boolean }).alt_off).map(normalizeItem);
  // 자릿수를 정해 두었으면 그 자리, 아니면 0(정수) — 발행 문서 기본과 같다.
  return rows.map((it) => roundPoItem(it, decimals ?? 0));
}

/** 오더 품목 합계(Subtotal) — 제외한 줄·옵션 제목 줄은 뺀다. */
function orderSubtotal(items: PoWorkItem[]): number {
  return includedRows(items).reduce((s, it) => s + Number(it.amount || 0), 0);
}

/** 오더 최종 금액 = Subtotal − 총액 할인. 화면의 Discount 줄(DiscountSummary)과 같은 계산. */
function orderFinal(items: PoWorkItem[], discountPct: number | null | undefined): number {
  const sub = orderSubtotal(items);
  const disc = Math.round(sub * (Number(discountPct || 0) / 100) * 100) / 100;
  return Math.round((sub - disc) * 100) / 100;
}

/** 단가를 n 자리로 반올림하고 금액 = 반올림 단가 × 수량(다시 n 자리). 단가가 없으면 금액만 반올림. */
function roundPoItem(it: PoWorkItem, n: number): PoWorkItem {
  if (isOptionRow(it)) return it;
  const up = it.unit_price == null ? null : Number(it.unit_price);
  if (up == null || !Number.isFinite(up) || up === 0) {
    const amt = it.amount == null ? it.amount : roundTo(Number(it.amount), n);
    return { ...it, amount: amt };
  }
  const unit_price = roundTo(up, n);
  return { ...it, unit_price, amount: roundTo(Number(it.qty || 1) * unit_price, n) };
}

type QuoteOpt = PoWorkOptions["quotations"][number];

/** 줄 같음 판정 열쇠 — 라인 ID 가 있으면 그것, 없으면 품번+품명. */
function lineKey(it: PoWorkItem): string {
  const lid = (it.lid || "").trim();
  if (lid) return `lid:${lid}`;
  return `pn:${(it.part_no || "").trim().toLowerCase()}|${(it.description || "").trim().toLowerCase()}`;
}

/**
 * "Load customer quote" 고르기 창 — 딜에 고객 견적이 여러 장(품목 범위가 서로 다름)이고
 * P/O 가 일부 품목만 오는 경우를 위해, 어느 견적서의 어느 줄을 불러올지 고른다.
 * 다른 오더에 이미 들어간 줄은 "Ordered" 로 표시하고 기본 선택에서 뺀다.
 */
function QuotePickModal({
  quotes,
  otherOrders,
  decimals,
  hasItems,
  onLoad,
  onClose,
}: {
  quotes: QuoteOpt[];
  otherOrders: PoWorkOptions["orders"];
  decimals?: number | null;
  hasItems: boolean;
  onLoad: (q: QuoteOpt, rows: PoWorkItem[], append: boolean) => void;
  onClose: () => void;
}) {
  // 견적 줄 원장 — 견적마다 몇 줄이 발주됐고 몇 줄이 남았나, 놓침(lost)으로 정리한 줄은 무엇인가.
  const [ledger, setLedger] = useState<QuoteLedger | null>(null);
  const ledgerRfq = quotes.find((x) => x.rfq_id)?.rfq_id ?? null;
  useEffect(() => {
    if (!ledgerRfq) return;
    fetchQuoteLines(ledgerRfq).then(setLedger).catch(() => setLedger(null));
  }, [ledgerRfq]);
  const ledgerOf = (id: number) => ledger?.quotes.find((x) => x.id === id) ?? null;

  // 기본 선택: 아직 열린 줄이 있는 견적 중 가장 최근 발송분(없으면 발송된 견적 중 가장 최근).
  const initial = quotes.find((q) => q.sent_date) ?? quotes[0];
  const [qid, setQid] = useState<number | null>(initial?.id ?? null);
  const q = quotes.find((x) => x.id === qid) ?? null;
  const rows = useMemo(() => (q ? quoteItemsForOrder(q, decimals) : []), [q, decimals]);

  // 이미 다른 오더에 들어간 줄 → 그 오더 P/O 번호들.
  const orderedBy = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const o of otherOrders) {
      for (const it of o.items || []) {
        if (isOptionRow(it) || it.excluded) continue;
        const k = lineKey(it);
        const label = o.po_no || o.project_no || `#${o.id}`;
        const arr = m.get(k) ?? [];
        if (!arr.includes(label)) arr.push(label);
        m.set(k, arr);
      }
    }
    return m;
  }, [otherOrders]);

  // 이 견적의 줄 상태(원장) — 라인 ID 로 찾는다.
  const lineState = (it: PoWorkItem) => {
    const lq = q ? ledgerOf(q.id) : null;
    const lid = (it.lid || "").trim();
    return lid && lq ? lq.lines.find((l) => l.lid === lid) ?? null : null;
  };
  const defaultPicked = (rs: PoWorkItem[]) =>
    new Set(
      rs
        .map((it, i) =>
          !isOptionRow(it) && !it.excluded && !orderedBy.has(lineKey(it)) && lineState(it)?.status !== "lost" ? i : -1
        )
        .filter((i) => i >= 0)
    );
  const [picked, setPicked] = useState<Set<number>>(() => defaultPicked(rows));
  const [append, setAppend] = useState(false);
  useEffect(() => {
    setPicked(defaultPicked(rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, ledger]);

  const lineIdx = rows.map((it, i) => (isOptionRow(it) ? -1 : i)).filter((i) => i >= 0);
  const allOn = lineIdx.length > 0 && lineIdx.every((i) => picked.has(i));
  const pickedTotal = rows.reduce((s, it, i) => s + (picked.has(i) && !it.excluded ? Number(it.amount || 0) : 0), 0);
  const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });

  function toggle(i: number) {
    setPicked((prev) => {
      const n = new Set(prev);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }

  function load() {
    if (!q) return;
    // 옵션 제목 행은 그 아래 고른 줄이 하나라도 있을 때만 남긴다.
    const out: PoWorkItem[] = [];
    let pendingTitle: PoWorkItem | null = null;
    rows.forEach((it, i) => {
      if (isOptionRow(it)) {
        pendingTitle = it;
        return;
      }
      if (!picked.has(i)) return;
      if (pendingTitle) {
        out.push(pendingTitle);
        pendingTitle = null;
      }
      out.push({ ...it, excluded: undefined, src_qtn_id: q.id });
    });
    onLoad(q, out, append);
  }

  return (
    <Modal title="Load customer quote" onClose={onClose} form wide>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%" }}>
        <div className="hint-inline">
          Choose the quotation and the lines this P/O covers. Lines already in another order, or marked lost, are left unticked.
          A P/O that covers several quotations: load one, then load the next with “Append”.
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="mini" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th style={{ width: 28 }} />
                <th>Quotation No.</th>
                <th>Date</th>
                <th>Sent</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Items</th>
                <th style={{ textAlign: "right" }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((x) => (
                <tr
                  key={x.id}
                  onClick={() => setQid(x.id)}
                  style={{ cursor: "pointer", background: x.id === qid ? "var(--accent-soft, #eef4ff)" : undefined }}
                >
                  <td>
                    <input type="radio" checked={x.id === qid} onChange={() => setQid(x.id)} />
                  </td>
                  <td><b>{x.qtn_no || `#${x.id}`}</b></td>
                  <td>{x.date || "—"}</td>
                  <td>{x.sent_date || "—"}</td>
                  <td>
                    {ledgerOf(x.id) ? (
                      <QuoteLedgerBadge q={ledgerOf(x.id)!} />
                    ) : (
                      tr(x.status)
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>{countedItems(x.items).length}</td>
                  <td style={{ textAlign: "right" }}>
                    {x.currency} {fmt(Number(x.amount || 0))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {q ? (
          <div style={{ overflowX: "auto", maxHeight: "50vh", overflowY: "auto" }}>
            <table className="mini" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th style={{ width: 28 }}>
                    <input
                      type="checkbox"
                      checked={allOn}
                      onChange={() => setPicked(allOn ? new Set() : new Set(lineIdx))}
                    />
                  </th>
                  <th>Part No.</th>
                  <th>Description</th>
                  <th style={{ textAlign: "right" }}>Qty</th>
                  <th>Unit</th>
                  <th style={{ textAlign: "right" }}>Unit price</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Ordered</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((it, i) =>
                  isOptionRow(it) ? (
                    <tr key={i}>
                      <td />
                      <td colSpan={7}><b>{it.description}</b></td>
                    </tr>
                  ) : (
                    <tr key={i} onClick={() => toggle(i)} style={{ cursor: "pointer", opacity: picked.has(i) ? 1 : 0.55 }}>
                      <td>
                        <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} onClick={(e) => e.stopPropagation()} />
                      </td>
                      <td>{it.part_no}</td>
                      <td>{it.description}</td>
                      <td style={{ textAlign: "right" }}>{it.qty}</td>
                      <td>{it.unit}</td>
                      <td style={{ textAlign: "right" }}>{it.unit_price == null ? "" : fmt(Number(it.unit_price))}</td>
                      <td style={{ textAlign: "right" }}>{it.amount == null ? "" : fmt(Number(it.amount))}</td>
                      <td>
                        {orderedBy.has(lineKey(it)) ? (
                          <span className="hint-inline">✓ {orderedBy.get(lineKey(it))!.join(", ")}</span>
                        ) : it.excluded ? (
                          <span className="hint-inline">excluded in quote</span>
                        ) : lineState(it)?.status === "lost" ? (
                          <span className="hint-inline">Lost{lineState(it)!.note ? ` · ${lineState(it)!.note}` : ""}</span>
                        ) : lineState(it)?.status === "expired" ? (
                          <span className="hint-inline">Quote expired</span>
                        ) : null}
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="hint-inline">No customer quotation for this project.</div>
        )}

        <div className="form-actions" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span>
            <b>{picked.size}</b> line(s) · {q?.currency} {fmt(pickedTotal)}
          </span>
          {hasItems ? (
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={append} onChange={(e) => setAppend(e.target.checked)} />
              Append to current items (instead of replacing)
            </label>
          ) : null}
          <button className="btn primary" onClick={load} disabled={!q || picked.size === 0}>
            Load {picked.size} line(s)
          </button>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

function discountNote(q: { discount_pct?: number }): string {
  const d = Number(q.discount_pct || 0);
  return d ? ` (discount ${Math.round(d * 100) / 100}% carried to Summary)` : "";
}

function cleanItems(items: PoWorkItem[]): PoWorkItem[] {
  return items
    .map(normalizeItem)
    .filter((it) => it.part_no.trim() || it.description.trim());
}
