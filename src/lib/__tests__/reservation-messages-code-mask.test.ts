import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { TEST_BUILDING_CATALOG } from "./fixtures/building-catalog";

/**
 * 예약 패널 「메시지」 칸 — 출입 코드 가림(2026-12-03 손님 메시지 점검).
 * 메시지함 목록과 같은 판정(`canSeeStaffCodes`)과 같은 가림(`maskHostText`): `guest_messages.view` 만 있으면 우리 쪽 글의
 * 그 건물 코드를 가리고, `guest_messages.manage` 또는 `property_info.edit` 가 있으면 그대로. 손님 말은 건드리지 않는다.
 * 번호는 가짜 값만. docs/product/47-guest-messaging.md Q10
 */
const state = vi.hoisted(() => ({
  session: null as null | {
    organization: { id: string };
    user: { id: string; preferredLanguage: "ko" | "ja" | "en" };
    capabilities: string[];
  },
  db: null as unknown,
  buildingsThrow: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id !== "platform",
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
vi.mock("@/lib/guest-messages/adapter-server", () => ({
  createServerBeds24GuestMessageAdapter: () => {
    throw new Error("real adapter must not be built in tests");
  },
}));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());
vi.mock("@/lib/guest-messages/guest-info-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/guest-messages/guest-info-server")>();
  return {
    ...actual,
    loadBuildingGuestInfos: vi.fn(async () => {
      if (state.buildingsThrow) throw new Error("property info read failed: 500");
      const base = actual.buildingBaseFor(TEST_BUILDING_CATALOG, PROPERTY)!;
      return [
        {
          canonicalName: base.canonicalName,
          guestInfo: {},
          guestInfoUpdatedAt: null,
          sharedAccess: [{ code: "482915", labelKey: "doorPassword" }],
          hasNote: false,
        },
      ];
    }),
  };
});

import { loadReservationMessages } from "@/actions/reservation-messages";
import { maskHostLines } from "@/lib/guest-messages/inbox-server";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(900);
const USER = uuid(800);
const RES = uuid(10);
const CONV = uuid(1);
const PROPERTY = "아라키초A";
const VIEW = ["guest_messages.view"];
let currentTables: Record<string, Array<Record<string, unknown>>> = {};

const HOST_BODY = "Door code 482915, room 7731.";
const HOST_ORIGINAL = "현관 482915, 방 7731 입니다.";
const GUEST_BODY = "Is 482915 right?";

beforeEach(() => {
  state.session = { organization: { id: ORG }, user: { id: USER, preferredLanguage: "ko" }, capabilities: VIEW };
  state.buildingsThrow = false;
  const tables: Record<string, Array<Record<string, unknown>>> = {
    reservations: [
      {
        id: RES,
        organization_id: ORG,
        source: "Airbnb",
        source_reservation_id: "71234567::abc",
        raw_payload: { id: 71234567 },
      },
    ],
    guest_conversations: [
      {
        id: CONV,
        organization_id: ORG,
        provider: "beds24",
        provider_booking_id: "71234567",
        reservation_id: RES,
        property_name: PROPERTY,
        room_label: "101",
        channel: "airbnb",
        last_reply_at: "2026-11-25T02:00:00.000Z",
        last_message_at: "2026-11-25T03:00:00.000Z",
      },
    ],
    guest_messages: [
      {
        id: uuid(101),
        organization_id: ORG,
        conversation_id: CONV,
        direction: "host",
        body: HOST_BODY,
        body_translated: HOST_ORIGINAL,
        sent_at: "2026-11-25T02:00:00.000Z",
        outbox_id: null,
      },
      {
        id: uuid(102),
        organization_id: ORG,
        conversation_id: CONV,
        direction: "guest",
        body: GUEST_BODY,
        body_translated: null,
        sent_at: "2026-11-25T03:00:00.000Z",
        outbox_id: null,
      },
    ],
    guest_message_outbox: [],
    organization_settings: [{ organization_id: ORG, guest_messages_send_enabled: true }],
  };
  currentTables = tables;
  state.db = createFakeSupabase(tables, {
    mask_access_codes: (args) => ({
      data: (args.p_texts as string[]).map((text) => (args.p_organization_id === ORG ? [STORED_VALUE, ROOM_101_STORED].reduce((out, value) => out.split(value).join("{entry_code_room}"), text) : text)),
      error: null,
    }),
  }).client;
});

async function load() {
  const result = await loadReservationMessages(RES);
  if (!result.ok) throw new Error(result.errorKey);
  return result.messages;
}

/** 방별 비밀번호 저장소(Vault) 값 흉내 — 시험용 가짜 값. */
const STORED_VALUE = "sunflowerkey";
/** 101호 손님용 번호 — 옛 room_access 칸이 아니라 저장소에만 있다(51a §10-9). */
const ROOM_101_STORED = "7731";

describe("loadReservationMessages — 출입 코드 가림", () => {
  it("코드를 못 보면 우리 쪽 글의 저장소 값도 DB 가리기로 바뀐다(51a §10-9)", async () => {
    currentTables.guest_messages[0].body = `Door key word: ${STORED_VALUE}`;
    const messages = await load();
    expect(messages.find((m) => m.direction === "host")?.body).toBe("Door key word: {entry_code_room}");
  });
  it("view 만 있는 역할은 우리 쪽 글(원문 · 번역 원문)의 그 건물 코드가 가려진다", async () => {
    const [host] = await load();
    expect(host.direction).toBe("host");
    expect(host.body).not.toContain("482915");
    expect(host.body).not.toContain("7731");
    expect(host.bodyTranslated).not.toContain("482915");
    expect(host.bodyTranslated).not.toContain("7731");
  });

  it("손님 말은 가리지 않는다(메시지함과 같다)", async () => {
    const [, guest] = await load();
    expect(guest.body).toBe(GUEST_BODY);
  });

  it("건물 정보를 못 읽으면 코드처럼 보이는 숫자를 모두 가린다(실패해도 코드가 새지 않는다)", async () => {
    state.buildingsThrow = true;
    const [host] = await load();
    expect(host.body).not.toContain("482915");
    expect(host.bodyTranslated).not.toContain("7731");
  });

  it("목록에 있는 건물은 그 건물 코드만 가린다 — 코드가 아닌 숫자는 그대로", async () => {
    currentTables.guest_messages[0].body = "Checkout 1100, door 482915.";
    const [host] = await load();
    expect(host.body).toContain("1100");
    expect(host.body).not.toContain("482915");
  });

  it("건물 목록에 없는 이름(다른 회사 건물 등)이면 코드처럼 보이는 숫자를 모두 가린다", async () => {
    currentTables.guest_conversations[0].property_name = "Other Company Tower";
    const [host, guest] = await load();
    expect(host.body).not.toContain("482915");
    expect(host.body).not.toContain("7731");
    expect(host.bodyTranslated).not.toContain("482915");
    expect(guest.body).toBe(GUEST_BODY);
  });

  it("property_info.edit 가 있으면 그대로", async () => {
    state.session!.capabilities = [...VIEW, "property_info.edit"];
    const [host] = await load();
    expect(host.body).toBe(HOST_BODY);
    expect(host.bodyTranslated).toBe(HOST_ORIGINAL);
  });

  it("guest_messages.manage 가 있어도 그대로", async () => {
    state.session!.capabilities = [...VIEW, "guest_messages.manage"];
    const [host] = await load();
    expect(host.body).toBe(HOST_BODY);
  });
});

describe("maskHostLines(메시지함 목록) — 같은 판정", () => {
  const building = {
    canonicalName: PROPERTY,
    guestInfo: {},
    guestInfoUpdatedAt: null,
    sharedAccess: [{ code: "482915", labelKey: "doorPassword" }],
    hasNote: false,
  } as never;
  const run = (propertyName: string) => {
    const lines = new Map([["c1", { direction: "host" as const, body: "Checkout 1100, door 482915." }]]);
    maskHostLines(new Map([[PROPERTY, building]]), [{ id: "c1", property_name: propertyName }], lines);
    return lines.get("c1")!.body;
  };

  it("목록에 있는 건물은 그 건물 코드만", () => {
    const body = run(PROPERTY);
    expect(body).toContain("1100");
    expect(body).not.toContain("482915");
  });

  it("목록에 없는 건물이면 숫자 묶음을 모두 가린다", () => {
    const body = run("Other Company Tower");
    expect(body).not.toContain("1100");
    expect(body).not.toContain("482915");
  });
});
