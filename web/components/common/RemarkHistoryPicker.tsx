"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchRemarkHistory, type RemarkHistoryRow } from "@/lib/api";

const KIND_LABEL: Record<string, string> = { QTN: "Quotation", PO: "P/O", ORD: "Customer P/O", VQ: "Vendor quote" };
const norm = (v: string) => v.split(/\s+/).join(" ").trim().toLowerCase();

/* "이전 문서에서 Remark 불러오기" — 이 프로젝트의 견적·발주서 등에 적힌 Remark 줄을 골라 더한다.
   열 때마다 새로 받는다(서버 집계 캐시는 문서 저장 시 무효화). 이미 적힌 줄은 "Added". */
export default function RemarkHistoryPicker({
  rfqId,
  current,
  onAdd,
}: {
  /** 이 프로젝트(딜) 문서에서만 모은다. */
  rfqId: number;
  /** 지금 칸에 적힌 줄 — 같은 문장은 다시 넣지 않는다. */
  current: string[];
  onAdd: (lines: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<RemarkHistoryRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<string>("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setErr(null);
    fetchRemarkHistory(rfqId)
      .then((r) => alive && setRows(r))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "Load failed"));
    return () => {
      alive = false;
    };
  }, [open, rfqId]);

  const have = useMemo(() => new Set(current.map(norm)), [current]);
  const kinds = useMemo(() => [...new Set((rows ?? []).flatMap((r) => r.kinds))], [rows]);
  const shown = useMemo(() => {
    const words = norm(q).split(" ").filter(Boolean);
    return (rows ?? []).filter(
      (r) => (!kind || r.kinds.includes(kind)) && words.every((w) => r.text.toLowerCase().includes(w)),
    );
  }, [rows, q, kind]);

  function close() {
    setOpen(false);
    setPicked(new Set());
    setQ("");
  }

  function toggle(text: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(text)) n.delete(text);
      else n.add(text);
      return n;
    });
  }

  if (!open) {
    return (
      <button type="button" className="btn sm" title="Pick remark lines used on this project's quotations / P/Os" onClick={() => setOpen(true)}>
        Load previous remarks
      </button>
    );
  }

  return (
    <div className="rmk-pick">
      <div className="rmk-pick-head">
        <b>Remarks used in this project</b>
        <input
          className="rmk-pick-q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search…"
          aria-label="Search remarks"
          autoFocus
        />
        <span className="rmk-pick-kinds">
          <button type="button" className={"rmk-chip" + (!kind ? " on" : "")} onClick={() => setKind("")}>All</button>
          {kinds.map((k) => (
            <button key={k} type="button" className={"rmk-chip" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>
              {KIND_LABEL[k] ?? k}
            </button>
          ))}
        </span>
        <span className="rmk-pick-btns">
          <button
            type="button"
            className="btn sm primary"
            disabled={!picked.size}
            onClick={() => {
              // 고른 순서가 아니라 목록 순서대로 넣는다.
              onAdd((rows ?? []).map((r) => r.text).filter((t) => picked.has(t)));
              close();
            }}
          >
            Add selected{picked.size ? ` (${picked.size})` : ""}
          </button>
          <button type="button" className="btn sm" onClick={close}>Close</button>
        </span>
      </div>
      {err ? <span className="action-err">{err}</span> : null}
      {!rows && !err ? <div className="muted rmk-pick-empty">Loading…</div> : null}
      {rows && !shown.length ? <div className="muted rmk-pick-empty">No remarks in this project yet.</div> : null}
      {shown.length ? (
        <ul className="rmk-pick-list">
          {shown.map((r) => {
            const added = have.has(norm(r.text));
            return (
              <li key={r.text} className={added ? "added" : ""}>
                <label>
                  <input
                    type="checkbox"
                    disabled={added}
                    checked={added || picked.has(r.text)}
                    onChange={() => toggle(r.text)}
                  />
                  <span className="rmk-pick-text">{r.text}</span>
                </label>
                <span className="rmk-pick-meta">
                  {added ? "Added · " : ""}
                  {r.kinds.map((k) => KIND_LABEL[k] ?? k).join(", ")}
                  {r.n > 1 ? ` · ×${r.n}` : ""}
                  {r.last ? ` · ${r.last}` : ""}
                  {r.doc ? ` · ${r.doc}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
