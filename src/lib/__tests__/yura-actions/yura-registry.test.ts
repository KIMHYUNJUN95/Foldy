import { beforeEach, describe, expect, it, vi } from "vitest";
import { YURA_TOOL_DEFINITIONS as FROM_OLD_PATH } from "@/lib/ai-yura/chat/chat-tools";
import { YURA_BUNDLES, YURA_CORE_BUNDLE_KEY, YURA_TOOL_DEFINITIONS, runYuraTool, yuraToolDefinitions } from "@/lib/ai-yura/tools/registry";
import { yuraLevelRowOf } from "@/lib/ai-yura/tools/bundle-rows";
import type { YuraTool, YuraToolContext, YuraToolLoaders } from "@/lib/ai-yura/tools/types";

/** 유라 묶음 등록부(Y5-0) — 문서 51c §2-2. 핵심 묶음 = 옮기기 전의 6개 도구 그대로. */

const ORG = "00000000-0000-4000-8000-00000000000a";
const USER = "10000000-0000-4000-8000-000000000001";
const ctx = (capabilities: string[]): YuraToolContext => ({ context: null, session: { capabilities, organization: { id: ORG }, user: { id: USER } } as never, surface: "admin", today: "2026-12-22" });
/** 어느 읽기든 부르면 실패하는 로더 — 권한 없는 세션에서는 읽기 자체가 일어나면 안 된다. */
const untouchable = new Proxy({}, { get: (_target, name) => () => name === "sameCompany" ? Promise.resolve(true) : Promise.reject(new Error(`loader ${String(name)} must not run`)) }) as YuraToolLoaders;

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("등록부", () => {
  it("핵심 묶음이 맨 앞이고, 모델에 보내는 도구는 옮기기 전의 6개가 같은 순서로 앞에 있고 새 도구는 뒤에만 붙는다", () => {
    expect(YURA_BUNDLES[0].key).toBe(YURA_CORE_BUNDLE_KEY);
    expect(YURA_TOOL_DEFINITIONS.map((tool) => tool.name)).toEqual(["today_arrivals_departures", "sales_summary", "find_reservations", "reservation_detail", "cleaning_status", "open_handoffs", "vacant_rooms", "vacant_gaps"]);
    expect(FROM_OLD_PATH).toBe(YURA_TOOL_DEFINITIONS);
  });

  it("핵심 도구는 모두 「따를 묶음」이 있고, 그 묶음은 설정에 줄이 있다 — 없으면 회사가 끌 수 없는 도구가 된다", () => {
    const [core, ...rest] = YURA_BUNDLES;
    for (const tool of core.tools) {
      expect(rest.map((bundle) => bundle.key), tool.name).toContain(tool.followsBundle);
      expect(yuraLevelRowOf(tool.followsBundle!), tool.name).not.toBeNull();
      expect(tool.risk, "핵심에 쓰는 도구를 넣으면 run-action.ts 도 따를 묶음을 봐야 한다").toBe("read");
    }
    expect(Object.fromEntries(core.tools.map((tool) => [tool.name, tool.followsBundle]))).toEqual({
      cleaning_status: "cleaning",
      find_reservations: "sales_calendar",
      open_handoffs: "handoffs",
      reservation_detail: "sales_calendar",
      sales_summary: "sales_reports",
      today_arrivals_departures: "sales_calendar",
      vacant_gaps: "sales_calendar",
      vacant_rooms: "sales_calendar",
    });
    // 다른 묶음의 도구는 자기 묶음의 단계를 본다.
    expect(rest.flatMap((bundle) => bundle.tools).filter((tool) => tool.followsBundle)).toEqual([]);
  });

  it("모델에는 이름 · 설명 · 입력만 나간다(판정 칸 · 실행 함수는 나가지 않는다)", () => {
    for (const definition of yuraToolDefinitions(YURA_BUNDLES.flatMap((bundle) => bundle.tools))) {
      expect(Object.keys(definition).sort()).toEqual(["description", "input_schema", "name"]);
    }
  });

  it("도구 설명 · 묶음 낱말에 회사 값이 없다", () => {
    const text = JSON.stringify(YURA_BUNDLES.map((bundle) => [bundle.keywords, bundle.summary, yuraToolDefinitions(bundle.tools)]));
    for (const word of ["Haru", "하루", "STAY ARI", "Tokyo", "도쿄", "東京", "Arakicho", "아라키초", "Okubo", "오쿠보", "yen", "JPY", "¥", "Beds24"]) expect(text).not.toContain(word);
  });

  it("가드가 loader 인 도구는 권한 없는 세션에서 읽지 않고 no_permission", async () => {
    // `member` 도구(리넨 반납)는 회사 사람이면 누구나 — 문이 화면 쪽에만 있어 여기서 빼고 `yura-cleaning.test.ts` 가 본다.
    // `own` 도구(내 근무, Y5-6a)는 권한 키를 보지 않는다 — 회사가 없는 세션 거절 · 사람 입력 거절은 `yura-my-work.test.ts` 가 본다.
    const guarded = YURA_BUNDLES.flatMap((bundle) => bundle.tools).filter((tool) => tool.guard === "loader" && tool.capability !== "member" && tool.capability !== "own");
    expect(guarded.map((tool) => tool.name)).toEqual(["sales_summary", "cleaning_status", "open_handoffs", "vacant_rooms", "vacant_gaps", "recent_bookings", "revenue_report", "revenue_compare", "cleaning_rooms", "cleaning_records", "my_work_schedule", "cleaning_assignments", "guest_conversations", "find_guest_conversations", "guest_conversation", "saved_replies", "staff_attendance_roster", "attendance_review_overview", "staff_attendance_month", "leave_approval_request", "staff_leave_balances", "staff_directory", "invite_codes", "staff_document_status", "integration_status", "notification_channels", "webhook_delivery_status", "automation_status", "connection_usage", "ai_settings_status", "auto_reply_status", "building_guest_guide", "activity_log", "checkin_arrivals", "checkin_stay", "checkin_devices", "checkin_settings", "ringing_staff_calls"]);
    for (const tool of guarded) {
      expect(await runYuraTool(tool.name, {}, ctx([]), untouchable, [tool])).toEqual({ error: "no_permission", ok: false });
    }
  });

  it("권한 키가 정해진 도구는 모두, 그 키가 없으면 읽지 않고 no_permission", async () => {
    const gated = YURA_BUNDLES.flatMap((bundle) => bundle.tools).filter((tool) => Array.isArray(tool.capability));
    expect(gated).toHaveLength(77);
    for (const tool of gated) {
      expect(await runYuraTool(tool.name, { query: "kim" }, ctx([]), untouchable, [tool])).toEqual({ error: "no_permission", ok: false });
    }
  });
});

describe("runYuraTool", () => {
  const demo = (over: Partial<YuraTool> = {}): YuraTool => ({
    action: "src/lib/demo.ts#demo",
    capability: "member",
    description: "Demo.",
    guard: "in-lib",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "demo_tool",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: async () => ({ data: { ran: true }, evidence: [], ok: true }),
    secretOutput: false,
    ...over,
  });

  it("실린 도구만 부를 수 있다 — 등록돼 있어도 이번 질문에 실리지 않았으면 invalid_input", async () => {
    expect(await runYuraTool("demo_tool", {}, ctx([]), untouchable, [demo()])).toEqual({ data: { ran: true }, evidence: [], ok: true });
    expect(await runYuraTool("demo_tool", {}, ctx([]), untouchable)).toEqual({ error: "invalid_input", ok: false });
    expect(await runYuraTool("demo_tool", {}, ctx([]), untouchable, [])).toEqual({ error: "invalid_input", ok: false });
  });

  it("쓰는 도구는 모델의 호출만으로 실행되지 않는다(확인 카드 전)", async () => {
    const ran = vi.fn(async () => ({ data: {}, evidence: [], ok: true as const }));
    for (const risk of ["low", "medium", "high"] as const) {
      expect(await runYuraTool("demo_tool", {}, ctx(["ops_admin.access"]), untouchable, [demo({ risk, run: ran })])).toEqual({ error: "invalid_input", ok: false });
    }
    expect(ran).not.toHaveBeenCalled();
  });

  it("던지지 않는다 — 실행이 던지면 failed, 입력이 객체가 아니면 invalid_input", async () => {
    const boom = demo({
      run: async () => {
        throw new Error("boom");
      },
    });
    expect(await runYuraTool("demo_tool", {}, ctx([]), untouchable, [boom])).toEqual({ error: "failed", ok: false });
    for (const input of [null, "x", [], 3]) expect(await runYuraTool("demo_tool", input, ctx([]), untouchable, [demo()])).toEqual({ error: "invalid_input", ok: false });
  });
});
