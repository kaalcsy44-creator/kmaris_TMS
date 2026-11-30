"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import AuthGate from "./AuthGate";
import TopNav from "./TopNav";
import DriveSaveHost from "./common/DriveSaveHost";
import { can, isAdmin } from "@/lib/auth";
import { useTodayFxReady } from "@/lib/todayFx";
import type { PermModule } from "@/lib/auth";
import { isPartnerPopup } from "@/lib/partnerPopup";

// active 키 → 권한 모듈(동일). 가드 대상 메뉴 목록.
const NAV_MODULES: PermModule[] = [
  "dashboard", "progress", "rfq", "po", "documents", "ar", "finance", "marketing", "settings",
];
// 열람 권한이 있는 첫 메뉴로 보낸다(차단된 페이지 접근 시). RFQ·P/O·Documents·AR 은
// 프로젝트 팝업의 단계별 작업으로 통합되어 전용 페이지가 없으므로, 그 권한만 있는
// 사용자는 프로젝트 목록으로 보낸다(단계 작업은 모두 거기서 수행).
function firstAllowed(): string {
  const order: { key: PermModule; href: string }[] = [
    { key: "dashboard", href: "/" },
    { key: "progress", href: "/project" },
    { key: "rfq", href: "/project" },
    { key: "po", href: "/project" },
    { key: "documents", href: "/project" },
    { key: "ar", href: "/project" },
    { key: "finance", href: "/finance" },
    { key: "marketing", href: "/marketing" },
    { key: "schedule", href: "/schedule" },
  ];
  const hit = order.find((o) => can(o.key, "view"));
  return hit ? hit.href : "/login";
}

/**
 * Authed layout shell: top navy nav bar + main content area below.
 * `active` is the nav item key (= permission module).
 */
export default function AppShell({
  active,
  perm,
  children,
  wide = false,
  fill = false,
}: {
  active: string;
  /** 열람 가드에 쓸 권한 모듈. 생략하면 active 를 모듈로 본다(TopNav 의 perm 과 같은 규칙).
   *  active 가 권한 모듈이 아닌 화면(예: projects)은 반드시 이걸 줘야 한다 — 안 주면
   *  NAV_MODULES 에 없어서 가드가 통째로 건너뛰어진다. */
  perm?: PermModule;
  children: React.ReactNode;
  wide?: boolean;
  /** 화면 높이를 채우는 페이지 — 페이지가 통째로 길어지는 대신 표 상자 안에서 굴린다.
   *  넓은 표에서 가로 스크롤 막대가 화면 안(표 아래)에 머물게 하려는 것이다: 페이지가
   *  길면 그 막대는 문서 맨 아래라 잘린 오른쪽 칸을 굴려 볼 방법이 눈에 띄지 않는다. */
  fill?: boolean;
}) {
  return (
    <AuthGate>
      <ShellInner active={active} perm={perm} wide={wide} fill={fill}>
        {children}
      </ShellInner>
    </AuthGate>
  );
}

/** AuthGate(권한 로드 완료) 내부에서만 마운트 → 최신 권한으로 열람 가드. */
function ShellInner({
  active,
  perm,
  wide,
  fill,
  children,
}: {
  active: string;
  perm?: PermModule;
  wide: boolean;
  fill: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const mod = (perm ?? active) as PermModule;
  const guarded = NAV_MODULES.includes(mod);
  const settingsOk =
    mod === "settings" ? isAdmin() || can("settings", "view") : true;
  const allowed = !guarded || (can(mod, "view") && settingsOk);
  // 오늘자 환율이 기본 환율로 올라간 뒤에 화면을 띄운다(하루 첫 진입에만 잠깐 기다린다).
  const fxReady = useTodayFxReady();

  useEffect(() => {
    if (!allowed) router.replace(firstAllowed());
  }, [allowed, router]);

  if (!allowed) return <div className="state">Redirecting…</div>;
  if (!fxReady) return <div className="state">Loading…</div>;

  // 회사 정보 팝업 창(?popup=1)에는 상단 메뉴를 걸지 않는다 — 회사 창 하나만 보이는 자리다.
  // ShellInner 는 AuthGate 뒤 클라이언트에서만 그려져 주소를 바로 읽어도 된다.
  const popup = isPartnerPopup();

  return (
    <div className={`shell${popup ? " shell-popup" : ""}`}>
      {popup ? null : <TopNav active={active} />}
      <main className="shell-main">
        <div className={`page${wide ? " page-wide" : ""}${fill ? " page-fill" : ""}`}>
          {children}
        </div>
      </main>
      <DriveSaveHost />
    </div>
  );
}

/**
 * Page title header — 상단 네비게이션이 이미 현재 페이지를 표시하므로 제목 바는 비표시.
 * (호출부 호환을 위해 시그니처는 유지하고 아무것도 렌더하지 않는다.)
 */
export function SectionHead(_props: { title: string; sub?: string }) {
  return null;
}
