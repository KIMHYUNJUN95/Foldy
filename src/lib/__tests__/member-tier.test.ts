import { describe, expect, it } from "vitest";
import { CAPABILITY_KEYS, ORG_TIERS, capabilityPolicy, tierCan, type OrgTier } from "@/config/capabilities";
import { HIDDEN_CAPABILITIES } from "@/config/capability-groups";
import { getDictionary } from "@/lib/i18n";
import {
  mapTierChangeResult,
  tierCapabilityDiff,
  formatTierBody,
  tierConfirmBody,
  tierControlFor,
  tierErrorText,
  tierLockMessage,
} from "@/lib/member-tier";

/** 단계 바꾸기(0-J J5 ③) — 결과 코드 풀이 · 고를 수 있는 단계(J-D3) · 확인 문구 · 세 언어 사전. */

describe("mapTierChangeResult — RPC 결과 코드 9개 + 오류", () => {
  it("ok · no_change 는 성공, 바뀜 여부만 다르다", () => {
    expect(mapTierChangeResult({ result: "ok", tier: "manager", previous_tier: "staff" }, null)).toEqual({ ok: true, tier: "manager", changed: true });
    expect(mapTierChangeResult({ result: "no_change", tier: "staff" }, null)).toEqual({ ok: true, tier: "staff", changed: false });
  });
  it("stale 은 지금 값을 같이 돌려준다", () => {
    expect(mapTierChangeResult({ result: "stale", tier: "admin" }, null)).toEqual({ ok: false, error: "stale", tier: "admin" });
    expect(mapTierChangeResult({ result: "stale" }, null)).toEqual({ ok: false, error: "stale" });
  });
  it.each(["forbidden", "not_found", "self", "last_owner", "invalid", "unauthenticated"] as const)("%s 는 그대로 실패 코드", (code) => {
    expect(mapTierChangeResult({ result: code }, null)).toEqual({ ok: false, error: code });
  });
  it("last_owner 도 DB 가 준 지금 단계를 같이 넘긴다", () => {
    expect(mapTierChangeResult({ result: "last_owner", tier: "admin" }, null)).toEqual({ ok: false, error: "last_owner", tier: "admin" });
  });
  it("마지막 어드민 트리거 오류는 last_owner, 그 밖 오류 · 모르는 모양은 save_failed", () => {
    expect(mapTierChangeResult(null, { message: "last_owner: cannot demote" })).toEqual({ ok: false, error: "last_owner" });
    expect(mapTierChangeResult(null, { message: "boom" })).toEqual({ ok: false, error: "save_failed" });
    expect(mapTierChangeResult({ result: "weird" }, null)).toEqual({ ok: false, error: "save_failed" });
    expect(mapTierChangeResult({ result: "ok", tier: "owner" }, null)).toEqual({ ok: false, error: "save_failed" });
    expect(mapTierChangeResult("x", null)).toEqual({ ok: false, error: "save_failed" });
  });
});

describe("tierControlFor — 고를 수 있는 단계는 서버가 정한다(J-D3)", () => {
  const base = { isSelf: false, lastOwner: false };
  it("어드민은 남의 단계를 세 단계 중 하나로", () => {
    for (const targetTier of ORG_TIERS) {
      expect(tierControlFor({ ...base, actorRank: "admin", targetTier })).toEqual({ mode: "edit", choices: ["admin", "manager", "staff"] });
    }
  });
  it("매니저 · 스태프 · 순서 없음은 글자만(매니저는 스태프→스태프뿐이라 바꿀 것이 없다)", () => {
    for (const actorRank of ["manager", "staff", null] as const) {
      for (const targetTier of ORG_TIERS) expect(tierControlFor({ ...base, actorRank, targetTier }).mode).toBe("text");
    }
  });
  it("멤버십 단계가 없으면 글자만", () => {
    expect(tierControlFor({ ...base, actorRank: "admin", targetTier: null }).mode).toBe("text");
  });
  it("내 단계는 잠금(self), 마지막 어드민도 잠금(last_owner)", () => {
    expect(tierControlFor({ actorRank: "admin", targetTier: "admin", isSelf: true, lastOwner: true })).toEqual({ mode: "locked", reason: "self" });
    expect(tierControlFor({ actorRank: "admin", targetTier: "admin", isSelf: false, lastOwner: true })).toEqual({ mode: "locked", reason: "last_owner" });
  });
});

describe("확인 문구 · 잠금 안내", () => {
  it("올리면 생기는 기능, 내리면 없어지는 기능 — 앞 3개 + 외 n개", () => {
    const up = tierCapabilityDiff("staff", "admin");
    expect(up.lost).toEqual([]);
    expect(up.gained.length).toBeGreaterThan(3);
    const down = tierCapabilityDiff("admin", "staff");
    expect(down.gained).toEqual([]);
    expect(down.lost).toEqual(up.gained);
    const c = getDictionary("ko").admin.users.console;
    const body = tierConfirmBody("staff", "admin", (k) => `<${k}>`, c);
    expect(body).toContain(`<${up.gained[0]}>, <${up.gained[1]}>, <${up.gained[2]}>`);
    expect(body).toContain(String(up.gained.length - 3));
    expect(body).not.toMatch(/\{(names|count)\}/);
  });
  it("단계는 포함 관계 — 위 단계는 아래 단계가 쓰는 기능을 모두 쓴다(어드민 ⊇ 매니저 ⊇ 스태프)", () => {
    for (const key of CAPABILITY_KEYS) {
      if (tierCan("staff", key)) expect(tierCan("manager", key)).toBe(true);
      if (tierCan("manager", key)) expect(tierCan("admin", key)).toBe(true);
    }
  });
  it("바뀌는 기능이 없으면 대체 문구(세 언어)", () => {
    for (const l of ["ko", "ja", "en"] as const) {
      const c = getDictionary(l).admin.users.console;
      expect(tierConfirmBody("manager", "manager", (k) => k, c)).toBe(c.tierBodyNone);
    }
  });
  it("확인 문구에 나올 수 있는 기능은 세 언어 모두 이름이 있다", () => {
    const shown = CAPABILITY_KEYS.filter((k) => !capabilityPolicy(k).systemOnly && !HIDDEN_CAPABILITIES.includes(k));
    for (const l of ["ko", "ja", "en"] as const) {
      const keys = getDictionary(l).admin.users.console.keys as Record<string, { label?: string } | undefined>;
      for (const k of shown) expect(keys[k]?.label, `${l}:${k}`).toBeTruthy();
    }
  });
  it("같은 단계면 바뀌는 것이 없다", () => {
    for (const t of ORG_TIERS) expect(tierCapabilityDiff(t, t)).toEqual({ gained: [], lost: [] });
  });
  it("마지막 어드민 안내는 링크 자리를 나눠 준다", () => {
    const c = getDictionary("en").admin.users.console;
    const other = tierLockMessage("last_owner", true, c);
    expect(other.tone).toBe("warn");
    expect(other.parts.some((p) => "link" in p && p.link === "people")).toBe(true);
    expect(other.parts.map((p) => ("text" in p ? p.text : "")).join("")).not.toContain("{link}");
    expect(tierLockMessage("self", false, c).parts).toEqual([{ text: c.tierSelfNote }]);
    expect(tierLockMessage("self", true, c).parts.at(-1)).toEqual({ link: "invite" });
  });
  it("stale 문구에 지금 단계가 들어간다", () => {
    const c = getDictionary("ja").admin.users.console;
    expect(tierErrorText({ error: "stale", tier: "admin" }, c)).toContain(c.histTierTo.admin);
    expect(tierErrorText({ error: "save_failed" }, c)).toBe(c.errSaveFailed);
  });
});

describe("확인 본문 「외 n개」 — 영어 단수 (J5 ④ 고치기 i18n M1)", () => {
  const en = getDictionary("en").admin.users.console;
  it("외 1개는 단수 키 — \"1 more features\" 가 나오지 않는다", () => {
    const one = formatTierBody(true, ["A", "B", "C", "D"], en);
    expect(one).toContain("1 more feature.");
    expect(one).not.toContain("features");
    expect(formatTierBody(false, ["A", "B", "C", "D"], en)).toContain("1 more feature.");
  });
  it("외 2개 이상은 복수 · 3개 이하는 이름만 · 없으면 none", () => {
    expect(formatTierBody(true, ["A", "B", "C", "D", "E"], en)).toContain("2 more features");
    expect(formatTierBody(true, ["A", "B"], en)).not.toMatch(/more/);
    expect(formatTierBody(true, [], en)).toBe(en.tierBodyNone);
  });
  it("ko · ja 도 외 1개 문구가 자리표시 없이 채워진다", () => {
    for (const l of ["ko", "ja"] as const) {
      const text = formatTierBody(true, ["A", "B", "C", "D"], getDictionary(l).admin.users.console);
      expect(text).toContain("1");
      expect(text).not.toMatch(/\{[a-z]+\}/);
    }
  });
});

describe("i18n — 단계 바꾸기 문구는 세 언어 모두, 자리표시도 같게", () => {
  const keys = [
    "tierSheetSub", "tierConfirmTitle", "tierConfirmBtn", "tierGainBody", "tierGainBodyOne", "tierGainBodyFew", "tierLoseBody", "tierLoseBodyOne", "tierLoseBodyFew", "tierBodyNone", "tierNameSep",
    "tierStaleBar", "tierSelfNote", "tierSelfLastNote", "tierInviteLink", "tierLastOther", "tierLastOtherLink", "tierToastDone", "tierNoChange",
    "tierErrForbidden", "tierErrNotFound", "tierErrSelf", "tierErrLastOwner", "tierErrInvalid", "tierErrUnauthenticated",
  ] as const;
  const holes = (text: string) => (text.match(/\{[a-z]+\}/gi) ?? []).sort();
  const dicts = (["ko", "ja", "en"] as const).map((l) => getDictionary(l).admin.users.console);
  it.each(keys)("%s", (key) => {
    const values = dicts.map((c) => c[key] as string);
    for (const v of values) expect(typeof v === "string" && v.length > 0).toBe(true);
    expect(holes(values[1])).toEqual(holes(values[0]));
    expect(holes(values[2])).toEqual(holes(values[0]));
  });
  it("tierSum 은 세 단계 모두", () => {
    for (const c of dicts) for (const t of ORG_TIERS as readonly OrgTier[]) expect(c.tierSum[t].length).toBeGreaterThan(0);
  });
});
