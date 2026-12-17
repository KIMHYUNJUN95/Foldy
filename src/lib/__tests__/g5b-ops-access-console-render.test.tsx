// 운영자 콘솔 「내 요청」 — 브라우저 시각을 알기 전(서버 그림)에도 DB 가 시간 끝남이라고 한 요청은 시간 끝남으로 그린다.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
// 고르기 칸이 문구를 읽는 세션 — 이 시험이 보는 상태 칩과는 상관없다.
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session: null }) }));
vi.mock("@/app/ops/console-actions", () => ({ requestOpsAccess: async () => ({ ok: true }), startOpsSupportView: async () => ({ ok: true }) }));

import { OpsAccessConsole } from "@/components/ops/ops-access-console";
import { getDictionary } from "@/lib/i18n";
import type { OpsAccessGrantRow } from "@/lib/ops-console";

const copy = getDictionary("ko").opsConsole;
const grant = (over: Partial<OpsAccessGrantRow>): OpsAccessGrantRow => ({
  grant_id: "g",
  organization_id: "o",
  organization_name: "Blue Inn",
  status: "requested",
  display_status: "requested",
  reason: "sync check",
  duration_hours: 4,
  requested_at: "2027-01-10T00:00:00Z",
  decided_at: null,
  expires_at: null,
  revoked_at: null,
  decision_note: null,
  ...over,
});
const chips = (row: OpsAccessGrantRow) => {
  const html = renderToStaticMarkup(createElement(OpsAccessConsole, { copy, locale: "ko", organizations: [], grants: [row] }));
  return html.slice(html.indexOf("<tbody"));
};

describe("서버 그림의 상태", () => {
  it.each([
    ["지난 요청(아직 정리 전)", grant({ display_status: "expired" }), "expired"],
    ["정리된 요청", grant({ status: "expired", display_status: "expired" }), "expired"],
    ["끝난 승인(정리 전)", grant({ status: "approved", display_status: "expired", decided_at: "2027-01-10T00:00:00Z" }), "expired"],
    ["새 요청", grant({}), "requested"],
  ] as const)("%s", (_name, row, status) => {
    expect(chips(row)).toContain(copy.accessStatus[status]);
  });
});
