// 거래선 회사 정보 창을 작은 팝업 창으로 띄운다 — 딜 화면에서 공급사 이름을 눌렀을 때
// Partners 메뉴까지 가서 찾지 않아도 되게.
//
// 회사 정보 창(CompanyInfoModal)은 명부 표와 한 몸이라(저장 뒤 다시 읽기·옆 회사로
// 넘기기를 표가 쥐고 있다) 따로 떼지 않고, Partners 화면을 ?company= 딥링크로 열어
// 그 창을 띄운다. ?popup=1 이면 상단 메뉴·탭을 감추고, 회사 창을 닫으면 팝업도 닫는다.

export type PartnerSide = "customers" | "vendors" | "makers";

export function partnerPopupHref(side: PartnerSide, name: string): string {
  return `/partners?side=${side}&company=${encodeURIComponent(name)}&popup=1`;
}

export function openPartnerPopup(side: PartnerSide, name: string): void {
  const n = (name || "").trim();
  if (!n) return;
  const w = Math.min(1180, window.screen.availWidth - 80);
  const h = Math.min(900, window.screen.availHeight - 80);
  const left = Math.max(0, Math.round((window.screen.availWidth - w) / 2));
  const top = Math.max(0, Math.round((window.screen.availHeight - h) / 2));
  // 창 이름을 고정해 두면 다른 회사를 눌러도 같은 팝업 하나에서 바뀐다(창이 쌓이지 않게).
  const win = window.open(
    partnerPopupHref(side, n),
    "kmaris-partner",
    `popup=yes,width=${w},height=${h},left=${left},top=${top}`
  );
  if (win) win.focus();
}

/** 지금 화면이 회사 정보 팝업 창인가(?popup=1). */
export function isPartnerPopup(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("popup") === "1";
}

/** 회사 창을 닫을 때 — 팝업 창이면 창째 닫는다. 팝업이 아니면 아무것도 안 한다. */
export function closePartnerPopup(): void {
  if (isPartnerPopup()) window.close();
}
