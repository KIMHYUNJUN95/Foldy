// `/me` 의 `nativeScreens` — 서버 환경변수 하나로 켜고 끈다. 기본은 꺼짐, 켜면 단계와 상관없이 모두에게 준다(건물 지도도 네이티브에 있다).
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildAppMe } from "@/lib/app-api/me";
import { computeCapabilities } from "@/lib/capabilities-server";
import type { AppSession } from "@/lib/session";
import { mockSession } from "@/lib/session";

const sessionOf = (tier: "admin" | "manager" | "staff", operator = false): AppSession => ({ ...mockSession, capabilities: computeCapabilities(tier, operator) });
const screens = (session: AppSession) => buildAppMe(session).nativeScreens;

afterEach(() => vi.unstubAllEnvs());

describe("nativeScreens", () => {
  it.each([undefined, "", " ", "Home", "homes", "calendar,tasks"])("%j → 빈 목록(모두 웹)", (value) => {
    vi.stubEnv("STAFF_NATIVE_SCREENS", value);
    expect(screens(sessionOf("staff"))).toEqual([]);
  });

  it.each(["home", " home , unknown ", "home,home"])("%j → 모든 단계에 home(아는 값만 · 한 번만)", (value) => {
    vi.stubEnv("STAFF_NATIVE_SCREENS", value);
    for (const session of [sessionOf("staff"), sessionOf("manager"), sessionOf("admin"), sessionOf("staff", true)]) {
      expect(screens(session)).toEqual(["home"]);
    }
  });

  it("근태는 이름을 넣어야만 켜진다 — 순서와 상관없이 약속한 순서로", () => {
    vi.stubEnv("STAFF_NATIVE_SCREENS", "attendance,home");
    expect(screens(sessionOf("staff"))).toEqual(["home", "attendance"]);
    vi.stubEnv("STAFF_NATIVE_SCREENS", "attendance");
    expect(screens(sessionOf("staff"))).toEqual(["attendance"]);
    // 「오늘 내 방」(청소) — 서버가 아는 이름이고, 켜기 전에는 답에 없다(planning/23a §7-25).
    vi.stubEnv("STAFF_NATIVE_SCREENS", "my-rooms,home");
    expect(screens(sessionOf("staff"))).toEqual(["home", "my-rooms"]);
    // 「청소 현황」(현황판) — 이름을 넣어야만 켜진다. 다른 화면을 켠다고 같이 켜지지 않는다(planning/23a §7-27).
    vi.stubEnv("STAFF_NATIVE_SCREENS", "cleaning,home");
    expect(screens(sessionOf("manager"))).toEqual(["home", "cleaning"]);
    vi.stubEnv("STAFF_NATIVE_SCREENS", "home,attendance,my-rooms");
    expect(screens(sessionOf("manager"))).not.toContain("cleaning");
  });
});
