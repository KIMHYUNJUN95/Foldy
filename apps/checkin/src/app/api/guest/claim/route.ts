import { z } from "zod";

import { lookupGuestLink } from "@/lib/buildings/link";
import { discardAttempts, markSucceeded, priorAttempts, priorCount, recordPending } from "@/lib/guest/attempts";
import {
  attemptKeys,
  BUILDING_HOUR_ALERT_FAILURES,
  BUILDING_HOUR_MS,
  claimBuildingKey,
  claimLock,
  claimNameKey,
  IP_PER_MINUTE,
  NAME_DAY_MAX_FAILURES,
  NAME_DAY_MS,
  NO_IP_HASH,
  type AttemptRow,
} from "@/lib/guest/limits";
import { matchClaim } from "@/lib/guest/match";
import { clientIp, json, readJson, serverError } from "@/lib/guest/request";
import { readClaimCandidates } from "@/lib/guest/store";
import { newGuestToken } from "@/lib/guest/token";
import { createCheckinServiceClient } from "@/lib/supabase/service";
import { addDays, todayTokyo } from "@/lib/tokyo-date";

// POST /api/guest/claim — 건물 고정 링크에서 이름 + 체크인 날짜 + (예약 번호 | 전화 뒤 4자리)로 예약을 찾아 링크 토큰을 준다(16 §4).
// 회사 · 건물은 손님 링크 id(`link`, `public.buildings.guest_link_id`)로 서버가 정한다 — 요청이 회사를 고르지 못한다. 그 뒤 예약 찾기 · 잠금 키는
// 모두 그 회사 id 로 좁힌다. 없는 · 닫힌 링크는 `invalid`(400) 하나, 그런 주소를 계속 넣는 IP 는 `rate_limited`(lib/buildings/link.ts).
// 틀려도 어느 칸이 틀렸는지 말하지 않는다. 잠금(모두 같은 `locked` 응답): (IP + 건물) · (건물 + 날짜 + 이름) 각각 10분 안 5번 실패 → 10분,
// 같은 이름 하루 15번 실패. IP 당 1분 30번. 건물 전체 시간당 30번 실패는 막지 않고 경고 로그만.
// 기록은 먼저 실패로 적고 자기 줄을 뺀 앞 기록으로 판정한다(동시 요청이 서로를 세게, lib/guest/attempts.ts).
export const dynamic = "force-dynamic";

// 한 stay 에 살아 있는 개인 링크 수(일행에게 나눠 준 것 + 다시 찾은 것).
const MAX_TOKENS = 10;

const bodySchema = z
  .object({
    link: z.string().max(80).optional(),
    // 배포 전에 열어 둔 옛 화면이 보내는 이름 — 같은 값(링크 id)으로 받는다.
    building: z.string().max(80).optional(),
    lastName: z.string().trim().min(1).max(60),
    firstName: z.string().trim().min(1).max(60),
    checkInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reference: z.string().trim().max(40).optional(),
    phoneLast4: z.string().trim().regex(/^\d{4}$/).optional(),
  })
  .refine((body) => !!body.reference || !!body.phoneLast4);

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await readJson(request));
  if (!parsed.success) return json({ ok: false, error: "invalid" }, 400);
  const input = parsed.data;
  const linkId = input.link ?? input.building ?? "";
  const secret = process.env.CHECKIN_HASH_SECRET;
  if (!secret) return serverError("guest-claim", new Error("CHECKIN_HASH_SECRET 가 없습니다."));

  try {
    const db = createCheckinServiceClient();
    const now = new Date();
    const ip = clientIp(request);
    const link = await lookupGuestLink(db, linkId, ip, secret, now);
    if (link.kind === "limited") return json({ ok: false, error: "rate_limited" }, 429);
    if (link.kind !== "open") return json({ ok: false, error: "invalid" }, 400);
    const { organizationId, key: building } = link.building;

    const { keyHash, ipHash } = attemptKeys(ip, organizationId, building, secret);
    const nameKey = claimNameKey(organizationId, building, input.checkInDate, input.lastName, input.firstName, secret);
    const buildingKey = claimBuildingKey(organizationId, building, secret);
    const own = await recordPending(db, [
      { key_hash: keyHash, ip_hash: ipHash },
      { key_hash: nameKey, ip_hash: NO_IP_HASH },
      { key_hash: buildingKey, ip_hash: NO_IP_HASH },
    ]);

    const [ipRows, nameRows, ipCount, buildingFailures] = await Promise.all([
      priorAttempts(db, keyHash, 10 * 60_000, 10, now, own.ids),
      priorAttempts(db, nameKey, NAME_DAY_MS, NAME_DAY_MAX_FAILURES, now, own.ids),
      priorCount(db, "ip_hash", ipHash, 60_000, now, 1),
      priorCount(db, "key_hash", buildingKey, BUILDING_HOUR_MS, now, 1),
    ]);
    if (buildingFailures + 1 >= BUILDING_HOUR_ALERT_FAILURES) {
      // 막지 않는다 — 회사 id 와 건물 키만 남긴다(손님 정보 없음). 운영 로그에서 지켜본다.
      console.warn(`[guest-claim] 건물 시간당 실패 ${buildingFailures + 1}번: ${organizationId} ${building}`);
    }

    const rows = { ip: ipRows, name: nameRows };
    const before = claimLock(rows, now);
    if (before.lockedUntil || ipCount >= IP_PER_MINUTE) {
      await discardAttempts(db, own.ids);
      return before.lockedUntil
        ? json({ ok: false, error: "locked", locked_until: before.lockedUntil }, 429)
        : json({ ok: false, error: "rate_limited" }, 429);
    }

    // 열 수 있는 기간: 체크인 날짜가 어제(자정 넘어 도착) ~ 30일 뒤. 그보다 먼 예약은 아직 stay 가 없다(sync-stays 범위와 같다).
    const today = todayTokyo(now);
    const inWindow = input.checkInDate >= addDays(today, -1) && input.checkInDate <= addDays(today, 30);
    const match = inWindow
      ? matchClaim(await readClaimCandidates(db, organizationId, building, input.checkInDate), input)
      : ({ kind: "none" } as const);

    if (match.kind !== "one") {
      const failure: AttemptRow = { succeeded: false, attempted_at: now.toISOString() };
      const after = claimLock({ ip: [failure, ...rows.ip], name: [failure, ...rows.name] }, now);
      if (after.lockedUntil) return json({ ok: false, error: "locked", locked_until: after.lockedUntil }, 429);
      return json({ ok: false, error: "not_found", remaining: after.remaining, failures: after.failures }, 404);
    }

    // 맞았다 — IP · 이름 줄은 성공으로(앞 실패를 지운 셈), 건물 줄은 실패만 세므로 지운다.
    await markSucceeded(db, [own.idOf(keyHash), own.idOf(nameKey)]);
    await discardAttempts(db, [own.idOf(buildingKey)]);

    // 찾을 때마다 새 토큰을 하나 더 만든다 — 앞 링크(일행에게 보낸 것)는 그대로 열린다. 원문은 DB 에 없어 다시 줄 수 없다.
    const token = newGuestToken();
    // 후보를 이 회사로 좁혀 읽었으므로 맞은 stay 는 이 회사 것이다.
    const { error: tokenError } = await db
      .from("stay_tokens")
      .insert({ token_hash: token.hash, organization_id: organizationId, stay_id: match.stayId });
    if (tokenError) throw new Error(tokenError.message);
    // stay 당 최근 MAX_TOKENS 개만 남긴다.
    const { data: old } = await db
      .from("stay_tokens")
      .select("token_hash")
      .eq("organization_id", organizationId)
      .eq("stay_id", match.stayId)
      .order("created_at", { ascending: false })
      .range(MAX_TOKENS, MAX_TOKENS + 50);
    if (old?.length) await db.from("stay_tokens").delete().eq("organization_id", organizationId).in("token_hash", old.map((row) => row.token_hash as string));
    return json({ ok: true, token: token.raw });
  } catch (error) {
    return serverError("guest-claim", error);
  }
}
