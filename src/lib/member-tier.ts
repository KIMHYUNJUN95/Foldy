// 단계 바꾸기(0-J J5 ③) — 순수 판정 · 결과 코드 풀이 · 문구 고르기. 서버 전용 import 없음(화면 · 액션 · 테스트가 같이 쓴다).
// 최종 판정은 DB `change_member_tier`(202612220101) — 여기 규칙은 화면에 무엇을 고를 수 있게 보일지 정할 뿐이다(J-D3 와 같은 식).
// 설계: docs/engineering/17-appendix/17f-0J-roles.md · docs/product/01-user-roles.md 「J5 ③」

import { CAPABILITY_KEYS, ORG_TIERS, capabilityPolicy, tierCan, type Capability, type OrgTier } from "@/config/capabilities";
import { HIDDEN_CAPABILITIES } from "@/config/capability-groups";
import type { ActorRank } from "@/lib/user-management-gate";

export function isOrgTier(value: unknown): value is OrgTier {
  return typeof value === "string" && (ORG_TIERS as readonly string[]).includes(value);
}

/**
 * 단계 칸을 어떻게 보일지(서버가 정해 패널 데이터에 싣는다 — 화면은 그대로 그리기만).
 * - `edit`: 고르기 버튼(`choices` 가운데 지금 단계가 아닌 것을 고르면 확인).
 * - `locked`: 어드민이 보지만 바꿀 수 없음 — `self`(내 단계 · DB `self`) · `last_owner`(마지막 어드민 · DB `last_owner`). 버튼은 흐리게.
 * - `text`: 글자만(매니저 · 스태프 · 멤버십 없음 — 매니저는 스태프에게 스태프만 줄 수 있어 사실상 바꿀 것이 없다, J-D3).
 */
export type TierControl =
  | { mode: "edit"; choices: OrgTier[] }
  | { mode: "locked"; reason: "self" | "last_owner" }
  | { mode: "text" };

/**
 * 고를 수 있는 단계 — DB `tier_change_allowed` 와 같은 규칙(J-D3): 어드민 순서는 누구든 어느 단계로나(자기 말고), 매니저는 스태프를 스태프로만,
 * 그 밖은 없음. 마지막 어드민은 어드민에서 내릴 수 없다(J3c 트리거). 운영자 멤버는 어드민 순서(`actorRankInOrg`).
 */
export function tierControlFor(input: {
  actorRank: ActorRank | null;
  targetTier: OrgTier | null;
  isSelf: boolean;
  /** 대상이 그 회사의 마지막 활성 · 운영자 아닌 어드민(`removesLastOwner`). */
  lastOwner: boolean;
}): TierControl {
  const { actorRank, targetTier } = input;
  if (!targetTier || actorRank !== "admin") return { mode: "text" };
  if (input.isSelf) return { mode: "locked", reason: "self" };
  if (input.lastOwner && targetTier === "admin") return { mode: "locked", reason: "last_owner" };
  return { mode: "edit", choices: [...ORG_TIERS] };
}

/** 단계를 바꾸면 새로 생기는 키 · 없어지는 키(화면에 그리는 키만 — 시스템 전용 · 숨긴 키 빼고, `CAPABILITY_KEYS` 순서). */
export function tierCapabilityDiff(from: OrgTier, to: OrgTier): { gained: Capability[]; lost: Capability[] } {
  const gained: Capability[] = [];
  const lost: Capability[] = [];
  for (const key of CAPABILITY_KEYS) {
    if (capabilityPolicy(key).systemOnly || HIDDEN_CAPABILITIES.includes(key)) continue;
    const before = tierCan(from, key);
    const after = tierCan(to, key);
    if (after && !before) gained.push(key);
    else if (before && !after) lost.push(key);
  }
  return { gained, lost };
}

export type TierChangeError =
  | "forbidden"
  | "not_found"
  | "self"
  | "stale"
  | "last_owner"
  | "invalid"
  | "unauthenticated"
  | "save_failed";

export type TierChangeResult =
  | { ok: true; tier: OrgTier; changed: boolean }
  | { ok: false; error: TierChangeError; tier?: OrgTier };

const FAIL_CODES: readonly TierChangeError[] = ["forbidden", "not_found", "self", "last_owner", "invalid", "unauthenticated"];

/**
 * `change_member_tier` 응답 → 액션 결과. 코드 9개를 모두 받는다:
 * ok · no_change(바뀐 것 없음 — 성공이지만 `changed: false`) · stale(지금 값 `tier` 같이) · forbidden · not_found · self · last_owner ·
 * invalid · unauthenticated. RPC 오류는 마지막 어드민 트리거 메시지면 `last_owner`, 그 밖은 `save_failed`. 모르는 모양도 `save_failed`.
 */
export function mapTierChangeResult(data: unknown, error: { message?: string } | null | undefined): TierChangeResult {
  if (error) return { ok: false, error: error.message?.includes("last_owner") ? "last_owner" : "save_failed" };
  if (!data || typeof data !== "object") return { ok: false, error: "save_failed" };
  const row = data as { result?: unknown; tier?: unknown };
  const tier = isOrgTier(row.tier) ? row.tier : undefined;
  switch (row.result) {
    case "ok":
    case "no_change":
      return tier ? { ok: true, tier, changed: row.result === "ok" } : { ok: false, error: "save_failed" };
    case "stale":
    case "last_owner":
      // 둘 다 DB 가 지금 단계를 같이 돌려준다 — 화면이 지금 값을 보일 수 있게 넘긴다.
      return tier ? { ok: false, error: row.result, tier } : { ok: false, error: row.result };
    default:
      if (typeof row.result === "string" && (FAIL_CODES as readonly string[]).includes(row.result)) {
        return { ok: false, error: row.result as TierChangeError };
      }
      return { ok: false, error: "save_failed" };
  }
}

type TierCopy = {
  tierErrForbidden: string;
  tierErrNotFound: string;
  tierErrSelf: string;
  tierErrLastOwner: string;
  tierErrInvalid: string;
  tierErrUnauthenticated: string;
  tierStaleBar: string;
  errSaveFailed: string;
  histTierTo: Record<OrgTier, string>;
};

/** 실패 코드 → 문구(대시보드 · 모바일 공용). stale 은 지금 값이 있으면 그 값을 넣은 알림 줄 문구. */
export function tierErrorText(result: { error: TierChangeError; tier?: OrgTier }, c: TierCopy): string {
  switch (result.error) {
    case "forbidden":
      return c.tierErrForbidden;
    case "not_found":
      return c.tierErrNotFound;
    case "self":
      return c.tierErrSelf;
    case "last_owner":
      return c.tierErrLastOwner;
    case "invalid":
      return c.tierErrInvalid;
    case "unauthenticated":
      return c.tierErrUnauthenticated;
    case "stale":
      return result.tier ? c.tierStaleBar.replace("{to}", c.histTierTo[result.tier]) : c.tierStaleBar.replace("{to}", "—");
    default:
      return c.errSaveFailed;
  }
}

type LockCopy = { tierSelfNote: string; tierSelfLastNote: string; tierLastOther: string };

/**
 * 잠긴 단계 칸의 안내(마지막 어드민 문구는 여기 한 곳에서만 고른다 — 대시보드 · 모바일 공용).
 * `parts` 는 글 · 링크 순서. 링크 `invite` = 멤버 초대 · `people` = 사람 목록(다른 사람을 어드민으로).
 */
export function tierLockMessage(
  reason: "self" | "last_owner",
  lastOwner: boolean,
  c: LockCopy,
): { tone: "note" | "warn"; parts: ({ text: string } | { link: "invite" | "people" })[] } {
  if (reason === "self") {
    if (!lastOwner) return { tone: "note", parts: [{ text: c.tierSelfNote }] };
    return { tone: "note", parts: [{ text: c.tierSelfLastNote }, { link: "invite" }] };
  }
  const [before, after = ""] = c.tierLastOther.split("{link}");
  return { tone: "warn", parts: [{ text: before }, { link: "people" }, { text: after }] };
}

type TierBodyCopy = {
  tierGainBody: string;
  tierGainBodyOne: string;
  tierGainBodyFew: string;
  tierLoseBody: string;
  tierLoseBodyOne: string;
  tierLoseBodyFew: string;
  tierNameSep: string;
  tierBodyNone: string;
};

/** 이름 목록 → 본문 — 앞 3개 + 「외 n개」. 「외 1개」는 영어 단수(feature)가 달라 `…One` 키를 쓴다(ko · ja 는 같은 글). */
export function formatTierBody(up: boolean, names: readonly string[], c: TierBodyCopy): string {
  if (names.length === 0) return c.tierBodyNone;
  const shown = names.slice(0, 3).join(c.tierNameSep);
  const rest = names.length - 3;
  if (rest === 1) return (up ? c.tierGainBodyOne : c.tierLoseBodyOne).replace("{names}", shown).replace("{count}", "1");
  if (rest > 1) return (up ? c.tierGainBody : c.tierLoseBody).replace("{names}", shown).replace("{count}", String(rest));
  return (up ? c.tierGainBodyFew : c.tierLoseBodyFew).replace("{names}", shown);
}

/** 확인 창 본문 — 앞 3개 기능 이름 + 「외 n개」(3개 이하면 이름만). 이름은 화면 언어 사전에서. 바뀌는 기능이 없으면 `tierBodyNone`. */
export function tierConfirmBody(from: OrgTier, to: OrgTier, label: (key: Capability) => string, c: TierBodyCopy): string {
  const { gained, lost } = tierCapabilityDiff(from, to);
  if (gained.length === 0 && lost.length === 0) return c.tierBodyNone;
  const up = gained.length >= lost.length;
  return formatTierBody(up, (up ? gained : lost).map(label), c);
}
