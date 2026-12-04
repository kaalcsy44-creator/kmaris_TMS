"use client";

/**
 * Partners 통합 검색 — Customer·Vendor·Maker 세 명부와 Vessel 을 한 번에 찾는다.
 * 선박은 회사가 아니라 배라 묶지 않고 한 척이 한 줄이다(선박 이름·IMO·선종·선적·선주·관리사·고객으로 찾는다).
 *
 * 한 회사가 사기도 하고 대 주기도 하고(고객이자 거래선) 만들면서 직접 팔기도 해서(메이커이자
 * 거래선), 명부를 하나씩 골라 검색하면 "어느 탭에 있었지"부터 헤맨다. 그래서 회사 이름으로
 * 한 줄로 묶고, 그 회사가 어느 명부에 있는지는 줄 안의 꼬리표로 보여 준다. 꼬리표를 누르면
 * 그 명부의 회사 정보 창이 열린다(?company= 딥링크 — 명부 표가 처음 그려질 때 읽는다).
 */
import { useEffect, useMemo, useState } from "react";
import { fetchSettingsCustomers, fetchSettingsMakers, fetchSettingsVendors, fetchSettingsVessels } from "@/lib/api";
import type { SettingsVessel } from "@/lib/types";

export type PartnerKind = "customers" | "vendors" | "makers";
/** 결과에서 열 곳 — 회사는 명부 + 이름, 선박은 id. */
export type PartnerOpen =
  | { kind: PartnerKind; name: string }
  | { kind: "vessels"; id: number; name: string };

const KIND_LABEL: Record<PartnerKind | "vessels", string> = {
  customers: "Customer", vendors: "Vendor", makers: "Maker", vessels: "Vessel",
};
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
  /** 선박 줄이면 그 배. */
  vessel?: SettingsVessel;
};

type AllData = Record<PartnerKind, Row[]> & { vessels: SettingsVessel[] };

function vesselText(v: SettingsVessel): string {
  return [v.name, v.imo, v.vessel_type, v.ais_flag, v.registered_owner, v.ism_manager, v.customer,
    v.engine_type, v.hull_no].filter(Boolean).join(" ").toLowerCase();
}

const norm = (s: string) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");

function rowText(r: Row): string {
  return [
    r.name, r.contact, r.duty, r.email, r.contact_phone, r.country, r.address, r.website,
    r.specialization, r.note, ...(r.emails ?? []), ...(r.phones ?? []), ...(r.regions ?? []),
    ...(r.addresses ?? []),
  ].filter(Boolean).join(" ").toLowerCase();
}

// 세 명부를 한 번만 받아 둔다(검색어가 바뀔 때마다 다시 부르지 않게). 화면을 떠났다 오면 새로.
let cache: Promise<AllData> | null = null;
function loadAll(): Promise<AllData> {
  if (!cache) {
    cache = Promise.all([fetchSettingsCustomers(), fetchSettingsVendors(), fetchSettingsMakers(), fetchSettingsVessels()])
      .then(([c, v, m, s]) => ({ customers: c as Row[], vendors: v as Row[], makers: m as Row[], vessels: s }))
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
  onOpen: (target: PartnerOpen) => void;
}) {
  const [data, setData] = useState<AllData | null>(null);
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
    const companies = [...map.values()]
      .filter((h) => h.matched)
      .sort((a, b) => b.nameHit - a.nameHit || a.name.localeCompare(b.name));
    const vessels: Hit[] = data.vessels
      .filter((v) => {
        const t = vesselText(v);
        return terms.every((x) => t.includes(x));
      })
      .map((v) => {
        const nm = norm(v.name);
        return {
          key: `vessel:${v.id}`, name: v.name || `IMO ${v.imo}`, logo: "", website: "",
          regions: v.ais_flag ? [v.ais_flag] : [], kinds: {}, contacts: [], vessel: v,
          nameHit: terms.every((x) => nm.includes(x) || (v.imo || "").includes(x)) ? 1 : 0,
        };
      })
      .sort((a, b) => b.nameHit - a.nameHit || a.name.localeCompare(b.name));
    // 회사가 먼저, 배는 그 뒤에 — 이름이 맞은 것끼리는 각자 위로.
    return [...companies, ...vessels];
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

  const byKind = [
    ...KINDS.map((k) => [k, hits.filter((h) => h.kinds[k]).length] as const),
    ["vessels", hits.filter((h) => h.vessel).length] as const,
  ];
  const nCompanies = hits.filter((h) => !h.vessel).length;
  const nVessels = hits.length - nCompanies;

  return (
    <div className="panel psr">
      <div className="ms-toolbar">
        <h3 className="form-title">Search all partners</h3>
        <span className="ms-count">
          {nCompanies} compan{nCompanies === 1 ? "y" : "ies"}
          {nVessels ? `, ${nVessels} vessel${nVessels === 1 ? "" : "s"}` : ""}
          {byKind.map(([k, n]) => (n ? ` · ${KIND_LABEL[k]} ${n}` : "")).join("")}
        </span>
      </div>
      {hits.length === 0 ? (
        <div className="state">No customer, vendor, maker or vessel matches “{query}”.</div>
      ) : (
        <div className="psr-scroll">
          <table className="mini psr-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Registered as</th>
                <th>Region / Flag</th>
                <th>Contact / Vessel details</th>
                <th>Website</th>
              </tr>
            </thead>
            <tbody>
              {hits.map((h) => {
                const v = h.vessel;
                if (v) {
                  const open = () => onOpen({ kind: "vessels", id: v.id, name: v.name });
                  const details = [
                    v.imo ? `IMO ${v.imo}` : "",
                    v.vessel_type,
                    v.customer ? `Customer: ${v.customer}` : "",
                    v.ism_manager ? `Manager: ${v.ism_manager}` : "",
                    v.registered_owner && v.registered_owner !== v.ism_manager ? `Owner: ${v.registered_owner}` : "",
                  ].filter(Boolean).join(" · ");
                  return (
                    <tr key={h.key} className="psr-row" onClick={open}>
                      <td>
                        <span className="cust-name">
                          <span className="psr-ship" aria-hidden>🚢</span>
                          <span className="cust-name-text">{h.name}</span>
                        </span>
                      </td>
                      <td className="nowrap">
                        <button
                          type="button"
                          className="psr-kind vessels"
                          title={`Open ${h.name} in Vessel`}
                          onClick={(e) => { e.stopPropagation(); open(); }}
                        >
                          Vessel
                        </button>
                      </td>
                      <td>{v.ais_flag || "—"}</td>
                      <td>{details || "—"}</td>
                      <td>—</td>
                    </tr>
                  );
                }
                const first = KINDS.find((k) => h.kinds[k])!;
                return (
                  <tr key={h.key} className="psr-row" onClick={() => onOpen({ kind: first, name: h.name })}>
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
                            onOpen({ kind: k, name: h.name });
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
