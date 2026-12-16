"use server";

import { revalidatePath } from "next/cache";
import { requireAdminSession } from "@/lib/admin-session";
import { logCleaningActivity } from "@/lib/cleaning-activity";
import { signalCleaningAssignChange } from "@/lib/cleaning-assign/live";
import {
  getAdminCleaningHistory,
  type AdminCleaningHistoryItem,
  type AdminCleaningStatus,
} from "@/lib/admin-cleaning";
import {
  canForceCompleteCleaning,
  getCleaningOperatingDateKey,
  pickForceCompleteTarget,
  resolveForceCompleteDate,
} from "@/lib/cleaning";
import {
  buildAdminExportMeta,
  compactRangePart,
  type AdminExportMeta,
} from "@/lib/admin-export-meta";
import {
  buildAdminTableWorkbookBase64,
  type AdminTableColumn,
  type AdminTableExportRow,
  type AdminTableSheet,
} from "@/lib/admin-table-workbook";
import { buildAdminTableReportHtml } from "@/lib/admin-table-report";
import type { AdminReportExportResult, AdminWorkbookExportResult } from "@/lib/admin-export-result";
import { getDictionary, type Locale } from "@/lib/i18n";
import {
  buildSessionRoomLabel,
  getCanonicalPropertyName,
  getCanonicalRoomLabel,
  localizeRoomPlaceLabel,
} from "@/lib/room-label-normalization";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { forceCompleteProgressNotice, scheduleCleaningProgress } from "@/lib/notifications/sources/activity-feed";
import { memberCapabilities } from "@/lib/capabilities-server";
import { isUnmeasuredSession } from "@/lib/cleaning-unmeasured";
import { roomWriteErrorKind, sessionRoomKeyOf } from "@/lib/cleaning-assign/room-key";
import { forceCompleteEndAllowed } from "@/lib/cleaning-assign/room-rules";
import {
  buildForceCompleteSnapshot,
  decideForceCompleteUndo,
  forceCompleteExpectedStale,
  forceCompleteRedoInput,
  forceCompleteUndoActorsOk,
  undoRestoreFailure,
  type ForceCompletePrevRow,
} from "@/lib/cleaning-force-complete-undo";
import { buildActiveRoomCatalog, fetchRoomCatalogRows } from "@/lib/rooms";
// 소요 표기 · 합계는 화면(기록 표 · 모바일 기록)과 같은 함수(lib/cleaning-record-duration) — 취소 · 처리 끝은 「—」이고 합계에 안 들어간다.
import {
  countedCleaningMinutes,
  formatCleaningMinutes,
  historyRowDuration,
  summarizeCleaningDurations,
} from "@/lib/cleaning-record-duration";
import { fmtDate, toMin, type BuildingKey, type CleaningTaskType } from "@/components/admin/cleaning/cleaning-console-data";
import { getSessionBuildingNames, type BuildingNames } from "@/lib/buildings/catalog";

// 기록 탭의 Excel/PDF 내보내기를 받치는 서버 액션. 클라이언트는 원본인
// 이미 필터링된 기록 행(표시 문자열이 아니라 정규 건물/유형 키)을 보내면, 눈에 보이는 모든
// 문자열을 여기서 실행자 본인의 세션 로케일로 변환한다. 그래서 클라이언트가 어떻게 렌더했든
// 내보낸 파일은 항상 로그인한 사용자의 언어와 일치한다. 다른 모든 /admin/* 내보내기도 쓰는
// 공용 관리자 표 내보내기(src/lib/admin-table-workbook.ts / admin-table-report.ts)로 만든다.
// 참고: docs/product/07-cleaning-workflow.md →
// "2026-07-14 청소 기록 내보내기".

export type CleaningHistoryExportRow = {
  date: string; // yyyy-mm-dd
  building: BuildingKey | null;
  buildingRaw: string;
  room: string;
  type: CleaningTaskType;
  staffName: string;
  start: string;
  dur: number | null; // minutes; 진행중/취소 세션은 null
  status: AdminCleaningStatus;
  proxy: boolean;
  closed?: boolean;
  note: string;
};

export type CleaningHistoryWorkbookResult = AdminWorkbookExportResult;
export type CleaningHistoryReportResult = AdminReportExportResult;

export type FetchCleaningHistoryResult =
  | { ok: true; items: AdminCleaningHistoryItem[] }
  | { ok: false; reason: "invalid" | "error" };

// 기록 보드에서 AdminDateRangePicker 로 새 기간을 고를 때마다 호출된다 —
// page.tsx 가 서버에서 미리 불러오는 건 이번 달뿐이므로, 그 밖의 기간은 여기서 가져온다.
export async function fetchAdminCleaningHistory(
  from: string,
  to: string,
): Promise<FetchCleaningHistoryResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return { ok: false, reason: "invalid" };
  }
  const session = await requireAdminSession();
  try {
    const items = await getAdminCleaningHistory(session, { startDate: from, endDate: to });
    return { ok: true, items };
  } catch {
    return { ok: false, reason: "error" };
  }
}

function minToHHMM(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function typeLabelOf(type: CleaningTaskType, t: ReturnType<typeof getDictionary>["cleaning"]["console"]): string {
  if (type === "checkout") return t.tyCheckout;
  if (type === "simple") return t.tySimple;
  if (type === "longstay") return t.tyLongstay;
  return t.tySetup;
}

function cleaningColumns(locale: Locale): AdminTableColumn[] {
  const t = getDictionary(locale).cleaning.console;
  return [
    { key: "date", label: t.colDate, width: 11, printWidth: 8 },
    { key: "building", label: t.building, width: 14, printWidth: 11 },
    { key: "room", label: t.colRoom, width: 10, printWidth: 7 },
    { key: "type", label: t.colType, width: 13, printWidth: 10 },
    { key: "staff", label: t.colStaff, width: 16, printWidth: 12 },
    { key: "start", label: t.colStart, width: 10, printWidth: 7 },
    { key: "end", label: t.colEnd, width: 10, printWidth: 7 },
    { key: "dur", label: t.colDur, width: 11, printWidth: 8, bold: true },
    { key: "status", label: t.colStatus, width: 14, printWidth: 10 },
    { key: "note", label: t.colNote, width: 34, printWidth: 16, wrap: true },
  ];
}

/** 세션 상태(진행중/완료/취소) 문구. 모바일과 같은 사전 키를 쓴다 — 콘솔 네임스페이스에는
 * 아직 취소 문구가 없다. */
function sessionStatusLabelOf(
  status: AdminCleaningStatus,
  dictionary: ReturnType<typeof getDictionary>,
): string {
  if (status === "progress") return dictionary.cleaning.records.status.in_progress;
  if (status === "cancelled") return dictionary.cleaning.records.status.cancelled;
  if (status === "pending") return dictionary.cleaning.console.stPending;
  return dictionary.cleaning.records.status.completed;
}

function cleaningTableRows(
  rows: CleaningHistoryExportRow[],
  locale: Locale,
  localeTag: string,
  buildingLabels: BuildingNames,
): AdminTableExportRow[] {
  const dictionary = getDictionary(locale);
  const t = dictionary.cleaning.console;

  return rows.map((r) => {
    const startMin = toMin(r.start) ?? 0;
    const counted = countedCleaningMinutes(historyRowDuration(r));
    // "상태" 열은 실제 세션 상태를 쓴다. 정상/대리 완료는 상태가 아니라 완료 유형이라
    // 담당자 셀에 함께 표기한다(화면의 대리 완료 태그와 같은 축).
    const staffLabel = r.staffName || "—";
    return {
      date: fmtDate(r.date, localeTag),
      // 회사 데이터 키라 `toString` 같은 물려받은 속성에 걸리지 않게 자기 키만 본다.
      building: (r.building && Object.hasOwn(buildingLabels, r.building) ? buildingLabels[r.building] : null) ?? r.buildingRaw,
      // 독채(오쿠보 · 사노)는 객실 이름이 한국어 건물 이름이다(2026-10-23).
      room: localizeRoomPlaceLabel(r.room, buildingLabels),
      type: typeLabelOf(r.type, t),
      staff: r.closed ? `${staffLabel} · ${t.stClosed}` : r.proxy ? `${staffLabel} · ${t.stProxy}` : staffLabel,
      start: r.start,
      end: counted == null ? "—" : minToHHMM(startMin + counted),
      dur: counted == null ? "—" : formatCleaningMinutes(counted, locale, { hour: t.unitHour, min: t.unitMin }),
      status: sessionStatusLabelOf(r.status, dictionary),
      note: r.note,
    };
  });
}

function cleaningSheet(
  rows: CleaningHistoryExportRow[],
  meta: AdminExportMeta,
  from: string,
  to: string,
  buildingNames: BuildingNames,
): AdminTableSheet {
  const t = getDictionary(meta.locale).cleaning.console;
  const { totalMin: totalMinutes } = summarizeCleaningDurations(rows.map(historyRowDuration));
  return {
    sheetName: t.exportTitle,
    title: t.exportTitle,
    rangeLabel: `${fmtDate(from, meta.localeTag)} – ${fmtDate(to, meta.localeTag)}`,
    colNoLabel: meta.shared.colNo,
    totalLabel: meta.shared.exportTotalLabel,
    columns: cleaningColumns(meta.locale),
    rows: cleaningTableRows(rows, meta.locale, meta.localeTag, buildingNames),
    totals: { dur: formatCleaningMinutes(totalMinutes, meta.locale, { hour: t.unitHour, min: t.unitMin }) },
  };
}

export async function exportCleaningHistoryWorkbook(
  rows: CleaningHistoryExportRow[],
  from: string,
  to: string,
): Promise<CleaningHistoryWorkbookResult> {
  const session = await requireAdminSession();
  if (rows.length === 0) return { ok: false, reason: "empty" };

  const meta = buildAdminExportMeta(session);
  const sheet = cleaningSheet(rows, meta, from, to, await getSessionBuildingNames(session, meta.locale));
  const base64 = await buildAdminTableWorkbookBase64({
    orgName: meta.orgName,
    generatedLabel: meta.generatedLabel,
    sheets: [sheet],
  });

  return {
    ok: true,
    filename: `cleaning-history_${compactRangePart(from)}_${compactRangePart(to)}.xlsx`,
    base64,
    rowCount: sheet.rows.length,
  };
}

export async function exportCleaningHistoryReport(
  rows: CleaningHistoryExportRow[],
  from: string,
  to: string,
): Promise<CleaningHistoryReportResult> {
  const session = await requireAdminSession();
  if (rows.length === 0) return { ok: false, reason: "empty" };

  const meta = buildAdminExportMeta(session);
  const sheet = cleaningSheet(rows, meta, from, to, await getSessionBuildingNames(session, meta.locale));
  const html = buildAdminTableReportHtml({
    orgName: meta.orgName,
    generatedLabel: meta.generatedLabel,
    printLabel: meta.shared.exportPrint,
    localeTag: meta.localeTag,
    sheets: [sheet],
  });

  return { ok: true, html, rowCount: sheet.rows.length };
}

// ── 강제완료 (관리자 대리 완료) ─────────────────────────────────────────────
// 콘솔의 유일한 변경 액션. 앱 수준 역할 확인 후 서비스 롤 클라이언트(RLS 우회)로 쓴다.
// 근태 관리자 쓰기 패턴과 같다
// (src/app/admin/attendance/actions.ts 의 attendanceCan + getSupabaseServiceClient) —
// cleaning_sessions UPDATE/INSERT RLS 정책에는 관리자가 다른 직원을 대신하는 분기가 없으므로
// 의도적으로 권한 판단을 RLS 에 맡기지 않는다.

export type ForceCompleteCleaningInput = {
  sessionId: string | null; // 기존 세션 → UPDATE, null(시작된 적 없는 객실) → INSERT
  /**
   * canonical `cleaning_sessions.room_label` — 예: "아라키초A 501_2", 오쿠보처럼 단독 건물은 "오쿠보A".
   * 콘솔 카드가 보여주는 축약 라벨("아라키초A 501")을 저장하면 getCleaningTargets 의 canonical
   * roomKey 와 매칭되지 않아 모바일 큐에 미처리로 남고(중복 청소) 콘솔에는 매칭 안 되는 유령
   * 완료 카드가 생긴다. 아래에서 서버가 한 번 더 canonical 로 정규화한다.
   */
  sessionRoomLabel: string;
  taskType: CleaningTaskType;
  staffId: string;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  note: string;
  /**
   * 콘솔이 보고 있던 운영일(도쿄, YYYY-MM-DD). 과거 날짜 화면에서 강제 완료하면 그날로 저장돼야 한다 —
   * 오늘로 저장하면 오늘 청소 큐에서 같은 방이 「완료」로 빠진다. 기존 세션은 세션의 cleaning_date 를 따른다.
   */
  cleaningDate: string;
  /**
   * 다시 완료(취소 토스트의 「실행 취소」, 2차 점검 1) — 취소가 되살린 줄의 `updated_at`. 있으면 그 뒤 바뀐 줄은 덮지 않는다(`processed`).
   * 보통 강제 완료(모달)는 보내지 않는다.
   */
  expectedUpdatedAt?: string | null;
};

export type ForceCompleteCleaningResult =
  /**
   * `sessionId` · `updatedAt` — 완료한 기록과 그 순간 값. 완료 토스트의 「실행 취소」가 이 둘로 완료 취소를 부른다
   * (그 뒤 바뀐 줄이면 `changed`, 2차 점검 1).
   */
  | { ok: true; sessionId: string; cleaningDate: string; updatedAt: string }
  | { ok: false; reason: "forbidden" | "invalid" | "error" | "processed" | "future" };

function taskTypeToTaskLabel(type: CleaningTaskType): string {
  if (type === "longstay") return "long_stay";
  if (type === "simple") return "simple";
  return "checkout";
}

function tokyoDateTimeIso(dateKey: string, hhmm: string): string | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
  return `${dateKey}T${hhmm}:00+09:00`;
}

/**
 * 클라이언트가 보낸 세션 라벨을 다시 canonical 형태로 정규화한다 — 모바일이 저장하는 값
 * (`${propertyName} ${canonicalRoomLabel}`, src/app/mobile/cleaning/actions.ts)과 정확히 같은
 * 모양이어야 getCleaningTargets / resolveRoomKey 매칭이 성립한다.
 * 새 정규화 규칙을 만들지 않고 room-label-normalization.ts 의 기존 헬퍼만 조합한다.
 */
function canonicalizeSessionRoomLabel(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed.length > 100) return null;

  const spaceIndex = trimmed.indexOf(" ");
  // 공백이 없으면 오쿠보처럼 "건물 = 객실"인 단독 건물 라벨이다.
  const rawProperty = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
  const rawRoom = spaceIndex === -1 ? trimmed : trimmed.slice(spaceIndex + 1);

  const canonicalProperty = getCanonicalPropertyName(rawProperty);
  const canonicalRoom = getCanonicalRoomLabel(canonicalProperty, rawRoom);
  if (!canonicalProperty || !canonicalRoom) return null;

  return buildSessionRoomLabel(canonicalProperty, canonicalRoom);
}

export async function forceCompleteCleaningSession(
  input: ForceCompleteCleaningInput,
): Promise<ForceCompleteCleaningResult> {
  const session = await requireAdminSession();
  if (!canForceCompleteCleaning(session)) {
    return { ok: false, reason: "forbidden" };
  }
  const result = await forceCompleteCore(session, input);
  // 강제 완료는 실패도 남긴다(57 §5). 메모는 있었는지만.
  const room = canonicalizeSessionRoomLabel(input.sessionRoomLabel) ?? input.sessionRoomLabel.slice(0, 100);
  const date = result.ok ? result.cleaningDate : input.cleaningDate;
  await logCleaningActivity(session, "cleaning.force_complete", {
    targetType: "cleaning_session",
    targetId: result.ok ? result.sessionId : input.sessionId,
    targetLabel: room,
    changes: [{ field: "time", before: null, after: `${input.start}–${input.end}`, ...(date ? { subject: { date } } : {}) }],
    metadata: {
      room,
      date: date ?? null,
      staff_user_id: input.staffId,
      task_type: input.taskType,
      has_note: Boolean(input.note),
      created: !input.sessionId,
    },
    ...(result.ok ? {} : { result: "failed" as const, errorCode: result.reason }),
  });
  if (result.ok) {
    const notice = forceCompleteProgressNotice({
      organizationId: session.organization.id,
      actorUserId: session.user.id,
      sessionId: result.sessionId,
      sessionRoomLabel: room,
      cleaningDate: result.cleaningDate,
      today: getCleaningOperatingDateKey(),
    });
    if (notice) scheduleCleaningProgress(notice);
  }
  return result;
}

async function forceCompleteCore(
  session: Awaited<ReturnType<typeof requireAdminSession>>,
  input: ForceCompleteCleaningInput,
): Promise<ForceCompleteCleaningResult> {
  const roomLabel = canonicalizeSessionRoomLabel(input.sessionRoomLabel);
  const viewDate = resolveForceCompleteDate(input.cleaningDate, getCleaningOperatingDateKey());
  if (!input.staffId || !roomLabel || !viewDate) {
    return { ok: false, reason: "invalid" };
  }

  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  // 강제 완료는 **진행 중인 기록을 끝내거나, 기록이 없는 방에 완료 기록을 만드는 것**만 한다(2026-11-02 점검 수정).
  // 예전엔 상태를 보지 않고 덮어써서, 화면이 낡은 사이 직원이 끝낸 기록 · 취소한 기록의 시각 · 담당자가 바뀌었고,
  // 세션 id 없이 보내면 같은 날 · 같은 방에 이미 기록이 있어도 완료 기록이 하나 더 생겼다.
  let cleaningDate = viewDate;
  let sessionId = input.sessionId ?? null;
  let unmeasured = false;
  let unmeasuredAt: string | null = null;
  // 완료 취소용 — 덮어쓰기 직전 값(`admin_complete_snapshot`, 2026-11-25). 새로 만드는 기록이면 null.
  let prevRow: ForceCompletePrevRow | null = null;
  let prevUpdatedAt: string | null = null;
  if (sessionId) {
    const existing = await service
      .from("cleaning_sessions")
      .select(
        "cleaning_date, status, staff_user_id, started_at, completed_at, duration_seconds, notes, completed_by_admin, closed_without_cleaning, updated_at",
      )
      .eq("id", sessionId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!existing.data) return { ok: false, reason: "invalid" };
    // 다시 완료는 취소 직후 그대로일 때만 — 그 사이 직원이 고친 줄을 예전 값으로 덮지 않는다(2차 점검 1).
    if (forceCompleteExpectedStale(existing.data.updated_at, input.expectedUpdatedAt)) return { ok: false, reason: "processed" };
    // 완료 기록은 덮어쓰지 않는다 — 하나만 예외: 알바가 다음 날 「청소했어요」로 닫아 끝낸 시각을 모르는 기록
    // (`isUnmeasuredSession` — 소요 0초 · 끝 시각 = 시작 시각 · 「처리 끝」 아님)은 관리자가 시각을 채운다(2026-11-02 사용자 결정).
    // 1초 안에 끝낸 정상 기록은 끝 시각이 시작과 달라 여기 걸리지 않는다.
    unmeasured = isUnmeasuredSession(existing.data);
    unmeasuredAt = unmeasured ? existing.data.completed_at : null;
    if (existing.data.status === "completed" && !unmeasured) return { ok: false, reason: "processed" };
    cleaningDate = existing.data.cleaning_date;
    // 취소만 남은 방(콘솔 「취소됨」 카드)은 그 기록을 되살리지 않고 아래에서 새 완료 기록을 만든다 — 취소 이력은 남긴다.
    if (existing.data.status === "cancelled") sessionId = null;
    else {
      prevRow = {
        status: existing.data.status as ForceCompletePrevRow["status"],
        staff_user_id: existing.data.staff_user_id,
        started_at: existing.data.started_at,
        completed_at: existing.data.completed_at,
        duration_seconds: existing.data.duration_seconds,
        notes: existing.data.notes,
        completed_by_admin: existing.data.completed_by_admin,
      };
      prevUpdatedAt = existing.data.updated_at;
    }
  }
  // 새 기록(세션 id 없음)일 때만 — 실제 방 키(`room_key`, 배정 방 키와 같은 모양)를 만들고 넣어도 되는지 본다(2026-11-02 점검 C1).
  let roomKey: string | null = null;
  if (!sessionId) {
    // 같은 날 같은 **실제 방**(쉬는 계정 라벨 포함) 기록을 보고 막는다 — 남의 진행 중 기록을 가로채지 않는다(점검 A).
    // 2인 방은 각자 기록이라 그 방에 배정된 직원 몫은 넣을 수 있다(`pickForceCompleteTarget` → `canRecordInRoom`). 같은 순간 직원이
    // 시작하는 경쟁은 DB 트리거 · 유니크 인덱스가 막는다(아래 insert 실패 → processed).
    // 카탈로그 읽기 오류는 막는다 — 카탈로그 없이 만든 방 키는 이름표 없는 새 건물에서 배정 키와 모양이 달라 기록에 틀린 키가 남는다.
    // 세 읽기를 함께 — 그 직원의 그날 배정은 방 키 없이 읽고(몇 줄뿐) 방 키를 안 뒤 메모리에서 맞춘다.
    const [catalogRows, sameDay, staffAssignments] = await Promise.all([
      fetchRoomCatalogRows(organizationId, service),
      service
        .from("cleaning_sessions")
        .select("room_key, room_label, status, staff_user_id, closed_without_cleaning")
        .eq("organization_id", organizationId)
        .eq("cleaning_date", cleaningDate)
        .in("status", ["in_progress", "completed"]),
      service
        .from("cleaning_assignments")
        .select("room_key")
        .eq("organization_id", organizationId)
        .eq("work_date", cleaningDate)
        .eq("user_id", input.staffId),
    ]);
    if (catalogRows.error || sameDay.error || staffAssignments.error) return { ok: false, reason: "error" };
    roomKey = sessionRoomKeyOf(roomLabel, buildActiveRoomCatalog(catalogRows.data));
    const staffAssigned = (staffAssignments.data ?? []).some((row) => row.room_key === roomKey);
    if (pickForceCompleteTarget(sameDay.data ?? [], roomLabel, roomKey, input.staffId, staffAssigned) === "processed") {
      return { ok: false, reason: "processed" };
    }
  }

  const startIso = tokyoDateTimeIso(cleaningDate, input.start);
  const endIso = tokyoDateTimeIso(cleaningDate, input.end);
  if (!startIso || !endIso) {
    return { ok: false, reason: "invalid" };
  }
  // 미래 시각은 거절한다(문서 45 A9) — 아직 안 끝난 청소가 끝난 기록으로 남는다. 미룬 방의 강제 완료는 막지 않는다.
  if (!forceCompleteEndAllowed(endIso, Date.now())) {
    return { ok: false, reason: "future" };
  }
  const durationSeconds = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000);
  // 종료가 시작보다 늦지 않으면 소요 0초 완료 기록이 생긴다 — 서버에서 막는다.
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { ok: false, reason: "invalid" };
  }

  // 직원은 이 조직의 실제 활성 구성원이어야 한다 — 클라이언트가 보낸 id 를 무조건 믿지 않는다.
  const membership = await service
    .from("memberships")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("user_id", input.staffId)
    .eq("status", "active")
    .maybeSingle();
  if (!membership.data) {
    return { ok: false, reason: "invalid" };
  }

  const applied = { staff_user_id: input.staffId, started_at: startIso, completed_at: endIso, notes: input.note || null };

  if (sessionId) {
    const update = service
      .from("cleaning_sessions")
      .update({
        status: "completed",
        staff_user_id: input.staffId,
        started_at: startIso,
        completed_at: endIso,
        duration_seconds: durationSeconds,
        notes: input.note || null,
        completed_by_admin: session.user.id,
        admin_complete_snapshot: buildForceCompleteSnapshot(prevRow, applied),
      })
      .eq("id", sessionId)
      .eq("organization_id", organizationId)
      // 읽은 뒤 그 사이 바뀐 기록(메모 · 시작 시각 등)은 덮어쓰지 않는다 — 스냅샷이 실제 「완료 처리 전」 값이어야 취소가 맞게 되돌린다.
      .eq("updated_at", prevUpdatedAt ?? "");
    const { data: updated, error } = await (unmeasured
      ? update.eq("status", "completed").eq("duration_seconds", 0).eq("closed_without_cleaning", false).eq("completed_at", unmeasuredAt ?? "")
      : update.eq("status", "in_progress")
    ).select("id, updated_at");
    // 담당을 바꿔 완료할 때 그 사람이 이미 그 방 기록이 있거나 그 방에 배정 안 됐는데 남 기록이 있으면 DB 가 막는다(점검 C1) — 이미 처리된 방으로 알린다.
    if (error) return { ok: false, reason: isRoomTakenError(error) ? "processed" : "error" };
    // 0행 = 읽은 뒤 그 사이에 직원이 끝냈거나 취소했다(또는 시각이 이미 채워졌다) — 덮어쓰지 않는다.
    if (!updated || updated.length === 0) return { ok: false, reason: "processed" };
    await afterForceComplete(organizationId);
    return { ok: true, sessionId, cleaningDate, updatedAt: updated[0].updated_at };
  }

  const { data: inserted, error } = await service.from("cleaning_sessions").insert({
    organization_id: organizationId,
    room_key: roomKey,
    room_label: roomLabel,
    task_label: taskTypeToTaskLabel(input.taskType),
    staff_user_id: input.staffId,
    cleaning_date: cleaningDate,
    status: "completed",
    started_at: startIso,
    completed_at: endIso,
    duration_seconds: durationSeconds,
    notes: input.note || null,
    completed_by_admin: session.user.id,
    admin_complete_snapshot: buildForceCompleteSnapshot(null, applied),
  }).select("id, updated_at").single();
  if (error || !inserted) return { ok: false, reason: error && isRoomTakenError(error) ? "processed" : "error" };
  await afterForceComplete(organizationId);
  return { ok: true, sessionId: inserted.id, cleaningDate, updatedAt: inserted.updated_at };
}

export type UndoForceCompleteResult =
  /** `redo` — 취소 토스트의 「실행 취소」가 이 값 그대로 `forceCompleteCleaningSession` 을 다시 부른다. */
  | { ok: true; redo: ForceCompleteCleaningInput }
  | { ok: false; reason: "forbidden" | "invalid" | "expired" | "changed" | "busy" | "error" };

/**
 * 관리자 대리 완료 취소(2026-11-25 사용자 결정) — **오늘 · 관리자가 완료 처리한 기록만**, 완료 처리 전 상태로 되돌린다.
 * 진행 중이던 기록은 진행 중으로(담당 · 시작 시각 · 메모 복원), 관리자가 없던 자리에 만든 기록은 **지운다**(사용자 허용).
 * 권한은 강제 완료와 같다(`cleaning.force_complete`). 판정은 `decideForceCompleteUndo` 한 곳.
 * `expectedUpdatedAt` 은 **화면이 본** 줄의 `updated_at`(카드 · 강제 완료 결과, 2차 점검 1) — 패널을 연 뒤 메모 등이
 * 바뀌었으면 `changed` 로 거절하고, 쓰기도 그 값일 때만 한다(서버가 방금 읽은 값으로 거르면 읽기~쓰기 사이만 지킨다).
 */
export async function undoForceCompleteCleaningSession(
  sessionId: string,
  expectedUpdatedAt: string,
): Promise<UndoForceCompleteResult> {
  const session = await requireAdminSession();
  if (!canForceCompleteCleaning(session)) return { ok: false, reason: "forbidden" };
  if (typeof sessionId !== "string" || !sessionId) return { ok: false, reason: "invalid" };
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) return { ok: false, reason: "invalid" };

  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const { data: row, error: readError } = await service
    .from("cleaning_sessions")
    .select(
      "id, room_label, task_label, cleaning_date, status, staff_user_id, started_at, completed_at, notes, completed_by_admin, closed_without_cleaning, admin_complete_snapshot, updated_at",
    )
    .eq("id", sessionId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (readError) return { ok: false, reason: "error" };
  if (!row) return { ok: false, reason: "invalid" };

  const decision = decideForceCompleteUndo(row, { today: getCleaningOperatingDateKey(), expectedUpdatedAt });
  // 완료 취소 — 실패(바뀜 · 만료)도 남긴다.
  const undoLog = (extra: { result?: "failed"; errorCode?: string; deleted?: boolean }) =>
    logCleaningActivity(session, "cleaning.force_complete_undo", {
      targetType: "cleaning_session",
      targetId: row.id,
      targetLabel: row.room_label,
      metadata: { room: row.room_label, date: row.cleaning_date, ...(extra.deleted !== undefined ? { deleted: extra.deleted } : {}) },
      ...(extra.result ? { result: extra.result, errorCode: extra.errorCode ?? null } : {}),
    });
  if (!decision.ok) {
    await undoLog({ result: "failed", errorCode: decision.reason });
    return { ok: false, reason: decision.reason };
  }
  const { snapshot, plan } = decision;
  if (!row.completed_by_admin) return { ok: false, reason: "expired" };

  // 스냅샷 속 사람이 이 조직 사람인지 — 서비스 키로 그대로 되살리므로 앱에서도 본다(점검 A1(b)).
  const people = [...new Set([row.completed_by_admin, ...(snapshot.created ? [] : [snapshot.staff_user_id, snapshot.completed_by_admin])])].filter(
    (id): id is string => typeof id === "string",
  );
  const [members, ...caps] = await Promise.all([
    // 활성 구성원만 — 나간 직원에게 기록을 되살리지 않는다(2차 점검 7, 강제 완료의 담당 확인과 같은 기준).
    service.from("memberships").select("user_id").eq("organization_id", organizationId).eq("status", "active").in("user_id", people),
    ...people.map((id) => memberCapabilities(organizationId, id)),
  ]);
  if (members.error) return { ok: false, reason: "error" };
  const memberIds = new Set((members.data ?? []).map((m) => m.user_id));
  const forceCompleterIds = new Set(people.filter((_, i) => caps[i].includes("cleaning.force_complete")));
  if (!forceCompleteUndoActorsOk(row.completed_by_admin, snapshot, memberIds, forceCompleterIds)) {
    return { ok: false, reason: "invalid" };
  }

  // 화면이 본 그대로일 때만 쓴다 — 그 사이 직원이 다시 열었거나 메모를 고쳤거나 다른 관리자가 고쳤으면 0행 → changed.
  const guard = <T extends { eq: (col: string, value: string) => T }>(q: T) =>
    q
      .eq("id", row.id)
      .eq("organization_id", organizationId)
      .eq("status", "completed")
      .eq("updated_at", expectedUpdatedAt);
  const { data: written, error } =
    plan.kind === "delete"
      ? await guard(service.from("cleaning_sessions").delete()).not("completed_by_admin", "is", null).select("id, updated_at")
      : await guard(service.from("cleaning_sessions").update(plan.fields)).not("completed_by_admin", "is", null).select("id, updated_at");
  if (error) {
    const kind = undoRestoreFailure(error);
    await undoLog({ result: "failed", errorCode: kind });
    return { ok: false, reason: kind };
  }
  if (!written || written.length === 0) {
    await undoLog({ result: "failed", errorCode: "changed" });
    return { ok: false, reason: "changed" };
  }

  await afterForceComplete(organizationId);
  const deleted = plan.kind === "delete";
  await undoLog({ deleted });
  return { ok: true, redo: forceCompleteRedoInput(row, deleted, deleted ? null : written[0].updated_at) };
}

/** DB 가 마지막에 막은 경우(방 트리거 · 한 사람 한 방 유니크, 점검 C1) — 분류는 직원 시작과 같은 `roomWriteErrorKind`. 그 밖은 「오류」. */
function isRoomTakenError(error: { message?: string; details?: string | null }): boolean {
  const kind = roomWriteErrorKind(error);
  return kind === "resolved" || kind === "taken";
}

/**
 * 강제 완료는 어드민 콘솔 · 모바일 청소 · 오늘 내 방 · 청소 현황판 · PC 배정 모두에 반영돼야 한다.
 * 재검증만으로는 열려 있는 다른 사람 화면이 낡은 채로 남는다 — 청소 시작 · 끝내기와 같은 `cleaning_assign` 신호를 보낸다(2026-10-28).
 */
async function afterForceComplete(organizationId: string) {
  revalidatePath("/admin/cleaning");
  revalidatePath("/mobile/cleaning");
  revalidatePath("/mobile/shift/today");
  await signalCleaningAssignChange(organizationId).catch(() => undefined);
}
