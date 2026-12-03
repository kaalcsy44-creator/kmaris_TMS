// 결제조건(Payment Terms) 추천 프리셋 — 고객/공급사 정보 등록과 견적서 Terms 편집에서
// datalist(콤보박스)로 공유한다. 콤보박스이므로 목록에 없는 값도 자유 입력 가능하다.
// 국제 무역에서 흔히 쓰는 조건들을 선불(advance) → 분할 → 후불(net) → 신용장(L/C)
// → 추심(D/P·D/A) 순으로 배열.
export const PAYMENT_TERMS_PRESETS: readonly string[] = [
  "100% T/T in advance",
  "100% T/T against proforma invoice",
  "30% T/T in advance, 70% before shipment",
  "50% T/T in advance, 50% before shipment",
  "30% T/T in advance, 70% against copy of B/L",
  "T/T 30 days after delivery",
  "T/T 60 days after delivery",
  "T/T 90 days after delivery",
  "T/T 30 days after B/L date",
  "Net 30 days from invoice date",
  // 국내 공급사 관행 — 이번 달 납품·청구분을 다음 달 말일에 지급.
  "익월말 지급 (End of the following month)",
  "L/C at sight",
  "L/C at sight, irrevocable",
  "L/C 30 days after B/L date",
  "D/P at sight",
  "D/A 30 days",
];

import type { QuotationTerms, TermRow } from "./types";

// Terms & Conditions 기본값 — 신규 견적/오더/발주서 작성 시 미리 채워지는 값.
// (Packing·Remarks 는 비워 둔다.) 콤보박스라 사용자가 자유롭게 바꿀 수 있다.
// satisfies 로 두면 QuotationTerms 적합성은 그대로 검사하면서 키가 이 넷으로 좁혀져,
// 아래 보완 루프가 문자열 필드만 다룬다는 걸 타입으로 알 수 있다(clauses 등 배열 필드 제외).
export const DEFAULT_TERMS = {
  incoterms: "EXW (Ex Works)",
  delivery_place: "Busan, Republic of Korea",
  payment_terms: "100% T/T in advance",
  warranty: "6 months from the date of delivery",
} satisfies QuotationTerms;

// 저장된 terms 에 기본값을 채워 반환한다. 이미 값이 있는 필드는 그대로 두고,
// 비어 있는(미입력) 필드만 DEFAULT_TERMS 로 보완한다. t 를 안 주면 순수 기본값.
// opts.warranty=false — 보증은 기본값으로 채우지 않는다(받은 견적·발주서: 공급사가 적은
// 보증만 싣는다. 견적서에 없으면 빈칸 그대로).
export function withDefaultTerms(
  t?: QuotationTerms | null,
  opts?: { warranty?: boolean },
): QuotationTerms {
  const noWarranty = opts?.warranty === false;
  const out: QuotationTerms = { ...DEFAULT_TERMS, ...(noWarranty ? { warranty: "" } : {}), ...(t || {}) };
  (Object.keys(DEFAULT_TERMS) as (keyof typeof DEFAULT_TERMS)[]).forEach((k) => {
    if (noWarranty && k === "warranty") return;
    if (!out[k] || String(out[k]).trim() === "") out[k] = DEFAULT_TERMS[k];
  });
  return out;
}

/** 받은 견적·발주서용 기본 거래조건 — 보증은 기본값 없이(견적서에 적힌 것만). */
export const NO_WARRANTY = { warranty: false } as const;

// 문자열 값을 가지는 거래조건 키 — 문서 간 복사(벤더 견적 → 고객 견적)에 쓴다.
// clauses·extra_clauses 는 견적서 전용 목록이라 여기 넣지 않는다(복사 대상 아님).
export const TERM_TEXT_KEYS = [
  "incoterms", "payment_terms", "delivery_place", "shipment_method",
  "packing", "warranty", "remarks", "messrs", "attn", "ref_no",
] as const;

// 견적서/오더/발주서 Terms & Conditions 편집기 프리셋(콤보박스, 자유입력 가능).
export const TERM_PRESETS = {
  // Incoterms 는 규칙만 — 지역/항구는 Place 필드에서 지정. 약어 풀이를 괄호에 표기.
  incoterms: [
    "EXW (Ex Works)",
    "FCA (Free Carrier)",
    "FOB (Free On Board)",
    "CFR (Cost and Freight)",
    "CIF (Cost, Insurance and Freight)",
    "DAP (Delivered at Place)",
  ],
  payment_terms: PAYMENT_TERMS_PRESETS,
  packing: ["Standard export packing", "Seaworthy export packing", "Wooden case packing"],
  delivery_place: ["Busan, Republic of Korea", "Incheon, Republic of Korea", "named port of destination"],
  warranty: ["Manufacturer's standard warranty", "12 months from the date of delivery", "6 months from the date of delivery", "No warranty"],
} as const;

// 보증 문장 — "Warranty: 6 months from the date of delivery." 옛 견적에 저장된
// "N months from delivery" 도 같은 문구로 찍는다(서버 _warranty_clause 와 짝).
function warrantyClause(w?: string): string {
  const v = (w || "6 months from the date of delivery").trim()
    .replace(/from delivery/i, "from the date of delivery").replace(/\.$/, "");
  return /^no warranty$/i.test(v) ? "No warranty." : `Warranty: ${v}.`;
}

// 견적서(QUOTATION / COSTING SHEET) 하단에 찍히는 표준 Terms & Conditions 문장.
// 서버의 quotation_clause_catalog(ktms/services/kmaris_docs.py)와 id·문구가 짝이다 —
// 한쪽만 고치면 4단계 화면에서 고른 문장과 실제 문서가 어긋나므로 함께 고칠 것.
// 거래조건 필드가 들어가는 문장은 현재 입력값으로 즉시 다시 만들어, 화면에 보이는
// 문장이 곧 인쇄될 문장이 되게 한다.
export const QUOTATION_VALIDITY_DAYS = 30;

/** 'Quotation validity' 문장 — 서버 quotation_validity_text 와 같은 규칙.
 *  만료일(Valid until)이 있으면 견적일부터의 일수와 만료일, 없으면 기본 30일. */
export function quotationValidityText(validUntil?: string, quoteDate?: string): string {
  const vu = (validUntil || "").trim().slice(0, 10);
  const base = (quoteDate || "").trim().slice(0, 10);
  if (vu) {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    if (re.test(vu) && re.test(base)) {
      const [ay, am, ad] = base.split("-").map(Number);
      const [by, bm, bd] = vu.split("-").map(Number);
      const days = Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
      if (days >= 0) return `Quotation validity: ${days} days from quotation date (valid until ${vu}).`;
    }
    return `Quotation validity: until ${vu}.`;
  }
  return `Quotation validity: ${QUOTATION_VALIDITY_DAYS} days from quotation date.`;
}

/** 문장에 끼워 넣을 문서 값 — 거래조건(terms) 밖에 있는 것들. */
export type ClauseContext = { validUntil?: string; quoteDate?: string };

export const QUOTATION_CLAUSES: readonly {
  id: string;
  text: (t: QuotationTerms, ctx?: ClauseContext) => string;
}[] = [
  { id: "validity", text: (_t, ctx) => quotationValidityText(ctx?.validUntil, ctx?.quoteDate) },
  { id: "confirmation", text: () => "Price, availability, and delivery time are subject to final confirmation upon order placement." },
  {
    id: "delivery_term",
    text: (t) =>
      `Delivery term: ${t.incoterms || "EXW (Ex Works)"} ${t.delivery_place || "Busan, Republic of Korea"}, Incoterms 2020.`,
  },
  { id: "charges_excluded", text: () => "Packing, freight, and delivery charges are excluded." },
  // 결제조건 문장은 없앴다 — 견적서의 Payment 섹션과 같은 말이 두 번 찍혔다(서버와 짝).
  { id: "buyer_check", text: () => "Buyer to confirm part number, description, quantity, equipment model, and technical suitability before order." },
  { id: "certificates", text: () => "Certificates are excluded unless specifically stated." },
  { id: "cancellation", text: () => "Cancellation or return may not be accepted after order confirmation, especially for specially ordered or non-stock items." },
  { id: "warranty", text: (t) => warrantyClause(t.warranty) },
  { id: "complete_order", text: () => "Unit prices are based on the complete order quantity and may be subject to change for partial orders." },
];

// 기본으로 빠져 있는 문장 — 고른 적이 없는 견적에선 체크 해제 상태로 시작한다(서버 짝).
export const CLAUSES_OFF_BY_DEFAULT = ["warranty"];

// 지금 문서에 찍힐 문장 id 들. 고른 적이 없는(=clauses 미저장) 견적은 기본 빠짐 문장을 뺀
// 전체가 들어간다 — 서버 quotation_standard_terms 와 같은 판정이라 화면 미리보기와 문서가 일치한다.
export function selectedClauseIds(t: QuotationTerms): string[] {
  return Array.isArray(t.clauses)
    ? t.clauses
    : QUOTATION_CLAUSES.map((c) => c.id).filter((id) => !CLAUSES_OFF_BY_DEFAULT.includes(id));
}

// ── 행 편집기(4단계 Remark · Terms & Conditions) ────────────────────────────

const remarkLines = (v?: string) => (v || "").split("\n").map((l) => l.trim()).filter(Boolean);
const onTexts = (rows: TermRow[]) => rows.filter((r) => r.on).flatMap((r) => remarkLines(r.text));

/** Remark 행. 문서에 찍히는 글은 언제나 remarks 다 — 벤더 견적 가져오기처럼 remarks 만 바꾸는
 *  곳이 있어, 저장된 행과 어긋나면 remarks 를 따르고 체크 해제된 행만 뒤에 남긴다. */
export function remarkRows(t: QuotationTerms): TermRow[] {
  const lines = remarkLines(t.remarks);
  const rows = Array.isArray(t.remark_rows) ? t.remark_rows : [];
  if (onTexts(rows).join("\n") === lines.join("\n")) return rows;
  const off = rows.filter((r) => !r.on && (r.text || "").trim() && !lines.includes((r.text || "").trim()));
  return [...lines.map((text) => ({ text, on: true })), ...off];
}

export function withRemarkRows(t: QuotationTerms, rows: TermRow[]): QuotationTerms {
  return { ...t, remark_rows: rows, remarks: onTexts(rows).join("\n") };
}

/** T&C 행. 행으로 저장한 적 없는 견적은 예전 선택(clauses·extra_clauses)을 행으로 편다. */
export function clauseRows(t: QuotationTerms): TermRow[] {
  if (Array.isArray(t.clause_rows)) {
    return t.clause_rows.filter((r) => !r.id || QUOTATION_CLAUSES.some((c) => c.id === r.id));
  }
  const on = new Set(selectedClauseIds(t));
  return [
    ...QUOTATION_CLAUSES.map((c) => ({ id: c.id, on: on.has(c.id) })),
    ...(t.extra_clauses || []).map((text) => ({ text, on: true })),
  ];
}

/** clauses·extra_clauses 도 함께 맞춰 둔다 — 행을 모르는 쪽(옛 서버)도 같은 문장을 고르게. */
export function withClauseRows(t: QuotationTerms, rows: TermRow[]): QuotationTerms {
  return {
    ...t,
    clause_rows: rows,
    clauses: rows.filter((r) => r.id && r.on).map((r) => r.id as string),
    extra_clauses: rows.filter((r) => !r.id && r.on && (r.text || "").trim()).map((r) => (r.text || "").trim()),
  };
}
