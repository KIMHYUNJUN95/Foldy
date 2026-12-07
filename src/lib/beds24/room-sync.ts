// Beds24 property/room 방 마스터 동기화 헬퍼.
// 모든 예약 이벤트에서 Beds24 웹훅 라우트가 기회가 될 때마다 호출한다.
//
// 설계 결정:
//   - Property upsert 키: 외부 property ID 가 있으면 (organization_id, external_provider, external_property_id) 우선.
//     Beds24 property ID 를 담지 않은 페이로드에서만
//     (organization_id, name) 으로 폴백한다.
//   - 방 식별 키: (organization_id, external_provider, external_room_id).
//     같은 이름의 방 둘이 들어오면 라벨로 맞추던 예전 방식이 한쪽을 조용히 덮어썼다
//     (2026-09-17 아라키초A 401호). 라벨이 겹치면 `_2` 를 붙여 각자 행을 갖는다.
//   - 실패 정책: property/room 동기화 실패는 로그만 남기고 예약 upsert 를 막지 않는다.
//   - 비활성 방은 추적을 위해 생략하지 않고 status='inactive' 로 저장한다.
//
// 회사 내부 활성/비활성 분류 규칙(Beds24 표준이 아님):
//   minimum_stay >= 50 박 -> 그 기간의 비활성 방 ID.
//   minimum_stay 1..49    -> 그 기간의 활성 방 ID.
//   minimum_stay = NULL   -> 활성(알 수 없음). 웹훅 예약 페이로드는 minimumStay 를 담지 않으므로,
//                                갓 동기화된 방이 별도 재고 동기화가 minStay 를 채울 때까지
//                                숨겨지고(예약이 캘린더에서 빠짐) 만다.
//                                minStay 를 아직 모른다는 이유만으로
//                                실제 방을 숨기면 안 된다 —
//                                명시적인 >= 50 신호만 비활성으로 표시한다.
//                                docs/engineering/01-beds24-integration.md 참고.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { BEDS24_INACTIVE_MIN_STAY_THRESHOLD } from "@/lib/rooms";
import { roomLabelCandidates } from "@/lib/beds24/room-label-candidates";
import { buildNewRoomInsert, buildRoomIdentityUpdate } from "@/lib/beds24/room-identity";
import { acquireBeds24Lock } from "@/lib/beds24/sync-locks";
import type { Beds24InventorySyncResult } from "@/lib/beds24/inventory-sync";

type RawPayload = Record<string, unknown>;

// 최소 숙박 값으로 Beds24 방을 분류한다.
// 명시적인 minimum_stay >= 50 만 방을 비활성으로 표시한다. NULL(알 수 없음, 예: 아직
// 재고 동기화 전)은 활성으로 두어 방과 그 예약이 숨겨지지 않게 한다.
export function classifyBeds24Room(minimumStay: number | null): "active" | "inactive" {
  if (minimumStay !== null && minimumStay >= BEDS24_INACTIVE_MIN_STAY_THRESHOLD) {
    return "inactive";
  }
  return "active";
}

function readStr(record: RawPayload, keys: string[]): string | null {
  for (const key of keys) {
    const v = record[key];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return null;
}

export type Beds24RoomSyncFields = {
  propertyName: string | null;
  externalPropertyId: string | null;
  roomLabel: string | null;
  externalRoomId: string | null;
};

// 최소숙박은 예약 웹훅 페이로드에 없다(재고 값이다). 그래서 방 동기화는 최소숙박 · 상태를 읽지도 쓰지도 않는다
// — 캘린더 동기화(`inventory-sync.ts`)가 주인이다(2026-12-01).
export function extractBeds24RoomSyncFields(payload: RawPayload): Beds24RoomSyncFields {
  return {
    propertyName: readStr(payload, [
      "propName",         // Beds24 v2 기본 필드
      "prop_name",
      "propertyName",
      "property_name",
    ]),
    externalPropertyId: readStr(payload, [
      "propId",           // Beds24 v2 기본 필드 (정수 ID 가 숫자로 오며 readStr 이 처리)
      "prop_id",
      "propertyId",
      "property_id",
    ]),
    roomLabel: readStr(payload, [
      "unitName",         // Beds24 v2 기본 필드
      "unit_name",
      "unitLabel",
      "unit_label",
      "roomName",
      "room_name",
      "roomLabel",
      "room",
    ]),
    externalRoomId: readStr(payload, [
      "roomId",
      "room_id",
    ]),
  };
}

async function upsertPropertyByExternalId(
  organizationId: string,
  name: string | null,
  externalPropertyId: string,
  supabase: SupabaseClient<Database>,
): Promise<string | null> {
  const existingByExternalId = await supabase
    .from("properties")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("external_provider", "beds24")
    .eq("external_property_id", externalPropertyId)
    .maybeSingle();

  if (existingByExternalId.error) {
    console.error("[beds24/sync] property lookup failed (external id)", existingByExternalId.error);
    return null;
  }

  if (existingByExternalId.data) {
    const existingProperty = existingByExternalId.data as { id: string };
    // 페이로드가 실제로 이름을 담고 있을 때만 표시 이름을 덮어쓴다.
    // propName 이 없는 예약이 기존 property 의 이름을 원시
    // 외부 id 로 바꿔서는 절대 안 된다 — 바로 그것이 "176431" 건물을 중복으로 만든 원인이다
    // (docs/planning/01-decision-log.md → 2026-07-22 참고). (재)활성화는 계속 한다.
    const patch: { status: "active"; name?: string } = { status: "active" };
    if (name) patch.name = name;
    const updateResult = await supabase
      .from("properties")
      .update(patch)
      .eq("id", existingProperty.id)
      .select("id")
      .single();

    if (updateResult.error) {
      console.error("[beds24/sync] property update failed (external id)", updateResult.error);
      return null;
    }

    return (updateResult.data as { id: string } | null)?.id ?? null;
  }

  // 완전히 새 property(처음 보는 외부 id). 행을 만들려면 어떤 표시 이름이든 필요하다.
  // 페이로드 이름이 있으면 그것을 쓰고, 없으면 최초 insert 의 마지막 수단인 자리표시자로만
  // 원시 외부 id 로 폴백한다.
  const effectiveName = name ?? externalPropertyId;

  const existingByName = await supabase
    .from("properties")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("name", effectiveName)
    .maybeSingle();

  if (existingByName.error) {
    console.error("[beds24/sync] property lookup failed (name fallback)", existingByName.error);
    return null;
  }

  if (existingByName.data) {
    const existingProperty = existingByName.data as { id: string };
    const attachResult = await supabase
      .from("properties")
      .update(
        {
          status: "active",
          external_provider: "beds24",
          external_property_id: externalPropertyId,
        },
      )
      .eq("id", existingProperty.id)
      .select("id")
      .single();

    if (attachResult.error) {
      console.error("[beds24/sync] property attach failed (name -> external id)", attachResult.error);
      return null;
    }

    return (attachResult.data as { id: string } | null)?.id ?? null;
  }

  const result = await supabase
    .from("properties")
    .insert(
      {
        organization_id: organizationId,
        name: effectiveName,
        status: "active",
        external_provider: "beds24",
        external_property_id: externalPropertyId,
      },
    )
    .select("id")
    .single();

  if (result.error) {
    console.error("[beds24/sync] property upsert failed (external id)", result.error);
    return null;
  }

  return (result.data as { id: string } | null)?.id ?? null;
}

async function upsertPropertyByName(
  organizationId: string,
  name: string,
  externalPropertyId: string | null,
  supabase: SupabaseClient<Database>,
): Promise<string | null> {
  const result = await supabase
    .from("properties")
    .upsert(
      {
        organization_id: organizationId,
        name,
        status: "active",
        external_provider: "beds24",
        external_property_id: externalPropertyId,
      },
      { onConflict: "organization_id,name" },
    )
    .select("id")
    .single();

  if (result.error) {
    console.error("[beds24/sync] property upsert failed (name fallback)", result.error);
    return null;
  }

  return (result.data as { id: string } | null)?.id ?? null;
}

// Beds24 property 를 upsert 한다.
// 외부 property ID 를 안정적인 키로 우선하고, 페이로드에 없을 때만 이름으로 폴백한다.
async function upsertProperty(
  organizationId: string,
  name: string | null,
  externalPropertyId: string | null,
  supabase: SupabaseClient<Database>,
): Promise<string | null> {
  if (externalPropertyId) {
    return upsertPropertyByExternalId(organizationId, name, externalPropertyId, supabase);
  }

  if (!name) {
    console.warn("[beds24/sync] property has neither name nor external id -> skipped");
    return null;
  }

  console.log(`[beds24/sync] property "${name}" missing external_property_id -> using name fallback`);
  return upsertPropertyByName(organizationId, name, externalPropertyId, supabase);
}

/**
 * 같은 이름의 방이 이미 있으면 `_2`, `_3` … 을 붙여 비어 있는 라벨을 찾는다.
 *
 * 접미사는 우리가 발명한 규칙이 아니라 **Beds24 가 이미 쓰는 규칙**이다 — 아라키초A 의 듀얼
 * 유닛이 `201` / `201_2`, `501` / `501_2` 로 내려온다. 표시 계층이 `_N` 을 떼므로
 * (`getDisplayRoomLabel`) 두 유닛은 캘린더에서 한 행으로 합쳐진다.
 */
async function findFreeRoomLabel(
  organizationId: string,
  desiredLabel: string,
  selfRoomUuid: string | null,
  supabase: SupabaseClient<Database>,
): Promise<string | null> {
  for (const candidate of roomLabelCandidates(desiredLabel)) {
    const existing = await supabase
      .from("rooms")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("room_label", candidate)
      .maybeSingle();

    if (existing.error) {
      console.error("[beds24/sync] room label probe failed", { candidate, error: existing.error });
      return null;
    }
    const holder = (existing.data as { id: string } | null)?.id ?? null;
    if (!holder || holder === selfRoomUuid) return candidate;
  }

  console.error("[beds24/sync] no free room label", { desiredLabel });
  return null;
}

/**
 * Beds24 방 하나를 `rooms` 에 반영한다. **기준은 `external_room_id` 다.**
 *
 * ## 왜 라벨로 맞추지 않는가 (2026-09-17)
 *
 * 예전에는 `onConflict: "organization_id,room_label"` 로 upsert 했다. 그런데 `rooms` 에는
 * `UNIQUE (organization_id, room_label)` 이 걸려 있고, Beds24 가 **같은 이름의 방 둘**을
 * 내려주면 두 번째 upsert 가 **첫 번째 행을 덮어썼다** — 에러도 없고 `skipped` 에도 안 남아
 * 방 하나가 조용히 증발했다.
 *
 * 실제로 아라키초A 401호가 그랬다: Beds24 에 `440617` 과 `515300` 두 유닛이 있는데 우리 표에는
 * 하나뿐이었고, `515300` 으로 들어온 예약 78건이 방을 못 찾아 `room_label = "(unknown)"` 으로
 * 쌓였다. 더 나쁜 것은 **어느 쪽이 살아남는지가 Beds24 의 응답 순서에 달려 있었다는 점**이다 —
 * 순서가 바뀌면 주 유닛의 예약이 `(unknown)` 이 되기 시작한다.
 *
 * 이제 `external_room_id` 로 기존 행을 찾고, 라벨이 겹치면 `_2` 를 붙여 **두 방이 각자의 행을
 * 갖는다.** 라벨 유니크 제약은 그대로 지킨다.
 *
 * ## 회전하는 roomId 는 어떻게 되는가
 *
 * 예전 주석이 말하던 「roomId 가 회전해도 라벨은 그대로」는 **이제 반대로 처리된다** —
 * roomId 가 바뀌면 새 방으로 들어온다. 그편이 안전하다: 우리 예약 데이터는 `raw_payload.roomId`
 * 로 방을 찾으므로, **roomId 가 곧 정체성**이다. 라벨을 정체성으로 삼으면 서로 다른 유닛이
 * 한 행에 겹쳐 앉는다.
 */
type SavedRoom = { id: string; inserted: boolean; status: "active" | "inactive" };

function toSavedRoom(data: unknown, inserted: boolean): SavedRoom | null {
  const row = data as { id: string; status?: string | null } | null;
  if (!row?.id) return null;
  return { id: row.id, inserted, status: row.status === "inactive" ? "inactive" : "active" };
}

async function upsertRoom(
  organizationId: string,
  propertyId: string,
  roomLabel: string,
  externalRoomId: string | null,
  supabase: SupabaseClient<Database>,
  /**
   * 가격 소스 연결. **`undefined` 는 「모른다」 — 저장된 값을 건드리지 않는다.**
   *
   * 예약 웹훅 경로는 방의 가격 규칙을 모른다(`/properties?includePriceRules=true` 만 안다).
   * 예전에는 기본값이 `null` 이라 **웹훅이 올 때마다 그 유닛의 가격 링크를 지웠다**(2026-09-29
   * 발견: Beds24 에는 링크가 있는데 우리 DB 에서 빠진 유닛 17개 — 전부 예약이 들어오는 판매
   * 유닛). 링크가 지워지면 가격을 쓸 때 소스가 아니라 **그 유닛에 직접** 보내고, Beds24 는 링크
   * 칸의 직접값을 무시해 되읽기가 실패로 끝났다.
   * `null` 은 「소스가 없다(자기가 소스)」로, 방 마스터 동기화만 넘긴다.
   */
  priceSourceRoomId?: string | null,
): Promise<SavedRoom | null> {
  // 최소숙박 · 상태는 **여기서 쓰지 않는다** — 주인은 캘린더(`inventory-sync.ts`). 아래 세 경로 모두 같다(2026-12-01).
  const shared = {
    organization_id: organizationId,
    property_id: propertyId,
    external_provider: "beds24" as const,
    external_room_id: externalRoomId,
  };

  // external_room_id 가 없는 방은 예전처럼 라벨로 맞출 수밖에 없다(구분할 다른 값이 없다).
  // 최소숙박 · 상태 칸은 보내지 않는다 — 이미 있는 방이면 저장값을 지키고(예전엔 웹훅의 null 로 덮어
  // 비활성 방이 active 로 되살아났다), 새 방이면 DB 기본값(최소숙박 비움 · active)으로 들어간다.
  if (!externalRoomId) {
    const result = await supabase
      .from("rooms")
      .upsert(
        { ...buildRoomIdentityUpdate(shared, priceSourceRoomId), name: roomLabel, organization_id: organizationId, room_label: roomLabel },
        { onConflict: "organization_id,room_label" },
      )
      .select("id, status")
      .single();
    if (result.error) {
      console.error("[beds24/sync] room upsert failed (no external id)", {
        roomLabel,
        error: result.error,
      });
      return null;
    }
    // 캘린더 동기화는 external_room_id 로만 방을 찾으므로, 이 방은 「새로 넣은 방」으로 셀 필요가 없다.
    return toSavedRoom(result.data, false);
  }

  const existing = await supabase
    .from("rooms")
    .select("id, room_label")
    .eq("organization_id", organizationId)
    .eq("external_provider", "beds24")
    .eq("external_room_id", externalRoomId)
    .maybeSingle();

  if (existing.error) {
    console.error("[beds24/sync] room lookup failed", { externalRoomId, error: existing.error });
    return null;
  }

  const existingRow = existing.data as { id: string; room_label: string } | null;
  // 이미 있는 방이면 **라벨을 함부로 바꾸지 않는다.** 청소 기록·교통비 등 다른 표가 라벨로
  // 붙어 있어서, Beds24 쪽 이름이 흔들릴 때마다 따라가면 그 연결이 끊긴다.
  const targetLabel = existingRow
    ? existingRow.room_label
    : await findFreeRoomLabel(organizationId, roomLabel, null, supabase);

  if (!targetLabel) return null;

  if (existingRow) {
    // **이미 있는 방에는 minStay 를 덮어쓰지 않는다** (2026-09-16 사고).
    //
    // `/properties` 의 `roomTypes[].minStay` 는 방의 **기본 설정값**이고, 활성/비활성을 가르는
    // 값은 `GET /inventory/rooms` 에서 오는 **기간별 값**이다(`inventory-sync.ts`). 여기서
    // 기본값으로 덮으면 은퇴한 유닛(minStay 50/99)이 전부 `1` 이 되어 **되살아난다** —
    // 실제로 한 번 돌렸다가 비활성 24개가 전부 활성이 됐다.
    //
    // minStay 와 status 의 주인은 inventory-sync 다. 이 동기화는 **방의 존재와 소속만** 맞춘다.
    //
    // 가격 소스 연결은 여기서 갱신한다 — `/properties?includePriceRules=true` 가 유일한
    // 출처이고, 이게 낡으면 **엉뚱한 유닛에 가격을 쓰는데 Beds24 는 성공이라 답한다.**
    const identity = buildRoomIdentityUpdate(shared, priceSourceRoomId);
    const updated = await supabase
      .from("rooms")
      .update({ ...identity, name: targetLabel, room_label: targetLabel })
      .eq("id", existingRow.id)
      .eq("organization_id", organizationId)
      .select("id, status")
      .single();
    if (updated.error) {
      console.error("[beds24/sync] room update failed", {
        externalRoomId,
        roomLabel: targetLabel,
        error: updated.error,
      });
      return null;
    }
    return toSavedRoom(updated.data, false);
  }

  if (targetLabel !== roomLabel) {
    // 조용히 넘어가지 않는다. 새 유닛이 접미사를 받았다는 사실은 사람이 알아야 한다.
    console.warn(
      `[beds24/sync] room label "${roomLabel}" already taken -> storing ${externalRoomId} as "${targetLabel}"`,
    );
  }

  const inserted = await supabase
    .from("rooms")
    .insert({ ...buildNewRoomInsert(shared, targetLabel, priceSourceRoomId), organization_id: organizationId })
    .select("id, status")
    .single();

  if (inserted.error) {
    console.error("[beds24/sync] room insert failed", {
      externalRoomId,
      roomLabel: targetLabel,
      error: inserted.error,
    });
    return null;
  }

  return toSavedRoom(inserted.data, true);
}

export type Beds24SyncResult = {
  propertyId: string | null;
  roomId: string | null;
  roomStatus: "active" | "inactive" | null;
  skipped: string[];
};

export type Beds24PropertyRoomSnapshot = {
  externalPropertyId: string;
  propertyName: string;
  rooms: Array<{
    externalRoomId: string;
    minimumStay: number | null;
    roomLabel: string;
    /**
     * 가격을 써야 할 다른 유닛의 Beds24 roomId. 자기가 소스면 `null`.
     * `priceRules[].priceLinking.roomId` 에서 온다 — `properties-room-master-sync.ts` 참고.
     */
    priceSourceRoomId?: string | null;
  }>;
};

/**
 * 새 방을 넣은 건물에서 돌린 캘린더 동기화의 결과(건물마다 한 줄).
 *
 * - `synced` — 캘린더 값으로 채웠다.
 * - `default_only` — 캘린더를 못 읽어 `/properties` 기본값으로 **비어 있던 방만** 채웠다. 다음 캘린더 동기화가 바로잡는다.
 * - `skipped` — 부르지 않았거나(10분 락이 잡혀 있음 등) 아무것도 쓰지 못했다. `reason` 에 사유.
 * - `failed` — 예외가 났다.
 */
export type Beds24CalendarFollowUp = {
  externalPropertyId: string;
  status: "synced" | "default_only" | "skipped" | "failed";
  reason: string | null;
};

export type Beds24RoomMasterSyncResult = {
  activeRooms: number;
  inactiveRooms: number;
  processedProperties: number;
  processedRooms: number;
  skipped: string[];
  calendarFollowUp: Beds24CalendarFollowUp[];
};

export async function syncBeds24PropertyAndRoom(
  organizationId: string,
  fields: Beds24RoomSyncFields,
  supabase: SupabaseClient<Database>,
): Promise<Beds24SyncResult> {
  const skipped: string[] = [];

  // 페이로드 이름을 그대로 넘긴다(null 일 수 있음). upsertProperty 는 외부 id 로 먼저
  // 해석하며 페이로드에 propName 이 없을 때 기존 property 의 이름을 원시 외부 id 로
  // 덮어쓰지 않는다.
  const propertyName = fields.propertyName;
  if (!propertyName && !fields.externalPropertyId) {
    skipped.push("property:no-name-or-id");
    skipped.push("room:property-skipped");
    return { propertyId: null, roomId: null, roomStatus: null, skipped };
  }

  const propertyId = await upsertProperty(
    organizationId,
    propertyName,
    fields.externalPropertyId,
    supabase,
  );

  if (!propertyId) {
    skipped.push("room:property-upsert-failed");
    return { propertyId: null, roomId: null, roomStatus: null, skipped };
  }

  if (!fields.roomLabel) {
    skipped.push("room:no-room-label");
    return { propertyId, roomId: null, roomStatus: null, skipped };
  }

  // 새 방이면 최소숙박 비움 · active 로 들어간다. 값은 그 건물의 다음 캘린더 동기화가 채운다 — 웹훅 경로는
  // 건물별 10분 간격 동기화(`process-webhook-booking.ts` → `syncBeds24InventoryMinimumStayThrottled`)라
  // 바로 채워진다는 보장은 없다(락이 잡혀 있으면 다음 차례까지 비움 · active).
  const room = await upsertRoom(
    organizationId,
    propertyId,
    fields.roomLabel,
    fields.externalRoomId,
    supabase,
  );
  const roomId = room?.id ?? null;
  // 페이로드 값이 아니라 **저장된** 상태를 알린다.
  const roomStatus = room?.status ?? null;

  return { propertyId, roomId, roomStatus, skipped };
}

/** 새 방을 넣은 건물의 캘린더 최소숙박 동기화. 결과는 `Beds24CalendarFollowUp` 한 줄(건물 id 빼고). */
type SyncPropertyMinimumStay = (
  organizationId: string,
  externalPropertyId: string,
  supabase: SupabaseClient<Database>,
) => Promise<Omit<Beds24CalendarFollowUp, "externalPropertyId">>;

/** 캘린더 동기화 결과 → 후속 결과 한 줄. **순수 함수**. */
export function describeCalendarFollowUp(
  result: Beds24InventorySyncResult,
): Omit<Beds24CalendarFollowUp, "externalPropertyId"> {
  if (result.skipped.length > 0) return { status: "skipped", reason: result.skipped.join(",") };
  if (result.source === "room_default") return { status: "default_only", reason: "inventory:calendar-unavailable" };
  return { status: "synced", reason: null };
}

/**
 * 기본 후속 동기화 — 웹훅과 **같은 건물별 10분 락**(`inventoryWebhookSyncLockName`)을 잡고 돈다. 잡으면 그 만료까지
 * 웹훅이 같은 건물 캘린더를 다시 부르지 않는다. 이미 잡혀 있으면 부르지 않고 `skipped` 로 알린다(그 사이 새 방은
 * 비움 · active, 다음 동기화가 채운다). `inventory-sync.ts` 와 서로 import 하므로 늦게 불러온다.
 */
const defaultSyncPropertyMinimumStay: SyncPropertyMinimumStay = async (organizationId, externalPropertyId, supabase) => {
  const { INVENTORY_WEBHOOK_SYNC_INTERVAL_MS, inventoryWebhookSyncLockName, syncBeds24InventoryMinimumStay } =
    await import("@/lib/beds24/inventory-sync");
  const lock = await acquireBeds24Lock(
    supabase,
    inventoryWebhookSyncLockName(organizationId, externalPropertyId),
    "beds24-room-master",
    INVENTORY_WEBHOOK_SYNC_INTERVAL_MS,
  );
  if (!lock.acquired) {
    return { status: "skipped", reason: lock.reason === "busy" ? "inventory:lock-held" : "inventory:lock-error" };
  }
  return describeCalendarFollowUp(await syncBeds24InventoryMinimumStay(organizationId, externalPropertyId, supabase));
};

const STATUS_READ_CHUNK = 100;

/**
 * 방 마스터(`/properties` 스냅숏)를 한 회사에 맞춘다 — **방의 존재 · 이름 · 소속 · 가격 연결만**.
 *
 * 최소숙박 · 상태는 쓰지 않는다(2026-12-01): 새 방은 비움 · active 로 넣고, 새 방이 생긴 건물만 캘린더 동기화를
 * 한 번 돌려 채운다. 보고하는 활성/비활성 수는 스냅숏 값이 아니라 **동기화가 끝난 뒤 저장된 rooms 의 상태**다
 * (스냅숏 minStay 는 방 기본값이라 은퇴 유닛도 1로 보여 「전부 활성」으로 잘못 셌다).
 */
export async function syncBeds24PropertyRoomSnapshotForOrganization(
  organizationId: string,
  snapshot: Beds24PropertyRoomSnapshot[],
  supabase: SupabaseClient<Database>,
  options: { syncMinimumStay?: SyncPropertyMinimumStay } = {},
): Promise<Beds24RoomMasterSyncResult> {
  const syncMinimumStay = options.syncMinimumStay ?? defaultSyncPropertyMinimumStay;
  let processedProperties = 0;
  // 같은 방이 두 번 처리될 수 있다(스냅숏에 같은 방 번호 · 라벨 겹침) — 집합으로 세어 수가 어긋나지 않게 한다.
  const processedRoomIds = new Set<string>();
  const skipped: string[] = [];
  const calendarFollowUp: Beds24CalendarFollowUp[] = [];

  for (const property of snapshot) {
    if (!property.propertyName || !property.externalPropertyId) {
      skipped.push("property:missing-name-or-id");
      continue;
    }

    const propertyId = await upsertProperty(
      organizationId,
      property.propertyName,
      property.externalPropertyId,
      supabase,
    );

    if (!propertyId) {
      skipped.push(`property:upsert-failed:${property.externalPropertyId}`);
      continue;
    }
    processedProperties += 1;
    let insertedInProperty = 0;

    for (const room of property.rooms) {
      if (!room.roomLabel || !room.externalRoomId) {
        skipped.push(`room:missing-label-or-id:${property.externalPropertyId}`);
        continue;
      }

      const saved = await upsertRoom(
        organizationId,
        propertyId,
        room.roomLabel,
        room.externalRoomId,
        supabase,
        room.priceSourceRoomId ?? null,
      );

      if (!saved) {
        skipped.push(`room:upsert-failed:${room.externalRoomId}`);
        continue;
      }

      processedRoomIds.add(saved.id);
      if (saved.inserted) insertedInProperty += 1;
    }

    if (insertedInProperty > 0) {
      let followUp: Omit<Beds24CalendarFollowUp, "externalPropertyId">;
      try {
        followUp = await syncMinimumStay(organizationId, property.externalPropertyId, supabase);
      } catch (error) {
        console.error("[beds24/sync] min-stay sync after new rooms failed", {
          externalPropertyId: property.externalPropertyId,
          error,
        });
        followUp = { status: "failed", reason: "inventory:exception" };
      }
      if (followUp.status !== "synced") {
        // 새 방이 비움 · active 로 남는다(또는 기본값으로만 채워졌다) — 응답과 로그에 보이게 한다.
        console.warn("[beds24/sync] calendar follow-up after new rooms did not complete", {
          externalPropertyId: property.externalPropertyId,
          ...followUp,
        });
      }
      calendarFollowUp.push({ externalPropertyId: property.externalPropertyId, ...followUp });
    }
  }

  // 저장된 상태로 센다(동기화가 끝난 뒤). 읽기에 실패하면 숫자를 지어내지 않고 0 으로 두고 사유를 남긴다.
  let activeRooms = 0;
  let inactiveRooms = 0;
  // 방이 수백 개면 `in (...)` 이 URL 길이를 넘으므로 100개씩 나눠 읽는다.
  const ids = [...processedRoomIds];
  for (let start = 0; start < ids.length; start += STATUS_READ_CHUNK) {
    const stored = await supabase
      .from("rooms")
      .select("id, status")
      .in("id", ids.slice(start, start + STATUS_READ_CHUNK));
    if (stored.error) {
      console.error("[beds24/sync] room status read failed", { error: stored.error });
      skipped.push("room:status-read-failed");
      activeRooms = 0;
      inactiveRooms = 0;
      break;
    }
    for (const row of (stored.data ?? []) as Array<{ status: string }>) {
      if (row.status === "inactive") inactiveRooms += 1;
      else activeRooms += 1;
    }
  }

  return {
    activeRooms,
    calendarFollowUp,
    inactiveRooms,
    processedProperties,
    processedRooms: processedRoomIds.size,
    skipped,
  };
}
