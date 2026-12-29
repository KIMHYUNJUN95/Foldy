/**
 * 활동 로그(Y5-9b) — 도구가 받는 모양. 문서 51c 「Y5-9b 에서 정한 세부」.
 * IP · 기기 · 오류 코드 · 저장된 `metadata` · 보낸 답장 원문 칸은 여기에 없다 — 없는 칸은 넘어갈 수 없다.
 */
import type { ActivityFeature } from "@/config/activity-log-features";
import type { AppSession } from "@/lib/session";
import type { YuraSurface } from "./types";

/** 한 번에 물을 수 있는 가장 긴 기간(날). */
export const ACTIVITY_RANGE_DAYS_MAX = 366;

export type YuraActivityArgs = {
  feature?: ActivityFeature;
  from?: string;
  /** 사람 이름 — `me` 는 묻는 사람. */
  person?: string;
  reservationId?: string;
  result?: "failed" | "succeeded";
  search?: string;
  to?: string;
  who?: "staff" | "system";
};

/** 값이 없는 칸은 「바뀜」 만 말할 수 있다(연락처 · 금액 · 글). */
export type YuraActivityChange = { about?: string; after?: string; before?: string; field: string; valueHidden?: true };
export type YuraActivityEntry = {
  action: string;
  /** 가장 새 줄의 시각(회사 시간대). */
  at: string;
  changes: YuraActivityChange[];
  changesOmitted: number;
  /** 바뀌었지만 화면 사전에 이름이 없는 칸의 수. */
  otherFields: number;
  /** 이어진 같은 일은 화면처럼 한 묶음. */
  count: number;
  feature: ActivityFeature;
  /** 예전 기록에서 불러온 줄 — 바뀐 값이 없다. */
  importedOldRecord: boolean;
  result: "failed" | "succeeded";
  targets: string[];
  who: string;
  whoKind: "platform_support" | "staff" | "system";
};

export type YuraActivityLog =
  | { error: "no_permission"; ok: false }
  | { ok: true; state: "person_unclear"; people: string[] }
  | { ok: true; state: "reservation_not_found" }
  /** 기간을 읽을 수 없다. today = 회사의 오늘. */
  | { ok: true; state: "bad_period"; reason: "future" | "reversed" | "too_long"; today: string }
  | {
      ok: true;
      state: "found";
      actions: { action: string; count: number }[];
      entries: YuraActivityEntry[];
      entriesOmitted: number;
      /** 예약 한 건을 물으면 null(기간 없이 본다). */
      from: string | null;
      /** 상한까지 읽어 더 오래된 줄이 남아 있다 — 수는 「적어도」 다. 찾는 말에 맞았지만 가려서 뺀 줄이 있으면 말하지 않는다. */
      moreExist: boolean;
      /** 지금 직원 목록에 없어 기록에 남은 이름으로 찾았다. */
      personFromOldName: boolean;
      /** 물은 이름이 이름의 일부만 맞았다 — 실제로 찾은 이름. */
      personPartial: string | null;
      /** 같은 채널 번호의 옛 줄 중 어느 방 것인지 알 수 없어 뺀 수(예약 한 건을 물었을 때). */
      reservationUnclear: number;
      /** 같은 거르기로 화면을 여는 값(화면이 받는 이름). */
      screen: { person?: string; q?: string; who?: "staff" | "system" };
      /** 화면이 같은 거르기를 다 할 수 없어 링크가 답보다 넓다. */
      screenWider: boolean;
      timeZone: string;
      to: string;
      total: number;
    };

export type YuraActivityLogLoaders = {
  activityLog(session: AppSession, surface: YuraSurface, args: YuraActivityArgs): Promise<YuraActivityLog>;
};
