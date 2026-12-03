import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 기본 회사 판정은 한 곳(`getPlatformHomeOrganizationId`) — env 는 `PLATFORM_HOME_ORGANIZATION_ID` 하나로 합침(2026-12-03).
 * 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 는 새 이름이 비었을 때만 대신 쓰고, 두 값이 다르면 닫힘(null). 경고는 한 번만.
 */
vi.mock("server-only", () => ({}));

import { getPlatformHomeOrganizationId, isPlatformHomeOrganization, resetPlatformHomeWarningForTests } from "@/lib/platform-home";

const HOME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetPlatformHomeWarningForTests();
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
});

describe("getPlatformHomeOrganizationId — 다섯 조합", () => {
  it("PLATFORM 만 → 그 값, 경고 없음", () => {
    const env = { PLATFORM_HOME_ORGANIZATION_ID: ` ${HOME} ` };
    expect(getPlatformHomeOrganizationId(env)).toBe(HOME);
    expect(isPlatformHomeOrganization(HOME, env)).toBe(true);
    expect(isPlatformHomeOrganization(OTHER, env)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("옛 값만 → 넘어가는 동안 그 값, 경고는 한 번만", () => {
    const env = { PLATFORM_HOME_ORGANIZATION_ID: "  ", AUTOMATION_ENV_CHANNELS_ORG_ID: HOME };
    expect(getPlatformHomeOrganizationId(env)).toBe(HOME);
    expect(getPlatformHomeOrganizationId(env)).toBe(HOME);
    expect(isPlatformHomeOrganization(HOME, env)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("AUTOMATION_ENV_CHANNELS_ORG_ID");
    expect(String(warn.mock.calls[0][0])).not.toContain(HOME);
    expect(error).not.toHaveBeenCalled();
  });

  it("둘 다 같음 → 그 값, 경고 없음", () => {
    const env = { PLATFORM_HOME_ORGANIZATION_ID: HOME, AUTOMATION_ENV_CHANNELS_ORG_ID: ` ${HOME}` };
    expect(getPlatformHomeOrganizationId(env)).toBe(HOME);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("둘 다 다름 → 닫힘(null, 아무 회사도 env 를 못 탐), 경고는 한 번만 · 값은 로그에 없음", () => {
    const env = { PLATFORM_HOME_ORGANIZATION_ID: HOME, AUTOMATION_ENV_CHANNELS_ORG_ID: OTHER };
    expect(getPlatformHomeOrganizationId(env)).toBeNull();
    expect(getPlatformHomeOrganizationId(env)).toBeNull();
    expect(isPlatformHomeOrganization(HOME, env)).toBe(false);
    expect(isPlatformHomeOrganization(OTHER, env)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    const message = String(error.mock.calls[0][0]);
    expect(message).not.toContain(HOME);
    expect(message).not.toContain(OTHER);
  });

  it("둘 다 없음 → null, 경고는 한 번만", () => {
    const env = {};
    expect(getPlatformHomeOrganizationId(env)).toBeNull();
    expect(getPlatformHomeOrganizationId(env)).toBeNull();
    expect(isPlatformHomeOrganization(HOME, env)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("예전 BEDS24_DEFAULT_ORGANIZATION_ID 는 기본 회사로 쓰지 않는다", () => {
    expect(getPlatformHomeOrganizationId({ BEDS24_DEFAULT_ORGANIZATION_ID: HOME })).toBeNull();
  });

  it("UUID 모양이 아니면 닫힘(null), 경고는 한 번만 · 값은 로그에 없음 — 옛 이름도 같음", () => {
    const env = { PLATFORM_HOME_ORGANIZATION_ID: "haru-org" };
    expect(getPlatformHomeOrganizationId(env)).toBeNull();
    expect(getPlatformHomeOrganizationId(env)).toBeNull();
    expect(isPlatformHomeOrganization("haru-org", env)).toBe(false);
    expect(getPlatformHomeOrganizationId({ AUTOMATION_ENV_CHANNELS_ORG_ID: "haru-org" })).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).not.toContain("haru-org");
  });

  it("'platform' · 빈 값은 기본 회사가 아니다", () => {
    const env = { PLATFORM_HOME_ORGANIZATION_ID: HOME };
    expect(isPlatformHomeOrganization("platform", env)).toBe(false);
    expect(isPlatformHomeOrganization("", env)).toBe(false);
    expect(isPlatformHomeOrganization(null, env)).toBe(false);
  });
});
