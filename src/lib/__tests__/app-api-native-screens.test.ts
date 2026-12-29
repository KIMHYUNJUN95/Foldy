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
});
