import { describe, expect, it } from "vitest";
import { localizeAttendanceSiteName, localizeStoredPlaceText } from "@/lib/attendance-site-display";
import { getDictionary } from "@/lib/i18n";
import { resolveRequestLocation } from "@/lib/request-location";
import { testBuildingNames } from "./fixtures/building-catalog";

/**
 * 어드민(PC) 다국어 점검(2026-10-23) — 수리 · 분실물 · 주문 위치와 교통비 항목에 한국어 건물 이름이 남던 곳.
 */
const en = testBuildingNames("en");

describe("resolveRequestLocation", () => {
  it("사노 · 스테이아리도 바꾼다 — 예전 파일 안 표에 빠져 있었다", () => {
    expect(resolveRequestLocation("201", undefined, en, "사노").buildingLabel).toBe(en.sano);
    expect(resolveRequestLocation("301", undefined, en, "STAY ARI Apartment Hotel").buildingLabel).toBe(en.stay_ari);
  });

  it("독채의 객실 이름(= 한국어 건물 이름)도 바꾼다", () => {
    expect(resolveRequestLocation("오쿠보A", undefined, en, "오쿠보A")).toEqual({
      buildingLabel: en.okubo_a,
      roomLabel: en.okubo_a,
    });
  });

  it("건물 접두어는 떼고 방 번호는 그대로", () => {
    expect(resolveRequestLocation("아라키초A 201", undefined, en, "아라키초A").roomLabel).toBe("201");
  });
});

describe("localizeStoredPlaceText", () => {
  it("교통비 항목의 저장된 장소 글자를 조각마다 바꾼다", () => {
    expect(localizeStoredPlaceText("아라키초A · 아라키초A 201", "en", testBuildingNames("en"))).toBe(`${en.arakicho_a} · ${en.arakicho_a} 201`);
    expect(localizeStoredPlaceText("사무실", "en", testBuildingNames("en"))).toBe(getDictionary("en").attendance.siteOffice);
  });

  it("모르는 글자는 그대로", () => {
    expect(localizeStoredPlaceText("Shinjuku Station", "ja", testBuildingNames("ja"))).toBe("Shinjuku Station");
  });
});

/**
 * 근태 PC 의 근무지 이름(명단 근무지 필터 · 직원 상세 세션 · 확인 대기 퇴근 지점 · 교통비 항목)은 서버가 보는 사람 언어로
 * 바꿔서 내려 준다(2026-11-29 점검 — 화면 쪽에 useBuildingName 을 또 씌우지 않는다). 근무지에 숙소가 이어져 있으면 그
 * 숙소의 언어별 표시 이름, 없으면 알려진 건물 · 사무실 이름.
 */
describe("localizeAttendanceSiteName", () => {
  const linked = {
    name: "아라키초A",
    properties: { display_name_ko: "아라키초A", display_name_ja: "荒木町A", display_name_en: "Arakicho A" },
  };

  it("숙소가 이어진 근무지는 숙소의 언어별 표시 이름", () => {
    expect(localizeAttendanceSiteName(linked, "ja-JP")).toBe("荒木町A");
    expect(localizeAttendanceSiteName(linked, "en-US")).toBe("Arakicho A");
    expect(localizeAttendanceSiteName(linked, "ko-KR")).toBe("아라키초A");
  });

  it("숙소가 없으면 알려진 건물 이름 · 사무실을 사전으로", () => {
    expect(localizeAttendanceSiteName({ name: "아라키초A", properties: null }, "en-US", en)).toBe(en.arakicho_a);
    expect(localizeAttendanceSiteName({ name: "사무실" }, "ja-JP")).toBe(getDictionary("ja").attendance.siteOffice);
  });

  it("모르는 이름은 그대로", () => {
    expect(localizeAttendanceSiteName({ name: "Shinjuku Station" }, "en-US")).toBe("Shinjuku Station");
  });
});
