// 운영자 관리 「기록」 — 삭제된 회사 줄(202701150101): 로더가 회사 이름을 옮기고, 화면이 사람 있음 · 없음 문구로 같은 줄 모양에 그린다.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/app/ops/operators/actions", () => ({ addOpsOperator: async () => ({ ok: true }), removeOpsOperator: async () => ({ ok: true }) }));

const state = vi.hoisted(() => ({ events: [] as unknown[] }));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    rpc: async (name: string) => ({ data: name === "ops_list_operators" ? [] : state.events, error: null }),
  }),
}));

import { OpsOperatorsConsole } from "@/components/ops/ops-operators-console";
import { getDictionary, locales } from "@/lib/i18n";
import { loadOpsOperators } from "@/lib/ops-operators";

const dbRow = (over: Record<string, unknown>) => ({
  id: 1,
  action: "add",
  target_name: "Kim",
  target_email: "kim@x.test",
  actor_name: "Lee",
  created_at: "2027-01-15T01:00:00Z",
  organization_id: null,
  organization_name: null,
  organization_slug: null,
  ...over,
});
const deleted = (over: Record<string, unknown> = {}) =>
  dbRow({
    action: "organization_delete",
    target_name: null,
    target_email: null,
    organization_id: "33333333-3333-4333-8333-333333333333",
    organization_name: "Blue Inn",
    organization_slug: "blue-inn",
    ...over,
  });

beforeEach(() => {
  state.events = [];
});

describe("loadOpsOperators 기록", () => {
  it("추가 · 해제 · 회사 삭제를 옮기고 모르는 종류는 거른다", async () => {
    state.events = [deleted({ id: 3 }), dbRow({ id: 2 }), dbRow({ id: 1, action: "future_kind" })];
    const data = await loadOpsOperators();
    expect(data?.events.map((e) => [e.id, e.action, e.organizationName])).toEqual([
      [3, "organization_delete", "Blue Inn"],
      [2, "add", null],
    ]);
  });

  it("옛 DB(회사 칸 없음)여도 깨지지 않는다", async () => {
    const { organization_id: _a, organization_name: _b, organization_slug: _c, ...old } = dbRow({});
    void [_a, _b, _c];
    state.events = [old];
    expect((await loadOpsOperators())?.events[0]?.organizationName).toBeNull();
  });
});

describe.each(locales)("기록 화면 %s", (locale) => {
  const copy = getDictionary(locale).opsOperators;
  const render = async () => {
    const data = await loadOpsOperators();
    return renderToStaticMarkup(createElement(OpsOperatorsConsole, { copy, locale, crumb: "Ops", crumbHref: "/ops", operators: [], events: data!.events }));
  };

  it("문구에 자리표시가 있다", () => {
    expect(copy.historyOrganizationDelete).toContain("{actor}");
    expect(copy.historyOrganizationDelete).toContain("{name}");
    expect(copy.historySystemOrganizationDelete).toContain("{name}");
    expect(copy.historySystemOrganizationDelete).not.toContain("{actor}");
  });

  it("사람 있음 · 없음 두 벌 — 같은 줄 모양, 자리표시가 남지 않는다", async () => {
    state.events = [deleted({ id: 2 }), deleted({ id: 1, actor_name: null, organization_name: "$& Inn" })];
    const html = await render();
    expect(html).toContain(copy.historyOrganizationDelete.replace("{actor}", "Lee").replace("{name}", "Blue Inn"));
    expect(html).toContain("$&amp; Inn");
    expect(html.match(/opo__log-row/g)).toHaveLength(2);
    expect(html).not.toMatch(/\{(actor|name|target)\}/);
  });
});
