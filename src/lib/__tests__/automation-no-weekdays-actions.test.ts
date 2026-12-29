import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const state = vi.hoisted(() => ({
  channels: [{ key: "OPS", last4: "abcd", valid: true }],
  destinations: [] as Array<{ channelKey: string; locales: string[] }>,
  enabled: false,
  job: {} as Record<string, unknown>,
  loadDestinations: vi.fn(),
  destUpserts: [] as Array<Array<Record<string, unknown>>>,
  writes: [] as string[],
  jobUpserts: [] as Array<Record<string, unknown>>,
  /** 이 버전으로 조건을 건 고침은 0줄(그 사이 다른 사람이 저장함). */
  staleVersion: null as string | null,
  /** 두 번째 읽기부터 쓰는 값(다른 사람이 저장한 뒤의 줄). */
  jobAfterRace: null as Record<string, unknown> | null,
  jobReads: 0,
  /** 두 번째 읽기부터 쓰는 받는 곳 · 채널(다른 사람이 저장한 뒤). null 이면 처음 값 그대로. */
  destinationsAfterRace: null as Array<{ channelKey: string; locales: string[] }> | null,
  channelsAfterRace: null as Array<{ key: string; last4: string; valid: boolean }> | null,
  destReads: 0,
  channelReads: 0,
}));

vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: async () => ({
    ok: true,
    session: {
      capabilities: ["automation.manage", "ops_admin.access"],
      organization: { id: "org" },
      user: { id: "u" },
    },
  }),
}));
vi.mock("@/lib/ops-admin", () => ({ canAccessOpsAdmin: () => true }));
vi.mock("@/lib/automation/channels", () => ({
  listAutomationChannels: async () => {
    state.channelReads += 1;
    return state.channelReads > 1 && state.channelsAfterRace ? state.channelsAfterRace : state.channels;
  },
}));
vi.mock("@/lib/automation/data", () => ({
  loadAutomationBuildings: async () => [],
  loadAssignees: vi.fn(),
  loadAssigneesForModel: vi.fn(),
  loadCleaningListModel: vi.fn(),
  loadCleaningRoomOptions: vi.fn(),
  loadDestinations: (...args: unknown[]) => {
    state.loadDestinations(...args);
    state.destReads += 1;
    return Promise.resolve({
      cleaning_list: state.destReads > 1 && state.destinationsAfterRace ? state.destinationsAfterRace : state.destinations,
      daily_report: [],
      same_day_booking: [],
      cancellation: [],
    });
  },
  loadJobs: async () => {
    state.jobReads += 1;
    return {
      cleaning_list: {
        enabled: state.enabled,
        lastDoneOn: null,
        nextWakeAt: null,
        retryUntil: "10:00",
        sendTime: "08:00",
        settings: {
          channels: [],
          excludedProperties: [],
          resend: {
            debounceMinutes: 10,
            enabled: false,
            maxPerDay: 3,
            until: "18:00",
          },
        },
        stored: true,
        updatedAt: "2026-12-03T00:00:00.000Z",
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        ...(state.jobReads > 1 && state.jobAfterRace
          ? state.jobAfterRace
          : state.job),
      },
    };
  },
  loadPropertyLabeler: vi.fn(),
  withLocalizedCodes: vi.fn(),
}));
vi.mock("@/lib/automation/runner", () => ({
  buildPreview: vi.fn(),
  sendJobNow: vi.fn(),
}));
vi.mock("@/lib/cleaning-assign/extra-room", () => ({
  checkAddExtraRoom: vi.fn(),
  removeExtraRoom: vi.fn(),
}));
vi.mock("@/actions/cleaning-assign-guards", () => ({ changed: vi.fn() }));
vi.mock("@/lib/supabase/service", () => {
  const chain = (table: string): Record<string, unknown> => {
    const node: Record<string, unknown> = {};
    for (const method of ["update", "upsert", "insert", "delete"]) {
      node[method] = (payload?: Record<string, unknown>) => {
        state.writes.push(`${table}.${method}`);
        if (table === "automation_jobs" && method !== "delete" && payload)
          state.jobUpserts.push(payload);
        if (
          table === "automation_destinations" &&
          method === "upsert" &&
          payload
        )
          state.destUpserts.push(payload as never);
        return node;
      };
    }
    for (const method of ["in", "select", "is"]) node[method] = () => node;
    node.eq = (column: string, value: unknown) => {
      if (
        column === "updated_at" &&
        value !== null &&
        value === state.staleVersion
      )
        node.stale = true;
      return node;
    };
    node.then = (resolve: (value: unknown) => void) =>
      resolve({
        data: node.stale ? [] : [{ job_key: "cleaning_list" }],
        error: null,
      });
    return node;
  };
  return { getSupabaseServiceClient: () => ({ from: chain }) };
});

import {
  saveAutomationJob,
  setAutomationEnabled,
} from "@/actions/ops-automation";

const settings = {
  channels: [],
  excludedProperties: [],
  resend: { debounceMinutes: 10, enabled: false, maxPerDay: 3, until: "18:00" },
};
type Fields = {
  destinations: Array<{ channelKey: string; locales: string[] }>;
  retryUntil: string;
  sendTime: string;
  weekdays: number[];
};
const fieldsOf = (over: Partial<Fields> = {}) => ({
  destinations: [] as Fields["destinations"],
  retryUntil: "10:00",
  sendTime: "08:00",
  settings,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  ...over,
});
/** 기준 = 화면이 맞춰 본 값. 따로 주지 않으면 지금 DB 와 같은 값(그 사이 아무도 안 바꿈). */
const saveWith = (draft: Partial<Fields>, base?: Partial<Fields>) =>
  saveAutomationJob({
    ...fieldsOf(draft),
    base: fieldsOf(base ?? { destinations: state.destinations }),
    jobKey: "cleaning_list",
  } as never);

beforeEach(() => {
  state.destinations = [{ channelKey: "OPS", locales: ["ko"] }];
  state.enabled = false;
  state.writes = [];
  state.jobUpserts = [];
  state.destUpserts = [];
  state.job = {};
  state.channels = [{ key: "OPS", last4: "abcd", valid: true }];
  state.loadDestinations.mockClear();
  state.staleVersion = null;
  state.jobAfterRace = null;
  state.jobReads = 0;
  state.destinationsAfterRace = null;
  state.channelsAfterRace = null;
  state.destReads = 0;
  state.channelReads = 0;
});

/**
 * 보내는 요일이 하나도 없는 자동화는 켤 수 없다(2026-12-24 결정) — docs/product/36-automation-control.md 「보내는 요일 없이 켜지 못한다」.
 * 받는 곳은 모두 정상(OPS · ko)으로 두어 요일 판정만 본다.
 */
describe("setAutomationEnabled — 보내는 요일이 없으면 켜지 못한다", () => {
  it("요일 0개면 no_weekdays, 아무것도 쓰지 않는다", async () => {
    state.job = { weekdays: [] };
    expect(await setAutomationEnabled("cleaning_list", true)).toEqual({
      error: "no_weekdays",
      ok: false,
    });
    expect(state.writes).toEqual([]);
  });
  it("범위 밖 값만 있어도(0, 8) 요일 없음으로 본다", async () => {
    state.job = { weekdays: [0, 8] };
    expect(await setAutomationEnabled("cleaning_list", true)).toEqual({
      error: "no_weekdays",
      ok: false,
    });
  });
  it("요일이 하나라도 있으면 켠다", async () => {
    state.job = { weekdays: [3] };
    expect((await setAutomationEnabled("cleaning_list", true)).ok).toBe(true);
    expect(state.jobUpserts[0]).toMatchObject({ enabled: true });
  });
  it("받는 곳도 요일도 없으면 받는 곳 사유가 먼저다", async () => {
    state.destinations = [];
    state.job = { weekdays: [] };
    expect(await setAutomationEnabled("cleaning_list", true)).toEqual({
      error: "no_destination",
      ok: false,
    });
  });
  it("끌 때는 요일을 보지 않는다 — 이미 「켜짐 + 요일 없음」인 줄도 꺼진다", async () => {
    state.enabled = true;
    state.job = { weekdays: [] };
    expect((await setAutomationEnabled("cleaning_list", false)).ok).toBe(true);
    expect(state.jobUpserts[0]).toMatchObject({
      enabled: false,
      next_wake_at: null,
    });
  });
  it("켜는 사이 다른 사람이 요일을 0개로 저장했으면 다시 읽어 no_weekdays — 「켜짐 + 요일 없음」이 되지 않는다", async () => {
    // 처음 읽은 줄(요일 7개)의 버전으로 건 고침은 0줄 → 다시 읽으면 요일 0개.
    state.staleVersion = "2026-12-03T00:00:00.000Z";
    state.jobAfterRace = {
      updatedAt: "2026-12-03T00:00:05.000Z",
      weekdays: [],
    };
    expect(await setAutomationEnabled("cleaning_list", true)).toEqual({
      error: "no_weekdays",
      ok: false,
    });
    expect(state.jobReads).toBe(2);
  });
  it("켜는 사이 다른 설정만 바뀌었으면 다시 읽은 버전으로 켠다", async () => {
    state.staleVersion = "2026-12-03T00:00:00.000Z";
    state.jobAfterRace = {
      updatedAt: "2026-12-03T00:00:05.000Z",
      sendTime: "09:00",
    };
    expect((await setAutomationEnabled("cleaning_list", true)).ok).toBe(true);
    expect(state.jobReads).toBe(2);
    expect(state.jobUpserts.at(-1)).toMatchObject({ enabled: true });
  });
  it("켜는 사이 다른 사람이 받는 곳을 비워 저장했으면 다시 읽어 no_destination — 「켜짐 + 받는 곳 없음」이 되지 않는다", async () => {
    // 저장은 설정 줄(updated_at)을 먼저 고치므로 버전이 어긋나 0줄 → 받는 곳도 다시 읽는다.
    state.staleVersion = "2026-12-03T00:00:00.000Z";
    state.jobAfterRace = { updatedAt: "2026-12-03T00:00:05.000Z" };
    state.destinationsAfterRace = [];
    expect(await setAutomationEnabled("cleaning_list", true)).toEqual({
      error: "no_destination",
      ok: false,
    });
    expect(state.destReads).toBe(2);
    expect(state.jobUpserts.some((row) => row.enabled === true && state.jobUpserts.indexOf(row) > 0)).toBe(false);
  });
  it("켜는 사이 채널 연결이 끊겼으면 다시 읽은 채널 목록으로 판정한다", async () => {
    state.staleVersion = "2026-12-03T00:00:00.000Z";
    state.jobAfterRace = { updatedAt: "2026-12-03T00:00:05.000Z" };
    state.channelsAfterRace = [];
    const result = await setAutomationEnabled("cleaning_list", true);
    expect(result.ok).toBe(false);
    expect(state.channelReads).toBe(2);
  });
  it("두 번 다 겹치면 저장 실패로 끝낸다(켜지 않는다)", async () => {
    state.staleVersion = "2026-12-03T00:00:00.000Z";
    state.jobAfterRace = { updatedAt: "2026-12-03T00:00:00.000Z" };
    expect(await setAutomationEnabled("cleaning_list", true)).toEqual({
      error: "save_failed",
      ok: false,
    });
  });
  it("끌 때는 버전 조건을 걸지 않는다 — 그 사이 저장이 있어도 꺼진다", async () => {
    state.enabled = true;
    state.staleVersion = "2026-12-03T00:00:00.000Z";
    expect((await setAutomationEnabled("cleaning_list", false)).ok).toBe(true);
    expect(state.jobReads).toBe(1);
  });
  it("요일이 없는 예전 사건형 키(취소 알림 등)는 전처럼 invalid — 요일 판정까지 가지 않는다", async () => {
    state.job = { weekdays: [] };
    expect(await setAutomationEnabled("cancel_alert", true)).toEqual({
      error: "invalid",
      ok: false,
    });
    expect(
      await saveAutomationJob({
        ...fieldsOf({ weekdays: [] }),
        jobKey: "cancel_alert",
      } as never),
    ).toEqual({ error: "invalid", ok: false });
  });
});

describe("saveAutomationJob — 켜져 있는 자동화를 요일 0개로 저장하지 못한다", () => {
  const dest = [{ channelKey: "OPS", locales: ["ko"] }];
  it("켜져 있고 요일 0개면 no_weekdays, 아무것도 쓰지 않는다", async () => {
    state.enabled = true;
    expect(await saveWith({ destinations: dest, weekdays: [] })).toEqual({
      error: "no_weekdays",
      ok: false,
    });
    expect(state.writes).toEqual([]);
  });
  it("켜져 있어도 요일이 하나라도 있으면 저장된다", async () => {
    state.enabled = true;
    expect((await saveWith({ destinations: dest, weekdays: [6] })).ok).toBe(
      true,
    );
    expect(state.jobUpserts[0]).toMatchObject({ weekdays: [6] });
  });
  it("꺼져 있으면 요일 0개로도 저장된다 — 다음에 깰 시각은 비운다", async () => {
    const result = await saveWith({ destinations: dest, weekdays: [] });
    expect(result).toMatchObject({ ok: true, saved: { weekdays: [] } });
    expect(state.jobUpserts[0]).toMatchObject({
      next_wake_at: null,
      weekdays: [],
    });
  });
  it("기준을 안 보내는 예전 탭도 같은 판정", async () => {
    state.enabled = true;
    expect(
      await saveAutomationJob({
        ...fieldsOf({ destinations: dest, weekdays: [] }),
        jobKey: "cleaning_list",
      } as never),
    ).toEqual({
      error: "no_weekdays",
      ok: false,
    });
  });
  it("이미 「켜짐 + 요일 없음」인 줄 — 요일을 안 건드린 저장은 막히고, 요일을 고르면 저장된다(자동으로 끄거나 고치지 않는다)", async () => {
    state.enabled = true;
    state.job = { weekdays: [] };
    expect(
      await saveWith(
        { destinations: dest, sendTime: "07:00", weekdays: [] },
        { destinations: dest, weekdays: [] },
      ),
    ).toEqual({ error: "no_weekdays", ok: false });
    expect(state.writes).toEqual([]);
    expect(
      (
        await saveWith(
          { destinations: dest, weekdays: [1] },
          { destinations: dest, weekdays: [] },
        )
      ).ok,
    ).toBe(true);
  });
});
