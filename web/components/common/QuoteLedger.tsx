"use client";

/**
 * 견적 줄 원장 — 한 딜(같은 선박)에 견적이 여러 장이고 고객 P/O 가 그중 일부 줄만 골라 올 때,
 * "어느 견적의 어느 줄이 발주됐고 무엇이 아직 열려 있나"를 줄 단위로 보여 준다.
 *
 * 발주 여부는 서버가 오더 품목 줄의 라인 ID 로 계산한다(_core.quote_line_ledger) — 화면에서
 * 사람이 남기는 것은 "놓쳤다(Lost)" / "다시 열기(Reopen)" 표식뿐이다. 유효기간이 지난 열린 줄은
 * Expired 로 보이고, 고객이 늦게라도 발주하면 그대로 Ordered 가 된다.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchQuoteLines,
  markQuoteLines,
  type QuoteLedger,
  type QuoteLedgerQuote,
  type QuoteLineState,
} from "@/lib/api";

const STATE_LABEL: Record<QuoteLineState, string> = {
  open: "Open",
  ordered: "Ordered",
  lost: "Lost",
  expired: "Expired",
  draft: "Draft",
};

const LABEL_CLASS: Record<string, string> = {
  Won: "won",
  "Partially won": "partial",
  Open: "open",
  Expired: "expired",
  Lost: "lost",
  Draft: "draft",
};

const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** 견적 상태 꼬리표 — "Partially won 4/14". 견적 칩·P/O 고르기 창 공용. */
export function QuoteLedgerBadge({ q, compact }: { q: QuoteLedgerQuote; compact?: boolean }) {
  const c = q.counts;
  const showCount = q.label === "Partially won" || (!compact && c.total > 0 && q.label !== "Draft");
  return (
    <span
      className={`ql-badge ${LABEL_CLASS[q.label] || "open"}`}
      title={
        `${c.ordered} ordered · ${c.open} open · ${c.lost} lost · ${c.expired} expired of ${c.total} line(s)` +
        (q.valid_until ? ` — valid until ${q.valid_until}` : "")
      }
    >
      {compact && q.label === "Partially won" ? "Partial" : q.label}
      {showCount ? ` ${c.ordered}/${c.total}` : ""}
    </span>
  );
}

/** 4단계 상단 — 딜 전체 견적 줄 원장(요약 한 줄 + 펼치면 줄 표, Lost/Reopen). */
export function QuoteLinesPanel({
  rfqId,
  canEdit,
  refreshKey,
  onLedger,
}: {
  rfqId: number;
  canEdit: boolean;
  refreshKey?: unknown;
  /** 원장을 받을 때마다 알려 준다(견적 칩에 꼬리표를 달려고). */
  onLedger?: (l: QuoteLedger) => void;
}) {
  const [ledger, setLedger] = useState<QuoteLedger | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<QuoteLineState | "all">("open");
  const [picked, setPicked] = useState<Set<string>>(new Set()); // `${qid}|${key}`
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const apply = useCallback(
    (l: QuoteLedger) => {
      setLedger(l);
      onLedger?.(l);
    },
    [onLedger]
  );

  useEffect(() => {
    fetchQuoteLines(rfqId).then(apply).catch(() => setLedger(null));
  }, [rfqId, refreshKey, apply]);

  const rows = useMemo(() => {
    if (!ledger) return [];
    return ledger.quotes.flatMap((q) =>
      q.lines
        .filter((l) => filter === "all" || l.status === filter)
        .map((l) => ({ q, l, id: `${q.id}|${l.key}` }))
    );
  }, [ledger, filter]);

  if (!ledger || ledger.quotes.length === 0) return null;
  // 견적이 한 장이고 오더도 없으면 원장이 말해 줄 게 없다.
  if (ledger.quotes.length < 2 && ledger.orders.length === 0) return null;

  const tot = ledger.quotes.reduce(
    (a, q) => {
      for (const k of Object.keys(a) as (keyof typeof a)[]) a[k] += q.counts[k] || 0;
      return a;
    },
    { total: 0, ordered: 0, open: 0, lost: 0, expired: 0 }
  );
  const openAmt = Object.entries(ledger.open_amount)
    .map(([cur, v]) => `${cur} ${fmt(v)}`)
    .join(" · ");

  function toggle(id: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function mark(status: "lost" | "open" | "") {
    // 견적별로 묶어 보낸다(표식은 견적에 저장된다).
    const byQ = new Map<number, string[]>();
    for (const id of picked) {
      const [qid, ...rest] = id.split("|");
      const key = rest.join("|");
      const arr = byQ.get(Number(qid)) ?? [];
      arr.push(key);
      byQ.set(Number(qid), arr);
    }
    if (!byQ.size) return;
    setBusy(true);
    setErr(null);
    try {
      let last: QuoteLedger | null = null;
      for (const [qid, keys] of byQ) last = await markQuoteLines(qid, keys, status, status === "lost" ? note : "");
      if (last) apply(last);
      setPicked(new Set());
      setNote("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  const pickable = (s: QuoteLineState) => s === "open" || s === "lost" || s === "expired";
  const visibleIds = rows.filter((r) => pickable(r.l.status)).map((r) => r.id);
  const allOn = visibleIds.length > 0 && visibleIds.every((id) => picked.has(id));

  return (
    <div className="ql-panel">
      <button type="button" className="ql-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="ql-caret">{open ? "▾" : "▸"}</span>
        <b>Quote lines</b>
        <span className="ql-sum">
          <span className="ql-n open">{tot.open} open</span>
          {openAmt ? <span className="ql-amt">{openAmt}</span> : null}
          <span className="ql-n ordered">{tot.ordered} ordered</span>
          {tot.expired ? <span className="ql-n expired">{tot.expired} expired</span> : null}
          {tot.lost ? <span className="ql-n lost">{tot.lost} lost</span> : null}
          <span className="ql-of">of {tot.total} line(s) in {ledger.quotes.length} quotation(s)</span>
        </span>
      </button>

      {open ? (
        <div className="ql-body">
          <div className="ql-tools">
            {(["open", "expired", "ordered", "lost", "all"] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={"chip-btn" + (filter === f ? " on" : "")}
                onClick={() => {
                  setFilter(f);
                  setPicked(new Set());
                }}
              >
                {f === "all" ? "All" : STATE_LABEL[f]}
              </button>
            ))}
            {canEdit && picked.size ? (
              <span className="ql-actions">
                <b>{picked.size}</b> selected
                <input
                  className="ql-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Reason (optional) — e.g. bought locally"
                />
                <button type="button" className="btn sm" disabled={busy} onClick={() => mark("lost")}>
                  Mark lost
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={busy}
                  onClick={() => mark("open")}
                  title="Keep the line open even though the quotation has expired"
                >
                  Reopen
                </button>
                <button type="button" className="btn sm" disabled={busy} onClick={() => mark("")} title="Remove the manual mark">
                  Clear mark
                </button>
              </span>
            ) : null}
            {err ? <span className="action-err">{err}</span> : null}
          </div>
          <div style={{ overflowX: "auto", maxHeight: "45vh", overflowY: "auto" }}>
            <table className="mini ql-table" style={{ width: "100%" }}>
              <thead>
                <tr>
                  {canEdit ? (
                    <th style={{ width: 28 }}>
                      <input
                        type="checkbox"
                        checked={allOn}
                        onChange={() => setPicked(allOn ? new Set() : new Set(visibleIds))}
                      />
                    </th>
                  ) : null}
                  <th>Quotation</th>
                  <th>Line</th>
                  <th>Part No.</th>
                  <th>Description</th>
                  <th style={{ textAlign: "right" }}>Qty</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={canEdit ? 8 : 7} className="hint-inline">
                      No {filter === "all" ? "" : STATE_LABEL[filter].toLowerCase() + " "}lines.
                    </td>
                  </tr>
                ) : (
                  rows.map(({ q, l, id }) => (
                    <tr key={id} className={`ql-row ${l.status}`}>
                      {canEdit ? (
                        <td>
                          {pickable(l.status) ? (
                            <input type="checkbox" checked={picked.has(id)} onChange={() => toggle(id)} />
                          ) : null}
                        </td>
                      ) : null}
                      <td className="nowrap">{q.qtn_no || `#${q.id}`}</td>
                      <td className="nowrap">{l.lid || "—"}</td>
                      <td>{l.part_no}</td>
                      <td>{l.description}</td>
                      <td style={{ textAlign: "right" }}>
                        {l.qty ?? ""} {l.unit}
                      </td>
                      <td style={{ textAlign: "right" }} className="nowrap">
                        {q.currency} {fmt(l.amount)}
                      </td>
                      <td>
                        <span className={`ql-state ${l.status}`}>{STATE_LABEL[l.status]}</span>
                        {l.orders.length ? (
                          <span className="hint-inline">
                            {" "}
                            {l.orders.map((o) => o.po_no + (o.other_quote ? " (other quote)" : "")).join(", ")}
                          </span>
                        ) : null}
                        {l.status === "expired" && q.valid_until ? (
                          <span className="hint-inline"> since {q.valid_until}</span>
                        ) : null}
                        {l.note ? <span className="hint-inline"> · {l.note}</span> : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 보드·목록 꼬리표 — 오더는 모두 끝났는데 열린 견적 줄이 남아 Quote 칸으로 돌아온 딜.
 * 막대는 4단계까지만 켜지므로, 끝난 오더가 있다는 사실과 남은 견적은 이 꼬리표가 말한다.
 */
export function ReopenedTag({
  row,
}: {
  row: { reopened?: boolean; orders_done?: number; orders_total?: number; open_quote_lines?: number; open_quote_amount?: Record<string, number> };
}) {
  if (!row.reopened) return null;
  const amt = Object.entries(row.open_quote_amount || {})
    .map(([cur, v]) => `${cur} ${fmt(v)}`)
    .join(" · ");
  return (
    <span
      className="ql-badge partial"
      title={
        `${row.orders_done}/${row.orders_total} order(s) completed. ` +
        `${row.open_quote_lines} quoted line(s) still open${amt ? ` (${amt})` : ""} — follow up, or mark them lost in stage 4 › Quote lines.`
      }
    >
      {row.orders_done} order{row.orders_done === 1 ? "" : "s"} done · {row.open_quote_lines} open
    </span>
  );
}
