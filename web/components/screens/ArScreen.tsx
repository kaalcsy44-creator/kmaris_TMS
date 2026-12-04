"use client";

import AmountInput from "@/components/common/AmountInput";
import { useEffect, useMemo, useState } from "react";
import {
  createArRecord,
  completeOrderStage,
  setTaxIssued,
  deleteArRecord,
  fetchArOverview,
  fetchDocumentDetail,
  fetchPoWorkOptions,
  previewTaxInvoicePdf,
  archiveIssuedDocUrl,
  recordArPayment,
  fetchFxRate,
  updateArRecord,
  fetchApByOrder,
  createApRecord,
  fetchRfqVendorQuotes,
  updateApRecord,
  deleteApRecord,
  fetchDealPayables,
  createFinancePayable,
  updateFinancePayable,
  deleteFinancePayable,
  payFinancePayable,
  fetchVendors,
  saveVendorBank,
} from "@/lib/api";
import { can, canEditDeal, editBlockReason } from "@/lib/auth";
import { useCachedData, invalidateCache } from "@/lib/useCachedData";
import type { ApByOrderRow, ArRow, BankAccount, VendorBillOcr, DocCharges, DocumentDetail, DocumentWorkItem, FinancePayable, PoWorkOptions, TaxInvoiceItem, VendorQuoteItem } from "@/lib/types";
import { createPortal } from "react-dom";
import CurrencyToggle from "@/components/common/CurrencyToggle";
import VendorSelect from "@/components/common/VendorSelect";
import {
  useRowSelection,
  deleteSelectedRows,
  ItemSelectHeaderCell,
  ItemSelectCell,
  DeleteSelectedButton,
  ExcludeSelectedButton,
  ExcludedCountNote,
  includedRows,
  includedSeqNos,
  isRowExcluded,
  amountInputValue,
  parseAmountInput,
  roundTo,
  itemRowClass,
  MoveRowsButtons,
} from "@/components/common/itemTable";
import { useItemGrid, ItemGridStyle, ItemTh, ItemColsButton, igSpan, grandFootSegments, type ItemCol } from "@/components/common/itemGrid";
import { useEditGate } from "@/lib/viewMode";
import RecordStrip from "@/components/common/RecordStrip";
import ClaimPanel from "@/components/screens/ClaimPanel";
import {
  BillCompare,
  VendorBankFields,
  VendorBillReadButton,
  emptyBank,
  sameBank,
  type CompareBase,
} from "@/components/screens/VendorBillTools";

const today = () => new Date().toISOString().slice(0, 10);

/** datetime-local 입력에 넣을 수 있는 값으로. 날짜만 있는 값('YYYY-MM-DD')은 시각을 붙인다 —
 *  안 붙이면 입력이 그 값을 못 읽고 빈 칸으로 그려서 저장된 날짜가 없는 것처럼 보인다. */
const localDateTime = (v: string | undefined | null) =>
  (v || "").length === 10 ? `${v}T00:00` : (v || "");

/** 현재 로컬(KST) 벽시계를 datetime-local 입력 형식 'YYYY-MM-DDTHH:MM' 으로. */
const nowLocal = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/** 부대비용 입력값(문자열로 들고 있다가 저장 시 숫자로 변환) — PI/CI 품목표와 같은 방식. */
// other/other_label = 셋에 들지 않는 기타 비용 — AP(공급사 청구서) 표에만 칸이 선다. AR 은 늘 비어 있다.
type ChargeForm = { freight: string; packing: string; insurance: string; other?: string; other_label?: string };
const emptyCharges: ChargeForm = { freight: "", packing: "", insurance: "" };
const CHARGE_KEYS: { key: keyof ChargeForm; label: string }[] = [
  { key: "freight", label: "Freight" },
  { key: "packing", label: "Packing" },
  { key: "insurance", label: "Insurance" },
];
/** 저장된 charges(JSON) → 입력 폼 값. 0/빈값은 빈 칸으로 둔다. */
function chargesToForm(c: DocCharges | null | undefined): ChargeForm {
  const one = (v: number | string | undefined) => (v === undefined || v === null || num(v) === 0 ? "" : String(v));
  return {
    freight: one(c?.freight), packing: one(c?.packing), insurance: one(c?.insurance),
    other: one(c?.other), other_label: c?.other_label || "",
  };
}
/** 입력 폼 값 → 저장용 숫자 JSON. */
const chargesToSave = (c: ChargeForm): DocCharges => ({
  freight: num(c.freight),
  packing: num(c.packing),
  insurance: num(c.insurance),
  ...(num(c.other) ? { other: num(c.other), other_label: (c.other_label || "").trim() } : {}),
});
const chargesTotal = (c: ChargeForm) => num(c.freight) + num(c.packing) + num(c.insurance) + num(c.other);

type ArForm = {
  id: number;
  order_id: number | "";
  ci_no: string;
  invoice_amount: number;
  paid_amount: number;
  currency: string;
  due_date: string;
  status: string;
  notes: string;
  // 세금계산서(대금청구서) 문서 필드
  invoice_no: string;
  invoice_date: string;
  vat_rate: number;
  items: TaxInvoiceItem[];
  charges: ChargeForm;
  remarks: string;
  // 청구처(BILL TO) 오버라이드 — 비우면 고객 마스터값을 사용.
  bill_to_tax_id: string;
  bill_to_contact: string;
  bill_to_email: string;
  bill_to_phone: string;
};

const DEFAULT_REMARKS =
  "After payment, please send the deposit receipt to the person in charge. To issue the electronic tax invoice, please also provide a copy of your business registration certificate.";

const emptyForm: ArForm = {
  id: 0,
  order_id: "",
  ci_no: "",
  invoice_amount: 0,
  paid_amount: 0,
  currency: "USD",
  due_date: today(),
  status: "미수",
  notes: "",
  invoice_no: "",
  invoice_date: today(),
  vat_rate: 0.1,
  items: [],
  charges: { ...emptyCharges },
  remarks: DEFAULT_REMARKS,
  bill_to_tax_id: "",
  bill_to_contact: "",
  bill_to_email: "",
  bill_to_phone: "",
};

const emptyTaxItem: TaxInvoiceItem = { description: "", part_no: "", qty: 1, unit_price: 0, amount: 0 };

// 9 = 청구·세금계산서(2026-10 옛 10단계 Tax Invoice 흡수), 10 = 수금(옛 11).
type StageTab = 9 | 10;

// 프로젝트 팝업(진행현황) 내 AR 작업 — 이 오더의 청구·세금계산서 발행(9)·수금 완료(10)를
// 인라인으로 편집한다. 전역 목록·SOA 내보내기는 진행현황 통합 목록으로 이전됨.
export function ArOverview({
  initialOrderId = null,
  initialStage = null,
  initialApPoId = null,
  initialDocTab,
  onChanged,
}: {
  initialOrderId?: number | null;
  initialStage?: StageTab | null;
  /** 지급대장(Payables)에서 벤더 청구서 번호를 눌러 온 경우 — AP 탭을 그 P/O 로 연다. */
  initialApPoId?: number | null;
  /** 처음 열 문서 탭 — 클레임 대장에서 눌러 오면 "claim". 그 뒤엔 사용자의 선택이 우선. */
  initialDocTab?: "ar" | "ap" | "claim";
  /** 상위(프로젝트 팝업)의 파이프라인 새로고침 — 단계 완료가 즉시 단계 칩에 반영되게 한다. */
  onChanged?: () => void;
} = {}) {
  const { data, refresh } = useCachedData("ar:overview", fetchArOverview);
  const { data: options } = useCachedData("ar:workoptions", fetchPoWorkOptions);
  const [stageTab, setStageTab] = useState<StageTab>(
    initialStage === 10 ? 10 : 9
  );
  // 수취(AR, 고객 청구) / 지급(AP, 벤더 매입) / 클레임(납품 후 하자·상계) 문서 탭.
  // 지급대장에서 온 딥링크는 AP 로 연다.
  const [docTab, setDocTab] = useState<"ar" | "ap" | "claim">(
    initialDocTab ?? (initialApPoId ? "ap" : "ar")
  );
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const orderId = initialOrderId ?? null;

  // 딥링크 단계(?stage=9|10) 변화 시 탭 동기화.
  useEffect(() => {
    if (initialStage === 10) setStageTab(10);
    else if (initialStage === 9) setStageTab(9);
  }, [initialStage]);

  // 지급대장 딥링크(?ap=<po_id>)로 들어오면 문서 탭도 지급(AP)으로 맞춘다.
  useEffect(() => {
    if (initialApPoId) setDocTab("ap");
  }, [initialApPoId]);

  // 클레임 대장 딥링크(?claim=1) — 열자마자 그 탭을 보게 한다.
  useEffect(() => {
    if (initialDocTab) setDocTab(initialDocTab);
  }, [initialDocTab]);

  // 한 오더에 청구서가 여럿일 수 있다 — 본 계약 건(main) 하나에, 일정 지연처럼 뒤늦게
  // 생긴 사유로 끊는 추가 청구(extra)가 붙는다. 번호 순(= 끊은 순)으로 세운다.
  const orderArs = useMemo(
    () => rows.filter((r) => r.order_id === orderId).sort((a, b) => a.id - b.id),
    [rows, orderId]
  );
  const [selArId, setSelArId] = useState<number | null>(null);
  const [addingAr, setAddingAr] = useState(false);
  // 목록이 바뀌어도 보던 청구서를 계속 본다(저장 뒤 새 목록에서도 같은 건).
  useEffect(() => {
    if (addingAr) return;
    setSelArId((cur) => (cur != null && orderArs.some((r) => r.id === cur) ? cur : orderArs[0]?.id ?? null));
  }, [orderArs, addingAr]);

  function load() {
    invalidateCache("dashboard");
    invalidateCache("pipeline");
    // 캐시 무효화만으로는 이미 떠 있는 상위 화면이 다시 부르지 않는다 — 단계 칩이
    // 예전 단계에 머무르지 않도록 파이프라인 재조회를 직접 요청한다.
    onChanged?.();
    return refresh();
  }

  if (!data) return <div className="state">Loading details…</div>;
  if (!orderId) {
    return (
      <div className="project-work-panel">
        <div className="project-work-empty">
          Register the Customer P/O (stage 5) first — AR is tracked against an order.
        </div>
      </div>
    );
  }
  const match = addingAr ? undefined : orderArs.find((r) => r.id === selArId) ?? orderArs[0];
  // 화면의 다른 곳(클레임·담당자 판정)은 본 청구서를 기준으로 삼는다.
  const mainAr = orderArs.find((r) => (r.kind ?? "main") !== "extra") ?? orderArs[0];
  // 탭에 붙는 완료 표시 — 이 단계는 AR·AP 둘 다 끝나야 완료라, 어느 쪽이 끝났는지 탭에서 바로 읽게.
  // AR = 이 오더의 청구서 전부가 (9) 세금계산서 발행 / (10) 수금 완료. AP 판정은 ApGate 와 같다.
  const arDone = orderArs.length > 0 && orderArs.every((r) => (stageTab === 9 ? r.tax_issued : r.paid_done));
  const apTotal = mainAr?.ap_total ?? 0;
  // 9단계 매입측은 청구서 수취만 본다 — 벤더 세금계산서 수취는 선택사항(2026-11-18).
  const apDone = apTotal > 0 && (stageTab === 9
    ? mainAr?.ap_billed ?? 0
    : mainAr?.ap_paid ?? 0) >= apTotal;
  // 9·10단계 모두 같은 대금청구서 편집기(ArAddForm)를 본문으로 쓴다 — P/O 간·단계 간 화면 일관성.
  // 레코드가 없으면 생성 폼, 있으면 편집 폼. 그 아래 9단계는 세금계산서 발행, 10단계는 수금
  // 완료 바(MilestoneBar)를 덧붙인다.
  // AR(수취) 옆에 AP(지급, 벤더 매입) 탭 — 각 벤더 P/O 의 대금청구서·전자세금계산서를 입력.
  return (
    <div className="embedded-detail ar-ap-detail">
      <div className="pane-tabs" role="tablist" aria-label="Receivable / Payable">
        <button className={docTab === "ar" ? "on" : ""} onClick={() => setDocTab("ar")}>
          Receivable · Customer (AR)
          {arDone ? <span className="pane-tab-done" title={stageTab === 9 ? "Tax invoice issued" : "Payment received"}>✓ Done</span> : null}
        </button>
        <button className={docTab === "ap" ? "on" : ""} onClick={() => setDocTab("ap")}>
          Payable · Vendor (AP)
          {apDone ? <span className="pane-tab-done" title={stageTab === 9 ? "Vendor bills + tax invoices received" : "Vendors paid"}>✓ Done</span> : null}
        </button>
        {/* 납품 후 클레임 — 파이프라인 단계가 아니라 딜에 딸린 예외 기록이라 여기 탭으로 둔다.
            상계할 청구서와 고객이 이미 이 화면의 맥락에 있어, 크레딧 노트를 여기서 끊는다. */}
        <button className={docTab === "claim" ? "on" : ""} onClick={() => setDocTab("claim")}>
          Claim · Credit Note
        </button>
      </div>

      {/* 탭 본문은 저마다 제 상자에 담고 key 를 준다.
          그전에는 AR 은 Fragment(자식 여럿, 그나마 조건부라 개수가 들쭉날쭉), AP·Claim 은
          단일 요소였다. 같은 자리에서 "자식 여럿"과 "자식 하나"가 오가면 React 가 옛
          자식들을 지우지 못하고 남겨 두는 일이 생긴다 — 실제로 (옛) 10·11단계에서 AR 입력폼이
          서너 개씩 남아 AP 내용 위에 쌓였고, Claim 탭으로 옮겨도 그대로 있었다.
          상자 하나에 key 하나면 탭을 바꿀 때 통째로 갈린다. */}
      {docTab === "ar" ? (
        <div className="ar-tabpane" key="ar">
          {/* 한 건뿐이어도 세운다 — AP 탭의 선택기와 같은 자리·같은 모양이어야 두 탭을
              오갈 때 눈이 다시 적응하지 않는다. ＋ 단추의 자리도 늘 같아진다.
              .pane-row 를 쓰지 않는다. 그 클래스는 "탭 행 위에 붙는 번호 행"의 자리라
              (z 6, sticky top) 굴리면 탭을 넘어 위로 올라가 앉는다 — 청구서 스트립이
              AR/AP/Claim 탭보다 위에 서면 탭이 청구서에 딸린 것처럼 읽힌다. 실제로는
              반대다: 이 스트립은 AR 탭 하나에만 딸린 것이라 탭 아래에 있어야 한다. */}
          {orderArs.length || addingAr ? (
            <div className="embedded-record-bar ar-inv-bar">
              <span className="wp-po-picker-label">Invoice</span>
              <RecordStrip ariaLabel="Invoices" activeKey={addingAr ? -1 : match?.id ?? 0}>
                {orderArs.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={!addingAr && r.id === match?.id ? "on" : ""}
                    onClick={() => { setAddingAr(false); setSelArId(r.id); }}
                  >
                    {r.invoice_no || r.ci_no || `INV ${r.id}`}
                    {(r.kind ?? "main") === "extra" ? " · Extra" : ""}
                  </button>
                ))}
                {addingAr ? <button type="button" className="on">New · Extra</button> : null}
              </RecordStrip>
              {addingAr ? (
                <button type="button" className="btn sm" style={{ marginLeft: "auto" }}
                        onClick={() => setAddingAr(false)}>Cancel</button>
              ) : null}
            </div>
          ) : null}
          {/* 추가 청구서 — 일정 지연 등으로 본 계약과 별개로 끊는 두 번째 이후 청구서.
              단계 판정에서는 빠지므로(_deal_progress) 이미 완료된 딜에도 끊을 수 있다. */}
          {!addingAr && orderArs.length ? (
            <div className="ar-add-extra">
              <button type="button" className="btn sm" onClick={() => setAddingAr(true)}>
                ＋ Additional invoice
              </button>
              <span className="hint-inline">
                For costs billed separately from the contract — e.g. flight change or visa fees from a delay.
              </span>
            </div>
          ) : null}
          <ArAddForm
            key={addingAr ? `new-extra-${orderId}` : match?.id ?? `new-${orderId}`}
            options={options ?? null}
            fallbackOrderId={orderId}
            existing={addingAr ? undefined : match}
            // 이미 본 청구서가 있는데 또 끊는다면 그것은 추가 청구다.
            newKind={addingAr ? "extra" : "main"}
            onCreated={(id) => { setAddingAr(false); setSelArId(id); }}
            onChanged={load}
          />
          {/* key = AR 레코드 id — P/O 를 바꾸면 완료 바의 입력값(수금액·일자)도 그 청구서 것으로
              다시 채워진다. key 가 없으면 앞서 보던 P/O 의 금액이 그대로 남아 엉뚱한 청구서에
              저장된다(P/O A 금액이 B 에 기록되던 원인). */}
          {match ? (
            <MilestoneBar key={`${match.id}-${stageTab}`} row={match} stage={stageTab} onChanged={load} />
          ) : null}
        </div>
      ) : docTab === "ap" ? (
        <div className="ar-tabpane" key="ap">
          <ApSection orderId={orderId} stage={stageTab} focusPoId={initialApPoId ?? null} onChanged={load} />
        </div>
      ) : (
        <div className="ar-tabpane" key="claim">
          <ClaimPanel orderId={orderId} assigneeId={mainAr?.assignee_id ?? 0} onChanged={load} />
        </div>
      )}
    </div>
  );
}

/** AP(매입 지급) 섹션 — 이 오더의 벤더 P/O 를 골라 대금청구서·전자세금계산서를 입력한다.
 *  한 오더에 벤더 P/O 가 여러 개일 수 있어 P/O 선택기를 먼저 둔다(각 P/O = AP 1건). */
function ApSection({
  orderId,
  stage,
  focusPoId = null,
  onChanged,
}: {
  orderId: number;
  stage: StageTab;
  /** 지급대장에서 눌러 온 벤더 P/O — 목록이 로드되면 그 P/O 를 선택해 연다. */
  focusPoId?: number | null;
  onChanged: () => void;
}) {
  const cacheKey = `ap:by-order:${orderId}`;
  const { data, error, refresh } = useCachedData(cacheKey, () => fetchApByOrder(orderId));
  // 고른 줄의 열쇠 — 벤더 P/O 는 po_id, 추가 매입은 P/O 가 없으므로 -ap_id 로 구분한다.
  const keyOf = (r: ApByOrderRow) => (r.po_id ? r.po_id : -(r.ap_id ?? 0));
  const [selPo, setSelPo] = useState<number | null>(focusPoId);
  const [addingExtra, setAddingExtra] = useState(false);
  const poRows = useMemo(() => data?.rows ?? [], [data]);

  // 딥링크로 지정된 P/O 가 이 오더에 있으면 그 건을 연다(그 뒤엔 사용자의 선택이 우선).
  useEffect(() => {
    if (focusPoId && poRows.some((r) => r.po_id === focusPoId)) setSelPo(focusPoId);
  }, [focusPoId, poRows]);

  useEffect(() => {
    if (addingExtra) return;
    if (poRows.length && (selPo == null || !poRows.some((r) => keyOf(r) === selPo))) {
      setSelPo(keyOf(poRows[0]));
    }
  }, [poRows, selPo, addingExtra]);

  function reload() {
    invalidateCache("finance:summary");
    invalidateCache("finance:payables");
    invalidateCache("finance:calendar");
    onChanged();
    return refresh();
  }

  if (error && !data) return <div className="state error">API error: {error.message}</div>;
  if (!data) return <div className="state">Loading…</div>;
  // 벤더 P/O 가 없어도 막다른 길이 아니다 — 발주서를 끊지 않고 협력사에 바로 보낸 돈이
  // 그대로 이 딜의 매입이라, 아래 패널에서 그것을 등록한다(서비스 딜이 대개 그렇다).
  if (poRows.length === 0) {
    return (
      <div>
        <div className="project-work-empty">
          No vendor P/O on this order — vendor bills are recorded per P/O, so there is nothing to bill here.
          Money paid without a P/O goes below.
        </div>
        <DirectPaymentPanel orderId={orderId} onChanged={reload} />
      </div>
    );
  }

  const current = addingExtra
    ? null
    : poRows.find((r) => keyOf(r) === selPo) ?? poRows[0];
  // 새 추가 매입 줄 — 아직 저장 전이라 서버 목록에 없다. 빈 줄을 만들어 폼에 넘긴다.
  const draftExtra: ApByOrderRow = {
    po_id: 0, po_no: "", vendor_id: null, vendor: "", currency: "KRW", date: "", items: [], ap: null,
  };

  return (
    <div>
      {/* 선택기는 AR 탭의 청구서 스트립과 같은 모양·같은 자리다. 한쪽은 알약, 한쪽은
          드롭다운이면 같은 일(어느 청구서를 보고 있나)을 하는데도 매번 눈이 다시
          적응해야 한다. 여러 건이거나 새로 끊는 중일 때만 세우는 규칙도 같다. */}
      {poRows.length || addingExtra ? (
        <div className="embedded-record-bar ar-inv-bar">
          <span className="wp-po-picker-label">Vendor bill</span>
          <RecordStrip ariaLabel="Vendor bills" activeKey={addingExtra ? 0 : keyOf(current!)}>
            {poRows.map((r) => (
              <button
                key={keyOf(r)}
                type="button"
                className={!addingExtra && keyOf(r) === keyOf(current!) ? "on" : ""}
                onClick={() => { setAddingExtra(false); setSelPo(keyOf(r)); }}
              >
                {r.po_id
                  ? `${r.po_no || `PO#${r.po_id}`} · ${r.vendor}${r.ap ? " ✓" : ""}`
                  : `${r.ap?.bill_no || `BILL ${r.ap_id ?? ""}`} · ${r.vendor} · Extra`}
              </button>
            ))}
            {addingExtra ? <button type="button" className="on">New · Extra</button> : null}
          </RecordStrip>
          {addingExtra ? (
            <button type="button" className="btn sm" style={{ marginLeft: "auto" }}
                    onClick={() => setAddingExtra(false)}>Cancel</button>
          ) : null}
        </div>
      ) : null}
      {/* 추가 매입 — 일정 지연처럼 본 발주와 별개로 받은 청구. 보조 P/O 를 끊지 않는다
          (그러면 이미 끝난 9·10단계가 미지급 때문에 되돌아간다). */}
      {!addingExtra ? (
        <div className="ar-add-extra">
          <button type="button" className="btn sm" onClick={() => setAddingExtra(true)}>
            ＋ Additional bill
          </button>
          <span className="hint-inline">
            A bill outside the vendor P/O — e.g. the extra quote the vendor sent for a delay.
            Pick the vendor and load its lines from that quote.
          </span>
        </div>
      ) : null}
      <ApAddForm
        key={addingExtra ? "extra-new" : keyOf(current!)}
        row={addingExtra ? draftExtra : current!}
        orderId={orderId}
        rfqId={data.rfq_id ?? 0}
        stage={stage}
        extra={addingExtra}
        onCreated={() => setAddingExtra(false)}
        onChanged={reload}
      />
      <DirectPaymentPanel orderId={orderId} onChanged={reload} />
    </div>
  );
}

/** 이 딜에 직접 걸린 지급 — 벤더 P/O 없이 나간 매입.
 *
 * AP 레코드는 벤더 P/O 1건당 1건이라 P/O 가 없으면 만들 자리조차 없다. 그런데 서비스 딜은
 * 발주서를 끊지 않고 협력사에 바로 지급하는 일이 흔하고(현장 작업·기술자 파견처럼 살 물건이
 * 없는 건), 그 돈은 어디에도 안 잡힌 채 매출만 남아 딜이 원가 없이 통째로 이익으로 보였다.
 *
 * 여기 등록한 건은 지급대장(Finance → Outflow)의 '거래선지급 + 이 딜' 로 서고, 서버가 그것을
 * 이 딜의 매입 원가로 센다(_is_deal_purchase) — 손익의 매입 줄, 결산의 매입·마진, 현금흐름의
 * 지급 예정·실적까지 벤더 청구(AP)와 같은 자리에 놓인다.
 */
function DirectPaymentPanel({ orderId, onChanged }: { orderId: number; onChanged: () => void }) {
  const cacheKey = `finance:deal-payables:${orderId}`;
  const { data, refresh } = useCachedData(cacheKey, () => fetchDealPayables(orderId));
  const { data: vendors } = useCachedData("settings:vendors-opt", fetchVendors);
  const [editing, setEditing] = useState<FinancePayable | null>(null);
  const [adding, setAdding] = useState(false);
  const canEdit = can("ar", "edit");

  function reload() {
    invalidateCache("finance:summary");
    invalidateCache("finance:payables");
    invalidateCache("finance:calendar");
    onChanged();
    setAdding(false);
    setEditing(null);
    return refresh();
  }

  if (!data) return null;
  const rows = data.rows;
  const total = rows.reduce((a, r) => a + (r.amount || 0), 0);
  const cur = rows[0]?.currency || "KRW";
  // 통화가 섞이면 한 숫자로 더할 수 없다 — 그때는 합계를 접는다(줄마다 제 통화로 읽는다).
  const oneCurrency = rows.every((r) => (r.currency || "KRW") === cur);

  return (
    <div className="ar-milestone">
      <div className="form-section-title">Direct payment (no vendor P/O)</div>
      <p className="hint-inline" style={{ display: "block", margin: "0 0 8px" }}>
        Money paid on this deal without a vendor P/O — a subcontractor invoice on a service job, for instance.
        It is booked in Finance → Outflow as a vendor payment tied to this deal, and counts as this deal&apos;s
        purchase cost in Profit, Closing · VAT and Cash Flow.
        {data.ap_count > 0 ? (
          <>
            {" "}This order also has {data.ap_count} vendor P/O{data.ap_count > 1 ? "s" : ""} — only add costs here
            that no P/O already carries, or they are counted twice.
          </>
        ) : null}
      </p>

      {rows.length === 0 ? (
        <div className="hint-inline" style={{ display: "block", marginBottom: 8 }}>Nothing recorded yet.</div>
      ) : (
        <table className="mini">
          <thead>
            <tr>
              <th>Payee</th><th>Description</th><th className="num">Amount</th>
              <th>Due</th><th>Paid</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.counterparty || "—"}</td>
                <td>{r.description || "—"}</td>
                <td className="num">{(r.amount || 0).toLocaleString()} {r.currency}</td>
                <td>{r.due_date || "—"}</td>
                <td>
                  <span className={`ar-badge${r.paid ? "" : " overdue"}`}>
                    {r.paid ? `Paid${r.paid_date ? ` (${r.paid_date})` : ""}` : "Unpaid"}
                  </span>
                </td>
                <td className="num">
                  {canEdit ? (
                    <button type="button" className="btn sm" onClick={() => { setEditing(r); setAdding(false); }}>
                      Edit
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 1 && oneCurrency ? (
            <tfoot>
              <tr className="foot-grand">
                <td /><td className="total-label">Total</td>
                <td className="num total-value">{total.toLocaleString()} {cur}</td>
                <td /><td /><td />
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}

      {!data.rfq_id ? (
        <div className="hint-inline" style={{ display: "block", marginTop: 8 }}>
          This order is not linked to a project yet, so a payment cannot be tied to a deal.
        </div>
      ) : adding || editing ? (
        <DirectPaymentForm
          key={editing?.id ?? "new"}
          rfqId={data.rfq_id}
          row={editing}
          vendors={vendors ?? []}
          onDone={reload}
          onCancel={() => { setAdding(false); setEditing(null); }}
        />
      ) : canEdit ? (
        <button type="button" className="btn sm" onClick={() => setAdding(true)}>Add a payment</button>
      ) : null}
    </div>
  );
}

type DirectForm = {
  vendor_id: number | null;
  counterparty: string;
  description: string;
  supply: string;
  vat: string;
  currency: string;
  bill_date: string;
  due_date: string;
  paid: boolean;
  paid_date: string;
};

/** 딜 직결 지급 1건의 등록·수정 폼. 저장은 지급대장(FinancePayable)으로 나간다 —
 *  분류는 '거래선지급' 고정, 프로젝트는 이 딜 고정이라 화면에 묻지 않는다. */
function DirectPaymentForm({
  rfqId,
  row,
  vendors,
  onDone,
  onCancel,
}: {
  rfqId: number;
  row: FinancePayable | null;
  vendors: { id: number; name: string }[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<DirectForm>(() => ({
    vendor_id: row?.vendor_id ?? null,
    counterparty: row?.counterparty || "",
    description: row?.description || "",
    // 저장값은 총액과 그 안의 부가세다 — 폼은 공급가액으로 받는다(총액 = 공급가액 + 부가세).
    supply: String(Math.round(((row?.amount || 0) - (row?.vat_amount || 0)) * 100) / 100 || ""),
    vat: String(row?.vat_amount || ""),
    currency: row?.currency || "KRW",
    bill_date: row?.bill_date || "",
    due_date: row?.due_date || today(),
    paid: !!row?.paid,
    paid_date: row?.paid_date || "",
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof DirectForm>(k: K, v: DirectForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const supply = num(f.supply);
  const vat = num(f.vat);

  async function save() {
    if (!f.counterparty.trim() && !f.description.trim()) {
      setErr("Enter a payee or a description.");
      return;
    }
    if (!f.due_date) {
      setErr("Enter a due date.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const body = {
        category: "거래선지급",
        rfq_id: rfqId,
        vendor_id: f.vendor_id,
        counterparty: f.counterparty.trim(),
        description: f.description.trim(),
        amount: Math.round((supply + vat) * 100) / 100,
        vat_amount: vat,
        currency: f.currency,
        bill_date: f.bill_date,
        due_date: f.due_date,
        recurrence: "none",
      };
      const id = row ? (await updateFinancePayable(row.id, body)).id : (await createFinancePayable(body)).id;
      // 납부 여부는 저장 본문이 아니라 전용 엔드포인트로 옮긴다(지급대장과 같은 규약) —
      // 실제 납부일이 예정일과 다를 수 있어 그 날짜를 함께 넘긴다.
      if (f.paid !== !!row?.paid || (f.paid && (f.paid_date || f.due_date) !== (row?.paid_date || ""))) {
        await payFinancePayable(id, f.paid, undefined, f.paid ? (f.paid_date || f.due_date) : undefined);
      }
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!row) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteFinancePayable(row.id);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 10 }}>
      <div className="form-grid">
        <label className="form-field">
          <span>Vendor link (optional)</span>
          <select
            value={f.vendor_id ?? ""}
            onChange={(e) => {
              const id = e.target.value ? Number(e.target.value) : null;
              const v = vendors.find((x) => x.id === id);
              setF((p) => ({ ...p, vendor_id: id, counterparty: v ? v.name : p.counterparty }));
            }}
          >
            <option value="">— Manual entry —</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <Field label="Payee" value={f.counterparty} onChange={(v) => set("counterparty", v)} />
        <Field label="Description" value={f.description} onChange={(v) => set("description", v)} />
        <label className="form-field">
          <span>Currency</span>
          <select value={f.currency} onChange={(e) => set("currency", e.target.value)}>
            <option value="KRW">KRW</option>
            <option value="USD">USD</option>
          </select>
        </label>
        <MoneyField label="Supply value" value={f.supply} onChange={(v) => set("supply", v)} />
        <MoneyField label="VAT" value={f.vat} onChange={(v) => set("vat", v)} />
        <Field label="Bill date" value={f.bill_date} onChange={(v) => set("bill_date", v)} type="date" />
        <Field label="Due date" value={f.due_date} onChange={(v) => set("due_date", v)} type="date" />
      </div>
      <div className="milestone-row" style={{ marginTop: 8 }}>
        <label className="check-chip" style={{ cursor: "pointer" }}>
          <input type="checkbox" checked={f.paid} onChange={(e) => set("paid", e.target.checked)} /> Paid
        </label>
        {f.paid ? (
          <Field label="Paid date" value={f.paid_date || f.due_date} onChange={(v) => set("paid_date", v)} type="date" />
        ) : null}
        <span className="hint-inline">
          Total {(Math.round((supply + vat) * 100) / 100).toLocaleString()} {f.currency}
          {vat ? ` (VAT ${vat.toLocaleString()} included)` : ""}
        </span>
      </div>
      <div className="form-actions stage-actions">
        {err ? <span className="action-err">{err}</span> : null}
        <button className="btn primary" disabled={busy} onClick={save}>{busy ? "Working…" : "Save"}</button>
        <button className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
        {row ? <button className="btn danger" disabled={busy} onClick={remove}>Delete</button> : null}
      </div>
    </div>
  );
}

type ApForm = {
  bill_no: string;
  bill_date: string;
  currency: string;
  vat_rate: number;
  due_date: string;
  paid_amount: number;
  paid_date: string;
  items: TaxInvoiceItem[];
  charges: ChargeForm;
  notes: string;
  tax_received: boolean;
  tax_received_date: string;
  tax_invoice_no: string;
};

/** AP(매입 청구) 편집기 — ArAddForm 의 매입측 대응. 선택된 벤더 P/O 1건에 대한 대금청구서/
 *  거래명세서 금액을 확정 입력하고(품목은 P/O 자동 로드), 10단계에서 전자세금계산서 수취를 기록. */
function ApAddForm({
  row,
  orderId,
  rfqId,
  stage,
  extra = false,
  onCreated,
  onChanged,
}: {
  row: ApByOrderRow;
  orderId: number;
  /** 이 딜의 프로젝트 — 공급사 견적을 그 프로젝트 것으로 불러온다. */
  rfqId: number;
  stage: StageTab;
  /** 추가 매입(벤더 P/O 없이 받은 청구) — 공급사를 직접 고르고 kind="extra" 로 저장한다. */
  extra?: boolean;
  onCreated?: () => void;
  onChanged: () => void;
}) {
  const ap = row.ap;
  const editing = !!ap;
  const canEdit = can("ar", "create") || can("ar", "edit");
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다.
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEdit);
  const poItems = useMemo(() => withPctDiscount(workItemsToTax(row.items), row.discount_pct), [row.items, row.discount_pct]);
  // 추가 매입은 벤더 P/O 가 없어 공급사를 잡아 줄 것이 없다 — 직접 고른다.
  const isExtraRow = extra || (row.ap?.kind ?? (row.po_id ? "main" : "extra")) === "extra";
  const [vendorId, setVendorId] = useState<number | "">(row.vendor_id ?? "");
  const { data: workOpts } = useCachedData("ar:workoptions", fetchPoWorkOptions);
  // 이 딜에 들어온 공급사 견적 — 추가비용 견적도 3단계에 함께 서 있다. 그 품목을 그대로
  // 끌어오면 같은 값을 두 번 적지 않는다(AR 쪽 "Load quote…" 와 같은 뜻).
  //
  // 추가 매입뿐 아니라 본 매입에서도 쓴다. 발주서와 공급사 청구서의 품목이 늘 같지는
  // 않아서(수량이 갈리거나 항목이 붙는다) "Load P/O" 만으로는 모자랄 때가 있다.
  //
  // rfqId 는 위에서 내려받는다 — 예전에는 po-work-options 의 오더 목록을 뒤져 되짚었는데,
  // 그 목록에 이 오더가 없으면 아무 말 없이 견적이 하나도 없는 것처럼 보였다.
  const { data: vqData } = useCachedData(
    rfqId ? `rfq:vendor-quotes:${rfqId}` : "rfq:vendor-quotes:none",
    () => (rfqId ? fetchRfqVendorQuotes(rfqId) : Promise.resolve({ vendor_quotes: [] })),
  );
  const dealVendorQuotes = vqData?.vendor_quotes ?? [];
  // 견적 총액 — 매입 견적에는 금액 칸이 없어 수량×단가로 낸다(vendorQuoteItemsToTax 와
  // 같은 규칙). AR 의 "Load quote…" 가 "번호 · USD 880" 으로 적는 것과 같은 자리다 —
  // 어느 견적인지 번호만으로는 안 잡히고, 금액이 있어야 고르기 전에 짚인다.
  const vendorQuoteTotal = (q: { items?: VendorQuoteItem[]; terms?: { discount_pct?: number } }) =>
    withPctDiscount(vendorQuoteItemsToTax(q.items), q.terms?.discount_pct).reduce((n, it) => n + num(it.amount), 0);
  // 견적 하나를 고르면 그 견적이 아는 것은 전부 앉힌다 — 품목만 옮기고 공급사와 번호를
  // 손으로 다시 적게 하면, 정작 그 견적에 적혀 있는 것을 두 번 치는 일이 된다.
  const loadVendorQuote = (qid: number) => {
    const q = dealVendorQuotes.find((x) => x.id === qid);
    if (!q) return;
    // 3단계에서 협의해 적어 둔 총액 할인은 마이너스 DISCOUNT 줄로 함께 온다.
    setItems(withPctDiscount(vendorQuoteItemsToTax(q.items), q.terms?.discount_pct));
    // 공급사는 견적에 딸린 사실이라 고를 때마다 따라간다.
    if (q.vendor_id) setVendorId(q.vendor_id);
    setForm((f) => ({
      ...f,
      currency: q.currency || f.currency,
      // 청구서 번호는 견적번호와 다를 수 있다(공급사가 따로 끊는다) — 비어 있을 때만
      // 견적번호를 넣어 둔다. 이미 적어 둔 번호를 덮어쓰지 않는다.
      bill_no: f.bill_no || (q.vendor_quote_no && q.vendor_quote_no !== "—" ? q.vendor_quote_no : ""),
      // 청구일은 건드리지 않는다 — 기본값(오늘)로 두고, 공급사 청구서에 적힌 날이
      // 다르면 사람이 고친다. 견적 수신일이 곧 청구일은 아니라 넘겨짚지 않는다.
    }));
    sel.clear();
  };
  const [form, setForm] = useState<ApForm>(() =>
    ap
      ? {
          bill_no: ap.bill_no,
          bill_date: ap.bill_date || today(),
          currency: ap.currency,
          vat_rate: ap.vat_rate,
          due_date: ap.due_date || today(),
          paid_amount: ap.paid_amount,
          paid_date: ap.paid_date || "",
          // 저장된 청구 품목이 기본. 비어 있으면(금액만 먼저 잡아둔 건 등) 벤더 P/O 품목으로
          // 채운다 — 빈 표를 보여주고 Load P/O 를 누르게 하는 것보다 낫다. 제외 표식도 따라온다.
          items: (ap.items?.length ? ap.items : poItems).map((it) => ({ ...it })),
          charges: chargesToForm(ap.charges),
          notes: ap.notes,
          tax_received: ap.tax_received,
          tax_received_date: ap.tax_received_date || today(),
          tax_invoice_no: ap.tax_invoice_no,
        }
      : {
          bill_no: "",
          bill_date: today(),
          currency: row.currency || "KRW",
          vat_rate: 0.1,
          due_date: today(),
          paid_amount: 0,
          paid_date: "",
          items: poItems.map((it) => ({ ...it })),
          charges: { ...emptyCharges },
          notes: "",
          tax_received: false,
          tax_received_date: today(),
          tax_invoice_no: "",
        }
  );
  const [busy, setBusy] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [err, setErr] = useState("");
  const sel = useRowSelection(form.items.length);

  // 입금 계좌 — 거래선 회사 단위 값(명부)이라 열 때 그 값을 보이고, 바뀌었을 때만 저장한다.
  const [bankInit, setBankInit] = useState<BankAccount>(() => ({ ...emptyBank, ...(row.vendor_bank ?? {}) }));
  const [bank, setBank] = useState<BankAccount>(bankInit);
  const [bankFromBill, setBankFromBill] = useState(false);
  // 거래명세서에서 읽어 온 결과 — 찍힌 합계를 폼 합계와 맞대어 보이는 데 쓴다.
  const [printed, setPrinted] = useState<{ supply: number | null; total: number | null } | null>(null);
  const [readNote, setReadNote] = useState("");
  const [showCompare, setShowCompare] = useState(false);
  const vendorName = isExtraRow
    ? (workOpts?.vendors ?? []).find((v) => v.id === vendorId)?.name ?? ""
    : row.vendor;

  // 대조 기준 — 벤더 P/O 가 먼저, 그 다음 이 공급사의 견적(공급사를 모르면 딜의 견적 전부).
  const compareBases = useMemo<CompareBase[]>(() => {
    const out: CompareBase[] = [];
    if (poItems.length) out.push({ key: "po", label: `Vendor P/O ${row.po_no || ""}`.trim(), currency: row.currency || "KRW", items: poItems });
    const vid = isExtraRow ? vendorId : row.vendor_id;
    const qs = vid ? dealVendorQuotes.filter((q) => q.vendor_id === vid) : dealVendorQuotes;
    for (const q of qs.length ? qs : dealVendorQuotes) {
      out.push({
        key: `q${q.id}`,
        label: `Quote ${q.vendor_quote_no || q.id} · ${q.vendor}`,
        currency: q.currency || "KRW",
        items: vendorQuoteItemsToTax(q.items),
      });
    }
    return out;
  }, [poItems, row.po_no, row.currency, row.vendor_id, isExtraRow, vendorId, dealVendorQuotes]);

  /** 거래명세서 읽기 결과를 폼에 앉힌다 — 읽어 낸 칸만 덮고, 못 읽은 칸은 적어 둔 값 그대로. */
  function applyBill(b: VendorBillOcr, opts: { bankOnly?: boolean } = {}) {
    const gotBank = !!(b.bank && (b.bank.bank_account || b.bank.bank_name));
    // 금액이 하나도 없는 문서(통장사본·계좌확인서)는 계좌만 받는다 — 명세서에서 먼저 읽어 둔
    // 번호·통화·품목·합계 대조를 빈 값으로 덮지 않게. 계좌 칸의 버튼은 늘 계좌만 받는다.
    const hasAmounts = b.items.length > 0 || b.supply_amount != null || b.total_amount != null;
    if (opts.bankOnly || !hasAmounts) {
      if (gotBank) {
        setBank({ ...emptyBank, ...b.bank });
        setBankFromBill(true);
        setReadNote("Read the bank account only — the bill fields were left as they were. Review, then press Save.");
      } else {
        setReadNote("No bank account found in that file.");
      }
      return;
    }
    const supply = b.supply_amount;
    const vatAmt = b.vat_amount;
    const chargeStr = (v: number | null, cur: string) => (v != null && v > 0 ? String(v) : cur);
    const others = (b.other_charges || []).filter((c) => c.amount > 0);
    const otherSum = Math.round(others.reduce((t, c) => t + c.amount, 0) * 100) / 100;
    const otherLabel = others.map((c) => c.label).filter(Boolean).join(", ");
    const chargeSum = (b.freight || 0) + (b.packing || 0) + (b.insurance || 0) + otherSum;
    let vatRate: number | null = null;
    if (supply && supply > 0 && vatAmt != null) {
      const r = vatAmt / supply;
      vatRate = vatAmt === 0 ? 0 : Math.abs(r - 0.1) < 0.005 ? 0.1 : Math.round(r * 1000) / 1000;
    } else if (supply && supply > 0 && b.total_amount != null) {
      // 세액 줄이 없고 합계 = 공급가액(+부대비용)이면 부가세 없는 청구(영세율·면세)다.
      const t = b.total_amount;
      if (Math.abs(t - supply) <= 1 || Math.abs(t - supply - chargeSum) <= 1) vatRate = 0;
    }
    setForm((f) => ({
      ...f,
      bill_no: b.bill_no || f.bill_no,
      bill_date: b.bill_date || f.bill_date,
      due_date: b.due_date || f.due_date,
      currency: b.currency || f.currency,
      vat_rate: vatRate ?? f.vat_rate,
      items: b.items.length
        ? b.items.map((it) => ({
            description: it.description,
            part_no: it.part_no,
            qty: it.qty,
            unit_price: it.unit_price,
            amount: Math.round(it.qty * it.unit_price * 100) / 100,
          }))
        : f.items,
      charges: {
        freight: chargeStr(b.freight, f.charges.freight),
        packing: chargeStr(b.packing, f.charges.packing),
        insurance: chargeStr(b.insurance, f.charges.insurance),
        // 셋에 들지 않는 비용은 합쳐 한 줄로 — 이름은 명세서에 찍힌 그대로 잇는다.
        ...(otherSum > 0
          ? { other: String(otherSum), other_label: otherLabel }
          : { other: f.charges.other, other_label: f.charges.other_label }),
      },
      notes: f.notes || b.notes || "",
    }));
    sel.clear();
    if (gotBank) {
      setBank({ ...emptyBank, ...b.bank });
      setBankFromBill(true);
    }
    // 추가 매입은 공급사를 직접 고른다 — 명세서의 공급자 이름이 명부에 있으면 잡아 준다.
    const key = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();
    // 회사 이름 비교 — 법인 꼬리표·구두점은 떼고 본다("TECHLOG CO., LTD." = "TECHLOG").
    const corp = (v: string) =>
      v.toLowerCase()
        .replace(/\(주\)|㈜|주식회사|\b(co|corp|corporation|ltd|limited|inc|llc|pte|gmbh|company)\b/g, " ")
        .replace(/[^0-9a-z가-힣]+/g, "");
    const sameCorp = (a: string, b2: string) => {
      const x = corp(a), y = corp(b2);
      return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
    };
    if (isExtraRow && vendorId === "" && b.supplier) {
      const hit = (workOpts?.vendors ?? []).find((v) => key(v.name) === key(b.supplier))
        ?? (workOpts?.vendors ?? []).find((v) => sameCorp(v.name, b.supplier));
      if (hit) setVendorId(hit.id);
    }
    setPrinted({ supply: b.supply_amount, total: b.total_amount });
    setShowCompare(compareBases.length > 0);
    const notes: string[] = [`Read ${b.items.length} line${b.items.length === 1 ? "" : "s"}`];
    if (b.supplier && vendorName && !sameCorp(b.supplier, vendorName)) {
      notes.push(`supplier on the bill is “${b.supplier}”, not ${vendorName} — check it is the right bill`);
    }
    if (b.po_ref && row.po_no && !b.po_ref.replace(/\s/g, "").includes(row.po_no.replace(/\s/g, ""))) {
      notes.push(`bill refers to P/O ${b.po_ref}`);
    }
    if (vatRate === 0 && !vatAmt) notes.push("no VAT on the bill — VAT set to 0%");
    if (!gotBank) notes.push("no bank account on the bill — read the bank copy from the Payment account section if you have one");
    if (b.truncated) notes.push("the bill was long and may be cut off — check the last lines");
    setReadNote(notes.join(" · ") + ". Review, then press Save.");
  }

  // 합계 = 품목 소계 + 부대비용(Freight/Packing/Insurance) + VAT.
  // 소계는 "문서에서 제외"한 행을 뺀 값 — AR 청구서와 같은 규칙.
  const subtotal = taxSubtotal(form.items);
  const seqNos = includedSeqNos(form.items);
  const extras = chargesTotal(form.charges);
  const vat = (subtotal + extras) * num(form.vat_rate);
  const total = Math.round(subtotal + extras + vat);
  const setCharge = (key: keyof ChargeForm, v: string) =>
    setForm((f) => ({ ...f, charges: { ...f.charges, [key]: v } }));

  // 지급 상태 — 저장된 status 가 아니라 지금 입력된 청구 총액·지급액에서 매번 계산한다
  // (금액을 고치면 배지도 같이 따라와야 한다. 미수 목록도 같은 방식).
  const outstanding = Math.round(total - num(form.paid_amount));
  const payState = num(form.paid_amount) <= 0 ? "unpaid" : outstanding > 0 ? "partial" : "paid";
  const payInFull = () => setForm((f) => ({ ...f, paid_amount: total, paid_date: f.paid_date || today() }));
  const clearPayment = () => setForm((f) => ({ ...f, paid_amount: 0, paid_date: "" }));

  function setItem(i: number, key: keyof TaxInvoiceItem, value: string) {
    setForm((f) => {
      const items = f.items.map((it, idx) => {
        if (idx !== i) return it;
        const numeric = key === "qty" || key === "unit_price";
        const next = { ...it, [key]: numeric ? parseAmountInput(value) ?? 0 : value };
        if (numeric) next.amount = num(next.qty) * num(next.unit_price);
        return next;
      });
      return { ...f, items };
    });
  }
  const addItem = () => setForm((f) => ({ ...f, items: [...f.items, { ...emptyTaxItem }] }));
  const setItems = (items: TaxInvoiceItem[]) => setForm((f) => ({ ...f, items }));
  const loadPo = () => { setItems(poItems.map((it) => ({ ...it }))); sel.clear(); };

  async function save() {
    if (!(form.due_date || "").trim()) { setErr("Enter a due date."); return; }
    if (num(form.paid_amount) > 0 && !(form.paid_date || "").trim()) {
      setErr("Enter the date the payment was made."); return;
    }
    setBusy(true); setErr("");
    try {
      const isExtra = extra || (ap?.kind ?? (row.po_id ? "main" : "extra")) === "extra";
      const body = {
        po_id: row.po_id,
        kind: (isExtra ? "extra" : "main") as "main" | "extra",
        order_id: orderId,
        vendor_id: isExtra ? (vendorId === "" ? null : vendorId) : row.vendor_id,
        bill_no: form.bill_no,
        bill_date: form.bill_date,
        invoice_amount: total,
        paid_amount: form.paid_amount,
        // 지급액이 0 이면 지급일도 비운다 — 안 낸 건에 날짜만 남으면 Finance 실적이
        // 있지도 않은 출금을 그 달에 잡는다(서버도 같은 규칙으로 한 번 더 막는다).
        paid_date: form.paid_amount > 0 ? form.paid_date : "",
        currency: form.currency,
        vat_rate: form.vat_rate,
        due_date: form.due_date,
        items: form.items,
        charges: chargesToSave(form.charges),
        notes: form.notes,
        tax_received: form.tax_received,
        tax_received_date: form.tax_received ? form.tax_received_date : "",
        tax_invoice_no: form.tax_invoice_no,
      };
      if (ap) await updateApRecord(ap.id, body);
      else {
        await createApRecord(body);
        onCreated?.();
      }
      // 계좌는 거래선 회사의 값 — 바뀐 경우에만 명부에 적는다(같은 이름의 담당자 줄 전부).
      if (vendorName && !sameBank(bank, bankInit)) {
        await saveVendorBank(vendorName, {
          bank_name: bank.bank_name.trim(),
          bank_account: bank.bank_account.trim(),
          bank_holder: bank.bank_holder.trim(),
          swift: bank.swift.trim(),
        });
        setBankInit(bank);
        setBankFromBill(false);
      }
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function removeRecord() {
    if (!ap) return;
    if (!confirm("Delete this vendor bill (AP record)?")) return;
    setDelBusy(true); setErr("");
    try {
      await deleteApRecord(ap.id);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDelBusy(false);
    }
  }

  const itemCols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "description", label: "Description", phone: true },
    { key: "part_no", label: "Part No." },
    { key: "qty", label: "Qty", className: "num", phone: true },
    { key: "unit_price", label: "Unit Price", className: "num", phone: true },
    { key: "amount", label: "Amount", className: "num", phone: true },
  ];
  const grid = useItemGrid("ap-bill-items", itemCols);

  return (
    <fieldset {...fieldsetProps} style={{ border: 0, padding: 0, margin: 0 }}>
      {/* 아직 저장 안 된 청구서 — 칸은 발주서에서 채운 초안이라 읽기 모드에선 저장된 청구서와
          똑같아 보였다(P-051: 화면엔 청구서가 있는데 지급대장·캘린더엔 없었다). */}
      {!ap && !extra ? (
        <div className="ap-draft-note" role="status">
          <b>Not saved yet</b> — this bill is a draft filled from the vendor P/O. It won&apos;t show in
          Finance (Outflow · Calendar) or count toward stage 9 until you{" "}
          {readMode ? <>switch to <b>Edit</b> and </> : null}press <b>Save</b>.
        </div>
      ) : null}
      {canWriteNow ? <VendorBillReadButton onRead={applyBill} /> : null}
      {readNote ? <div className="vbill-note" role="status">{readNote}</div> : null}
      <div className="form-grid">
        {isExtraRow ? (
          <label className="form-field">
            <span>Vendor *</span>
            <VendorSelect
              value={vendorId}
              options={(workOpts?.vendors ?? []).map((v) => ({ id: v.id, name: v.name }))}
              onChange={setVendorId}
            />
          </label>
        ) : null}
        <Field label="Bill No. (vendor)" value={form.bill_no} onChange={(v) => setForm({ ...form, bill_no: v })} />
        <Field label="Bill date" value={form.bill_date} onChange={(v) => setForm({ ...form, bill_date: v })} type="date" />
        <label className="form-field">
          <span>Currency</span>
          <CurrencyToggle value={form.currency || "KRW"} onChange={(v) => setForm({ ...form, currency: v })} />
        </label>
        <Field label="VAT %" value={String(Math.round(form.vat_rate * 100))} onChange={(v) => setForm({ ...form, vat_rate: (Number(v) || 0) / 100 })} type="number" />
        {/* 지급액·지급일은 아래 Payment 블록으로 옮겼다 — 청구서 내용(무엇을 얼마에 샀나)과
            지급 사실(언제 얼마를 냈나)은 다른 일이라 섞이면 어느 쪽도 눈에 안 들어온다. */}
        <Field label="Due date" value={form.due_date} onChange={(v) => setForm({ ...form, due_date: v })} type="date" />
      </div>

      <div className="tax-items">
        <div className="items-head">
          <div className="form-section-title" style={{ margin: 0 }}>Item list</div>
          <ExcludedCountNote items={form.items} />
          <div className="items-head-actions">
            <button type="button" className="btn sm" onClick={loadPo} disabled={poItems.length === 0}>Load P/O</button>
            <button
              type="button"
              className={`btn sm${showCompare ? " on" : ""}`}
              onClick={() => setShowCompare((v) => !v)}
              disabled={!compareBases.length}
              title={compareBases.length ? "Check the bill lines against the vendor P/O or a vendor quote" : "No vendor P/O or vendor quote to compare with"}
            >
              {showCompare ? "Hide compare" : "Compare P/O·quote"}
            </button>
            {/* 청구 품목은 3단계에 받아 둔 공급사 견적에 그대로 있을 때가 많다 —
                추가 매입은 P/O 자체가 없고, 본 매입도 발주서와 청구서가 어긋날 수 있다.
                견적이 하나도 없어도 칸은 남기고 그렇게 적는다 — 칸째로 사라지면
                "왜 안 보이지"가 되고, 그 답을 화면 어디에서도 찾을 수 없다. */}
            <select
              className="ar-load-quote"
              value=""
              disabled={!dealVendorQuotes.length}
              onChange={(e) => { if (e.target.value) loadVendorQuote(Number(e.target.value)); }}
              title={dealVendorQuotes.length
                ? "Copy the item lines from a vendor quote received on this deal"
                : "No vendor quote has been received on this deal yet (stage 3)"}
            >
              <option value="">
                {dealVendorQuotes.length ? "Load vendor quote…" : "No vendor quote yet"}
              </option>
              {dealVendorQuotes.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.vendor_quote_no || `Quote ${q.id}`} · {q.vendor} ·{" "}
                  {q.currency || "KRW"} {Math.round(vendorQuoteTotal(q)).toLocaleString()}
                </option>
              ))}
            </select>
            <ItemColsButton grid={grid} />
            <ExcludeSelectedButton items={form.items} sel={sel} onChange={setItems} />
            <MoveRowsButtons items={form.items} sel={sel} onChange={setItems} />
            <DeleteSelectedButton sel={sel} onDelete={() => deleteSelectedRows(form.items, sel, setItems)} />
            <button type="button" className="btn sm items-head-add" onClick={addItem}>+ Add</button>
          </div>
        </div>
        <div className="table-wrap item-box">
          <ItemGridStyle grid={grid} spans={grandFootSegments(grid).map((s) => s.keys)} />
          <table className={`mini wide lead-tools doc-charge-foot ${grid.tableClass}`}>
            <thead>
              <tr>
                <ItemSelectHeaderCell count={form.items.length} sel={sel} />
                <th className="seq">No.</th>
                <ItemTh grid={grid} k="description">Description</ItemTh>
                <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
                <ItemTh grid={grid} k="qty" className="num">Qty</ItemTh>
                <ItemTh grid={grid} k="unit_price" className="num">Unit Price</ItemTh>
                <ItemTh grid={grid} k="amount" className="num">Amount</ItemTh>
              </tr>
            </thead>
            <tbody>
              {form.items.length === 0 ? (
                <tr><td colSpan={7} className="tax-items-empty">No items — “+ Add” or “Load P/O”.</td></tr>
              ) : form.items.map((it, i) => (
                <tr key={i} className={itemRowClass(i, isRowExcluded(it))}>
                  <ItemSelectCell index={i} sel={sel} />
                  <td className="seq" title={isRowExcluded(it) ? "Excluded from this bill" : undefined}>
                    {seqNos[i] ?? "—"}
                  </td>
                  <td><textarea className="desc" rows={1} value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} /></td>
                  <td><textarea className="wrapcell" rows={1} value={it.part_no} onChange={(e) => setItem(i, "part_no", e.target.value)} /></td>
                  <td><AmountInput className="num" inputMode="decimal" value={it.qty} onChange={(e) => setItem(i, "qty", e.target.value)} /></td>
                  <td><AmountInput className="num" inputMode="decimal" value={it.unit_price} onChange={(e) => setItem(i, "unit_price", e.target.value)} /></td>
                  <td className="num">{it.amount.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            {/* Freight/Packing/Insurance 는 입력칸(부대비용) — 소계에 더해 VAT 를 매긴다. */}
            <tfoot>
              <tr className="foot-strong">
                <td /><td /><td /><td /><td />
                <td className="total-label">Subtotal</td>
                <td className="num total-value">{subtotal.toLocaleString()}</td>
              </tr>
              {CHARGE_KEYS.map(({ key, label }) => (
                <tr key={key}>
                  <td /><td /><td /><td /><td />
                  <td className="total-label">{label}</td>
                  <td className="num total-value">
                    <AmountInput
                      className="foot-charge-input"
                      value={form.charges[key]}
                      onChange={(e) => setCharge(key, String(parseAmountInput(e.target.value) ?? ""))}
                    />
                  </td>
                </tr>
              ))}
              {/* 기타 비용 — 셋에 들지 않는 청구(검사비·핸들링·서류비 등). 이름은 직접 적는다. */}
              <tr>
                <td /><td /><td /><td /><td />
                <td className="total-label">
                  <input
                    className="foot-charge-label"
                    placeholder="Other charge"
                    value={form.charges.other_label || ""}
                    onChange={(e) => setForm((f) => ({ ...f, charges: { ...f.charges, other_label: e.target.value } }))}
                  />
                </td>
                <td className="num total-value">
                  <AmountInput
                    className="foot-charge-input"
                    value={form.charges.other || ""}
                    onChange={(e) => setCharge("other", String(parseAmountInput(e.target.value) ?? ""))}
                  />
                </td>
              </tr>
              <tr>
                <td /><td /><td /><td /><td />
                <td className="total-label">VAT ({Math.round(form.vat_rate * 100)}%)</td>
                <td className="num total-value">{Math.round(vat).toLocaleString()}</td>
              </tr>
              <tr className="foot-grand">
                {/* 최종 합계 — 라벨 칸을 1열~Unit Price 까지 한 셀로 합친다(숨긴 컬럼은 빼고 센다). */}
                {grandFootSegments(grid).map((s) => (
                  <td
                    key={s.role}
                    className={`ig-foot${s.role === "label" ? " total-label" : s.role === "value" ? " num total-value" : ""}`}
                    colSpan={s.keys.length}
                    {...igSpan(s.keys)}
                  >
                    {s.role === "label" ? "Total" : s.role === "value" ? total.toLocaleString() : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {showCompare ? (
        <BillCompare
          items={form.items}
          bases={compareBases}
          billCurrency={form.currency}
          printed={printed ? {
            ...printed,
            computedItems: subtotal,
            computedSupply: subtotal + extras,
            computedTotal: total,
          } : null}
        />
      ) : null}

      <VendorBankFields
        value={bank}
        onChange={setBank}
        vendorName={vendorName}
        fromBill={bankFromBill}
        reader={canWriteNow ? (
          <VendorBillReadButton compact label="📄 Read bank copy" onRead={(b) => applyBill(b, { bankOnly: true })} />
        ) : null}
      />

      {/* 벤더 전자세금계산서 수취 — 9단계. 확인·기록은 하되 선택사항이다(2026-11-18): 받지
          않아도 9단계 매입측은 청구서(거래명세서) 수취로 끝난다. */}
      {stage === 9 ? (
        <div className="ar-milestone">
          <div className="form-section-title">
            e-Tax invoice received (from vendor) <span className="vcon-sub">— optional</span>
          </div>
          <div className="milestone-row" style={{ marginBottom: 10 }}>
            <span className={`ar-badge${form.tax_received ? "" : " muted"}`}>
              {form.tax_received ? `Received (${form.tax_received_date || "done"})` : "Not received"}
            </span>
            <span className="hint-inline">Optional — stage 9 completes on the vendor bill alone.</span>
          </div>
          <label className="check-chip" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={form.tax_received} onChange={(e) => setForm({ ...form, tax_received: e.target.checked })} /> e-Tax invoice received
          </label>
          {form.tax_received ? (
            <div className="form-grid" style={{ marginTop: 8 }}>
              <Field label="Received date" value={form.tax_received_date} onChange={(v) => setForm({ ...form, tax_received_date: v })} type="date" />
              <Field label="e-Tax invoice No. (approval)" value={form.tax_invoice_no} onChange={(v) => setForm({ ...form, tax_invoice_no: v })} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 지급 확인 — 10단계(Payment Completed) 전용. 9단계는 청구서·전자세금계산서를
          받는 자리라 각자 제 일만 한다. */}
      {stage === 10 ? (
        <div className="ar-milestone">
          <div className="form-section-title">Payment (to vendor)</div>
          <div className="milestone-row">
            <span className={`ar-badge${payState === "paid" ? "" : " overdue"}`}>
              {payState === "paid"
                ? `Paid${form.paid_date ? ` (${form.paid_date})` : ""}`
                : payState === "partial"
                  ? `Partly paid — ${outstanding.toLocaleString()} left`
                  : "Unpaid"}
            </span>
            {payState === "unpaid" ? (
              <button type="button" className="btn sm" onClick={payInFull}>
                Pay in full ({total.toLocaleString()})
              </button>
            ) : (
              <button type="button" className="btn sm" onClick={clearPayment}>Undo payment</button>
            )}
          </div>
          <div className="form-grid">
            <MoneyField label="Paid amount" value={form.paid_amount} onChange={(v) => setForm({ ...form, paid_amount: parseAmountInput(v) ?? 0 })} />
            <Field label="Paid date" value={form.paid_date} onChange={(v) => setForm({ ...form, paid_date: v })} type="date" />
          </div>
          <p className="hint-inline" style={{ display: "block", marginTop: 8 }}>
            The paid date is the day the money actually left, which may differ from the due date — Finance uses it to place this bill in the right month (Overview “Cash actually moved”, Cash Flow). Press Save to apply.
          </p>
        </div>
      ) : null}

      <label className="form-field ar-remarks" style={{ marginTop: 10 }}>
        <span>Notes</span>
        <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </label>

      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left" />
        <div className="doc-actions-center">
          {err ? <span className="action-err">{err}</span> : null}
          {!canEdit && !readMode ? <span className="hint-inline">{editBlockReason("ar", 0)}</span> : null}
        </div>
        <div className="doc-actions-right">
          {editing && !readMode ? (
            <button className="btn danger" disabled={busy || delBusy} onClick={removeRecord}>
              {delBusy ? "Deleting…" : "Delete"}
            </button>
          ) : null}
          {canWriteNow ? (
            <button className="btn primary" disabled={busy} onClick={save}>
              {busy ? "Working…" : "Save"}
            </button>
          ) : null}
        </div>
      </div>
    </fieldset>
  );
}

/** 매입(AP)측 잔여 안내 — 이 단계를 막고 있는 벤더 P/O 건수를 한 줄로 알려 준다.
 *  9·10 단계는 고객측(AR)과 벤더측(AP)이 모두 끝나야 완료로 계산된다. 9단계의 벤더측은
 *  청구서 수취와 전자세금계산서 수취 둘이라, 덜 끝난 쪽 건수로 센다. */
function ApGate({ row, stage }: { row: ArRow; stage: StageTab }) {
  const total = row.ap_total ?? 0;
  if (!total) return null;   // 벤더 P/O 가 없는 딜은 매입측이 없다.
  const done = stage === 9 ? row.ap_billed ?? 0 : row.ap_paid;
  const label = stage === 9
    ? `vendor bill received (tax invoices ${row.ap_tax ?? 0}/${total}, optional)`
    : "vendor paid";
  if ((done ?? 0) >= total) {
    return <span className="hint-inline ap-gate ok" style={{ marginLeft: 10 }}>Vendor side (AP) complete — {total}/{total} {label}</span>;
  }
  return (
    <span className="hint-inline ap-gate wait" style={{ marginLeft: 10 }}>
      Waiting on Payable · Vendor (AP) — {done ?? 0}/{total} {label}. This stage completes when both AR and AP are done.
    </span>
  );
}

/** 9·10단계 완료 바 — 대금청구서 편집(ArAddForm) 아래에 붙는 발행/수금 완료 액션.
 *  9 = 고객 전자세금계산서 발행(옛 10단계), 10 = 수금 완료(옛 11단계). 청구서 필드는
 *  위 ArAddForm 에서 편집하므로, 여기서는 발행일/수금액 등 마일스톤만 다룬다. */
function MilestoneBar({ row, stage, onChanged }: { row: ArRow; stage: StageTab; onChanged: () => void }) {
  const canEditThis = can("ar", "edit") && canEditDeal(row.assignee_id);
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(canEditThis);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = stage === 9 ? row.tax_issued : row.paid_done;
  // 10단계는 딜 단위(paid_done)로 끝나지만 수금은 청구서마다다 — 딜이 끝난 뒤 따로 받는
  // 추가 청구서(운임 등)는 딜이 "Paid" 여도 이 청구서는 아직 못 받았을 수 있다. 배지와
  // 단추는 이 청구서 기준으로 말한다.
  const invoiceOpen = stage === 10 && row.outstanding > 0.005;
  const invoiceSettled = stage === 10 && !invoiceOpen && row.paid_amount > 0;
  // PI 로 갈음한 발행 — 되돌릴 수동 완료 기록이 없으므로 Undo 를 내밀면 안 된다
  // (눌러도 아무 변화가 없다). 대신 "무엇이 대신했는지" 를 적어 준다.
  const byPi = stage === 9 && !!row.tax_covered_by_pi;
  // 해외 고객(수출) — 세금계산서를 끊지 않는다. PI 와 같이 되돌릴 수동 기록이 없다.
  const notRequired = stage === 9 && !!row.tax_not_required;
  // 발행 일시 칸의 초기값. PI 로 갈음한 건은 PI 발행일이 곧 세금계산서 발행일은 아니므로
  // 그 날짜를 넣지 않는다 — 이 칸은 "전자세금계산서도 따로 끊었을 때만" 채우는 자리다.
  const [issuedAt, setIssuedAt] = useState(
    (byPi ? "" : localDateTime(row.tax_issued_date)) || nowLocal()
  );
  // 수금 칸은 '이 청구서로 지금까지 받은 총액'이다(누적 입력이 아니다). 이미 기록된 금액이
  // 있으면 그 값을, 없으면 잔액을 채워 둔다 — 완료 버튼을 다시 눌러도 같은 총액을 다시
  // 저장할 뿐이라 수금이 겹쳐 쌓이지 않고, 잘못 들어간 금액도 여기서 고쳐 저장하면 된다.
  const [amount, setAmount] = useState(
    row.paid_amount > 0 ? String(row.paid_amount) : row.outstanding > 0 ? String(row.outstanding) : ""
  );
  const [payDue, setPayDue] = useState(row.due_date || today());
  // 아직 한 푼도 안 받은 청구서면 입금일은 오늘부터 — 딜 10단계 완료일(다른 청구서로
  // 끝난 날)을 채우면 그 날짜로 수금이 기록된다.
  const [paidAt, setPaidAt] = useState(
    (row.paid_amount > 0 ? localDateTime(row.ar_paid_date || row.paid_date) : "") || nowLocal()
  );
  // 외화 입금은 은행이 수취수수료를 떼고 넣어 준다 — 통장에 찍힌 그대로 적으면 늘 몇
  // 달러가 모자라 부분수금이 되고, 그러면 완납일이 안 남아 수수료를 계산할 날짜조차
  // 없어진다. 그 수수료만큼은 못 받은 돈이 아니라 이미 나간 비용으로 본다.
  const foreign = (row.currency || "USD").toUpperCase() !== "KRW";
  // 다른 딜의 청구서에 얹어 받은 돈은 그 입금에서 수수료가 이미 한 번 떼였다 — 기본으로 끈다.
  const [bankFee, setBankFee] = useState(!row.carry_next);
  // 입금일 그날의 고시로 미리 계산해 보여 준다 — 저장하기 전에 얼마가 얹히는지 알도록.
  const payDay = (paidAt || "").slice(0, 10) || today();
  const [feeQuote, setFeeQuote] = useState<{ fee: number; rate: number; date: string } | null>(null);
  useEffect(() => {
    if (!foreign || stage !== 10) { setFeeQuote(null); return; }
    let alive = true;
    fetchFxRate(payDay, row.currency || "USD")
      .then((q) => {
        const rate = q.rate / (q.unit || 1);
        if (alive && rate) {
          setFeeQuote({ fee: Math.round((10000 / rate) * 100) / 100, rate, date: q.date_used });
        }
      })
      .catch(() => { if (alive) setFeeQuote(null); });
    return () => { alive = false; };
  }, [foreign, stage, payDay, row.currency]);

  async function complete(flag: boolean) {
    setBusy(true);
    setErr(null);
    try {
      if (stage === 10 && flag) {
        // 빈 칸 = 금액은 건드리지 않고 완료만 표시. 0 을 넣으면 기록된 수금을 취소한다.
        const text = amount.trim();
        // 입금일은 '적은 날'이 아니라 '들어온 날' — 수수료 환율의 기준일이라 반드시 넘긴다.
        if (text !== "") await recordArPayment(row.id, num(text), payDue, true, payDay, foreign && bankFee);
      }
      if (stage === 9) await setTaxIssued(row.order_id, flag, flag ? issuedAt : undefined);
      // 딜이 이미 끝났는데 추가 청구서 수금만 적는 경우 — 딜 완료일은 그대로 둔다.
      else if (!(flag && row.kind === "extra" && row.paid_done))
        await completeOrderStage(row.order_id, 10, flag, flag ? paidAt : undefined);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ar-milestone">
      <div className="form-section-title">
        {stage === 9 ? "Tax invoice issuance (to customer)" : "Payment"}
      </div>
      <div className="milestone-row" style={{ marginBottom: 10 }}>
        <span className={`ar-badge${(stage === 10 ? !invoiceOpen && done : done) ? "" : " overdue"}`}>
          {stage === 9
            ? (row.tax_issued
                ? (notRequired ? "Not required — overseas customer (export)"
                  : byPi ? `Covered by Proforma Invoice${row.tax_pi_no ? ` ${row.tax_pi_no}` : ""}` : `Issued (${row.tax_issued_date || "done"})`)
                : "Not issued")
            : invoiceOpen
              ? (row.paid_amount > 0 ? "Partly received" : "Not received")
              : invoiceSettled
                ? `Received (${(row.ar_paid_date || row.paid_date || "").slice(0, 10) || "done"})`
                : (row.paid_done ? `Paid (${row.paid_date || "done"})` : "Pending")}
        </span>
        {stage === 10 ? (
          <span className="hint-inline" style={{ marginLeft: 10 }}>
            Invoice {row.invoice_amount.toLocaleString()} · received {row.paid_amount.toLocaleString()} ·
            {/* 클레임 상계가 있으면 그만큼은 받을 돈이 아니다 — 잔액이 왜 줄었는지 여기서 밝힌다. */}
            {row.credit_amount ? ` credit ${row.credit_amount.toLocaleString()} · ` : " "}
            outstanding {row.outstanding.toLocaleString()} {row.currency}
          </span>
        ) : null}
        {/* 받은 금액이 청구액을 넘었다 = 같은 수금이 두 번 들어갔거나 금액을 잘못 넣은 것.
            아래 칸에 올바른 총액을 넣고 다시 저장하면 그 값으로 정정된다. */}
        {stage === 10 && row.outstanding < 0 ? (
          <span className="hint-inline ap-gate wait" style={{ marginLeft: 10 }}>
            Received more than invoiced — fix the total below and save again.
          </span>
        ) : null}
        {/* 이 단계는 매출(AR)·매입(AP)이 모두 끝나야 완료다 — 벤더측이 남았으면 여기서 알린다
            (AR 만 완료 처리하고 "왜 단계가 안 넘어가지?" 로 헤매지 않게). */}
        <ApGate row={row} stage={stage} />
      </div>
      <fieldset {...fieldsetProps}>
        <div className="form-grid">
          {stage === 9 ? (
            <Field label="Issued at" value={issuedAt} onChange={setIssuedAt} type="datetime-local" />
          ) : (
            <>
              <MoneyField label="Payment received (total)" value={amount} onChange={setAmount} />
              <Field label="Due date" value={payDue} onChange={setPayDue} type="date" />
              <Field label="Received on" value={paidAt} onChange={setPaidAt} type="datetime-local" />
            </>
          )}
        </div>
        {/* 외화 입금에만 뜬다 — 원화에는 수취수수료가 없다. 입금일을 바꾸면 그날 고시로
            다시 계산된다(칸 위의 'Paid at' 날짜가 곧 기준일이다). */}
        {stage === 10 && foreign ? (
          <label className="check-chip" style={{ display: "inline-flex", marginTop: 8, cursor: "pointer" }}>
            <input type="checkbox" checked={bankFee} onChange={(e) => setBankFee(e.target.checked)} />
            {" "}Bank deducted its receiving fee
            {feeQuote ? (
              <span className="hint-inline" style={{ marginLeft: 6 }}>
                ≈ {row.currency} {feeQuote.fee.toLocaleString()} (₩10,000 ÷ ₩{feeQuote.rate.toLocaleString()}
                {feeQuote.date ? ` · 매매기준율 ${feeQuote.date}` : " · fixed rate"})
              </span>
            ) : null}
          </label>
        ) : null}
        {stage === 10 && row.carry_next && invoiceOpen ? (
          <p className="hint-inline ap-gate wait" style={{ display: "block", margin: "6px 0 0" }}>
            This invoice was carried to the customer&apos;s next order. When that order&apos;s payment arrives, record
            the amount here with the date it arrived — the next order&apos;s invoice does not include it, so it is
            collected only on this invoice.
          </p>
        ) : null}
        {stage === 10 ? (
          <p className="hint-inline" style={{ display: "block", margin: "6px 0 0" }}>
            The amount is the total received against this invoice, not an addition — saving twice records it once.
            Leave it empty to just mark the stage complete, or enter 0 to undo a payment recorded by mistake.
            {foreign
              ? " Enter what actually landed in the account: the receiving fee is added back for the settlement check, so the invoice still closes, and the fee itself appears as a cost under Outflow → Other costs."
              : ""}
          </p>
        ) : null}
        {notRequired ? (
          <p className="hint-inline" style={{ display: "block", margin: "6px 0 0" }}>
            Export deals (overseas customer, zero-rated) need no domestic e-Tax invoice, so this step is skipped.
            Only fill this in if you issue one anyway.
          </p>
        ) : null}
        {byPi ? (
          <p className="hint-inline" style={{ display: "block", margin: "6px 0 0" }}>
            This deal is billed on a Proforma Invoice, so there is no domestic e-Tax invoice to issue — the stage
            counts as done from the PI date. Only fill this in if you issue an e-Tax invoice as well.
          </p>
        ) : null}
      </fieldset>
      <div className="form-actions stage-actions">
        {!canWriteNow ? (
          readMode ? null : <span className="hint-inline">{editBlockReason("ar", row.assignee_id)}</span>
        ) : (
          <>
            <button className="btn primary" disabled={busy} onClick={() => complete(true)}>
              {busy ? "Working…" : stage === 10 && invoiceOpen && done
                ? "Record payment"
                : done
                  ? (stage === 9 ? "Save issued date" : "Save payment")
                  : (stage === 9 ? "Complete tax invoice issuance" : "Complete payment")}
            </button>
            {done && !byPi && !notRequired ? (
              <button className="btn" disabled={busy} onClick={() => complete(false)}>
                {stage === 9 ? "Undo issuance" : "Undo completion"}
              </button>
            ) : null}
          </>
        )}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </div>
  );
}

/** 작업 품목(CI·PI·P/O 공용) → 세금계산서 청구 품목(설명·Part No.·수량·단가·금액). */
/** 공급사 견적 품목 → 청구 품목.
 *
 *  매입 쪽 견적은 칸 이름이 다르다. 단가는 unit_price 가 아니라 cost_price 이고, 금액
 *  칸은 아예 없다(수량×단가로 낸다). 이걸 모르고 매출 쪽 변환기를 그대로 쓰면 품목명과
 *  수량만 들어오고 단가·금액이 0 으로 앉는다 — 실제로 그랬다.
 *
 *  옵션 제목 행(row_kind="option")은 품목이 아니라 아래 품목들을 묶는 머리글이라 뺀다.
 *  금액이 없어 청구서에 넣으면 빈 줄이 된다.
 */
function vendorQuoteItemsToTax(items: VendorQuoteItem[] | undefined | null): TaxInvoiceItem[] {
  return (items ?? [])
    .filter((it) => (it.row_kind || "") !== "option")
    .map((it) => {
      const qty = num(it.qty);
      const unit_price = num(it.cost_price);
      return {
        description: it.description || "",
        part_no: it.part_no || "",
        qty,
        unit_price,
        amount: Math.round(qty * unit_price * 100) / 100,
      };
    });
}

function workItemsToTax(items: DocumentWorkItem[] | undefined | null): TaxInvoiceItem[] {
  // 다음 오더 때 받기로 얹은 줄(carry_ar_id)은 원래 딜의 받을 돈이다 — 이 딜 청구에서 뺀다.
  return (items ?? []).filter((it) => !it.carry_ar_id).map((it) => {
    const qty = num(it.qty);
    const unit_price = num(it.unit_price);
    return {
      description: it.description || "",
      part_no: it.part_no || "",
      qty,
      unit_price,
      amount: num(it.amount) || qty * unit_price,
      // 문서에서 제외(excluded)한 행도 표식째로 가져온다 — CI/PI 에서 뺀 품목이 청구서에서
      // 되살아나면 안 되고, 그렇다고 지워버리면 무엇을 뺐는지가 사라진다(표에서 Restore 가능).
      ...(it.excluded ? { excluded: true as const } : {}),
    };
  });
}

/** PI·CI 총액 할인(terms.discount, 양수 금액)을 청구 품목의 마이너스 "DISCOUNT" 한 줄로 붙인다.
 *  AR 엔 별도 할인 칸이 없다 — 서버의 PI→AR 자동 생성(_core.ar_from_pi)과 같은 방식. */
function withDocDiscount(items: TaxInvoiceItem[], terms: Record<string, unknown> | null | undefined): TaxInvoiceItem[] {
  const disc = Math.abs(num(terms?.discount as number | string | undefined));
  if (!items.length || !disc) return items;
  return [...items, { description: "DISCOUNT", part_no: "", qty: 1, unit_price: -disc, amount: -disc } as TaxInvoiceItem];
}

/** 벤더 견적·발주서의 총액 할인율(terms.discount_pct, %)을 마이너스 "DISCOUNT" 한 줄로 붙인다.
 *  할인액은 발주서 PDF 와 같은 정수 반올림(_core._terms_discount) — 청구액이 발주서 Final 과 같게. */
function withPctDiscount(items: TaxInvoiceItem[], pct: number | null | undefined): TaxInvoiceItem[] {
  const p = num(pct);
  if (!items.length || !p) return items;
  const sub = items.filter((it) => !it.excluded).reduce((n, it) => n + num(it.amount), 0);
  const disc = Math.round(sub * p / 100);
  if (!disc) return items;
  return [...items, { description: "DISCOUNT", part_no: "", qty: 1, unit_price: -disc, amount: -disc } as TaxInvoiceItem];
}

/** PI·CI 의 부대비용(terms.freight/packing/insurance) → 청구서 부대비용 입력값. */
const docTermsToCharges = (terms: Record<string, unknown> | null | undefined): ChargeForm =>
  chargesToForm({
    freight: terms?.freight as number | string | undefined,
    packing: terms?.packing as number | string | undefined,
    insurance: terms?.insurance as number | string | undefined,
  });

/** 이 P/O 의 CI 전부 — 포장별로 나눠 보낸 오더는 CI 가 여러 장이고, 청구는 그 합이다. */
const allCis = (d: DocumentDetail | null) => (d?.cis?.length ? d.cis : d?.ci ? [d.ci] : []);

/** CI 품목 → 세금계산서 청구 품목(모든 포장 CI 를 합친다 — 포장마다 할인 줄 포함). CI가 없으면 빈 배열. */
function ciItemsToTax(d: DocumentDetail | null): TaxInvoiceItem[] {
  return allCis(d).flatMap((c) => withDocDiscount(workItemsToTax(c.items), c.terms as Record<string, unknown> | undefined));
}

/** 모든 포장 CI 의 부대비용 합. */
function ciChargesSum(d: DocumentDetail | null): ChargeForm {
  const sum = { freight: 0, packing: 0, insurance: 0 };
  for (const c of allCis(d)) {
    const t = (c.terms ?? {}) as Record<string, unknown>;
    sum.freight += num(t.freight as number | string | undefined);
    sum.packing += num(t.packing as number | string | undefined);
    sum.insurance += num(t.insurance as number | string | undefined);
  }
  return chargesToForm(sum);
}

/** PI(프로포마) 품목 → 세금계산서 청구 품목. CI가 아직 없을 때의 대체 소스. */
function piItemsToTax(d: DocumentDetail | null): TaxInvoiceItem[] {
  return withDocDiscount(workItemsToTax(d?.pi?.items), d?.pi?.terms as Record<string, unknown> | undefined);
}

/** P/O(오더) 품목 → 세금계산서 청구 품목. CI·PI 가 모두 없을 때의 대체 소스. */
function poItemsToTax(d: DocumentDetail | null): TaxInvoiceItem[] {
  return workItemsToTax(d?.order?.items);
}

/** 청구 소계 — 문서에 실리는 행만 더한다(제외 행은 발행 문서에도 안 나가므로 청구액에서도 빠진다). */
const taxSubtotal = (items: TaxInvoiceItem[]) =>
  includedRows(items).reduce((s, it) => s + num(it.amount), 0);

/** 기존 AR 레코드 → 편집 폼 초기값. */
function arRowToForm(r: ArRow): ArForm {
  return {
    id: r.id,
    order_id: r.order_id,
    ci_no: r.ci_no || "",
    invoice_amount: r.invoice_amount || 0,
    paid_amount: r.paid_amount || 0,
    currency: r.currency || "USD",
    due_date: r.due_date || today(),
    status: r.status || "미수",
    notes: r.notes || "",
    invoice_no: r.invoice_no || "",
    invoice_date: r.invoice_date || today(),
    vat_rate: r.vat_rate ?? 0.1,
    items: (r.items || []).map((it) => ({ ...it })),
    charges: chargesToForm(r.charges),
    remarks: r.remarks || DEFAULT_REMARKS,
    bill_to_tax_id: r.bill_to_tax_id || "",
    bill_to_contact: r.bill_to_contact || "",
    bill_to_email: r.bill_to_email || "",
    bill_to_phone: r.bill_to_phone || "",
  };
}

/** AR(대금청구서) 레코드 편집기 — 없으면 생성, 있으면(existing) 그 레코드를 수정한다. */
function ArAddForm({
  options,
  fallbackOrderId,
  existing,
  newKind = "main",
  onCreated,
  onChanged,
}: {
  options: PoWorkOptions | null;
  fallbackOrderId: number | null;
  // 주면 그 AR 레코드를 편집(수정). 없으면 신규 생성.
  existing?: ArRow;
  /** 새로 끊는 청구서의 종류 — 본 계약 건이면 main, 추가비용 건이면 extra. */
  newKind?: "main" | "extra";
  /** 새 청구서를 만든 직후 그 id — 목록이 다시 오기 전에 그 건을 고르게 한다. */
  onCreated?: (id: number) => void;
  onChanged: () => void;
}) {
  const editing = !!existing;
  // 읽기모드(단계 화면 토글)에선 권한이 있어도 폼을 잠근다.
  const { editing: canWriteNow, readMode, fieldsetProps } = useEditGate(true);
  const [form, setForm] = useState<ArForm>(
    existing ? arRowToForm(existing) : { ...emptyForm, order_id: fallbackOrderId ?? "" }
  );
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // 송장번호 자동생성 규칙 = P/O번호 + "-INV". auto 모드면 이 값을 그대로 사용.
  const [autoInvoiceNo, setAutoInvoiceNo] = useState("");
  // 편집 모드는 저장된 송장번호를 그대로 보여준다(수동). 신규는 자동 생성이 기본.
  const [invMode, setInvMode] = useState<"auto" | "pi" | "manual">(editing ? "manual" : "auto");
  // 이 오더의 Proforma Invoice 번호 — PI 로 청구한 건은 그 번호가 곧 송장번호다.
  const [piNo, setPiNo] = useState("");
  // "Load CI" 버튼용 — 선택 오더의 CI 품목을 보관했다가 필요 시 표에 다시 채운다.
  const [ciItems, setCiItems] = useState<TaxInvoiceItem[]>([]);
  // CI가 없을 때의 대체 소스 — PI(프로포마) 품목. "Load PI" 로 표에 채운다.
  const [piItems, setPiItems] = useState<TaxInvoiceItem[]>([]);
  // CI·PI 가 모두 없을 때의 대체 소스 — 오더(P/O) 품목. "Load P/O" 로 표에 채운다.
  const [poItems, setPoItems] = useState<TaxInvoiceItem[]>([]);
  // Load CI/PI 때 함께 따라오는 그 문서의 부대비용(Freight·Packing·Insurance). P/O 는 없음.
  const [srcCharges, setSrcCharges] = useState<ChargeForm>(emptyCharges);
  // 청구처(Bill to) 선택지 — 저장된 고객 정보(담당자·이메일·연락처·세금계산서 수신메일).
  const [billOpts, setBillOpts] = useState<{
    taxInvoiceEmail: string;
    contactName: string;
    emails: string[];
    phones: string[];
    contacts: { name: string; email: string; phone: string; position: string }[];
  }>({ taxInvoiceEmail: "", contactName: "", emails: [], phones: [], contacts: [] });
  const sel = useRowSelection(form.items.length);
  // 해외 고객(수출) — 국내 전자세금계산서를 끊지 않으므로 사업자번호 칸과 세금계산서
  // 미리보기를 감춘다(PI·CI 가 청구서 노릇을 한다). 오더를 불러오기 전엔 기존 행 값을 쓴다.
  const [exportDeal, setExportDeal] = useState(
    existing ? (existing.trade_type || "수출") !== "내수" : false
  );

  // 오더 선택 시 해당 프로젝트/CI 정보를 불러와 빈 항목 자동 입력.
  useEffect(() => {
    if (form.order_id === "") return;
    let alive = true;
    fetchDocumentDetail(form.order_id)
      .then((d) => {
        if (!alive) return;
        const autoInv = d.order.po_no ? `${d.order.po_no}-INV` : "";
        const ci = ciItemsToTax(d);
        const pi = piItemsToTax(d);
        const po = poItemsToTax(d);
        // CI가 있으면 CI 품목이 기본값, 없으면 PI, 그것도 없으면 P/O 품목으로 대체.
        const auto = ci.length ? ci : pi.length ? pi : po;
        const contacts = d.order.customer_contacts ?? [];
        const primary = contacts[0];
        const flatContact = d.order.customer_contact || "";
        const taxInvoiceEmail = d.order.customer_tax_invoice_email || "";
        const pino = d.pi?.pi_no || "";
        setAutoInvoiceNo(autoInv);
        setPiNo(pino);
        // 고르는 칸의 처음 자리 — 저장된 번호가 PI·자동 번호와 같으면 그 항목, 신규는 PI 가 있으면 PI.
        setInvMode((m) => {
          const cur = existing?.invoice_no || "";
          if (existing) return pino && cur === pino ? "pi" : autoInv && cur === autoInv ? "auto" : m;
          return pino ? "pi" : "auto";
        });
        setExportDeal((d.order.trade_type || "수출") !== "내수");
        setCiItems(ci);
        setPiItems(pi);
        setPoItems(po);
        const srcCh = ci.length
          ? ciChargesSum(d)
          : pi.length ? docTermsToCharges(d.pi?.terms as Record<string, unknown> | undefined) : emptyCharges;
        setSrcCharges(srcCh);
        setBillOpts({
          taxInvoiceEmail,
          contactName: flatContact,
          emails: d.order.customer_emails ?? [],
          phones: d.order.customer_phones ?? [],
          contacts,
        });
        setForm((f) => ({
          ...f,
          ci_no: f.ci_no || d.ci?.ci_no || "",
          currency: d.ci?.currency || f.currency,
          invoice_amount: f.invoice_amount || taxSubtotal(auto),
          // 송장번호 = P/O번호+"-INV"(비어있을 때만). 항목은 CI(없으면 P/O) 품목을 기본값으로 불러온다.
          invoice_no: f.invoice_no || d.pi?.pi_no || autoInv,
          items: f.items.length ? f.items : auto,
          // 품목을 원본 문서에서 처음 채울 때만 그 문서의 부대비용도 같이 채운다.
          charges: f.items.length ? f.charges : { ...f.charges, ...srcCh },
          // 청구처는 고객 마스터값을 기본으로 채운다(사용자가 덮어쓰면 유지).
          // 세금계산서 수신메일을 최우선, 없으면 대표 이메일. 담당자/연락처는 대표(primary) 기준.
          bill_to_tax_id: f.bill_to_tax_id || d.order.customer_tax_id || "",
          bill_to_email: f.bill_to_email || taxInvoiceEmail || d.order.customer_email || "",
          bill_to_contact: f.bill_to_contact || (primary?.name ?? flatContact),
          bill_to_phone: f.bill_to_phone || (primary?.phone ?? (d.order.customer_phones ?? [])[0] ?? ""),
        }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [form.order_id]);

  async function save() {
    if (form.order_id === "") return;
    setErr("");
    setBusy(true);
    try {
      const body = {
        order_id: form.order_id,
        ci_no: form.ci_no,
        // 청구 금액 = 품목 소계 + 부대비용 + VAT. 별도 입력란 없이 항상 품목표에서 계산.
        invoice_amount: total,
        currency: form.currency,
        due_date: form.due_date,
        invoice_no: form.invoice_no,
        invoice_date: form.invoice_date,
        vat_rate: form.vat_rate,
        items: form.items,
        charges: chargesToSave(form.charges),
        remarks: form.remarks,
        bill_to_tax_id: form.bill_to_tax_id,
        bill_to_contact: form.bill_to_contact,
        bill_to_email: form.bill_to_email,
        bill_to_phone: form.bill_to_phone,
      };
      if (editing) await updateArRecord(form.id, { ...body, paid_amount: form.paid_amount, status: form.status, notes: form.notes });
      else {
        const r = await createArRecord({ ...body, kind: newKind });
        onCreated?.(r.id);
      }
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  // 청구 품목 편집 — 수량·단가 변경 시 금액(=수량×단가) 자동 계산.
  function setItem(i: number, key: keyof TaxInvoiceItem, value: string) {
    setForm((f) => {
      const items = f.items.map((it, idx) => {
        if (idx !== i) return it;
        const numeric = key === "qty" || key === "unit_price";
        const next = { ...it, [key]: numeric ? parseAmountInput(value) ?? 0 : value };
        if (numeric) Object.assign(next, roundBillItem(next));
        return next;
      });
      return { ...f, items };
    });
  }
  const addItem = () => setForm((f) => ({ ...f, items: [...f.items, { ...emptyTaxItem }] }));
  const setItems = (items: TaxInvoiceItem[]) => setForm((f) => ({ ...f, items: items.map(roundBillItem) }));
  // Load CI / PI / P/O — 선택 오더의 품목을 표에 그대로 다시 채운다(현재 편집 내용 대체).
  // 상거래 문서에서 제외한 행은 제외 상태 그대로 들어온다 — 청구서에서 되살리려면 Restore.
  const loadItems = ciItems.length ? ciItems : piItems.length ? piItems : poItems;
  const loadLabel = ciItems.length ? "Load CI" : piItems.length ? "Load PI" : "Load P/O";
  // 할인은 DISCOUNT 줄로 품목에 들어 있고, 부대비용도 원본 문서 값으로 함께 맞춘다.
  const loadSource = () => {
    setItems(loadItems.map((it) => ({ ...it })));
    if (ciItems.length || piItems.length) setForm((f) => ({ ...f, charges: { ...f.charges, ...srcCharges } }));
    sel.clear();
  };
  const loadDisabled = loadItems.length === 0;
  // 이 딜(프로젝트)의 고객 견적들 — 추가비용 견적도 4단계에 함께 서 있다. 추가 청구서를
  // 끊을 때 그 견적의 품목을 그대로 끌어오면 같은 값을 두 번 적지 않는다.
  const dealQuotes = (() => {
    const order = (options?.orders ?? []).find((o) => o.id === form.order_id);
    if (!order) return [];
    return (options?.quotations ?? []).filter((q) => q.rfq_id === order.rfq_id);
  })();
  const loadQuote = (qtnId: number) => {
    const q = dealQuotes.find((x) => x.id === qtnId);
    if (!q) return;
    setItems((q.items ?? []).map((it) => ({
      description: String(it.description ?? ""),
      part_no: String(it.part_no ?? ""),
      qty: num(it.qty),
      unit_price: num(it.unit_price),
      amount: num(it.amount),
    } as TaxInvoiceItem)));
    // 견적 통화가 청구 통화와 다를 이유가 없다 — 끌어온 견적의 통화를 따라간다.
    if (q.currency) setForm((f) => ({ ...f, currency: q.currency }));
    sel.clear();
  };
  // Cancel — 편집 중이면 저장된 값으로, 신규면 빈 폼으로 되돌린다(오더 선택은 유지).
  const cancel = () => {
    if (existing) { setForm(arRowToForm(existing)); setInvMode("manual"); }
    else { setForm({ ...emptyForm, order_id: form.order_id }); setInvMode("auto"); }
    sel.clear();
  };
  // 편집 레코드 삭제(구 발행 화면의 Delete 기능 대체).
  const [delBusy, setDelBusy] = useState(false);
  async function removeRecord() {
    if (!existing) return;
    if (!confirm("Delete this AR record?")) return;
    setDelBusy(true);
    setErr("");
    try {
      await deleteArRecord(existing.id);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDelBusy(false);
    }
  }

  // 합계 = 품목 소계 + 부대비용(Freight/Packing/Insurance), 여기에 VAT 를 매긴다.
  // 소계는 제외 행을 뺀 값이라 화면·PDF·저장 청구액이 언제나 같은 숫자가 된다.
  const subtotal = taxSubtotal(form.items);
  // 표시용 행 번호 — 제외 행은 번호를 건너뛴다(발행 PDF 의 No. 와 같아진다).
  const seqNos = includedSeqNos(form.items);
  const extras = chargesTotal(form.charges);
  const vat = (subtotal + extras) * num(form.vat_rate);
  const total = Math.round(subtotal + extras + vat);
  const setCharge = (key: keyof ChargeForm, v: string) =>
    setForm((f) => ({ ...f, charges: { ...f.charges, [key]: v } }));

  // 청구 품목표 — 폭조절·컬럼숨김 가능한 공용 그리드. 좌측 체크박스로 선택→선택삭제.
  const itemCols: ItemCol[] = [
    { key: "__sel", fixed: true },
    { key: "__seq", fixed: true, className: "seq" },
    { key: "description", label: "Description", phone: true },
    { key: "part_no", label: "Part No." },
    { key: "qty", label: "Qty", className: "num", phone: true },
    { key: "unit_price", label: "Unit Price", className: "num", phone: true },
    { key: "amount", label: "Amount", className: "num", phone: true },
  ];
  const grid = useItemGrid("ar-tax-items", itemCols);

  return (
    <fieldset {...fieldsetProps} style={{ border: 0, padding: 0, margin: 0 }}>
      <div className="project-select">
        <label>Order *</label>
        <select
          value={form.order_id}
          disabled={editing}
          onChange={(e) => setForm({ ...form, order_id: e.target.value ? Number(e.target.value) : "" })}
        >
          <option value="">Select…</option>
          {(options?.orders || []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.project_no} · {o.customer} · {o.vessel || "-"}
            </option>
          ))}
        </select>
      </div>
      <div className="form-grid">
        <label className="form-field">
          <span>Invoice No.</span>
          {invMode !== "manual" ? (
            <select
              value={invMode}
              onChange={(e) => {
                const v = e.target.value as "auto" | "pi" | "manual";
                setInvMode(v);
                if (v === "pi") setForm((f) => ({ ...f, invoice_no: piNo }));
                else if (v === "auto") setForm((f) => ({ ...f, invoice_no: autoInvoiceNo }));
              }}
            >
              {piNo ? <option value="pi">{piNo} (Proforma Invoice)</option> : null}
              <option value="auto">{autoInvoiceNo ? `${autoInvoiceNo} (auto)` : "Auto-generate"}</option>
              <option value="manual">Manual entry…</option>
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input value={form.invoice_no} onChange={(e) => setForm({ ...form, invoice_no: e.target.value })} placeholder="Invoice No.…" autoFocus style={{ flex: 1 }} />
              {piNo ? (
                <button type="button" className="btn sm" onClick={() => { setInvMode("pi"); setForm((f) => ({ ...f, invoice_no: piNo })); }} title="Use the Proforma Invoice number">PI</button>
              ) : null}
              <button type="button" className="btn sm" onClick={() => { setInvMode("auto"); setForm((f) => ({ ...f, invoice_no: autoInvoiceNo })); }} title="Use auto number">auto</button>
            </div>
          )}
        </label>
        <Field label="Invoice date" value={form.invoice_date} onChange={(v) => setForm({ ...form, invoice_date: v })} type="date" />
        <Field label="CI No." value={form.ci_no} onChange={(v) => setForm({ ...form, ci_no: v })} />
        <label className="form-field">
          <span>Currency</span>
          <CurrencyToggle value={form.currency} onChange={(v) => setForm({ ...form, currency: v })} />
        </label>
        <Field label="VAT %" value={String(Math.round(form.vat_rate * 100))} onChange={(v) => setForm({ ...form, vat_rate: num(v) / 100 })} type="number" />
        <Field label="Due date" value={form.due_date} onChange={(v) => setForm({ ...form, due_date: v })} type="date" />
        <Field label="Notes" value={form.notes} onChange={(v) => setForm({ ...form, notes: v })} />
      </div>

      {/* 청구처(BILL TO) — 세금계산서에 인쇄. 저장된 고객 정보에서 고르거나 직접 입력. */}
      <div className="form-section-title">Bill to</div>
      <div className="form-grid">
        {exportDeal ? null : (
          <Field label="Customer Tax ID" value={form.bill_to_tax_id} onChange={(v) => setForm({ ...form, bill_to_tax_id: v })} />
        )}
        <ComboField
          label="Contact"
          value={form.bill_to_contact}
          options={dedup([billOpts.contactName, ...billOpts.contacts.map((c) => c.name)])}
          onChange={(v) => {
            const c = billOpts.contacts.find((x) => x.name === v);
            setForm((f) => ({
              ...f,
              bill_to_contact: v,
              // 저장된 담당자를 고르면 이메일·연락처도 함께 채운다(직접 입력 시엔 그대로).
              ...(c ? { bill_to_email: c.email || f.bill_to_email, bill_to_phone: c.phone || f.bill_to_phone } : {}),
            }));
          }}
        />
        <ComboField
          label="Email"
          type="email"
          value={form.bill_to_email}
          options={dedup([billOpts.taxInvoiceEmail, ...billOpts.emails, ...billOpts.contacts.map((c) => c.email)])}
          onChange={(v) => setForm({ ...form, bill_to_email: v })}
        />
        <ComboField
          label="Phone"
          value={form.bill_to_phone}
          options={dedup([...billOpts.phones, ...billOpts.contacts.map((c) => c.phone)])}
          onChange={(v) => setForm({ ...form, bill_to_phone: v })}
        />
      </div>

      {/* 청구 품목(Item list) — TAX INVOICE 문서에 그대로 출력된다. CI 품목이 기본값. */}
      <div className="tax-items">
        <div className="items-head">
          <div className="form-section-title" style={{ margin: 0 }}>Item list</div>
          <ExcludedCountNote items={form.items} />
          <div className="items-head-actions">
            <button type="button" className="btn sm" onClick={loadSource} disabled={loadDisabled}>{loadLabel}</button>
            {/* 추가 청구서의 품목은 대개 4단계에 이미 적어 둔 추가 견적에 그대로 있다 —
                같은 값을 두 번 적지 않도록 그 견적에서 끌어온다.
                견적이 없어도 칸은 남긴다(AP 탭의 공급사 견적 칸과 같은 규칙) — 칸째로
                사라지면 "왜 안 보이지"가 되고 그 답을 화면에서 찾을 수 없다. */}
            <select
              className="ar-load-quote"
              value=""
              disabled={!dealQuotes.length}
              onChange={(e) => { if (e.target.value) loadQuote(Number(e.target.value)); }}
              title={dealQuotes.length
                ? "Copy the item lines from one of this deal's quotations"
                : "No quotation has been issued on this deal yet (stage 4)"}
            >
              <option value="">
                {dealQuotes.length ? "Load quote…" : "No quotation yet"}
              </option>
              {dealQuotes.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.qtn_no || `Quote ${q.id}`} · {q.currency} {Math.round(q.amount).toLocaleString()}
                </option>
              ))}
            </select>
            <ItemColsButton grid={grid} />
            <ExcludeSelectedButton items={form.items} sel={sel} onChange={setItems} />
            <MoveRowsButtons items={form.items} sel={sel} onChange={setItems} />
            <DeleteSelectedButton sel={sel} onDelete={() => deleteSelectedRows(form.items, sel, setItems)} />
            <button type="button" className="btn sm items-head-add" onClick={addItem}>+ Add</button>
          </div>
        </div>
        <div className="table-wrap item-box">
          <ItemGridStyle grid={grid} spans={grandFootSegments(grid).map((s) => s.keys)} />
          <table className={`mini wide lead-tools doc-charge-foot ${grid.tableClass}`}>
            <thead>
              <tr>
                <ItemSelectHeaderCell count={form.items.length} sel={sel} />
                <th className="seq">No.</th>
                <ItemTh grid={grid} k="description">Description</ItemTh>
                <ItemTh grid={grid} k="part_no">Part No.</ItemTh>
                <ItemTh grid={grid} k="qty" className="num">Qty</ItemTh>
                <ItemTh grid={grid} k="unit_price" className="num">Unit Price</ItemTh>
                <ItemTh grid={grid} k="amount" className="num">Amount</ItemTh>
              </tr>
            </thead>
            <tbody>
              {form.items.length === 0 ? (
                <tr><td colSpan={7} className="tax-items-empty">No items — “+ Add” or “{loadLabel}”.</td></tr>
              ) : form.items.map((it, i) => (
                <tr key={i} className={itemRowClass(i, isRowExcluded(it))}>
                  <ItemSelectCell index={i} sel={sel} />
                  {/* 제외 행은 번호를 비운다 — 발행 문서에는 그 줄이 없기 때문. */}
                  <td className="seq" title={isRowExcluded(it) ? "Excluded from this document" : undefined}>
                    {seqNos[i] ?? "—"}
                  </td>
                  <td><textarea className="desc" rows={1} value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} /></td>
                  <td><textarea className="wrapcell" rows={1} value={it.part_no} onChange={(e) => setItem(i, "part_no", e.target.value)} /></td>
                  <td><AmountInput className="num" inputMode="decimal" value={it.qty} onChange={(e) => setItem(i, "qty", e.target.value)} /></td>
                  <td><AmountInput className="num" inputMode="decimal" value={it.unit_price} onChange={(e) => setItem(i, "unit_price", e.target.value)} /></td>
                  <td className="num">{it.amount.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            {/* 합계행 — 컬럼당 1셀(폭조절/숨김 정렬 유지). 라벨=Unit Price열, 값=Amount열.
                Freight/Packing/Insurance 는 입력칸(부대비용) — 소계에 더해 VAT 를 매긴다. */}
            <tfoot>
              <tr className="foot-strong">
                <td /><td /><td /><td /><td />
                <td className="total-label">Subtotal</td>
                <td className="num total-value">{subtotal.toLocaleString()}</td>
              </tr>
              {CHARGE_KEYS.map(({ key, label }) => (
                <tr key={key}>
                  <td /><td /><td /><td /><td />
                  <td className="total-label">{label}</td>
                  <td className="num total-value">
                    <AmountInput
                      className="foot-charge-input"
                      value={form.charges[key]}
                      onChange={(e) => setCharge(key, String(parseAmountInput(e.target.value) ?? ""))}
                    />
                  </td>
                </tr>
              ))}
              <tr>
                <td /><td /><td /><td /><td />
                <td className="total-label">VAT ({Math.round(form.vat_rate * 100)}%)</td>
                <td className="num total-value">{Math.round(vat).toLocaleString()}</td>
              </tr>
              <tr className="foot-grand">
                {/* 최종 합계 — 라벨 칸을 1열~Unit Price 까지 한 셀로 합친다(숨긴 컬럼은 빼고 센다). */}
                {grandFootSegments(grid).map((s) => (
                  <td
                    key={s.role}
                    className={`ig-foot${s.role === "label" ? " total-label" : s.role === "value" ? " num total-value" : ""}`}
                    colSpan={s.keys.length}
                    {...igSpan(s.keys)}
                  >
                    {s.role === "label" ? "Total" : s.role === "value" ? total.toLocaleString() : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <label className="form-field ar-remarks">
        <span>Remarks</span>
        <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
      </label>

      <div className="form-actions stage-actions doc-actions">
        <div className="doc-actions-left">
          {exportDeal ? null : (
            <TaxPreviewButton orderId={form.order_id === "" ? null : form.order_id} form={form} />
          )}
        </div>
        <div className="doc-actions-center">
          {err ? <span className="action-err">{err}</span> : null}
        </div>
        <div className="doc-actions-right">
          {editing && !readMode ? (
            <button className="btn danger" disabled={busy || delBusy} onClick={removeRecord}>
              {delBusy ? "Deleting…" : "Delete"}
            </button>
          ) : null}
          {canWriteNow ? (
            <>
              <button className="btn" disabled={busy} onClick={cancel}>{editing ? "Reset" : "Cancel"}</button>
              <button className="btn primary" disabled={form.order_id === "" || busy} onClick={save}>
                {busy ? "Working…" : "Save"}
              </button>
            </>
          ) : null}
        </div>
      </div>
    </fieldset>
  );
}

/** TAX INVOICE(대금청구서) 미리보기 버튼 — 현재 편집값으로 PDF 렌더 후 iframe 모달 표시. */
/** 청구서(대금청구서)는 정수로 발행된다 — 화면도 단가·금액을 같은 자리(0)로 맞춰 미리보기와 숫자를 일치시킨다. */
function roundBillItem(it: TaxInvoiceItem): TaxInvoiceItem {
  const unit_price = roundTo(num(it.unit_price), 0);
  return { ...it, unit_price, amount: roundTo(num(it.qty) * unit_price, 0) };
}

function TaxPreviewButton({ orderId, form }: { orderId: number | null; form: ArForm }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function open() {
    if (orderId == null) return;
    setBusy(true);
    try {
      const blob = await previewTaxInvoicePdf(orderId, {
        invoice_no: form.invoice_no,
        invoice_date: form.invoice_date,
        due_date: form.due_date,
        currency: form.currency,
        vat_rate: form.vat_rate,
        items: form.items,
        charges: chargesToSave(form.charges),
        remarks: form.remarks,
        bill_to_tax_id: form.bill_to_tax_id,
        bill_to_contact: form.bill_to_contact,
        bill_to_email: form.bill_to_email,
        bill_to_phone: form.bill_to_phone,
      });
      setUrl(URL.createObjectURL(blob));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to open the preview.");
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
    a.download = `${form.invoice_no || "TAX_INVOICE"}.pdf`;
    a.click();
    // 대금청구서를 내려받는 순간이 발행이다 — 그 PDF 를 드라이브 04 INV 에도 남긴다.
    if (orderId != null) archiveIssuedDocUrl(url, a.download, `order:${orderId}`, "tax_invoice");
  }

  return (
    <>
      <button type="button" className="btn doc-preview-btn" disabled={orderId == null || busy} onClick={open}>
        {busy ? "Opening…" : "Preview Tax Invoice"}
      </button>
      {url && typeof document !== "undefined"
        ? createPortal(
            <div className="doc-preview-backdrop" onClick={close}>
              <div className="doc-preview-modal" onClick={(e) => e.stopPropagation()}>
                <div className="doc-preview-head">
                  <span className="doc-preview-title">{form.invoice_no || "TAX INVOICE"}</span>
                  <div className="doc-preview-acts">
                    <button className="btn sm doc-preview-save" onClick={savePdf}>PDF Download</button>
                    <button className="btn sm" onClick={close}>Close</button>
                  </div>
                </div>
                <iframe className="doc-preview-frame" src={url} title="Tax Invoice Preview" />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
}) {
  return (
    <label className="form-field">
      <span>{label}</span>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** 금액 입력 필드 — 천단위 콤마(회계 표기)로 표시하고, 저장값은 콤마 없는 원시 문자열. */
function MoneyField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | number;
  onChange: (raw: string) => void;
}) {
  return (
    <label className="form-field">
      <span>{label}</span>
      <AmountInput
        className="num"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/,/g, ""))}
      />
    </label>
  );
}

/** 중복·빈 값 제거(입력 순서 유지). */
function dedup(values: string[]): string[] {
  return Array.from(new Set(values.filter((v) => (v || "").trim() !== "")));
}

/** 선택 겸 직접 입력 필드 — 저장된 옵션을 드롭다운으로 고르거나 "직접 입력"으로 자유 입력.
 *  (네이티브 datalist 는 팝업 글꼴을 CSS 로 못 바꿔, select + manual 토글로 구현) */
function ComboField({
  label,
  value,
  onChange,
  options,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  type?: string;
}) {
  const [manual, setManual] = useState(false);
  const useManual = manual || options.length === 0;
  // 현재 값(직접 입력·미리채운 값 포함)을 옵션에 넣어 항상 드롭다운에 그대로 보이게 한다.
  const allOptions = dedup([value, ...options]);

  return (
    <label className="form-field">
      <span>{label}</span>
      {useManual ? (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type={type} value={value} onChange={(e) => onChange(e.target.value)} style={{ flex: 1 }} autoFocus={manual} />
          {options.length ? (
            <button type="button" className="btn sm" title="Choose from saved" onClick={() => setManual(false)}>list</button>
          ) : null}
        </div>
      ) : (
        <select
          value={value}
          onChange={(e) => {
            if (e.target.value === "__manual__") { setManual(true); return; }
            onChange(e.target.value);
          }}
        >
          <option value="">— Select —</option>
          {allOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value="__manual__">✎ Enter manually…</option>
        </select>
      )}
    </label>
  );
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
