/**
 * 고객 P/O 순번 — 한 딜(같은 선박·같은 RFQ)에 P/O 가 여러 건 오면 P-080-1, P-080-2 로 부른다.
 *
 * 순번은 등록 순서(오더 id 오름차순)다. 화면의 P/O 칩은 P/O 번호 순으로 서지만, 사람이
 * "두 번째 발주"라고 말하는 순서는 들어온 순서다. P/O 가 하나뿐인 딜은 순번을 붙이지 않는다.
 */
export function orderSeqMap(orders: { id: number }[]): Map<number, number> {
  const ids = [...new Set(orders.map((o) => o.id))].sort((a, b) => a - b);
  return new Map(ids.map((id, i) => [id, i + 1]));
}

/** "P-080(261103)" → "P-080" */
export function projectBase(projectNo: string | null | undefined): string {
  return (projectNo || "").replace(/\s*\(.*\)\s*$/, "").trim();
}

/** 오더 순번 이름 — P/O 가 2건 이상일 때만 "P-080-2", 아니면 "". */
export function orderSeqLabel(
  orders: { id: number }[],
  orderId: number,
  projectNo: string | null | undefined
): string {
  if (orders.length < 2) return "";
  const n = orderSeqMap(orders).get(orderId);
  const base = projectBase(projectNo);
  return n ? `${base || "#"}-${n}` : "";
}
