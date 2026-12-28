// `/me` 의 `nativeScreens` — 서버 환경변수 하나로 켜고 끈다. 기본은 꺼짐, 건물 지도가 보이는 사람에게는 홈을 주지 않는다.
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

  it.each(["home", " home , unknown ", "home,home"])("%j → 스태프에게만 home(아는 값만 · 한 번만)", (value) => {
    vi.stubEnv("STAFF_NATIVE_SCREENS", value);
    expect(screens(sessionOf("staff"))).toEqual(["home"]);
    expect(screens(sessionOf("manager"))).toEqual([]);
    expect(screens(sessionOf("admin"))).toEqual([]);
    expect(screens(sessionOf("staff", true))).toEqual([]);
  });
});
