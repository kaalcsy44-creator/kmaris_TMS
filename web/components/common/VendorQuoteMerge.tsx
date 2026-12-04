"use client";

/**
 * 공급사 견적 취합 — 받은 견적 여러 장을 골라 고객 견적 한 장에 싣는다.
 *
 * 한 건에 물어볼 곳이 여럿이면(A/E 는 A, 보일러는 B, 소화장치는 C) 3단계에는 견적이
 * 두세 장 서고, 그 셋을 4단계에서 한 장으로 합쳐 내보낸다. 예전에는 드롭다운에서 한 장을
 * 고르면 품목표가 통째로 갈렸으므로, 두 번째 견적은 늘 손으로 옮겨 적어야 했다.
 *
 * 이 창이 하는 일은 셋이다.
 *   ① 받은 견적을 한 자리에 눕히고 — 무엇이 이미 실렸는지 배지로 알리고
 *   ② 붙일지(Append) 갈아 끼울지(Replace) 를 묻고
 *   ③ 통화가 다른 견적은 무엇이 환산되는지·무엇이 불가능한지 먼저 말한다.
 *
 * 줄이 겹치면(같은 라인 ID·같은 품번) 뒤에 부른 쪽을 건너뛴다 — 한 줄은 한 곳에서 산다.
 * 어느 곳에서 살지 고르는 일은 3단계 채택 매트릭스의 몫이다.
 */

import { useState } from "react";
import Modal from "@/components/common/Modal";
import VendorName from "@/components/common/VendorName";
import { hasSource } from "@/lib/quoteMerge";
import { countedItems } from "@/lib/quoteOptions";
import { compactLids } from "@/lib/lineIds";
import { canConvert, type Fx } from "@/components/common/itemTable";
import type { CostSource, SyncChange } from "@/lib/quoteMerge";
import type { CustomerQuoteItem, VendorQuoteForImport } from "@/lib/types";

export type MergeMode = "append" | "replace";

/** 견적 합계 — 3단계 받은 견적 화면의 Total 과 같은 기준(원가×수량, 합계에서 빠지는 옵션·대안 줄 제외). */
function quoteTotal(items: VendorQuoteForImport["items"]): number {
  return countedItems(items || []).reduce((s, it) => s + Number(it.cost_price || 0) * Number(it.qty || 1), 0);
}

function fmtTotal(v: number, cur: string): string {
  const dec = (cur || "").toUpperCase() === "KRW" ? 0 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

export default function VendorQuoteMergeModal({
  quotes,
  items,
  costCurrency,
  fx,
  onLoad,
  onClose,
}: {
  quotes: VendorQuoteForImport[];
  /** 지금 품목표에 실려 있는 줄 — 이미 부른 견적에 배지를 달고, 기본 방식을 정한다. */
  items: CustomerQuoteItem[];
  /** 이 견적서의 원가 통화. 다른 통화의 견적은 이 통화로 환산해 싣는다. */
  costCurrency: string;
  /** 견적의 환산 기준(USD↔KRW + 통화별 교차환율) — 이 기준으로 바꿀 수 있는 통화만 싣는다. */
  fx: Fx;
  onLoad: (ids: number[], mode: MergeMode) => void;
  onClose: () => void;
}) {
  const rows = items.filter((it) => String(it.row_kind || "") !== "option");
  const hasItems = rows.length > 0;
  // 딜 품목으로 미리 깔아 둔 빈 줄(원가 0·출처 없음)뿐이면 갈아 끼우기가 맞다 — 그 줄들은
  // 지킬 값이 아직 없다. 값이 실린 표에서는 붙이기가 기본이다(먼저 부른 견적을 지킨다).
  const seedOnly = hasItems && rows.every((it) => !Number(it.src_vq_id || 0) && !Number(it.cost_price || 0));
  const [mode, setMode] = useState<MergeMode>(hasItems && !seedOnly ? "append" : "replace");
  // 아무것도 골라 두지 않는다 — 무엇을 싣는지는 사람이 정한다.
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const cur = (costCurrency || "USD").toUpperCase();

  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const chosen = quotes.filter((q) => picked.has(q.id));
  const lines = chosen.reduce((n, q) => n + q.items.length, 0);
  // 환산할 수 없는 통화(USD·KRW 밖)는 숫자가 그대로 통과해 조용히 틀린 원가가 된다.
  // 환율이 아직 없는 외화 — 막지 않는다. 실을 때 그날 매매기준율을 받아 오고, Pricing 에서 고칠 수 있다.
  const fresh = chosen.filter((q) => !canConvert(q.currency, cur, fx));
  const converted = chosen.filter((q) => canConvert(q.currency, cur, fx) && (q.currency || "").toUpperCase() !== cur);

  return (
    <Modal title="Load vendor quotes" onClose={onClose} maxWidth={980}>
      <div className="vqm">
        <p className="vqm-lead">
          Pick every vendor quote whose prices belong in this quotation. A line still waiting for a
          price is filled in place; a line another vendor already priced is left as it is. Lines
          from the same vendor — alternatives, or a second quote with a different spec — are all
          added.
        </p>

        <div className="table-wrap">
          <table className="mini vqm-table">
            <thead>
              <tr>
                <th className="vqm-chk" />
                <th className="vqm-fit">Received</th>
                <th className="vqm-vendor">Vendor</th>
                <th className="vqm-fit">Quote No.</th>
                {/* 같은 공급사가 여러 장 보낸 딜에서 어느 견적인지 가리는 열 — 견적이 값을 준 라인. */}
                <th className="vqm-lines">Lines</th>
                <th className="vqm-fit num">Items</th>
                <th className="vqm-fit num">Total</th>
                <th className="vqm-fit">In this quotation</th>
              </tr>
            </thead>
            <tbody>
              {quotes.length === 0 ? (
                <tr><td colSpan={8} className="vqm-empty">No vendor quote has been received for this deal yet.</td></tr>
              ) : quotes.map((q) => {
                const loaded = hasSource(items, q.id);
                return (
                  <tr key={q.id} onClick={() => toggle(q.id)}>
                    <td className="vqm-chk">
                      <input
                        type="checkbox"
                        checked={picked.has(q.id)}
                        onChange={() => toggle(q.id)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </td>
                    <td className="vqm-fit">{q.received_date || "—"}</td>
                    <td className="vqm-vendor"><VendorName name={q.vendor} /></td>
                    <td className="vqm-fit">{q.vendor_quote_no || "—"}</td>
                    <td className="vqm-lines">
                      {(() => {
                        const ls = compactLids(q.items.filter((it) => String(it.row_kind || "") !== "option")
                          .flatMap((it) => (it.lids?.length ? it.lids : [it.lid])));
                        return ls ? <span title={ls}>{ls}</span> : <span className="muted">—</span>;
                      })()}
                    </td>
                    <td className="vqm-fit num">{q.items.length}</td>
                    <td className="vqm-fit num">
                      {(() => { const t = quoteTotal(q.items); return t ? fmtTotal(t, q.currency) : "—"; })()}
                      <span className="vqm-cur">{(q.currency || "").toUpperCase()}</span>
                    </td>
                    <td className="vqm-fit">
                      {loaded
                        ? <span className="vqm-tag on">Already loaded</span>
                        : <span className="vqm-tag">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="vqm-mode">
          <label>
            <input type="radio" checked={mode === "append"} onChange={() => setMode("append")} />
            <b>Append</b> — keep what is in the list; rows waiting for a price are filled in place
          </label>
          <label>
            <input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} />
            <b>Replace</b> — clear the list first
          </label>
        </div>

        {converted.length > 0 ? (
          <p className="vqm-note">
            {converted.map((q) => `${q.vendor} (${(q.currency || "").toUpperCase()})`).join(" · ")} will be
            converted to {cur} at the FX rate on the Pricing band. The vendor&apos;s own figure is kept on
            each line, so changing the rate re-converts it.
          </p>
        ) : null}
        {chosen.length > 1 ? (
          <p className="vqm-note">
            Terms (Incoterms · Place · Payment …) are copied only where every picked quote says the
            same thing — where they differ, the customer must still see one, so set those below.
          </p>
        ) : null}
        {fresh.length > 0 ? (
          <p className="vqm-note">
            No rate yet for {[...new Set(fresh.map((q) => (q.currency || "").toUpperCase()))].join(" · ")} —
            today&apos;s market rate (to USD) is fetched when you load, and shows on the Pricing band
            where you can change it.
          </p>
        ) : null}

        <div className="form-actions">
          <span className="vqm-count">
            {chosen.length} quote(s) · {lines} line(s)
          </span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            disabled={chosen.length === 0}
            onClick={() => onLoad(chosen.map((q) => q.id), mode)}
          >
            {mode === "replace" ? "Replace item list" : "Add to item list"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** 품목표 위에 서는 출처 띠 — 이 견적의 원가가 어디서 왔는지, 각각 몇 줄·얼마인지.
 *  합쳐 담을 수 있게 된 뒤로는 "이 견적서의 매입처"가 한 곳이 아니므로, 그 사실이
 *  화면 어딘가에 늘 보여야 한다. ×를 누르면 그 출처의 줄만 통째로 걷힌다. */
export function QuoteSourceBand({
  sources,
  manual,
  legacy,
  costCurrency,
  onDrop,
  discounts,
  onApplyDiscount,
  onOpen,
  onSync,
  disabled,
}: {
  sources: CostSource[];
  /** 출처가 적혀 있지 않은 줄 수(손으로 친 줄·옛 견적). */
  manual: number;
  /** 문서에만 걸려 있고 어느 줄에도 닿지 않은 옛 링크 — 그래도 어느 견적을 보고 만든
   *  견적서인지는 말해 줘야 한다(줄과 맞지 않으면 값까지 옮겨 적을 수는 없다). */
  legacy?: { vendor: string; vq_no: string } | null;
  costCurrency: string;
  onDrop?: (vqId: number) => void;
  /** 받은 견적별 총액 할인율(%) — 3단계 Summary 의 Discount. */
  discounts?: Record<number, number>;
  /** 그 할인을 이미 실린 줄의 원가에 입힌다. */
  onApplyDiscount?: (vqId: number, pct: number) => void;
  onOpen?: () => void;
  /** 3단계에서 고친 L번호·품명·납기·Remark 를 다시 가져온다(값은 그대로). */
  onSync?: () => void;
  disabled?: boolean;
}) {
  if (sources.length === 0 && manual === 0 && !legacy) return null;
  const cur = (costCurrency || "USD").toUpperCase();
  return (
    <div className="qsb">
      <span className="qsb-t">Cost sources</span>
      {sources.map((s) => (
        <span key={s.vq_id} className="qsb-chip" title={`${s.lines} line(s) · ${Math.round(s.cost).toLocaleString()} ${cur}`}>
          <VendorName name={s.vendor} />
          <span className="qsb-no">{s.vq_no || "—"}</span>
          <span className="qsb-n">{s.lines} line{s.lines === 1 ? "" : "s"}</span>
          <span className="qsb-amt">{Math.round(s.cost).toLocaleString()} {cur}</span>
          {(() => {
            // 3단계에서 협의한 총액 할인 — 원가에 들어갔는지 말하고, 안 들어갔으면 넣는 단추.
            const pct = discounts?.[s.vq_id] || 0;
            if (!pct) return null;
            if (s.discounted >= s.lines)
              return (
                <span className="qsb-disc" title={`The vendor's ${pct}% discount (stage 3) is included in these costs`}>
                  −{pct}% incl.
                </span>
              );
            return onApplyDiscount && !disabled ? (
              <button
                type="button"
                className="qsb-disc-btn"
                title={`This vendor quote has a ${pct}% discount (stage 3 Summary) that is not in these costs yet. Apply it — costs and prices drop, margins stay.`}
                onClick={() => onApplyDiscount(s.vq_id, pct)}
              >
                Apply −{pct}% discount
              </button>
            ) : (
              <span className="qsb-disc warn" title={`The vendor's ${pct}% discount is not in these costs`}>−{pct}% not applied</span>
            );
          })()}
          {onDrop && !disabled ? (
            <button
              type="button"
              className="qsb-x"
              title="Remove every line that came from this vendor quote"
              onClick={() => onDrop(s.vq_id)}
            >
              ×
            </button>
          ) : null}
        </span>
      ))}
      {legacy ? (
        <span
          className="qsb-chip qsb-chip--legacy"
          title="This quotation is linked to that vendor quote, but none of its lines match the ones below — the prices here were edited or typed in."
        >
          <VendorName name={legacy.vendor} />
          <span className="qsb-no">{legacy.vq_no || "—"}</span>
          <span className="qsb-n">linked</span>
        </span>
      ) : null}
      {manual > 0 ? (
        <span
          className="qsb-chip qsb-chip--manual"
          title="Lines with no vendor quote behind them — typed by hand, waiting for a price, or loaded before cost sources were recorded"
        >
          No source · {manual} line{manual === 1 ? "" : "s"}
        </span>
      ) : null}
      {onSync && !disabled && sources.length > 0 ? (
        <button
          type="button"
          className="btn sm qsb-add"
          onClick={onSync}
          title="Bring over Line IDs, descriptions, lead times and remarks edited in stage 3 — prices and margins stay as they are"
        >
          ⟳ Sync from vendor quotes
        </button>
      ) : null}
      {onOpen && !disabled ? (
        <button type="button" className="btn sm qsb-add" onClick={onOpen}>+ Vendor quote</button>
      ) : null}
    </div>
  );
}

const SYNC_LABEL: Record<string, string> = {
  lid: "Line", lids: "Covers", description: "Description", lead_time: "Lead time", remark: "Remark",
};

/** 출처 다시 맞추기 미리보기 — 바뀔 줄을 먼저 보이고, 고른 줄만 입힌다. */
export function SourceSyncModal({
  changes,
  unmatched,
  missing,
  rowNo,
  onApply,
  onClose,
}: {
  changes: SyncChange[];
  unmatched: number;
  missing: number;
  /** items 인덱스 → 화면의 No.(옵션 행을 뺀 번호). */
  rowNo: (index: number) => number;
  onApply: (picked: SyncChange[]) => void;
  onClose: () => void;
}) {
  // 경고가 붙은 줄(다른 줄과 L번호가 겹침)은 기본으로 빼 둔다 — 합계가 바뀌는 변경이다.
  const [on, setOn] = useState<Set<number>>(() => new Set(changes.filter((c) => !c.warn).map((c) => c.index)));
  const flip = (i: number) =>
    setOn((prev) => {
      const next = new Set(prev);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  const picked = changes.filter((c) => on.has(c.index));
  return (
    <Modal title="⟳ Sync from vendor quotes" onClose={onClose} form maxWidth={860}>
      <p className="muted" style={{ marginTop: 0 }}>
        Text fields edited in stage 3 since these lines were loaded. Prices, margins and quantities are not touched.
      </p>
      {changes.length === 0 ? (
        <div className="state">Everything is already in line with the vendor quotes.</div>
      ) : (
        <div className="sync-list">
          {changes.map((c) => (
            <label key={c.index} className={`sync-row${on.has(c.index) ? " on" : ""}${c.warn ? " warn" : ""}`}>
              <input type="checkbox" checked={on.has(c.index)} onChange={() => flip(c.index)} />
              <div className="sync-body">
                <div className="sync-head">
                  <b>Row {rowNo(c.index)}</b>
                  <span className="muted"> · <VendorName name={c.vendor} /> {c.vq_no}</span>
                </div>
                {c.fields.map((f) => (
                  <div key={f.key} className="sync-field">
                    <span className="sync-k">{SYNC_LABEL[f.key] || f.key}</span>
                    <span className="sync-from">{f.from || "—"}</span>
                    <span className="sync-arrow">→</span>
                    <span className="sync-to">{f.to || "—"}</span>
                  </div>
                ))}
                {c.warn ? <div className="sync-warn">⚠ {c.warn}</div> : null}
              </div>
            </label>
          ))}
        </div>
      )}
      {unmatched > 0 || missing > 0 ? (
        <p className="muted" style={{ fontSize: 12 }}>
          {unmatched > 0 ? `${unmatched} line(s) could not be matched to a vendor quote line (part no. and description both changed). ` : ""}
          {missing > 0 ? `${missing} line(s) come from a vendor quote that no longer exists.` : ""}
        </p>
      ) : null}
      <div className="form-actions">
        <button className="btn primary" disabled={!picked.length} onClick={() => onApply(picked)}>
          Apply {picked.length} row{picked.length === 1 ? "" : "s"}
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
