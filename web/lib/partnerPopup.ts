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
  const href = partnerPopupHref(side, n);
  const w = Math.min(1180, window.screen.availWidth - 80);
  const h = Math.min(900, window.screen.availHeight - 80);
  const left = Math.max(0, Math.round((window.screen.availWidth - w) / 2));
  const top = Math.max(0, Math.round((window.screen.availHeight - h) / 2));
  // 창 이름을 고정해 두면 다른 회사를 눌러도 같은 팝업 하나에서 바뀐다(창이 쌓이지 않게).
  let win: Window | null = null;
  try {
    win = window.open(href, "kmaris-partner", `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  } catch {
    win = null;
  }
  if (win) {
    win.focus();
    return;
  }
  // 브라우저가 팝업을 막으면 window.open 이 null 을 돌려주고 아무 일도 일어나지 않는다
  // (눌러도 반응 없는 링크로 보였다). 그때는 같은 화면 위에 같은 주소를 띄운다.
  openPartnerOverlay(href);
}

const OVERLAY_ID = "kmaris-partner-overlay";
const CLOSE_MSG = "kmaris-partner-close";

function closePartnerOverlay(): void {
  document.getElementById(OVERLAY_ID)?.remove();
  window.removeEventListener("keydown", onOverlayKey, true);
  window.removeEventListener("message", onOverlayMessage);
}

function onOverlayKey(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  // 뒤에 깔린 딜 창까지 Esc 로 닫히지 않게 여기서 멈춘다.
  e.stopPropagation();
  e.preventDefault();
  closePartnerOverlay();
}

function onOverlayMessage(e: MessageEvent): void {
  if (e.origin !== window.location.origin) return;
  if (e.data && e.data.type === CLOSE_MSG) closePartnerOverlay();
}

/** 팝업이 막혔을 때 — 화면 위 겹창(iframe)에 회사 정보 화면을 띄운다. */
function openPartnerOverlay(href: string): void {
  const cur = document.getElementById(OVERLAY_ID);
  const frame = cur?.querySelector("iframe");
  if (frame) {
    frame.src = href; // 이미 떠 있으면 회사만 바꾼다
    return;
  }
  const back = document.createElement("div");
  back.id = OVERLAY_ID;
  back.style.cssText =
    "position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.45);" +
    "display:flex;align-items:center;justify-content:center;";
  back.addEventListener("mousedown", (e) => {
    if (e.target === back) closePartnerOverlay();
  });
  const box = document.createElement("div");
  box.style.cssText =
    "position:relative;width:min(1180px,calc(100vw - 32px));height:min(900px,calc(100vh - 32px));" +
    "background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35);";
  const x = document.createElement("button");
  x.type = "button";
  x.textContent = "×";
  x.title = "Close (Esc)";
  x.setAttribute("aria-label", "Close company info");
  x.style.cssText =
    "position:absolute;top:6px;right:8px;z-index:2;width:28px;height:28px;border:0;border-radius:6px;" +
    "background:rgba(255,255,255,.9);font-size:20px;line-height:1;cursor:pointer;color:#334155;";
  x.addEventListener("click", closePartnerOverlay);
  const ifr = document.createElement("iframe");
  ifr.src = href;
  ifr.title = "Company info";
  ifr.style.cssText = "width:100%;height:100%;border:0;display:block;";
  box.append(ifr, x);
  back.append(box);
  document.body.append(back);
  window.addEventListener("keydown", onOverlayKey, true);
  window.addEventListener("message", onOverlayMessage);
}

/** 지금 화면이 회사 정보 팝업 창인가(?popup=1). */
export function isPartnerPopup(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("popup") === "1";
}

/** 회사 창을 닫을 때 — 팝업 창이면 창째 닫는다. 팝업이 아니면 아무것도 안 한다. */
export function closePartnerPopup(): void {
  if (!isPartnerPopup()) return;
  // 겹창(iframe) 안이면 바깥 화면에 닫아 달라고 알린다 — iframe 은 스스로 창을 닫을 수 없다.
  if (window.parent !== window) {
    window.parent.postMessage({ type: CLOSE_MSG }, window.location.origin);
    return;
  }
  window.close();
}
