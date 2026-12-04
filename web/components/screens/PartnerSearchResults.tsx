"use client";

/**
 * Partners 통합 검색 — Customer·Vendor·Maker 세 명부를 한 번에 찾는다.
 *
 * 한 회사가 사기도 하고 대 주기도 하고(고객이자 거래선) 만들면서 직접 팔기도 해서(메이커이자
 * 거래선), 명부를 하나씩 골라 검색하면 "어느 탭에 있었지"부터 헤맨다. 그래서 회사 이름으로
 * 한 줄로 묶고, 그 회사가 어느 명부에 있는지는 줄 안의 꼬리표로 보여 준다. 꼬리표를 누르면
 * 그 명부의 회사 정보 창이 열린다(?company= 딥링크 — 명부 표가 처음 그려질 때 읽는다).
 */
import { useEffect, useMemo, useState } from "react";
import { fetchSettingsCustomers, fetchSettingsMakers, fetchSettingsVendors } from "@/lib/api";

export type PartnerKind = "customers" | "vendors" | "makers";

const KIND_LABEL: Record<PartnerKind, string> = { customers: "Customer", vendors: "Vendor", makers: "Maker" };
const KINDS: PartnerKind[] = ["customers", "vendors", "makers"];

type Row = {
  name: string;
  contact?: string;
  duty?: string;
  email?: string;
  contact_phone?: string;
  country?: string;
  address?: string;
  website?: string;
  logo?: string;
  specialization?: string;
  note?: string;
  emails?: string[];
  phones?: string[];
  regions?: string[];
  addresses?: string[];
};

type Hit = {
  key: string;
  name: string;
  logo: string;
  website: string;
  regions: string[];
  /** 명부별 담당자 수 — 0 이면 그 명부에 없다. */
  kinds: Partial<Record<PartnerKind, number>>;
  contacts: string[];
  /** 이름이 맞았나(이름 일치를 위로 올린다). */
  nameHit: number;
};

const norm = (s: string) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");

function rowText(r: Row): string {
  return [
    r.name, r.contact, r.duty, r.email, r.contact_phone, r.country, r.address, r.website,
    r.specialization, r.note, ...(r.emails ?? []), ...(r.phones ?? []), ...(r.regions ?? []),
    ...(r.addresses ?? []),
  ].filter(Boolean).join(" ").toLowerCase();
}

// 세 명부를 한 번만 받아 둔다(검색어가 바뀔 때마다 다시 부르지 않게). 화면을 떠났다 오면 새로.
let cache: Promise<Record<PartnerKind, Row[]>> | null = null;
function loadAll(): Promise<Record<PartnerKind, Row[]>> {
  if (!cache) {
    cache = Promise.all([fetchSettingsCustomers(), fetchSettingsVendors(), fetchSettingsMakers()])
      .then(([c, v, m]) => ({ customers: c as Row[], vendors: v as Row[], makers: m as Row[] }))
      .catch((e) => {
        cache = null;
        throw e;
      });
  }
  return cache;
}
/** 명부를 고친 뒤 통합 검색이 옛 목록을 들고 있지 않게. */
export function invalidatePartnerSearch() {
  cache = null;
}

export default function PartnerSearchResults({
  query,
  onOpen,
}: {
  query: string;
  onOpen: (kind: PartnerKind, name: string) => void;
}) {
  const [data, setData] = useState<Record<PartnerKind, Row[]> | null>(null);
  const [err, setErr] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setErr("");
    loadAll()
      .then((d) => live && setData(d))
      .catch((e) => live && setErr(e instanceof Error ? e.message : "Load failed"));
    return () => {
      live = false;
    };
  }, [attempt]);

  const hits = useMemo<Hit[]>(() => {
    if (!data) return [];
    // 여러 낱말이면 모두 들어 있어야 맞는 것으로(순서 무관).
    const terms = norm(query).split(" ").filter(Boolean);
    if (!terms.length) return [];
    const map = new Map<string, Hit & { matched: boolean }>();
    for (const kind of KINDS) {
      for (const r of data[kind]) {
        const key = norm(r.name) || `#${kind}`;
        let h = map.get(key);
        if (!h) {
          h = { key, name: (r.name || "").trim() || "(no name)", logo: "", website: "", regions: [],
                kinds: {}, contacts: [], nameHit: 0, matched: false };
          map.set(key, h);
        }
        h.kinds[kind] = (h.kinds[kind] ?? 0) + 1;
        if (!h.logo && r.logo) h.logo = r.logo;
        if (!h.website && r.website) h.website = r.website;
        for (const g of r.regions?.length ? r.regions : r.country ? [r.country] : []) {
          if (g && !h.regions.includes(g)) h.regions.push(g);
        }
        const text = rowText(r);
        if (terms.every((t) => text.includes(t))) {
          h.matched = true;
          const c = (r.contact || "").trim();
          if (c && !h.contacts.includes(c)) h.contacts.push(c);
        }
        const nm = norm(r.name);
        if (terms.every((t) => nm.includes(t))) h.nameHit = nm.startsWith(terms[0]) ? 2 : 1;
      }
    }
    return [...map.values()]
      .filter((h) => h.matched)
      .sort((a, b) => b.nameHit - a.nameHit || a.name.localeCompare(b.name));
  }, [data, query]);

  if (err)
    return (
      <div className="panel">
        <span className="action-err">Could not load partners — {err}</span>{" "}
        <button type="button" className="btn sm" onClick={() => setAttempt((n) => n + 1)}>
          Retry
        </button>
      </div>
    );
  if (!data) return <div className="panel"><div className="state">Searching all partners…</div></div>;

  const byKind = KINDS.map((k) => [k, hits.filter((h) => h.kinds[k]).length] as const);

  return (
    <div className="panel psr">
      <div className="ms-toolbar">
        <h3 className="form-title">Search all partners</h3>
        <span className="ms-count">
          {hits.length} compan{hits.length === 1 ? "y" : "ies"}
          {byKind.map(([k, n]) => (n ? ` · ${KIND_LABEL[k]} ${n}` : "")).join("")}
        </span>
      </div>
      {hits.length === 0 ? (
        <div className="state">No customer, vendor or maker matches “{query}”.</div>
      ) : (
        <div className="psr-scroll">
          <table className="mini psr-table">
            <thead>
              <tr>
                <th>Company name</th>
                <th>Registered as</th>
                <th>Region</th>
                <th>Contact</th>
                <th>Website</th>
              </tr>
            </thead>
            <tbody>
              {hits.map((h) => {
                const first = KINDS.find((k) => h.kinds[k])!;
                return (
                  <tr key={h.key} className="psr-row" onClick={() => onOpen(first, h.name)}>
                    <td>
                      <span className="cust-name">
                        {h.logo ? <img className="cust-logo" src={h.logo} alt="" /> : null}
                        <span className="cust-name-text">{h.name}</span>
                      </span>
                    </td>
                    <td className="nowrap">
                      {KINDS.filter((k) => h.kinds[k]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          className={`psr-kind ${k}`}
                          title={`Open ${h.name} in ${KIND_LABEL[k]} — ${h.kinds[k]} contact(s)`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpen(k, h.name);
                          }}
                        >
                          {KIND_LABEL[k]}
                        </button>
                      ))}
                    </td>
                    <td>{h.regions.slice(0, 3).join(" · ") || "—"}</td>
                    <td>
                      {h.contacts.slice(0, 2).join(", ") || "—"}
                      {h.contacts.length > 2 ? ` +${h.contacts.length - 2}` : ""}
                    </td>
                    <td className="nowrap">
                      {h.website ? (
                        <a
                          href={/^https?:\/\//i.test(h.website) ? h.website : `https://${h.website}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {h.website.replace(/^https?:\/\//i, "").replace(/\/$/, "")}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
