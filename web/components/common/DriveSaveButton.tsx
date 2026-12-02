"use client";

import { useEffect, useState } from "react";
import { fetchRfqDriveFolder } from "@/lib/api";
import { openDriveSave, type DriveSaveRequest } from "@/lib/driveSave";

/** 저장본을 지금 드라이브 연결 폴더에 남기는 단추 — 고친 것 없이도(읽기 화면에서도) 누를 수 있다.
 *  견적(02 QTN)·발주서(03 PO)·PI/CI/PL(04 INV) 공통. 폴더 확인을 기다리지 않고 바로 선다
 *  (서버가 늦게 답하면 단추가 안 보이던 문제) — 폴더가 연결돼 있지 않으면 흐리게, 드라이브
 *  연동이 꺼진 서버에서만 숨는다. */
export default function DriveSaveButton({
  rfqId,
  build,
  folder = "02 QTN",
  disabled,
}: {
  rfqId?: number | null;
  build: () => DriveSaveRequest;
  /** 툴팁에 보일 저장 위치. */
  folder?: string;
  disabled?: boolean;
}) {
  const [state, setState] = useState<"checking" | "ready" | "nofolder" | "off">("checking");
  useEffect(() => {
    let alive = true;
    setState("checking");
    if (!rfqId) { setState("nofolder"); return; }
    fetchRfqDriveFolder(rfqId)
      .then((r) => { if (alive) setState(!r.enabled ? "off" : r.folder_url ? "ready" : "nofolder"); })
      .catch(() => { if (alive) setState("ready"); });   // 확인 실패 — 창이 직접 확인한다
    return () => { alive = false; };
  }, [rfqId]);
  if (state === "off") return null;
  const noFolder = state === "nofolder";
  return (
    <button
      type="button"
      className="btn drive-save-btn"
      disabled={disabled || noFolder || !rfqId}
      onClick={() => openDriveSave(build())}
      title={noFolder
        ? "No Google Drive folder is linked to this project — link or create one with 📁 Folder at the top"
        : `Save the last saved version to the project's Google Drive folder (${folder})`}
    >
      📁 Save to Drive
    </button>
  );
}
