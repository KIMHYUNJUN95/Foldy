/**
 * 셀프 체크인 보기(Y5-9b) — 도구가 받는 모양. 문서 51c 「Y5-9b 에서 정한 세부」.
 * 체크인 코드 · 여권 번호 · 주소 · 연락처 · 나이 · 성별 · 서류 정보 · PIN · 등록 코드 칸은 여기에 없다 — 없는 칸은 넘어갈 수 없다.
 * 시각은 회사 시간대, 도착 날짜는 화면과 같은 기준.
 */
import type { CheckinArrivalGroup, CheckinArrivalSummary, CheckinChannel, DeviceConnection, MissingField } from "@/lib/checkin/model";
import type { CheckinFieldOverride, CheckinLanguage } from "@/lib/checkin/settings-model";
import type { AppSession } from "@/lib/session";

type NoPermission = { error: "no_permission"; ok: false };
/** 이 환경에 셀프 체크인이 아직 준비되지 않았다(실패가 아니다). */
type NotReady = { ok: true; state: "not_ready" };
type PropertyNotFound = { ok: true; state: "property_not_found"; properties: string[] };

export type YuraCheckinArrival = {
  channel: CheckinChannel;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  checkInDate: string;
  checkOutDate: string;
  expectedGuests: number;
  group: CheckinArrivalGroup;
  leadGuest: string | null;
  partyMismatch: boolean;
  partySize: number;
  preRegistered: boolean;
  property: string;
  reservationNumber: string;
  /** 화면과 같은 방 이름 줄. 독채는 빈 글자. */
  rooms: string;
  /** 줄이 길어 `rooms` 에 싣지 못한 방의 수. */
  roomsOmitted: number;
  rosterCount: number;
  rosterFilled: number;
  staffCheckCount: number;
  startedAt: string | null;
  status: string;
  stayId: string;
  verified: boolean;
};

export type YuraCheckinArrivals =
  | NoPermission
  | NotReady
  | PropertyNotFound
  | {
      ok: true;
      state: "found";
      arrivals: YuraCheckinArrival[];
      arrivalsOmitted: number;
      date: string;
      property: string | null;
      summary: CheckinArrivalSummary;
      timeZone: string;
      /** 설정 · 기기 · 체크인 기록이 하나도 없는 회사. 도착이 있으면 보지 않는다(false). */
      neverUsed: boolean;
    };

export type YuraCheckinStay =
  | NoPermission
  | NotReady
  | { ok: true; state: "stay_not_found" }
  | {
      ok: true;
      state: "found";
      arrival: YuraCheckinArrival;
      /** 이름 없이 사람마다 — 빠진 칸의 종류만. */
      guests: { child: boolean; missing: MissingField[]; needsStaffCheck: boolean; representative: boolean }[];
      timeZone: string;
    };

export type YuraCheckinDevices =
  | NoPermission
  | NotReady
  | PropertyNotFound
  | {
      ok: true;
      state: "found";
      devices: { batteryPercent: number | null; connection: DeviceConnection; lastSeenAt: string | null; name: string; property: string }[];
      devicesOmitted: number;
      summary: { connected: number; disconnected: number; never: number; total: number };
      timeZone: string;
    };

export type YuraCheckinSettings =
  | NoPermission
  | NotReady
  | PropertyNotFound
  | {
      ok: true;
      state: "found";
      properties: {
        fieldRules: CheckinFieldOverride[];
        languages: CheckinLanguage[];
        passportAutofill: boolean;
        property: string;
        /** false = 저장한 적이 없어 기본값으로 돈다. */
        saved: boolean;
        secondsBeforeReset: { done: number; input: number };
        staffCalls: "not_ready" | "off" | "on";
        staffPinSet: boolean;
        updatedAt: string | null;
        videoSecondsPerGuest: number;
      }[];
      propertiesOmitted: number;
      timeZone: string;
    };

export type YuraRingingCalls =
  | NoPermission
  | NotReady
  | { ok: true; state: "found"; calls: { device: string | null; guestLanguage: string; property: string; ringsUntil: string; startedAt: string; step: string }[]; timeZone: string };

export type YuraCheckinLoaders = {
  checkinArrivals(session: AppSession, args: { date?: string; property?: string }): Promise<YuraCheckinArrivals>;
  checkinDevices(session: AppSession, property: string | undefined): Promise<YuraCheckinDevices>;
  checkinSettings(session: AppSession, property: string | undefined): Promise<YuraCheckinSettings>;
  checkinStay(session: AppSession, stayId: string): Promise<YuraCheckinStay>;
  ringingStaffCalls(session: AppSession): Promise<YuraRingingCalls>;
};
