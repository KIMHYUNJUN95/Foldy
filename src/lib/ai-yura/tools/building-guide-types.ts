/**
 * 건물 손님 안내(Y5-9b) — 도구가 받는 모양. 문서 51c 「Y5-9b 에서 정한 세부」.
 * 와이파이 이름 · 비밀번호, 공용 출입 번호, 운영 메모의 **값 칸이 없다** — 없는 칸은 넘어갈 수 없다.
 */
import type { GuestLang, LocalizedGuestField } from "@/lib/guest-messages/guest-info-model";
import type { AppSession } from "@/lib/session";

export type YuraGuideSection = {
  field: LocalizedGuestField;
  /** 가린 뒤 자른 글. */
  text: string;
  language: GuestLang;
  otherLanguages: GuestLang[];
  cut: boolean;
  /** 번호 · 연락처 · 주소 뒤쪽을 가렸다. */
  partlyHidden: boolean;
};

export type YuraBuildingGuide =
  | { error: "no_permission"; ok: false }
  /** 건물을 안 골랐거나(여러 채) 못 찾았다 · 건물이 없다. */
  | { ok: true; property: null; properties: string[]; propertiesOmitted: number; notFound: boolean }
  | {
      ok: true;
      property: string;
      archived: boolean;
      sections: YuraGuideSection[];
      empty: LocalizedGuestField[];
      /** 저장돼 있는지만. */
      saved: { staffNote: boolean; wifiName: boolean; wifiPassword: boolean };
      codeCounts: { room: number; shared: number };
      /** 회사 시간대. null = 손님 안내를 저장한 적이 없다. */
      updatedAt: string | null;
      timeZone: string;
    };

export type YuraBuildingGuideLoaders = {
  buildingGuestGuide(session: AppSession, property: string | undefined): Promise<YuraBuildingGuide>;
};
