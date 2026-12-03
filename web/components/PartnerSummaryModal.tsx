"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  fetchPartnerSummary,
  type PartnerKind,
  type PartnerProject,
  type PartnerSummary,
  type PartnerVendorRfq,
} from "@/lib/api";
import { tr } from "@/lib/labels";

const KIND_LABEL: Record<PartnerKind, string> = { customer: "Customer", vendor: "Vendor", maker: "Maker" };

/** {USD: 1200, KRW: 350000} → "USD 1,200 · KRW 350,000" */
function money(m?: Record<string, number> | null): string {
  const parts = Object.entries(m ?? {})
    .filter(([, v]) => Math.abs(v) > 0.005)
    .map(([c, v]) => `${c} ${v.toLocaleString("en-US", { maximumFractionDigits: c === "KRW" ? 0 : 2 })}`);
  return parts.length ? parts.join(" · ") : "—";
}
const amt = (cur: string, v: number) => money({ [cur]: v });
const days = (d: number | null | undefined) => (d == null ? "" : d === 0 ? "today" : `${d}d`);

/* 전역 검색에서 회사 이름을 누르면 뜨는 한눈 요약 창 — 고객·거래선·메이커.
   행을 누르면 그 프로젝트 개요로 간다. 메이커 요약의 거래선 이름은 그 거래선 요약으로 바뀐다. */
export default function PartnerSummaryModal({
  kind: kind0,
  name: name0,
  onClose,
}: {
  kind: PartnerKind;
  name: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [target, setTarget] = useState({ kind: kind0, name: name0 });
  const [data, setData] = useState<PartnerSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => setTarget({ kind: kind0, name: name0 }), [kind0, name0]);

  useEffect(() => {
    let alive = true;
    setData(null);
    setErr(null);
    fetchPartnerSummary(target.kind, target.name)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "Load failed"));
    return () => {
      alive = false;
    };
  }, [target]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openProject = (rfqId: number) => {
    if (!rfqId) return;
    onClose();
    router.push(`/project?rfq=${rfqId}&view=overview`);
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="psum-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="psum" role="dialog" aria-modal="true" aria-label={`${target.name} summary`}>
        <header className="psum-head">
          <span className={`psum-kind psum-kind--${target.kind}`}>{KIND_LABEL[target.kind]}</span>
          <h2 className="psum-name">{data?.info.name || target.name}</h2>
          {data?.info.country.length ? <span className="psum-country">{data.info.country.join(" · ")}</span> : null}
          <button type="button" className="psum-x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="psum-body">
          {err ? <div className="action-err">{err}</div> : null}
          {!data && !err ? <div className="psum-loading">Loading summary…</div> : null}
          {data ? (
            <>
              <InfoBlock d={data} />
              {data.kind === "customer" ? <CustomerView d={data} open={openProject} /> : null}
              {data.kind === "vendor" ? <VendorView d={data} open={openProject} /> : null}
              {data.kind === "maker" ? (
                <MakerView d={data} open={openProject} openVendor={(n) => setTarget({ kind: "vendor", name: n })} />
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function InfoBlock({ d }: { d: PartnerSummary }) {
  const i = d.info;
  const rows: [string, React.ReactNode][] = [];
  if (i.people.length)
    rows.push([
      i.people.length > 1 ? "Contacts" : "Contact",
      i.people.map((p, n) => (
        <span key={n} className="psum-person">
          <b>{p.name || "—"}</b>
          {p.email ? ` · ${p.email}` : ""}
          {p.phone ? ` · ${p.phone}` : ""}
        </span>
      )),
    ]);
  if (!i.people.length && i.emails.length) rows.push(["Email", i.emails.join(" · ")]);
  if (i.phones.length) rows.push(["Phone", i.phones.join(" · ")]);
  if (i.address.length) rows.push(["Address", i.address.join(" / ")]);
  if (i.website)
    rows.push([
      "Website",
      <a key="w" href={/^https?:/i.test(i.website) ? i.website : `https://${i.website}`} target="_blank" rel="noreferrer">
        {i.website}
      </a>,
    ]);
  if (d.kind === "customer" && d.vessels?.length) rows.push(["Vessels", d.vessels.join(" · ")]);
  if (d.kind === "vendor" && d.makers?.length) rows.push(["Makers supplied", d.makers.join(" · ")]);
  if (!rows.length) return null;
  return (
    <dl className="psum-info">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: "warn" | "bad" | "good" }) {
  return (
    <div className={"psum-tile" + (tone ? ` psum-tile--${tone}` : "")}>
      <span className="psum-tile-l">{label}</span>
      <span className="psum-tile-v">{value}</span>
      {sub ? <span className="psum-tile-s">{sub}</span> : null}
    </div>
  );
}

function Chips<T extends string>({ value, onChange, opts }: { value: T; onChange: (v: T) => void; opts: [T, string, number][] }) {
  return (
    <div className="psum-chips">
      {opts.map(([v, l, n]) => (
        <button key={v} type="button" className={"psum-chip" + (value === v ? " on" : "")} onClick={() => onChange(v)}>
          {l} <span>{n}</span>
        </button>
      ))}
    </div>
  );
}

function ProjectTable({ rows, open, showCustomer, money: showMoney }: { rows: PartnerProject[]; open: (id: number) => void; showCustomer?: boolean; money?: boolean }) {
  if (!rows.length) return <div className="psum-empty">Nothing here.</div>;
  return (
    <div className="psum-tbl-wrap">
      <table className="psum-tbl">
        <thead>
          <tr>
            <th>Project</th>
            {showCustomer ? <th>Customer</th> : null}
            <th>Title / items</th>
            <th>Vessel</th>
            <th>Status</th>
            <th>Received</th>
            <th className="num">Elapsed</th>
            {showMoney ? <th className="num">Order value</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.rfq_id} onClick={() => open(p.rfq_id)} title="Open the project overview">
              <td className="psum-proj">{p.project_no}</td>
              {showCustomer ? <td>{p.customer}</td> : null}
              <td className="psum-what">
                <b>{p.title || p.items[0] || "—"}</b>
                {p.items_n > 0 ? <span className="muted"> · {p.items_n} item{p.items_n > 1 ? "s" : ""}</span> : null}
              </td>
              <td>{p.vessel}</td>
              <td>
                <span className={`psum-state psum-state--${p.state}`}>{tr(p.status)}</span>
                {p.state === "lost" && p.closed_reason ? <span className="muted"> {p.closed_reason}</span> : null}
              </td>
              <td className="nowrap">{p.received}</td>
              <td className="num">{days(p.days)}</td>
              {showMoney ? <td className="num nowrap">{money(p.order_value)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type PState = "active" | "done" | "lost" | "all";
function useProjectFilter(projects: PartnerProject[]) {
  const [f, setF] = useState<PState>("active");
  const counts = useMemo(
    () => ({
      active: projects.filter((p) => p.state === "open" || p.state === "won").length,
      done: projects.filter((p) => p.state === "done").length,
      lost: projects.filter((p) => p.state === "lost").length,
      all: projects.length,
    }),
    [projects],
  );
  const rows = projects.filter((p) =>
    f === "all" ? true : f === "active" ? p.state === "open" || p.state === "won" : p.state === f,
  );
  const chips: [PState, string, number][] = [
    ["active", "In progress", counts.active],
    ["done", "Completed", counts.done],
    ["lost", "Closed", counts.lost],
    ["all", "All", counts.all],
  ];
  return { f, setF, rows, counts, chips };
}

function CustomerView({ d, open }: { d: PartnerSummary; open: (id: number) => void }) {
  const projects = d.projects ?? [];
  const pf = useProjectFilter(projects);
  const m = d.money;
  const won = projects.filter((p) => p.state !== "open" && p.state !== "lost").length;
  const decided = projects.filter((p) => p.state !== "open").length;
  return (
    <>
      <div className="psum-tiles">
        <Tile label="Inquiries" value={projects.length} sub={`${pf.counts.active} in progress`} />
        <Tile label="Won" value={won} sub={decided ? `${Math.round((won / decided) * 100)}% of decided` : undefined} tone="good" />
        <Tile label="Closed / lost" value={pf.counts.lost} />
        {m ? (
          <>
            <Tile label="Order value" value={money(m.order_value)} sub={`${m.orders} customer P/O`} />
            <Tile label="Invoiced" value={money(m.invoiced)} sub={`Received ${money(m.received)}`} />
            <Tile
              label="Outstanding"
              value={money(m.outstanding)}
              sub={Object.keys(m.overdue).length ? `Overdue ${money(m.overdue)}` : "Nothing overdue"}
              tone={Object.keys(m.overdue).length ? "bad" : undefined}
            />
          </>
        ) : null}
      </div>

      {m && m.open_ar.length ? (
        <section className="psum-sec">
          <h3>Unpaid invoices</h3>
          <div className="psum-tbl-wrap">
            <table className="psum-tbl">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Invoice</th>
                  <th>Issued</th>
                  <th>Due</th>
                  <th className="num">Amount</th>
                  <th className="num">Outstanding</th>
                  <th className="num">Overdue</th>
                </tr>
              </thead>
              <tbody>
                {m.open_ar.map((a) => (
                  <tr key={a.ar_id} onClick={() => open(a.rfq_id)}>
                    <td className="psum-proj">{a.project_no}</td>
                    <td>{a.invoice_no}</td>
                    <td className="nowrap">{a.invoice_date}</td>
                    <td className="nowrap">{a.due}</td>
                    <td className="num nowrap">{amt(a.currency, a.amount)}</td>
                    <td className="num nowrap"><b>{amt(a.currency, a.outstanding)}</b></td>
                    <td className={"num" + (a.days_overdue ? " psum-bad" : "")}>{a.days_overdue ? `${a.days_overdue}d` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="psum-sec">
        <h3>Projects</h3>
        <Chips value={pf.f} onChange={pf.setF} opts={pf.chips} />
        <ProjectTable rows={pf.rows} open={open} money={!!m} />
      </section>
    </>
  );
}

type VState = "all" | "waiting" | "replied" | "noquote" | "ordered";
function VendorView({ d, open }: { d: PartnerSummary; open: (id: number) => void }) {
  const rfqs = d.rfqs ?? [];
  const st = d.stats!;
  const m = d.money;
  const [f, setF] = useState<VState>("all");
  const isWaiting = (x: PartnerVendorRfq) => !x.quotes.length && !x.declined;
  const rows = rfqs.filter((x) =>
    f === "all" ? true : f === "waiting" ? isWaiting(x) : f === "replied" ? x.quotes.length > 0 : f === "noquote" ? x.declined : x.ordered,
  );
  return (
    <>
      <div className="psum-tiles">
        <Tile label="RFQs sent" value={st.asked} />
        <Tile
          label="Replied"
          value={`${st.replied + st.declined} / ${st.asked}`}
          sub={st.asked ? `${Math.round(((st.replied + st.declined) / st.asked) * 100)}% reply rate · ${st.replied} quoted` : undefined}
        />
        <Tile label="Waiting for reply" value={st.waiting} tone={st.waiting ? "warn" : undefined} />
        <Tile label="No quote" value={st.declined} sub={st.asked ? `${Math.round((st.declined / st.asked) * 100)}% of RFQs` : undefined} />
        <Tile label="Avg. reply time" value={st.avg_reply_days == null ? "—" : `${st.avg_reply_days}d`} />
        <Tile label="P/O issued" value={st.pos} sub={m ? money(m.po_value) : undefined} tone="good" />
        {m ? <Tile label="Unpaid to vendor" value={money(m.payable)} tone={Object.keys(m.payable).length ? "warn" : undefined} /> : null}
      </div>

      <section className="psum-sec">
        <h3>RFQs sent to this vendor</h3>
        <Chips
          value={f}
          onChange={setF}
          opts={[
            ["all", "All", rfqs.length],
            ["waiting", "Waiting", rfqs.filter(isWaiting).length],
            ["replied", "Quoted", rfqs.filter((x) => x.quotes.length).length],
            ["noquote", "No quote", rfqs.filter((x) => x.declined).length],
            ["ordered", "Ordered", rfqs.filter((x) => x.ordered).length],
          ]}
        />
        {rows.length ? (
          <div className="psum-tbl-wrap">
            <table className="psum-tbl">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Customer</th>
                  <th>What we asked</th>
                  <th>Sent</th>
                  <th className="num">Elapsed</th>
                  <th>Reply</th>
                  <th>Deal</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.vrfq_id} onClick={() => open(x.rfq_id)} title="Open the project overview">
                    <td className="psum-proj">{x.project_no}</td>
                    <td>{x.customer}</td>
                    <td className="psum-what">
                      <b>{x.title || x.items[0] || "—"}</b>
                      <span className="muted">
                        {" "}· {x.items_n} item{x.items_n === 1 ? "" : "s"}
                        {x.title && x.items[0] ? ` — ${x.items.join(", ")}` : ""}
                      </span>
                    </td>
                    <td className="nowrap">{x.sent}</td>
                    <td className="num">{days(x.days)}</td>
                    <td>
                      {x.quotes.length ? (
                        x.quotes.map((q) => (
                          <div key={q.vq_id} className="psum-quote">
                            <span className="psum-ok">✓</span> {q.received}
                            {q.reply_days != null ? <span className="muted"> ({q.reply_days}d)</span> : null}
                            {q.no ? <span className="muted"> · {q.no}</span> : null}
                            {q.total != null && q.total > 0 ? <span> · {amt(q.currency, q.total)}</span> : null}
                          </div>
                        ))
                      ) : x.declined ? (
                        <div className="psum-noquote">
                          <span className="psum-nq">✕ No quote</span>
                          {x.decline?.date ? <span> {x.decline.date}</span> : null}
                          {x.decline?.after_days != null ? <span className="muted"> ({x.decline.after_days}d)</span> : null}
                          {x.decline?.reason ? <div className="psum-nq-reason">{x.decline.reason}</div> : null}
                        </div>
                      ) : (
                        <span className={(x.days ?? 0) >= 5 ? "psum-bad" : "psum-warn"}>No reply yet</span>
                      )}
                    </td>
                    <td>
                      <span className={`psum-state psum-state--${x.ordered ? "won" : x.deal_lost ? "lost" : "open"}`}>
                        {x.ordered ? "P/O to vendor" : tr(x.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="psum-empty">Nothing here.</div>
        )}
      </section>

      {m && m.pos.length ? (
        <section className="psum-sec">
          <h3>P/Os issued</h3>
          <div className="psum-tbl-wrap">
            <table className="psum-tbl">
              <thead>
                <tr>
                  <th>P/O No.</th>
                  <th>Project</th>
                  <th>Date</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {m.pos.map((p) => (
                  <tr key={p.po_id} onClick={() => open(p.rfq_id)}>
                    <td>{p.po_no}</td>
                    <td className="psum-proj">{p.project_no}</td>
                    <td className="nowrap">{p.date}</td>
                    <td className="num nowrap">{amt(p.currency, p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
}

function MakerView({ d, open, openVendor }: { d: PartnerSummary; open: (id: number) => void; openVendor: (name: string) => void }) {
  const projects = d.projects ?? [];
  const pf = useProjectFilter(projects);
  const vendors = d.vendors ?? [];
  return (
    <>
      <div className="psum-tiles">
        <Tile label="Vendors supplying" value={vendors.length} tone={vendors.length ? undefined : "warn"} />
        <Tile label="Projects asking" value={projects.length} sub={`${pf.counts.active} in progress`} />
        <Tile label="Won" value={projects.filter((p) => p.state === "won" || p.state === "done").length} tone="good" />
      </div>
      <section className="psum-sec">
        <h3>Vendors that supply this maker</h3>
        {vendors.length ? (
          <div className="psum-vlist">
            {vendors.map((v) => (
              <button key={v.key} type="button" className="psum-vbtn" onClick={() => openVendor(v.name)} title="Open this vendor's summary">
                {v.name}
                {v.country ? <span className="muted"> · {v.country}</span> : null}
              </button>
            ))}
          </div>
        ) : (
          <div className="psum-empty">No vendor is tagged with this maker yet.</div>
        )}
      </section>
      <section className="psum-sec">
        <h3>Projects with this maker</h3>
        <Chips value={pf.f} onChange={pf.setF} opts={pf.chips} />
        <ProjectTable rows={pf.rows} open={open} showCustomer />
      </section>
    </>
  );
}

