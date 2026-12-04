"use client";

/**
 * Finance 캘린더의 할 일 — 돈이 오가지 않아도 놓치면 안 되는 기한(세무 신고, 세무사 자료 전달).
 *
 * 입출금(파랑·주황)과 섞이지 않게 녹색 계열로, 칸 맨 위에 선다. 체크박스는 그 회차만 완료로
 * 바꾼다(반복 항목의 다음 달 회차는 그대로 남는다). 제목을 누르면 편집 창 — 거기서 완료일을
 * 고쳐 적거나, 반복 규칙·알림 시점을 바꾸거나 지운다. 세무 기본 세트는 한 번에 등록하고,
 * 이미 넣은 것은 다시 넣지 않는다(서버가 preset 열쇠로 막는다).
 */
import { useEffect, useState } from "react";
import Modal from "@/components/common/Modal";
import {
  addFinanceTaskPresets,
  createFinanceTask,
  deleteFinanceTask,
  fetchFinanceTaskPresets,
  fetchFinanceTasks,
  markFinanceTask,
  updateFinanceTask,
  type FinanceTask,
  type FinanceTaskOccurrence,
  type FinanceTaskPreset,
  type FinanceTaskSave,
} from "@/lib/api";

const CATEGORIES = ["Tax", "Accounting", "Payroll", "Other"];
const RECUR: { value: FinanceTask["recurrence"]; label: string }[] = [
  { value: "none", label: "One-off" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
];
const RECUR_LABEL: Record<string, string> = { none: "One-off", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" };

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** 캘린더 칸 안의 할 일 한 줄 — 체크박스(이 회차 완료) + 제목(누르면 편집 창). */
export function TaskChip({
  t,
  onOpen,
  onChanged,
}: {
  t: FinanceTaskOccurrence;
  onOpen: (t: FinanceTaskOccurrence) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      await markFinanceTask(t.task_id, !t.done, t.recurrence === "none" ? undefined : t.date);
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={`fin-task${t.done ? " done" : ""}${t.overdue ? " overdue" : ""}`}>
      <input
        type="checkbox"
        checked={t.done}
        disabled={busy}
        onChange={toggle}
        aria-label={`${t.done ? "Reopen" : "Mark done"}: ${t.title}`}
        title={t.done ? `Done${t.done_on ? ` ${t.done_on}` : ""} — untick to reopen` : "Mark this one done"}
      />
      <button
        type="button"
        className="fin-task-title"
        onClick={() => onOpen(t)}
        title={[
          `Task · ${t.title}`,
          t.assignee ? `by ${t.assignee}` : "",
          RECUR_LABEL[t.recurrence],
          t.done ? `done ${t.done_on}` : t.overdue ? "overdue" : "",
        ].filter(Boolean).join(" · ")}
      >
        {t.title}
      </button>
    </div>
  );
}

const EMPTY: FinanceTaskSave = {
  title: "",
  category: "Tax",
  assignee: "",
  due_date: "",
  recurrence: "monthly",
  recur_until: "",
  remind_days: 3,
  notes: "",
};

/** 할 일 등록·편집 창. occ 를 주면(캘린더에서 연 회차) 그 회차의 완료 칸이 위에 선다. */
export function TaskModal({
  taskId,
  occ,
  defaultDate,
  onClose,
  onSaved,
}: {
  taskId?: number;
  occ?: FinanceTaskOccurrence;
  defaultDate?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FinanceTaskSave>({ ...EMPTY, due_date: defaultDate || today() });
  const [loaded, setLoaded] = useState(!taskId);
  const [doneOn, setDoneOn] = useState(occ?.done_on || today());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!taskId) return;
    fetchFinanceTasks()
      .then((d) => {
        const t = d.rows.find((r) => r.id === taskId);
        if (t) {
          setForm({
            title: t.title, category: t.category, assignee: t.assignee, due_date: t.due_date,
            recurrence: t.recurrence, recur_until: t.recur_until, remind_days: t.remind_days, notes: t.notes,
          });
        }
        setLoaded(true);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
  }, [taskId]);

  const set = <K extends keyof FinanceTaskSave>(k: K, v: FinanceTaskSave[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr("");
    try {
      await fn();
      onSaved();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  const save = () => run(() => (taskId ? updateFinanceTask(taskId, form) : createFinanceTask(form)));
  const remove = () => {
    if (!taskId) return;
    const many = form.recurrence !== "none";
    if (!confirm(`Delete "${form.title}"${many ? " and all its future dates" : ""}? This cannot be undone.`)) return;
    run(() => deleteFinanceTask(taskId));
  };
  const setDone = (done: boolean) =>
    occ && run(() => markFinanceTask(occ.task_id, done, occ.recurrence === "none" ? undefined : occ.date, doneOn));

  return (
    <Modal title={taskId ? `✓ Task — ${form.title || "…"}` : "✓ New task"} onClose={onClose} form>
      {!loaded ? (
        <div className="state">Loading…</div>
      ) : (
        <>
          {occ ? (
            <div className={`fin-task-occ${occ.done ? " done" : occ.overdue ? " overdue" : ""}`}>
              <span>
                <b>{occ.date}</b>
                {occ.done ? ` — done ${occ.done_on}` : occ.overdue ? " — overdue" : " — not done yet"}
              </span>
              <label className="fin-task-occ-date">
                Done on
                <input type="date" value={doneOn} onChange={(e) => setDoneOn(e.target.value)} />
              </label>
              {occ.done ? (
                <>
                  <button className="btn sm" disabled={busy} onClick={() => setDone(true)}>Save date</button>
                  <button className="btn sm" disabled={busy} onClick={() => setDone(false)}>Reopen</button>
                </>
              ) : (
                <button className="btn sm primary" disabled={busy} onClick={() => setDone(true)}>✓ Mark done</button>
              )}
            </div>
          ) : null}
          <div className="form-grid">
            <div className="form-field" style={{ gridColumn: "1 / -1" }}>
              <label>Title *</label>
              <input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. 부가세 조기환급 자료 → 세무사" />
            </div>
            <div className="form-field">
              <label>Category</label>
              <select value={form.category} onChange={(e) => set("category", e.target.value)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>Who does it</label>
              <input value={form.assignee} onChange={(e) => set("assignee", e.target.value)} placeholder="e.g. 세무사 · SAM_CHO" />
            </div>
            <div className="form-field">
              <label>{form.recurrence === "none" ? "Due date *" : "First due date *"}</label>
              <input type="date" value={form.due_date} onChange={(e) => set("due_date", e.target.value)} />
            </div>
            <div className="form-field">
              <label>Repeat</label>
              <select value={form.recurrence} onChange={(e) => set("recurrence", e.target.value as FinanceTask["recurrence"])}>
                {RECUR.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
            {form.recurrence !== "none" ? (
              <div className="form-field">
                <label>Repeat until</label>
                <input type="date" value={form.recur_until} onChange={(e) => set("recur_until", e.target.value)} />
              </div>
            ) : null}
            <div className="form-field">
              <label>Remind (days before)</label>
              <input
                type="number"
                min={0}
                max={60}
                value={form.remind_days}
                onChange={(e) => set("remind_days", Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
              />
            </div>
            <div className="form-field" style={{ gridColumn: "1 / -1" }}>
              <label>Notes</label>
              <textarea rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="What to prepare, where to file, who to send it to…" />
            </div>
          </div>
          <p className="hint-inline" style={{ display: "block" }}>
            {form.recurrence === "none"
              ? "Shows on the calendar on its due date."
              : `Repeats ${RECUR_LABEL[form.recurrence].toLowerCase()} from the first due date; each date is ticked off on its own.`}{" "}
            The bell reminds you {form.remind_days} day{form.remind_days === 1 ? "" : "s"} before and keeps reminding until it is done.
          </p>
          <div className="form-actions">
            <button className="btn primary" disabled={busy || !form.title.trim() || !form.due_date} onClick={save}>
              {taskId ? "Save" : "Add"}
            </button>
            <button className="btn" onClick={onClose}>Cancel</button>
            {taskId ? <button className="btn danger" disabled={busy} onClick={remove}>Delete</button> : null}
            {err ? <span className="action-err">{err}</span> : null}
          </div>
        </>
      )}
    </Modal>
  );
}

/** 세무 기본 세트 — 12월 결산 법인의 법정 기한. 고른 것만 반복 할 일로 등록한다. */
export function TaxPresetsModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<FinanceTaskPreset[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    fetchFinanceTaskPresets()
      .then((d) => {
        setRows(d.rows);
        setPicked(new Set(d.rows.filter((r) => r.default && !r.added).map((r) => r.key)));
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
  }, []);

  const when = (r: FinanceTaskPreset) => {
    if (r.recurrence === "monthly") return `Every month, ${r.day}th`;
    const m = r.months.map((x) => `${x}/${r.day}`).join(" · ");
    return r.recurrence === "quarterly" ? `Quarterly — ${m}` : `Every year — ${m}`;
  };

  async function add() {
    setBusy(true);
    setErr("");
    try {
      await addFinanceTaskPresets(Array.from(picked));
      onSaved();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="🗓 Tax calendar presets" onClose={onClose} form>
      <p className="hint-inline" style={{ display: "block", marginTop: 0 }}>
        Statutory deadlines for a company with a December year-end. Tick the ones you need — each becomes a
        repeating task you can edit afterwards (date, who does it, reminder). When a deadline falls on a weekend or
        holiday the real deadline moves to the next working day; the calendar keeps the nominal date, so you are
        reminded early rather than late.
      </p>
      {!rows ? (
        err ? <div className="action-err">{err}</div> : <div className="state">Loading…</div>
      ) : (
        <div className="fin-preset-list">
          {rows.map((r) => (
            <label key={r.key} className={`fin-preset${r.added ? " added" : ""}`}>
              <input
                type="checkbox"
                disabled={r.added}
                checked={r.added || picked.has(r.key)}
                onChange={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (!n.delete(r.key)) n.add(r.key);
                    return n;
                  })
                }
              />
              <span className="fin-preset-body">
                <b>{r.title}</b>
                <span className="fin-preset-when">
                  {when(r)} · next {r.first_due}
                  {r.added ? " · already added" : ""}
                </span>
                <small>{r.notes}</small>
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="form-actions">
        <button className="btn primary" disabled={busy || picked.size === 0} onClick={add}>
          Add {picked.size || ""} task{picked.size === 1 ? "" : "s"}
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
        {err && rows ? <span className="action-err">{err}</span> : null}
      </div>
    </Modal>
  );
}
