import "server-only";

import { discardAttempts, priorCount, recordPending } from "../guest/attempts";
import { LINK_MISS_MAX, LINK_MISS_WINDOW_MS, linkMissKey, NO_IP_HASH } from "../guest/limits";
import type { CheckinServiceClient } from "../supabase/service";

import { BUILDING_COLUMNS, toCheckinBuilding, usesSelfCheckin, type CheckinBuilding } from "./model";

// 손님 주소 `/p/<링크 id>` → 회사 + 건물(`public.buildings.guest_link_id`, 모든 회사를 통틀어 하나 — 0-D ⑤ S3-3).
// 주소에는 회사가 없다. 링크 id 한 줄이 회사와 건물을 같이 정하고, 그 뒤 읽기는 모두 그 회사 id 로 좁힌다.
// 캐시하지 않는다 — 다시 만들면 옛 주소는 다음 요청부터 닫힌다.

/** DB check `buildings_guest_link_id_format` 과 같은 모양. */
const LINK_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,39}$/;

export type GuestLink =
  | { kind: "open"; building: CheckinBuilding }
  /** 다시 만들어 버린 옛 id · 보관한 건물 · 셀프 체크인을 끈 건물 — 어느 쪽인지, 어느 회사 것인지 말하지 않는다. */
  | { kind: "closed" }
  | { kind: "unknown" };

export async function readGuestLink(db: CheckinServiceClient, linkId: string): Promise<GuestLink> {
  if (!LINK_ID_PATTERN.test(linkId)) return { kind: "unknown" };

  const { data, error } = await db.schema("public").from("buildings").select(BUILDING_COLUMNS).eq("guest_link_id", linkId).maybeSingle();
  if (error) throw new Error(`buildings 읽기 실패: ${error.message}`);
  if (data) {
    const building = toCheckinBuilding(data as unknown as Record<string, unknown>);
    return usesSelfCheckin(building) ? { kind: "open", building } : { kind: "closed" };
  }

  // 회사 조건을 걸지 않는다(orgScoped 류 금지) — 버린 id 는 모든 회사가 못 쓰는 값이고, 회사가 지워지면 organization_id 가 null 이다.
  // 회사 조건을 걸면 그런 id 가 「없는 주소」로 보인다. 읽는 칸도 id 하나뿐 — 회사 · 건물 칸은 꺼내지 않는다.
  const retired = await db.schema("public").from("buildings_retired_guest_links").select("guest_link_id").eq("guest_link_id", linkId).maybeSingle();
  if (retired.error) throw new Error(`buildings_retired_guest_links 읽기 실패: ${retired.error.message}`);
  return retired.data ? { kind: "closed" } : { kind: "unknown" };
}

/**
 * 횟수 제한을 건 찾기 — 화면(`/p/<링크 id>`)과 예약 찾기(`/api/guest/claim`)가 같이 쓴다.
 * 먼저 실패로 적고 → 자기 줄을 뺀 앞 기록으로 판정 → 맞으면 자기 줄을 지운다(lib/guest/attempts.ts 와 같은 순서 — 한꺼번에 보낸 요청이 서로를 센다).
 * 세는 것은 **없는 주소(모양이 틀린 id 포함)뿐**이다. 열린 주소와 닫힌 주소(버린 id · 보관 · 셀프 체크인 끔)는 기록이 남지 않는다 —
 * 숙소 공용 와이파이처럼 IP 하나를 여러 손님이 쓰고, 옛 QR 을 찍는 것은 잘못이 아니다.
 * 상한을 넘은 IP 도 **열린 주소는 그대로 열린다**. 없는 · 닫힌 주소만 `limited` 로 돌려 더 확인하지 못하게 한다.
 */
export async function lookupGuestLink(
  db: CheckinServiceClient,
  linkId: string,
  ip: string,
  secret: string,
  now: Date,
): Promise<GuestLink | { kind: "limited" }> {
  const key = linkMissKey(ip, secret);
  const own = await recordPending(db, [{ key_hash: key, ip_hash: NO_IP_HASH }]);
  let keep = false;
  try {
    const over = (await priorCount(db, "key_hash", key, LINK_MISS_WINDOW_MS, now, 1)) >= LINK_MISS_MAX;
    const result = await readGuestLink(db, linkId);
    if (result.kind === "open") return result;
    if (over) return { kind: "limited" };
    keep = result.kind === "unknown";
    return result;
  } finally {
    if (!keep) await discardAttempts(db, own.ids);
  }
}
