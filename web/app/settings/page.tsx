"use client";

import { Fragment, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  createSettingsCustomer,
  createSettingsItem,
  createSettingsUser,
  createSettingsVendor,
  createSettingsVessel,
  changeMyPassword,
  deleteSettingsCustomer,
  deleteSettingsItem,
  deleteSettingsUser,
  deleteSettingsVendor,
  deleteSettingsVessel,
  fetchCompanyProfile,
  fetchCustomers,
  fetchSettingsCustomers,
  fetchSettingsItems,
  fetchSettingsUsers,
  fetchSettingsMakers,
  createSettingsMaker,
  updateMakerCompanyInfo,
  updateSettingsMaker,
  deleteSettingsMaker,
  fetchSettingsVendors,
  transferPartners,
  deletePartners,
  fetchVendorCategorySuggestions,
  fetchVendorTagSuggestions,
  fetchSettingsVessels,
  lookupVessel,
  fetchSanctionsStatus,
  parseBusinessCard,
  fetchSiteProfile,
  updateCompanyProfile,
  updateCustomerCompanyInfo,
  fetchCustomerRoleSuggestions,
  updateVendorCompanyInfo,
  updateSettingsCustomer,
  updateSettingsItem,
  updateSettingsUser,
  updateSettingsVendor,
  updateSettingsVessel,
  fetchSettingsConsultants,
  createSettingsConsultant,
  updateSettingsConsultant,
  deleteSettingsConsultant,
  fetchRolePermissions,
  updateRolePermissions,
  fetchItemCategories,
  createItemCategory,
  updateItemCategory,
  deleteItemCategory,
  fetchItemLedger,
  fetchItemPriceHistory,
  purgeUnusedItems,
  rebuildItemLedger,
  assignItemLedgerCategory,
  assignItemLedgerCategoryBulk,
  previewAutoClassify,
  previewAutoClassifyFor,
  applyAutoClassify,
  fetchEmailTemplates,
  saveEmailTemplate,
  deleteEmailTemplate,
  previewEmailTemplate,
  fetchEmailSignature,
  saveEmailSignature,
  previewEmailSignature,
} from "@/lib/api";
import type { SettingsMaker } from "@/lib/types";
import type { SanctionsStatus, VesselLookupResult, CustomerRoleSuggestion } from "@/lib/api";
import { CUSTOMER_ROLES, RoleBadges, RolePicker, mergeRoles } from "@/components/common/CustomerRoles";
import type {
  PermissionsConfig,
  RolePermRow,
  EmailTemplatesData,
  CompanyInfoSave,
  CompanyInfoSaved,
  SignatureFields,
  VendorCategorySuggestion,
  PrintBook,
  PartnerImportKind,
} from "@/lib/api";
import type { PermGrid } from "@/lib/auth";
import { toggleBold, onBoldKey } from "@/lib/mdEdit";
import type {
  BusinessCardOcr,
  SiteProfile,
  CompanyProfile,
  CustomerOption,
  SettingsCustomer,
  SettingsItem,
  ItemCategory,
  ItemLedger,
  ItemLedgerRow,
  ItemLedgerPrice,
  AutoCategoryProposal,
  ItemPriceRow,
  SettingsUser,
  SettingsVendor,
  SettingsVessel,
  SettingsConsultant,
} from "@/lib/types";
import { getUser, isAdmin, can } from "@/lib/auth";
import AppShell, { SectionHead } from "@/components/AppShell";
import Modal from "@/components/common/Modal";
import PrintListButton from "@/components/common/PrintListModal";
import PartnerImportButton from "@/components/common/PartnerImportModal";
import { invalidateCustomerLogos } from "@/lib/customerLogos";
import { invalidateVendorLogos } from "@/lib/vendorLogos";
import { invalidateCache } from "@/lib/useCachedData";
import { downscaleImageFile, fileToLogoDataUrl, imageFromClipboard } from "@/lib/imagePaste";
import { PAYMENT_TERMS_PRESETS } from "@/lib/terms";
import ComboBox from "@/components/common/ComboBox";
import { useColumnLayout } from "@/components/common/useColumnLayout";
import { ColumnResizer, dragHandleProps } from "@/components/common/tableLayout";
import { invalidateMasterCategories } from "@/components/common/CategoryCell";
import { CategoryBadges, CategoryTagPicker, useVendorCategoryOptions } from "@/components/common/CategoryTags";
import { tagAutofill } from "@/lib/tagAutofill";
import { MakerBadges, MakerPickBadge, MakerTagPicker, useMakerOptions } from "@/components/common/MakerCell";
import { AgencyBadges, AgencyTagPicker } from "@/components/common/AgencyPicker";
import { WebsiteScanPanel } from "@/components/common/WebsiteScanPanel";
import VendorTagSuggestions from "@/components/common/VendorTagSuggestions";
import CompanyProjects from "@/components/common/CompanyProjects";
import { LookupNote, SanctionBadge, SanctionStatus, VesselLookupButton } from "@/components/common/VesselSanctions";
import type { VendorTagSuggestion } from "@/lib/types";
import RegionCombo from "@/components/common/RegionPicker";
// 목록의 상대처는 다른 화면과 같은 모양(로고 + 이름)으로 — 같은 회사를 두 표기로 읽지 않도록.
import CustomerName from "@/components/common/CustomerName";
import FlagName from "@/components/common/FlagName";
import { BounceBadge, MailAddress, hasBounced, isBounced } from "@/components/common/BouncedEmail";
import ProjectNo from "@/components/common/ProjectNo";
// 머리 칸 정렬·필터 — 진행현황·지급대장 표에서 쓰는 장치를 마스터 목록에도 그대로 쓴다.
import { HeadTh, useHeadMenu, type HeadCol } from "@/components/common/tableHeadMenu";
import { closePartnerPopup } from "@/lib/partnerPopup";

// 탭. 예전에는 Users / Permissions 가 갈려 있고 Customer / Vendor 도 따로였다.
// 둘 다 한 가지 일을 두 자리에서 하게 만들던 구분이라 합쳤다 — 계정과 그 계정이 할 수
// 있는 일은 같은 물음이고, 고객과 벤더는 같은 상대처 명부를 사고 파는 방향으로만
// 나눈 것이다. ?tab= 링크는 옛 이름으로 들어와도 새 탭으로 보낸다(TAB_ALIAS).
// Partners(고객·벤더·메이커)와 Vessels 는 자주 쓰여 상단 메뉴 "Partners"(/partners)로
// 승격했다. 옛 ?tab=partners|vessels|customers|vendors 링크는 그리로 보낸다(PARTNER_TABS).
type Tab =
  | "company" | "users"
  | "consultants" | "email" | "account";

/** 옛 ?tab= 값 → 지금 탭. 밖에 나가 있는 링크·북마크가 죽지 않게. */
const TAB_ALIAS: Record<string, Tab> = {
  permissions: "users",
};

/** /partners 로 옮겨 간 옛 탭 → 그 페이지의 side. */
const PARTNER_TABS: Record<string, string> = {
  partners: "", customers: "customers", vendors: "vendors", makers: "makers", vessels: "vessels",
};

const emptyCompany: CompanyProfile = {
  company_name_en: "",
  company_name_kr: "",
  address: "",
  address_en: "",
  business_no: "",
  phone: "",
  general_email: "",
  sales_email: "",
  tax_email: "",
  website: "",
  bank_name: "",
  bank_account: "",
  bank_holder: "",
  fx_bank_name: "",
  fx_bank_account: "",
  fx_bank_holder: "",
  fx_bank_address: "",
  swift: "",
  tagline: "",
  email_signature: "",
};

/** 화면을 채우고 그 안에서 굴리는 배치(fill)를 쓰는 탭 — 표가 본문인 탭들이다.
 *  보통 배치에서는 표 상자와 페이지가 각자 굴러 스크롤 막대가 둘이 된다. */
const FILL_TABS = new Set<Tab>([]);

export default function SettingsPage() {
  // 껍데기(AppShell)가 알아야 하는 값이라 여기 둔다. 탭 상태 자체를 올리지 않는 것은
  // 초기 탭이 권한과 주소(?tab=)를 봐야 정해지고, 그건 AuthGate 안에서만 알 수 있어서다.
  const [fill, setFill] = useState(false);
  return (
    // Projects 페이지와 동일하게 전체 폭 사용(wide) — 목록/가격표가 넓게 보이도록.
    <AppShell active="settings" wide fill={fill}>
      {/* Settings 가 useSearchParams(?tab=) 를 쓰므로 Suspense 로 감싼다. */}
      <Suspense fallback={<div className="state">Loading…</div>}>
        <Settings onFill={setFill} />
      </Suspense>
    </AppShell>
  );
}

function Settings({ onFill }: { onFill: (v: boolean) => void }) {
  const admin = isAdmin();
  // 다른 화면에서 특정 탭으로 곧장 보내는 링크(?tab=email&type=… 등)를 받는다.
  const params = useSearchParams();
  // 마스터 데이터(고객사·Vendor·선박·품목) 관리 = "settings" 권한. admin 은 항상 허용.
  // 회사/사용자/권한 설정은 admin 전용으로 유지한다.
  const canMaster = admin || can("settings", "view");
  const [tab, setTab] = useState<Tab>(() => {
    const raw = params.get("tab") || "";
    const asked = (TAB_ALIAS[raw] ?? raw) as Tab;
    // 링크로 들어온 탭이라도 권한이 없으면 기본 탭으로.
    if (asked === "email" && (admin || canMaster)) return asked;
    return admin ? "company" : canMaster ? "consultants" : "account";
  });

  useEffect(() => { onFill(FILL_TABS.has(tab)); }, [tab, onFill]);

  // 메일함 연결 상태는 Activity › Mail 로 옮겼다(받은 메일을 정리하는 바로 그 자리에서
  // "왜 안 들어오나"를 보게). 밖에 나가 있는 ?tab=mail 링크는 그리로 보낸다.
  const legacyMail = params.get("tab") === "mail";
  useEffect(() => {
    if (legacyMail) window.location.replace("/project?tab=mail&conn=1");
  }, [legacyMail]);

  // 상대처·선박 명부는 상단 메뉴 Partners 로 옮겼다 — 옛 링크(알림의 거래선 태그 제안 등)를
  // side·company 를 살려 그리로 보낸다.
  const legacyTab = params.get("tab") || "";
  const legacyPartner = legacyTab in PARTNER_TABS;
  useEffect(() => {
    if (!legacyPartner) return;
    const q = new URLSearchParams(params.toString());
    q.delete("tab");
    if (PARTNER_TABS[legacyTab] && !q.get("side")) q.set("side", PARTNER_TABS[legacyTab]);
    const qs = q.toString();
    window.location.replace("/partners" + (qs ? "?" + qs : ""));
  }, [legacyPartner, legacyTab, params]);

  // 마스터 데이터 권한도 없는 사용자(예: 권한 없는 viewer)는 본인 비밀번호 변경만.
  if (!admin && !canMaster) {
    return (
      <>
        <SectionHead title="My Account" sub="Password" />
        <h3 className="form-title">My account</h3>
        <p className="hint-inline" style={{ display: "block", marginBottom: 8 }}>
          Company, user, and master-data settings are available to administrators only.
        </p>
        <MyPasswordChange />
      </>
    );
  }

  // admin: 전체 탭. 비관리자(마스터 권한 보유): 마스터 데이터 탭 + 내 계정만.
  const tabs: { key: Tab; label: string }[] = admin
    ? [
        { key: "company", label: "Company" },
        { key: "users", label: "Users & Permissions" },
        { key: "consultants", label: "Consultant" },
        { key: "email", label: "Email Templates" },
      ]
    : [
        { key: "consultants", label: "Consultant" },
        { key: "email", label: "Email Templates" },
        { key: "account", label: "My Account" },
      ];

  return (
    <>
      <SectionHead
        title="Settings"
        sub={admin ? "Company · users · master data" : "Master data"}
      />
      <div className="page-tabs">
        {tabs.map((t) => (
          <button key={t.key} className={tab === t.key ? "on" : ""} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {admin && tab === "company" && <CompanyTab />}
      {admin && tab === "users" && <UsersTab />}
      {tab === "consultants" && <ConsultantsTab />}
      {tab === "email" && <EmailTemplatesTab initialType={params.get("type") || undefined} />}
      {tab === "account" && (
        <div className="panel">
          <MyPasswordChange bare />
        </div>
      )}
    </>
  );
}

type CompanyField = { key: keyof CompanyProfile; label: string; groupBefore?: string };

// 국문(좌) — 한글 회사명·주소 + 국내계좌
const KR_FIELDS: CompanyField[] = [
  { key: "company_name_kr", label: "Company Name (KR)" },
  { key: "address", label: "Address (KR)" },
  { key: "bank_name", label: "Bank", groupBefore: "Domestic Account" },
  { key: "bank_account", label: "Account No." },
  { key: "bank_holder", label: "Holder" },
];

// 영문(우) — 영문 회사명·주소 + 외화계좌
const EN_FIELDS: CompanyField[] = [
  { key: "company_name_en", label: "Company Name (EN)" },
  { key: "address_en", label: "Address (EN)" },
  { key: "fx_bank_name", label: "Bank", groupBefore: "FX Account" },
  { key: "fx_bank_account", label: "Account No." },
  { key: "fx_bank_holder", label: "Holder" },
  { key: "fx_bank_address", label: "Bank address" },
  { key: "swift", label: "SWIFT" },
];

// 공통 — 한·영 공용(사업자번호·전화·이메일·웹사이트·태그라인)
const COMMON_FIELDS: CompanyField[] = [
  { key: "business_no", label: "Business No." },
  { key: "phone", label: "Phone" },
  { key: "general_email", label: "General Email" },
  { key: "sales_email", label: "Sales Email" },
  { key: "tax_email", label: "Tax Email" },
  { key: "website", label: "Website" },
  { key: "tagline", label: "Tagline" },
];

const BILINGUAL_COLS: { title: string; fields: CompanyField[] }[] = [
  { title: "Korean", fields: KR_FIELDS },
  { title: "English", fields: EN_FIELDS },
];

function CompanyTab() {
  const [form, setForm] = useState<CompanyProfile>(emptyCompany);
  const [saved, setSaved] = useState<CompanyProfile>(emptyCompany); // 마지막 저장값(읽기 화면·취소용)
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchCompanyProfile()
      .then((d) => {
        const merged = { ...emptyCompany, ...d };
        setForm(merged);
        setSaved(merged);
      })
      .catch(() => {
        setForm(emptyCompany);
        setSaved(emptyCompany);
      });
  }, []);

  function startEdit() {
    setForm(saved);
    setMsg("");
    setEditing(true);
  }

  function cancel() {
    setForm(saved);
    setEditing(false);
    setMsg("");
  }

  async function save() {
    setBusy(true);
    setMsg("");
    try {
      await updateCompanyProfile(form);
      setSaved(form);
      setEditing(false);
      setMsg("Saved");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  // 저장 후/기본: 정리된 읽기 화면
  if (!editing) {
    return (
      <div className="panel company-panel">
        <div className="company-logo">
          <img src="/brand/kmaris-logo.png" alt="K-MARIS Energy & Solutions" />
        </div>
        <div className="bilingual-cols">
          {BILINGUAL_COLS.map((col) => (
            <section className="bl-col" key={col.title}>
              <h4 className="bl-col-title">{col.title}</h4>
              <dl className="company-view bl-view">
                {col.fields.map((f) => (
                  <Fragment key={f.key}>
                    {f.groupBefore ? <div className="bl-group-label">{f.groupBefore}</div> : null}
                    <div>
                      <dt>{f.label}</dt>
                      <dd>{saved[f.key] ? saved[f.key] : <span className="dash">—</span>}</dd>
                    </div>
                  </Fragment>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <h4 className="bl-col-title bl-common-title">Common</h4>
        <dl className="company-view">
          {COMMON_FIELDS.map((f) => (
            <div key={f.key}>
              <dt>{f.label}</dt>
              <dd>{saved[f.key] ? saved[f.key] : <span className="dash">—</span>}</dd>
            </div>
          ))}
        </dl>
        <div className="form-actions">
          <button className="btn primary" onClick={startEdit}>
            ✎ Edit company info
          </button>
          {msg ? <span className="hint-inline">{msg}</span> : null}
        </div>
      </div>
    );
  }

  // 수정: 입력 폼
  return (
    <div className="panel company-panel">
      <div className="company-logo">
        <img src="/brand/kmaris-logo.png" alt="K-MARIS Energy & Solutions" />
      </div>
      <div className="bilingual-cols">
        {BILINGUAL_COLS.map((col) => (
          <section className="bl-col" key={col.title}>
            <h4 className="bl-col-title">{col.title}</h4>
            {col.fields.map((f) => (
              <Fragment key={f.key}>
                {f.groupBefore ? <div className="bl-group-label">{f.groupBefore}</div> : null}
                <TextField
                  label={f.label}
                  value={form[f.key] || ""}
                  onChange={(v) => setForm({ ...form, [f.key]: v })}
                />
              </Fragment>
            ))}
          </section>
        ))}
      </div>
      <h4 className="bl-col-title bl-common-title">Common</h4>
      <div className="form-grid">
        {COMMON_FIELDS.map((f) => (
          <TextField
            key={f.key}
            label={f.label}
            value={form[f.key] || ""}
            onChange={(v) => setForm({ ...form, [f.key]: v })}
          />
        ))}
      </div>
      <div className="form-actions">
        <button className="btn primary" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save company info"}
        </button>
        <button className="btn" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        {msg ? <span className="hint-inline">{msg}</span> : null}
      </div>
    </div>
  );
}

const EMPTY_USER: SettingsUser = { id: 0, username: "", email: "", role: "sales", is_active: true };

// 역할별 권한 설명 — admin 이 계정에 권한을 부여할 때 참고. (백엔드 RBAC 와 일치)
// 역할의 '쓰임' 한 줄 — 실제로 무엇을 할 수 있는지는 권한표가 정본이라 여기 적지 않는다
// (예전 범례는 손으로 적은 목록이라 권한표를 바꾸면 말이 어긋났다).
const ROLE_INFO: { key: string; title: string; purpose: string }[] = [
  { key: "admin", title: "Admin", purpose: "Full access · manages users & permissions" },
  { key: "manager", title: "Manager", purpose: "Team lead · works every deal · no user/permission admin" },
  { key: "sales", title: "Sales", purpose: "Works deals · edits only deals where they are PIC" },
  { key: "viewer", title: "Viewer", purpose: "Looks only · as granted below" },
];
const ROLE_BY_KEY = Object.fromEntries(ROLE_INFO.map((r) => [r.key, r]));

function UsersTab() {
  const NEW_ID = -1;
  const [rows, setRows] = useState<SettingsUser[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState<SettingsUser>(EMPTY_USER);
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const me = getUser();
  const isEdit = !!editId && editId > 0;
  const isSelf = isEdit && me?.id === editId;

  function load() {
    fetchSettingsUsers().then(setRows).catch((e) => setErr(e instanceof Error ? e.message : "Failed to load users"));
  }

  useEffect(load, []);

  function openNew(role?: string) {
    setForm(role ? { ...EMPTY_USER, role } : EMPTY_USER);
    setPassword("");
    setErr("");
    setEditId(NEW_ID);
  }
  function openEdit(u: SettingsUser) {
    setForm(u);
    setPassword("");
    setErr("");
    setEditId(u.id);
  }
  function cancel() {
    setForm(EMPTY_USER);
    setPassword("");
    setErr("");
    setEditId(null);
  }

  async function save() {
    setErr("");
    try {
      const body = { username: form.username, email: form.email, role: form.role, is_active: form.is_active, password };
      if (isEdit) await updateSettingsUser(editId, body);
      else await createSettingsUser(body);
      cancel();
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    }
  }

  async function remove() {
    if (!isEdit || !confirm("Delete this user?")) return;
    setErr("");
    try {
      await deleteSettingsUser(editId);
      cancel();
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    }
  }

  const editorTitle = isEdit ? `✎ Edit ${form.username || "user"}` : "+ New user";
  const editor = editId !== null ? (
    <Modal title={editorTitle} onClose={cancel} form>
      <div className="form-grid">
        {/* 관리자가 '남의 계정'을 만들거나 고치는 자리다 — 브라우저가 저장해 둔 제 아이디·
            비밀번호를 밀어 넣으면 엉뚱한 사람의 계정이 만들어진다. 그래서 이 칸들은
            자동완성 대상이 아니라고 못박아 둔다(비밀번호는 new-password 로). */}
        <TextField label="Username *" value={form.username} onChange={(v) => setForm({ ...form, username: v })} autoComplete="off" />
        <TextField label="Email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} autoComplete="off" />
        <label className="form-field">
          <span>Role</span>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="admin">admin</option>
            <option value="manager">manager</option>
            <option value="sales">sales</option>
            <option value="viewer">viewer</option>
          </select>
        </label>
        <TextField
          label={isEdit ? "New password (if changing)" : "Password *"}
          value={password}
          onChange={setPassword}
          type="password"
          autoComplete="new-password"
        />
        <label className="check-inline">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
          />
          Active (inactive blocks login)
        </label>
      </div>
      {ROLE_BY_KEY[form.role] ? (
        <div className="role-perm-note">
          <span className="role-perm-title">{ROLE_BY_KEY[form.role].title}</span> —{" "}
          {ROLE_BY_KEY[form.role].purpose}. Exact access: Role permissions table.
        </div>
      ) : null}
      <div className="form-actions">
        <button className="btn primary" onClick={save} disabled={!form.username.trim() || (!isEdit && !password)}>
          {isEdit ? "Save" : "Add"}
        </button>
        <button className="btn" onClick={cancel}>
          Cancel
        </button>
        {isEdit && !isSelf ? (
          <button className="btn danger" onClick={remove}>
            Delete
          </button>
        ) : null}
        {isSelf ? <span className="hint-inline">For your own account, only deactivation/password change is allowed.</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </Modal>
  ) : null;

  // 내 비밀번호를 먼저(누구나 쓰는 자리), 그 아래 계정·역할 권한을 한 표에.
  // 계정은 권한표의 Accounts 줄에 역할별로 놓인다 — 사람을 보면 그 사람이 할 수 있는 일이
  // 같은 열 아래로 바로 읽힌다. 이름을 누르면 편집, 각 역할의 + 로 그 역할 계정 추가.
  return (
    <>
      <div className="panel">
        <MyPasswordChange bare />
      </div>

      <div className="panel">
        <div className="ms-toolbar">
          <h3 className="form-title">Users &amp; Permissions</h3>
          <button className="btn primary" onClick={() => openNew()} disabled={editId === NEW_ID}>
            + Add user
          </button>
          <span className="up-section-sub">
            Role permissions apply to every account with that role · Edit scope decides who may edit/delete deals they are not PIC of
          </span>
        </div>
        {editor}
        <RolePermissions users={rows} meId={me?.id ?? null} onEditUser={openEdit} onAddUser={openNew} />
      </div>
    </>
  );
}

// ── 권한 매트릭스 편집 (admin 전용) ──────────────────────────────────────────
// 라벨은 현재 상단 메뉴 기준. 권한 키(progress/rfq/po/documents/ar)는 API 가드가 그대로
// 쓰므로 바꾸지 않는다 — 다만 RFQ·P/O·Documents·AR 은 전용 메뉴가 사라지고 프로젝트
// 팝업의 단계별 작업 권한이 되었으므로 별도 그룹으로 묶어 보여준다.
// 2026-11 메뉴 재편(Dashboard · Projects · Sales▾ · Finance · Data▾ · Settings)에 맞춘 이름.
// 키 하나가 메뉴 여러 곳을 여는 경우(dashboard→Schedule, settings→Data)는 부연에 적는다.
const MODULE_LABEL: Record<string, string> = {
  dashboard: "Dashboard",
  progress: "Projects",
  mail: "Projects › Mail",
  rfq: "RFQ & Quotation",
  po: "P/O",
  documents: "Documents",
  ar: "AR",
  finance: "Finance",
  marketing: "Sales › Marketing",
  schedule: "Sales › Schedule",
  settings: "Data & Settings",
};
// 메뉴명만으로 범위가 분명하지 않은 항목의 부연.
const MODULE_HINT: Record<string, string> = {
  progress: "Pipeline · Activity · Documents tabs",
  mail: "Mail tab · deal mail history · assign / group mail",
  schedule: "Schedules & business trips",
  finance: "Overview · Inflow/Outflow · Expenses · Payees · Claims · Profit · Closing · Calendar",
  settings: "Data › Partners · Items + Settings (Consultant · Email templates)",
  rfq: "RFQ · vendor quotes · customer quotation",
  po: "Customer & vendor P/O · P/O rows in Projects › Documents",
  documents: "PI · CI · PL · freight",
  ar: "Billing · receivables / payables · claims · credit notes",
};
// 표시 순서/그룹 — 상단 메뉴 순서대로 먼저, 단계별 작업 권한을 뒤에.
const MENU_MODULES = ["dashboard", "progress", "mail", "marketing", "schedule", "finance", "settings"];
const STAGE_MODULES = ["rfq", "po", "documents", "ar"];

/** 백엔드가 준 모듈 목록을 [메뉴 그룹, 단계 그룹]으로 재배열(모르는 키는 메뉴 그룹 끝). */
function groupModules(modules: string[]): { title: string; modules: string[] }[] {
  const known = new Set([...MENU_MODULES, ...STAGE_MODULES]);
  const menu = [
    ...MENU_MODULES.filter((m) => modules.includes(m)),
    ...modules.filter((m) => !known.has(m)),
  ];
  const stage = STAGE_MODULES.filter((m) => modules.includes(m));
  return [
    { title: "Menu — 상단 메뉴", modules: menu },
    { title: "Project stage work — 프로젝트 상세의 단계별 작업", modules: stage },
  ].filter((g) => g.modules.length > 0);
}
const ACTION_LABEL: Record<string, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Delete",
};
const PERM_ROLE_LABEL: Record<string, string> = {
  admin: "Admin",
  manager: "Manager",
  sales: "Sales",
  viewer: "Viewer",
};

function clonePerms(p: PermGrid): PermGrid {
  return JSON.parse(JSON.stringify(p));
}

function RolePermissions({
  users,
  meId,
  onEditUser,
  onAddUser,
}: {
  users: SettingsUser[];
  meId: number | null;
  onEditUser: (u: SettingsUser) => void;
  onAddUser: (role: string) => void;
}) {
  const [cfg, setCfg] = useState<PermissionsConfig | null>(null);
  const [draft, setDraft] = useState<Record<string, { perms: PermGrid; scope: string; edit_scope: string; download: boolean }>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  function loadInto(c: PermissionsConfig) {
    const d: Record<string, { perms: PermGrid; scope: string; edit_scope: string; download: boolean }> = {};
    c.roles.filter((r) => r.editable).forEach((r) => {
      d[r.role] = {
        perms: clonePerms(r.perms), scope: r.scope, edit_scope: r.edit_scope || "own",
        download: r.download !== false,
      };
    });
    setDraft(d);
  }

  useEffect(() => {
    fetchRolePermissions()
      .then((c) => {
        setCfg(c);
        loadInto(c);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load"));
  }, []);

  if (err && !cfg) return <div className="state error">{err}</div>;
  if (!cfg) return <div className="state">Loading…</div>;

  const viewOnly = new Set(cfg.view_only);

  function toggle(role: string, module: string, action: string) {
    setDraft((prev) => {
      const cur = prev[role];
      if (!cur) return prev;
      const next = clonePerms(cur.perms);
      next[module] = { ...(next[module] || {}) };
      next[module][action] = !next[module][action];
      // 열람을 끄면 입력/수정/삭제도 무의미하므로 함께 해제.
      if (action === "view" && !next[module][action]) {
        ["create", "edit", "delete"].forEach((a) => (next[module][a] = false));
      }
      return { ...prev, [role]: { ...cur, perms: next } };
    });
    setMsg("");
  }

  function setScope(role: string, scope: string) {
    setDraft((prev) =>
      prev[role] ? { ...prev, [role]: { ...prev[role], scope } } : prev
    );
    setMsg("");
  }

  function setDownload(role: string, download: boolean) {
    setDraft((prev) =>
      prev[role] ? { ...prev, [role]: { ...prev[role], download } } : prev
    );
    setMsg("");
  }

  function setEditScope(role: string, edit_scope: string) {
    setDraft((prev) =>
      prev[role] ? { ...prev, [role]: { ...prev[role], edit_scope } } : prev
    );
    setMsg("");
  }

  // 편집 가능한 역할(sales·viewer)을 한 번에 저장한다 — 표가 하나라 저장 버튼도 하나.
  async function saveAll() {
    const roleKeys = Object.keys(draft);
    if (!roleKeys.length || !cfg) return;
    setSaving(true);
    setErr("");
    setMsg("");
    try {
      for (const role of roleKeys) {
        const d = draft[role];
        await updateRolePermissions({
          role, perms: d.perms, scope: d.scope, edit_scope: d.edit_scope, download: d.download,
        });
      }
      // Reset 이 방금 저장한 값으로 돌아가게 기준값도 갱신.
      setCfg({
        ...cfg,
        roles: cfg.roles.map((r) =>
          draft[r.role]
            ? {
                ...r,
                perms: clonePerms(draft[r.role].perms),
                scope: draft[r.role].scope as RolePermRow["scope"],
                edit_scope: draft[r.role].edit_scope as RolePermRow["edit_scope"],
                download: draft[r.role].download,
              }
            : r
        ),
      });
      setMsg("Permissions saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // 역할별 현재 값 — 편집 가능한 역할은 초안, admin 은 서버 값(항상 전체).
  const roleState = (row: RolePermRow) =>
    row.editable ? draft[row.role] : { perms: row.perms, scope: row.scope, edit_scope: "all", download: true };
  const roles = cfg.roles.filter((r) => roleState(r));
  const nAct = cfg.actions.length;

  return (
    <>
      {msg ? <div className="action-ok" style={{ marginBottom: 10 }}>{msg}</div> : null}
      {err ? <div className="action-err" style={{ marginBottom: 10 }}>{err}</div> : null}
      <div className="perm-card">
        <div className="table-wrap">
          {/* 고정 배치: Page 25%, 나머지 12칸 균등 — 그래야 세 역할 폭이 같다(머리칸 글 길이에 끌려가지 않게). */}
          <table className="mini perm-matrix">
            <colgroup>
              <col className="perm-col-page" />
              {roles.map((r) => cfg.actions.map((a) => <col key={`${r.role}-${a}`} />))}
            </colgroup>
            <thead>
              <tr>
                <th className="perm-page">Page</th>
                {roles.map((r) => {
                  const list = users.filter((u) => u.role === r.role);
                  return (
                    <th key={r.role} colSpan={nAct} className={`perm-role role-${r.role}`}>
                      <div className="perm-role-name">
                        {PERM_ROLE_LABEL[r.role] ?? r.role}
                        {!r.editable ? <span className="perm-locked">always full access</span> : null}
                      </div>
                      {ROLE_BY_KEY[r.role] ? (
                        <div className="perm-role-purpose">{ROLE_BY_KEY[r.role].purpose}</div>
                      ) : null}
                      {/* 그 역할의 계정 — 세로로 나열, 누르면 편집 */}
                      <div className="perm-accounts">
                        {list.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            className={`perm-acct${u.is_active ? "" : " off"}`}
                            title="Edit account"
                            onClick={() => onEditUser(u)}
                          >
                            <span className="perm-acct-name">{u.username}</span>
                            <span className="perm-acct-mail">{u.email || "—"}</span>
                            {meId === u.id ? <span className="up-me">you</span> : null}
                            {!u.is_active ? <span className="perm-acct-off">inactive</span> : null}
                          </button>
                        ))}
                        <button
                          type="button"
                          className="perm-acct-add"
                          onClick={() => onAddUser(r.role)}
                        >
                          + Add {PERM_ROLE_LABEL[r.role] ?? r.role}
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr className="perm-scope-row">
                <td className="perm-mod">
                  Data scope
                  <span className="perm-mod-hint">Which deals they see</span>
                </td>
                {roles.map((r) => {
                  const st = roleState(r)!;
                  return (
                    <td key={r.role} colSpan={nAct} className="perm-role-start">
                      <div className="perm-scope-opts">
                        <label>
                          <input
                            type="radio"
                            name={`scope-${r.role}`}
                            checked={st.scope === "all"}
                            disabled={!r.editable}
                            onChange={() => setScope(r.role, "all")}
                          />
                          All deals
                        </label>
                        <label>
                          <input
                            type="radio"
                            name={`scope-${r.role}`}
                            checked={st.scope === "own"}
                            disabled={!r.editable}
                            onChange={() => setScope(r.role, "own")}
                          />
                          Own deals only
                        </label>
                      </div>
                    </td>
                  );
                })}
              </tr>
              {/* 편집 범위 — 조회 범위와 별개. "Any deal" 이면 PIC 가 아닌 딜도 수정·삭제(Manager). */}
              <tr className="perm-scope-row">
                <td className="perm-mod">
                  Edit scope
                  <span className="perm-mod-hint">Whose deals they may edit/delete</span>
                </td>
                {roles.map((r) => {
                  const st = roleState(r)!;
                  return (
                    <td key={r.role} colSpan={nAct} className="perm-role-start">
                      <div className="perm-scope-opts">
                        <label>
                          <input
                            type="radio"
                            name={`escope-${r.role}`}
                            checked={st.edit_scope === "all"}
                            disabled={!r.editable}
                            onChange={() => setEditScope(r.role, "all")}
                          />
                          Any deal
                        </label>
                        <label>
                          <input
                            type="radio"
                            name={`escope-${r.role}`}
                            checked={st.edit_scope !== "all"}
                            disabled={!r.editable}
                            onChange={() => setEditScope(r.role, "own")}
                          />
                          Own deals (PIC) only
                        </label>
                      </div>
                    </td>
                  );
                })}
              </tr>
              {/* 파일 내려받기 — 끄면 목록·화면만 보고 PDF·XLSX·첨부는 못 받는다(서버가 막는다). */}
              <tr className="perm-scope-row">
                <td className="perm-mod">
                  File download
                  <span className="perm-mod-hint">PDF · Excel · attachments</span>
                </td>
                {roles.map((r) => {
                  const st = roleState(r)!;
                  return (
                    <td key={r.role} colSpan={nAct} className="perm-role-start">
                      <div className="perm-scope-opts">
                        <label>
                          <input
                            type="radio"
                            name={`dl-${r.role}`}
                            checked={st.download}
                            disabled={!r.editable}
                            onChange={() => setDownload(r.role, true)}
                          />
                          Allowed
                        </label>
                        <label>
                          <input
                            type="radio"
                            name={`dl-${r.role}`}
                            checked={!st.download}
                            disabled={!r.editable}
                            onChange={() => setDownload(r.role, false)}
                          />
                          List only
                        </label>
                      </div>
                    </td>
                  );
                })}
              </tr>
              {groupModules(cfg.modules).map((g) => (
                <Fragment key={g.title}>
                  {/* 묶음 제목 줄이 곧 View~Delete 머리줄 — 체크박스 바로 위에 선다 */}
                  <tr className="perm-group">
                    <td>{g.title}</td>
                    {roles.map((r) =>
                      cfg.actions.map((a, i) => (
                        <td key={`${r.role}-${a}`} className={`perm-act${i === 0 ? " perm-role-start" : ""}`}>
                          {ACTION_LABEL[a] ?? a}
                        </td>
                      ))
                    )}
                  </tr>
                  {g.modules.map((m) => (
                    <tr key={m}>
                      <td className="perm-mod">
                        {MODULE_LABEL[m] ?? m}
                        {MODULE_HINT[m] ? (
                          <span className="perm-mod-hint">{MODULE_HINT[m]}</span>
                        ) : null}
                      </td>
                      {roles.map((r) => {
                        const st = roleState(r)!;
                        return cfg.actions.map((a, i) => {
                          const na = viewOnly.has(m) && a !== "view";
                          return (
                            <td
                              key={`${r.role}-${a}`}
                              className={`perm-cell${i === 0 ? " perm-role-start" : ""}`}
                            >
                              {na ? (
                                <span className="perm-na">—</span>
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={!!st.perms[m]?.[a]}
                                  disabled={!r.editable}
                                  onChange={() => toggle(r.role, m, a)}
                                  aria-label={`${PERM_ROLE_LABEL[r.role] ?? r.role} ${MODULE_LABEL[m] ?? m} ${ACTION_LABEL[a] ?? a}`}
                                />
                              )}
                            </td>
                          );
                        });
                      })}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div className="form-actions">
          <button className="btn primary" onClick={saveAll} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
          <button className="btn" onClick={() => loadInto(cfg)} disabled={saving}>
            Reset
          </button>
        </div>
      </div>
    </>
  );
}

// bare: 자기 패널 안에 혼자 설 때 — 위 구분선·여백(subpanel)을 뺀다.
function MyPasswordChange({ bare = false }: { bare?: boolean } = {}) {
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const me = getUser();

  async function submit() {
    setErr("");
    setMsg("");
    if (newPw !== newPw2) {
      setErr("New passwords do not match.");
      return;
    }
    try {
      await changeMyPassword(oldPw, newPw);
      setMsg("Password changed.");
      setOldPw("");
      setNewPw("");
      setNewPw2("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Change failed");
    }
  }

  return (
    <div className={bare ? undefined : "subpanel"} style={bare ? undefined : { marginTop: 20 }}>
      <div className="sub-h">Change my password{me ? ` — ${me.username}` : ""}</div>
      {/*
        진짜 <form> 으로 감싸고 계정 칸을 함께 둔다 — 모양 때문이 아니라 브라우저 때문이다.
        비밀번호 칸만 덩그러니 있으면 크롬은 '이건 로그인 폼'이라 보고 아이디 칸을 스스로
        찾아 나서는데, 이 페이지에서 그 앞의 텍스트 입력은 머리줄의 전역 검색창뿐이라
        거기에 저장된 사용자명을 채워 넣는다(그래서 Users 탭만 열면 검색창에 제 이름이
        박히고 결과 목록이 펼쳐졌다). 폼으로 울타리를 치고 autocomplete 로 각 칸이 무엇인지
        밝혀 두면, 채울 곳이 이 안에서 정해져 검색창까지 손이 뻗지 않는다.
        계정 칸은 감춰 두되 지우지는 않는다 — 비밀번호 관리자가 '어느 계정의 비밀번호가
        바뀌었는지' 알아야 저장된 항목을 갱신해 준다.
      */}
      <form
        className="form-grid"
        onSubmit={(e) => { e.preventDefault(); if (oldPw && newPw && newPw2) submit(); }}
      >
        <input type="text" name="username" autoComplete="username" value={me?.username ?? ""} readOnly hidden />
        <TextField label="Current password" value={oldPw} onChange={setOldPw} type="password" autoComplete="current-password" />
        <TextField label="New password" value={newPw} onChange={setNewPw} type="password" autoComplete="new-password" />
        <TextField label="Confirm new password" value={newPw2} onChange={setNewPw2} type="password" autoComplete="new-password" />
      </form>
      <div className="form-actions">
        <button className="btn primary" onClick={submit} disabled={!oldPw || !newPw || !newPw2}>
          Change password
        </button>
        {err ? <span className="action-err">{err}</span> : null}
        {msg ? <span className="action-ok">{msg}</span> : null}
      </div>
    </div>
  );
}

const EMPTY_CUSTOMER: SettingsCustomer = {
  id: 0, name: "", contact: "", duty: "", contact_phone: "", email: "", country: "", address: "",
  tax_id: "", tax_invoice_email: "", specialization: "", website: "", note: "", payment_terms: "", logo: "",
  roles: [], short_name: "",
  addresses: [], emails: [], phones: [], regions: [], bad_emails: [],
};

/** 세 명부의 이름 — 화면에 쓰는 말과 서버가 쓰는 열쇠를 한 곳에서 잇는다. */
const PARTNER_KINDS: PartnerImportKind[] = ["customers", "vendors", "makers"];
const PARTNER_KIND_LABEL: Record<PartnerImportKind, string> = {
  customers: "Customer",
  vendors: "Vendor",
  makers: "Maker",
};

/** 명부 사이를 옮기고 나면 양쪽이 다 낡는다 — 로고 캐시도, 메이커 목록도. */
/** Partners 화면 우하단 통합 등록(＋ New)이 표에 건네는 요청.
 *  token 이 바뀔 때마다 그 표의 신규 등록 창을 seed 값으로 채워 연다(0 = 요청 없음).
 *  창에서 Add 가 성공하면 onCreated(저장한 값), 취소하면 onCancel — 여러 명부를 골랐으면
 *  부르는 쪽이 다음 명부의 창을 이어서 연다. 이 값을 받는 표는 도구줄의 + New 를 감춘다
 *  (등록의 문은 우하단 하나다). */
export type PartnerNewFlow = {
  token: number;
  seed: Record<string, unknown>;
  title?: string;
  banner?: ReactNode;
  onCreated: (body: Record<string, unknown>) => void;
  onCancel: () => void;
};

function invalidatePartnerCaches() {
  invalidateCustomerLogos();
  invalidateVendorLogos();
  // 세 명부의 목록 캐시 — 로고 캐시와는 다른 것이다. 대리점 고르기와 지역 고르기가
  // 이 목록을 읽으므로, 방금 적은 지역이 5분 뒤에야 보이지 않게 여기서 함께 씻는다.
  invalidateCache("settings-customers");
  invalidateCache("settings-vendors");
  invalidateCache("settings-makers");
}

const EMPTY_MAKER: SettingsMaker = {
  id: 0, name: "", contact: "", duty: "", email: "", contact_phone: "", country: "", address: "",
  website: "", specialization: "", note: "", logo: "",
  addresses: [], emails: [], phones: [], regions: [], category_ids: [], agencies: [],
};

/**
 * Maker — 물건을 만든 회사. 거래선과 같은 얼개를 그대로 쓴다(레코드 1건 = 담당자 1명).
 *
 * 메이커에도 물어볼 사람이 있다 — 대리점이 없는 브랜드의 기술문의, 단종품 확인, 정품
 * 여부. 그 창구가 영업과 기술로 갈리는 것도 거래선과 같아서, 회사 밑에 사람을 여럿
 * 달 수 있어야 한다. 그래서 목록은 회사 줄만 세우고(flat), 담당자는 회사 창의 명단에서
 * 보고 고친다. 담당자를 안 적은 회사는 이름만 적힌 줄 하나로 남는다 — 지금까지의 명부가
 * 그대로 그 모양이라, 이 변화로 사라지는 줄은 없다.
 *
 * 거래선의 'Projects' 자리에는 Items 를 세운다 — 이 회사 물건을 우리가 몇 개나 다뤄
 * 봤는가. 메이커는 딜의 상대가 아니라 품목의 출처라, 관계의 두께를 재는 자가 그것이다.
 *
 * **makers.id 는 회사가 아니라 담당자 줄을 가리킨다.** 거래선의 'Makers supplied' 태그가
 * 그 id 를 들고 있으므로, 고르는 자리는 회사 단위로 모아 보여 주고(useMakerCompanies)
 * 담당자 줄을 지울 때는 서버가 남은 줄로 그 참조를 옮긴다(delete_maker).
 */
export function MakersTab({ newFlow, openCompany }: { newFlow?: PartnerNewFlow; openCompany?: string } = {}) {
  const catText = useCategoryText();
  const catNames = useCategoryNames();
  const [company, setCompany] = useState<CompanyNavCtx<SettingsMaker> | null>(null);
  // ?company=<회사명> — 목록이 처음 불려 오면 그 회사 창을 연다(Network 탭 등에서 옴).
  const deepCompany = useRef(firstNonEmpty(openCompany, useSearchParams().get("company")));
  const [reloadKey, setReloadKey] = useState(0);
  // 마지막으로 저장한 회사명 — 새 목록에서 열려 있는 창의 회사를 되찾는 열쇠다.
  // 이름째 바꿔 저장하면 창이 든 사진의 이름은 이미 옛것이라 그것으로는 못 찾는다.
  const savedName = useRef("");
  const shown = company ? company.groups[company.index] ?? [] : [];

  return (
    <>
    {company ? (
      <CompanyInfoModal
        key={shown[0]?.name ?? company.index}
        rows={shown}
        title="🏭 Maker"
        scan={{ kind: "maker" }}
        // 결제조건은 거래선의 칸이다 — 물건값은 거래선에게 치른다.
        paymentTerms={false}
        stats={["Items", shown[0]?.items
          ? <span className="ms-badge">{shown[0]?.items}</span>
          : null]}
        {...companyNav(company, setCompany)}
        // 담당자를 더하고 고치고 지우는 일이 모두 이 창 안에서 끝난다(거래선과 같다).
        // 같은 이름으로 다른 명부에도 서 있는가 — 회사 값을 고칠 때 저쪽에도 옮길지 묻는다.
        twins={shown[0]?.twins}
        onSaveContact={company.saveRow}
        onCreateContact={company.createRow}
        onDeleteContact={company.removeRow}
        tags={{
          initial: shown.find((r) => (r.category_ids ?? []).length)?.category_ids ?? [],
        }}
        // 대리점은 담당자 줄마다 따로 붙는다 — 거래선이 가리키는 것은 회사가 아니라
        // 그 줄(makers.id)이라서다. 회사 창은 회사를 보여 주는 자리이므로 모아서 센다.
        agencies={{ initial: uniqStrings(shown.flatMap((r) => r.agencies ?? [])) }}
        fields={[["website", "Website"]]}
        areas={[
          { key: "specialization", label: "Makes", rows: 3,
            placeholder: "HiMSEN engine, 2-stroke engine, butterfly valve…" },
          { key: "note", label: "About this maker", rows: 5,
            placeholder: "What they build, which engines or equipment they are known for…" },
        ]}
        save={updateMakerCompanyInfo}
        onClose={() => { setCompany(null); closePartnerPopup(); }}
        onSaved={(name) => {
          savedName.current = name ?? "";
          setReloadKey((k) => k + 1);
          invalidateCache("settings-makers");
          // 대리점을 고치면 값이 바뀐 것은 거래선 쪽 태그다 — 그 목록도 함께 씻는다.
          invalidateCache("settings-vendors");
          invalidateVendorLogos();
        }}
      />
    ) : null}
    <MasterSection<SettingsMaker>
      newFlow={newFlow}
      hideSearch
      title="Maker"
      empty={EMPTY_MAKER}
      reloadKey={reloadKey}
      headCols={makerHeadCols(catNames)}
      load={fetchSettingsMakers}
      create={createSettingsMaker}
      update={updateSettingsMaker}
      remove={deleteSettingsMaker}
      // 메이커 명부가 바뀌면 품목표의 Maker 칸과 거래선의 태그가 같이 낡는다.
      onSaved={() => invalidateCache("settings-makers")}
      transfer={{ kind: "makers", nameOf: (r) => r.name, onDone: invalidatePartnerCaches }}
      searchText={contactSearchText}
      printCols={makerPrintCols(catText)}
      importKind="makers"
      scrollBody
      group={{
        by: (r) => r.name,
        cells: (rs, open) => [
          <GroupNameCell key="n" rows={rs} open={open} />,
          <span key="r" className="ms-group-sub">{regionSummary(rs)}</span>,
          <span key="c" className="ms-group-sub">{nameSummary(rs)}</span>,
          <span key="w" className="ms-group-sub"><SiteCell value={companySite(rs)} /></span>,
          <span key="i" className="ms-group-sub">
            {rs[0].items
              ? <span className="ms-badge">{rs[0].items}</span>
              : <span className="dash">—</span>}
          </span>,
          <span key="ct" className="ms-group-sub">
            <CategoryBadges ids={companyIds(rs, "category_ids")} max={4} empty={<span className="dash">—</span>} />
          </span>,
          <span key="ag" className="ms-group-sub">
            {companyAgencies(rs).length
              ? <AgencyBadges names={companyAgencies(rs)} />
              : <span className="dash">—</span>}
          </span>,
          <span key="s" className="ms-group-sub">
            {summarize(uniqStrings(rs.map((r) => r.specialization)), " · ", 2)}
          </span>,
          <CreatedCell key="cr" row={firstCreated(rs)} rows={rs} />,
        ],
        flat: true,
        onRowClick: (_rs, nav) => { savedName.current = ""; setCompany(nav); },
        // 저장 뒤 새로 불려 온 목록을 열려 있는 창에 그대로 건넨다 — 안 그러면 창은
        // 열 때 찍은 사진을 계속 들고 있어, 옆 회사에 갔다 오는 순간 저장 전 값이
        // 되돌아온다(그 상태로 다시 저장하면 방금 적은 것이 진짜로 지워진다).
        onRowsSync: (find) => {
          if (deepCompany.current) {
            const hit = find(deepCompany.current);
            deepCompany.current = "";
            dropCompanyParam();
            if (hit) { setCompany(hit); return; }
          }
          setCompany((cur) => (cur
            ? find(savedName.current || cur.groups[cur.index]?.[0]?.name || "") ?? cur
            : cur));
        },
        newRow: (rs) => withCompanyDefaults(EMPTY_MAKER, rs, rs[0].name),
        summary: (g, n) => `${g} makers · ${n} contacts`,
      }}
      columns={[
        ["name", "Company name", (r) => (
          <span className="cust-name">
            {r.logo ? <img className="cust-logo" src={r.logo} alt="" /> : null}
            <span className="cust-name-text">{r.name || "—"}</span>
          </span>
        )],
        ["country", "Region", (r) => <MultiCell values={r.regions} flat={r.country} />, "ms-region"],
        ["contact", "Contact"],
        ["website", "Website", (r) => <SiteCell value={r.website} />, "ms-site"],
        ["items", "Items", (r) => (
          r.items ? <span className="ms-badge">{r.items}</span> : <span className="dash">—</span>
        ), "ms-deals"],
        // 분류(트리의 자리)와 Makes(자유 문장)를 가른다 — 한 칸에 뭉쳐 있으면 머리 칸
        // 필터가 둘 중 어느 것으로도 고르지 못한다(공급사 표와 같은 이유).
        ["category_ids", "Category", undefined, "ms-cat"],
        // Agency = 이 제조사를 대 주는 거래선. 값이 사는 자리는 그 거래선의
        // 'Makers supplied' 이고 서버가 거꾸로 읽어 준다 — 여기서는 읽기만 한다.
        ["agencies", "Agency", (r) => (
          r.agencies?.length ? <AgencyBadges names={r.agencies} /> : <span className="dash">—</span>
        ), "ms-agency"],
        // Makes = 이 회사가 무엇을 만드는가. 트리에 자리가 없는 것(기종·브랜드 이름)이
        // 여기 적힌다 — "HiMSEN Engine", "2 Stroke Engine".
        ["specialization", "Makes", undefined, "ms-spec"],
        ["created_at", "Registered", (r) => <CreatedCell row={r} />, "ms-created"],
      ]}
      // 처음 등록할 때 보이는 칸 = 🏭 Maker 창이 든 칸 그대로, 그 차례대로.
      fields={[
        ["name", "Maker *"],
        ["address", "Address"],
        ["website", "Website"],
        ["logo", "Company logo"],
        ["category_ids", "Item categories"],
        ["agencies", "Agency"],
        ["specialization", "Makes"],
        ["note", "About this maker"],
        // 여기서부터는 사람의 것 — 회사가 이미 정해진 창(담당자 추가·수정)에서는
        // 위의 회사 칸이 통째로 빠지고 이 아래만 남는다.
        ["contact", "Contact name"],
        ["duty", "In charge of"],
      ]}
      required="name"
      topForm={(form, setForm) => (
        <BusinessCardScan
          onApply={(card) => {
            const { next, filled } = applyBusinessCard(form, card);
            setForm(next);
            return filled;
          }}
        />
      )}
      renderField={({ key, label, form, setForm, rows }) => {
        // 홈페이지 주소 → 빈 칸 자동 채우기(명함 스캔의 짝).
        if (key === "website") {
          return <WebsiteAutofillField label={label} form={form} setForm={setForm} kind="maker" />;
        }
        if (key === "name") {
          return (
            <PickOrTypeField
              label={label}
              value={form.name}
              options={uniqStrings(rows.map((r) => r.name))}
              placeholder="Select an existing maker or type a new one…"
              onChange={(v) => setForm(withCompanyDefaults(form, rows, v))}
            />
          );
        }
        // 주소는 본사·공장이 여럿일 수 있어 다중값(거래선과 같은 규칙).
        if (key === "address") {
          return (
            <MultiValueField
              label={label}
              placeholder="Head office / plant address"
              values={form.addresses}
              onChange={(addresses) => setForm({ ...form, addresses, address: addresses[0] ?? "" })}
            />
          );
        }
        if (key === "logo") {
          return <LogoPasteField value={form.logo} onChange={(logo) => setForm({ ...form, logo })} />;
        }
        if (key === "category_ids") {
          return (
            <CategoryTagPicker
              value={form.category_ids}
              onChange={(category_ids) => setForm({ ...form, category_ids })}
              autofill={tagAutofill({ kind: "maker", company: form.name, website: form.website, rowId: null })}
            />
          );
        }
        // 대리점 — 🏭 Maker 창이 쓰는 그 부품 그대로다. 같은 값을 받는 자리가 등록과
        // 편집에서 다르게 생기면 무엇을 적는 칸인지 두 번 배워야 한다.
        if (key === "agencies") {
          return (
            <AgencyTagPicker
              value={form.agencies ?? []}
              onChange={(agencies) => setForm({ ...form, agencies })}
            />
          );
        }
        // 만드는 것·회사 소개는 문장으로 적는 칸이다(거래선 창과 같다).
        if (key === "specialization" || key === "note") {
          const area = key === "specialization"
            ? { rows: 3, placeholder: "HiMSEN engine, 2-stroke engine, butterfly valve…" }
            : { rows: 5, placeholder: "What they build, which engines or equipment they are known for…" };
          return (
            <label className="form-field company-area-field">
              <span>{label}</span>
              <textarea
                rows={area.rows}
                placeholder={area.placeholder}
                value={String(form[key] ?? "")}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            </label>
          );
        }
        return null;
      }}
      // 회사 것은 🏭 Maker 창에서 고친다 — 회사가 이미 정해진 창(담당자 추가·수정)에서는
      // 이 칸들이 통째로 빠지고, 회사를 새로 만드는 + New 에서만 선다.
      companyFields={["name", "address", "website", "logo", "category_ids", "agencies",
                      "specialization", "note"]}
      extraForm={(form, setForm) => (
        <>
          <MultiValueField label="Email" placeholder="name@maker.com" values={form.emails}
                           onChange={(emails) => setForm({ ...form, emails })} />
          <MultiValueField label="Phone" placeholder="+49 30 1234 5678" values={form.phones}
                           onChange={(phones) => setForm({ ...form, phones })} />
          <MultiValueField label="Region" placeholder="Germany" combo="region" values={form.regions}
                           onChange={(regions) => setForm({ ...form, regions })} />
        </>
      )}
      allowCopy
      copyHint="Copies this info into a new record — keep the maker, change the contact/email/region for a different person."
    />
    </>
  );
}

export function CustomersTab({ newFlow, openCompany }: { newFlow?: PartnerNewFlow; openCompany?: string } = {}) {
  // 회사 공통정보 편집 대상 그룹(같은 회사명의 담당자 레코드들). null = 닫힘.
  // 회사 목록 전체와 지금 보고 있는 자리 — 창 안에서 옆 회사로 건너뛰려면 이웃을 알아야 한다.
  const [company, setCompany] = useState<
    CompanyNavCtx<SettingsCustomer> | null
  >(null);
  // ?company=<회사명> — 목록이 처음 불려 오면 그 회사 창을 연다(Network 탭 등에서 옴).
  const deepCompany = useRef(firstNonEmpty(openCompany, useSearchParams().get("company")));
  const [reloadKey, setReloadKey] = useState(0);
  // 마지막으로 저장한 회사명 — 새 목록에서 열려 있는 창의 회사를 되찾는 열쇠다.
  // 이름째 바꿔 저장하면 창이 든 사진의 이름은 이미 옛것이라 그것으로는 못 찾는다.
  const savedName = useRef("");
  // 선박 데이터(등록 선주·ISM 관리사)가 가리키는 역할 중 아직 안 붙은 것 — 회사명 → 제안.
  // 목록이 다시 불릴 때마다 함께 새로 받는다(방금 넣은 역할은 제안에서 빠져야 한다).
  const [roleSugg, setRoleSugg] = useState<Record<string, CustomerRoleSuggestion>>({});
  useEffect(() => {
    let live = true;
    fetchCustomerRoleSuggestions()
      .then((d) => { if (live) setRoleSugg(Object.fromEntries(d.rows.map((r) => [r.company, r]))); })
      .catch(() => { if (live) setRoleSugg({}); });
    return () => { live = false; };
  }, [reloadKey]);
  const [roleBusy, setRoleBusy] = useState(false);
  async function applyAllRoleSuggestions() {
    const rows = Object.values(roleSugg);
    if (!rows.length) return;
    const lines = rows.map((r) => `• ${r.company}: ${r.suggest.map((s) => `${s.role} (${s.vessels.length} vessel${s.vessels.length === 1 ? "" : "s"})`).join(", ")}`);
    if (!confirm(`Add these roles from vessel data (registered owner / ISM manager)?\n\n${lines.join("\n")}\n\n`
      + `Existing roles are kept. Owner / manager names come from public ship pages — check any that look wrong.`)) return;
    setRoleBusy(true);
    try {
      for (const r of rows) {
        await updateCustomerCompanyInfo({ name: r.company, roles: mergeRoles(r.current, r.suggest.map((s) => s.role)) });
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setRoleBusy(false);
      setReloadKey((k) => k + 1);
    }
  }
  const roleSuggCount = Object.keys(roleSugg).length;

  return (
    <>
    {company ? (
      <CompanyInfoModal
        // 회사가 바뀌면 창 안의 값도 새로 잡혀야 한다(안의 상태는 첫 렌더에 굳는다).
        key={company.groups[company.index]?.[0]?.name ?? company.index}
        rows={company.groups[company.index] ?? []}
        projects="customers"
        roles={{
          initial: companyRoles(company.groups[company.index] ?? []),
          suggest: roleSugg[company.groups[company.index]?.[0]?.name ?? ""]?.suggest,
        }}
        stats={["Inquiries → Orders", (
          <CustomerWinBadge
            inquiries={sumBy(company.groups[company.index] ?? [], (r) => r.inquiries)}
            won={sumBy(company.groups[company.index] ?? [], (r) => r.won)}
            lost={sumBy(company.groups[company.index] ?? [], (r) => r.lost)}
          />
        )]}
        {...companyNav(company, setCompany)}
        // 담당자를 고치러 갈 때는 이 창을 먼저 닫는다 — 편집 창이 그 자리에 열리므로
        // 두 창이 겹쳐 서면 어느 쪽을 닫는 손짓인지 흐려진다.
        // 담당자를 더하고 고치고 지우는 일이 모두 이 창 안에서 끝난다 — 명단이 곧
        // 결과를 보여 준다. 창을 하나 더 띄우면 그 명단을 잃는다.
        // 같은 이름으로 다른 명부에도 서 있는가 — 회사 값을 고칠 때 저쪽에도 옮길지 묻는다.
        twins={company.groups[company.index]?.[0]?.twins}
        onSaveContact={company.saveRow}
        onCreateContact={company.createRow}
        onDeleteContact={company.removeRow}
        fields={[
          // 드라이브 프로젝트 폴더명의 고객사 칸("261107 Everhonest …") — 비우면 회사명 전체.
          ["short_name", "Short name (Drive folder)"],
          ["tax_id", "Tax ID / Business No."],
          ["tax_invoice_email", "Tax invoice email"],
          ["website", "Website"],
        ]}
        areas={[
          { key: "specialization", label: "Specialization", rows: 3,
            placeholder: "What they run and usually buy — bulk carriers, engine spares, deck machinery…" },
          { key: "note", label: "About this company", rows: 5,
            placeholder: "What they operate, which fleet or group they belong to, where they are based…" },
        ]}
        save={updateCustomerCompanyInfo}
        onClose={() => { setCompany(null); closePartnerPopup(); }}
        onSaved={(name) => {
          savedName.current = name ?? "";
          setReloadKey((k) => k + 1);
          invalidateCustomerLogos();
        }}
      />
    ) : null}
    <MasterSection<SettingsCustomer>
      newFlow={newFlow}
      hideSearch
      title="Customer"
      empty={EMPTY_CUSTOMER}
      reloadKey={reloadKey}
      searchText={contactSearchText}
      printCols={customerPrintCols}
      importKind="customers"
      scrollBody
      group={{
        by: (r) => r.name,
        cells: (rs, open) => [
          <GroupNameCell key="n" rows={rs} open={open} />,
          <RoleBadges key="role" roles={companyRoles(rs)} suggested={roleSugg[rs[0]?.name ?? ""]?.suggest} />,
          <span key="r" className="ms-group-sub">{regionSummary(rs)}</span>,
          <span key="c" className="ms-group-sub">{nameSummary(rs)}</span>,
          <span key="w" className="ms-group-sub"><SiteCell value={companySite(rs)} /></span>,
          // 회사 합계 = 담당자들의 단순 합. RFQ 는 고객 담당자 하나에만 매이므로 같은
          // 문의가 두 번 세어지지 않는다(벤더 쪽은 겹칠 수 있어 서버가 합집합을 센다).
          <CustomerWinBadge
            key="d"
            inquiries={sumBy(rs, (r) => r.inquiries)}
            won={sumBy(rs, (r) => r.won)}
            lost={sumBy(rs, (r) => r.lost)}
          />,
          <span key="s" className="ms-group-sub">
            {summarize(uniqStrings(rs.map((r) => r.specialization)), " · ", 2)}
          </span>,
          <CreatedCell key="cr" row={firstCreated(rs)} rows={rs} />,
        ],
        flat: true,
        onRowClick: (_rs, nav) => { savedName.current = ""; setCompany(nav); },
        // 저장 뒤 새로 불려 온 목록을 열려 있는 창에 그대로 건넨다 — 안 그러면 창은
        // 열 때 찍은 사진을 계속 들고 있어, 옆 회사에 갔다 오는 순간 저장 전 값이
        // 되돌아온다(그 상태로 다시 저장하면 방금 적은 것이 진짜로 지워진다).
        onRowsSync: (find) => {
          if (deepCompany.current) {
            const hit = find(deepCompany.current);
            deepCompany.current = "";
            dropCompanyParam();
            if (hit) { setCompany(hit); return; }
          }
          setCompany((cur) => (cur
            ? find(savedName.current || cur.groups[cur.index]?.[0]?.name || "") ?? cur
            : cur));
        },
        newRow: (rs) => withCompanyDefaults(EMPTY_CUSTOMER, rs, rs[0].name),
        summary: (g, n) => `${g} companies · ${n} contacts`,
      }}
      headCols={customerHeadCols}
      load={fetchSettingsCustomers}
      create={createSettingsCustomer}
      update={updateSettingsCustomer}
      remove={deleteSettingsCustomer}
      onSaved={invalidateCustomerLogos}
      transfer={{ kind: "customers", nameOf: (r) => r.name, onDone: invalidatePartnerCaches }}
      toolbarExtra={roleSuggCount ? (
        <button type="button" className="btn sm" disabled={roleBusy} onClick={applyAllRoleSuggestions}
                title="Companies named as registered owner / ISM manager in the vessel list but not yet given that role">
          {roleBusy ? "Saving roles…" : `Roles from vessels (${roleSuggCount})`}
        </button>
      ) : undefined}
      columns={[
        ["name", "Company name", (r) => (
          <span className="cust-name">
            {r.logo ? <img className="cust-logo" src={r.logo} alt="" /> : null}
            <span className="cust-name-text">{r.name || "—"}</span>
          </span>
        )],
        ["roles", "Role", (r) => <RoleBadges roles={r.roles ?? []} />, "ms-role"],
        ["country", "Region", (r) => <MultiCell values={r.regions} flat={r.country} />, "ms-region"],
        // 담당자 이름 옆의 반송 꼬리표 — 이 사람 주소로 보낸 메일이 되돌아왔다는 표시다.
        // 명부를 훑다가 바로 보여야 한다: 주소는 접혀 있어도 이름은 늘 이 자리에 있다.
        ["contact", "Contact", (r) => (
          <span className="mail-addr">
            <span>{r.contact || <span className="dash">—</span>}</span>
            {hasBounced(r.emails.length ? r.emails : [r.email], r.bad_emails) ? <BounceBadge /> : null}
          </span>
        )],
        ["website", "Website", (r) => <SiteCell value={r.website} />, "ms-site"],
        ["inquiries", "Inquiries → Orders",
          (r) => (
            <CustomerWinBadge
              inquiries={r.inquiries ?? 0}
              won={r.won ?? 0}
              lost={r.lost ?? 0}
              sub
            />
          ),
          "ms-deals"],
        ["specialization", "Specialization", undefined, "ms-spec"],
        ["created_at", "Registered", (r) => <CreatedCell row={r} />, "ms-created"],
      ]}
      // 처음 등록할 때 보이는 칸 = 🏢 Company info 창이 든 칸 그대로, 그 차례대로
      // (거래선 쪽과 같은 규칙). 둘이 달랐던 동안에는 고객사를 새로 만들면서 홈페이지·
      // 결제조건·로고·회사 소개를 적을 자리가 없어, 등록을 마치자마자 같은 회사를 다시
      // 찾아 회사 정보 창을 열고 방금 손에 들고 있던 값을 처음부터 다시 적어야 했다.
      fields={[
        ["name", "Customer *"],
        ["address", "Address"],
        ["tax_id", "Tax ID / Business No."],
        ["tax_invoice_email", "Tax invoice email"],
        ["website", "Website"],
        ["payment_terms", "Payment Terms"],
        ["logo", "Company logo"],
        ["specialization", "Specialization"],
        ["note", "About this company"],
        // 여기서부터는 사람의 것 — 회사가 이미 정해진 창(담당자 추가·수정)에서는
        // 위의 회사 칸이 통째로 빠지고 이 아래만 남는다.
        ["roles", "Role"],
        ["contact", "Contact name"],
        ["duty", "In charge of"],
      ]}
      required="name"
      topForm={(form, setForm) => (
        <BusinessCardScan
          onApply={(card) => {
            const { next, filled } = applyBusinessCard(form, card);
            setForm(next);
            return filled;
          }}
        />
      )}
      renderField={({ key, label, form, setForm, rows }) => {
        // 홈페이지 주소 → 빈 칸 자동 채우기(명함 스캔의 짝).
        if (key === "website") {
          return <WebsiteAutofillField label={label} form={form} setForm={setForm} kind="customer" />;
        }
        // 회사명 = 기존 등록 목록에서 고르거나(같은 회사의 다른 담당자 추가) 새로 입력.
        if (key === "name") {
          return (
            <PickOrTypeField
              label={label}
              value={form.name}
              options={uniqStrings(rows.map((r) => r.name))}
              placeholder="Select an existing customer or type a new one…"
              onChange={(v) => setForm(withCompanyDefaults(form, rows, v))}
            />
          );
        }
        // 주소 = 한 회사에 본사·지사가 여럿일 수 있어 다중값. 첫 줄(대표)이 문서에 인쇄된다.
        if (key === "address") {
          return (
            <MultiValueField
              label={label}
              placeholder="Head office / branch address"
              values={form.addresses}
              onChange={(addresses) => setForm({ ...form, addresses, address: addresses[0] ?? "" })}
            />
          );
        }
        // 사업자번호 = 같은 회사로 등록된 값 중 선택, 없으면 직접 입력.
        if (key === "tax_id") {
          const options = uniqStrings(sameCompanyRows(rows, form.name).map((r) => r.tax_id));
          return (
            <PickOrTypeField
              label={label}
              value={String(form[key] ?? "")}
              options={options}
              placeholder={options.length ? "Select or type…" : "Type…"}
              hint={
                form.name.trim() && !options.length
                  ? "No saved value for this customer — type it in."
                  : ""
              }
              onChange={(v) => setForm({ ...form, [key]: v })}
            />
          );
        }
        // 아래 넷은 회사 정보 창이 쓰는 그 부품 그대로다 — 같은 값을 받는 자리가
        // 등록과 편집에서 다르게 생기면 무엇을 적는 칸인지 두 번 배워야 한다.
        if (key === "payment_terms") {
          return (
            <PaymentTermsField
              value={form.payment_terms}
              onChange={(payment_terms) => setForm({ ...form, payment_terms })}
            />
          );
        }
        if (key === "logo") {
          return <LogoPasteField value={form.logo} onChange={(logo) => setForm({ ...form, logo })} />;
        }
        if (key === "roles") {
          return <RolePicker value={form.roles ?? []} onChange={(roles) => setForm({ ...form, roles })} />;
        }
        // 취급품목·회사 소개는 문장으로 적는 칸이다 — 한 줄 칸에 넣으면 앞머리만
        // 보여, 적어 둔 값을 확인하려면 캐럿을 끝까지 밀어야 한다(회사 정보 창과 같다).
        if (key === "specialization" || key === "note") {
          const area = key === "specialization"
            ? { rows: 3, placeholder: "What they run and usually buy — bulk carriers, engine spares, deck machinery…" }
            : { rows: 5, placeholder: "What they operate, which fleet or group they belong to, where they are based…" };
          return (
            <label className="form-field company-area-field">
              <span>{label}</span>
              <textarea
                rows={area.rows}
                placeholder={area.placeholder}
                value={String(form[key] ?? "")}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            </label>
          );
        }
        return null;
      }}
      // 회사 것과 사람 것이 한 폼에 섞여 있었다. 담당자를 고치러 연 창에서 회사명·
      // 주소·취급품목·사업자번호까지 고칠 수 있으면, 여기서 바꾼 값이 이 사람만의
      // 것인 줄로 읽힌다 — 실은 그 회사 담당자 전원의 값이다. 그래서 회사가 이미
      // 정해진 창에서는 이 칸들이 통째로 빠지고, 회사를 새로 만드는 + New 에서만
      // 선다 — 그때는 회사도 함께 만들어지는 중이라서다.
      companyFields={["name", "address", "tax_id", "tax_invoice_email", "website",
                      "payment_terms", "logo", "specialization", "note", "roles"]}
      extraForm={(form, setForm) => (
        <>
          <MultiValueField label="Email" placeholder="name@company.com" values={form.emails} onChange={(emails) => setForm({ ...form, emails })} />
          <MultiValueField label="Phone" placeholder="+65 1234 5678" values={form.phones} onChange={(phones) => setForm({ ...form, phones })} />
          <MultiValueField label="Region" placeholder="Singapore" combo="region" values={form.regions} onChange={(regions) => setForm({ ...form, regions })} />
        </>
      )}
      allowCopy
      copyHint="Copies this info into a new record — keep the company, change the contact/email/region for a different person."
    />
    </>
  );
}


// 그룹(회사) 헤더의 첫 칸 — 펼침 화살표 + 로고 + 회사명 + 담당자 수.
function GroupNameCell({
  rows,
  open,
}: {
  rows: { name: string; logo?: string }[];
  open: boolean;
}) {
  const logo = rows.map((r) => r.logo).find((v) => v) || "";
  return (
    <span className="cust-name">
      <span className="ms-caret" aria-hidden>{open ? "▾" : "▸"}</span>
      {logo ? <img className="cust-logo" src={logo} alt="" /> : null}
      <span className="cust-name-text">{rows[0].name || "—"}</span>
      <span className="ms-badge">{rows.length}</span>
    </span>
  );
}

/**
 * 거래관계 배지 — 왼쪽 회색은 건수, 오른쪽은 그 결과를 색으로. Customer·Vendor 목록이
 * 같은 모양을 쓴다(두 표를 오가며 읽어도 눈이 다시 적응하지 않게).
 *
 * 색은 오른쪽에만 준다. 목록을 훑을 때 판단이 필요한 건 "몇 건 했나"가 아니라 "결과가
 * 어떤가"라서다. 이력이 없으면 0 대신 줄표다 — 0 은 '결과가 나빴다'로 잘못 읽히는데
 * 실제로는 '아직 없다'이다.
 */
function CountBadge({ total, hit, tone, title, sub = false }: {
  total: number;
  hit: number;
  tone: "all" | "mid" | "part" | "none";
  title: string;
  sub?: boolean;
}) {
  if (!total) return <span className="ms-group-sub">—</span>;
  return (
    <span className={`pt-deal${sub ? " pt-deal--sub" : ""}`} title={title}>
      <span className="pt-deal-n">{total}</span>
      <span className={`pt-stat pt-stat--${tone}`}>
        <span className="pt-stat-dot" aria-hidden />
        {hit}/{total}
      </span>
    </span>
  );
}

/** "1 inquiry" / "20 inquiries" — 복수형이 -s 가 아닌 낱말은 두 번째 인자로 준다. */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** 회사의 역할 — 담당자 줄마다 같은 값을 들고 있지만, 옛 줄이 비어 있을 수 있어 모은다. */
function companyRoles(rows: { roles?: string[] }[]): string[] {
  return mergeRoles(rows.flatMap((r) => r.roles ?? []), []);
}

/** 회사 줄의 합계 — 담당자 행들의 값을 더한다(빈 값은 0). */
function sumBy<T>(rows: T[], pick: (row: T) => number | undefined): number {
  return rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0);
}

/**
 * 벤더 — 물어본 프로젝트 중 견적이 돌아온 몫. 답은 다 오는 것이 정상이라, 하나라도
 * 빠지면 주황이고 하나도 안 왔으면 빨강이다.
 */
function VendorReplyBadge({ total, answered, sub = false }: { total: number; answered: number; sub?: boolean }) {
  const waiting = total - answered;
  return (
    <CountBadge
      total={total}
      hit={answered}
      sub={sub}
      tone={answered === 0 ? "none" : answered < total ? "part" : "all"}
      title={`${plural(total, "project")} asked · ${answered} quoted back`
        + (waiting ? ` · ${waiting} still waiting` : "")}
    />
  );
}

/**
 * 고객 — 준 문의 중 오더로 이어진 몫, 곧 거래관계의 등급.
 *
 * 벤더와 색 규칙이 다르다. 무역에서 문의가 전부 오더가 되는 일은 없으므로 "하나라도
 * 빠지면 주황"을 그대로 쓰면 거의 모든 고객이 주황이 되어 등급 구실을 못 한다. 그래서
 * 비율로 층을 나눈다 — 절반 넘으면 초록, 4분의 1 넘으면 파랑, 그 아래는 주황, 한 건도
 * 성사된 적 없으면 빨강.
 *
 * 분모는 아직 진행 중인 문의까지 포함한 전체다(사용자가 물은 것이 "문의를 얼마나 줬고
 * 그중 얼마나 성사됐나"라서). 그래서 이 값은 최종 승률이 아니라 지금까지의 결과이며,
 * 진행 중·실주 내역은 툴팁에서 갈라 보여 준다.
 */
function CustomerWinBadge({ inquiries, won, lost, sub = false }: {
  inquiries: number; won: number; lost: number; sub?: boolean;
}) {
  const pct = inquiries ? won / inquiries : 0;
  const open = inquiries - won - lost;
  return (
    <CountBadge
      total={inquiries}
      hit={won}
      sub={sub}
      tone={won === 0 ? "none" : pct < 0.25 ? "part" : pct < 0.5 ? "mid" : "all"}
      title={`${plural(inquiries, "inquiry", "inquiries")} · `
        + `${won} became ${plural(won, "order")} (${Math.round(pct * 100)}%)`
        + (lost ? ` · ${lost} lost` : "")
        + (open > 0 ? ` · ${open} still open` : "")}
    />
  );
}

// 그룹 헤더의 지역 칸 — 담당자들의 지역을 중복 없이 모아 보여준다.
function regionSummary(rows: { regions?: string[]; country?: string }[]): string {
  const all = rows.flatMap((r) => (r.regions?.length ? r.regions : [r.country ?? ""]));
  return summarize(uniqStrings(all), " · ", 3);
}

// 그룹 헤더의 담당자 칸 — 앞 2명만 쓰고 나머지는 "+N" 으로 줄인다(행이 길어지지 않게).
function nameSummary(rows: { contact: string }[]): string {
  return summarize(uniqStrings(rows.map((r) => r.contact)), ", ", 2);
}

function summarize(list: string[], sep: string, max: number): string {
  if (!list.length) return "—";
  return list.length <= max ? list.join(sep) : `${list.slice(0, max).join(sep)} +${list.length - max}`;
}

// 검색 대상 — 표에 접혀 있는 값(2번째 이메일·전화·주소)까지 포함해 찾을 수 있게 한다.
function contactSearchText(r: {
  name: string; contact: string; duty?: string;
  address?: string; specialization?: string; note?: string; website?: string;
  addresses?: string[]; emails?: string[]; phones?: string[]; regions?: string[];
  email?: string; contact_phone?: string; country?: string;
}): string {
  return [
    r.name, r.contact, r.duty ?? "", r.address ?? "", r.specialization ?? "", r.note ?? "",
    ...(r.addresses ?? []), ...(r.emails ?? []), ...(r.phones ?? []), ...(r.regions ?? []),
    r.email ?? "", r.contact_phone ?? "", r.country ?? "", r.website ?? "",
  ].join(" ");
}

// 회사 공통정보 일괄 수정 — 같은 회사명으로 등록된 담당자 레코드 전체에 한 번에 반영한다.
// (주소·사업자번호 같은 회사 단위 정보가 레코드마다 복제돼 있어 따로 고치면 어긋난다.)
/** Company info 창의 전폭 여러 줄 칸 하나. */
type CompanyArea<T> = {
  key: keyof T & keyof CompanyInfoSave;
  label: string;
  rows?: number;
  placeholder?: string;
};

/**
 * 담당자 한 명의 이메일·연락처·지역 — 다중값이 있으면 그것, 없으면 대표값 하나.
 * 목록의 칸에서는 "+N" 으로 접지만 이 창은 확인하러 오는 자리라 전부 펼친다.
 */
function contactValues(multi: string[] | undefined, flat: string | undefined): string[] {
  const src = multi?.length ? multi : [flat ?? ""];
  return src.map((v) => (v ?? "").trim()).filter(Boolean);
}

/** 홈페이지 주소를 눌러서 열 수 있는 꼴로 — 앞머리(https://)를 빼먹고 적는 일이 흔해서,
 *  없으면 붙여서 연다(회사 정보 창이 오래 쓰던 규칙을 목록도 같이 쓴다). */
/** ?company= 딥링크를 쓴 뒤 주소에서 지운다(?side= 등 나머지는 그대로).
 *
 *  남겨 두면 탭을 바꿀 때마다 명부 화면이 새로 그려지며 주소를 다시 읽어, 이미 닫은
 *  회사 창이 저절로 또 열린다(Agency·Maker 배지로 건너온 뒤 Vendor ↔ Maker 를 오갈 때). */
/** 통합 검색에서 고른 회사(prop)가 주소의 ?company= 보다 먼저. 둘 다 없으면 빈 값. */
function firstNonEmpty(...vals: (string | null | undefined)[]): string {
  for (const v of vals) if (v && v.trim()) return v;
  return "";
}

function dropCompanyParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("company")) return;
  url.searchParams.delete("company");
  // state 는 null 로 — 지금 기록의 state(__NA 표식)를 그대로 넘기면 Next 가 제 내부 호출로
  // 여겨 useSearchParams 를 고치지 않는다. 주소만 바뀌고 탭을 바꾸면 옛 company 를 또 읽는다.
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}

function siteHref(site: string): string {
  const v = site.trim();
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

/** 목록 칸에 적는 짧은 꼴 — 앞머리와 www., 끝의 빗금을 걷어 도메인만 남긴다.
 *  "https://www.acevalve.co.kr/" 를 통째로 적으면 한 칸을 다 먹는데, 어느 회사의
 *  홈페이지인지는 도메인만 봐도 안다(주소 전체는 칸에 손을 얹으면 나온다). */
function siteLabel(site: string): string {
  return site.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
}

/** 목록의 홈페이지 칸. 줄을 누르면 회사 정보 창이 열리는 표들이라(고객·거래선·제조사)
 *  링크를 누른 것이 줄을 누른 것으로 번지지 않게 막는다 — 창과 새 탭이 함께 열린다. */
/** 처음 등록한 시각(서버 UTC ISO) → 이 PC 시각. 화면·인쇄는 짧게 "yy.mm.dd",
 *  full 은 "YYYY-MM-DD HH:mm"(툴팁 · 머리칸 기간 필터가 이 꼴을 읽는다). 값이 없으면 "". */
function createdText(iso?: string, full = false): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  if (!full) return `${p(d.getFullYear() % 100)}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

type Created = { created_at?: string; created_by?: string; contact?: string };

/** 회사가 처음 명부에 오른 줄 — 담당자 줄 가운데 가장 먼저 등록된 것. */
function firstCreated<T extends Created>(rows: T[]): T | undefined {
  return rows.filter((r) => r.created_at).sort((a, b) => (a.created_at! < b.created_at! ? -1 : 1))[0];
}

/** Registered 칸 — 윗줄 등록 시각, 아랫줄 등록한 계정. title 에는 담당자별 등록 내역. */
function CreatedCell({ row, rows }: { row?: Created; rows?: Created[] }) {
  const when = createdText(row?.created_at);
  if (!when) return <span className="dash">—</span>;
  const tip = (rows && rows.length > 1)
    ? rows.map((r) => `${r.contact || "(company)"} — ${createdText(r.created_at, true) || "?"} · ${r.created_by || "unknown"}`).join("\n")
    : `Registered ${createdText(row?.created_at, true)}${row?.created_by ? ` by ${row.created_by}` : ""}`;
  return (
    <span title={tip}>
      <span className="ms-created-at">{when}</span>
      <span className="ms-created-by">{row?.created_by || "—"}</span>
    </span>
  );
}

/** 회사 창의 읽기 줄 — "26.11.28 · by SAM_CHO" 한 줄. */
function CreatedLine({ row }: { row?: Created }) {
  const when = createdText(row?.created_at);
  if (!when) return <span className="dash">—</span>;
  return (
    <span>
      <span className="ms-created-at">{when}</span>
      {" · "}
      {row?.created_by ? <span className="ms-created-by-inline">by {row.created_by}</span> : <span className="dash">account not recorded</span>}
    </span>
  );
}

/** 머리 칸 규칙 — 등록일로 정렬·기간 필터(text 가 "YYYY-MM-DD…" 로 시작해야 한다). */
function createdHeadCol<T extends Created>(): HeadCol<T> {
  return { key: "created_at", text: (r) => createdText(r.created_at, true), filter: "date" };
}

function SiteCell({ value }: { value: string }) {
  const site = (value || "").trim();
  if (!site) return <span className="dash">—</span>;
  return (
    <a
      className="ms-site-link"
      href={siteHref(site)}
      target="_blank"
      rel="noreferrer"
      title={site}
      onClick={(e) => e.stopPropagation()}
    >
      {siteLabel(site)}
    </a>
  );
}

/** 회사 단위 값인 홈페이지를 담당자 줄들에서 읽는다 — 값이 있는 첫 줄(분류·제조사를
 *  읽는 companyIds 와 같은 규칙). 회사 정보 창이 그렇게 저장하므로 목록도 같아야 한다. */
function companySite(rows: { website?: string }[]): string {
  return rows.find((r) => (r.website || "").trim())?.website ?? "";
}

/**
 * 담당자 줄 안의 여러 값 칸 — 이메일·연락처·지역. 칸을 줄줄이 세우고 아래에 "+" 를 둔다.
 *
 * 한 칸에 쉼표로 늘어놓게 두면 값이 몇 개인지가 글자 사이에 숨고, 무엇보다 "하나 더
 * 넣을 수 있다"는 것이 화면에 드러나지 않는다 — 담당자 한 명이 회사 메일과 개인 메일을
 * 함께 쓰는 일은 흔한데, 쉼표를 찍어도 된다는 걸 아는 사람만 그렇게 적게 된다.
 *
 * 첫 값이 대표다(문서·메일이 그것을 쓴다). 그 규칙은 등록 폼의 MultiValueField 와 같고,
 * 여기서는 표 칸에 들어가야 하므로 이름표 없이 자리 순서로만 말한다.
 */
function ContactMultiCell({
  values,
  onChange,
  placeholder,
  label,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  label: string;
}) {
  // 지역은 회사 칸과 같은 목록에서 고른다 — 두 자리가 다른 말을 쓰면 필터가 갈린다.
  const isRegion = label === "region";
  const rows = values.length ? values : [""];
  const set = (i: number, v: string) => onChange(rows.map((x, k) => (k === i ? v : x)));
  return (
    <div className="co-mv">
      {rows.map((v, i) => (
        <div key={i} className="co-mv-row">
          {isRegion ? (
            <RegionCombo
              value={v}
              placeholder={i === 0 ? placeholder : ""}
              onChange={(x) => set(i, x)}
            />
          ) : (
            <input
              value={v}
              placeholder={i === 0 ? placeholder : ""}
              title={i === 0 ? `Primary ${label} — used on documents and emails` : label}
              onChange={(e) => set(i, e.target.value)}
            />
          )}
          {rows.length > 1 ? (
            <button type="button" className="co-mv-del" title={`Remove this ${label}`}
                    onClick={() => onChange(rows.filter((_, k) => k !== i))}>✕</button>
          ) : null}
        </div>
      ))}
      <button type="button" className="co-mv-add"
              onClick={() => onChange([...rows, ""])}>＋ {label}</button>
    </div>
  );
}

/** 회사 정보 창이 옆 회사로 건너뛸 때 쓰는 한 걸음 — 어디로 가는지(name)와 가는 법(go). */
type CompanyNav = { name: string; go: () => void };

/** 회사 창이 목록에 손을 뻗는 통로 — 옆 회사로 건너뛰기, 담당자 고치기·더하기·지우기. */
type CompanyNavCtx<T> = {
  groups: T[][];
  index: number;
  addNew: () => void;
  /** 담당자 한 명을 그 줄에서 고쳐 저장한다. 창을 새로 띄우지 않는다. */
  saveRow: (row: T) => Promise<string>;
  /** 담당자 한 명을 새로 만든다. 만들어진 id 를 돌려준다(창이 그 줄을 그려야 한다). */
  createRow: (row: T) => Promise<{ error: string; id: number }>;
  removeRow: (row: T) => Promise<string>;
};

/** 회사 창의 "목록에서 고르기" — 지금 표에 선 순서 그대로의 회사 이름들. */
type CompanyJumpNav = { names: string[]; index: number; go: (i: number) => void };

/** ◀ ▶ 사이의 고르기 단추. 눌러 펼치면 검색칸과 회사 목록이 뜬다.
 *
 *  목록은 표에 지금 선 회사들이다(검색·필터로 좁혔으면 좁힌 그대로) — ◀ ▶ 가 걷는 길과
 *  같아야 고른 뒤 옆으로 넘길 때 엉뚱한 곳으로 가지 않는다. */
function CompanyJump({ jump }: { jump: CompanyJumpNav }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const ql = q.trim().toLowerCase();
  const hits = jump.names
    .map((name, i) => ({ name, i }))
    .filter((h) => !ql || h.name.toLowerCase().includes(ql));

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  // 펼치면 지금 회사를 가운데쯤에 보이게 — 백여 곳 목록의 맨 위에서 시작하면 내가 어디
  // 있는지부터 찾아야 한다.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(".co-jump-item.on")?.scrollIntoView({ block: "center" });
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector(".co-jump-item.hi")?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  function pick(i: number) {
    setOpen(false);
    setQ("");
    if (i !== jump.index) jump.go(i);
  }

  return (
    <div className="co-jump" ref={boxRef}>
      <button type="button" className="btn tiny" aria-expanded={open}
              onClick={() => { setOpen((v) => !v); setQ(""); setHi(0); }}
              title="Pick a company from the list">
        {jump.index + 1} / {jump.names.length} ▾
      </button>
      {open ? (
        <div className="co-jump-pop">
          <input
            autoFocus
            className="co-jump-q"
            placeholder="Search company…"
            value={q}
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={(e) => {
              // Esc 는 이 목록만 닫는다 — 창(Modal)까지 닫히면 보던 회사를 잃는다.
              // preventDefault 가 Modal 에 "이미 처리했다"는 표식이다(Modal.tsx 의 ESC 처리).
              if (e.key === "Escape") { e.preventDefault(); setOpen(false); return; }
              if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, hits.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              if (e.key === "Enter" && hits[hi]) { e.preventDefault(); pick(hits[hi].i); }
            }}
          />
          <div className="co-jump-list" ref={listRef}>
            {hits.length ? hits.map((h, k) => (
              <button key={h.i} type="button"
                      className={`co-jump-item${h.i === jump.index ? " on" : ""}${k === hi && ql ? " hi" : ""}`}
                      onMouseEnter={() => setHi(k)}
                      onClick={() => pick(h.i)}>
                {h.name}
              </button>
            )) : <div className="co-jump-empty">No match</div>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 회사 목록에서 앞뒤 한 걸음을 만든다(두 탭이 같은 모양으로 쓴다). */
function companyNav<T extends { name: string }, S extends { groups: T[][]; index: number }>(
  st: S,
  set: (s: S) => void,
): { prev?: CompanyNav; next?: CompanyNav; jump?: CompanyJumpNav } {
  const nameAt = (i: number) => st.groups[i]?.[0]?.name ?? "";
  return {
    // 앞뒤 한 걸음만으로는 멀리 있는 회사까지 ▶ 를 수십 번 눌러야 한다 — 목록에서 곧장 고른다.
    jump: st.groups.length > 1
      ? {
          names: st.groups.map((g) => g[0]?.name ?? ""),
          index: st.index,
          go: (i: number) => set({ ...st, index: i }),
        }
      : undefined,
    prev: st.index > 0
      ? { name: nameAt(st.index - 1), go: () => set({ ...st, index: st.index - 1 }) } : undefined,
    next: st.index < st.groups.length - 1
      ? { name: nameAt(st.index + 1), go: () => set({ ...st, index: st.index + 1 }) } : undefined,
  };
}

function CompanyInfoModal<
  T extends {
    id: number; name: string; address: string; addresses: string[];
    logo: string;
    // 담당자 명단을 창 안에서 함께 읽는다 — 고객·거래선 두 표가 같은 칸을 갖고 있다.
    contact: string; duty: string; email: string; contact_phone: string;
    emails: string[]; phones: string[]; regions: string[]; country: string;
    // 결제조건은 고객·거래선에만 있다(물건값을 치르는 상대) — 제조사 명부에는 없다.
    payment_terms?: string;
    // 반송된 주소들(고객사 전용). 거래선 표에는 이 칸이 없어 선택 항목으로 둔다.
    bad_emails?: string[];
    // 처음 등록한 시각·계정(서버 자동 기록, 읽기전용).
    created_at?: string;
    created_by?: string;
  }
>({
  rows,
  fields,
  areas,
  save,
  onClose,
  onSaved,
  stats,
  projects,
  prev,
  next,
  jump,
  onSaveContact,
  onCreateContact,
  onDeleteContact,
  tags,
  makerTags,
  agencies,
  twins,
  scan,
  title = "🏢 Company info",
  paymentTerms = true,
  roles,
}: {
  rows: T[];
  fields: [keyof T & keyof CompanyInfoSave, string][];
  /** 문장으로 적는 칸(취급품목·회사 소개) — 한 줄 칸에 넣으면 앞머리만 보여 값을 확인하려면
      캐럿을 끝까지 밀어야 한다. 폼 아래에 전폭 여러 줄 칸으로 따로 세운다. */
  areas?: CompanyArea<T>[];
  save: (body: CompanyInfoSave) => Promise<CompanyInfoSaved>;
  onClose: () => void;
  /** 저장이 끝났다 — 목록을 다시 불러오는 자리. 이름을 바꿔 저장했을 수 있어
   *  최종 회사명을 함께 건넨다(새 목록에서 이 창의 회사를 되찾는 열쇠다). */
  onSaved: (name?: string) => void;
  /** 이 회사와의 거래 요약(문의·수주 / 프로젝트·회신) — 표에 선 배지를 그대로 들여온다. */
  stats?: [string, ReactNode];
  /** 배지를 눌러 그 프로젝트들을 펼쳐 볼 명부. 안 주면 배지는 그냥 글자다. */
  projects?: "vendors" | "customers";
  /** 표의 앞뒤 회사로 건너뛰기. 이름을 함께 받아 어디로 가는지 미리 보인다. */
  prev?: CompanyNav;
  next?: CompanyNav;
  /** 표의 회사 목록에서 곧장 골라 건너뛰기(◀ ▶ 사이의 ▾). */
  jump?: CompanyJumpNav;
  /** 담당자 한 명을 그 줄에서 고쳐 저장한다. 빈 문자열이면 성공, 아니면 실패 사유.
   *  없으면 ✎ 단추도 없다. */
  onSaveContact?: (row: T) => Promise<string>;
  /** 이 회사에 담당자를 한 명 더한다 — 명단 맨 아래 빈 줄에서 바로 만든다. */
  onCreateContact?: (row: T) => Promise<{ error: string; id: number }>;
  /** 담당자 한 명을 지운다. 빈 문자열이면 성공, 아니면 실패 사유. */
  onDeleteContact?: (row: T) => Promise<string>;
  /** 취급 분류(거래선 전용). 글자가 아니라 id 목록이라 fields/areas 를 못 타고 따로 든다.
   *  주지 않으면 이 창에 그 칸이 아예 없다(고객사 창은 분류를 쓰지 않는다). */
  tags?: {
    initial: number[];
    /** 이 회사의 실적 제안 — 태그 칸의 '실적에서 채우기'가 쓴다. */
    suggestions?: React.ComponentProps<typeof CategoryTagPicker>["suggestions"];
  };
  /** 대 줄 수 있는 제조사(거래선 전용). tags 와 같은 규약 — 안 주면 칸이 아예 없다. */
  makerTags?: { initial: number[] };
  /** 같은 이름으로 다른 명부에도 서 있는 곳("customers"|"vendors"|"makers").
   *  같은 회사가 두 명부에 함께 서는 일은 흔하다 — 사 오던 곳에 팔기 시작하거나,
   *  대리점을 겸한 제조사. 명부 사이 복사가 그 줄을 세워 주지만 둘을 잇는 표시는
   *  남지 않아, 그 뒤로는 한쪽만 고쳐져 같은 회사가 조금씩 다른 회사가 되었다. */
  twins?: string[];
  /** 이 제조사를 대 주는 거래선(제조사 전용) — makerTags 를 거꾸로 읽은 값이다.
   *
   *  값이 사는 자리는 여전히 거래선의 'Makers supplied'(Vendor.maker_ids) 하나뿐이다.
   *  여기서 고치면 서버가 그 칸을 반대쪽에서 고쳐 준다 — 같은 사실을 두 군데 적어 두면
   *  어긋나는 날이 오기 때문에, 적는 자리는 늘리지 않고 **묻는 방향만** 늘렸다.
   *  안 주면 칸이 아예 없다(고객·거래선 창은 이 칸을 쓰지 않는다). */
  agencies?: { initial: string[] };
  /** 창 제목 앞머리. 명부마다 다른 이름으로 부른다(제조사 창은 🏭 Maker). */
  title?: string;
  /** 결제조건 칸을 세울지 — 제조사 명부에는 그 칸이 없다(값을 치르는 상대가 아니다). */
  paymentTerms?: boolean;
  /** 홈페이지를 읽어 태그 후보를 내미는 칸. 안 주면 그 칸이 아예 없다(고객사 창은
   *  분류도 제조사도 쓰지 않아 읽어 봐야 넣을 자리가 없다). */
  scan?: { kind: "vendor" | "maker" };
  /** 고객사의 역할(Owner·Ship manager…). suggest = 선박 데이터가 가리키지만 아직 안 붙은 것.
   *  안 주면 칸이 아예 없다(거래선·메이커 창). */
  roles?: { initial: string[]; suggest?: { role: string; vessels: string[] }[] };
}) {
  // 저장 뒤에도 창이 남으므로 회사명을 상태로 든다. 이름을 바꿔 저장하면 제목·읽기
  // 화면이 새 이름이 되어야 하고, 그 다음 저장의 조회 키도 새 이름이어야 한다.
  const [baseName, setBaseName] = useState(rows[0].name);
  const origName = baseName;
  // 각 필드의 시작값 = 등록된 값 중 첫 번째(비어 있지 않은 것).
  const initial = (key: keyof T) => uniqStrings(rows.map((r) => String(r[key] ?? "")))[0] ?? "";
  const [name, setName] = useState(origName);
  const [vals, setVals] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = { payment_terms: initial("payment_terms" as keyof T), logo: initial("logo" as keyof T) };
    for (const [key] of fields) out[String(key)] = initial(key as keyof T);
    for (const a of areas ?? []) out[String(a.key)] = initial(a.key as keyof T);
    return out;
  });
  // 주소는 회사 단위 다중값(본사·지사) — 담당자별로 갈라져 있어도 여기서 한 목록으로 모은다.
  const [addresses, setAddresses] = useState<string[]>(() => companyAddresses(rows));
  // 저쪽 명부에도 같은 변경을 옮길지. 기본은 옮긴다 — 두 줄이 같은 회사인 이상
  // 주소가 갈라지는 것은 언제나 사고였지 뜻한 바가 아니었다. 그래도 칸을 보이게
  // 두는 까닭은, 이 저장이 지금 보고 있는 명부 밖에까지 닿는다는 것을 알려야 해서다.
  const twinKinds = (twins ?? []).filter((k) => k !== "");
  // 담당자 줄까지 함께 가는 짝 — 거래선 ↔ 메이커뿐이다. scan 은 그 두 창에만 붙는다
  // (고객사 창이면 저쪽이 거래선이어도 담당자는 잇지 않는다).
  const contactTwins = scan ? twinKinds.filter((k) => k === "vendors" || k === "makers") : [];
  const [syncTwins, setSyncTwins] = useState(true);
  const [projOpen, setProjOpen] = useState(false);
  const [catIds, setCatIds] = useState<number[]>(() => [...(tags?.initial ?? [])]);
  const [makerIds, setMakerIds] = useState<number[]>(() => [...(makerTags?.initial ?? [])]);
  const [agencyNames, setAgencyNames] = useState<string[]>(() => [...(agencies?.initial ?? [])]);
  const [roleVals, setRoleVals] = useState<string[]>(() => [...(roles?.initial ?? [])]);
  const [roleBusy, setRoleBusy] = useState(false);
  // 읽기 화면의 제안 Add — 그 역할 하나만 곧바로 저장한다(편집으로 들어가지 않아도 되게).
  async function addRole(role: string) {
    setRoleBusy(true);
    setErr("");
    try {
      const next = mergeRoles(roleVals, [role]);
      await save({ name: origName, roles: next });
      setRoleVals(next);
      onSaved(origName);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setRoleBusy(false);
    }
  }
  // 태그 칸의 ✨ Auto-fill — 지금 폼에 적힌 홈페이지(저장 전이어도)와 거래 기록을 읽는다.
  const tagFill = tagAutofill({
    kind: scan?.kind ?? "vendor",
    company: origName,
    website: vals.website ?? "",
    rowId: rows[0].id,
    history: tags?.suggestions,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // 방금 저장이 저쪽 명부까지 닿았다는 한 줄. 이 창의 저장은 보고 있는 명부 밖으로도
  // 나가므로, 나갔다는 사실이 화면에 남아야 한다 — 저장하면 읽기로 돌아오는데 그
  // 화면에는 방금 무엇이 일어났는지 말해 주는 것이 아무것도 없다.
  const [syncNote, setSyncNote] = useState("");
  // 견적·발주·메일에서 드러났지만 아직 태그에 없는 메이커/분류(거래선 창에서만).
  // 실패해도 창은 그대로 나와야 하므로 삼킨다.
  const [tagSugg, setTagSugg] = useState<VendorTagSuggestion[]>([]);
  useEffect(() => {
    if (!makerTags) return;
    let live = true;
    fetchVendorTagSuggestions(origName)
      .then((d) => { if (live) setTagSugg(d.rows[0]?.items ?? []); })
      .catch(() => { if (live) setTagSugg([]); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origName]);
  // 방금 지운 담당자. 창이 든 rows 는 열 때 찍은 사진이라 목록이 새로 그려져도 바뀌지
  // 않는다 — 지운 사람이 그대로 남아 있으면 지워졌는지 아닌지를 알 수 없다.
  const [gone, setGone] = useState<Set<number>>(new Set());
  // 그 자리에서 고치는 담당자 한 명. 여러 값(메일·연락처·지역)은 칸을 줄줄이 세워
  // 받는다 — 쉼표로 늘어놓게 두면 값이 몇 개인지가 글자 사이에 숨고, 무엇보다 "하나 더
  // 넣을 수 있다"는 것이 화면에 드러나지 않는다. 첫 값이 대표다(문서·메일이 그것을 쓴다).
  const [draft, setDraft] = useState<
    { row: T; emails: string[]; phones: string[]; regions: string[] } | null
  >(null);
  // 저장한 값. rows 는 창을 열 때 찍은 사진이라, 고친 줄을 여기에 얹어 보여 준다.
  const [edits, setEdits] = useState<Record<number, T>>({});
  // 이 창에서 새로 만든 담당자. 같은 이유로 명단 끝에 얹는다.
  const [added, setAdded] = useState<T[]>([]);
  // 명함으로 채우는 중 — 새 줄에서만 쓴다.
  const [scanning, setScanning] = useState(false);
  const cardRef = useRef<HTMLInputElement>(null);
  // 열면 읽기부터 — 이 창은 대개 "이 회사가 뭐 하는 곳이었지"를 확인하러 연다. 곧장
  // 입력칸으로 열어 두면 확인하러 들어왔다가 잘못 눌러 회사 전 담당자의 값을 한꺼번에
  // 바꾸는 일이 생긴다(이 창의 저장은 한 명이 아니라 회사 전체에 닿는다).
  const [editing, setEditing] = useState(false);
  const canEditCompany = can("settings", "edit");
  const canAddContact = can("settings", "create");
  const canDeleteContact = can("settings", "delete");
  // 지운 사람을 빼고, 고친 사람은 고친 값으로 — 창 안의 모든 숫자·문구가 이것을 센다.
  // 새로 만든 줄은 rows 가 다시 불러와지면(메이커 창은 목록이 새로 고쳐질 때 rows 도 새로
  // 받는다) 거기에도 선다 — 같은 id 를 두 번 세우지 않는다. 고친 값은 어느 쪽에 있든 얹는다.
  const rowIds = new Set(rows.map((r) => r.id));
  const contacts = [
    ...rows.filter((r) => !gone.has(r.id)).map((r) => edits[r.id] ?? r),
    ...added.filter((r) => !gone.has(r.id) && !rowIds.has(r.id)).map((r) => edits[r.id] ?? r),
  ];
  // 새 줄인가 — id 가 아직 없다(만들어지면 서버가 준다).
  const addingNew = !!draft && draft.row.id === 0;

  // 빈 칸이 하나는 있어야 새 값을 칠 자리가 생긴다.
  const asRows = (list: string[] | undefined, flat: string) => {
    const v = contactValues(list, flat);
    return v.length ? v : [""];
  };
  const asList = (rows: string[]) => rows.map((v) => v.trim()).filter(Boolean);

  /** 새 담당자 한 줄 — 회사 것은 첫 담당자에게서 그대로 물려받고 사람 것만 비운다.
   *  목록에서 담당자를 더할 때와 같은 규칙이다(withCompanyDefaults). */
  function startAddContact() {
    const seed = rows[0];
    if (!seed) return;
    setErr("");
    setDraft({
      row: {
        ...seed, id: 0,
        contact: "", duty: "",
        emails: [], phones: [], regions: [],
        email: "", contact_phone: "", country: "",
      },
      emails: [""], phones: [""], regions: [""],
    });
  }

  /** 명함으로 새 줄을 채운다 — 회사는 이미 정해져 있으므로 사람 것만 받는다. */
  async function scanCard(file: File | null) {
    if (!file || !draft) return;
    setScanning(true);
    setErr("");
    try {
      const card = await parseBusinessCard(await downscaleImageFile(file));
      setDraft((d) => d && ({
        ...d,
        row: {
          ...d.row,
          contact: card.contact_name || d.row.contact,
          duty: card.job_title || d.row.duty,
        },
        emails: card.emails?.length ? [...card.emails] : d.emails,
        phones: card.phones?.length ? [...card.phones] : d.phones,
        regions: card.regions?.length ? [...card.regions] : d.regions,
      }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read the card");
    } finally {
      setScanning(false);
    }
  }

  function startEditContact(row: T) {
    setErr("");
    setDraft({
      row: { ...row },
      emails: asRows(row.emails, row.email),
      phones: asRows(row.phones, row.contact_phone),
      regions: asRows(row.regions, row.country),
    });
  }

  async function saveContact() {
    if (!draft) return;
    if (!addingNew && !onSaveContact) return;
    const emails = asList(draft.emails);
    const phones = asList(draft.phones);
    const regions = asList(draft.regions);
    // 첫 값을 대표 칸에도 넣는다 — 서버(_apply_multi)도 그렇게 하지만, 저장 직후
    // 이 창이 보여 줄 값은 여기서 만든 것이라 둘이 어긋나면 안 된다.
    const next: T = {
      ...draft.row,
      emails, phones, regions,
      email: emails[0] ?? "",
      contact_phone: phones[0] ?? "",
      country: regions[0] ?? "",
    };
    setBusy(true);
    if (addingNew) {
      if (!onCreateContact) { setBusy(false); return; }
      const { error, id } = await onCreateContact(next);
      setBusy(false);
      if (error) { setErr(error); return; }
      setAdded((prev) => [...prev, { ...next, id }]);
      setDraft(null);
      return;
    }
    const fail = onSaveContact ? await onSaveContact(next) : "";
    setBusy(false);
    if (fail) { setErr(fail); return; }
    setEdits((prev) => ({ ...prev, [next.id]: next }));
    setDraft(null);
  }

  async function delContact(row: T & { contact?: string }) {
    if (!onDeleteContact) return;
    const who = (row.contact || "").trim();
    if (!confirm(
      `Delete ${who ? `"${who}"` : "this contact"} from ${origName}?

`
      + "The company itself stays as long as another contact remains."
    )) return;
    setErr("");
    const fail = await onDeleteContact(row);
    if (fail) setErr(fail);
    else setGone((prev) => new Set(prev).add(row.id));
  }

  // 담당자별로 값이 다른 필드 — 저장하면 하나로 통일된다는 걸 미리 알린다.
  const mixed = [...fields,
                 ...(paymentTerms
                     ? [["payment_terms", "Payment terms"] as (typeof fields)[number]] : []),
                 ...(areas ?? []).map((a) => [a.key, a.label] as (typeof fields)[number])]
    .filter(([k]) => uniqStrings(rows.map((r) => String(r[k as keyof T] ?? ""))).length > 1)
    .map(([, label]) => label);

  // ←→ 로 옆 회사로 넘어가는 손짓은 없앴다. 창 밖에서 읽기만 할 때는 편했지만, 이제
  // 담당자를 이 창 안에서 고친다 — 이름 칸에서 커서를 한 칸 옮기려는 손짓이 창을 통째로
  // 옆 회사로 바꿔 버리고, 치던 값은 그대로 사라진다. 회사 사이 이동은 ◀ ▶ 단추가 든다.

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      const body: CompanyInfoSave = { name: origName, ...vals, addresses };
      // 태그 칸이 없는 창(고객사)은 이 키를 아예 보내지 않는다 — 보내면 서버가 빈
      // 목록으로 읽어 지워 버린다(None = 건드리지 않음이 서버의 규약이다).
      if (tags) body.category_ids = catIds;
      if (makerTags) body.maker_ids = makerIds;
      if (twinKinds.length && syncTwins) body.sync = twinKinds as PartnerImportKind[];
      // 대리점 칸이 없는 창(고객·거래선)은 이 키를 아예 보내지 않는다 — 보내면 서버가
      // 빈 목록으로 읽어 그 제조사의 대리점 표시를 전부 떼어 낸다.
      if (agencies) body.agencies = agencyNames;
      // 역할 칸이 없는 창(거래선·메이커)은 보내지 않는다.
      if (roles) body.roles = roleVals;
      if (name.trim() && name.trim() !== origName) body.rename = name.trim();
      const res = await save(body);
      const hit = Object.entries(res?.synced ?? {}).filter(([, n]) => Number(n) > 0);
      const ag = res?.agencies;
      const parts = [
        hit.length
          ? `Also updated ${hit.map(([k, n]) => `${n} ${PARTNER_KIND_LABEL[k as PartnerImportKind]} ${Number(n) === 1 ? "contact" : "contacts"}`).join(" · ")}.`
          : "",
        // 대리점은 거래선 쪽 태그를 고친 것이라, 몇 곳이 달라졌는지 말해 주어야 한다 —
        // 이 창에서 누른 손짓이 저쪽 명부의 값을 바꿨다는 사실이 화면에 남는다.
        ag && (ag.added || ag.removed)
          ? `Agency tag ${[ag.added ? `added on ${ag.added}` : "",
                           ag.removed ? `removed from ${ag.removed}` : ""]
              .filter(Boolean).join(" · ")} vendor record(s).`
          : "",
      ].filter(Boolean);
      setSyncNote(parts.join(" "));
      // 저장하면 읽기로 돌아온다 — 창을 닫아 버리면 방금 무엇을 저장했는지 확인할
      // 자리가 없고, 이어서 옆 회사로 넘어가려면 목록에서 그 회사를 다시 찾아야 한다.
      const finalName = name.trim() || origName;
      setBaseName(finalName);
      setEditing(false);
      setBusy(false);
      onSaved(finalName);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setBusy(false);
    }
  }

  if (!editing) {
    const roleSuggest = (roles?.suggest ?? []).filter((s) => !roleVals.includes(s.role));
    const shown: [string, React.ReactNode][] = [
      ["Company name", origName],
      // 역할 — 이 회사가 배에 대해 어떤 자리인가. 선박 데이터가 가리키는 것이 있으면 그 자리에서 Add.
      ...(roles ? [["Role", (roleVals.length || roleSuggest.length) ? (
        <span className="cr-row">
          {roleVals.length ? <RoleBadges roles={roleVals} /> : null}
          {roleSuggest.map((s) => (
            <span key={s.role} className="cr-sugg-line">
              <span title={s.vessels.join(", ")}>
                Suggested <b>{s.role}</b> — named on {s.vessels.length} vessel{s.vessels.length === 1 ? "" : "s"}
                {" "}({s.vessels.slice(0, 3).join(", ")}{s.vessels.length > 3 ? "…" : ""})
              </span>
              <button type="button" className="btn xs" disabled={roleBusy} onClick={() => addRole(s.role)}>Add</button>
            </span>
          ))}
        </span>
      ) : null] as [string, React.ReactNode]] : []),
      ["Address", addresses.length
        ? <span className="co-lines">{addresses.map((a, i) => <span key={i}>{a}</span>)}</span>
        : null],
      ...fields.map(([key, label]) => {
        const v = vals[String(key)] ?? "";
        // 홈페이지는 눌러서 갈 수 있어야 쓸모가 있다 — 주소 앞머리를 빼먹고 적는 일이
        // 흔해서, 없으면 붙여서 연다.
        const node = !v ? null : String(key) === "website"
          ? <a href={siteHref(v)} target="_blank" rel="noreferrer">{v}</a>
          : v;
        return [label, node] as [string, React.ReactNode];
      }),
      ...(paymentTerms
          ? [["Payment terms", vals.payment_terms || null] as [string, React.ReactNode]] : []),
      ...(tags ? [["Item categories",
                   catIds.length ? <CategoryBadges ids={catIds} /> : null,
                  ] as [string, React.ReactNode]] : []),
      ...(makerTags ? [["Makers supplied",
                        makerIds.length ? <MakerBadges ids={makerIds} /> : null,
                       ] as [string, React.ReactNode]] : []),
      // 제안 — 명부엔 없지만 견적·발주·메일에서 확인된 것. Add 하면 서버가 이 회사 전
      // 레코드의 태그에 넣고, 여기서는 위 두 칸에 곧바로 얹는다(다시 불러오기 전에도 보이게).
      ...(makerTags && tagSugg.length ? [["Suggested tags",
        <VendorTagSuggestions
          key="vts"
          company={origName}
          items={tagSugg}
          onDecided={(s, accepted) => {
            if (!accepted) return;
            if (s.kind === "maker") setMakerIds((p) => (p.includes(s.ref_id) ? p : [...p, s.ref_id]));
            else setCatIds((p) => (p.includes(s.ref_id) ? p : [...p, s.ref_id]));
            onSaved(origName);
          }}
        />,
      ] as [string, React.ReactNode]] : []),
      // 대리점 — 이 브랜드를 어디서 사나. 메이커 창을 여는 가장 흔한 이유인데(명부의
      // 제조사 대부분은 담당자도 연락처도 없다 — 우리가 직접 사는 상대가 아니라서다)
      // 지금까지 그 답은 거래선 목록에만 흩어져 있었다.
      ...(agencies ? [["Agency",
                       agencyNames.length ? <AgencyBadges names={agencyNames} /> : null,
                      ] as [string, React.ReactNode]] : []),
      // 배지는 개수만 말한다 — 눌러서 그 프로젝트들을 아래에 펼친다(창을 하나 더 띄우면
      // 이전/다음 회사로 넘겨 보던 흐름을 잃는다).
      ...(stats ? [[stats[0], projects ? (
        <button type="button" className="co-proj-toggle" aria-expanded={projOpen}
                onClick={() => setProjOpen((v) => !v)}
                title={projOpen ? "Hide projects" : "Show projects"}>
          {stats[1]}
          <span className="co-proj-caret" aria-hidden>{projOpen ? "▴" : "▾"}</span>
        </button>
      ) : stats[1]] as [string, React.ReactNode]] : []),
      // 이 회사가 다른 명부에도 서 있다 — 고칠 때 저쪽까지 닿는다는 것을 읽는
      // 화면에서 먼저 알린다(고치기로 들어간 다음에 알면 늦다).
      ...(twinKinds.length
          ? [["Also listed as",
              <span key="tw" className="co-twins">
                {twinKinds.map((k) => (
                  <span key={k} className="co-twin" title={`${origName} is also in the ${PARTNER_KIND_LABEL[k as PartnerImportKind]} book`}>
                    {PARTNER_KIND_LABEL[k as PartnerImportKind]}
                  </span>
                ))}
              </span>] as [string, React.ReactNode]]
          : []),
      ...(areas ?? []).map((a) => [a.label, vals[String(a.key)]
        ? <span className="co-para">{vals[String(a.key)]}</span> : null] as [string, React.ReactNode]),
      // 회사가 처음 명부에 오른 때와 그 계정 — 담당자 줄 가운데 가장 먼저 등록된 것.
      // 담당자마다의 등록은 아래 명단의 Registered 칸이 든다.
      ["Registered", <CreatedLine key="reg" row={firstCreated(contacts)} />],
    ];
    // 폼 팝업 기본폭(560px)보다 넓게 — 아래 담당자 표가 이름·담당분야·메일·연락처·
    // 지역 다섯 칸이라 기본폭에서는 칸마다 두세 줄로 접힌다.
    return (
      <Modal title={`${title} — ${origName}`} onClose={onClose} form maxWidth={960}>
        {prev || next ? (
          <div className="co-nav">
            <button type="button" className="btn tiny" disabled={!prev}
                    onClick={() => prev?.go()} title={prev ? `Previous company — ${prev.name}` : ""}>
              ◀ {prev ? prev.name : "—"}
            </button>
            {jump ? <CompanyJump jump={jump} /> : null}
            <button type="button" className="btn tiny" disabled={!next}
                    onClick={() => next?.go()} title={next ? `Next company — ${next.name}` : ""}>
              {next ? next.name : "—"} ▶
            </button>
          </div>
        ) : null}
        <div className="company-read">
          {vals.logo ? <img className="co-logo" src={vals.logo} alt="" /> : null}
          <dl>
            {shown.map(([label, node]) => (
              <div key={label} className="co-row">
                <dt>{label}</dt>
                <dd>{node ?? <span className="dash">—</span>}</dd>
              </div>
            ))}
          </dl>
          {projects && projOpen ? <CompanyProjects kind={projects} name={origName} /> : null}
          {/* 담당자 명단 — 위 값들이 회사 단위인 데 반해 이쪽은 사람마다 다른 값이라,
              같은 표에 섞지 않고 아래에 따로 세운다. 고치는 자리는 바깥 목록이다. */}
          <div className="co-contacts">
            <div className="co-contacts-hd">
              Contacts<span className="ms-badge">{contacts.length}</span>
              {onCreateContact && canAddContact ? (
                <button
                  type="button"
                  className="btn tiny co-contacts-add"
                  disabled={!!draft}
                  onClick={startAddContact}
                  title="Add one more contact for this company"
                >
                  ＋ Add contact
                </button>
              ) : null}
            </div>
            <table className="mini">
              <thead>
                <tr>
                  <th>Name</th><th>In charge of</th><th>Email</th><th>Phone</th><th>Region</th><th>Registered</th>
                  {onSaveContact || onDeleteContact ? <th className="co-edit-col" /> : null}
                </tr>
              </thead>
              <tbody>
                {contacts.map((r) => {
                  // 고치는 중인 줄은 그 자리에서 입력칸이 된다 — 창을 하나 더 띄우면
                  // 이름 하나 고치자고 이 명단을 잃는다(뒤에 누가 있었는지 다시 봐야 한다).
                  if (draft && draft.row.id === r.id) {
                    const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch });
                    const setRow = (patch: Partial<T>) => set({ row: { ...draft.row, ...patch } });
                    return (
                      <Fragment key={r.id}>
                      <tr className="co-row-edit">
                        <td>
                          <input value={draft.row.contact} placeholder="Name"
                                 onChange={(e) => setRow({ contact: e.target.value } as Partial<T>)} />
                        </td>
                        <td>
                          <input value={draft.row.duty} placeholder="Sales · Technical…"
                                 onChange={(e) => setRow({ duty: e.target.value } as Partial<T>)} />
                        </td>
                        <td>
                          <ContactMultiCell label="email" placeholder="name@company.com"
                                            values={draft.emails}
                                            onChange={(emails) => set({ emails })} />
                        </td>
                        <td>
                          <ContactMultiCell label="phone" placeholder="+65 1234 5678"
                                            values={draft.phones}
                                            onChange={(phones) => set({ phones })} />
                        </td>
                        <td>
                          <ContactMultiCell label="region" placeholder="Singapore"
                                            values={draft.regions}
                                            onChange={(regions) => set({ regions })} />
                        </td>
                        <td className="co-created"><CreatedCell row={r} /></td>
                        {/* 손잡이는 아래 한 줄로 내린다 — 마지막 칸에 밀어 넣으면
                            칸이 좁아 단추가 세로로 쌓인다. */}
                        <td className="co-edit-col" />
                      </tr>
                      <tr key={`${r.id}-tools`} className="co-row-tools">
                        <td colSpan={7}>
                          <div className="co-tools">
                            {/* 저장·취소는 오른쪽 끝 — 창 아래 Close·Edit 와 같은 자리 감각. */}
                            <span className="co-tools-gap" />
                            <button type="button" className="btn sm" disabled={busy}
                                    onClick={() => { setDraft(null); setErr(""); }}>✕ Cancel</button>
                            <button type="button" className="btn sm primary" disabled={busy}
                                    onClick={saveContact}>✓ Save</button>
                          </div>
                        </td>
                      </tr>
                      </Fragment>
                    );
                  }
                  const mails = contactValues(r.emails, r.email);
                  const tels = contactValues(r.phones, r.contact_phone);
                  const regions = contactValues(r.regions, r.country);
                  return (
                    <tr key={r.id}>
                      <td>{r.contact || <span className="dash">—</span>}</td>
                      <td>{r.duty || <span className="dash">—</span>}</td>
                      <td>
                        {mails.length ? (
                          <span className="co-lines">
                            {mails.map((m) => (
                              <MailAddress key={m} email={m} bounced={isBounced(m, r.bad_emails)} />
                            ))}
                          </span>
                        ) : <span className="dash">—</span>}
                      </td>
                      <td>
                        {tels.length
                          ? <span className="co-lines">{tels.map((t) => <span key={t}>{t}</span>)}</span>
                          : <span className="dash">—</span>}
                      </td>
                      <td>{regions.join(" · ") || <span className="dash">—</span>}</td>
                      <td className="co-created"><CreatedCell row={r} /></td>
                      {onSaveContact || onDeleteContact ? (
                        <td className="co-edit-col">
                          {onSaveContact && canEditCompany ? (
                            <button
                              type="button"
                              className="btn tiny"
                              disabled={!!draft}
                              onClick={() => startEditContact(r)}
                              title={`Edit ${r.contact || "this contact"}`}
                            >
                              ✎
                            </button>
                          ) : null}
                          {onDeleteContact && canDeleteContact ? (
                            <button
                              type="button"
                              className="btn tiny danger"
                              disabled={!!draft}
                              onClick={() => delContact(r)}
                              title={`Delete ${r.contact || "this contact"}`}
                            >
                              🗑
                            </button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
                {addingNew && draft ? (
                  // 새 담당자는 명단 끝의 빈 줄에서 만든다. 창을 하나 더 띄우지 않는
                  // 이유는 고칠 때와 같다 — 몇 명이 있는지 보면서 더해야 한다.
                  <tr className="co-row-edit co-row-new">
                    <td>
                      <input value={draft.row.contact} placeholder="Name" autoFocus
                             onChange={(e) => setDraft({ ...draft, row: { ...draft.row, contact: e.target.value } })} />
                    </td>
                    <td>
                      <input value={draft.row.duty} placeholder="Sales · Technical…"
                             onChange={(e) => setDraft({ ...draft, row: { ...draft.row, duty: e.target.value } })} />
                    </td>
                    <td>
                      <ContactMultiCell label="email" placeholder="name@company.com"
                                        values={draft.emails}
                                        onChange={(emails) => setDraft({ ...draft, emails })} />
                    </td>
                    <td>
                      <ContactMultiCell label="phone" placeholder="+65 1234 5678"
                                        values={draft.phones}
                                        onChange={(phones) => setDraft({ ...draft, phones })} />
                    </td>
                    <td>
                      <ContactMultiCell label="region" placeholder="Singapore"
                                        values={draft.regions}
                                        onChange={(regions) => setDraft({ ...draft, regions })} />
                    </td>
                    <td className="co-created"><span className="dash">—</span></td>
                    <td className="co-edit-col" />
                  </tr>
                ) : null}
                {addingNew && draft ? (
                  <tr className="co-row-tools co-row-tools--new">
                    <td colSpan={7}>
                      <div className="co-tools">
                        {/* 명함 스캔은 남긴다 — 새 사람을 만드는 가장 빠른 길이고, 창을
                            없앴다고 그 길까지 없앨 이유는 없다. 회사는 이미 정해져 있으므로
                            이름·직책·연락처만 받아 온다. */}
                        <input ref={cardRef} className="pimp-file-input" type="file"
                               accept="image/png,image/jpeg,image/webp,application/pdf"
                               onChange={(e) => { scanCard(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                        <button type="button" className="btn sm" disabled={busy || scanning}
                                onClick={() => cardRef.current?.click()}
                                title="Fill this row from a business card photo or PDF">
                          {scanning ? "📇 Reading…" : "📇 Scan card"}
                        </button>
                        <span className="co-tools-gap" />
                        <button type="button" className="btn sm primary" disabled={busy || scanning}
                                onClick={saveContact}>✓ Add</button>
                        <button type="button" className="btn sm" disabled={busy}
                                onClick={() => { setDraft(null); setErr(""); }}>✕ Cancel</button>
                      </div>
                    </td>
                  </tr>
                ) : null}
                {contacts.length === 0 && !addingNew ? (
                  <tr>
                    <td colSpan={7} className="co-contacts-none">
                      No contact left — this company is gone from the list.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            {err ? <span className="action-err">{err}</span> : null}
          </div>
          {syncNote ? <p className="co-sync-note">✓ {syncNote}</p> : null}
          <p className="hint-inline" style={{ display: "block", marginTop: 10 }}>
            The values above are company-level — editing them applies to all {contacts.length}{" "}
            {contacts.length === 1 ? "contact" : "contacts"} at once. Name, role, email, phone and
            region belong to each contact — press ✎ to edit that row in place.
            {/* 거래선 ↔ 메이커는 담당자 줄도 함께 간다(서버 _sync_contact_twins). 고객 명부는
                담당자가 '사는 사람'이라 잇지 않는다 — 그래서 그 짝일 때만 적는다. */}
            {contactTwins.length
              ? ` Adding, editing or deleting a contact here does the same in the ${contactTwins.map((k) => PARTNER_KIND_LABEL[k as PartnerImportKind]).join(" · ")} book.`
              : ""}
          </p>
        </div>
        <div className="form-actions">
          {canEditCompany ? (
            <button className="btn primary"
                    onClick={() => { setSyncNote(""); setEditing(true); }}>✎ Edit</button>
          ) : null}
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`${title} — ${origName}`} onClose={onClose} form maxWidth={960}>
      <div className="ms-copy-hint">
        Applies to all {rows.length} contacts of this company at once.
        {mixed.length ? ` Currently different per contact: ${mixed.join(", ")} — saving will make them the same.` : ""}
      </div>
      <div className="form-grid">
        <TextField label="Company name" value={name} onChange={setName} />
        <MultiValueField
          label="Address"
          placeholder="Head office / branch address"
          values={addresses}
          onChange={setAddresses}
        />
        {fields.map(([key, label]) => (
          <TextField
            key={String(key)}
            label={label}
            value={vals[String(key)] ?? ""}
            onChange={(v) => setVals({ ...vals, [String(key)]: v })}
          />
        ))}
        {paymentTerms ? (
          <PaymentTermsField
            value={vals.payment_terms ?? ""}
            onChange={(v) => setVals({ ...vals, payment_terms: v })}
          />
        ) : null}
        <LogoPasteField value={vals.logo ?? ""} onChange={(v) => setVals({ ...vals, logo: v })} />
        {/* 홈페이지로 받는 두 가지 — ① 기본 정보(회사 단위 칸), ② 태그 제안(거래선·메이커). */}
        <div className="site-fill-box">
          <SiteBasicFill
            website={vals.website ?? ""}
            kind={scan?.kind ?? "customer"}
            note="Address · logo · about · specialization (contacts are per person — add them below)"
            onResult={(p, logo) => {
              // 이 창의 칸은 회사 단위다. 이메일·전화는 담당자마다 따로 적는 칸이라 여기서 채우지 않는다.
              const filled: string[] = [];
              if (!name.trim() && p.company) { setName(p.company); filled.push("Company"); }
              const addAddr = uniqStrings(p.addresses ?? []).filter(
                (v) => !addresses.some((c) => c.trim().toLowerCase() === v.toLowerCase()));
              if (addAddr.length) {
                setAddresses([...addresses.filter((v) => v.trim()), ...addAddr]);
                filled.push("Address");
              }
              const nv = { ...vals };
              const put = (key: string, label: string, v?: string) => {
                if (!v?.trim() || !(key in nv) || (nv[key] ?? "").trim()) return;
                nv[key] = v.trim();
                filled.push(label);
              };
              put("logo", "Logo", logo);
              put("note", "About", p.about);
              put("specialization", "Specialization", p.specialization);
              put("tax_id", "Tax ID", p.tax_id);
              if (p.website && !/^https?:\/\//i.test((nv.website ?? "").trim())) nv.website = p.website;
              setVals(nv);
              return filled;
            }}
          />
          {scan ? (
            <WebsiteScanPanel
              kind={scan.kind}
              rowId={rows[0].id}
              website={vals.website ?? ""}
              catIds={catIds}
              onCats={setCatIds}
              makerIds={makerTags ? makerIds : undefined}
              onMakers={makerTags ? setMakerIds : undefined}
            />
          ) : null}
        </div>
        {tags ? (
          <CategoryTagPicker value={catIds} onChange={setCatIds} suggestions={tags.suggestions}
                             autofill={scan ? tagFill : undefined} />
        ) : null}
        {makerTags ? (
          <MakerTagPicker value={makerIds} onChange={setMakerIds} autofill={scan ? tagFill : undefined} />
        ) : null}
        {agencies ? <AgencyTagPicker value={agencyNames} onChange={setAgencyNames} /> : null}
        {roles ? <RolePicker value={roleVals} onChange={setRoleVals} /> : null}
        {twinKinds.length ? (
          <label className="form-field co-sync">
            <span>Also listed as</span>
            <label className="co-sync-check">
              <input type="checkbox" checked={syncTwins}
                     onChange={(e) => setSyncTwins(e.target.checked)} />
              <span>
                Apply to the{" "}
                <b>{twinKinds.map((k) => PARTNER_KIND_LABEL[k as PartnerImportKind]).join(" · ")}</b>
                {" "}record of the same name
              </span>
            </label>
            {/* 무엇이 가고 무엇이 안 가는지 미리 적는다 — 이 창의 저장은 되돌리는
                손짓이 없어서, 무엇이 닿는지 모른 채 누르게 두면 안 된다. */}
            <span className="hint-inline">
              Company name, address, website, logo and the description travel.
              Categories, what they make/supply and payment terms stay separate —
              they answer different questions in each book.
            </span>
          </label>
        ) : null}
        {(areas ?? []).map((a) => (
          <label key={String(a.key)} className="form-field company-area-field">
            <span>{a.label}</span>
            <textarea
              rows={a.rows ?? 4}
              placeholder={a.placeholder ?? ""}
              value={vals[String(a.key)] ?? ""}
              onChange={(e) => setVals({ ...vals, [String(a.key)]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="form-actions">
        <button className="btn primary" onClick={submit} disabled={busy || !name.trim()}>
          {busy ? "Saving…" : `Save to ${rows.length} contacts`}
        </button>
        {/* 고치다 그만두는 것과 창을 닫는 것은 다른 일이다 — 확인하러 온 김에 잠깐
            고쳐 보다 그만두면 읽기로 돌아오는 편이 자연스럽다. */}
        <button className="btn" onClick={() => { setEditing(false); setErr(""); }}>Cancel</button>
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </Modal>
  );
}

// 기존 등록값 중에서 고르거나(토글) 목록에 없으면 직접 입력하는 필드.
function PickOrTypeField({
  label,
  value,
  options,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <div className="form-field">
      <label>{label}</label>
      <ComboBox value={value ?? ""} onChange={onChange} options={options} placeholder={placeholder} />
      {hint ? <span className="hint-inline">{hint}</span> : null}
    </div>
  );
}

// 공백·중복(대소문자 무시) 제거한 선택지 목록.
function uniqStrings(values: (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const t = (v ?? "").trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

// 같은 회사명으로 등록된 레코드들(레코드 1건 = 담당자 1명이라 회사당 여러 행이 있다).
function sameCompanyRows<T extends { name: string }>(rows: T[], name: string): T[] {
  const key = (name || "").trim().toLowerCase();
  if (!key) return [];
  return rows.filter((r) => (r.name || "").trim().toLowerCase() === key);
}

// 회사명을 기존 목록에서 고르면(=정확히 일치하면) 그 회사에 등록된 공통 정보를
// 빈 칸에 한해 자동으로 채운다. 이미 입력한 값은 건드리지 않는다.
function withCompanyDefaults<T extends { name: string }>(form: T, rows: T[], name: string): T {
  const rec = { ...form, name } as Record<string, unknown>;
  const mates = sameCompanyRows(rows, name);
  if (!mates.length) return rec as unknown as T;
  // 회사 단위 값 — 같은 회사에 담당자를 하나 더 넣을 때 회사 소개·결제조건까지 물려준다.
  for (const key of ["tax_id", "tax_invoice_email", "payment_terms", "logo", "specialization",
                     "note", "website"]) {
    if (!(key in rec) || String(rec[key] ?? "").trim()) continue;
    const first = uniqStrings(mates.map((r) => String((r as Record<string, unknown>)[key] ?? "")))[0];
    if (first) rec[key] = first;
  }
  // 취급 분류도 회사 단위지만 글자가 아니라 id 목록이라 위 고리를 못 탄다 — 같은 회사에
  // 이미 달린 태그를 그대로 물려준다(담당자를 더 넣었다고 태그가 비면 안 된다).
  if ("category_ids" in rec && !((rec.category_ids as number[]) ?? []).length) {
    const tagged = (mates as { category_ids?: number[] }[]).find((r) => (r.category_ids ?? []).length);
    if (tagged) rec.category_ids = [...(tagged.category_ids ?? [])];
  }
  // 고객사 역할도 회사 단위 — 담당자를 더했다고 역할이 비면 안 된다.
  if ("roles" in rec && !((rec.roles as string[]) ?? []).length) {
    const all = companyRoles(mates as { roles?: string[] }[]);
    if (all.length) rec.roles = all;
  }
  // 대 줄 수 있는 제조사도 회사 단위 — 담당자를 더했다고 그 명단이 비면 안 된다.
  if ("maker_ids" in rec && !((rec.maker_ids as number[]) ?? []).length) {
    const tagged = (mates as { maker_ids?: number[] }[]).find((r) => (r.maker_ids ?? []).length);
    if (tagged) rec.maker_ids = [...(tagged.maker_ids ?? [])];
  }
  // 대리점(제조사 명부)은 '첫 값'이 아니라 **모아서** 물려준다. 이 값은 줄마다 제 몫만
  // 들고 있어서(거래선이 가리킨 그 줄에만 붙는다) 한 줄만 보면 회사의 명단이 아니다 —
  // 대표 줄이 아닌 줄을 집으면 비어 있고, 그대로 저장하면 회사의 대리점이 지워진다.
  if ("agencies" in rec && !((rec.agencies as string[]) ?? []).length) {
    const all = uniqStrings((mates as { agencies?: string[] }[]).flatMap((r) => r.agencies ?? []));
    if (all.length) rec.agencies = all;
  }
  // 주소는 회사 단위 정보(본사·지사) — 등록된 곳 전부를 그대로 물려준다.
  if ("addresses" in rec && !((rec.addresses as string[]) ?? []).length) {
    const list = companyAddresses(mates as { name: string; addresses?: string[]; address?: string }[]);
    if (list.length) {
      rec.addresses = list;
      rec.address = list[0];
    }
  }
  return rec as unknown as T;
}

// 회사에 등록된 주소 전부(담당자 레코드마다 복제돼 있으므로 합쳐서 중복 제거).
function companyAddresses(rows: { addresses?: string[]; address?: string }[]): string[] {
  return uniqStrings(rows.flatMap((r) => (r.addresses?.length ? r.addresses : [r.address ?? ""])));
}

// 명함 인식 결과를 폼에 반영 — 빈 칸만 채우고, 이메일·연락처·지역은 없는 값만 추가한다.
// 반환값 filled = 실제로 채워진 항목 라벨(사용자에게 무엇이 들어갔는지 보여주기 위함).
function applyBusinessCard<
  T extends {
    name: string; contact: string; address: string;
    addresses: string[]; emails: string[]; phones: string[]; regions: string[];
  }
>(form: T, card: BusinessCardOcr): { next: T; filled: string[] } {
  const rec = { ...form } as Record<string, unknown>;
  const filled: string[] = [];

  function text(key: string, label: string, value?: string) {
    const v = (value ?? "").trim();
    if (!v || !(key in rec) || String(rec[key] ?? "").trim()) return;
    rec[key] = v;
    filled.push(label);
  }
  function multi(key: string, label: string, values?: string[]) {
    const cur = ((rec[key] as string[]) ?? []).filter((v) => v.trim());
    const add = uniqStrings(values ?? []).filter(
      (v) => !cur.some((c) => c.trim().toLowerCase() === v.toLowerCase())
    );
    if (!add.length) return;
    rec[key] = [...cur, ...add];
    filled.push(label);
  }

  text("name", "Company", card.company);
  text("contact", "Contact name", card.contact_name);
  text("tax_id", "Tax ID", card.tax_id);
  // 명함의 주소는 그 담당자가 있는 곳 — 이미 등록된 본사·지사 목록에 없을 때만 덧붙인다.
  multi("addresses", "Address", card.address ? [card.address] : []);
  rec.address = ((rec.addresses as string[]) ?? [])[0] ?? "";
  multi("emails", "Email", card.emails);
  multi("phones", "Phone", card.phones);
  multi("regions", "Region", card.regions);

  return { next: rec as unknown as T, filled };
}

// 홈페이지 읽기 결과를 폼에 반영 — 명함과 같은 규칙: 빈 칸만 채우고, 다중값은 없는 값만 더한다.
function applySiteProfile<
  T extends {
    name: string; contact: string; address: string; website: string; logo: string; note: string;
    specialization: string;
    addresses: string[]; emails: string[]; phones: string[]; regions: string[];
  }
>(form: T, p: SiteProfile, logo: string): { next: T; filled: string[] } {
  const card = applyBusinessCard(form, {
    company: p.company, tax_id: p.tax_id, emails: p.emails, phones: p.phones, regions: p.regions,
  });
  const rec = { ...card.next } as Record<string, unknown>;
  const filled = [...card.filled];
  // 주소는 본사·지사 여럿 — 명함(한 줄)과 달리 목록째 들어온다.
  const cur = ((rec.addresses as string[]) ?? []).filter((v) => v.trim());
  const add = uniqStrings(p.addresses ?? []).filter(
    (v) => !cur.some((c) => c.trim().toLowerCase() === v.toLowerCase())
  );
  if (add.length) {
    rec.addresses = [...cur, ...add];
    rec.address = (rec.addresses as string[])[0] ?? "";
    filled.push("Address");
  }
  function text(key: string, label: string, value?: string) {
    const v = (value ?? "").trim();
    if (!v || !(key in rec) || String(rec[key] ?? "").trim()) return;
    rec[key] = v;
    filled.push(label);
  }
  text("specialization", "Specialization", p.specialization);
  text("note", "About", p.about);
  text("logo", "Logo", logo);
  // 앞머리 없이 적은 주소는 열리는 꼴(https://…)로 바로잡는다.
  if (p.website && !/^https?:\/\//i.test(String(rec.website ?? "").trim())) rec.website = p.website;
  return { next: rec as unknown as T, filled };
}

// ① 기본 정보 — 홈페이지를 읽어(서버가 Claude 로) 회사명·주소·연락처·소개·취급품목·로고를
// 돌려준다. 어디에 어떻게 채울지는 부르는 쪽(onResult)이 정한다 — + New 폼과 회사 정보
// 창은 칸의 생김새가 달라서다. onResult 는 실제로 채운 칸 이름을 돌려준다.
// 홈페이지로 받는 두 가지 중 ② 태그(취급 분류·메이커)는 WebsiteScanPanel 이 따로 맡는다.
function SiteBasicFill({ website, kind, onResult, note }: {
  website: string;
  kind: "customer" | "vendor" | "maker";
  onResult: (p: SiteProfile, logo: string) => string[];
  /** 버튼 옆 설명 — 무엇이 채워지는지. */
  note?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [filled, setFilled] = useState<string[]>([]);
  const site = website.trim();

  async function run() {
    if (!site || busy) return;
    setBusy(true);
    setErr("");
    setFilled([]);
    try {
      const p = await fetchSiteProfile(site, kind);
      let logo = "";
      if (p.logo) {
        try {
          const blob = await (await fetch(p.logo)).blob();
          logo = await fileToLogoDataUrl(new File([blob], "logo", { type: blob.type }));
        } catch {
          logo = "";   // 그림이 깨졌으면 로고만 건너뛴다 — 나머지 칸은 살린다
        }
      }
      const got = onResult(p, logo);
      setFilled(got);
      if (!got.length) setErr("홈페이지에서 새로 채울 내용을 찾지 못했습니다(이미 입력된 칸은 덮어쓰지 않습니다).");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "홈페이지 읽기 실패");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-field site-fill-field">
      <span>① Basic info from website</span>
      <div className="scan-bar">
        <button type="button" className="btn sm" disabled={busy || !site} onClick={run}
                title={site ? `Read ${site} and fill empty fields` : "Enter the website first"}>
          {busy ? "Reading…" : "✨ Fill basic info"}
        </button>
        {!site ? <span className="hint-inline">Enter the website first.</span>
          : busy ? <span className="hint-inline">홈페이지를 읽는 중입니다 — 20~30초 걸립니다.</span>
          : !filled.length && !err ? <span className="hint-inline">{note}</span> : null}
      </div>
      {filled.length ? <span className="action-ok">Filled: {filled.join(", ")}</span> : null}
      {err ? <span className="action-err">{err}</span> : null}
    </div>
  );
}

// + New 폼의 Website 칸 — 주소 입력 아래에 ① 기본 정보, ② 태그 제안(거래선·메이커)을 둔다.
// 읽는 데 20~40초 걸린다 — 그사이 사람이 적은 값을 덮지 않도록 끝난 시점의 폼에 얹는다.
function WebsiteAutofillField<
  T extends {
    name: string; contact: string; address: string; website: string; logo: string; note: string;
    specialization: string;
    addresses: string[]; emails: string[]; phones: string[]; regions: string[];
  }
>({ label, form, setForm, kind }: {
  label: string; form: T; setForm: (next: T) => void; kind: "customer" | "vendor" | "maker";
}) {
  const latest = useRef(form);
  latest.current = form;
  const rec = form as unknown as { category_ids?: number[]; maker_ids?: number[] };
  const patch = (p: Partial<{ category_ids: number[]; maker_ids: number[] }>) =>
    setForm({ ...latest.current, ...p });

  return (
    <>
      <TextField label={label} value={form.website}
                 onChange={(website) => setForm({ ...form, website })} />
      <div className="site-fill-box">
        <SiteBasicFill
          website={form.website}
          kind={kind}
          note="Company name · address · email · phone · logo · about · specialization"
          onResult={(p, logo) => {
            const { next, filled } = applySiteProfile(latest.current, p, logo);
            setForm(next);
            return filled;
          }}
        />
        {kind !== "customer" && rec.category_ids ? (
          <WebsiteScanPanel
            kind={kind}
            rowId={null}
            name={form.name}
            website={form.website}
            catIds={rec.category_ids}
            onCats={(category_ids) => patch({ category_ids })}
            makerIds={rec.maker_ids}
            onMakers={rec.maker_ids ? (maker_ids) => patch({ maker_ids }) : undefined}
          />
        ) : null}
      </div>
    </>
  );
}

// 명함 스캔 패널 — 사진을 붙여넣거나(Ctrl+V) 파일을 고르면 Claude 비전이 읽어
// 회사·담당자·주소·사업자번호·이메일·연락처를 아래 입력칸에 채워 준다.
function BusinessCardScan({ onApply }: { onApply: (card: BusinessCardOcr) => string[] }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [filled, setFilled] = useState<string[]>([]);
  const [preview, setPreview] = useState("");

  async function scan(file: File | null) {
    if (!file) return;
    setBusy(true);
    setErr("");
    setFilled([]);
    try {
      if (file.type.startsWith("image/")) {
        setPreview(await fileToLogoDataUrl(file, 320).catch(() => ""));
      } else {
        setPreview("");
      }
      const card = await parseBusinessCard(await downscaleImageFile(file));
      const applied = onApply(card);
      setFilled(applied);
      if (!applied.length) {
        setErr("명함에서 새로 채울 내용을 찾지 못했습니다(이미 입력된 칸은 덮어쓰지 않습니다).");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "명함 인식 실패");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bc-scan">
      <div className="bc-scan-head">
        <span className="bc-scan-title">📇 Scan business card</span>
        <span className="hint-inline">
          명함 사진을 붙여넣거나(Ctrl+V) 파일을 고르면 아래 칸이 자동으로 채워집니다 — 비어 있는 칸만
          채우고, 이메일·연락처는 없는 값만 추가합니다.
        </span>
      </div>
      <div
        className="logo-drop bc-drop"
        tabIndex={0}
        onPaste={(e) => {
          const img = imageFromClipboard(e);
          if (img) {
            e.preventDefault();
            scan(img);
          }
        }}
      >
        {preview ? (
          <img className="bc-preview" src={preview} alt="business card" />
        ) : (
          <span className="logo-hint">Click here and paste (Ctrl+V), or choose a photo / PDF</span>
        )}
      </div>
      <div className="logo-actions">
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          disabled={busy}
          onChange={(e) => {
            scan(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
        {busy ? <span className="hint-inline">Reading card…</span> : null}
        {filled.length ? <span className="action-ok">Filled: {filled.join(", ")}</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </div>
  );
}

// 목록 셀 — 대표(첫 값) + 추가 개수(예: "a@x.com +1"). 리스트가 비면 flat 값 표시.
function MultiCell({ values, flat }: { values?: string[]; flat: string }) {
  const list = (values ?? []).filter(Boolean);
  const first = list[0] || flat || "—";
  const extra = list.length > 1 ? list.length - 1 : 0;
  // 칸이 좁아 값이 …으로 잘릴 수 있다(지역 칸) — 전체는 title 로 남긴다.
  return (
    <span title={list.length ? list.join(", ") : flat || undefined}>
      {first}
      {extra > 0 ? <span className="mv-more"> +{extra}</span> : null}
    </span>
  );
}

// 다중값 입력(이메일·연락처·지역 등) — 값 여러 개를 추가·삭제. 맨 위 = 대표(문서·메일용).
function MultiValueField({
  label,
  placeholder,
  values,
  onChange,
  combo,
}: {
  label: string;
  placeholder?: string;
  values: string[];
  onChange: (next: string[]) => void;
  /** 지역 칸 — 빈 칸에 아무렇게나 적는 대신 토글로 고른다(직접 입력도 그대로). */
  combo?: "region";
}) {
  const list = values.length ? values : [""];
  function set(i: number, v: string) {
    onChange(list.map((x, idx) => (idx === i ? v : x)));
  }
  function add() {
    onChange([...list, ""]);
  }
  function remove(i: number) {
    const next = list.filter((_, idx) => idx !== i);
    onChange(next.length ? next : [""]);
  }
  return (
    <div className="form-field mv-field">
      <span>{label} <span className="mv-hint">(multiple — top one is primary)</span></span>
      <div className="mv-list">
        {list.map((v, i) => (
          <div key={i} className="mv-row">
            {combo === "region" ? (
              <div className="mv-combo">
                <RegionCombo value={v} placeholder={placeholder} onChange={(x) => set(i, x)} />
              </div>
            ) : (
              <input className="mv-in" placeholder={placeholder} value={v} onChange={(e) => set(i, e.target.value)} />
            )}
            {i === 0 ? <span className="mv-primary" title="Used on documents & emails">Primary</span> : null}
            {list.length > 1 ? (
              <button type="button" className="btn sm danger mv-del" onClick={() => remove(i)} title="Remove">✕</button>
            ) : null}
          </div>
        ))}
      </div>
      <button type="button" className="btn sm mv-add" onClick={add}>+ Add {label.toLowerCase()}</button>
    </div>
  );
}

// 기본 결제조건 콤보박스 — 추천 목록에서 선택하거나 직접 입력. 여기 등록한 값이
// 3·4단계 견적 상세편집의 Payment Terms 기본값으로 불려온다.
function PaymentTermsField({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="form-field">
      <label>Payment Terms</label>
      <ComboBox
        value={value ?? ""}
        onChange={onChange}
        options={PAYMENT_TERMS_PRESETS}
        placeholder="Select or type…"
      />
    </div>
  );
}

// 회사 로고 붙여넣기 필드 — 캡쳐본을 Ctrl+V 로 붙이거나 파일 선택으로 등록.
// 이미지는 96px 로 축소한 data URL 로 저장된다.
function LogoPasteField({
  value,
  onChange,
}: {
  value: string;
  onChange: (dataUrl: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function useFile(file: File | null) {
    if (!file) return;
    setBusy(true);
    setErr("");
    try {
      onChange(await fileToLogoDataUrl(file));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Image error");
    } finally {
      setBusy(false);
    }
  }

  return (
    // 바깥을 <label> 로 두면 로고 박스·캡션 등 아무 데나 클릭해도 파일창이 열린다.
    // <div> 로 바꿔, 파일창은 "파일 선택" 버튼(파일 input)에서만 열리게 한다.
    // 로고 박스 클릭은 붙여넣기(Ctrl+V)를 위한 포커스 용도로만 동작.
    <div className="form-field logo-field">
      <span>Company logo</span>
      <div
        className="logo-drop"
        tabIndex={0}
        onPaste={(e) => {
          const img = imageFromClipboard(e);
          if (img) {
            e.preventDefault();
            useFile(img);
          }
        }}
      >
        {value ? (
          <img className="logo-preview" src={value} alt="logo" />
        ) : (
          <span className="logo-hint">Click here and paste (Ctrl+V), or choose a file</span>
        )}
      </div>
      <div className="logo-actions">
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          onChange={(e) => useFile(e.target.files?.[0] ?? null)}
        />
        {value ? (
          <button type="button" className="btn" onClick={() => onChange("")}>
            Remove
          </button>
        ) : null}
        {busy ? <span className="hint-inline">Processing…</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </div>
  );
}

const EMPTY_VENDOR: SettingsVendor = {
  id: 0, name: "", contact: "", duty: "", contact_phone: "", email: "", specialization: "", website: "", note: "",
  country: "", address: "", payment_terms: "", logo: "",
  addresses: [], emails: [], phones: [], regions: [], category_ids: [], maker_ids: [],
};

export function VendorsTab({ newFlow, openCompany }: { newFlow?: PartnerNewFlow; openCompany?: string } = {}) {
  const catText = useCategoryText();
  const makerText = useMakerText();
  const makerNames = useMakerNames();
  const catNames = useCategoryNames();
  const [company, setCompany] = useState<
    CompanyNavCtx<SettingsVendor> | null
  >(null);
  // ?company=<회사명> — 목록이 처음 불려 오면 그 회사의 Company info 창을 연다(한 번만).
  const deepCompany = useRef(firstNonEmpty(openCompany, useSearchParams().get("company")));
  const [reloadKey, setReloadKey] = useState(0);
  // 마지막으로 저장한 회사명 — 새 목록에서 열려 있는 창의 회사를 되찾는 열쇠다.
  // 이름째 바꿔 저장하면 창이 든 사진의 이름은 이미 옛것이라 그것으로는 못 찾는다.
  const savedName = useRef("");
  // 실적에서 뽑은 분류 제안 — 회사명으로 찾는다(레코드 1 = 담당자 1 이라 vendor_id 로
  // 묶으면 같은 회사가 담당자별로 갈린다). 실패해도 화면은 그대로 나와야 하므로 삼킨다.
  const [suggest, setSuggest] = useState<VendorCategorySuggestion[]>([]);
  useEffect(() => {
    fetchVendorCategorySuggestions().then((d) => setSuggest(d.rows)).catch(() => setSuggest([]));
  }, []);
  const suggestFor = (name: string) =>
    suggest.find((r) => r.company.trim().toLowerCase() === (name || "").trim().toLowerCase())?.categories;

  return (
    <>
    {company ? (
      <CompanyInfoModal
        key={company.groups[company.index]?.[0]?.name ?? company.index}
        rows={company.groups[company.index] ?? []}
        projects="vendors"
        stats={["Projects → Quoted back", (
          <VendorReplyBadge
            total={company.groups[company.index]?.[0]?.co_deals ?? 0}
            answered={company.groups[company.index]?.[0]?.co_deals_answered ?? 0}
          />
        )]}
        {...companyNav(company, setCompany)}
        // 담당자를 더하고 고치고 지우는 일이 모두 이 창 안에서 끝난다 — 명단이 곧
        // 결과를 보여 준다. 창을 하나 더 띄우면 그 명단을 잃는다.
        // 같은 이름으로 다른 명부에도 서 있는가 — 회사 값을 고칠 때 저쪽에도 옮길지 묻는다.
        twins={company.groups[company.index]?.[0]?.twins}
        onSaveContact={company.saveRow}
        onCreateContact={company.createRow}
        onDeleteContact={company.removeRow}
        tags={{
          initial: company.groups[company.index]?.find((r) => (r.category_ids ?? []).length)
                     ?.category_ids ?? [],
          suggestions: suggestFor(company.groups[company.index]?.[0]?.name ?? ""),
        }}
        makerTags={{
          initial: company.groups[company.index]?.find((r) => (r.maker_ids ?? []).length)
                     ?.maker_ids ?? [],
        }}
        fields={[
          ["website", "Website"],
          // 대금을 보낼 계좌 — Finance 캘린더의 지급 상세 창에서 적은 값과 같은 칸이라
          // 어느 쪽에서 고쳐도 양쪽에 같이 보인다.
          ["bank_name", "Bank"],
          ["bank_account", "Account No."],
          ["bank_holder", "Account holder"],
          ["bank_swift", "SWIFT"],
        ]}
        areas={[
          { key: "specialization", label: "Specialization", rows: 3,
            placeholder: "Engine spares, hydraulics, deck machinery…" },
          { key: "note", label: "About this company", rows: 5,
            placeholder: "What they make or represent, which brands they carry, where they are based…" },
        ]}
        scan={{ kind: "vendor" }}
        save={updateVendorCompanyInfo}
        onClose={() => { setCompany(null); closePartnerPopup(); }}
        onSaved={(name) => {
          savedName.current = name ?? "";
          setReloadKey((k) => k + 1);
          invalidateVendorLogos();
        }}
      />
    ) : null}
    <MasterSection<SettingsVendor>
      newFlow={newFlow}
      hideSearch
      title="Vendor"
      empty={EMPTY_VENDOR}
      reloadKey={reloadKey}
      // 검색이 제조사 이름까지 닿아야 이 명단이 쓸모가 있다 — "YANMAR 는 어디에
      // 물어보지"가 이 칸을 만든 이유이고, 그 물음은 검색창에서 시작한다.
      searchText={(r) => `${contactSearchText(r)} ${makerText(r.maker_ids)}`}
      printCols={vendorPrintCols(catText, makerText)}
      importKind="vendors"
      scrollBody
      group={{
        by: (r) => r.name,
        cells: (rs, open) => [
          <GroupNameCell key="n" rows={rs} open={open} />,
          <span key="r" className="ms-group-sub">{regionSummary(rs)}</span>,
          <span key="c" className="ms-group-sub">{nameSummary(rs)}</span>,
          <span key="w" className="ms-group-sub"><SiteCell value={companySite(rs)} /></span>,
          <VendorReplyBadge key="d" total={rs[0].co_deals ?? 0} answered={rs[0].co_deals_answered ?? 0} />,
          <span key="mk" className="ms-group-sub">
            <MakerBadges ids={companyIds(rs, "maker_ids")} max={4} empty={<span className="dash">—</span>} />
          </span>,
          <span key="ct" className="ms-group-sub">
            <CategoryBadges ids={companyIds(rs, "category_ids")} max={4} empty={<span className="dash">—</span>} />
          </span>,
          <span key="s" className="ms-group-sub">
            {summarize(uniqStrings(rs.map((r) => r.specialization)), " · ", 2)}
          </span>,
          <CreatedCell key="cr" row={firstCreated(rs)} rows={rs} />,
        ],
        flat: true,
        onRowClick: (_rs, nav) => { savedName.current = ""; setCompany(nav); },
        // 저장 뒤 새로 불려 온 목록을 열려 있는 창에 그대로 건넨다 — 안 그러면 창은
        // 열 때 찍은 사진을 계속 들고 있어, 옆 회사에 갔다 오는 순간 저장 전 값이
        // 되돌아온다(그 상태로 다시 저장하면 방금 적은 것이 진짜로 지워진다).
        onRowsSync: (find) => {
          // 알림에서 ?company= 로 왔으면 첫 목록에서 그 회사 창을 연다(한 번만).
          if (deepCompany.current) {
            const hit = find(deepCompany.current);
            deepCompany.current = "";
            dropCompanyParam();
            if (hit) { setCompany(hit); return; }
          }
          setCompany((cur) => (cur
            ? find(savedName.current || cur.groups[cur.index]?.[0]?.name || "") ?? cur
            : cur));
        },
        newRow: (rs) => withCompanyDefaults(EMPTY_VENDOR, rs, rs[0].name),
        summary: (g, n) => `${g} vendors · ${n} contacts`,
      }}
      headCols={vendorHeadCols(makerNames, catNames)}
      load={fetchSettingsVendors}
      create={createSettingsVendor}
      update={updateSettingsVendor}
      remove={deleteSettingsVendor}
      onSaved={invalidateVendorLogos}
      transfer={{ kind: "vendors", nameOf: (r) => r.name, onDone: invalidatePartnerCaches }}
      columns={[
        ["name", "Company name", (r) => (
          <span className="cust-name">
            {r.logo ? <img className="cust-logo" src={r.logo} alt="" /> : null}
            <span className="cust-name-text">{r.name || "—"}</span>
          </span>
        )],
        ["country", "Region", (r) => <MultiCell values={r.regions} flat={r.country} />, "ms-region"],
        ["contact", "Contact"],
        ["website", "Website", (r) => <SiteCell value={r.website} />, "ms-site"],
        // 담당자 줄은 그 담당자 몫만 — 회사 합계는 위 그룹 줄이 든다.
        ["deals", "Projects",
          (r) => <VendorReplyBadge total={r.deals ?? 0} answered={r.deals_answered ?? 0} sub />,
          "ms-deals"],
        // 셋 다 회사 줄이 든다(아래 group.cells) — 회사 단위 값이라 담당자마다
        // 되풀이하면 세 담당자가 있는 회사는 같은 말을 세 번 한다.
        ["maker_ids", "Maker", undefined, "ms-maker"],
        ["category_ids", "Category", undefined, "ms-cat"],
        ["specialization", "Specialization", undefined, "ms-spec"],
        ["created_at", "Registered", (r) => <CreatedCell row={r} />, "ms-created"],
      ]}
      // 처음 등록할 때 보이는 칸 = 🏢 Company info 창이 든 칸 그대로, 그 차례대로.
      // 둘이 달랐던 동안에는 회사를 새로 만들면서 홈페이지·결제조건·로고·취급 분류·
      // 제조사·회사 소개를 적을 자리가 없어, 등록을 마치자마자 같은 회사를 다시 열어
      // 회사 정보 창에서 처음부터 채워야 했다.
      fields={[
        ["name", "Vendor *"],
        ["address", "Address"],
        ["website", "Website"],
        ["payment_terms", "Payment Terms"],
        ["logo", "Company logo"],
        ["category_ids", "Item categories"],
        ["maker_ids", "Makers supplied"],
        ["specialization", "Specialization"],
        ["note", "About this company"],
        // 여기서부터는 사람의 것 — 회사가 이미 정해진 창(담당자 추가·수정)에서는
        // 위의 회사 칸이 통째로 빠지고 이 아래만 남는다.
        ["contact", "Contact name"],
        ["duty", "In charge of"],
      ]}
      required="name"
      topForm={(form, setForm) => (
        <BusinessCardScan
          onApply={(card) => {
            const { next, filled } = applyBusinessCard(form, card);
            setForm(next);
            return filled;
          }}
        />
      )}
      renderField={({ key, label, form, setForm, rows }) => {
        // 홈페이지 주소 → 빈 칸 자동 채우기(명함 스캔의 짝).
        if (key === "website") {
          return <WebsiteAutofillField label={label} form={form} setForm={setForm} kind="vendor" />;
        }
        if (key === "name") {
          return (
            <PickOrTypeField
              label={label}
              value={form.name}
              options={uniqStrings(rows.map((r) => r.name))}
              placeholder="Select an existing vendor or type a new one…"
              onChange={(v) => setForm(withCompanyDefaults(form, rows, v))}
            />
          );
        }
        // 주소 = 본사·지사가 여럿일 수 있어 다중값. 첫 줄(대표)이 문서에 인쇄된다.
        if (key === "address") {
          return (
            <MultiValueField
              label={label}
              placeholder="Head office / branch address"
              values={form.addresses}
              onChange={(addresses) => setForm({ ...form, addresses, address: addresses[0] ?? "" })}
            />
          );
        }
        // 아래 넷은 회사 정보 창이 쓰는 그 부품 그대로다 — 같은 값을 받는 자리가
        // 등록과 편집에서 다르게 생기면 무엇을 적는 칸인지 두 번 배워야 한다.
        if (key === "payment_terms") {
          return (
            <PaymentTermsField
              value={form.payment_terms}
              onChange={(payment_terms) => setForm({ ...form, payment_terms })}
            />
          );
        }
        if (key === "logo") {
          return <LogoPasteField value={form.logo} onChange={(logo) => setForm({ ...form, logo })} />;
        }
        if (key === "category_ids") {
          return (
            <CategoryTagPicker
              value={form.category_ids}
              onChange={(category_ids) => setForm({ ...form, category_ids })}
              // 이미 아는 회사라면 실적에서 뽑은 제안을 함께 내민다(회사 정보 창과 같다).
              suggestions={suggestFor(form.name)}
              autofill={tagAutofill({ kind: "vendor", company: form.name, website: form.website, rowId: null,
                                      history: suggestFor(form.name) })}
            />
          );
        }
        if (key === "maker_ids") {
          return (
            <MakerTagPicker
              value={form.maker_ids}
              onChange={(maker_ids) => setForm({ ...form, maker_ids })}
              autofill={tagAutofill({ kind: "vendor", company: form.name, website: form.website, rowId: null,
                                      history: suggestFor(form.name) })}
            />
          );
        }
        // 취급품목·회사 소개는 문장으로 적는 칸이다 — 한 줄 칸에 넣으면 앞머리만
        // 보여, 적어 둔 값을 확인하려면 캐럿을 끝까지 밀어야 한다(회사 정보 창과 같다).
        if (key === "specialization" || key === "note") {
          const area = key === "specialization"
            ? { rows: 3, placeholder: "Engine spares, hydraulics, deck machinery…" }
            : { rows: 5, placeholder: "What they make or represent, which brands they carry, where they are based…" };
          return (
            <label className="form-field company-area-field">
              <span>{label}</span>
              <textarea
                rows={area.rows}
                placeholder={area.placeholder}
                value={String(form[key] ?? "")}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            </label>
          );
        }
        return null;
      }}
      // 고객과 같은 규칙 — 회사 것은 🏢 Company info 에서 고친다. 회사가 이미 정해진
      // 창(담당자 추가·수정)에서는 이 칸들이 통째로 빠지고, 회사를 새로 만드는 + New
      // 에서만 선다 — 그때는 회사도 함께 만들어지는 중이라서다.
      companyFields={["name", "address", "website", "payment_terms", "logo",
                      "category_ids", "maker_ids", "specialization", "note"]}
      extraForm={(form, setForm) => (
        <>
          <MultiValueField label="Email" placeholder="name@company.com" values={form.emails} onChange={(emails) => setForm({ ...form, emails })} />
          <MultiValueField label="Phone" placeholder="+65 1234 5678" values={form.phones} onChange={(phones) => setForm({ ...form, phones })} />
          <MultiValueField label="Region" placeholder="Singapore" combo="region" values={form.regions} onChange={(regions) => setForm({ ...form, regions })} />
        </>
      )}
      allowCopy
      copyHint="Copies this info into a new record — keep the company, change the contact/email/region for a different person."
    />
    </>
  );
}

export function VesselsTab({ newFlow, openVesselId }: { newFlow?: PartnerNewFlow; openVesselId?: number } = {}) {
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  useEffect(() => {
    fetchCustomers().then(setCustomers).catch(() => setCustomers([]));
  }, []);
  // 마지막 IMO 조회 결과 — 폼의 IMO 가 그 번호일 때만 보인다(다른 배를 열면 사라진다).
  const [lookup, setLookup] = useState<VesselLookupResult | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [sanc, setSanc] = useState<SanctionsStatus | null>(null);
  useEffect(() => {
    fetchSanctionsStatus().then(setSanc).catch(() => setSanc(null));
  }, []);
  // 일괄 채우기 — 선종·기국·선주·관리사 중 빈 칸이 있는 배만, 빈 칸만 채운다(사람이 적은 값은 덮지 않는다).
  const [fill, setFill] = useState<{ done: number; total: number; filled: number; failed: number; error?: string } | null>(null);
  async function fillEmpty() {
    const all = await fetchSettingsVessels();
    const todo = all.filter((v) => /\d{7}/.test(v.imo || "")
      && (!v.vessel_type || !v.ais_flag || !v.registered_owner || !v.ism_manager));
    if (!todo.length) {
      alert("Every vessel with an IMO number already has type, flag, owner and manager.");
      return;
    }
    if (!confirm(`Look up ${todo.length} vessel(s) on the web and fill only their empty Vessel type / AIS Flag / Owner / ISM manager?\n`
      + `About 20 seconds each. Values come from public ship pages — spot-check them afterwards (Equasis is the authoritative source).`)) return;
    const st: { done: number; total: number; filled: number; failed: number; error?: string } =
      { done: 0, total: todo.length, filled: 0, failed: 0 };
    setFill({ ...st });
    let streak = 0;   // 같은 오류가 연달아 난 횟수
    for (const v of todo) {
      try {
        const r = await lookupVessel(v.imo, v.name);
        const vessel_type = v.vessel_type || r.vessel_type || "";
        const ais_flag = v.ais_flag || r.flag || "";
        const registered_owner = v.registered_owner || r.registered_owner || "";
        const ism_manager = v.ism_manager || r.ism_manager || "";
        const ownerNew = registered_owner !== (v.registered_owner || "") || ism_manager !== (v.ism_manager || "");
        if (vessel_type !== v.vessel_type || ais_flag !== v.ais_flag || ownerNew) {
          const { customer: _c, sanctions: _s, id: _id, ...rest } = v;
          await updateSettingsVessel(v.id, {
            ...rest, vessel_type, ais_flag, registered_owner, ism_manager,
            owner_checked: ownerNew ? todayYmd() : (v.owner_checked || ""),
          });
          st.filled++;
        }
        streak = 0;
      } catch (e) {
        st.failed++;
        // 이유를 버리지 않는다 — 예전엔 "37 failed" 만 남아 크레딧 부족인 줄 몰랐다.
        const msg = e instanceof Error ? e.message : String(e);
        streak = msg === st.error ? streak + 1 : 1;
        st.error = msg;
        // 크레딧 부족·같은 오류 3연속이면 나머지도 똑같이 실패한다 — 거기서 멈춘다.
        if (/크레딧|credit|billing/i.test(msg) || streak >= 3) {
          st.done++;
          st.total = st.done;
          setFill({ ...st });
          break;
        }
      }
      st.done++;
      setFill({ ...st });
    }
    setReloadKey((k) => k + 1);
  }

  return (
    <MasterSection<SettingsVessel>
      newFlow={newFlow}
      openRowId={openVesselId}
      hideSearch
      title="Vessel Management"
      // 예전엔 다섯 칸뿐이라 좌우 2열로 나눴다. 선주·ISM 관리사가 붙어 한 줄이 길어져
      // 이제 한 열로 둔다.
      // 칸마다 값이 한 낱말(IMO·선종·선적·고객)이라, 남는 폭을 이름 칸에 몰아주는 기본
      // 배분은 이 표에 맞지 않는다 — 칸마다 내용에 비례해 나눠 갖게 한다.
      tableClass="ms-table--even"
      headCols={vesselHeadCols}
      empty={{ id: 0, name: "", imo: "", vessel_type: "", ais_flag: "", registered_owner: "", ism_manager: "", owner_checked: "", engine_type: "", hull_no: "", customer_id: null, customer: "" }}
      load={fetchSettingsVessels}
      reloadKey={reloadKey}
      create={(body) => {
        const { customer: _customer, sanctions: _s, ...payload } = body;
        return createSettingsVessel({ ...payload, customer_id: payload.customer_id ?? undefined });
      }}
      update={(id, body) => {
        const { customer: _customer, sanctions: _s, ...payload } = body;
        return updateSettingsVessel(id, payload);
      }}
      remove={deleteSettingsVessel}
      toolbarExtra={
        <>
          {sanc ? (
            <span
              className="vs-lists"
              title={`Sanctions lists checked by IMO, refreshed daily. Last update ${sanc.updated_at || "—"} UTC`
                + (Object.keys(sanc.errors).length ? ` · last download failed: ${Object.keys(sanc.errors).join(", ")}` : "")}
            >
              Sanctions: {Object.entries(sanc.lists).map(([k, l]) => `${k === "ofac" ? "US OFAC" : "UK"} ${l.vessels.toLocaleString()}`).join(" · ") || "not loaded yet"}
            </span>
          ) : null}
          <button type="button" className="btn sm" disabled={!!fill && fill.done < fill.total} onClick={fillEmpty}
                  title="Look up every vessel that has an IMO but a missing type, flag, owner or ISM manager, and fill only the empty fields">
            {fill && fill.done < fill.total
              ? `Filling… ${fill.done}/${fill.total}`
              : fill
                ? `Filled ${fill.filled}/${fill.total}${fill.failed ? ` · ${fill.failed} failed` : ""}`
                : "Fill vessel info"}
          </button>
          {fill?.error && fill.done >= fill.total ? <span className="action-err">{fill.error}</span> : null}
        </>
      }
      topForm={(form, setForm) => (
        <div className="form-field" style={{ gridColumn: "1 / -1" }}>
          <VesselLookupButton
            imo={form.imo}
            name={form.name}
            onResult={(r) => {
              setLookup(r);
              const gotOwner = !!(r.registered_owner || r.ism_manager);
              setForm({
                ...form,
                vessel_type: r.vessel_type || form.vessel_type,
                ais_flag: r.flag || form.ais_flag,
                name: form.name || r.name || "",
                // 조회는 지금 값이라 선주·관리사는 찾은 값으로 갈아 끼운다(저장은 사람이 한다).
                registered_owner: r.registered_owner || form.registered_owner || "",
                ism_manager: r.ism_manager || form.ism_manager || "",
                owner_checked: gotOwner ? todayYmd() : form.owner_checked || "",
              });
            }}
          />
          {lookup && lookup.imo === (form.imo || "").replace(/\D/g, "") ? <LookupNote r={lookup} /> : null}
          {/* 웹 조회를 다시 하지 않아도 창을 열 때마다 IMO 를 명부에 맞춰 상태를 보여 준다(깨끗해도 표시). */}
          {!lookup || lookup.imo !== (form.imo || "").replace(/\D/g, "")
            ? <SanctionStatus imo={form.imo} ownerChecked={form.owner_checked} />
            : null}
        </div>
      )}
      columns={[
        ["name", "Vessel", (r) => <><strong>{r.name}</strong><SanctionBadge hits={r.sanctions} /></>],
        ["imo", "IMO"],
        ["vessel_type", "Vessel type"],
        ["ais_flag", "AIS Flag", (r) => <FlagName name={r.ais_flag} />],
        ["registered_owner", "Registered owner", (r) => r.registered_owner || <span className="dash">—</span>],
        ["ism_manager", "ISM manager", (r) => r.ism_manager
          ? <span title={r.owner_checked ? `Checked ${r.owner_checked}` : undefined}>{r.ism_manager}</span>
          : <span className="dash">—</span>],
        ["customer", "Customer", (r) => <CustomerName name={r.customer} />],
      ]}
      searchText={(r) => [r.name, r.imo, r.vessel_type, r.ais_flag, r.registered_owner, r.ism_manager, r.customer].join(" ")}
      fields={[
        ["name", "Vessel *"],
        ["imo", "IMO No."],
        ["ais_flag", "AIS Flag (flag state)"],
        ["registered_owner", "Registered owner"],
        ["ism_manager", "ISM manager (technical)"],
        ["engine_type", "Main Engine Type"],
        ["hull_no", "Hull No."],
      ]}
      required="name"
      extraForm={(form, setForm) => (
        <>
          <label className="form-field">
            <span>Vessel type</span>
            <input
              list="vessel-type-list"
              value={form.vessel_type ?? ""}
              onChange={(e) => setForm({ ...form, vessel_type: e.target.value })}
              placeholder="Select or type"
            />
            <datalist id="vessel-type-list">
              {VESSEL_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
          <label className="form-field">
            <span>Customer</span>
            <select
              value={form.customer_id ?? ""}
              onChange={(e) => setForm({ ...form, customer_id: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">None</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        </>
      )}
    />
  );
}

/**
 * Consultant — 딜을 물어다 준 사람과, 그에게 수수료를 보낼 계좌.
 *
 * 고객·거래선 탭과 같은 모양이되 담는 것이 다르다. 여기 적힌 값은 대부분 지급하는 순간에만
 * 쓰인다 — 그래서 목록에 세우는 다섯 칸은 연락처가 아니라 '얼마를(요율) 어디로(계좌)'다.
 * 요율은 이 사람의 기본값이고, 딜마다 다르게 정한 값은 프로젝트 1단계가 들고 있다.
 */
function ConsultantsTab() {
  return (
    <MasterSection<SettingsConsultant>
      title="Consultant Management"
      twoCol
      tableClass="ms-table--even"
      empty={{
        id: 0, name: "", company: "", phone: "", email: "", country: "", tax_id: "",
        bank_name: "", bank_account: "", bank_holder: "", swift: "",
        default_rate: 10, currency: "KRW", notes: "",
      }}
      load={fetchSettingsConsultants}
      create={createSettingsConsultant}
      update={updateSettingsConsultant}
      remove={deleteSettingsConsultant}
      columns={[
        // 이름 칸과 회사 칸의 폭 배분만 이 표의 사정에 맞춘다(globals.css 의 ms-cons-*).
        ["name", "Consultant", undefined, "ms-cons-name"],
        ["company", "Company", undefined, "ms-cons-co"],
        ["default_rate", "Fee rate", (r) => `${r.default_rate}%`],
        ["bank_name", "Bank", (r) => (r.bank_account
          ? <span>{r.bank_name} <span className="muted">{r.bank_account}</span></span>
          : <span className="dash">Not registered</span>)],
        ["currency", "Account"],
      ]}
      fields={[
        ["name", "Consultant *"],
        ["company", "Company"],
        ["phone", "Phone"],
        ["email", "Email"],
        ["country", "Country / region"],
        ["tax_id", "Business / ID no."],
        ["bank_name", "Bank"],
        ["bank_account", "Account no."],
        ["bank_holder", "Account holder"],
        ["swift", "SWIFT (overseas)"],
      ]}
      required="name"
      searchText={(r) => [r.name, r.company, r.email, r.phone, r.bank_name, r.bank_account].join(" ")}
      extraForm={(form, setForm) => (
        <>
          <label className="form-field">
            {/* 딜에서 따로 정하지 않으면 이 값이 그대로 수수료율이 된다. */}
            <span>Default fee rate (% of sales)</span>
            <input
              className="num"
              inputMode="decimal"
              value={String(form.default_rate ?? "")}
              onChange={(e) => setForm({ ...form, default_rate: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="form-field">
            {/* 지급 통화를 정하는 칸이 아니다 — 수수료는 그 딜을 판 통화 그대로 나간다
                (달러로 받은 돈에서 떼어 달러로 보낸다). 여기 적는 건 이 사람이 어떤 계좌를
                가졌는가라는 사실이고, 달러 딜 수수료를 보내기 전에 확인할 값이다. */}
            <span>Account currency</span>
            <select value={form.currency || "KRW"} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              <option value="KRW">KRW ₩</option>
              <option value="USD">USD $</option>
            </select>
            <span className="hint-inline">
              For reference — a fee is paid in the currency its project sold in.
            </span>
          </label>
          <label className="form-field" style={{ gridColumn: "1 / -1" }}>
            <span>Notes</span>
            <textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
        </>
      )}
    />
  );
}

/** 오늘 날짜(YYYY-MM-DD, 현지 시각) — 선주·관리사 확인일. */
function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const VESSEL_TYPES = [
  "Container Ship",
  "Crude Oil Tanker",
  "Product Tanker",
  "Chemical Tanker",
  "Bulk Carrier",
  "Bunkering Tanker",
  "LNG Carrier",
  "LPG Carrier",
  "General Cargo",
  "Car Carrier (PCTC)",
  "Reefer",
  "Passenger / Ro-Pax",
  "Tug / Offshore",
];

// 물품(part)·용역(service) 구분. 화면은 한 표(Parts & Services)로 보고 용역은 분류
// (Technical service coordination 등 용역 대분류)로 가른다 — 탭을 둘로 나누면 분류 칩과
// 같은 일을 두 번 하게 된다. 구분 값 자체는 편집 창의 Type 과 공급사 추천에 남아 있다.
export type ItemKind = "part" | "service";

/** 다른 탭(Item Category)에서 품목 탭을 특정 분류로 걸어 열 때 넘기는 값.
 *  n 은 같은 분류를 다시 눌러도 다시 걸리게 하는 번호다. */
export type ItemFocus = { major: string; sub: string; n: number };

/** 품목이 등장한 딜의 프로젝트 번호(최근 순). 옛 응답(필드 없음)도 견디게 한다. */
function itemProjects(r: SettingsItem): string[] {
  return r.project_nos?.length ? r.project_nos : r.project_no ? [r.project_no] : [];
}
// 딜의 결말 — 배지 글자와 줄 세우는 순서(문의 → 견적 → 수주 → 결제, 종결은 끝).
const DEAL_LABEL: Record<string, string> = {
  open: "Open", quoted: "Quoted", ordered: "Ordered", paid: "Paid", closed: "Closed",
};
const DEAL_RANK: Record<string, number> = {
  open: 1, quoted: 2, ordered: 3, paid: 4, closed: 5,
};

/** 품목의 대분류 — 분류 경로("Engines & power systems > Piston")의 첫 마디. */
function itemMajor(r: SettingsItem): string {
  return (r.category_path || "").split(">")[0].trim();
}
/** 품목의 부품(2단) — 경로의 둘째 마디. 대분류에만 걸린 품목은 "". */
function itemSub(r: SettingsItem): string {
  return ((r.category_path || "").split(">")[1] || "").trim();
}
const UNCLASSIFIED = "__none__";
/** 부품 칩의 "대분류에만 걸리고 부품은 안 고른 품목" 자리. */
const NO_SUB = "__nosub__";

/** 분류 트리의 순서 — {경로("대분류" · "대분류 > 부품"): 트리에서의 차례}.
 *  Item Category 트리와 같은 규칙(sort_order, 같으면 이름)으로 깊이 우선으로 센다. */
function useCategoryOrder(): Map<string, number> {
  const [cats, setCats] = useState<ItemCategory[]>([]);
  useEffect(() => {
    fetchItemCategories().then(setCats).catch(() => setCats([]));
  }, []);
  const out = new Map<string, number>();
  const kids = (pid: number | null) =>
    cats
      .filter((c) => (c.parent_id ?? null) === pid)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const walk = (pid: number | null, prefix: string, depth: number) => {
    if (depth > 3) return;
    for (const c of kids(pid)) {
      const path = prefix ? `${prefix} > ${c.name}` : c.name;
      out.set(path, out.size);
      walk(c.id, path, depth + 1);
    }
  };
  walk(null, "", 1);
  return out;
}

/** 품목표 위의 대분류 탭 — 전체 / 대분류(트리 순) / 미분류(맨 끝). 건수는 지금
 *  불러온 목록(Priced only 반영) 기준이다. 대분류를 고르면 그 아래 줄에 부품 칩이 선다.
 *  순서는 Item Category 트리를 따른다. */
function MajorTabs({ rows, value, onPick, sub, onPickSub }: {
  rows: SettingsItem[];
  value: string;
  onPick: (v: string) => void;
  sub: string;
  onPickSub: (v: string) => void;
}) {
  const counts = new Map<string, number>();
  let none = 0;
  for (const r of rows) {
    const m = itemMajor(r);
    if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
    else none += 1;
  }
  // 칩 순서는 Item Category 트리와 같다(▲▼ 로 정한 순서). 트리에 없는 이름(옛 경로)은 끝에.
  const order = useCategoryOrder();
  const rank = (path: string) => order.get(path) ?? 1e6;
  const majors = [...counts.entries()].sort((a, b) =>
    rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  // 기억해 둔 대분류가 지금 목록에 없으면(Priced only 를 켰거나 분류를 옮긴 뒤) 표가
  // 통째로 빈 것처럼 보인다 — 전체로 되돌린다.
  const stale = !!rows.length && !!value &&
    (value === UNCLASSIFIED ? none === 0 : !counts.has(value));
  useEffect(() => {
    if (stale) onPick("");
  }, [stale, onPick]);
  const tab = (key: string, label: string, n: number) => (
    <button
      key={key || "all"}
      type="button"
      className={`ms-major${value === key ? " on" : ""}`}
      onClick={() => onPick(key)}
    >
      {label}
      <span className="ms-major-n">{n}</span>
    </button>
  );
  // 고른 대분류 안의 부품별 건수. 부품이 하나뿐이면 칩 줄이 대분류 칩을 되풀이할
  // 뿐이라 세우지 않는다.
  const subCounts = new Map<string, number>();
  if (value && value !== UNCLASSIFIED) {
    for (const r of rows) {
      if (itemMajor(r) !== value) continue;
      const s = itemSub(r) || NO_SUB;
      subCounts.set(s, (subCounts.get(s) ?? 0) + 1);
    }
  }
  const subs = [...subCounts.entries()].sort((a, b) =>
    (a[0] === NO_SUB ? 1 : 0) - (b[0] === NO_SUB ? 1 : 0) ||
    rank(`${value} > ${a[0]}`) - rank(`${value} > ${b[0]}`) || a[0].localeCompare(b[0]));
  const subStale = !!sub && !!rows.length && !subCounts.has(sub);
  useEffect(() => {
    if (subStale) onPickSub("");
  }, [subStale, onPickSub]);
  const subTab = (key: string, label: string, n: number) => (
    <button
      key={key || "all"}
      type="button"
      className={`ms-major ms-sub${sub === key ? " on" : ""}`}
      onClick={() => onPickSub(key)}
    >
      {label}
      <span className="ms-major-n">{n}</span>
    </button>
  );
  return (
    <>
      <div className="ms-majors" role="tablist">
        {tab("", "All", rows.length)}
        {majors.map(([m, n]) => tab(m, m, n))}
        {none ? tab(UNCLASSIFIED, "Unclassified", none) : null}
      </div>
      {subs.length > 1 ? (
        <div className="ms-majors ms-subs" role="tablist">
          {subTab("", "All parts", counts.get(value) ?? 0)}
          {subs.map(([s, n]) => subTab(s, s === NO_SUB ? "No part" : s, n))}
        </div>
      ) : null}
    </>
  );
}

/** 품목이 들어간 선박(최근 순). 같은 규칙. */
function itemVessels(r: SettingsItem): string[] {
  return r.vessels?.length ? r.vessels : r.vessel ? [r.vessel] : [];
}

/** 값이 여럿인 칸 — 대표(가장 최근) 하나만 세우고 나머지는 "+N"(툴팁에 전체 목록).
 *  칸을 늘리지 않으면서 "이 품목은 딜/배가 하나가 아니다"를 알리는 최소한의 표시다. */
function multiCell(all: string[], render?: (v: string) => React.ReactNode): React.ReactNode {
  if (!all.length) return <span className="dash">—</span>;
  return (
    <span className="ms-multi">
      {render ? render(all[0]) : all[0]}
      {all.length > 1
        ? <span className="ms-multi-more" title={all.join(", ")}>+{all.length - 1}</span>
        : null}
    </span>
  );
}

/**
 * 선박 목록의 머리 칸 규칙.
 *
 * 이름과 IMO 는 배마다 다른 값이라 고르는 목록으로 만들면 행 수만큼 긴 메뉴가 된다 —
 * 정렬만 둔다. 선종·선적·고객은 값이 몇 가지로 모이므로 골라서 거를 수 있게 한다.
 * 두 열로 잘라 그리는 표지만, 자르는 것은 이미 거르고 정렬한 뒤라 그대로 맞물린다.
 */
const vesselHeadCols: HeadCol<SettingsVessel>[] = [
  { key: "name", text: (r) => r.name || "" },
  { key: "imo", text: (r) => r.imo || "", emptyLabel: "No IMO" },
  { key: "vessel_type", text: (r) => r.vessel_type || "", filter: "facet",
    emptyLabel: "Unspecified" },
  { key: "ais_flag", text: (r) => r.ais_flag || "", filter: "facet", emptyLabel: "Unspecified" },
  // 선주는 대개 1척짜리 회사라 고르는 목록이 배 수만큼 길어진다 — 정렬만. 관리사는 몇 곳으로 모인다.
  { key: "registered_owner", text: (r) => r.registered_owner || "", emptyLabel: "Not looked up" },
  { key: "ism_manager", text: (r) => r.ism_manager || "", filter: "facet", emptyLabel: "Not looked up" },
  { key: "customer", text: (r) => r.customer || "", filter: "facet", emptyLabel: "No customer" },
];

/** 담당자 한 명이 여러 지역을 가질 수 있다 — 패싯 판정은 그 전부로 한다. */
const partyRegions = (r: { regions?: string[]; country?: string }): string[] =>
  (r.regions?.length ? r.regions : [r.country ?? ""]).filter((v) => v !== undefined);

/**
 * 거래관계 배지 열의 패싯 값 — 숫자가 아니라 상태로 고른다.
 *
 * 건수로 목록을 만들면 "1", "2", "19" 가 늘어설 뿐이고, 정작 찾고 싶은 것은
 * "답이 한 번도 안 온 벤더"·"한 건도 성사 안 된 고객"이다. 정렬은 건수로 하고
 * (sortValue), 고르는 목록은 이 상태 이름으로 낸다.
 */
function relationState(total: number, hit: number, kind: "reply" | "win"): string {
  if (!total) return "";
  if (hit === 0) return kind === "reply" ? "No reply yet" : "Never ordered";
  if (hit >= total) return "All replied";
  if (kind === "reply") return "Partly replied";
  return hit / total >= 0.5 ? "Half or more" : "Under half";
}

/** 고객 목록의 머리 칸 정렬·필터 규칙. 표에 그리는 열(columns)과 key 로 짝지어진다. */
const customerHeadCols: HeadCol<SettingsCustomer>[] = [
  { key: "name", text: (r) => r.name || "" },
  // 역할은 여럿일 수 있다 — 하나하나를 고르는 값으로 내민다("Ship manager" 를 고르면
  // 선주이면서 관리도 하는 회사까지 함께 걸린다).
  { key: "roles", text: (r) => (r.roles ?? []).join(" · "), filter: "facet",
    facetValues: (r) => (r.roles?.length ? r.roles : [""]), emptyLabel: "Unclassified",
    sortValue: (r) => (r.roles?.length ? CUSTOMER_ROLES.indexOf(r.roles[0] as typeof CUSTOMER_ROLES[number]) : 99) },
  { key: "country", text: (r) => r.country || "", filter: "facet",
    facetValues: partyRegions, emptyLabel: "No region" },
  { key: "contact", text: (r) => r.contact || "", emptyLabel: "No contact" },
  // 정렬만 — 주소는 회사마다 다 달라 값 고르기 목록으로는 쓸모가 없다(값이 없는 곳끼리
  // 모으는 일은 오름차순 정렬이 이미 해 준다).
  { key: "website", text: (r) => siteLabel(r.website || "") },
  { key: "inquiries", text: (r) => relationState(r.inquiries ?? 0, r.won ?? 0, "win"),
    sortValue: (r) => r.inquiries ?? 0, filter: "facet", emptyLabel: "No inquiry yet" },
  { key: "specialization", text: (r) => r.specialization || "", filter: "facet",
    emptyLabel: "Unspecified" },
  createdHeadCol(),
];

/** 공급사 목록의 머리 칸 규칙. 고객과 같은 얼개에 배지 열의 뜻만 다르다.
 *
 *  제조사·분류는 값이 여러 개라 facetValues 로 하나하나를 내민다 — "YANMAR 를 대 주는
 *  곳만" 이 이 열을 만든 이유이고, 그건 값 하나를 고르는 일이지 글귀를 찾는 일이 아니다. */
const vendorHeadCols = (
  makerNames: (ids?: number[] | null) => string[],
  catNames: (ids?: number[] | null) => string[],
): HeadCol<SettingsVendor>[] => [
  { key: "name", text: (r) => r.name || "" },
  { key: "country", text: (r) => r.country || "", filter: "facet",
    facetValues: partyRegions, emptyLabel: "No region" },
  { key: "contact", text: (r) => r.contact || "", emptyLabel: "No contact" },
  { key: "website", text: (r) => siteLabel(r.website || "") },
  { key: "deals", text: (r) => relationState(r.deals ?? 0, r.deals_answered ?? 0, "reply"),
    sortValue: (r) => r.deals ?? 0, filter: "facet", emptyLabel: "Never asked" },
  { key: "maker_ids", text: (r) => joinNames(makerNames(r.maker_ids)), filter: "facet",
    facetValues: (r) => makerNames(r.maker_ids), emptyLabel: "No maker" },
  { key: "category_ids", text: (r) => joinNames(catNames(r.category_ids)), filter: "facet",
    facetValues: (r) => catNames(r.category_ids), emptyLabel: "Untagged" },
  { key: "specialization", text: (r) => r.specialization || "", filter: "facet",
    emptyLabel: "Unspecified" },
  createdHeadCol(),
];

/** 제조사 목록의 머리 칸 규칙 — 거래선과 같은 얼개, 배지 열의 뜻만 다르다(Items). */
const makerHeadCols = (
  catNames: (ids?: number[] | null) => string[],
): HeadCol<SettingsMaker>[] => [
  { key: "name", text: (r) => r.name || "" },
  { key: "country", text: (r) => r.country || "", filter: "facet",
    facetValues: partyRegions, emptyLabel: "No region" },
  { key: "contact", text: (r) => r.contact || "", emptyLabel: "No contact" },
  { key: "website", text: (r) => siteLabel(r.website || "") },
  { key: "items", text: (r) => String(r.items ?? 0), sortValue: (r) => r.items ?? 0,
    filter: "facet", emptyLabel: "No item yet" },
  { key: "category_ids", text: (r) => joinNames(catNames(r.category_ids)), filter: "facet",
    facetValues: (r) => catNames(r.category_ids), emptyLabel: "Untagged" },
  { key: "agencies", text: (r) => joinNames(r.agencies ?? []), filter: "facet",
    facetValues: (r) => r.agencies ?? [], emptyLabel: "No agency" },
  { key: "specialization", text: (r) => r.specialization || "", filter: "facet",
    emptyLabel: "Unspecified" },
  createdHeadCol(),
];

/** 회사 단위 태그(분류·제조사)를 담당자 줄들에서 읽는다 — 가진 줄 중 첫 번째.
 *  회사정보 창이 그렇게 읽고 그렇게 저장하므로, 목록도 같은 규칙이어야 둘이 다른 말을
 *  하지 않는다(담당자마다 값이 갈려 있어도 저장하면 하나로 통일된다). */
function companyIds<K extends string>(
  rows: ({ [P in K]?: number[] })[],
  key: K,
): number[] {
  return rows.find((r) => (r[key] ?? []).length)?.[key] ?? [];
}

/** 회사 단위 문자열 값(대리점)을 담당자 줄들에서 읽는다 — companyIds 와 같은 규칙.
 *  대리점은 서버가 회사 이름으로 거꾸로 읽어 주므로 어느 줄에서 읽어도 같다. */
function companyAgencies(rows: SettingsMaker[]): string[] {
  return rows.find((r) => (r.agencies ?? []).length)?.agencies ?? [];
}

/* ── 인쇄용 칸 — 종이는 화면보다 넓다 ─────────────────────────────────────────
   목록 화면은 한 줄에 다섯 칸까지가 한계라 이메일·전화·주소를 접어 두고, 관계의
   두께는 배지(도형)로 줄인다. 명부를 종이로 뽑는 까닭은 대개 그 접어 둔 것들을
   보려는 것이므로, 인쇄물에는 연락처를 모두 펴고 배지는 글자로 풀어 적는다. */

/** 관계 배지의 글자판 — "3/23 · 2 lost" 처럼 배지가 담고 있던 두 수를 그대로. */
function ratioText(total: number, hit: number, tail = ""): string {
  if (!total) return "";
  return `${hit}/${total}${tail}`;
}

/** 대 줄 수 있는 제조사의 이름 목록. 머리 칸 필터(값 하나하나로 고르기)가 쓴다. */
function useMakerNames(): (ids?: number[] | null) => string[] {
  const makers = useMakerOptions();
  return (ids) => {
    const by = new Map(makers.map((m) => [m.id, m.name]));
    return (ids ?? []).map((id) => by.get(id)).filter((n): n is string => !!n);
  };
}

/** 분류 태그의 이름 목록 — 배지에 적히는 마지막 마디만(경로 전체는 좁은 칸에 안 든다). */
function useCategoryNames(): (ids?: number[] | null) => string[] {
  const options = useVendorCategoryOptions();
  return (ids) => {
    const by = new Map(options.map((o) => [o.id, o.path]));
    return (ids ?? [])
      .map((id) => by.get(id))
      .filter((p): p is string => !!p)
      .map((path) => path.split(">").pop()?.trim() || path);
  };
}

/** 위 두 목록을 한 줄로 — 인쇄물과 검색이 쓴다(배지는 종이에서 이름의 나열이 된다). */
const joinNames = (list: string[]) => list.join(" · ");
function useMakerText(): (ids?: number[] | null) => string {
  const names = useMakerNames();
  return (ids) => joinNames(names(ids));
}
function useCategoryText(): (ids?: number[] | null) => string {
  const names = useCategoryNames();
  return (ids) => joinNames(names(ids));
}

/** 인쇄물의 등록 칸 — 시각과 계정을 따로 적는다. */
function createdPrintCols<T extends Created>(): PrintCol<T>[] {
  return [
    { label: "Registered", value: (r) => createdText(r.created_at), width: 1.4 },
    { label: "By", value: (r) => r.created_by || "", width: 1.0 },
  ];
}

const customerPrintCols: PrintCol<SettingsCustomer>[] = [
  { label: "Company", value: (r) => r.name, width: 2.4 },
  { label: "Region", value: (r) => partyRegions(r).filter(Boolean).join(" · "), width: 1.3 },
  { label: "Contact", value: (r) => r.contact, width: 1.6 },
  { label: "In charge of", value: (r) => r.duty, width: 1.3 },
  { label: "Email", value: (r) => contactValues(r.emails, r.email).join(", "), width: 2.4 },
  { label: "Phone", value: (r) => contactValues(r.phones, r.contact_phone).join(", "), width: 1.6 },
  { label: "Address", value: (r) => contactValues(r.addresses, r.address).join(" / "), width: 3 },
  { label: "Website", value: (r) => r.website, width: 1.8 },
  { label: "Tax ID", value: (r) => r.tax_id, width: 1.2 },
  { label: "Specialization", value: (r) => r.specialization, width: 2.2 },
  { label: "Inquiries → Orders", align: "right", width: 1.1,
    value: (r) => ratioText(r.inquiries ?? 0, r.won ?? 0, r.lost ? ` · ${r.lost} lost` : "") },
  ...createdPrintCols<SettingsCustomer>(),
];

const vendorPrintCols = (
  cat: (ids?: number[] | null) => string,
  mk: (ids?: number[] | null) => string,
): PrintCol<SettingsVendor>[] => [
  { label: "Company", value: (r) => r.name, width: 2.4 },
  { label: "Region", value: (r) => partyRegions(r).filter(Boolean).join(" · "), width: 1.3 },
  { label: "Contact", value: (r) => r.contact, width: 1.6 },
  { label: "In charge of", value: (r) => r.duty, width: 1.3 },
  { label: "Email", value: (r) => contactValues(r.emails, r.email).join(", "), width: 2.4 },
  { label: "Phone", value: (r) => contactValues(r.phones, r.contact_phone).join(", "), width: 1.6 },
  { label: "Address", value: (r) => contactValues(r.addresses, r.address).join(" / "), width: 3 },
  { label: "Website", value: (r) => r.website, width: 1.8 },
  { label: "Maker", value: (r) => mk(r.maker_ids), width: 2.0 },
  { label: "Category", value: (r) => cat(r.category_ids), width: 1.8 },
  { label: "Specialization", value: (r) => r.specialization, width: 2.2 },
  { label: "Projects → Quoted", align: "right", width: 1.1,
    value: (r) => ratioText(r.deals ?? 0, r.deals_answered ?? 0) },
  ...createdPrintCols<SettingsVendor>(),
];

const makerPrintCols = (cat: (ids?: number[] | null) => string): PrintCol<SettingsMaker>[] => [
  { label: "Maker", value: (r) => r.name, width: 2.4 },
  { label: "Region", value: (r) => partyRegions(r).filter(Boolean).join(" · "), width: 1.3 },
  { label: "Contact", value: (r) => r.contact, width: 1.6 },
  { label: "In charge of", value: (r) => r.duty, width: 1.3 },
  { label: "Email", value: (r) => contactValues(r.emails, r.email).join(", "), width: 2.4 },
  { label: "Phone", value: (r) => contactValues(r.phones, r.contact_phone).join(", "), width: 1.6 },
  { label: "Address", value: (r) => contactValues(r.addresses, r.address).join(" / "), width: 3 },
  { label: "Website", value: (r) => r.website, width: 1.8 },
  { label: "Category", value: (r) => cat(r.category_ids), width: 1.8 },
  { label: "Agency", value: (r) => (r.agencies ?? []).join(", "), width: 1.8 },
  { label: "Makes", value: (r) => r.specialization, width: 2.0 },
  { label: "Items", align: "right", width: 0.8, value: (r) => (r.items ? String(r.items) : "") },
  ...createdPrintCols<SettingsMaker>(),
];

// 품목 목록의 머리 칸 정렬·필터 규칙. 표에 그리는 열(columns)과 key 로 짝지어진다.
const itemHeadCols: HeadCol<SettingsItem>[] = [
  // 한 품목이 여러 딜에 걸치므로 판정은 전부(facetValues), 정렬은 대표(최근) 번호로.
  { key: "project_no", text: (r) => itemProjects(r)[0] || "", filter: "facet",
    facetValues: itemProjects, emptyLabel: "No deal yet" },
  { key: "customer", text: (r) => r.customer || "", filter: "facet", emptyLabel: "Unspecified" },
  // 선박도 딜처럼 한 품목에 여럿이라 판정은 전부, 표시·정렬은 최근 한 척으로.
  { key: "vessel", text: (r) => itemVessels(r)[0] || "", filter: "facet",
    facetValues: itemVessels, emptyLabel: "No vessel" },
  // 날짜는 정렬만 — "YYYY-MM-DD" 라 글자 순이 곧 날짜 순이다.
  { key: "last_date", text: (r) => r.last_date || "" },
  // 결말은 딜 하나에 하나뿐 — 세운 배지 그대로 고르면 된다(정렬은 진행 순서로).
  { key: "deal_state", text: (r) => DEAL_LABEL[r.deal_state || ""] || "", filter: "facet",
    sortValue: (r) => DEAL_RANK[r.deal_state || ""] ?? 0, emptyLabel: "No deal yet" },
  { key: "description", text: (r) => r.description || "" },
  { key: "part_no", text: (r) => r.part_no || "" },
  // 열에 적힌 것(부품 이름)으로 고르고 정렬한다 — 전체 경로 목록은 대분류 이름이
  // 되풀이돼 메뉴가 길기만 하다.
  { key: "category_path", text: (r) => itemSub(r) || itemMajor(r), filter: "facet",
    emptyLabel: "Unclassified" },
  { key: "maker", text: (r) => r.maker || "", filter: "facet", emptyLabel: "Unspecified" },
  { key: "origin", text: (r) => r.origin || "", filter: "facet", emptyLabel: "Unspecified" },
  { key: "unit", text: (r) => r.unit || "", filter: "facet" },
  { key: "hs_code", text: (r) => r.hs_code || "", filter: "facet", emptyLabel: "Unspecified" },
  { key: "vendor", text: (r) => r.vendor || "", filter: "facet", emptyLabel: "Unspecified" },
  // 금액은 통화가 섞여 있다 — USD 환산 없이 견주면 숫자가 뒤집히므로 원 통화 값으로
  // 정렬하되 통화를 앞세운다(같은 통화끼리 모인 뒤 금액 순).
  { key: "buy", text: (r) => priceSortText(r.buy) },
  { key: "sell", text: (r) => priceSortText(r.sell) },
  // 마진 없는 행은 맨 아래로 내리되 유한한 값으로 — -Infinity 끼리 빼면 NaN 이라
  // 비교가 무너진다(값 없는 행이 대부분인 표에서 정렬이 제멋대로가 된다).
  { key: "margin_pct", text: (r) => String(r.margin_pct ?? ""),
    sortValue: (r) => r.margin_pct ?? -1e9 },
  { key: "std_price", text: (r) => String(r.std_price ?? 0), sortValue: (r) => r.std_price || 0 },
];

/** 금액 정렬 키 — "USD 000000123.45"(통화 먼저, 금액은 자릿수 맞춰 문자 정렬). */
function priceSortText(p: { unit_price: number; currency: string } | null): string {
  if (!p) return "";
  return `${p.currency} ${(p.unit_price || 0).toFixed(2).padStart(15, "0")}`;
}

export function ItemsTab({ focus }: { focus?: ItemFocus | null }) {
  // Maker 칸에서 바로 고친 뒤 목록을 다시 불러온다.
  const [reloadKey, setReloadKey] = useState(0);
  // 값이 붙은 품목만 볼지. 가격 없는 품목(문의만 있었던 것)도 수요·못 판 이유의 기록이라
  // 지우지 않고 남기되, 평소엔 가격 이력을 보러 오는 화면이라 기본은 가린다.
  const [pricedOnly, setPricedOnly] = useState(() => {
    try {
      return window.localStorage.getItem("ktms.items.pricedOnly") !== "0";
    } catch {
      return true;
    }
  });
  // 대분류 탭 — "" = 전체, UNCLASSIFIED = 분류 없음, 그 밖에는 대분류 이름.
  // 부품 칩 — "" = 그 대분류 전체, NO_SUB = 부품 없이 대분류에만 걸린 품목.
  // 둘 다 브라우저에 기억한다. Item Category 에서 건너왔으면(focus) 그 분류가 먼저다.
  const majorKey = "ktms.items.major.all";
  const subKey = "ktms.items.sub.all";
  const [major, setMajor] = useState(() => {
    if (focus) return focus.major;
    try {
      return window.localStorage.getItem(majorKey) || "";
    } catch {
      return "";
    }
  });
  const [sub, setSub] = useState(() => {
    if (focus) return focus.sub;
    try {
      return window.localStorage.getItem(subKey) || "";
    } catch {
      return "";
    }
  });
  const pickSub = useCallback((v: string) => {
    setSub(v);
    try {
      window.localStorage.setItem(subKey, v);
    } catch {}
  }, []);
  const pickMajor = useCallback((v: string) => {
    setMajor(v);
    try {
      window.localStorage.setItem(majorKey, v);
    } catch {}
    pickSub("");
  }, [pickSub]);
  useEffect(() => {
    if (!focus) return;
    setMajor(focus.major);
    setSub(focus.sub);
  }, [focus]);
  function togglePriced(v: boolean) {
    setPricedOnly(v);
    try {
      window.localStorage.setItem("ktms.items.pricedOnly", v ? "1" : "0");
    } catch {}
    setReloadKey((k) => k + 1);
  }
  // 이 표에 오는 까닭은 "이 품목, 언제·얼마에·누구와 거래했나"다 — 그 셋을 품목 바로
  // 옆에 세운다. 날짜는 독립 열(정렬 가능), 거래 상대는 제 가격 바로 오른쪽(공급사→
  // 구매가, 고객→판매가). 자리를 내려고 원산지·단위·HS 코드·선박은 화면에서 뺐다 —
  // 거의 빈칸인 열들이고, 종이(Print)와 펼친 이력에는 그대로 있다.
  // 고객·공급사·구매가·판매가·마진은 가격 이력에서 온 읽기전용 파생값이라 편집 폼엔 없다.
  const trade: [keyof SettingsItem, string, ((r: SettingsItem) => React.ReactNode)?, string?][] = [
    ["last_date", "Date", (r) => r.last_date || <span className="dash">—</span>, "ms-date"],
    ["buy", "Purchase Price",
      (r) => tradePrice(r.buy, r.buy_na, r.buy_prev, r.last_date), "ms-num"],
    ["vendor", "Vendor", (r) => r.vendor || <span className="dash">—</span>, "ms-party"],
    ["sell", "Sales Price",
      (r) => tradePrice(r.sell, r.sell_na, r.sell_prev, r.last_date), "ms-num"],
    ["customer", "Customer", (r) => r.customer || <span className="dash">—</span>, "ms-party"],
    ["margin_pct", "Margin", (r) => marginText(r.margin_pct, r.margin_cross), "ms-num ms-margin"],
    // Std Price(표준가)는 아직 쓰지 않아 표에서 뺐다 — 값은 편집 폼에 그대로 있고,
    // 다시 필요해지면 아래 한 줄을 되살리면 된다.
    // ["std_price", "Std Price", undefined, "ms-num"],
  ];
  // 이 품목이 나온 딜 — 다른 화면과 같은 자리(맨 왼쪽)·같은 모양(ProjectNo)으로.
  // 재발주 품목은 딜이 여럿이라 가장 최근 것만 세우고 나머지는 "+N" 으로 알린다.
  // 필터는 보이는 번호가 아니라 걸린 딜 전부를 본다 — P-024 를 고르면 그 딜에 들어간
  // 품목이 모두 남는다(그 딜이 이 품목의 최근 딜이 아니어도).
  const project: [keyof SettingsItem, string, ((r: SettingsItem) => React.ReactNode)?, string?] =
    ["project_no", "Project No.",
      (r) => multiCell(itemProjects(r), (v) => <ProjectNo value={v} />), "ms-projcol"];
  // 딜의 결말 — 수주까지 갔는지, 대금까지 받았는지, 접었다면 왜인지. 배지 아래 회색
  // 한 줄이 그 까닭이다(완납일 / 미수 사유 / 종결 사유). 품목이 여러 딜에 걸치면
  // Project No. 가 세운 그 딜(가장 최근)의 결말이다.
  const deal: [keyof SettingsItem, string, ((r: SettingsItem) => React.ReactNode)?, string?] =
    ["deal_state", "Deal", (r) => {
      const st = r.deal_state || "";
      if (!st) return <span className="dash">—</span>;
      return (
        <span className="deal-cell">
          <span className={`deal-pill deal-${st}`}>{DEAL_LABEL[st] || st}</span>
          {r.deal_note
            ? <span className="deal-note" title={r.deal_note}>{r.deal_note}</span>
            : null}
        </span>
      );
    }, "ms-deal"];
  // 품명은 두 줄까지만 — 넘치면 말줄임, 전체는 title. 긴 설명 한 줄이 행 높이를 다섯
  // 줄로 늘려 표 전체의 리듬을 깼다.
  const desc = (label: string): [keyof SettingsItem, string, ((r: SettingsItem) => React.ReactNode)?, string?] =>
    ["description", label,
      (r) => <span className="ms-clamp2" title={r.description}>{r.description || "—"}</span>, "ms-desc"];
  const category: [keyof SettingsItem, string, ((r: SettingsItem) => React.ReactNode)?, string?] =
    // 경로 전체(대분류 > 부품)를 자르지 않고 적는다 — 칸 폭은 경로가 정하고 표는 옆으로 민다.
    ["category_path", "Category", (r) => r.category_path
      ? <span className="cat-path">{r.category_path}</span>
      : <span className="dash">Unclassified</span>, "ms-catcol"];

  return (
    <MasterSection<SettingsItem>
      title="Parts & Services"
      empty={{ id: 0, part_no: "", description: "", maker: "", origin: "", unit: "PCS", hs_code: "", std_price: 0, item_type: "part", category_id: null, category_path: "", customer: "", vendor: "", vendor_quote_at: "", quoted_at: "", buy: null, sell: null, margin_pct: null, margin_cross: false }}
      // '값이 붙었다' = 0 보다 큰 단가. 가격 객체가 있다는 것만 보면 N/A(단가 0)로 답한
      // 줄이 Priced only 를 통과해 "KRW 0" 으로 섰다.
      load={() => fetchSettingsItems().then((rows) => rows.filter((r) =>
        !pricedOnly || (r.buy?.unit_price ?? 0) > 0 || (r.sell?.unit_price ?? 0) > 0))}
      rowDetail={(r) => <ItemTradeHistory row={r} />}
      scope={{
        test: (r) => {
          if (!major) return true;
          if (major === UNCLASSIFIED) return !itemMajor(r);
          if (itemMajor(r) !== major) return false;
          return !sub || (itemSub(r) || NO_SUB) === sub;
        },
        render: (rows) => (
          <MajorTabs rows={rows} value={major} onPick={pickMajor} sub={sub} onPickSub={pickSub} />
        ),
      }}
      // 맨 앞 체크박스 — 골라 둔 품목만 Print(미리보기·Excel·PDF)로 나란히 견준다.
      // 고르는 일 말고 다른 일괄 동작은 없다(분류 일괄 배정은 Item Category 몫).
      bulk={{ keyOf: (r) => String(r.id), actions: () => null }}
      toolbarExtra={
        <label className="ms-toggle" title="Show only items with a purchase or sales price. Turn off to include items that were only enquired.">
          <input type="checkbox" checked={pricedOnly} onChange={(e) => togglePriced(e.target.checked)} />
          Priced only
        </label>
      }
      // 마스터의 분류가 곧 품목표 Category 셀의 값이므로, 저장·삭제 후 공유 캐시를 비운다.
      create={async (b) => {
        const r = await createSettingsItem(b);
        invalidateMasterCategories();
        return r;
      }}
      update={async (id, b) => {
        const r = await updateSettingsItem(id, b);
        invalidateMasterCategories();
        return r;
      }}
      remove={async (id) => {
        const r = await deleteSettingsItem(id);
        invalidateMasterCategories();
        return r;
      }}
      // 무엇을(품번·품명·제조사) → 언제(Date) → 얼마에·누구와(구매가·공급사, 판매가·
      // 고객) → 마진 순. 어느 딜이었는지(Project No.)와 결말(Deal)은 그 다음에 보는 값이고,
      // 딜이 여럿인 품목은 줄을 펼치면 딜마다의 값이 나온다. 분류는 경로가 길어 맨 끝에.
      // 용역은 품번·제조사가 빈칸(—)으로 선다.
      columns={[
        // 긴 품번("RU-FLEX 16Cx1.5SQMM IEC 60332-3 …")은 두 줄로 접고 넘치면 말줄임 —
        // 한 줄로 두면 그 한 건이 칸 폭을 325px 까지 끌고 갔다.
        ["part_no", "Part No.", (r) => r.part_no
          ? <span className="ms-pn ms-clamp2" title={r.part_no}>{r.part_no}</span>
          : <span className="dash">—</span>, "ms-pncol"],
        desc("Description"),
        // 명부에 있는 제조사면 거래선 화면과 같은 로고 배지로, 없으면 적힌 글자 옆 ▾ 로
        // 명부에서 바로 골라 붙인다(편집 창을 열지 않고 그 품목에 저장).
        ["maker", "Maker", (r) => (
          <MakerPickBadge
            name={r.maker}
            empty={<span className="dash">—</span>}
            onPick={async (maker) => {
              const { id, ...body } = r;
              void id;
              await updateSettingsItem(r.id, { ...body, maker });
              invalidateMasterCategories();
              setReloadKey((k) => k + 1);
            }}
          />
        ), "ms-maker"],
        ...trade,
        project,
        deal,
        category,
        ]}
      // 머리 칸을 누르면 그 열로 정렬하거나 값을 골라 거를 수 있다. 값의 가짓수가
      // 적은 열(분류·상대처·제조사·원산지·단위·프로젝트)은 고르는 목록으로, 품명·품번처럼
      // 행마다 다른 열과 금액 열은 정렬만 — 목록으로 만들면 행 수만큼 긴 메뉴가 된다.
      headCols={itemHeadCols}
      reloadKey={reloadKey}
      printCols={itemPrintCols}
      tableClass="ms-table--items"
      fields={[
        ["part_no", "Part No."],
        ["description", "Description"],
        ["maker", "Maker"],
        ["origin", "Origin"],
        ["unit", "Unit"],
        ["hs_code", "HS Code"],
        ["std_price", "Std Price"],
        ["item_type", "Type"],
        ]}
      // 품번은 홀로 요구하지 않는다: 용역엔 품번이 없고, 품번 없이 들어온 물품 줄도 있다
      // (현장 작업처럼 살 물건이 없는 항목). 품번을 필수로 두면 그 줄은 분류도 구분도
      // 고칠 수 없는 막다른 길이 된다. 식별키 규칙(match_key)과도 같은 말이다 — 품번이
      // 없으면 품명이 그 자리를 맡는다.
      required={["part_no", "description"]}
      numeric={["std_price"]}
      // 검색은 화면 컬럼 기본값 대신 직접 지정 — 가격 열은 객체라 기본 문자열화가 안 된다.
      searchText={(r) => [...itemProjects(r), ...itemVessels(r),
        DEAL_LABEL[r.deal_state || ""] || "", r.deal_note || "", r.customer, r.description, r.part_no, r.category_path, r.maker, r.origin, r.hs_code, r.vendor].join(" ")}
      // Type(물품/용역)은 화면을 가르지 않는다 — 공급사 추천이 읽는 구분이라 남겨 둔다.
      renderField={({ key, label, form, setForm }) =>
        key === "item_type" ? (
          <label className="form-field" key="item_type">
            <span>{label}</span>
            <select
              value={form.item_type || "part"}
              onChange={(e) => setForm({ ...form, item_type: e.target.value as ItemKind })}
            >
              <option value="part">Parts — 물품</option>
              <option value="service">Service — 용역</option>
            </select>
          </label>
        ) : null
      }
      extraForm={(form, setForm) => (
        <>
          <CategoryPicker
            value={form.category_id}
            onChange={(category_id) => setForm({ ...form, category_id })}
          />
          <LegacyCategoryNote row={form} />
          <ItemLinkNote row={form} />
        </>
      )}
    />
  );
}

/**
 * 분류를 옮기기 전에 이 품목이 있던 자리(읽기 전용).
 *
 * 2026-09 전환에서 119건을 위치 축(Engine Room > …)에서 품목 축(EN-001 …)으로 옮겼다.
 * 새 자리가 틀렸다는 말이 나왔을 때 판정을 되짚을 데가 있어야 하므로, 옮기기 전 경로와
 * 판정(OK/MOVE/NEW/SVC)을 창 안에 남겨 둔다. 고치는 칸이 아니다 — 사실의 기록이다.
 * 전환을 거치지 않은 품목(그 뒤에 등록된 것)에는 아무것도 그리지 않는다.
 */
function LegacyCategoryNote({ row }: { row: SettingsItem }) {
  const was = (row.legacy_category || "").trim();
  if (!row.id || !was) return null;
  const note = (row.migration_note || "").trim();
  const review = (row.migration_status || "") === "REVIEW";
  return (
    <div className="form-field legacy-cat">
      <span>Was classified as</span>
      <div className="legacy-cat-body">
        <span className="legacy-cat-path">{was}</span>
        {note ? <span className="legacy-cat-note">{note}</span> : null}
        {review ? (
          <span className="legacy-cat-flag">Needs review — moved to the service tree</span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 편집 창에 함께 세우는 거래 기록 — 이 품목이 어느 딜에 걸려 있고 누구와 거래됐는지.
 *
 * 고칠 수 있는 값이 아니라 보라고 두는 값이다. 이 창에서 고치는 것(분류·메이커·품번)은
 * 마스터의 속성일 뿐이고 딜과의 연결은 문서에서 나오는데, 창에 그 연결이 안 보이니
 * 저장한 뒤 목록에서 프로젝트 칸이 비면 "저장했더니 연결이 끊겼다"로 읽힌다. 무엇에
 * 손대는지가 창 안에 있어야 그 오해가 생기지 않는다.
 *
 * 연결이 없을 때는 그 까닭을 말한다. 까닭은 둘 중 하나다 — 같은 식별키를 가진 다른 줄이
 * 있어 기록을 함께 보고 있거나, 어느 문서에도 이 품목의 줄이 없거나.
 */
function ItemLinkNote({ row }: { row: SettingsItem }) {
  const projects = row.project_nos ?? [];
  const twins = row.twin_ids ?? [];
  // 신규 등록 창에는 볼 기록이 없다(아직 아무 문서에도 없는 품목이다).
  if (!row.id) return null;
  return (
    <div className="form-field item-link-note">
      <span>Where this item is used</span>
      <div className="item-link-body">
        {projects.length ? (
          <div className="item-link-line">
            <b>Projects</b>
            <span>{projects.join(" · ")}</span>
          </div>
        ) : null}
        {row.customer || row.vendor ? (
          <div className="item-link-line">
            <b>Parties</b>
            <span>
              {[row.customer, row.vendor].filter(Boolean).join("  ←→  ") || "—"}
            </span>
          </div>
        ) : null}
        {!projects.length ? (
          <div className="item-link-line item-link-empty">
            <b>Not linked</b>
            <span>
              No document line matches this item yet. The link is made by Part No., or by
              Description when there is no Part No. — editing the category or maker never
              changes it.
            </span>
          </div>
        ) : null}
        {twins.length ? (
          <div className="item-link-line item-link-warn">
            <b>Shared identity</b>
            <span>
              {twins.length} other item{twins.length > 1 ? "s" : ""} {twins.length > 1 ? "have" : "has"} the
              same {row.part_no ? "Part No." : "Description"}, so they all show the trade record above —
              a different Maker alone does not tell them apart. Give each one its own Part No. to
              separate them.
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}


// 품목 분류 캐스케이딩 선택(대>중>소). value=가장 깊은 선택 노드 id. 미분류=null.
// 저장은 항상 '가장 깊게 선택된' 노드를 value 로 둔다(대만 선택→대 id, 소까지→소 id).
function CategoryPicker({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  const [cats, setCats] = useState<ItemCategory[]>([]);
  useEffect(() => {
    fetchItemCategories().then(setCats).catch(() => setCats([]));
  }, []);

  const byId = new Map(cats.map((c) => [c.id, c]));
  // Rebuild the ancestor chain [main, sub, detail] from the current value.
  const chain: number[] = [];
  let cur = value != null ? byId.get(value) : undefined;
  let guard = 0;
  while (cur && guard++ < 5) {
    chain.unshift(cur.id);
    cur = cur.parent_id != null ? byId.get(cur.parent_id) : undefined;
  }
  const l1 = chain[0] ?? null;
  const l2 = chain[1] ?? null;
  const l3 = chain[2] ?? null;

  const opts = (level: number, parent: number | null) =>
    cats
      .filter((c) => c.level === level && (c.parent_id ?? null) === parent && c.active)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  const l1Opts = opts(1, null);
  const l2Opts = l1 != null ? opts(2, l1) : [];
  const l3Opts = l2 != null ? opts(3, l2) : [];
  // 지금 트리는 2단(대분류 > 부품)이다 — 3단 노드가 하나도 없으면 셋째 칸은 늘 꺼진
  // 빈 칸이라 세우지 않는다(옛 3단 트리를 쓰는 DB 에서는 그대로 선다).
  const threeLevels = cats.some((c) => c.level >= 3 && c.active);

  // 검색 — 이름·경로·코드(EN-001)·한글명으로 찾아 바로 고른다. 부품이 145개라 대분류를
  // 짐작해 드롭다운을 하나씩 열어 보는 것보다 낱말 하나로 찾는 편이 빠르다.
  const [q, setQ] = useState("");
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = terms.length
    ? cats
        .filter((c) => c.active)
        .filter((c) => {
          const hay = [c.path, c.name, c.code ?? "", c.name_ko ?? ""].join(" ").toLowerCase();
          return terms.every((t) => hay.includes(t));
        })
        // 깊은(부품) 쪽을 먼저 — 품목은 대개 부품까지 넣는다.
        .sort((a, b) => b.level - a.level || a.path.localeCompare(b.path))
        .slice(0, 8)
    : [];
  function pick(id: number) {
    onChange(id);
    setQ("");
  }

  return (
    <div className="form-field cat-picker">
      <span>{threeLevels ? "Category (Main · Sub · Detail)" : "Category (Major · Part)"}</span>
      <div className="cat-picker-search">
        <input
          type="search"
          placeholder="🔍 Search categories — name, code (EN-001) or 한글"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // 창의 저장(Enter)으로 넘어가지 않게 — 여기서 Enter 는 첫 결과 고르기다.
              e.preventDefault();
              if (hits[0]) pick(hits[0].id);
            } else if (e.key === "Escape" && q) {
              e.preventDefault();
              e.stopPropagation();
              setQ("");
            }
          }}
        />
        {terms.length ? (
          <ul className="cat-picker-hits" role="listbox">
            {hits.length ? hits.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={c.id === value ? "on" : ""}
                  onClick={() => pick(c.id)}
                >
                  {c.code ? <span className="cat-picker-code">{c.code}</span> : null}
                  {c.path}
                  {c.name_ko ? <span className="cat-picker-ko">{c.name_ko}</span> : null}
                </button>
              </li>
            )) : <li className="cat-picker-none">No matching category.</li>}
          </ul>
        ) : null}
      </div>
      <div className={`cat-picker-row${threeLevels ? "" : " two"}`}>
        <select value={l1 ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
          <option value="">{threeLevels ? "Main" : "Major"}</option>
          {l1Opts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select
          value={l2 ?? ""}
          disabled={l1 == null || l2Opts.length === 0}
          onChange={(e) => onChange(e.target.value ? Number(e.target.value) : l1)}
        >
          <option value="">{l1 == null ? "—" : threeLevels ? "Sub" : "Part"}</option>
          {l2Opts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {threeLevels ? (
          <select
            value={l3 ?? ""}
            disabled={l2 == null || l3Opts.length === 0}
            onChange={(e) => onChange(e.target.value ? Number(e.target.value) : l2)}
          >
            <option value="">{l2 == null ? "—" : "Detail"}</option>
            {l3Opts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        ) : null}
      </div>
      {value == null
        ? <span className="hint-inline">Unclassified — search above, or pick a {threeLevels ? "Main" : "Major"} category.</span>
        : null}
    </div>
  );
}

// 분류는 2단이다 — 1단 대분류(K-MARIS 코드), 2단 부품. 위치 축 3단(Main>Sub>Detail)은
// 2026-09 전환에서 걷어냈다(docs/migration-report.md).
const LEVEL_LABEL: Record<number, string> = { 1: "Major", 2: "Part" };

type CatEditor = {
  id: number | null;        // null = new
  parent_id: number | null;
  level: number;
  name: string;
  active: boolean;
  parentPath: string;       // parent path for display
};

// Item category tree (Main > Sub > Detail) management tab. Edited with "settings" master-data permission.
// 선택된 분류 필터 — 전체 / 특정 분류(하위 포함) / 미연결(마스터 없음)
type LedgerFilter = { kind: "none" } | { kind: "cat"; id: number } | { kind: "unmatched" };

// 가격 목록표의 컬럼 정의 — 폭 조절·숨김·순서 변경(useColumnLayout, localStorage) 대상.
// 좌측 선택 체크박스 열은 구조 컬럼이라 여기 넣지 않는다.
// 기본 폭(px). 품명은 두 줄로 접히지만 분류는 한 줄이라, 접히지 않는 쪽에 폭을 준다 —
// 계통 트리의 경로는 "Engine Room > Main Engine System" 처럼 길다.
/* ── 품목 인쇄 칸 ──────────────────────────────────────────────────────────────
   화면 표는 폭이 한정돼 열을 접거나 배지로 줄이지만, 종이는 접을 곳이 없다 — 접어 둔
   값(원산지·HS 코드·마진·분류 전체 경로)까지 펴서 싣고, 배지는 글자로 풀어 적는다.
   금액은 화면과 같은 표기(통화 + 정수)로 맞춘다 — 두 곳이 다르면 어느 쪽이 맞는지
   확인하러 다시 화면을 봐야 한다. */
function printPrice(p: { unit_price: number; currency: string } | null | undefined, na?: boolean): string {
  return p ? `${p.currency} ${fmtAmt(p.unit_price)}` : na ? "N/A" : "";
}
function printMargin(pct: number | null | undefined, cross?: boolean): string {
  return pct == null ? "" : `${cross ? "~" : ""}${pct.toFixed(1)}%`;
}

/** 품목 마스터(Parts & Services) 인쇄 칸. */
const itemPrintCols: PrintCol<SettingsItem>[] = (() => {
  // 화면과 같은 순서(무엇을 → 언제 → 얼마에·누구와)로 싣고, 화면에서 뺀 열(선박·원산지·
  // 단위·HS 코드)은 그 뒤에 붙인다. 품명은 종이에서도 가장 긴 값이라 폭을 넉넉히 준다.
  const what: PrintCol<SettingsItem>[] = [
    { label: "Part No.", value: (r) => r.part_no || "", width: 1.2 },
    { label: "Description", value: (r) => r.description || "", width: 3.6 },
    { label: "Maker", value: (r) => r.maker || "", width: 1.2 },
  ];
  const trade: PrintCol<SettingsItem>[] = [
    { label: "Date", value: (r) => r.last_date || "", width: 0.9 },
    { label: "Purchase Price", value: (r) => printPrice(r.buy, r.buy_na), width: 1.2, align: "right" },
    { label: "Vendor", value: (r) => r.vendor || "", width: 1.3 },
    { label: "Sales Price", value: (r) => printPrice(r.sell, r.sell_na), width: 1.2, align: "right" },
    { label: "Customer", value: (r) => r.customer || "", width: 1.3 },
    { label: "Margin", value: (r) => printMargin(r.margin_pct, r.margin_cross), width: 0.7, align: "right" },
    { label: "Project No.", value: (r) => itemProjects(r).join(" · "), width: 1.1 },
    { label: "Vessel", value: (r) => itemVessels(r).join(" · "), width: 1.1 },
  ];
  const spec: PrintCol<SettingsItem>[] = [
    { label: "Origin", value: (r) => r.origin || "", width: 0.9 },
    { label: "Unit", value: (r) => r.unit || "", width: 0.6 },
    { label: "HS Code", value: (r) => r.hs_code || "", width: 1 },
    { label: "Deal", value: (r) => [DEAL_LABEL[r.deal_state || ""] || "", r.deal_note || ""]
        .filter(Boolean).join(" — "), width: 1.1 },
    { label: "Category", value: (r) => r.category_path || "", width: 2.2 },
  ];
  return [...what, ...trade, ...spec];
})();

// Item Category 오른쪽 분류 작업 목록의 칸. 가격·거래선은 Parts & Services 가 보여 주므로
// 여기엔 무엇인지(품번·품명·제조사)와 어디에 넣었는지(분류)만 둔다.
const LEDGER_COLS: { key: string; label: string; width: number; numeric?: boolean }[] = [
  { key: "part_no", label: "Part No.", width: 110 },
  { key: "description", label: "Description", width: 240 },
  { key: "maker", label: "Maker", width: 110 },
  // 300px = 측정값 기준. 흔한 2단 경로가 온전히 들어간다. 더 길면 말줄임 + title.
  { key: "category", label: "Category", width: 300 },
];

/** 목록 행의 안정적 식별자 — 마스터 연결 행은 item_id, 미연결 행은 품목 식별키. */
function ledgerRowKey(it: ItemLedgerRow): string {
  return it.item_id != null ? `i${it.item_id}` : `u:${it.part_no}|${it.description}`;
}

function ledgerCellClass(key: string): string {
  if (key === "description") return "ledger-desc";
  if (key === "category") return "ledger-cat";
  return "";
}

/** Category 를 뺀 나머지 컬럼의 셀 값(Category 는 버튼이라 호출부에서 직접 렌더). */
function ledgerCellValue(key: string, it: ItemLedgerRow): React.ReactNode {
  switch (key) {
    case "part_no":
      return it.part_no || <span className="dash">—</span>;
    case "description":
      return it.description;
    case "maker":
      return it.maker || "";
    default:
      return null;
  }
}

const SOURCE_LABEL: Record<string, string> = {
  vendor_quote: "Vendor Quote",
  po: "Purchase Order",
  quotation: "Quotation",
  order: "Order",
  ci: "Commercial Invoice",
  ar: "Tax Invoice",
};

// 금액은 정수로 — 품목 단가는 원 단위까지가 읽을 값이고, ".00" 은 칸 폭만 먹는다.
// (표시만 반올림한다. 저장된 값과 마진 계산은 소수점 그대로다.)
function fmtAmt(n: number): string {
  return Math.round(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
}
/** 품목표의 가격 칸 — 금액은 굵게, 통화는 작게 앞에. 아래 작은 줄에는 직전 딜 대비
 *  ▲▼%와(같은 통화일 때만), 이 값의 날짜가 Date 열과 다를 때만 그 날짜를 적는다
 *  (구매가와 판매가가 다른 날 나온 경우). 값 없이 N/A 로만 답이 왔으면 N/A 배지. */
function tradePrice(
  p: ItemLedgerPrice | null,
  na: boolean | undefined,
  prev: ItemLedgerPrice | null | undefined,
  lastDate: string | undefined,
): React.ReactNode {
  if (!p) {
    return na
      ? <span className="ms-na" title="Quoted as not available — no price was given">N/A</span>
      : <span className="dash">—</span>;
  }
  const date = p.date && p.date !== lastDate ? p.date : "";
  const diff = prev && prev.unit_price > 0
    ? ((p.unit_price - prev.unit_price) / prev.unit_price) * 100
    : null;
  const showDiff = diff != null && Math.abs(diff) >= 0.05;
  return (
    <span className="ms-price">
      <span className="ms-amt">
        <span className="ms-cur">{p.currency}</span>
        {fmtAmt(p.unit_price)}
      </span>
      {showDiff || date ? (
        <span className="ms-price-sub">
          {showDiff ? (
            <span
              className={diff! > 0 ? "ms-up" : "ms-down"}
              title={`Previous deal: ${prev!.currency} ${fmtAmt(prev!.unit_price)}${prev!.date ? ` (${prev!.date})` : ""}`}
            >
              {diff! > 0 ? "▲" : "▼"}{Math.abs(diff!).toFixed(1)}%
            </span>
          ) : null}
          {date ? <span className="ms-price-date">{date}</span> : null}
        </span>
      ) : null}
    </span>
  );
}

/** 이력 한 줄 — 같은 딜·같은 쪽(매입/매출)·같은 값이 여러 문서에 옮겨 적힌 것은 한 줄로
 *  접는다(벤더 견적의 원가가 우리 견적·오더로 그대로 따라온다). 문서 이름은 모아 둔다. */
type TradeLine = ItemPriceRow & { docs: string[] };

function foldHistory(rows: ItemPriceRow[]): TradeLine[] {
  const out: TradeLine[] = [];
  const byKey = new Map<string, TradeLine>();
  for (const h of rows) {   // 서버가 최신순으로 준다 — 먼저 온 줄이 대표가 된다
    const k = `${h.price_type}|${h.rfq_id ?? `s${h.source_type}${h.source_id}`}|${h.currency}|${h.unit_price}`;
    const doc = [SOURCE_LABEL[h.source_type] || h.source_type, h.doc_no].filter(Boolean).join(" ");
    const hit = byKey.get(k);
    if (hit) {
      if (!hit.docs.includes(doc)) hit.docs.push(doc);
      continue;
    }
    const line = { ...h, docs: [doc] };
    byKey.set(k, line);
    out.push(line);
  }
  return out;
}

/** 통화별 최저~최고 — 값이 둘 이상일 때만 뜻이 있다. */
function priceRange(lines: TradeLine[]): string {
  const byCur = new Map<string, number[]>();
  for (const l of lines) {
    if (l.unit_price > 0) byCur.set(l.currency, [...(byCur.get(l.currency) ?? []), l.unit_price]);
  }
  return [...byCur.entries()].map(([cur, v]) => {
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? `${cur} ${fmtAmt(lo)}` : `${cur} ${fmtAmt(lo)} ~ ${fmtAmt(hi)}`;
  }).join(" · ");
}

/** 품목표에서 줄을 펼치면 나오는 거래 이력 — 딜마다 언제·얼마에·누구와. */
function ItemTradeHistory({ row }: { row: SettingsItem }) {
  const [lines, setLines] = useState<TradeLine[] | null>(null);
  const [err, setErr] = useState("");
  const id = row.ledger_id ?? row.id;
  useEffect(() => {
    let alive = true;
    fetchItemPriceHistory({ item_id: id })
      .then((rows) => { if (alive) setLines(foldHistory(rows)); })
      .catch((e) => { if (alive) setErr(e instanceof Error ? e.message : "Load failed"); });
    return () => { alive = false; };
  }, [id]);

  if (err) return <div className="ms-hist"><span className="action-err">{err}</span></div>;
  if (!lines) return <div className="ms-hist ms-hist-empty">Loading trade history…</div>;
  if (!lines.length) {
    return (
      <div className="ms-hist ms-hist-empty">
        No priced document yet — this item was only enquired.
      </div>
    );
  }
  const buys = lines.filter((l) => l.price_type === "buy");
  const sells = lines.filter((l) => l.price_type === "sell");
  const deals = new Set(lines.map((l) => l.rfq_id).filter(Boolean)).size;
  return (
    <div className="ms-hist" onClick={(e) => e.stopPropagation()}>
      <div className="ms-hist-sum">
        <span><b>{deals}</b> deal{deals === 1 ? "" : "s"}</span>
        {buys.length ? <span>Buy <b>{priceRange(buys) || "N/A"}</b></span> : null}
        {sells.length ? <span>Sell <b>{priceRange(sells) || "N/A"}</b></span> : null}
      </div>
      <table className="ms-hist-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Project</th>
            <th></th>
            <th className="num">Unit Price</th>
            <th className="num">Qty</th>
            <th>Vendor / Customer</th>
            <th>Vessel</th>
            <th>Document</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className={l.price_type === "buy" ? "is-buy" : "is-sell"}>
              <td className="ms-hist-date">{l.doc_date || "—"}</td>
              <td>{l.project_no ? <ProjectNo value={l.project_no} /> : <span className="dash">—</span>}</td>
              <td>
                <span className={`ms-hist-kind ${l.price_type}`}>
                  {l.price_type === "buy" ? "Buy" : "Sell"}
                </span>
              </td>
              <td className="num">
                {l.unit_price > 0 ? (
                  <span className="ms-amt">
                    <span className="ms-cur">{l.currency}</span>
                    {fmtAmt(l.unit_price)}
                  </span>
                ) : (
                  <span className="ms-na" title="Quoted as not available — no price was given">N/A</span>
                )}
              </td>
              <td className="num">{l.qty ? fmtQty(l.qty) : ""}</td>
              <td>{(l.price_type === "buy" ? l.vendor : l.customer) || <span className="dash">—</span>}</td>
              <td>{l.vessel || <span className="dash">—</span>}</td>
              <td className="ms-hist-doc" title={l.docs.join(" · ")}>{l.docs.join(" · ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function fmtQty(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
// 마진% — 백엔드가 USD 환산으로 계산해 준 margin_pct 사용. 통화가 달라 환산된
// 값이면 '~'를 붙여 근사치임을 표시(환율 가정으로 산출).
function marginText(pct: number | null | undefined, cross?: boolean): string {
  if (pct == null) return "—";
  return `${cross ? "~" : ""}${pct.toFixed(1)}%`;
}
function fmtBuiltAt(iso: string | null): string {
  return iso ? iso.replace("T", " ").slice(0, 16) : "";
}

export function CategoriesTab({ onOpenItems }: {
  /** 고른 분류의 가격을 보러 Parts & Services 로 건너간다(대분류·부품 이름). */
  onOpenItems?: (f: { major: string; sub: string }) => void;
} = {}) {
  const [rows, setRows] = useState<ItemCategory[]>([]);
  const [editor, setEditor] = useState<CatEditor | null>(null);
  const [err, setErr] = useState("");
  const canCreate = can("settings", "create");
  const canEdit = can("settings", "edit");
  const canDelete = can("settings", "delete");

  // ── 품목 가격 이력(ledger) ────────────────────────────────────────────────
  const [ledger, setLedger] = useState<ItemLedger | null>(null);
  // 처음엔 할 일(미분류)부터 보인다 — 이 탭은 품목을 분류에 넣는 작업대다.
  const [filter, setFilter] = useState<LedgerFilter>({ kind: "none" });
  const [rebuilding, setRebuilding] = useState(false);
  const [purging, setPurging] = useState(false);
  const [assignRow, setAssignRow] = useState<ItemLedgerRow | null>(null);
  // 개별 배정 창의 참고 정보 — 그 품목이 실린 딜(비고·프로젝트·메이커)과 자동 제안.
  const [assignInfo, setAssignInfo] = useState<AutoCategoryProposal | null | "loading">(null);
  const [assignCat, setAssignCat] = useState<number | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);
  // 다중 선택 → 한 분류로 일괄 배정. 키는 ledgerRowKey(행 순서가 바뀌어도 유지된다).
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  // Shift+클릭 구간 선택의 기준점(마지막으로 직접 누른 행의 key).
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  // 자동 분류 — 제안을 먼저 보여 주고, 고른 것만 반영한다(바로 쓰지 않는다).
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoRows, setAutoRows] = useState<AutoCategoryProposal[] | null>(null);
  // 체크한 품목만으로 제안을 냈을 때 그 수(0 = 미분류 전체).
  const [autoScoped, setAutoScoped] = useState(0);
  // 미리보기 줄 고치기 — 펼친 줄 · 힌트 낱말 · 직접 고른 분류 · 진행/안내.
  const [fixIdx, setFixIdx] = useState<number | null>(null);
  const [fixHint, setFixHint] = useState("");
  const [fixCat, setFixCat] = useState<number | null>(null);
  const [fixBusy, setFixBusy] = useState(false);
  const [fixMsg, setFixMsg] = useState("");
  const [autoCats, setAutoCats] = useState<ItemCategory[]>([]);
  const [autoEdited, setAutoEdited] = useState<Set<number>>(() => new Set());
  const [autoPending, setAutoPending] = useState(0);
  const [autoSkip, setAutoSkip] = useState<Set<number>>(() => new Set());
  const [autoBusy, setAutoBusy] = useState(false);
  const [note, setNote] = useState("");
  // 거래 이력이 한 번도 없는 품목 수 — 지울 대상. 서버가 다시 세지만, 버튼에 개수를
  // 보이려면 화면도 알아야 한다(매입·매출 이력 건수가 둘 다 0인 행).
  const unusedCount = (ledger?.items ?? []).filter(
    (r) => (r.buy_count ?? 0) === 0 && (r.sell_count ?? 0) === 0,
  ).length;
  const noneCount = (ledger?.items ?? []).filter((r) => r.category_id == null).length;
  // 목록표 컬럼 폭·순서(브라우저에 저장). 가격 칸을 걷어낸 뒤로 키를 새로 잡았다 —
  // 옛 키에 남은 순서·숨김은 지금 없는 칸을 가리킨다.
  const ledgerCols = useColumnLayout("item-classify", LEDGER_COLS);
  const [dragCol, setDragCol] = useState<string | null>(null);
  const shownCols = ledgerCols.visibleKeys
    .map((k) => LEDGER_COLS.find((c) => c.key === k))
    .filter((c): c is (typeof LEDGER_COLS)[number] => !!c);
  // Category 열 우측 고정(sticky)은 그 열이 맨 끝일 때만 — 순서를 바꿔 가운데로 오면
  // 오른쪽 열들을 덮어버리므로 고정을 끈다.
  const catSticky = shownCols[shownCols.length - 1]?.key === "category";
  // 펴 둔 분류(노드 id). 담는 것이 '접은 것'이 아니라 '편 것'인 데는 이유가 있다 —
  // 처음 열었을 때는 전부 접혀 있어야 하는데, 그 시점에는 분류가 아직 도착하지 않아
  // 접을 id 목록을 만들 수가 없다. 비어 있는 것이 곧 '전부 접힘'이 되게 뒤집어 둔다.
  // 나무는 일곱 뿌리에 3층이라 다 펴 두면 화면 몇 번을 내려야 아래쪽 계통에 닿는다.
  // 무엇을 펴 뒀는지는 브라우저에 남긴다(폭 조절 treeW 와 같은 자리) — 새로 고칠 때마다
  // 도로 접혀 있으면 펴는 일이 매번 처음부터가 된다.
  const [expanded, setExpanded] = useState<Set<number>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      // 뜻이 뒤집힌 옛 키는 남겨 두면 헷갈리기만 하므로 치운다.
      window.localStorage.removeItem("ktms.catCollapsed");
      const raw = window.localStorage.getItem("ktms.catExpanded");
      return new Set<number>(raw ? (JSON.parse(raw) as number[]) : []);
    } catch {
      return new Set();
    }
  });
  function toggleNode(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      try {
        window.localStorage.setItem("ktms.catExpanded", JSON.stringify([...next]));
      } catch {
        /* 저장을 못 해도 이번 화면에서 접고 펴는 것은 그대로 된다. */
      }
      return next;
    });
  }

  // 트리↔목록 좌우 분할 폭(px). 구분선을 드래그해 조절. localStorage 로 유지.
  const [treeW, setTreeW] = useState<number>(() => {
    if (typeof window === "undefined") return 300;
    const v = Number(window.localStorage.getItem("ktms.catTreeW"));
    return v >= 180 && v <= 620 ? v : 300;
  });

  function startSplitDrag(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = treeW;
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(180, Math.min(620, startW + (ev.clientX - startX)));
      setTreeW(w);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
      try {
        window.localStorage.setItem("ktms.catTreeW", String(treeWRef.current));
      } catch {
        /* ignore */
      }
    };
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }
  // onUp(비동기 클로저)에서 최신 폭을 저장하기 위한 ref 미러.
  const treeWRef = useRef(treeW);
  treeWRef.current = treeW;

  function refresh() {
    fetchItemCategories().then(setRows).catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
  }
  function loadLedger() {
    fetchItemLedger().then(setLedger).catch(() => setLedger(null));
  }
  useEffect(refresh, []);
  useEffect(loadLedger, []);

  const byId = new Map(rows.map((c) => [c.id, c]));
  const childrenOf = (pid: number | null) =>
    rows
      .filter((c) => (c.parent_id ?? null) === pid)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  // 분류별 배정 품목 수 — 트리 라벨 옆에 표시. 클릭하면 보이는 목록과 같은 기준이라
  // 하위 분류(중·소)에 배정된 품목까지 상위 노드 수에 합산한다.
  const catCount: Map<number, number> = (() => {
    const direct = new Map<number, number>();
    for (const it of ledger?.items ?? []) {
      if (it.category_id != null) direct.set(it.category_id, (direct.get(it.category_id) ?? 0) + 1);
    }
    const total = new Map<number, number>();
    const walk = (id: number, depth: number): number => {
      if (depth > 5) return 0;   // 데이터 이상(순환)에도 멈추도록
      let n = direct.get(id) ?? 0;
      for (const k of rows.filter((r) => r.parent_id === id)) n += walk(k.id, depth + 1);
      total.set(id, n);
      return n;
    };
    for (const r of rows.filter((c) => (c.parent_id ?? null) === null)) walk(r.id, 1);
    return total;
  })();

  // 한 분류 노드의 자기 자신 + 모든 하위 분류 id 집합(필터링용).
  function descendantIds(id: number): Set<number> {
    const out = new Set<number>([id]);
    const walk = (pid: number) => {
      for (const c of rows.filter((r) => r.parent_id === pid)) {
        out.add(c.id);
        walk(c.id);
      }
    };
    walk(id);
    return out;
  }

  const filtered: ItemLedgerRow[] = (() => {
    if (!ledger) return [];
    if (filter.kind === "unmatched") return ledger.unmatched;
    if (filter.kind === "none") return ledger.items.filter((it) => it.category_id == null);
    const ids = descendantIds(filter.id);
    return ledger.items.filter((it) => it.category_id != null && ids.has(it.category_id));
  })();

  async function rebuild() {
    setRebuilding(true);
    setErr("");
    try {
      await rebuildItemLedger();
      invalidateMasterCategories();
      loadLedger();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Rebuild failed");
    } finally {
      setRebuilding(false);
    }
  }

  /**
   * 거래 이력이 한 번도 없는 품목을 지운다. 되돌릴 수 없어 개수를 보이고 한 번 묻는다.
   *
   * 금액도 거래선도 없는 행은 대개 품명이 고쳐지면서 뒤에 남겨진 옛 마스터다 — 아무도
   * 다시 찾지 않으면서 목록과 계통별 개수에만 얹혀, 배 위에 있지도 않은 품목이 실려
   * 있는 것처럼 보이게 한다.
   */
  async function purgeUnused() {
    if (!unusedCount) return;
    const ok = window.confirm(
      `Remove ${unusedCount} item(s) that have never carried a price?

`
      + "These have no buy, no sell and no counterparty on any document. "
      + "This cannot be undone.",
    );
    if (!ok) return;
    setPurging(true);
    setErr("");
    setNote("");
    try {
      const r = await purgeUnusedItems();
      setNote(`Removed ${r.removed} item(s) with no transactions.`);
      invalidateMasterCategories();
      loadLedger();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Remove failed");
    } finally {
      setPurging(false);
    }
  }

  function openAssign(row: ItemLedgerRow) {
    setAssignRow(row);
    setAssignCat(row.category_id ?? null);
    setErr("");
    setAssignInfo("loading");
    previewAutoClassifyFor([{ item_id: row.item_id ?? null, part_no: row.part_no, description: row.description, maker: row.maker }], true)
      .then((r) => setAssignInfo(r.proposals[0] ?? null))
      .catch(() => setAssignInfo(null));
  }
  function closeAssign() {
    setAssignRow(null);
    setAssignBusy(false);
  }

  // ── 다중 선택 ─────────────────────────────────────────────────────────────
  function toggleRow(it: ItemLedgerRow) {
    const k = ledgerRowKey(it);
    setAnchorKey(k);   // 다음 Shift+클릭의 구간 기준점
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }
  /** 분류 가능한(Part No. 또는 설명이 있는) 행만 선택 대상. */
  const selectable = filtered.filter((it) => it.part_no || it.description);
  const pickedRows = selectable.filter((it) => picked.has(ledgerRowKey(it)));
  const allPicked = selectable.length > 0 && pickedRows.length === selectable.length;
  function toggleAll(on: boolean) {
    setPicked(on ? new Set(selectable.map(ledgerRowKey)) : new Set());
    setAnchorKey(null);
  }

  /**
   * Shift+클릭 — 기준점(마지막으로 누른 행)부터 이번 행까지 한꺼번에.
   * 구간에는 기준점의 현재 상태를 그대로 입힌다 → 체크 후 Shift+클릭이면 구간 전체 선택,
   * 해제 후 Shift+클릭이면 구간 전체 해제(엑셀과 같은 감각).
   * 기준점이 지금 목록에 없으면(필터 변경 등) 평범한 토글로 처리한다.
   */
  function extendRange(it: ItemLedgerRow) {
    const keys = selectable.map(ledgerRowKey);
    const to = keys.indexOf(ledgerRowKey(it));
    const from = anchorKey ? keys.indexOf(anchorKey) : -1;
    if (to < 0 || from < 0) {
      toggleRow(it);
      return;
    }
    const on = picked.has(keys[from]);
    const [a, b] = from <= to ? [from, to] : [to, from];
    // Shift+클릭이 남긴 텍스트 선택(파란 하이라이트)을 정리.
    window.getSelection()?.removeAllRanges();
    setPicked((prev) => {
      const next = new Set(prev);
      for (let i = a; i <= b; i++) {
        if (on) next.add(keys[i]);
        else next.delete(keys[i]);
      }
      return next;
    });
    setAnchorKey(keys[to]);
  }

  async function openAuto() {
    setAutoOpen(true);
    setAutoRows(null);
    setFixIdx(null);
    setAutoEdited(new Set());
    if (!autoCats.length) fetchItemCategories().then(setAutoCats).catch(() => setAutoCats([]));
    setAutoSkip(new Set());
    setErr("");
    setNote("");
    try {
      // 목록에서 체크한 품목이 있으면 그것만, 없으면 미분류 전체를 대상으로 제안한다.
      const r = pickedRows.length
        ? await previewAutoClassifyFor(pickedRows.map((it) => ({
            item_id: it.item_id ?? null, part_no: it.part_no, description: it.description, maker: it.maker,
          })))
        : await previewAutoClassify();
      setAutoScoped(pickedRows.length);
      setAutoRows(r.proposals);
      setAutoPending(r.pending);
    } catch (e) {
      setAutoRows([]);
      setErr(e instanceof Error ? e.message : "Auto-assign preview failed");
    }
  }
  async function applyAuto() {
    const picks = (autoRows ?? []).filter((_, i) => !autoSkip.has(i));
    if (picks.length === 0) return;
    setAutoBusy(true);
    setErr("");
    try {
      const r = await applyAutoClassify({
        targets: picks.map((p) => ({
          item_id: p.item_id ?? undefined,
          part_no: p.part_no,
          description: p.description,
          maker: p.maker,
          category_id: p.category_id,
        })),
      });
      setAutoOpen(false);
      if (autoScoped) setPicked(new Set());   // 체크해서 돌린 묶음은 끝났다 — 다음 묶음을 고르게 비운다
      invalidateMasterCategories();
      refresh();
      loadLedger();
      setNote(`${r.assigned} item(s) classified${r.skipped ? `, ${r.skipped} skipped` : ""}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Auto-assign failed");
    } finally {
      setAutoBusy(false);
    }
  }

  function openFix(i: number) {
    if (fixIdx === i) { setFixIdx(null); return; }
    setFixIdx(i);
    setFixHint("");
    setFixCat(autoRows?.[i]?.category_id ?? null);
    setFixMsg("");
  }
  function markEdited(i: number) {
    setAutoEdited((prev) => new Set(prev).add(i));
    setAutoSkip((prev) => { const n = new Set(prev); n.delete(i); return n; });
  }
  // 힌트 낱말로 그 줄만 다시 찾는다 — 분류 이름에 그 낱말이 든 곳 중에서 품명과도 맞는 쪽.
  async function retryWithHint(i: number) {
    const row = autoRows?.[i];
    const hint = fixHint.trim();
    if (!row || !hint) return;
    setFixBusy(true);
    setFixMsg("");
    try {
      const r = await previewAutoClassifyFor([{
        item_id: row.item_id ?? null, part_no: row.part_no, description: row.description, maker: row.maker, hint,
      }]);
      const hit = r.proposals[0];
      if (hit && hit.reason.startsWith("hint")) {
        setAutoRows((prev) => (prev ? prev.map((p, j) => (j === i ? { ...hit, context: hit.context ?? p.context } : p)) : prev));
        setFixCat(hit.category_id);
        markEdited(i);
        setFixMsg(`→ ${hit.category_path}`);
      } else {
        setFixMsg(`No category name contains “${hint}”. Try another word (e.g. crane, pump, valve) or pick it below.`);
      }
    } catch (e) {
      setFixMsg(e instanceof Error ? e.message : "Retry failed");
    } finally {
      setFixBusy(false);
    }
  }
  // 직접 고른 분류로 그 줄을 바꾼다.
  function useFixCat(i: number) {
    if (fixCat == null) return;
    const c = autoCats.find((x) => x.id === fixCat);
    setAutoRows((prev) => (prev ? prev.map((p, j) => (j === i
      ? { ...p, category_id: fixCat, category_path: c?.path || p.category_path, reason: "chosen by hand" } : p)) : prev));
    markEdited(i);
    setFixIdx(null);
  }

  function openBulk() {
    setAssignCat(null);
    setBulkOpen(true);
    setErr("");
  }
  async function saveBulk() {
    if (pickedRows.length === 0) return;
    setAssignBusy(true);
    setErr("");
    try {
      const r = await assignItemLedgerCategoryBulk({
        category_id: assignCat,
        targets: pickedRows.map((it) =>
          it.item_id != null
            ? { item_id: it.item_id }
            : { part_no: it.part_no, description: it.description, maker: it.maker }
        ),
      });
      setBulkOpen(false);
      setPicked(new Set());
      invalidateMasterCategories();
      if (r.skipped > 0) setErr(`${r.skipped} item(s) skipped — no Part No. or description.`);
      loadLedger();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setAssignBusy(false);
    }
  }
  async function saveAssign() {
    if (!assignRow) return;
    setAssignBusy(true);
    setErr("");
    try {
      await assignItemLedgerCategory(
        assignRow.item_id != null
          ? { item_id: assignRow.item_id, category_id: assignCat }
          : {
              part_no: assignRow.part_no,
              description: assignRow.description,
              maker: assignRow.maker,
              category_id: assignCat,
            }
      );
      closeAssign();
      // 프로젝트 품목표가 다음 조회에서 새 분류를 읽도록 공유 캐시를 비운다(양방향 동기화).
      invalidateMasterCategories();
      loadLedger();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Assign failed");
      setAssignBusy(false);
    }
  }

  function openNew(parent: ItemCategory | null) {
    setErr("");
    setEditor({
      id: null,
      parent_id: parent ? parent.id : null,
      level: parent ? (parent.level || 1) + 1 : 1,
      name: "",
      active: true,
      parentPath: parent ? parent.path : "",
    });
  }
  function openEdit(node: ItemCategory) {
    setErr("");
    const parent = node.parent_id != null ? byId.get(node.parent_id) : undefined;
    setEditor({
      id: node.id,
      parent_id: node.parent_id,
      level: node.level,
      name: node.name,
      active: node.active,
      parentPath: parent ? parent.path : "",
    });
  }
  function cancel() {
    setEditor(null);
    setErr("");
  }

  async function save() {
    if (!editor) return;
    setErr("");
    try {
      if (editor.id == null) {
        const siblings = childrenOf(editor.parent_id).length;
        await createItemCategory({
          name: editor.name.trim(),
          parent_id: editor.parent_id,
          sort_order: siblings,
          active: editor.active,
        });
      } else {
        await updateItemCategory(editor.id, { name: editor.name.trim(), active: editor.active });
      }
      cancel();
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    }
  }

  async function del(node: ItemCategory) {
    if (!confirm(`Delete category "${node.name}"?`)) return;
    setErr("");
    try {
      await deleteItemCategory(node.id);
      refresh();
    } catch (e) {
      // Backend blocks deletion when child categories or items in use exist.
      alert(e instanceof Error ? e.message : "Delete failed");
    }
  }

  // Move a node up/down within its sibling group. Reassigns sort_order by new
  // position (self-healing) and persists only the rows whose order changed.
  async function move(node: ItemCategory, dir: -1 | 1) {
    const sibs = childrenOf(node.parent_id);
    const idx = sibs.findIndex((c) => c.id === node.id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= sibs.length) return;
    const arr = [...sibs];
    [arr[idx], arr[target]] = [arr[target], arr[idx]];
    setErr("");
    try {
      await Promise.all(
        arr
          .map((c, i) =>
            c.sort_order === i
              ? null
              : updateItemCategory(c.id, { name: c.name, sort_order: i, active: c.active })
          )
          .filter((p): p is Promise<{ ok: boolean; id: number }> => p !== null)
      );
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Reorder failed");
    }
  }

  // 컴포넌트(<NodeRow/>)가 아니라 함수 호출로 그린다. 이 탭 안에서 정의한 컴포넌트는
  // 그릴 때마다 새 타입이라, 접고 펼 때마다 React 가 나무 전체를 지웠다가 다시 세웠다 —
  // 그 사이 목록 높이가 0 으로 꺼지며 스크롤이 맨 위로 튀었다. 함수로 부르면 같은 줄을
  // 그대로 두고 바뀐 곳만 고친다.
  function nodeRow(node: ItemCategory): React.ReactNode {
    const kids = childrenOf(node.id);
    const sibs = childrenOf(node.parent_id);
    const pos = sibs.findIndex((c) => c.id === node.id);
    const isFirst = pos <= 0;
    const isLast = pos >= sibs.length - 1;
    // 부품 아래로는 더 내려가지 않는다 — 3단으로 다시 자라면 같은 부품이 층마다
    // 갈려(구 트리가 그랬다) 가격 이력이 쪼개진다.
    const canHaveKids = node.level < 2;
    const isOpen = expanded.has(node.id);
    return (
      <li key={node.id} className={`cat-node cat-l${node.level}${node.active ? "" : " off"}`}>
        <div
          className={`cat-node-row${
            filter.kind === "cat" && filter.id === node.id ? " sel" : ""
          }`}
        >
          {/* 여닫기 — 이름을 누르면 오른쪽 목록이 그 분류로 걸리므로, 접고 펴는 것은
              따로 눌러야 한다(같은 자리에 두 뜻을 겹치면 둘 다 조심스러워진다).
              하위를 가질 수 없는 3층은 자리만 비워 이름 시작점을 맞춘다. */}
          {canHaveKids ? (
            <button
              type="button"
              className="cat-caret"
              onClick={() => toggleNode(node.id)}
              aria-expanded={isOpen}
              title={isOpen ? "Collapse" : "Expand"}
            >
              {isOpen ? "▼" : "▶"}
            </button>
          ) : (
            <span className="cat-caret cat-caret--none" aria-hidden />
          )}
          <span
            className="cat-node-name cat-node-pick"
            onClick={() => setFilter({ kind: "cat", id: node.id })}
            title="List this category's items"
          >
            {node.name}
            {/* 배정된 품목 수(하위 분류 포함) — 0이면 옅게. 목록을 열지 않고도 어디에
                품목이 몰려 있는지 보인다. */}
            <span className={`cat-node-count${(catCount.get(node.id) ?? 0) === 0 ? " zero" : ""}`}>
              ({catCount.get(node.id) ?? 0})
            </span>
            {!node.active ? <span className="cat-inactive">Inactive</span> : null}
          </span>
          <span className="cat-node-actions">
            {canEdit ? (
              <>
                <button className="btn tiny" disabled={isFirst} onClick={() => move(node, -1)} title="Move up">▲</button>
                <button className="btn tiny" disabled={isLast} onClick={() => move(node, 1)} title="Move down">▼</button>
              </>
            ) : null}
            {canEdit ? (
              <button className="btn tiny" onClick={() => openEdit(node)} title="Edit">✎</button>
            ) : null}
            {canDelete ? (
              <button className="btn tiny danger" onClick={() => del(node)} title="Delete">×</button>
            ) : null}
          </span>
        </div>
        {canHaveKids && isOpen ? (
          // 하위 그룹(세로선). 자식들 + 맨 끝에 '+ 하위레벨 추가' 버튼 1개.
          <ul className="cat-children">
            {kids.map((k) => nodeRow(k))}
            {canCreate ? (
              <li className="cat-addrow">
                <button className="cat-add" onClick={() => openNew(node)}>
                  + {LEVEL_LABEL[node.level + 1]}
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
      </li>
    );
  }

  const roots = childrenOf(null);
  const editorTitle = editor
    ? editor.id == null
      ? `+ Add ${LEVEL_LABEL[editor.level] ?? "category"}`
      : `✎ Edit ${LEVEL_LABEL[editor.level] ?? "category"} — ${editor.name || ""}`
    : "";

  const filterTitle =
    filter.kind === "none"
      ? "Unclassified items"
      : filter.kind === "unmatched"
        ? "Unmatched items (no master link)"
        : byId.get(filter.id)?.path || byId.get(filter.id)?.name || "Category";
  // 고른 분류를 Parts & Services 의 칩(대분류·부품)으로 옮길 이름 — 경로의 두 마디.
  const pickedCat = filter.kind === "cat" ? byId.get(filter.id) : undefined;
  const pickedPath = (pickedCat?.path || pickedCat?.name || "").split(">").map((x) => x.trim());

  return (
    <div className="panel">
      <div className="ms-toolbar">
        <h3 className="form-title">Item Categories</h3>
      </div>
      <p className="hint-inline cat-intro" style={{ display: "block", marginBottom: 12 }}>
        Left: manage the classification (Major &gt; Part, ▲▼ to reorder). Right: file items into it —
        unclassified items first; click a category to review what is in it. Prices are compared on
        Parts &amp; Services.
      </p>

      {err ? <div className="action-err" style={{ marginBottom: 10 }}>{err}</div> : null}
      {note ? <div className="action-ok" style={{ marginBottom: 10 }}>{note}</div> : null}

      <div className="cat-layout" style={{ "--tree-w": `${treeW}px` } as React.CSSProperties}>
        <div className="cat-tree-pane">
          <div className="cat-quickfilter">
            <button
              className={`btn tiny${filter.kind === "none" ? " primary" : ""}`}
              onClick={() => setFilter({ kind: "none" })}
            >
              Unclassified{ledger ? ` (${noneCount})` : ""}
            </button>
            <button
              className={`btn tiny${filter.kind === "unmatched" ? " primary" : ""}`}
              onClick={() => setFilter({ kind: "unmatched" })}
            >
              Unmatched{ledger ? ` (${ledger.unmatched.length})` : ""}
            </button>
          </div>
          {roots.length === 0 && !canCreate ? (
            <div className="state">No categories yet.</div>
          ) : (
            <ul className="cat-tree">
              {roots.map((r) => nodeRow(r))}
              {canCreate ? (
                <li className="cat-addrow cat-addrow-root">
                  <button className="cat-add" onClick={() => openNew(null)}>+ Main</button>
                </li>
              ) : null}
            </ul>
          )}
        </div>

        <div
          className="cat-splitter"
          onMouseDown={startSplitDrag}
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize"
        />

        <div className="cat-ledger-pane">
          <div className="ledger-head">
            <div className="ledger-title">
              {filterTitle}
              <span className="ledger-count">{filtered.length}</span>
            </div>
            <div className="ledger-actions">
              {canEdit && pickedRows.length > 0 ? (
                <button className="btn tiny primary" onClick={openBulk}>
                  Assign category ({pickedRows.length})
                </button>
              ) : null}
              {canEdit ? (
                <button className="btn tiny" onClick={openAuto}
                  title={pickedRows.length
                    ? "Suggest categories for the ticked items only"
                    : "Suggest categories for items that have none — tick items first to limit it to them"}>
                  ✦ Auto-assign{pickedRows.length ? ` (${pickedRows.length})` : ""}
                </button>
              ) : null}
              {onOpenItems && pickedCat ? (
                <button
                  className="btn tiny"
                  title="Compare this category's prices on Parts & Services"
                  onClick={() => onOpenItems({ major: pickedPath[0] || "", sub: pickedPath[1] || "" })}
                >
                  Prices →
                </button>
              ) : null}
              {ledger?.built_at ? (
                <span className="hint-inline">Built {fmtBuiltAt(ledger.built_at)}</span>
              ) : null}
              {canDelete && unusedCount > 0 ? (
                <button
                  className="btn tiny"
                  disabled={purging}
                  onClick={purgeUnused}
                  title="Remove items that have never carried a price on any document"
                >
                  {purging ? "Removing…" : `🗑 Unused (${unusedCount})`}
                </button>
              ) : null}
              {canEdit ? (
                <button className="btn tiny" disabled={rebuilding} onClick={rebuild}>
                  {rebuilding ? "Rebuilding…" : "↻ Rebuild"}
                </button>
              ) : null}
            </div>
          </div>

          {!ledger ? (
            <div className="state">Loading items…</div>
          ) : filtered.length === 0 ? (
            <div className="state">
              {filter.kind === "none"
                ? "Every item is classified."
                : filter.kind === "unmatched"
                  ? "Every document line is linked to Item Master."
                  : "No items in this category yet."}
            </div>
          ) : (
            <div className="table-wrap">
              <table className={`mini wide ledger-table customizable${catSticky ? " cat-sticky" : ""}`}>
                <colgroup>
                  <col style={{ width: 34 }} />{/* 선택 체크박스 */}
                  {shownCols.map((c) => {
                    const w = ledgerCols.widths[c.key] ?? c.width;
                    return <col key={c.key} style={{ width: w, minWidth: w }} />;
                  })}
                </colgroup>
                <thead>
                  <tr>
                    <th className="row-tools">
                      <input
                        type="checkbox"
                        className="row-check"
                        aria-label="Select all items"
                        title="Select all · Shift+click a row range to pick a block"
                        checked={allPicked}
                        disabled={selectable.length === 0}
                        ref={(el) => {
                          if (el) el.indeterminate = pickedRows.length > 0 && !allPicked;
                        }}
                        onChange={(e) => toggleAll(e.target.checked)}
                      />
                    </th>
                    {shownCols.map((c) => (
                      <th
                        key={c.key}
                        className={`pl-th led-th-${c.key}${c.numeric ? " num" : ""}${dragCol === c.key ? " dragging" : ""}`}
                      >
                        <span
                          className="ig-th-label"
                          {...dragHandleProps(c.key, ledgerCols, { active: dragCol, set: setDragCol })}
                        >
                          {c.label}
                        </span>
                        <ColumnResizer
                          onResize={(px) => ledgerCols.setWidth(c.key, px)}
                          onResizeEnd={ledgerCols.commitWidths}
                        />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((it, i) => {
                    const key = ledgerRowKey(it);
                    const classifiable = !!(it.part_no || it.description);
                    return (
                      <tr
                        key={it.item_id ?? `u${i}`}
                        className={`ledger-row${picked.has(key) ? " row-picked" : ""}`}
                        // 행을 누르면 고르기(분류는 여럿을 골라 한 번에 넣는 일이 많다).
                        // Shift+클릭은 행 어디를 눌러도 구간 선택 — 체크박스만 노리지 않아도 된다.
                        onClick={(e) => {
                          if (!classifiable) return;
                          if (e.shiftKey) extendRange(it);
                          else toggleRow(it);
                        }}
                        title="Click to select · Shift+click to select a range"
                      >
                        <td className="row-tools" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="row-check"
                            aria-label="Select item"
                            title="Shift+click to select a range"
                            checked={picked.has(key)}
                            disabled={!classifiable}
                            // Shift+클릭은 기본 토글을 막고(→ onChange 안 남) 구간 선택으로 처리.
                            onClick={(e) => {
                              if (!e.shiftKey) return;
                              e.preventDefault();
                              extendRange(it);
                            }}
                            onChange={() => toggleRow(it)}
                          />
                        </td>
                        {shownCols.map((c) => (
                          <td
                            key={c.key}
                            className={ledgerCellClass(c.key)}
                            onClick={c.key === "category" ? (e) => e.stopPropagation() : undefined}
                          >
                            {c.key === "category" ? (
                              canEdit ? (
                                <button
                                  className="btn tiny"
                                  disabled={!classifiable}
                                  title={
                                    !classifiable
                                      ? "No Part No. or description — cannot classify"
                                      : it.category_path
                                        // 잘려도 전체 경로를 읽을 수 있게 — 계통 경로는 길다.
                                        ? `${it.category_path} — click to change`
                                        : "Assign category"
                                  }
                                  onClick={() => openAssign(it)}
                                >
                                  {it.category_path ? `✎ ${it.category_path}` : "＋ Assign"}
                                </button>
                              ) : (
                                it.category_path || <span className="dash">—</span>
                              )
                            ) : (
                              ledgerCellValue(c.key, it)
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {autoOpen ? (
        <Modal
          title="Auto-assign categories"
          onClose={() => setAutoOpen(false)}
          form
          // 표가 다섯 칸(품명·분류 경로·근거+딜 문맥)이라 폼 기본폭(560)에선 옆으로 밀렸다.
          maxWidth={1280}
        >
          <p className="hint-inline" style={{ display: "block", marginBottom: 10 }}>
            {autoScoped ? <b>{autoScoped} ticked item(s) only. </b> : null}
            Categories are guessed from what is already classified — an identical description,
            a shared part-number family, a description that is nearly the same as a classified
            one, or a category name the description contains (shipyard shorthand is read too:
            V/V is a valve, L.O. is lubricating oil). The deal the item came in is read too —
            the line&apos;s remark, the project title and the maker — so “Bearings” on a main-engine
            RFQ lands under the engine. Each line says which. Untick anything that looks wrong;
            items with no clear match are left alone rather than filed somewhere plausible.
          </p>
          {autoRows === null ? (
            <div className="state">Reading items…</div>
          ) : autoRows.length === 0 ? (
            <div className="state">
              Nothing to suggest{autoPending ? ` — ${autoPending} item(s) still unclassified, none with a clear match` : ""}.
            </div>
          ) : (
            <>
              <div className="table-wrap auto-cat-wrap">
                <table className="mini wide auto-cat-table">
                  {/* 칸 폭은 읽을 양대로 — Why 는 근거 문장이 길어 좁으면 한 낱말씩 접힌다. */}
                  <colgroup>
                    <col style={{ width: 34 }} />
                    <col style={{ width: "11%" }} />
                    <col style={{ width: "30%" }} />
                    <col style={{ width: "24%" }} />
                    <col />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="row-tools">
                        <input
                          type="checkbox"
                          className="row-check"
                          aria-label="Select all suggestions"
                          checked={autoSkip.size === 0}
                          onChange={(e) =>
                            setAutoSkip(e.target.checked ? new Set() : new Set(autoRows.map((_, i) => i)))
                          }
                        />
                      </th>
                      <th>Part No.</th>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Why · from the deal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {autoRows.map((p, i) => (
                      <Fragment key={`${p.item_id ?? "u"}-${p.part_no}-${p.description}-${i}`}>
                      <tr className={`${autoSkip.has(i) ? "auto-cat-off" : ""}${fixIdx === i ? " auto-cat-fixing" : ""}`}>
                        <td className="row-tools">
                          <input
                            type="checkbox"
                            className="row-check"
                            aria-label={`Apply ${p.part_no || p.description}`}
                            checked={!autoSkip.has(i)}
                            onChange={() =>
                              setAutoSkip((prev) => {
                                const next = new Set(prev);
                                if (next.has(i)) next.delete(i);
                                else next.add(i);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td>{p.part_no || <span className="dash">—</span>}</td>
                        <td className="auto-cat-desc">
                          <span title={p.description}>{p.description}</span>
                        </td>
                        <td className="auto-cat-path">
                          {p.category_path}
                          {p.item_id == null ? <span className="auto-cat-new">new item</span> : null}
                          {autoEdited.has(i) ? <span className="auto-cat-new auto-cat-edited">edited</span> : null}
                          <div className="auto-cat-acts">
                            <button type="button" className={`link-btn${fixIdx === i ? " on" : ""}`} onClick={() => openFix(i)}
                              title="Wrong? Re-try with a keyword, or pick the category yourself">
                              {fixIdx === i ? "▴ Close" : "✎ Fix"}
                            </button>
                          </div>
                        </td>
                        <td className="auto-cat-why">
                          <div className="auto-cat-reason">{p.reason}</div>
                          {p.context?.length ? (
                            <div className="auto-cat-ctx">
                              {p.context.map((c, j) => (
                                <span key={j} className={`ctx-${c.src}`} title={c.text}>
                                  <i>{c.src === "remark" ? "Remark" : c.src === "project" ? "Project" : "Maker"}</i>{c.text}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="auto-cat-ctx none">No deal found for this item</div>
                          )}
                        </td>
                      </tr>
                      {fixIdx === i ? (
                        <tr className="auto-cat-fixrow">
                          <td />
                          <td colSpan={4}>
                            <div className="auto-cat-fix">
                              <div className="auto-cat-fix-col">
                                <div className="auto-cat-fix-h">Re-try with a keyword</div>
                                <div className="auto-cat-fix-line">
                                  <input
                                    value={fixHint}
                                    onChange={(e) => setFixHint(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); retryWithHint(i); } }}
                                    placeholder="e.g. crane hydraulic · wire rope · generator"
                                    autoFocus
                                  />
                                  <button type="button" className="btn sm" disabled={fixBusy || !fixHint.trim()} onClick={() => retryWithHint(i)}>
                                    {fixBusy ? "…" : "↻ Retry"}
                                  </button>
                                </div>
                                {fixMsg ? <div className="auto-cat-fix-msg">{fixMsg}</div> : (
                                  <div className="auto-cat-fix-msg muted">The keyword is matched against category names first, then together with the description.</div>
                                )}
                              </div>
                              <div className="auto-cat-fix-col">
                                <div className="auto-cat-fix-h">Or pick it yourself</div>
                                <CategoryPicker value={fixCat} onChange={setFixCat} />
                                <div className="auto-cat-fix-line" style={{ justifyContent: "flex-end" }}>
                                  <button type="button" className="btn sm primary" disabled={fixCat == null} onClick={() => useFixCat(i)}>
                                    Use this category
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint-inline" style={{ display: "block", marginTop: 8 }}>
                {autoPending - autoRows.length > 0
                  ? `${autoPending - autoRows.length} item(s) had no clear match and stay unclassified.`
                  : "Every unclassified item got a suggestion."}
              </p>
            </>
          )}
          <div className="form-actions">
            <button
              className="btn primary"
              disabled={autoBusy || !autoRows || autoRows.length - autoSkip.size === 0}
              onClick={applyAuto}
            >
              {autoBusy ? "Applying…" : `Apply ${autoRows ? autoRows.length - autoSkip.size : 0}`}
            </button>
            <button className="btn" disabled={autoBusy} onClick={() => setAutoOpen(false)}>Cancel</button>
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </Modal>
      ) : null}

      {bulkOpen ? (
        <Modal
          title={`Assign category — ${pickedRows.length} item(s)`}
          onClose={() => setBulkOpen(false)}
          form
        >
          <p className="hint-inline" style={{ display: "block", marginBottom: 10 }}>
            Every selected item gets this classification. Items not yet in Item Master are
            registered and their price history is linked.
          </p>
          <ul className="bulk-target-list">
            {pickedRows.slice(0, 8).map((it) => (
              <li key={ledgerRowKey(it)}>
                {it.part_no ? <b>{it.part_no}</b> : null} {it.description}
              </li>
            ))}
            {pickedRows.length > 8 ? <li className="muted">… {pickedRows.length - 8} more</li> : null}
          </ul>
          <CategoryPicker value={assignCat} onChange={setAssignCat} />
          <div className="form-actions">
            <button className="btn primary" disabled={assignBusy} onClick={saveBulk}>
              {assignBusy ? "Saving…" : `Assign ${pickedRows.length}`}
            </button>
            <button className="btn" disabled={assignBusy} onClick={() => setBulkOpen(false)}>Cancel</button>
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </Modal>
      ) : null}

      {assignRow ? (
        <Modal
          title={`Assign category — ${assignRow.part_no || assignRow.description || "item"}`}
          onClose={closeAssign}
          form
          maxWidth={780}
        >
          <p className="hint-inline" style={{ display: "block", marginBottom: 10 }}>
            {assignRow.item_id != null
              ? "Change this item's classification."
              : "This item is not yet in Item Master. Assigning a category registers it and links its price history."}
          </p>
          {/* 고를 때 볼 것 — 품목 자체 · 거래 상대 · 최근 가격 · 이 품목이 실린 딜 · 자동 제안. */}
          <dl className="assign-info">
            <dt>Part No.</dt><dd>{assignRow.part_no || <span className="muted">—</span>}</dd>
            <dt>Description</dt><dd className="pre">{assignRow.description || <span className="muted">—</span>}</dd>
            <dt>Maker</dt><dd>{assignRow.maker || <span className="muted">—</span>}</dd>
            {assignRow.customer || assignRow.vendor ? (
              <>
                <dt>Traded with</dt>
                <dd>
                  {assignRow.customer ? <span>Customer <b>{assignRow.customer}</b></span> : null}
                  {assignRow.customer && assignRow.vendor ? " · " : null}
                  {assignRow.vendor ? <span>Vendor <b>{assignRow.vendor}</b></span> : null}
                </dd>
              </>
            ) : null}
            {assignRow.buy || assignRow.sell ? (
              <>
                <dt>Last price</dt>
                <dd>
                  {assignRow.buy ? <span>Buy {assignRow.buy.currency} {assignRow.buy.unit_price.toLocaleString()}{assignRow.buy.date ? ` (${assignRow.buy.date})` : ""}</span> : null}
                  {assignRow.buy && assignRow.sell ? " · " : null}
                  {assignRow.sell ? <span>Sell {assignRow.sell.currency} {assignRow.sell.unit_price.toLocaleString()}{assignRow.sell.date ? ` (${assignRow.sell.date})` : ""}</span> : null}
                </dd>
              </>
            ) : null}
            <dt>From the deal</dt>
            <dd>
              {assignInfo === "loading" ? <span className="muted">Reading the deals…</span>
                : assignInfo?.context?.length ? (
                  <div className="auto-cat-ctx">
                    {assignInfo.context.map((c, j) => (
                      <span key={j} title={c.text}>
                        <i>{c.src === "remark" ? "Remark" : c.src === "project" ? "Project" : "Maker"}</i>{c.text}
                      </span>
                    ))}
                  </div>
                ) : <span className="muted">No deal found for this item</span>}
            </dd>
            <dt>Suggested</dt>
            <dd>
              {assignInfo === "loading" ? <span className="muted">…</span>
                : assignInfo && assignInfo.category_id ? (
                  <span className="assign-sugg">
                    <b>{assignInfo.category_path}</b>
                    <span className="muted"> — {assignInfo.reason}</span>
                    {assignCat !== assignInfo.category_id ? (
                      <button type="button" className="btn sm" onClick={() => setAssignCat(assignInfo.category_id)}>Use</button>
                    ) : <span className="assign-sugg-on">✓ selected</span>}
                  </span>
                ) : <span className="muted">No clear match — pick it below.</span>}
            </dd>
          </dl>
          <CategoryPicker value={assignCat} onChange={setAssignCat} />
          <div className="form-actions">
            <button className="btn primary" disabled={assignBusy} onClick={saveAssign}>
              {assignBusy ? "Saving…" : "Save"}
            </button>
            <button className="btn" disabled={assignBusy} onClick={closeAssign}>Cancel</button>
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </Modal>
      ) : null}

      {editor ? (
        <Modal title={editorTitle} onClose={cancel} form>
          <div className="form-grid">
            {editor.parentPath ? (
              <div className="form-field" style={{ gridColumn: "1 / -1" }}>
                <span>Parent category</span>
                <div className="cat-parent-path">{editor.parentPath}</div>
              </div>
            ) : null}
            <TextField
              label={`${LEVEL_LABEL[editor.level] ?? "Category"} name *`}
              value={editor.name}
              onChange={(v) => setEditor({ ...editor, name: v })}
            />
            <label className="check-inline">
              <input
                type="checkbox"
                checked={editor.active}
                onChange={(e) => setEditor({ ...editor, active: e.target.checked })}
              />
              Active (inactive is hidden from pickers)
            </label>
          </div>
          <div className="form-actions">
            <button className="btn primary" onClick={save} disabled={!editor.name.trim()}>
              {editor.id == null ? "Add" : "Save"}
            </button>
            <button className="btn" onClick={cancel}>Cancel</button>
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** 인쇄물 한 칸 — 화면 표와 달리 값은 반드시 글자다(도형은 종이에 옮길 수 없다). */
export type PrintCol<T> = {
  label: string;
  value: (row: T) => string;
  /** PDF 칸 폭 가중치. 한 칸이라도 주면 나머지는 1 로 친다(안 주면 서버가 글자 길이로 나눈다). */
  width?: number;
  align?: "left" | "center" | "right";
};

/** 지금 보이는 줄들을 인쇄용 표로 옮긴다 — 맨 앞에 일련번호 칸을 세운다. */
function printBook<T>(
  title: string,
  cols: PrintCol<T>[],
  rows: T[],
  subtitle?: string,
): PrintBook {
  return {
    title,
    subtitle: subtitle ?? "",
    columns: [{ label: "No.", width: 0.5, align: "right" as const },
              ...cols.map((c) => ({ label: c.label, width: c.width, align: c.align }))],
    rows: rows.map((r, i) => [String(i + 1), ...cols.map((c) => (c.value(r) ?? "").trim())]),
  };
}

function MasterSection<T extends { id: number }>({
  title,
  empty,
  load,
  create,
  update,
  remove,
  columns,
  fields,
  required,
  numeric = [],
  extraForm,
  companyFields,
  topForm,
  renderField,
  allowCopy = false,
  copyHint,
  onSaved,
  group,
  searchText,
  twoCol = false,
  tableClass = "",
  reloadKey = 0,
  headCols,
  countText,
  printCols,
  importKind,
  scrollBody = false,
  onRowOpen,
  transfer,
  toolbarExtra,
  bulk,
  rowDetail,
  scope,
  newFlow,
  hideSearch,
  openRowId,
}: {
  title: string;
  empty: T;
  load: () => Promise<T[]>;
  create: (body: Omit<T, "id">) => Promise<unknown>;
  update: (id: number, body: Omit<T, "id">) => Promise<unknown>;
  remove: (id: number) => Promise<unknown>;
  // 각 컬럼: [키, 헤더라벨, (선택)셀 커스텀 렌더, (선택)칸 클래스 — th·td 공통]
  columns: [keyof T, string, ((row: T) => ReactNode)?, string?][];
  fields: [keyof T, string][];
  /** 저장에 반드시 필요한 칸. 배열이면 **그중 하나만** 있으면 된다. */
  required: keyof T | (keyof T)[];
  numeric?: (keyof T)[];
  extraForm?: (form: T, setForm: (next: T) => void, ctx: { isEdit: boolean }) => ReactNode;
  /** 회사 단위 칸의 키. 이미 있는 레코드를 고칠 때는 폼에서 감춘다 — 그 값들은 회사
   *  전체의 것이고 고치는 자리가 따로 있는데(Company info), 담당자 한 명을 고치러 연
   *  창에 함께 서 있으면 여기서 고친 값이 그 사람만의 것인 줄로 읽힌다.
   *  새로 등록할 때는 다 보인다 — 그때는 회사도 함께 만들어지는 중이라서다. */
  companyFields?: (keyof T)[];
  // 폼 상단(입력 칸 위) 영역 — 명함 스캔 같은 자동 입력 도구를 넣는다.
  topForm?: (form: T, setForm: (next: T) => void, rows: T[]) => ReactNode;
  // fields 중 일부를 커스텀 입력으로 대체(예: 기존 값 목록에서 고르는 콤보박스).
  // null 을 반환하면 기본 TextField 를 쓴다. rows = 현재 등록된 전체 목록.
  renderField?: (ctx: {
    key: keyof T;
    label: string;
    form: T;
    setForm: (next: T) => void;
    rows: T[];
  }) => ReactNode | null;
  allowCopy?: boolean; // 기존 항목 정보를 복사해 새 레코드로 등록 허용
  copyHint?: string; // 복사 모드 안내 문구
  onSaved?: () => void; // 생성/수정/삭제 성공 후 호출(예: 로고 캐시 무효화)
  // 회사 단위 묶어보기(레코드 1건 = 담당자 1명이라 같은 회사가 여러 행으로 반복된다).
  // 담당자가 2명 이상인 회사만 접었다 펴고, 1명뿐인 회사는 지금처럼 단일 행으로 둔다.
  group?: {
    by: (row: T) => string;
    // 그룹 헤더 행의 각 칸(columns 와 같은 개수). expanded = 펼침 여부(화살표 표시용).
    cells: (rows: T[], expanded: boolean) => ReactNode[];
    // 하위 행의 첫 칸 — 기본은 빈칸(회사명·로고 반복을 없앤다).
    subFirst?: (row: T) => ReactNode;
    // 헤더 우측 버튼. addNew() = 그룹 공통정보가 채워진 신규 등록 폼 열기.
    /** 헤더 우측 버튼. addNew() = 그룹 공통정보가 채워진 신규 등록 폼 열기.
     *  nav = 같은 표의 회사 목록과 이 회사의 자리 — 회사 정보 창이 옆 회사로 건너뛰는 데
     *  쓴다. 담당자를 더하고 지우는 길도 함께 실어 보낸다: 회사 창에 명단이 서 있는데
     *  더하고 지우려면 창을 닫고 목록으로 돌아가야 하는 것은 명단을 보여 준 뜻이 아니다. */
    actions?: (
      rows: T[],
      addNew: () => void,
      nav: CompanyNavCtx<T>,
    ) => ReactNode;
    newRow?: (rows: T[]) => T;
    summary?: (groups: number, items: number) => string;
    /** 회사 줄을 누르면 하는 일. 펼칠 것이 없는 표(flat)에서 줄 클릭이 갈 곳이다 —
     *  회사 정보 창을 연다. 주지 않으면 줄은 그냥 눌리지 않는다. */
    onRowClick?: (rows: T[], nav: CompanyNavCtx<T>) => void;
    /** 목록이 새로 불려 오면 열려 있는 회사 창에 새 자리표를 건넨다.
     *
     *  회사 창이 든 rows 는 **줄을 누른 순간 찍은 사진**이다. 저장하면 목록은 새 값으로
     *  다시 불려 오지만 그 사진은 그대로라, 창에서 ◀ ▶ 로 옆 회사에 갔다 돌아오면
     *  창이 다시 세워지면서 저장 전 값이 되돌아온다 — 방금 적은 주소·홈페이지·로고가
     *  빈 칸으로 보이고, 그 상태에서 한 번 더 저장하면 진짜로 지워진다.
     *
     *  건네는 것은 자리표를 만드는 함수다(회사 이름 → 지금 목록에서의 자리). 줄 수와
     *  차례가 저장 사이에 달라질 수 있어, 자리 번호가 아니라 이름으로 다시 찾는다. */
    onRowsSync?: (find: (name: string) => CompanyNavCtx<T> | null) => void;
    /** 회사 줄만 세우고 담당자 줄은 펼치지 않는다. 담당자는 회사정보 창의 명단에서
     *  보고 고친다 — 목록에서까지 펼치면 같은 값(지역·프로젝트·취급품목이 회사 단위다)이
     *  두 줄로 되풀이되고, 서른다섯 회사짜리 표가 일흔 줄이 된다. */
    flat?: boolean;
  };
  // 검색 대상 텍스트(기본: 표시 컬럼 값). 화면에 접혀 있는 값(2번째 이메일·전화·주소)까지 넓힐 때.
  searchText?: (row: T) => string;
  // 그룹 목록을 좁은 표 2개로 나눠 나란히 놓는다(넓은 화면의 빈 공간 줄이기).
  twoCol?: boolean;
  // 표에 덧붙일 클래스 — 칸 폭 배분을 이 표의 내용에 맞게 갈아끼울 때(globals.css 참고).
  // ms-table--even = 남는 폭을 첫 칸에 몰아주지 않고 칸마다 내용에 비례해 나눠 준다.
  tableClass?: string;
  // 값이 바뀌면 목록을 다시 불러온다(바깥에서 저장했을 때 — 예: 회사 공통정보 일괄 수정).
  reloadKey?: number;
  // 머리 칸에서 거는 정렬·필터. columns 의 키와 같은 key 를 준 열만 메뉴가 달리고,
  // 나머지는 평범한 머리 칸으로 남는다. 안 주면 표는 지금까지와 똑같이 그려진다.
  headCols?: HeadCol<T>[];
  // 표만 굴린다 — 화면 위쪽(페이지 탭·거래선 갈래·도구줄)과 표의 머리줄은 그 자리에
  // 남는다. 서른다섯 줄짜리 목록에서 아래로 내려가면 열 이름이 사라져, 어느 칸이
  // 무엇인지 확인하려고 매번 맨 위로 되올라가야 했다.
  scrollBody?: boolean;
  /** 제목 옆에 적는 셈 — 묶음이 없는 표(제조사·선박·품목)가 쓴다. 묶는 표는 회사·담당자
   *  두 수를 group.summary 가 이미 적고 있다. 좁혀 보는 중이면(검색·열 필터) 보이는
   *  수와 전체 수가 갈리므로 둘 다 받는다 — "12 of 59" 를 적을 수 있어야 지금 보는 것이
   *  명부 전체가 아니라는 사실이 드러난다. */
  countText?: (shown: number, total: number) => string;
  // 엑셀 업로드. 주면 도구줄에 ⬆ Import 가 선다(마스터 입력·수정 권한이 있을 때만) —
  // 파일 한 장이 명부 전체를 건드릴 수 있어, 만드는 권한과 고치는 권한을 둘 다 본다.
  importKind?: PartnerImportKind;
  // 인쇄용 칸. 주면 도구줄에 🖨 Print 가 서고, 누르면 미리보기 창에서 Excel·PDF 를 받는다.
  // 화면 표와 따로 두는 이유: 종이는 화면보다 넓어 이메일·전화·주소처럼 화면에서 접어 둔
  // 값까지 실을 수 있고, 배지(도형)로 보여 주던 값은 글자로 풀어 적어야 한다.
  printCols?: PrintCol<T>[];
  /** 줄을 누르면 읽기 창부터 연다(고객·거래선의 회사 줄과 같은 규칙 — 대개 "이 회사가
   *  뭐 하는 곳이었지"를 확인하러 누른다). 고치는 길은 함께 건네는 edit() 과 줄 끝의
   *  ✎ 두 갈래로 남는다. 주지 않으면 지금까지처럼 줄을 누르면 곧장 편집 창이 열린다. */
  onRowOpen?: (row: T, edit: () => void) => void;
  /** 다른 명부로 복사·이동. 주면 줄마다 체크칸이 서고, 고른 회사를 한꺼번에 보낸다.
   *  고르는 단위는 언제나 회사다 — 갈래를 바꾸는 것은 담당자가 아니라 회사라서. */
  transfer?: {
    kind: PartnerImportKind;
    /** 이 줄이 속한 회사 이름(= 고르는 열쇠이자 서버에 보내는 이름). */
    nameOf: (row: T) => string;
    /** 보내고 난 뒤 — 양쪽 명부의 캐시(로고·메이커 목록)를 함께 씻어 낸다. */
    onDone?: () => void;
  };
  /** 도구줄 검색칸 앞에 세우는 그 표만의 단추(예: 품목표의 Priced only). */
  toolbarExtra?: ReactNode;
  /** 줄 단위로 골라 한꺼번에 하는 일(transfer 가 없는 표용). 주면 줄마다 체크칸이 서고,
   *  고른 것이 있으면 아래 막대에 actions 가 선다. done() = 선택을 비우고 목록을 다시 부른다. */
  bulk?: {
    keyOf: (row: T) => string;
    actions: (keys: string[], done: (msg?: string, isErr?: boolean) => void) => ReactNode;
  };
  /** 줄 아래로 펼쳐 보는 내용(품목표: 그 품목의 거래 이력). 주면 줄을 누르는 일이
   *  편집 대신 펼치기가 되고, 편집은 줄 끝 ✎ 로 간다 — 이 표에 오는 까닭이 고치기보다
   *  "전에 얼마였나"를 보는 쪽이라서다. */
  rowDetail?: (row: T) => ReactNode;
  /** 표 위에 세우는 갈래 탭(품목표: 대분류). render 는 불러온 전체 줄을 받아 탭과
   *  건수를 그리고, test 를 통과한 줄만 검색·열 필터로 넘어간다. */
  scope?: { render: (rows: T[]) => ReactNode; test: (row: T) => boolean };
  /** 우하단 통합 등록이 건넨 요청(PartnerNewFlow 주석 참고). 주면 도구줄 + New 는 감춘다. */
  newFlow?: PartnerNewFlow;
  /** 도구줄 검색칸을 감춘다 — Partners 화면은 세 명부를 한 번에 찾는 칸을 탭 줄에 둔다. */
  hideSearch?: boolean;
  /** 목록을 처음 불러온 뒤 이 id 의 줄을 연다(Partners 통합 검색에서 고른 선박). */
  openRowId?: number;
}) {
  const NEW_ID = -1; // editId 센티넬: 신규 등록 편집기
  const [rows, setRows] = useState<T[]>([]);
  const [openRows, setOpenRows] = useState<Set<number>>(new Set()); // rowDetail 로 펼친 줄
  function toggleRow(id: number) {
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  const [editId, setEditId] = useState<number | null>(null); // null=닫힘, -1=신규, >0=수정
  const [form, setForm] = useState<T>(empty);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [copying, setCopying] = useState(false); // 복사 모드(기존 정보 복제 → 새 레코드)
  // 신규 등록이 '이미 아는 회사 안에서' 시작됐는가(회사 줄의 ＋ · 회사정보 창의 ＋ ·
  // Copy as new). 그렇다면 회사 칸은 고칠 때와 똑같이 감춘다 — 회사는 이미 정해져
  // 있고, 여기서 고치면 그 회사 담당자 전원의 값이 갈린다.
  // 도구줄의 + New 만 빈 문자열로 남아 회사명 칸을 세운다(회사가 아직 없어서다).
  const [newCompany, setNewCompany] = useState("");
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set()); // 펼쳐 둔 그룹(회사)
  // 다른 명부로 보내려고 고른 회사들(이름). 줄이 아니라 회사를 고른다 — 담당자 한 명만
  // 저쪽 명부로 보내는 것은 뜻이 없어서다.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tbusy, setTbusy] = useState(false);
  const [tmsg, setTmsg] = useState("");
  const [terr, setTerr] = useState(false);
  // 마스터 데이터 입력·수정·삭제 권한(= "settings" 모듈). admin 은 항상 true.
  const canCreate = can("settings", "create");
  const canEdit = can("settings", "edit");
  const canDelete = can("settings", "delete");
  // 표 갈래(title)가 바뀌면 걸어 둔 필터를 지운다 — 앞 갈래에서 고른 값이 새 목록에
  // 없으면 표가 통째로 빈 것처럼 보인다.
  const head = useHeadMenu<T>(headCols ?? [], title);
  const headByKey = new Map((headCols ?? []).map((c) => [c.key, c]));

  function refresh() {
    load().then(setRows).catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
  }

  useEffect(refresh, [reloadKey]);

  // 통합 검색에서 고른 줄 — 목록이 처음 들어왔을 때 한 번만 연다.
  const openRowDone = useRef(false);
  useEffect(() => {
    if (openRowDone.current || !openRowId || !rows.length) return;
    openRowDone.current = true;
    const hit = rows.find((r) => (r as { id?: number }).id === openRowId);
    if (hit) openEdit(hit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, openRowId]);

  // 새로 불려 온 목록을 열려 있는 회사 창에 건넨다(group.onRowsSync 주석 참고).
  // 자리표를 만드는 데 필요한 값은 이 아래 render 에서 채워진다 — 효과는 그 뒤에
  // 돌기 때문에, 창이 받는 것은 언제나 방금 그린 목록이다.
  const liveRef = useRef<{ groups: T[][]; keys: string[] }>({ groups: [], keys: [] });
  useEffect(() => {
    const hand = group?.onRowsSync;
    if (!hand) return;
    // 첫 렌더(아직 불러오기 전의 빈 목록)에는 건네지 않는다 — 받는 쪽이 ?company= 딥링크를
    // 이 첫 호출에서 한 번 쓰고 지우므로, 빈 목록에 대고 찾다 놓치면 진짜 목록이 왔을 때는
    // 이미 열 회사가 없다(Agency 배지·Network 에서 건너와도 창이 안 뜨던 까닭).
    if (!rows.length) return;
    hand((name) => {
      // 찾는 열쇠는 묶음 열쇠(group.by)다 — 이 표들은 그것이 곧 회사 이름이고,
      // 무엇보다 T 가 name 을 가졌다고 이 자리에서는 말할 수 없다.
      const key = (name || "").trim().toLowerCase();
      const at = liveRef.current.keys.findIndex((k) => (k || "").trim().toLowerCase() === key);
      if (at < 0) return null;   // 걸러져 안 보이거나 지워진 회사 — 든 사진을 그냥 둔다
      return {
        groups: liveRef.current.groups,
        index: at,
        addNew: () => openNewIn(liveRef.current.groups[at]),
        saveRow,
        createRow,
        removeRow,
      };
    });
    // 목록이 새로 불려 왔을 때만 — group 객체는 렌더마다 새로 만들어져 여기 걸면 맴돈다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // 지금 열린 신규 등록 창이 우하단 통합 등록에서 열렸는가 — 저장·취소를 그쪽에 알린다.
  const [flowOpen, setFlowOpen] = useState(false);
  useEffect(() => {
    if (!newFlow?.token) return;
    setForm({ ...empty, ...(newFlow.seed as Partial<T>), id: 0 } as T);
    setErr("");
    setCopying(false);
    setNewCompany("");
    setEditId(NEW_ID);
    setFlowOpen(true);
    // 요청(token)이 바뀔 때만 — seed 객체는 렌더마다 새로 만들어진다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newFlow?.token]);

  function openNew() {
    setForm(empty);
    setErr("");
    setCopying(false);
    setNewCompany("");
    setEditId(NEW_ID);
  }
  // 그룹(회사) 헤더의 "+ 담당자" — 회사 공통정보가 채워진 상태로 신규 등록 폼을 연다.
  // 저장 후 목록이 새로 그려져도 그 회사는 펼친 채로 둔다(추가된 담당자가 바로 보이게).
  function openNewIn(rows: T[]) {
    if (group) setOpenKeys((prev) => new Set(prev).add(group.by(rows[0])));
    setForm(group?.newRow?.(rows) ?? empty);
    setErr("");
    setCopying(false);
    setNewCompany(group ? group.by(rows[0]) : "");
    setEditId(NEW_ID);
  }
  function openEdit(row: T) {
    setForm(row);
    setErr("");
    setCopying(false);
    setNewCompany("");
    setEditId(row.id);
  }
  // 현재 편집 중인 항목의 정보를 그대로 둔 채 '신규 등록'으로 전환한다(저장 시 새 레코드 생성).
  function copyAsNew() {
    setForm({ ...form, id: 0 });
    setErr("");
    setCopying(true);
    // 복사는 "회사는 그대로, 사람만 새로" 다 — 회사 칸을 다시 세울 이유가 없다.
    setNewCompany(String(form[requiredKeys[0]] ?? ""));
    setEditId(NEW_ID);
  }
  function close() {
    setForm(empty);
    setErr("");
    setCopying(false);
    setNewCompany("");
    setEditId(null);
    setFlowOpen(false);
  }
  // 사용자가 창을 닫음 — 통합 등록 중이었다면 남은 명부도 함께 접는다.
  function cancel() {
    const wasFlow = flowOpen;
    close();
    if (wasFlow) newFlow?.onCancel();
  }

  async function save() {
    setErr("");
    try {
      const body = stripId(form);
      if (editId && editId > 0) await update(editId, body);
      else await create(body);
      const wasFlow = flowOpen;
      close();
      refresh();
      onSaved?.();
      if (wasFlow) newFlow?.onCreated(body as Record<string, unknown>);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    }
  }

  /** 한 건을 새로 만든다(회사 정보 창의 담당자 줄 추가가 쓴다). 만든 id 를 함께
   *  돌려주는 이유: 창이 든 명단은 열 때 찍은 사진이라, 새 줄을 거기 얹으려면
   *  그 줄이 무엇인지 알아야 한다. */
  async function createRow(row: T): Promise<{ error: string; id: number }> {
    try {
      const res = (await create(stripId(row))) as { id?: number } | undefined;
      refresh();
      onSaved?.();
      return { error: "", id: Number(res?.id) || 0 };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Save failed", id: 0 };
    }
  }

  /** 한 건을 통째로 저장한다(회사 정보 창의 담당자 줄 편집이 쓴다).
   *  실패 사유를 글로 돌려준다(빈 문자열=성공) — 표 안에서 고치는 중이라 창을 띄워
   *  알릴 자리가 없다. */
  async function saveRow(row: T): Promise<string> {
    try {
      await update(row.id, stripId(row));
      refresh();
      onSaved?.();
      return "";
    } catch (e) {
      return e instanceof Error ? e.message : "Save failed";
    }
  }

  /** 한 건을 지운다. 묻는 것은 부르는 쪽 몫이다 — 회사 창은 누구를 지우는지 이름을
   *  알고 있어 더 나은 확인 문구를 쓸 수 있다. 실패 사유를 글로 돌려준다(빈 문자열=성공). */
  async function removeRow(row: T): Promise<string> {
    try {
      await remove(row.id);
      refresh();
      onSaved?.();
      return "";
    } catch (e) {
      return e instanceof Error ? e.message : "Delete failed";
    }
  }

  async function delRow() {
    if (!editId || editId < 0 || !confirm("Delete the selected item?")) return;
    setErr("");
    try {
      await remove(editId);
      close();
      refresh();
      onSaved?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    }
  }

  // 필수 칸 — 배열이면 그중 하나만 채워도 된다.
  //
  // 품목이 그렇다. 이 시스템이 품목을 알아보는 키 자체가 '품번이 있으면 P:품번,
  // 없으면 D:품명'이라(services/item_ledger.match_key) 둘 중 하나면 충분하다. 품번을
  // 홀로 필수로 두면, 품번 없이 들어온 줄(현장 작업처럼 살 물건이 없는 항목)은 저장
  // 단추가 영영 꺼진 채로 남는다 — 분류를 고칠 수도, 구분(Type)을 용역으로 바꿔 제
  // 탭으로 보낼 수도 없는 막다른 길이 된다.
  const requiredKeys = (Array.isArray(required) ? required : [required]) as (keyof T)[];
  const requiredValue =
    requiredKeys.map((k) => String(form[k] ?? "").trim()).find(Boolean) ?? "";
  // 저장이 막혔을 때 무엇을 적어야 하는지 — 별표만으로는 '둘 중 하나'가 안 읽힌다.
  const requiredLabels = requiredKeys.map(
    (k) => (fields.find(([f]) => f === k)?.[1] ?? String(k)).replace(/\s*\*$/, "")
  );
  const ql = q.trim().toLowerCase();
  const scoped = scope ? rows.filter(scope.test) : rows;
  const searched = ql
    ? scoped.filter((r) =>
        searchText
          ? searchText(r).toLowerCase().includes(ql)
          : columns.some(([key]) => String(r[key] ?? "").toLowerCase().includes(ql))
      )
    : scoped;
  // 머리 칸 정렬·필터는 검색으로 좁힌 목록을 다시 자른다(검색 → 열 필터 → 정렬 순).
  const filtered = head.apply(searched);
  const isEdit = !!editId && editId > 0;
  // 회사가 이미 정해져 있으면(고치는 중이거나, 아는 회사 안에서 새로 만드는 중이거나)
  // 회사 단위 칸은 폼에서 뺀다. 회사 이름은 창 제목이 든다.
  const hideCompany = !!companyFields?.length && (isEdit || !!newCompany);
  const shownFields = hideCompany
    ? fields.filter(([k]) => !companyFields!.includes(k))
    : fields;

  // 같은 키(회사)끼리 묶기 — 원래 정렬 순서를 유지한다.
  const groups: { key: string; rows: T[] }[] = [];
  if (group) {
    for (const r of filtered) {
      const k = group.by(r);
      const hit = groups.find((g) => g.key === k);
      if (hit) hit.rows.push(r);
      else groups.push({ key: k, rows: [r] });
    }
  }
  // 회사 목록을 순서 그대로 — 2열로 잘라 그려도 '다음 회사'는 자른 조각이 아니라
  // 전체 순서를 따라야 한다(회사 정보 창의 좌우 이동).
  const groupRows = groups.map((g) => g.rows);
  liveRef.current = { groups: groupRows, keys: groups.map((g) => g.key) };
  const groupIndex = new Map(groups.map((g, i) => [g.key, i]));
  // 담당자 줄을 아예 안 세우는 표(거래선·고객) — 회사 줄 하나가 곧 그 회사다.
  const flatGroups = !!group?.flat;
  // 줄 끝의 손잡이 칸. 담당자 줄을 펼치지 않고 손잡이도 없는 표에서는 빈 칸만 남으므로
  // 아예 세우지 않는다 — 표 오른쪽에 쓰지 않는 폭이 늘 붙어 있게 된다.
  const showActCol = !flatGroups || !!group?.actions;
  // 검색 중에는 매칭된 담당자가 보여야 하므로 전부 펼친다.
  const expandAll = !!ql && !flatGroups;
  const isOpen = (key: string) => expandAll || openKeys.has(key);
  const allOpen = groups.length > 0 && groups.every((g) => openKeys.has(g.key));
  function toggleGroup(key: string) {
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // 지금 화면에 서 있는 회사들 — 전체선택과 '몇 개 골랐나'가 보는 목록이다.
  // 묶음이 있는 표는 회사 줄이 곧 회사이고, 아닌 표(메이커)는 줄 하나가 회사다.
  // 줄 하나를 고르는 열쇠 — 거래선 명부는 회사 이름, 그 밖의 표(bulk)는 제가 정한 값.
  const selKey: ((row: T) => string) | null = transfer ? transfer.nameOf : bulk ? bulk.keyOf : null;
  const pickKeys = !selKey
    ? []
    : group
    ? groups.map((g) => g.key)
    : Array.from(new Set(filtered.map((r) => selKey(r)).filter(Boolean)));
  const allPicked = pickKeys.length > 0 && pickKeys.every((k) => picked.has(k));
  const printPicked: T[] = selKey && !group && picked.size
    ? [...filtered, ...rows.filter((r) => !filtered.includes(r))]
        .filter((r) => picked.has(selKey(r)))
    : [];
  const somePicked = pickKeys.some((k) => picked.has(k));

  function togglePick(key: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setTmsg("");
  }
  function togglePickAll() {
    // 화면에 보이는 것만 다룬다 — 검색·필터로 좁혀 놓고 전체선택을 눌렀는데 안 보이는
    // 회사까지 딸려 가면, 무엇을 보냈는지 화면으로는 알 수 없게 된다.
    setPicked(allPicked ? new Set() : new Set(pickKeys));
    setTmsg("");
  }

  /** 고른 회사를 저쪽 명부로 — copy 는 원본을 두고, move 는 원본을 지운다. */
  async function runTransfer(mode: "copy" | "move", target: PartnerImportKind) {
    if (!transfer || picked.size === 0) return;
    const names = [...picked];
    const label = PARTNER_KIND_LABEL[target];
    const what = `${names.length} ${names.length === 1 ? "company" : "companies"}`;
    if (mode === "move" &&
        !confirm(`Move ${what} to ${label}?

They will be removed from ${title}. ` +
                 `A company with deal history cannot be removed — it will be left where it is.`)) {
      return;
    }
    setTbusy(true);
    setTmsg("");
    setTerr(false);
    try {
      const r = await transferPartners({ source: transfer.kind, target, names, mode });
      const said: string[] = [];
      if (r.done.length) {
        said.push(`${r.done.length} ${mode === "move" ? "moved" : "copied"} to ${label}` +
                  (r.created ? ` (${r.created} record${r.created === 1 ? "" : "s"})` : ""));
      }
      // 건너뛴 회사는 이름과 까닭을 그대로 밝힌다 — 숫자만 말하면 어느 회사가 왜
      // 남았는지 알 길이 없어 명부를 눈으로 뒤져야 한다.
      if (r.skipped.length) {
        said.push(`skipped ${r.skipped.map((x) => `${x.name} — ${x.reason}`).join("; ")}`);
      }
      setTmsg(said.join(" · ") || "Nothing to do.");
      setTerr(r.done.length === 0);
      setPicked(new Set());
      refresh();
      onSaved?.();
      transfer.onDone?.();
    } catch (e) {
      setTmsg(e instanceof Error ? e.message : "Transfer failed");
      setTerr(true);
    } finally {
      setTbusy(false);
    }
  }

  /** 고른 회사를 명부에서 지운다 — 그 회사의 담당자가 모두 함께 간다.
   *
   *  옮기기와 같은 자리에 두는 까닭: 고르는 단위가 같다. 같은 회사가 두 번 들어왔거나
   *  더는 거래하지 않는 곳을 빼는 일은 명부를 고르고 나서 가장 자주 하는 일인데,
   *  지금까지는 회사 창을 열어 담당자를 한 명씩 지우는 길밖에 없었다. */
  async function runDelete() {
    if (!transfer || picked.size === 0) return;
    const names = [...picked];
    const what = `${names.length} ${names.length === 1 ? "company" : "companies"}`;
    // 이 손짓은 되돌릴 수 없다 — 무엇을 지우는지 이름으로 보여 주고 묻는다.
    const listed = names.slice(0, 10).join(", ")
      + (names.length > 10 ? `, and ${names.length - 10} more` : "");
    if (!confirm(
      `Delete ${what} from ${title}?

${listed}

Every contact of ${names.length === 1 ? "this company" : "these companies"} is removed. A company with deal history cannot be deleted — it will be left as it is. This cannot be undone.`
    )) {
      return;
    }
    setTbusy(true);
    setTmsg("");
    setTerr(false);
    try {
      const r = await deletePartners({ kind: transfer.kind, names });
      const said: string[] = [];
      if (r.done.length) {
        said.push(`${r.done.length} deleted` +
                  (r.removed ? ` (${r.removed} record${r.removed === 1 ? "" : "s"})` : ""));
      }
      // 건너뛴 회사는 이름과 까닭을 그대로 밝힌다(옮기기와 같은 규약).
      if (r.skipped.length) {
        said.push(`skipped ${r.skipped.map((x) => `${x.name} — ${x.reason}`).join("; ")}`);
      }
      setTmsg(said.join(" · ") || "Nothing to do.");
      setTerr(r.done.length === 0);
      setPicked(new Set());
      refresh();
      onSaved?.();
      transfer.onDone?.();
    } catch (e) {
      setTmsg(e instanceof Error ? e.message : "Delete failed");
      setTerr(true);
    } finally {
      setTbusy(false);
    }
  }

  // 2열 배치 — 그룹을 위에서부터 채워 좌우 높이가 비슷해지게 자른다(신문 단 조판).
  // 펼친 그룹은 담당자 행만큼 높아지므로 그만큼 무게를 더 준다.
  const columnPair = (() => {
    if (!twoCol || !group || groups.length < 4) return null;
    const weight = (g: { key: string; rows: T[] }) =>
      isOpen(g.key) ? 1 + g.rows.length : 1;
    const half = groups.reduce((s, g) => s + weight(g), 0) / 2;
    const left: typeof groups = [];
    const right: typeof groups = [];
    let acc = 0;
    for (const g of groups) {
      if (acc < half) {
        left.push(g);
        acc += weight(g);
      } else right.push(g);
    }
    return right.length ? [left, right] : null;
  })();

  // 묶지 않는 목록(선박·품목처럼 한 줄이 한 건)의 2열 배치. 줄 높이가 고르므로 그냥
  // 반으로 자르면 좌우가 맞는다. 짧은 목록은 자르지 않는다 — 두 동강 난 표가 한 표보다
  // 읽기 나쁘고, 애초에 남는 빈칸도 없다.
  const rowPair = (() => {
    if (!twoCol || group || filtered.length < 8) return null;
    const half = Math.ceil(filtered.length / 2);
    return [filtered.slice(0, half), filtered.slice(half)];
  })();

  // 표 하나. list=null 이면 그룹 없이 행을 그대로 그리고(only 를 주면 그중 일부만 —
  // 2열로 자른 한쪽), 아니면 넘겨받은 그룹만 그린다.
  function table(list: { key: string; rows: T[] }[] | null, only?: T[]) {
    return (
      <table className={`mini wide ms-table${selKey ? " ms-table--sel" : ""}${tableClass ? ` ${tableClass}` : ""}`}>
        <thead>
          <tr>
            {selKey ? (
              <th className="ms-selcol">
                <label className="row-check-hit">
                  <input
                    type="checkbox"
                    className="row-check"
                    aria-label="Select all companies"
                    checked={allPicked}
                    ref={(el) => { if (el) el.indeterminate = !allPicked && somePicked; }}
                    onChange={togglePickAll}
                  />
                </label>
              </th>
            ) : null}
            {columns.map(([key, label, , cls]) => {
              const hc = headByKey.get(String(key));
              // 메뉴가 달린 칸은 누르면 정렬·값 고르기가 열린다(HeadTh). 나머지는 그대로.
              return hc ? (
                <HeadTh
                  key={label}
                  menu={head}
                  col={hc.key}
                  className={cls}
                  numeric={(cls || "").includes("ms-num")}
                >
                  {label}
                </HeadTh>
              ) : (
                <th key={label} className={cls}>{label}</th>
              );
            })}
            {showActCol ? <th className="ms-actcol"></th> : null}
          </tr>
        </thead>
        <tbody>
          {!list
            ? (only ?? filtered).map((row) => dataRow(row))
            : // 담당자가 1명이어도 똑같이 회사 행으로 묶는다(줄마다 모양이 달라지지 않게).
              list.map((g) => {
                const nav: CompanyNavCtx<T> = {
                  groups: groupRows,
                  index: groupIndex.get(g.key) ?? 0,
                  addNew: () => openNewIn(g.rows),
                  saveRow,
                  createRow,
                  removeRow,
                };
                // 펼칠 것이 없는 표에서는 줄을 누르면 회사 정보 창이 열린다. 손잡이를
                // 줄 끝에 따로 두지 않는 이유: 회사 줄에서 할 수 있는 일이 그것 하나뿐인데,
                // 줄 전체가 그 일을 하면 겨냥할 것이 없다(고객·거래선 목록의 회사 줄).
                const click = flatGroups
                  ? group?.onRowClick && (() => group.onRowClick!(g.rows, nav))
                  : () => toggleGroup(g.key);
                return (
                <Fragment key={g.key}>
                  <tr
                    className={`ms-group${flatGroups ? " ms-group--flat" : ""}${click ? "" : " ms-group--still"}${picked.has(g.key) ? " ms-picked" : ""}`}
                    onClick={click}
                  >
                    {transfer ? (
                      <td className="ms-selcol" onClick={(e) => e.stopPropagation()}>
                        <label className="row-check-hit">
                          <input
                            type="checkbox"
                            className="row-check"
                            aria-label={`Select ${g.key}`}
                            checked={picked.has(g.key)}
                            onChange={() => togglePick(g.key)}
                          />
                        </label>
                      </td>
                    ) : null}
                    {/* 그룹(회사) 행도 데이터 행과 같은 칸 클래스를 쓴다 — 폭 규칙이
                        한 칸에만 걸리면 열이 들쭉날쭉해진다. */}
                    {group?.cells(g.rows, isOpen(g.key)).map((node, i) => (
                      <td key={i} className={columns[i]?.[3]}>{node}</td>
                    ))}
                    {showActCol ? (
                      <td className="ms-actcol" onClick={(e) => e.stopPropagation()}>
                        {group?.actions?.(g.rows, () => openNewIn(g.rows), nav)}
                      </td>
                    ) : null}
                  </tr>
                  {!flatGroups && isOpen(g.key) ? g.rows.map((row) => dataRow(row, true)) : null}
                </Fragment>
                );
              })}
        </tbody>
      </table>
    );
  }

  // 데이터 행 1건. sub=true 면 그룹에 속한 하위(담당자) 행 — 첫 칸은 비워 회사명 반복을 없앤다.
  function dataRow(row: T, sub = false) {
    const open = !!rowDetail && openRows.has(row.id);
    const span = columns.length + (selKey ? 1 : 0) + (showActCol ? 1 : 0);
    return (
      <Fragment key={row.id}>
      <tr
        className={`${sub ? "ms-sub" : ""}${row.id === editId ? " sel" : ""}${
          selKey && !group && picked.has(selKey(row)) ? " ms-picked" : ""
        }${rowDetail ? " ms-xrow" : ""}${open ? " ms-xopen" : ""}`}
        onClick={() =>
          rowDetail
            ? toggleRow(row.id)
            : onRowOpen ? onRowOpen(row, () => openEdit(row)) : openEdit(row)}
      >
        {selKey ? (
          <td className="ms-selcol" onClick={(e) => e.stopPropagation()}>
            {/* 묶음이 있는 표에서 이 줄은 담당자다 — 고르는 것은 회사(위 줄)라 여기는
                자리만 지킨다. 묶음이 없는 표(메이커)는 줄 하나가 곧 회사다. */}
            {group ? null : (
              <label className="row-check-hit">
                <input
                  type="checkbox"
                  className="row-check"
                  aria-label={`Select ${selKey(row)}`}
                  checked={picked.has(selKey(row))}
                  onChange={() => togglePick(selKey(row))}
                />
              </label>
            )}
          </td>
        ) : null}
        {columns.map(([key, , renderCell, cls], i) => (
          <td key={String(key)} className={cls}>
            {rowDetail && i === 0 ? (
              <span className="ms-xchev" aria-hidden>{open ? "▾" : "▸"}</span>
            ) : null}
            {sub && i === 0
              ? group?.subFirst?.(row) ?? null
              : renderCell
              ? renderCell(row)
              : String(row[key] ?? "") || "—"}
          </td>
        ))}
        {showActCol ? (
          <td
            className="ms-actcol"
            onClick={(e) => {
              e.stopPropagation();
              openEdit(row);
            }}
          >
            <span className="ms-edit-btn" title="Edit">
              ✎
            </span>
          </td>
        ) : null}
      </tr>
      {open ? (
        <tr className="ms-xdetail">
          <td colSpan={span}>{rowDetail!(row)}</td>
        </tr>
      ) : null}
      </Fragment>
    );
  }

  // 회사 칸을 감춘 표에서 고치는 대상은 회사가 아니라 그 회사의 담당자다 — 제목이
  // 회사 이름만 말하면 창을 잘못 연 것처럼 읽힌다.
  const editorTitle = isEdit
    ? `✎ Edit ${hideCompany ? "contact — " : ""}${requiredValue || "item"}`
    : copying
    ? `📋 Copy as new${requiredValue ? ` — ${requiredValue}` : ""}`
    : hideCompany
    ? `＋ New contact — ${requiredValue}`
    : "+ New";
  // 회사째 새로 등록하는 창(회사 칸 + 사람 칸이 함께 선다)은 PC 에서 가로로 넓게 편다 —
  // 왼쪽 Company · 오른쪽 Contact 두 판으로 나눠, 세로로 굴리지 않고 한 화면에 다 든다.
  // 좁은 화면(≤1100px)에서는 CSS 가 이 판들을 풀어 예전처럼 한 줄로 쌓는다.
  const wideForm = !!companyFields?.length && !hideCompany;
  const renderOne = ([key, label]: [keyof T, string]) => {
    const custom = renderField?.({ key, label, form, setForm, rows });
    if (custom) return custom;
    return (
      <TextField
        label={label}
        type={numeric.includes(key) ? "number" : "text"}
        value={String(form[key] ?? "")}
        onChange={(v) => setForm({ ...form, [key]: numeric.includes(key) ? Number(v) : v })}
      />
    );
  };
  const wrapOne = (f: [keyof T, string]) => (
    <div key={String(f[0])} className={`msf msf-${String(f[0])}`}>{renderOne(f)}</div>
  );
  const editor = editId !== null ? (
    <Modal
      title={flowOpen && newFlow?.title ? newFlow.title : editorTitle}
      onClose={cancel}
      form
      maxWidth={wideForm ? 1320 : undefined}
    >
      {flowOpen && newFlow?.banner ? <div className="pn-flow-banner">{newFlow.banner}</div> : null}
      {copying && copyHint ? <div className="ms-copy-hint">{copyHint}</div> : null}
      {wideForm ? (
        <div className="msw">
          <section className="msw-co">
            <div className="msw-h">Company</div>
            <div className="form-grid msw-grid">
              {shownFields.filter(([k]) => companyFields!.includes(k)).map(wrapOne)}
            </div>
          </section>
          <section className="msw-person">
            <div className="msw-h">Contact</div>
            {topForm?.(form, setForm, rows)}
            <div className="form-grid msw-pgrid">
              {shownFields.filter(([k]) => !companyFields!.includes(k)).map(wrapOne)}
              {extraForm?.(form, setForm, { isEdit })}
            </div>
          </section>
        </div>
      ) : (
        <>
          {topForm?.(form, setForm, rows)}
          {hideCompany ? (
            // 회사 이름은 창 제목이 들었다 — 여기서는 무엇이 이 창에 없는지와 어디서
            // 고치는지만 밝힌다. 없는 칸을 찾아 헤매지 않게.
            <div className="ms-of-company">
              Address, website, terms, logo and the rest of the company details belong to the
              company — edit them in 🏢 Company info.
            </div>
          ) : null}
          <div className="form-grid">
            {shownFields.map((f) => <Fragment key={String(f[0])}>{renderOne(f)}</Fragment>)}
            {extraForm?.(form, setForm, { isEdit })}
          </div>
        </>
      )}
      <div className="form-actions">
        {(isEdit ? canEdit : canCreate) ? (
          <button className="btn primary" disabled={!requiredValue} onClick={save}>
            {isEdit ? "Save" : "Add"}
          </button>
        ) : null}
        {(isEdit ? canEdit : canCreate) && !requiredValue ? (
          <span className="hint-inline">
            Enter {requiredLabels.join(" or ")} to save.
          </span>
        ) : null}
        {isEdit && allowCopy && canCreate ? (
          <button className="btn" onClick={copyAsNew} title="Copy this info into a new record">
            📋 Copy as new
          </button>
        ) : null}
        <button className="btn" onClick={cancel}>
          Cancel
        </button>
        {isEdit && canDelete ? (
          <button className="btn danger" onClick={delRow}>
            Delete
          </button>
        ) : null}
        {isEdit && !canEdit ? (
          <span className="hint-inline">View only — your role cannot edit master data.</span>
        ) : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </Modal>
  ) : null;

  return (
    <div className="panel">
      <div className="ms-toolbar">
        <h3 className="form-title">{title}</h3>
        {group ? (
          <span className="ms-count">{group.summary?.(groups.length, filtered.length)}</span>
        ) : countText ? (
          <span className="ms-count">{countText(filtered.length, scoped.length)}</span>
        ) : null}
        {toolbarExtra}
        {hideSearch ? <span className="ms-search-gap" /> : (
          <input
            className="ms-search"
            placeholder="🔍 Search…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        )}
        {group && !group.flat && groups.length > 0 ? (
          <button
            className="btn"
            onClick={() => setOpenKeys(allOpen ? new Set() : new Set(groups.map((g) => g.key)))}
            title={allOpen ? "Collapse all" : "Expand all"}
          >
            {allOpen ? "⊟ Collapse" : "⊞ Expand"}
          </button>
        ) : null}
        {importKind && canCreate && canEdit ? (
          <PartnerImportButton
            kind={importKind}
            onDone={() => { refresh(); onSaved?.(); }}
          />
        ) : null}
        {printCols ? (
          <PrintListButton
            // 고른 줄이 있으면 그 줄만 싣는다(품목표: 골라 둔 품목끼리 값을 나란히 견주기).
            // 고른 것은 대분류 칩·검색을 바꿔도 남으므로, 지금 보이는 순서로 먼저 싣고
            // 화면 밖으로 걸러진 것은 그 뒤에 붙인다.
            label={printPicked.length ? `🖨 Print ${printPicked.length}` : undefined}
            build={() =>
              printPicked.length
                ? printBook(title, printCols, printPicked, `${printPicked.length} selected`)
                : printBook(title, printCols, filtered, group?.summary?.(groups.length, filtered.length))
            }
          />
        ) : null}
        {canCreate && !newFlow ? (
          <button className="btn primary" onClick={openNew} disabled={editId === NEW_ID}>
            + New
          </button>
        ) : null}
      </div>

      {scope?.render(rows)}

      {editor}

      {/* 고른 회사를 다른 명부로 — 고른 것이 있을 때만(또는 방금 보낸 결과를 알릴 때만)
          선다. 복사는 원본을 두고 저쪽에도 세우고, 이동은 저쪽에 세운 뒤 이쪽에서 뺀다. */}
      {transfer && (picked.size > 0 || tmsg) ? (
        <div className="ms-pick-bar">
          {picked.size > 0 ? (
            <>
              <span className="ms-pick-count">{picked.size} selected</span>
              {PARTNER_KINDS.filter((k) => k !== transfer.kind).map((k) => (
                <Fragment key={k}>
                  {canCreate ? (
                    <button
                      className="btn sm"
                      disabled={tbusy}
                      title={`Add them to ${PARTNER_KIND_LABEL[k]} and keep them here too`}
                      onClick={() => runTransfer("copy", k)}
                    >
                      📋 Copy to {PARTNER_KIND_LABEL[k]}
                    </button>
                  ) : null}
                  {canCreate && canDelete ? (
                    <button
                      className="btn sm"
                      disabled={tbusy}
                      title={`Add them to ${PARTNER_KIND_LABEL[k]} and remove them from ${title}`}
                      onClick={() => runTransfer("move", k)}
                    >
                      → Move to {PARTNER_KIND_LABEL[k]}
                    </button>
                  ) : null}
                </Fragment>
              ))}
              {/* 지우기는 오른쪽 끝, Clear 바로 앞에 둔다 — 옮기기 단추들과 나란히
                  두면 손이 미끄러진다. 색도 따로 준다(되돌릴 수 없는 손짓). */}
              {canDelete ? (
                <button
                  className="btn sm ms-pick-del"
                  disabled={tbusy}
                  title={`Remove them from ${title} — every contact of the selected companies`}
                  onClick={runDelete}
                >
                  🗑 Delete
                </button>
              ) : null}
              <button
                className="btn sm"
                disabled={tbusy}
                onClick={() => { setPicked(new Set()); setTmsg(""); }}
              >
                Clear
              </button>
            </>
          ) : null}
          {tmsg ? <span className={terr ? "action-err" : "action-ok"}>{tmsg}</span> : null}
        </div>
      ) : null}

      {/* bulk 표의 선택 막대 — 무엇을 할지는 표가 정한다(품목표: Parts↔Service 옮기기). */}
      {bulk && !transfer && (picked.size > 0 || tmsg) ? (
        <div className="ms-pick-bar">
          {picked.size > 0 ? (
            <>
              <span className="ms-pick-count">{picked.size} selected</span>
              {bulk.actions([...picked], (msg, isErr) => {
                setPicked(new Set());
                setTmsg(msg || "");
                setTerr(!!isErr);
                refresh();
                onSaved?.();
              })}
              <button
                className="btn sm"
                onClick={() => { setPicked(new Set()); setTmsg(""); }}
              >
                Clear
              </button>
            </>
          ) : null}
          {tmsg ? <span className={terr ? "action-err" : "action-ok"}>{tmsg}</span> : null}
        </div>
      ) : null}

      {/* 머리 칸에 필터가 걸렸을 때만 나오는 줄 — 몇 줄이 남았는지와 한 번에 되돌리기.
          안 걸었으면 자리도 차지하지 않는다. */}
      {head.filtersActive ? (
        <div className="ms-filter-bar">
          <span className="pl-search-count">{filtered.length} / {searched.length}</span>
          <button type="button" className="pl-filter-reset" onClick={head.resetFilters}>
            Reset column filters
          </button>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="state">
          {head.filtersActive ? "No rows match the column filters."
            : ql ? "No search results." : "No items registered."}
        </div>
      ) : columnPair ? (
        // 넓은 화면에서 표가 옆으로 늘어져 빈칸만 커지는 걸 막으려고 좌우 2열로 나눈다.
        <div className="ms-2col">
          {columnPair.map((part, i) => (
            <div key={i} className="table-wrap">
              {table(part)}
            </div>
          ))}
        </div>
      ) : rowPair ? (
        // 같은 이유의 2열 — 이쪽은 묶음이 없어 행을 반씩 나눠 놓는다. 칸이 많은 표는
        // 반으로 갈리면 더 일찍 좁아지므로 한 줄로 되돌리는 폭을 넉넉히 잡는다.
        <div className={`ms-2col${columns.length >= 4 ? " ms-2col--wide" : ""}`}>
          {rowPair.map((part, i) => (
            <div key={i} className="table-wrap">
              {table(null, part)}
            </div>
          ))}
        </div>
      ) : (
        <div className={`table-wrap${scrollBody ? " ms-scroll" : ""}`}>
          {table(group ? groups : null)}
        </div>
      )}
      {/* 열린 열 메뉴는 표 바깥에 띄운다(표 안에 두면 칸 폭에 갇힌다). */}
      {head.renderMenu()}
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  type = "text",
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  /** 브라우저·비밀번호 관리자에게 이 칸이 무엇인지 밝힌다(비밀번호 칸에서 특히 중요). */
  autoComplete?: string;
}) {
  return (
    <label className="form-field">
      <span>{label}</span>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} />
    </label>
  );
}

function stripId<T extends { id: number }>(row: T): Omit<T, "id"> {
  const { id: _id, ...rest } = row;
  return rest;
}

// ── 이메일 템플릿 편집 탭 (담당자별 초안) ──────────────────────────────────────
// 이메일 종류(doc_type)별 안내 문구. 종류 목록 자체는 서버(EMAIL_DOC_TYPES)가 준다.
const EMAIL_DOC_HINT: Record<string, string> = {
  vendor_rfq:
    "Vendor RFQ 발송 초안(제목·본문)의 기본값입니다. 발송 화면에서는 언제든 다시 편집할 수 있습니다.",
  marketing_intro:
    "Marketing → Compose Email 의 기본값입니다. 수신자 이름은 {{contact}} 자리에 자동으로 채워집니다.",
};

// 서명은 제목·본문 템플릿이 아니라 구조화 필드라서, 종류 탭에 끼워 넣되 편집기는 따로 둔다.
const SIG_TAB = "__signature";

// 여러 줄 칸(이메일·주소 등)은 화면에선 줄바꿈 문자열, 서버로는 배열로 오간다.
type SigForm = Omit<SignatureFields, "emails" | "address" | "tagline" | "services"> & {
  emails: string;
  address: string;
  tagline: string;
  services: string;
};
const toForm = (f: SignatureFields): SigForm => ({
  ...f,
  emails: (f.emails ?? []).join("\n"),
  address: (f.address ?? []).join("\n"),
  tagline: (f.tagline ?? []).join("\n"),
  services: (f.services ?? []).join("\n"),
});
const toFields = (f: SigForm): SignatureFields => {
  const lines = (v: string) =>
    v.split("\n").map((x) => x.trim()).filter(Boolean);
  return {
    ...f,
    emails: lines(f.emails),
    address: lines(f.address),
    tagline: lines(f.tagline),
    services: lines(f.services),
  };
};

// 담당자 서명 편집기 — 칸을 채우면 회사 표준 디자인의 표 서명이 만들어진다.
// 로고까지 전부 텍스트라 수신자가 이미지를 차단해도 연락처가 그대로 보인다.
function SignatureEditor() {
  const [lang, setLang] = useState<"en" | "ko">("en");
  const [form, setForm] = useState<SigForm | null>(null);
  const [saved, setSaved] = useState(false);   // 이 언어에 저장해 둔 표 서명이 있는지
  const [html, setHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);
  // 서명은 담당자별로 저장된다. 관리자는 여기서 담당자를 골라 그 사람 서명을 만들어 둘
  // 수 있고(그 사람이 아직 로그인해 본 적 없어도 발송 화면에서 불러 쓸 수 있다),
  // 그 외 사용자는 본인 것만 편집한다.
  const admin = isAdmin();
  const me = getUser();
  const [users, setUsers] = useState<SettingsUser[]>([]);
  const [pic, setPic] = useState<number>(me?.id ?? 0);

  useEffect(() => {
    if (!admin) return;
    fetchSettingsUsers()
      .then((rows) => setUsers(rows.filter((u) => u.is_active)))
      .catch(() => {
        /* 목록을 못 받으면 본인 서명만 편집한다 — 선택기만 빠진다. */
      });
  }, [admin]);

  const load = useCallback(() => {
    setForm(null);
    fetchEmailSignature(lang, pic || null)
      .then((d) => {
        setForm(toForm(d.fields));
        setSaved(d.has_fields);
        setMsg(null);
        setErr(null);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
  }, [lang, pic]);
  useEffect(() => load(), [load]);

  // 실시간 미리보기 — 발송에 쓰이는 렌더러를 그대로 태운다(화면 = 수신자가 볼 모습).
  useEffect(() => {
    if (!form) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const r = await previewEmailSignature(lang, toFields(form));
        if (n === seq.current) setHtml(r.html);
      } catch {
        /* 편집 중 일시적 실패는 무시 */
      }
    }, 300);
    return () => clearTimeout(t);
  }, [form, lang]);

  function set<K extends keyof SigForm>(key: K, value: SigForm[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
  }

  async function doSave() {
    if (!form) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await saveEmailSignature(lang, "", toFields(form), pic || null);
      setSaved(true);
      setMsg(
        pic === (me?.id ?? 0)
          ? "Saved — 이후 모든 발송 화면의 기본 서명이 됩니다."
          : "Saved — 발송 화면의 서명 선택에서 이 담당자를 고르면 불러옵니다."
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function doReset() {
    if (!window.confirm("Remove your signature? Sending will fall back to the default."))
      return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await saveEmailSignature(lang, "", null, pic || null);
      setMsg("Removed — 기본 서명으로 돌아갑니다.");
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setBusy(false);
    }
  }

  if (!form) return <div className="state">Loading…</div>;

  return (
    <>
      <div className="hint-inline" style={{ marginBottom: 10 }}>
        견적서·발주서·Vendor RFQ·홍보 메일의 서명입니다. 칸을 채우면 회사 표준 디자인으로
        조립되며, 로고까지 전부 텍스트라 수신자가 이미지를 차단해도 그대로 보입니다.
      </div>

      <div className="email-tpl-toolbar">
        {admin && users.length > 1 ? (
          <label className="sig-pic-pick">
            담당자
            <select value={pic} onChange={(e) => setPic(Number(e.target.value))}>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                  {u.id === (me?.id ?? 0) ? " (me)" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <span className="seg-toggle" role="group" aria-label="Language">
          <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>EN</button>
          <button className={lang === "ko" ? "on" : ""} onClick={() => setLang("ko")}>KO</button>
        </span>
        <span className={`email-tpl-badge ${saved ? "custom" : "default"}`}>
          {saved ? "Customized" : "Using default"}
        </span>
      </div>

      <div className="email-tpl-split">
        {/* 칸이 짧은 것들은 2~3열로 묶고, 여러 줄이 들어가는 것(이메일·주소·태그라인 등)만
            한 줄을 다 쓴다 — 세로로 길게 늘어놓으면 미리보기와 나란히 보기 어렵다. */}
        <div className="email-tpl-editor sig-form">
          <div className="sub-h">담당자</div>
          <div className="sig-grid">
            <label className="form-field sig-c2">
              <span>Name</span>
              <input value={form.name} onChange={(e) => set("name", e.target.value)} />
            </label>
            <label className="form-field sig-c2">
              <span>Title</span>
              <input value={form.title} onChange={(e) => set("title", e.target.value)} />
            </label>
            <label className="form-field sig-c1">
              <span>Phone label</span>
              <input
                value={form.mobile_label}
                onChange={(e) => set("mobile_label", e.target.value)}
                placeholder="Mobile"
              />
            </label>
            <label className="form-field sig-c1">
              <span>Phone</span>
              <input value={form.mobile} onChange={(e) => set("mobile", e.target.value)} />
            </label>
            <label className="form-field sig-c2">
              <span>Website</span>
              <input value={form.website} onChange={(e) => set("website", e.target.value)} />
            </label>
            <label className="form-field sig-c4">
              <span>Email (한 줄에 하나)</span>
              <textarea rows={2} value={form.emails} onChange={(e) => set("emails", e.target.value)} />
            </label>
            <label className="form-field sig-c4">
              <span>Address (한 줄에 하나)</span>
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => set("address", e.target.value)}
              />
            </label>
          </div>

          <div className="sub-h" style={{ marginTop: 14 }}>회사 공통</div>
          <div className="sig-grid">
            <label className="form-field sig-c2">
              <span>Closing</span>
              <input value={form.closing} onChange={(e) => set("closing", e.target.value)} />
            </label>
            <label className="form-field sig-c2">
              <span>Tagline (한 줄에 하나)</span>
              <textarea
                rows={2}
                value={form.tagline}
                onChange={(e) => set("tagline", e.target.value)}
              />
            </label>
            <label className="form-field sig-c2">
              <span>Services (한 줄에 하나)</span>
              <textarea
                rows={2}
                value={form.services}
                onChange={(e) => set("services", e.target.value)}
              />
            </label>
            <label className="form-field sig-c2">
              <span>Disclaimer</span>
              <textarea
                rows={2}
                value={form.disclaimer}
                onChange={(e) => set("disclaimer", e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="email-tpl-preview">
          <div className="sub-h">Preview</div>
          <div className="email-tpl-preview-body" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </div>

      <div className="form-actions">
        <button className="btn primary" onClick={doSave} disabled={busy}>
          {busy ? "Working…" : "Save"}
        </button>
        <button className="btn" onClick={doReset} disabled={busy || !saved}>
          Remove signature
        </button>
        {msg ? <span className="action-ok">{msg}</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </>
  );
}

function EmailTemplatesTab({ initialType }: { initialType?: string }) {
  // 발송 창의 "Edit template ↗" 링크가 ?type= 로 그 종류(또는 서명)를 곧장 연다.
  const [docType, setDocType] = useState(initialType || "vendor_rfq");
  const [data, setData] = useState<EmailTemplatesData | null>(null);
  const [scope, setScope] = useState<"user" | "company">("user");
  const [lang, setLang] = useState<"en" | "ko">("en");
  // 지금 편집 중인 판(빈 문자열 = 기본 판). 같은 종류·언어라도 상대에 따라 할 말이
  // 달라서 여러 판을 두고 골라 쓴다 — 하나만 저장해 두면 보낼 때마다 고쳐 쓰게 된다.
  const [version, setVersion] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [cols, setCols] = useState<string[]>([]);
  const [customized, setCustomized] = useState(false);
  const [preview, setPreview] =
    useState<{ subject: string; body: string; body_html?: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<"subject" | "body">("body");
  const previewSeq = useRef(0);

  function load(type = docType, name = version) {
    if (type === SIG_TAB) return;   // 서명 탭은 자체 편집기가 스스로 불러온다
    fetchEmailTemplates(type, name)
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
  }
  // 종류(RFQ / Company Introduction …)를 바꾸면 그 종류의 템플릿을 다시 불러온다.
  useEffect(() => {
    if (docType === SIG_TAB) return;
    setData(null);
    setVersion("");
    load(docType, "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docType]);

  // 판을 바꾸면 그 판을 다시 불러온다(제목·본문이 판마다 다르다).
  useEffect(() => {
    if (docType === SIG_TAB) return;
    load(docType, version);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // scope/lang/data 변화 시 해당 템플릿(없으면 기본값)을 폼에 채운다.
  useEffect(() => {
    if (!data) return;
    const src = scope === "company" ? data.company[lang] : data.user[lang];
    if (src) {
      setSubject(src.subject_tpl);
      setBody(src.body_tpl);
      setCols(src.options?.item_cols?.length ? src.options.item_cols : data.default_item_cols);
      setCustomized(true);
    } else {
      setSubject(data.defaults[lang].subject_tpl);
      setBody(data.defaults[lang].body_tpl);
      setCols(data.default_item_cols);
      setCustomized(false);
    }
    setMsg(null);
    setErr(null);
  }, [data, scope, lang]);

  // 실시간 미리보기: 제목·본문·컬럼·언어가 바뀌면 디바운스 후 서버 렌더를 갱신한다.
  // (서버가 샘플 데이터로 토큰/{{item_list}}를 치환하므로 클라이언트 렌더와 항상 일치)
  useEffect(() => {
    if (!data) return;
    const seq = ++previewSeq.current;
    setPreviewing(true);
    const t = setTimeout(async () => {
      try {
        const p = await previewEmailTemplate({
          doc_type: data.doc_type,
          lang,
          subject_tpl: subject,
          body_tpl: body,
          options: { item_cols: cols },
        });
        if (seq === previewSeq.current) setPreview(p);
      } catch {
        /* 편집 중 일시적 실패는 조용히 무시 — 다음 입력에서 재시도된다. */
      } finally {
        if (seq === previewSeq.current) setPreviewing(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [data, lang, subject, body, cols]);

  function insertToken(tok: string) {
    const ins = `{{${tok}}}`;
    if (lastFocus.current === "subject" && subjectRef.current) {
      const el = subjectRef.current;
      const a = el.selectionStart ?? subject.length;
      const b = el.selectionEnd ?? subject.length;
      setSubject(subject.slice(0, a) + ins + subject.slice(b));
    } else {
      const el = bodyRef.current;
      const a = el?.selectionStart ?? body.length;
      const b = el?.selectionEnd ?? body.length;
      setBody(body.slice(0, a) + ins + body.slice(b));
    }
  }

  function toggleCol(key: string) {
    if (!data) return;
    const order = data.item_cols.map((c) => c.key);
    setCols((prev) => {
      const next = prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key];
      return order.filter((k) => next.includes(k)); // 카탈로그 순서 유지
    });
  }

  async function doSave() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await saveEmailTemplate({
        scope,
        doc_type: docType,
        lang,
        subject_tpl: subject,
        body_tpl: body,
        options: { item_cols: cols },
        name: scope === "company" ? "" : version,
      });
      setMsg(scope === "company"
        ? "Saved company default"
        : version ? `Saved “${version}”` : "Saved your template");
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }
  async function doReset() {
    if (!window.confirm("Reset to default? Your saved template for this language will be removed."))
      return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await deleteEmailTemplate(scope, docType, lang, scope === "company" ? "" : version);
      setMsg("Reset to default");
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setBusy(false);
    }
  }

  /** 지금 화면에 있는 제목·본문을 새 이름으로 한 벌 더 저장한다.
   *  빈 판을 만들어 두고 다시 적게 하지 않는다 — 대개 쓰던 것을 조금 고쳐 다른 판을
   *  만들기 때문이다(선주용에서 조선소용으로 문단 하나만 바꾸는 식). */
  async function addVersion() {
    const name = window.prompt("New version name (e.g. Shipyard, Owner)", "")?.trim();
    if (!name) return;
    if ((data?.versions?.[lang] ?? []).includes(name)) {
      setErr(`“${name}” already exists`);
      return;
    }
    setBusy(true); setErr(null); setMsg(null);
    try {
      await saveEmailTemplate({
        scope: "user", doc_type: docType, lang,
        subject_tpl: subject, body_tpl: body,
        options: { item_cols: cols }, name,
      });
      setMsg(`Created “${name}”`);
      setVersion(name);          // 만든 판으로 바로 넘어간다
      load(docType, name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Create failed");
    } finally { setBusy(false); }
  }

  async function renameVersion() {
    if (!version) return;
    const name = window.prompt("Rename this version", version)?.trim();
    if (!name || name === version) return;
    if ((data?.versions?.[lang] ?? []).includes(name)) {
      setErr(`“${name}” already exists`);
      return;
    }
    setBusy(true); setErr(null); setMsg(null);
    try {
      await saveEmailTemplate({
        scope: "user", doc_type: docType, lang,
        subject_tpl: subject, body_tpl: body,
        options: { item_cols: cols }, name, rename_from: version,
      });
      setMsg(`Renamed to “${name}”`);
      setVersion(name);
      load(docType, name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Rename failed");
    } finally { setBusy(false); }
  }

  async function deleteVersion() {
    if (!version) return;
    if (!window.confirm(`Delete version “${version}”? The default version stays.`)) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      await deleteEmailTemplate("user", docType, lang, version);
      setMsg(`Deleted “${version}”`);
      setVersion("");
      load(docType, "");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally { setBusy(false); }
  }

  // 종류 탭은 로딩 중에도 그대로 둔다(탭을 누른 뒤 화면이 통째로 사라지지 않게).
  const typeTabs = (
    <div className="email-tpl-types" role="tablist" aria-label="Email type">
      {(data?.doc_types ?? [{ key: docType, label: "…" }]).map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={docType === t.key}
          className={`email-tpl-type${docType === t.key ? " on" : ""}`}
          onClick={() => setDocType(t.key)}
        >
          {t.label}
        </button>
      ))}
      <button
        type="button"
        role="tab"
        aria-selected={docType === SIG_TAB}
        className={`email-tpl-type${docType === SIG_TAB ? " on" : ""}`}
        onClick={() => setDocType(SIG_TAB)}
      >
        Signature
      </button>
    </div>
  );

  if (docType === SIG_TAB) {
    return (
      <div className="panel email-tpl">
        {typeTabs}
        <SignatureEditor />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="panel email-tpl">
        {typeTabs}
        <div className="state">Loading…</div>
      </div>
    );
  }

  return (
    <div className="panel email-tpl">
      {typeTabs}
      <div className="hint-inline" style={{ marginBottom: 10 }}>
        {EMAIL_DOC_HINT[data.doc_type] ?? "발송 초안(제목·본문)의 기본값을 담당자별로 설정합니다."}{" "}
        토큰(<code>{`{{${data.tokens[0] ?? "token"}}}`}</code> 등)은 발송 시 실제 값으로 치환됩니다.
      </div>

      <div className="email-tpl-toolbar">
        {data.is_admin ? (
          <span className="seg-toggle" role="group" aria-label="Scope">
            <button className={scope === "user" ? "on" : ""} onClick={() => setScope("user")}>
              My template
            </button>
            <button className={scope === "company" ? "on" : ""} onClick={() => setScope("company")}>
              Company default
            </button>
          </span>
        ) : null}
        <span className="seg-toggle" role="group" aria-label="Language">
          <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>EN</button>
          <button className={lang === "ko" ? "on" : ""} onClick={() => setLang("ko")}>KO</button>
        </span>
        <span className={`email-tpl-badge ${customized ? "custom" : "default"}`}>
          {customized ? "Customized" : "Using default"}
        </span>
      </div>

      {/* 판 고르기 — 회사 기본값은 한 벌뿐이라 개인 템플릿에서만 보인다. */}
      {scope === "user" ? (
        <div className="email-tpl-versions">
          <span className="email-tpl-tokens-label">Version</span>
          <span className="seg-toggle" role="group" aria-label="Template version">
            <button className={version === "" ? "on" : ""} onClick={() => setVersion("")}>
              Default
            </button>
            {(data.versions?.[lang] ?? []).map((v) => (
              <button key={v} className={version === v ? "on" : ""} onClick={() => setVersion(v)}>
                {v}
              </button>
            ))}
          </span>
          <button type="button" className="btn xs" disabled={busy} onClick={addVersion}>
            ＋ New version
          </button>
          {version ? (
            <>
              <button type="button" className="btn xs" disabled={busy} onClick={renameVersion}>
                Rename
              </button>
              <button type="button" className="btn xs danger" disabled={busy} onClick={deleteVersion}>
                Delete
              </button>
            </>
          ) : null}
          <span className="hint-inline">
            Each version keeps its own subject &amp; body. Pick one when composing.
          </span>
        </div>
      ) : null}

      <div className="email-tpl-tokens">
        <span className="email-tpl-tokens-label">Insert token:</span>
        {data.tokens.map((t) => (
          <button key={t} type="button" className="btn xs" onClick={() => insertToken(t)}>
            {`{{${t}}}`}
          </button>
        ))}
      </div>

      <div className="email-tpl-split">
        <div className="email-tpl-editor">
          <div className="form-field" style={{ marginTop: 10 }}>
            <label>Subject</label>
            <input
              ref={subjectRef}
              value={subject}
              onFocus={() => (lastFocus.current = "subject")}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="form-field" style={{ marginTop: 8 }}>
            <label className="email-tpl-body-head">
              Body
              <button
                type="button"
                className="chip-btn md-bold"
                title="선택한 부분을 굵게 (Ctrl+B) — 본문에는 **텍스트** 로 남습니다"
                onClick={() => toggleBold(bodyRef.current, setBody)}
              >
                B
              </button>
            </label>
            <textarea
              ref={bodyRef}
              className="po-textarea"
              style={{ minHeight: 320, fontFamily: "var(--mono)", fontSize: 13, lineHeight: 1.55 }}
              value={body}
              onFocus={() => (lastFocus.current = "body")}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => onBoldKey(e, setBody)}
            />
          </div>

          {/* {{item_list}} 가 있는 종류(Vendor RFQ)에서만 컬럼 선택을 보여준다. */}
          {data.item_cols.length ? (
            <div className="form-field" style={{ marginTop: 8 }}>
              <label>{"ITEM LIST columns  ({{item_list}})"}</label>
              <div className="email-tpl-cols">
                {data.item_cols.map((c) => (
                  <label key={c.key} className="email-tpl-col">
                    <input
                      type="checkbox"
                      checked={cols.includes(c.key)}
                      onChange={() => toggleCol(c.key)}
                    />
                    {lang === "ko" ? c.label_ko : c.label_en}
                    <span className="muted"> ({c.key})</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="email-tpl-preview">
          <div className="sub-h">
            Preview (sample data)
            {previewing ? <span className="email-tpl-preview-live"> · updating…</span> : null}
          </div>
          {preview ? (
            <>
              <div className="email-tpl-preview-subj"><b>Subject:</b> {preview.subject}</div>
              {/* 서버가 발송용 HTML 파트와 같은 렌더러로 만든 조각 — 수신자가 보는
                  그대로다. 구버전 응답(body_html 없음)에서는 평문으로 되돌아간다. */}
              {preview.body_html ? (
                <div
                  className="email-tpl-preview-body"
                  dangerouslySetInnerHTML={{ __html: preview.body_html }}
                />
              ) : (
                <pre className="email-tpl-preview-body plain">{preview.body}</pre>
              )}
            </>
          ) : (
            <div className="muted">Rendering…</div>
          )}
        </div>
      </div>

      <div className="form-actions">
        <button className="btn primary" onClick={doSave} disabled={busy}>
          {busy ? "Working…" : "Save"}
        </button>
        <button className="btn" onClick={doReset} disabled={busy || !customized}>Reset to default</button>
        {msg ? <span className="action-ok">{msg}</span> : null}
        {err ? <span className="action-err">{err}</span> : null}
      </div>
    </div>
  );
}

