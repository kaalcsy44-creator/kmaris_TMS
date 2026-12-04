// 여러 공급사 견적을 한 장의 고객 견적으로 — 줄마다 "이 원가는 어디서 왔나"를 적어 둔다.
//
// 보통은 공급사 견적 한 장이 고객 견적 한 장이 된다. 그런데 A/E·보일러·소화장치·펌프를
// 한 통에 묻는 문의처럼, 물어볼 곳이 처음부터 여럿인 건이 있다. 세 곳이 서로 다른 품목을
// 보내오고, 그래도 고객이 받는 견적서는 여전히 한 장이어야 한다. 여태 4단계의 "Load
// Vendor quote"는 고른 견적 한 장으로 품목표를 통째로 갈아 끼웠다 — 두 번째 견적을
// 부르면 첫 번째가 사라졌고, 그래서 두 번째부터는 손으로 옮겨 적어야 했다.
//
// 그래서 출처를 문서의 성질이 아니라 줄의 성질로 옮긴다(CustomerQuoteItem.src_vq_id).
// 문서 한 장에 벤더 하나를 매다는 옛 링크(Quotation.vendor_quote_id)는 출처가 하나일
// 때만 이어 두고 여럿이면 비운다 — 셋 중 하나만 적어 두면 나머지 둘이 없던 일이 된다.
//
// 이 파일은 셈만 한다(순수 함수 · node --test). 환율 환산·마진 계산은 부르는 쪽에 둔다.

import type { CustomerQuoteItem } from "@/lib/types";

// 옵션 구분행 판정(lib/quoteOptions.ts OPTION_ROW_KIND 와 같은 규칙). 이 파일은 node --test
// 로 곧장 돌려야 해서 값(runtime) import 없이 타입만 들여온다 — 규칙 한 줄을 여기 적어 둔다.
const isOptionRow = (it: { row_kind?: string | null }) => String(it?.row_kind || "") === "option";

/** 지금 이 견적의 원가가 어느 공급사 견적들에서 왔는지 — 한 출처당 한 줄. */
export type CostSource = {
  vq_id: number;
  vendor: string;
  vq_no: string;
  /** 출처 견적 자신의 통화(환산 전). 문서 원가 통화와 다를 수 있다. */
  currency: string;
  /** 이 출처에서 온 품목 줄 수. */
  lines: number;
  /** 이 출처 줄들의 매입 합계 — 문서의 원가 통화 기준(원가 × 수량). */
  cost: number;
  /** 이 출처 줄 중 벤더 할인(src_discount_pct)을 원가에 반영한 줄 수와 그 비율. */
  discounted: number;
  discount_pct: number;
};

/** 줄을 알아보는 이름. 라인 ID 가 있으면 그것이 정본이고, 없는 줄(파일에서 읽어 온
 *  옛 견적·손으로 친 줄)은 품번으로, 품번도 없으면 품명으로 가늠한다. */
export function lineKey(it: Pick<CustomerQuoteItem, "lid" | "part_no" | "description">): string {
  const lid = String(it.lid || "").trim();
  if (lid) return `lid:${lid}`;
  const part = String(it.part_no || "").trim().toLowerCase().replace(/\s+/g, "");
  if (part) return `part:${part}`;
  return `desc:${String(it.description || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** 품목 줄만 — 옵션 구분행은 제목 한 줄이라 세지도, 겹치는지 보지도 않는다. */
const itemRows = (items: readonly CustomerQuoteItem[]) => (items || []).filter((it) => !isOptionRow(it));

/** 이 견적에 실려 있는 원가 출처들 — 줄에 적힌 순서(처음 나온 순)로 선다. */
export function costSources(items: readonly CustomerQuoteItem[]): CostSource[] {
  const out: CostSource[] = [];
  const at = new Map<number, CostSource>();
  itemRows(items).forEach((it) => {
    const id = Number(it.src_vq_id || 0);
    if (!id) return;
    let src = at.get(id);
    if (!src) {
      src = {
        vq_id: id,
        vendor: it.src_vendor || "",
        vq_no: it.src_vq_no || "",
        currency: (it.src_currency || "").toUpperCase(),
        lines: 0,
        cost: 0,
        discounted: 0,
        discount_pct: 0,
      };
      at.set(id, src);
      out.push(src);
    }
    src.lines += 1;
    src.cost += Number(it.cost_price || 0) * Number(it.qty || 1);
    const d = Number(it.src_discount_pct || 0);
    if (d > 0) {
      src.discounted += 1;
      src.discount_pct = d;
    }
  });
  return out;
}

/** 출처가 적혀 있지 않은 줄 수 — 손으로 친 줄, 또는 출처를 적기 전에 만든 옛 견적. */
export function manualLines(items: readonly CustomerQuoteItem[]): number {
  return itemRows(items).filter((it) => !Number(it.src_vq_id || 0)).length;
}

/** 옛 문서 링크(Quotation.vendor_quote_id)에 적어 둘 값 — 출처가 딱 하나일 때만 그 하나.
 *  여럿이면 null: 셋 중 하나만 문서에 매달면 나머지 둘이 없던 일이 된다. */
export function soleSourceId(items: readonly CustomerQuoteItem[]): number | null {
  const src = costSources(items);
  return src.length === 1 ? src[0].vq_id : null;
}

export function hasSource(items: readonly CustomerQuoteItem[], vqId: number): boolean {
  return itemRows(items).some((it) => Number(it.src_vq_id || 0) === Number(vqId));
}

/** 한 출처에서 온 줄을 모두 걷어낸다 — 잘못 부른 견적을 한 번에 되돌리는 길. */
export function withoutSource(
  items: readonly CustomerQuoteItem[],
  vqId: number
): CustomerQuoteItem[] {
  return (items || []).filter((it) => Number(it.src_vq_id || 0) !== Number(vqId));
}

export type AppendResult = {
  items: CustomerQuoteItem[];
  /** 새로 붙은 품목 줄 수. */
  added: number;
  /** 값이 비어 있던 자리에 원가가 들어찬 줄 수(자리는 그대로, 값만 채워진다). */
  filled: number;
  /** 이미 값이 있는 줄이라 건너뛴 줄들의 품번(또는 품명) — 무엇이 빠졌는지 말해 주기 위함. */
  skipped: string[];
};

/** 값이 아직 안 들어온 자리인가 — 딜의 품목으로 미리 깔아 둔 빈 줄(원가 0·출처 없음).
 *  4단계 편집기는 문의서의 품목을 원가 0 으로 먼저 깔아 두므로, 벤더 견적을 부르면 그
 *  줄들이 "이미 있는 줄"로 보여 통째로 건너뛰는 일이 생긴다. 빈 자리는 채워야 한다. */
function isPlaceholder(it: CustomerQuoteItem): boolean {
  return !Number(it.src_vq_id || 0) && !Number(it.cost_price || 0);
}

const vendorKey = (v: string | undefined) => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");

/** 이미 있는 줄(there)과 같은 품목인 들어오는 줄(it)이 같은 업체가 준 대안인가.
 *  justLoaded: there 가 이번 불러오기에서 같은 견적서로부터 막 실린 줄. */
function isSameVendorAlternative(there: CustomerQuoteItem, it: CustomerQuoteItem, justLoaded: boolean): boolean {
  const a = Number(there.src_vq_id || 0);
  const b = Number(it.src_vq_id || 0);
  if (!a || !b) return false;
  if (a === b) return justLoaded;   // 같은 견적서: 방금 실은 줄의 대안이면 싣고, 다시 부른 거면 건너뜀
  const va = vendorKey(there.src_vendor);
  return !!va && va === vendorKey(it.src_vendor);
}

/** 들어오는 줄을 현재 품목표에 싣는다.
 *
 * 같은 줄(같은 라인 ID·같은 품번)이 이미 있으면 — 그 줄이 값이 비어 있는 자리였으면
 * 제자리에서 채우고, 값이 이미 있으면 건너뛴다. 한 줄은 한 곳에서 사기 때문이다. 두 곳이
 * 같은 줄에 값을 줬을 때 어디서 살지는 3단계 채택 매트릭스가 정할 일이지, 여기서 같은
 * 줄을 두 줄로 늘려 둘 일이 아니다. 새 줄은 표 뒤에 붙는다.
 *
 * 다만 **같은 업체**가 준 줄끼리는 겹친 게 아니라 고를 거리다 — 모두 싣는다.
 *   · 한 견적서 안의 대안 줄("Low + High" / "Low only") — WELTEC 3줄 중 2줄만 실리던 것
 *   · 같은 업체의 다른 견적서(사양·조건이 다른 두 번째 견적) — DESMI 두 건 중 한 건만
 *     실리던 것
 * 같은 견적서를 다시 부른 경우(이미 실린 출처)만 건너뛴다 — 그건 같은 줄이 두 번 서는 것이다. */
export function appendItems(
  existing: readonly CustomerQuoteItem[],
  incoming: readonly CustomerQuoteItem[]
): AppendResult {
  const items = [...(existing || [])];
  // 같은 줄을 되찾는 색인 — 채워 넣을 자리를 제자리에서 고쳐 쓰기 위해 위치까지 기억한다.
  const at = new Map<string, number>();
  items.forEach((it, i) => {
    if (isOptionRow(it)) return;
    const key = lineKey(it);
    if (!at.has(key)) at.set(key, i);
  });
  const skipped: string[] = [];
  let added = 0;
  let filled = 0;
  // 이번에 새로 실은 줄의 출처 — 같은 견적서의 다음 줄이 같은 품목이면 그건 대안이다.
  const freshSrc = new Map<number, number>();
  (incoming || []).forEach((it) => {
    if (isOptionRow(it)) {
      items.push(it);
      return;
    }
    const key = lineKey(it);
    const hit = at.get(key);
    const src = Number(it.src_vq_id || 0);
    if (hit !== undefined && src && isSameVendorAlternative(items[hit], it, freshSrc.get(hit) === src)) {
      freshSrc.set(items.length, src);
      items.push(it);
      added += 1;
      return;
    }
    if (hit !== undefined) {
      const there = items[hit];
      if (!isPlaceholder(there)) {
        skipped.push(it.part_no || it.description || key);
        return;
      }
      // 자리(순서·수량·라인 ID·분류)는 딜이 정한 것이고, 값(원가·납기·출처)은 벤더가 준 것이다.
      items[hit] = {
        ...there,
        ...it,
        qty: Number(there.qty || it.qty || 1),
        unit: there.unit || it.unit,
        lid: there.lid || it.lid || "",
        category_id: there.category_id ?? it.category_id ?? null,
      };
      if (src) freshSrc.set(hit, src);
      filled += 1;
      return;
    }
    at.set(key, items.length);
    if (src) freshSrc.set(items.length, src);
    items.push(it);
    added += 1;
  });
  return { items, added, filled, skipped };
}

/** 합칠 때 알려야 할 것들 — 화면이 한 줄로 풀어 쓴다. */
export type MergeNotice = {
  /** 환산한 줄 수(출처 통화 ≠ 문서 원가 통화). */
  converted: number;
  /** 빈 자리에 값이 들어찬 줄 수. */
  filled: number;
  /** 겹쳐서 건너뛴 줄. */
  skipped: string[];
  /** 옵션 구분행이 걸린 합치기 — 옵션 경계가 흐트러질 수 있어 사람이 봐야 한다. */
  options: boolean;
};

export function mergeMessage(
  added: number,
  sources: { vendor: string; vq_no: string }[],
  notice: MergeNotice,
  costCurrency: string
): string {
  const who = sources.map((s) => `${s.vendor || "—"}(${s.vq_no || "—"})`).join(" · ");
  const n = added + notice.filled;
  const parts = [`Loaded ${n} line(s) from ${sources.length} vendor quote(s): ${who}.`];
  if (notice.filled > 0) {
    parts.push(`${notice.filled} of them landed on rows that were already in the list.`);
  }
  if (notice.converted > 0) {
    parts.push(`${notice.converted} line(s) converted to ${costCurrency.toUpperCase()} at the FX rate above.`);
  }
  if (notice.skipped.length > 0) {
    parts.push(`Already in this quotation, so skipped: ${notice.skipped.join(", ")}.`);
  }
  if (notice.options) {
    parts.push("This list carries option dividers — check that the merged lines sit under the option you meant.");
  }
  return parts.join(" ");
}

/** 출처를 줄에 적기 전에 저장된 견적에, 문서에 걸려 있던 링크를 줄로 옮겨 적는다.
 *
 * 옛 편집기는 벤더 견적 한 장을 골라 품목표를 통째로 채웠고, 어느 견적이었는지는 문서
 * 한 곳(Quotation.vendor_quote_id)에만 적혔다. 그 링크를 화면에서 걷어내면 이미 저장된
 * 견적서는 매입처를 잃는다 — 그래서 열 때 그 견적의 줄과 맞춰 보고, **실제로 맞는 줄에만**
 * 출처를 적는다(맞지 않는 줄은 손으로 넣었거나 다른 데서 온 줄이므로 건드리지 않는다).
 *
 * 값은 건드리지 않는다. 환산 앵커(src_cost)는 통화가 같고 원가가 벤더의 숫자와 똑같을
 * 때에만 단다 — 그 뒤로 사람이 고친 원가를 환율 변경이 되돌려 놓아서는 안 된다.
 */
export function attributeLegacySource(
  items: readonly CustomerQuoteItem[],
  quote: {
    id: number;
    vendor: string;
    vendor_quote_no: string;
    currency: string;
    items: readonly { lid?: string; part_no?: string; description?: string; cost_price?: number | null }[];
  },
  docCostCurrency: string
): { items: CustomerQuoteItem[]; stamped: number } {
  const cur = (quote.currency || "").toUpperCase();
  const at = new Map<string, { cost_price?: number | null }>();
  (quote.items || []).forEach((it) => {
    const key = lineKey({ lid: it.lid, part_no: it.part_no || "", description: it.description || "" });
    if (!at.has(key)) at.set(key, it);
  });
  let stamped = 0;
  const out = (items || []).map((it) => {
    if (isOptionRow(it) || Number(it.src_vq_id || 0)) return it;
    const hit = at.get(lineKey(it));
    if (!hit) return it;
    stamped += 1;
    const same = cur === (docCostCurrency || "").toUpperCase()
      && Number(hit.cost_price || 0) === Number(it.cost_price || 0);
    return {
      ...it,
      src_vq_id: quote.id,
      src_vendor: quote.vendor || "",
      src_vq_no: quote.vendor_quote_no || "",
      src_currency: cur,
      src_cost: same ? Number(hit.cost_price || 0) : null,
    };
  });
  return { items: stamped ? out : [...(items || [])], stamped };
}

/** USD↔KRW 만 환산할 수 있다(convertCurrency 와 같은 규칙). 그 밖의 통화쌍은 환율이
 *  없어 숫자가 그대로 통과하므로, 조용히 틀린 원가가 되기 전에 막아야 한다. */
export function costConvertible(from: string | undefined, to: string | undefined): boolean {
  const f = (from || "").toUpperCase();
  const t = (to || "").toUpperCase();
  if (!f || !t || f === t) return true;
  return (f === "USD" && t === "KRW") || (f === "KRW" && t === "USD");
}

// ── 출처 다시 맞추기(Sync from vendor quote) ──────────────────────────────────
// 4단계 줄은 불러올 때 벤더 견적 줄을 베껴 온 것이라, 그 뒤 3단계에서 L번호·품명·납기를
// 고쳐도 여기엔 넘어오지 않는다. 다시 불러오면 원가·마진까지 갈려 버리므로, 출처 줄과
// 다시 짝지어 **글자 칸만** 새로 가져온다. 값(원가·마진·단가·수량)은 건드리지 않는다.

/** 다시 가져오는 칸 — 고객에게 나가는 글자들. */
export const SYNC_FIELDS = ["lid", "lids", "description", "lead_time", "remark"] as const;
export type SyncField = (typeof SYNC_FIELDS)[number];

export type SyncChange = {
  /** 품목표 안의 자리(items 인덱스). */
  index: number;
  vendor: string;
  vq_no: string;
  fields: { key: SyncField; from: string; to: string }[];
  /** 새 L번호가 다른 줄과 겹친다 — 같은 L의 줄은 대안(합계엔 한 줄만)으로 묶인다. */
  warn?: string;
};

type SrcLine = { lid?: string; lids?: string[]; part_no?: string; description?: string;
                 lead_time?: string; remark?: string; row_kind?: string | null };

// lib/quoteOptions isChargeRow 와 같은 규칙(이 파일은 node --test 로 돌아 값 import 를 하지 않는다).
const CHARGE_LIKE =
  /\b(freight|shipping|courier|forwarding|postage)\b|\b(delivery|packing|packaging|handling|crating|transport(?:ation)?|insurance|bank|express)\s+(cost|costs|charge|charges|fee|fees)\b|운임|배송비|택배비|포장비|운송비|운반비|수수료/i;
const isChargeLike = (it: CustomerQuoteItem) =>
  it.charge === true || (it.charge !== false && CHARGE_LIKE.test(String(it.description || "")));

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const lidsText = (it: { lid?: string; lids?: string[] | null }) =>
  (it.lids && it.lids.length > 1 ? it.lids : [it.lid || ""]).filter(Boolean).join(", ");

/** 출처 줄 짝짓기 점수 — 품번 3, 품명 2, L번호 2. 2점 미만이면 같은 줄로 보지 않는다. */
function matchScore(it: CustomerQuoteItem, s: SrcLine): number {
  let n = 0;
  const p = norm(it.part_no).replace(/\s+/g, "");
  if (p && p === norm(s.part_no).replace(/\s+/g, "")) n += 3;
  const d = norm(it.description);
  if (d && d === norm(s.description)) n += 2;
  const l = String(it.lid || "").trim();
  if (l && l === String(s.lid || "").trim()) n += 2;
  return n;
}

/** 출처가 적힌 줄마다 그 벤더 견적의 줄을 다시 찾아, 글자 칸이 달라진 것만 모은다.
 *  한 출처 줄은 한 번만 짝이 된다(같은 품목의 대안 줄이 한 줄에 몰리지 않게). */
export function sourceChanges(
  items: readonly CustomerQuoteItem[],
  quotes: readonly { id: number; vendor: string; vendor_quote_no: string; items: readonly SrcLine[] }[]
): { changes: SyncChange[]; unmatched: number; missing: number } {
  const byId = new Map(quotes.map((q) => [Number(q.id), q]));
  const pairs: { i: number; j: number; q: number; score: number }[] = [];
  let missing = 0;
  const linked = new Set<number>();
  (items || []).forEach((it, i) => {
    const qid = Number(it.src_vq_id || 0);
    if (!qid || isOptionRow(it)) return;
    linked.add(i);
    const q = byId.get(qid);
    if (!q) { missing += 1; return; }
    (q.items || []).forEach((s, j) => {
      if (isOptionRow(s)) return;
      const score = matchScore(it, s);
      if (score >= 2) pairs.push({ i, j, q: qid, score });
    });
  });
  pairs.sort((a, b) => b.score - a.score || a.i - b.i || a.j - b.j);
  const usedItem = new Set<number>();
  const usedSrc = new Set<string>();
  const hit = new Map<number, SrcLine>();
  for (const p of pairs) {
    const sk = `${p.q}:${p.j}`;
    if (usedItem.has(p.i) || usedSrc.has(sk)) continue;
    usedItem.add(p.i);
    usedSrc.add(sk);
    hit.set(p.i, byId.get(p.q)!.items[p.j]);
  }
  const changes: SyncChange[] = [];
  hit.forEach((s, i) => {
    const it = items[i];
    const fields: SyncChange["fields"] = [];
    const want = {
      lid: String(s.lid || "").trim(),
      lids: s.lids && s.lids.length > 1 ? lidsText(s) : "",
      description: String(s.description || ""),
      lead_time: String(s.lead_time || ""),
      remark: String(s.remark || ""),
    };
    const have = {
      lid: String(it.lid || "").trim(),
      lids: it.lids && it.lids.length > 1 ? lidsText(it) : "",
      description: String(it.description || ""),
      lead_time: String(it.lead_time || ""),
      remark: String(it.remark || ""),
    };
    for (const k of SYNC_FIELDS) {
      // L번호는 출처가 비어 있으면 지우지 않는다 — 딜이 붙인 이름을 벤더 견적의 빈칸이 지우면 안 된다.
      if (k === "lid" && !want.lid) continue;
      if (k === "lids" && !want.lid) continue;
      if (want[k].trim() !== have[k].trim()) fields.push({ key: k, from: have[k], to: want[k] });
    }
    if (!fields.length) return;
    const q = byId.get(Number(it.src_vq_id))!;
    let warn: string | undefined;
    // 부대비용 줄(운임 등)은 L번호가 겹쳐도 대안으로 묶이지 않는다 — 경고할 일이 아니다.
    if (want.lid && want.lid !== have.lid && !isChargeLike(it)) {
      const other = items.findIndex((x, n) => n !== i && !isOptionRow(x) && String(x.lid || "").trim() === want.lid);
      if (other >= 0)
        warn = `${want.lid} is already on another row (${items[other].description || items[other].part_no || "—"}) — rows sharing a line are grouped as alternatives, so only one of them counts in the Total.`;
    }
    changes.push({ index: i, vendor: q.vendor || "", vq_no: q.vendor_quote_no || "", fields, warn });
  });
  changes.sort((a, b) => a.index - b.index);
  return { changes, unmatched: linked.size - hit.size - missing, missing };
}

/** 고른 변경만 품목표에 입힌다(값 칸은 그대로). */
export function applySourceChanges(
  items: readonly CustomerQuoteItem[],
  changes: readonly SyncChange[]
): CustomerQuoteItem[] {
  const out = [...(items || [])];
  for (const c of changes) {
    const next: CustomerQuoteItem = { ...out[c.index] };
    for (const f of c.fields) {
      if (f.key === "lids") {
        const arr = f.to.split(",").map((x) => x.trim()).filter(Boolean);
        if (arr.length > 1) next.lids = arr;
        else delete next.lids;
      } else {
        next[f.key] = f.to;
      }
    }
    // 대표 L번호만 바뀌고 lids 가 그대로면 대표가 어긋난다 — 단일 라인으로 돌아갔으면 lids 를 걷는다.
    if (next.lids && next.lids[0] !== next.lid) delete next.lids;
    out[c.index] = next;
  }
  return out;
}
