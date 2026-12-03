import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import type { AppSession } from "@/lib/session";

/** 설정 › 연결 탭(PC 설정 하위 탭 · 설정 첫 화면 · 연결 페이지 문) — 보기 권한 + 회사 맥락 둘 다. 문서 56 「권한」. */
function session(capabilities: string[], organizationId = "org-1") {
  return { capabilities, organization: { id: organizationId } } as unknown as AppSession;
}

describe("canOpenIntegrationsSettings", () => {
  it("integrations.read 와 회사 맥락이 둘 다 있어야 true", () => {
    expect(canOpenIntegrationsSettings(session(["integrations.read"]))).toBe(true);
    expect(canOpenIntegrationsSettings(session([]))).toBe(false);
    expect(canOpenIntegrationsSettings(session(["integrations.read"], "platform"))).toBe(false);
  });
});
