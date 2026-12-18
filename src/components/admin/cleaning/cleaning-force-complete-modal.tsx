"use client";

// 관리자 청소 콘솔 — 강제 완료 확인 모달(콘솔의 유일한 변경 액션).
// 관리자가 실제 종료 시각을 입력하면 started_at → 입력 시각이 기록되는 소요 시간을 정하고,
// 누구를 대신해 완료 처리하는지 고르며, 메모를 남길 수 있다. clean-views.js 의 modal() 을 따른다.
// 데이터는 2026-07-14 부터 실제 데이터(src/lib/admin-cleaning.ts) — onConfirm 의 결과가
// ForceCompleteCleaningInput(src/app/admin/cleaning/actions.ts)에 1:1 로 대응하므로 부모가 그 값으로
// 서버 액션을 바로 호출할 수 있다.
import { useState } from "react";
import { Clock, ShieldCheck, X } from "lucide-react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminTimePicker } from "@/components/admin/shared/admin-time-picker";
import type { AdminCleaningTask } from "@/lib/admin-cleaning";
import type { Locale } from "@/lib/i18n";
import { forceCompleteDefaultStaff } from "@/lib/cleaning-assign/room-rules";
import { toMin, type CleaningTaskType } from "./cleaning-console-data";
import {
  StatusPill,
  buildingLabelOf,
  durLabel,
  staffLabelOf,
  typeLabel,
  type ConsoleCopy,
  type StaffDirectory,
} from "./cleaning-console-shared";
import { useRoomPlaceLabel } from "@/components/shared/building-names";

export type ForceCompleteResult = {
  sessionId: string | null;
  /**
   * canonical `cleaning_sessions.room_label` (예: "아라키초A 501_2").
   * 카드에 보이는 `task.room` 은 아라키초 서브유닛이 축약된 표시용 값이라 저장에 쓰면
   * 모바일 청소 큐와 매칭이 깨진다 — 반드시 canonical 라벨을 보낸다.
   */
  sessionRoomLabel: string;
  taskType: CleaningTaskType;
  staffId: string;
  start: string;
  end: string;
  note: string;
};

type ForceCompleteModalProps = {
  task: AdminCleaningTask;
  nowLabel: string;
  t: ConsoleCopy;
  locale: Locale;
  buildingLabels: Record<string, string>;
  staffDirectory: StaffDirectory;
  pending?: boolean;
  onCancel: () => void;
  onConfirm: (result: ForceCompleteResult) => void;
};

export function CleaningForceCompleteModal({
  task,
  nowLabel,
  t,
  locale,
  buildingLabels,
  staffDirectory,
  pending,
  onCancel,
  onConfirm,
}: ForceCompleteModalProps) {
  const bRoom = useRoomPlaceLabel();
  const [start, setStart] = useState(task.start ?? "11:00");
  // 끝낸 시각 모르는 기록(다음 날 「청소했어요」)은 끝 시각을 비워 둔다 — 「지금」을 넣으면 그대로 눌렀을 때 하루를 넘긴
  // 소요가 저장된다(2026-11-02 데모 확인). 관리자가 실제 시각을 골라야 「완료」가 눌린다.
  // 지난 날(`nowLabel` 비어 있음)도 같은 이유로 비운다.
  const [end, setEnd] = useState(task.unmeasured ? "" : nowLabel);
  const [staffId, setStaffId] = useState(() => forceCompleteDefaultStaff(task, (id) => staffDirectory.has(id)));
  const [note, setNote] = useState(task.note ?? "");

  const durMin = toMin(end) != null && toMin(start) != null ? (toMin(end) as number) - (toMin(start) as number) : null;
  const durInvalid = durMin != null && durMin <= 0;
  const durText = durMin != null && durMin > 0 ? durLabel(durMin, t, locale) : "—";

  const staffOptions = [...staffDirectory.values()].sort((a, b) => a.name.localeCompare(b.name, "ko"));

  return (
    <>
      <div className="modal-scrim on" onClick={pending ? undefined : onCancel} />
      <div className="modal on" style={{ width: 520 }}>
        <div className="modal__h">
          <div>
            <div className="modal__kicker">{t.mKicker}</div>
            <div className="modal__t">{t.mTitle}</div>
          </div>
          <button type="button" className="panel__x" disabled={pending} onClick={onCancel} aria-label={t.mCancel}>
            <X />
          </button>
        </div>
        <div className="modal__body" inert={pending}>
          <div className="mrow">
            <span className="mrow__rm">{bRoom(task.room)}</span>
            <div className="mrow__b">
              <div className="mrow__t">
                {buildingLabelOf(task, buildingLabels)} · {typeLabel(task.type, t)}
              </div>
              {task.staffId ? <div className="mrow__s">{staffLabelOf(task.staffId, staffDirectory)}</div> : null}
            </div>
            <StatusPill status={task.status} t={t} />
          </div>

          <div className="fld">
            <label className="fld__l">{t.mStaff}</label>
            <AdmDropdown
              value={staffId}
              onChange={setStaffId}
              placeholder={t.mStaffPh}
              ariaLabel={t.mStaff}
              options={staffOptions.map((s) => ({ value: s.id, label: s.name }))}
            />
          </div>

          <div className="fld2">
            <div className="fld">
              <label className="fld__l">{t.mStartAt}</label>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AdminTimePicker value={start} onChange={setStart} ariaLabel={t.mStartAt} />
                {nowLabel ? (
                  <button type="button" className="tpick__now" onClick={() => setStart(nowLabel)}>
                    <Clock className="ic" aria-hidden="true" />
                    {t.mNowBtn}
                  </button>
                ) : null}
              </div>
            </div>
            <div className="fld">
              <label className="fld__l">{t.mEndAt}</label>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AdminTimePicker value={end} onChange={setEnd} ariaLabel={t.mEndAt} />
                {nowLabel ? (
                  <button type="button" className="tpick__now" onClick={() => setEnd(nowLabel)}>
                    <Clock className="ic" aria-hidden="true" />
                    {t.mNowBtn}
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mdur">
            <Clock className="ic" aria-hidden="true" />
            {t.mDurLabel} · <b>{durText}</b>
            {durInvalid ? <span role="alert" style={{ marginLeft: 8, color: "#c4364b" }}>{t.mDurInvalid}</span> : null}
          </div>

          <div className="fld">
            <label className="fld__l">{t.mNote}</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t.mNotePh} />
          </div>
        </div>
        <div className="modal__foot">
          <span className="modal__foot-note">
            <ShieldCheck className="ic" aria-hidden="true" />
            {t.mFootNote}
          </span>
          <div style={{ display: "flex", gap: 9 }}>
            <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={pending}>
              {t.mCancel}
            </button>
            <button
              type="button"
              className="btn btn--pri"
              disabled={!staffId || pending || durMin == null || durMin <= 0}
              onClick={() =>
                onConfirm({
                  sessionId: task.sessionId,
                  sessionRoomLabel: task.sessionRoomLabel,
                  taskType: task.type,
                  staffId,
                  start,
                  end,
                  note,
                })
              }
            >
              {t.mConfirm}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
