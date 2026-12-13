import { describe, expect, it } from "vitest";
import { CAPABILITY_GROUPS, HIDDEN_CAPABILITIES } from "@/config/capability-groups";
import { CAPABILITY_KEYS, ORG_TIERS, TIER_CAPABILITIES, capabilityPolicy, type Capability } from "@/config/capabilities";
import { DEFAULT_ENABLED_FEATURES, FEATURE_KEYS, type FeatureKey } from "@/config/features";
import { getDictionary } from "@/lib/i18n";
import {
  CAPABILITY_FEATURE,
  buildTierPermissionTable,
  buildTierPermissionView,
  capabilityVisibleForCompany,
  onlyOnGroups,
} from "@/lib/tier-permission-view";

const ALL = [...FEATURE_KEYS] as FeatureKey[];
const keysOf = (tier: (typeof ORG_TIERS)[number], features: readonly FeatureKey[]) =>
  buildTierPermissionTable(tier, features).groups.flatMap((group) => group.rows.map((row) => row.key));
const onKeysOf = (tier: (typeof ORG_TIERS)[number], features: readonly FeatureKey[]) =>
  buildTierPermissionTable(tier, features).groups.flatMap((group) => group.rows.filter((row) => row.on).map((row) => row.key));

describe("단계별 권한 보기 셀렉터 (0-J J5 ④)", () => {
  it("켜진 줄은 단계 표(TIER_CAPABILITIES = DB capability_tiers)와 같다 — 기능 전부 켠 회사", () => {
    for (const tier of ORG_TIERS) {
      const shown = new Set(keysOf(tier, ALL));
      const expected = TIER_CAPABILITIES[tier].filter((key) => shown.has(key));
      expect(onKeysOf(tier, ALL).sort()).toEqual([...expected].sort());
    }
  });

  it("세 단계가 같은 줄을 같은 순서로 보여 준다(비교 가능) · 줄은 묶음 표의 키만", () => {
    const admin = keysOf("admin", ALL);
    expect(keysOf("manager", ALL)).toEqual(admin);
    expect(keysOf("staff", ALL)).toEqual(admin);
    expect(admin).toEqual(CAPABILITY_GROUPS.flatMap((group) => [...group.keys]));
  });

  it("시스템 전용 · 숨김 키는 줄이 없다", () => {
    const shown = new Set<Capability>(keysOf("admin", ALL));
    for (const key of CAPABILITY_KEYS) {
      if (capabilityPolicy(key).systemOnly || HIDDEN_CAPABILITIES.includes(key)) expect(shown.has(key)).toBe(false);
    }
  });

  it("어드민은 보이는 줄이 모두 켜짐, 스태프는 청소 작업 하나", () => {
    const admin = buildTierPermissionTable("admin", ALL);
    expect(admin.on).toBe(admin.total);
    expect(onKeysOf("staff", ALL)).toEqual(["cleaning.work"]);
  });

  it("회사가 끈 기능(D11)의 키는 줄째 빠지고, 묶음이 비면 묶음도 빠진다", () => {
    const view = buildTierPermissionView([]);
    for (const tier of ORG_TIERS) {
      const keys = keysOf(tier, []);
      for (const key of Object.keys(CAPABILITY_FEATURE) as Capability[]) expect(keys).not.toContain(key);
      expect(view[tier].groups.map((group) => group.id)).not.toContain("recruit");
    }
    // 채용만 켠 회사 — 채용 묶음은 돌아오고 할 일 · 업무일지 · 제안함 키는 여전히 없다.
    const recruitOnly = keysOf("manager", ["recruit"]);
    expect(recruitOnly).toContain("job_application.read");
    expect(recruitOnly).not.toContain("task.manage_any");
    expect(recruitOnly).not.toContain("can_generate_report");
    expect(recruitOnly).not.toContain("suggestion.manage_any");
  });

  it("빈 회사(기능 행 없음 → 기본값)에서도 표가 나온다", () => {
    const view = buildTierPermissionView(DEFAULT_ENABLED_FEATURES);
    for (const tier of ORG_TIERS) expect(view[tier].groups.length).toBeGreaterThan(0);
    expect(view.admin.total).toBe(view.manager.total);
    expect(onKeysOf("staff", DEFAULT_ENABLED_FEATURES)).toEqual(["cleaning.work"]);
    expect(capabilityVisibleForCompany("admin_web.access", [])).toBe(true);
  });

  it("묶음 숫자: on = 켜진 줄 수, total = 줄 수, 표 합계 = 묶음 합", () => {
    for (const features of [ALL, [] as FeatureKey[]]) {
      for (const tier of ORG_TIERS) {
        const table = buildTierPermissionTable(tier, features);
        for (const group of table.groups) {
          expect(group.total).toBe(group.rows.length);
          expect(group.on).toBe(group.rows.filter((row) => row.on).length);
        }
        expect(table.on).toBe(table.groups.reduce((sum, group) => sum + group.on, 0));
        expect(table.total).toBe(table.groups.reduce((sum, group) => sum + group.total, 0));
      }
    }
  });

  it("「켜진 것만 보기」는 켜진 줄만 남기고 묶음 숫자는 그대로", () => {
    const table = buildTierPermissionTable("manager", ALL);
    const only = onlyOnGroups(table);
    for (const group of only) {
      expect(group.rows.every((row) => row.on)).toBe(true);
      const full = table.groups.find((g) => g.id === group.id)!;
      expect(group.on).toBe(full.on);
      expect(group.total).toBe(full.total);
    }
    expect(only.reduce((sum, group) => sum + group.rows.length, 0)).toBe(table.on);
  });

  it("기능 묶음 키는 실제 권한 키 · 실제 기능 키다", () => {
    for (const [key, feature] of Object.entries(CAPABILITY_FEATURE)) {
      expect(CAPABILITY_KEYS).toContain(key);
      expect(FEATURE_KEYS).toContain(feature);
    }
  });

  // 고치기 1차 L2 — 손으로 적은 매핑이 새 키를 빠뜨리면 여기서 실패한다. 기능마다 「그 기능의 키」를 이름 규칙으로 정하고,
  // 규칙에 걸리는 모든 권한 키가 매핑에 그 기능으로 있어야 한다(반대로 매핑의 키도 규칙에 걸려야 한다).
  const FEATURE_KEY_RULES: Record<FeatureKey, (key: string) => boolean> = {
    recruit: (key) => key.startsWith("job_application."),
    tasks: (key) => key.startsWith("task."),
    work_report: (key) => /(^|[._])(work_)?report($|[._])/.test(key) && !key.startsWith("bug."),
    suggestions: (key) => key.startsWith("suggestion."),
  };

  it("기능 묶음의 모든 키가 매핑에 있다(새 키를 빠뜨리면 실패) · 매핑의 키는 그 기능 규칙에 맞다", () => {
    for (const feature of FEATURE_KEYS) {
      const owned = CAPABILITY_KEYS.filter(FEATURE_KEY_RULES[feature]);
      expect(owned.length, `${feature} 에 속한 키가 없다`).toBeGreaterThan(0);
      for (const key of owned) expect(CAPABILITY_FEATURE[key], `${key} → ${feature}`).toBe(feature);
    }
    for (const [key, feature] of Object.entries(CAPABILITY_FEATURE) as [Capability, FeatureKey][]) {
      expect(FEATURE_KEY_RULES[feature](key), `${key} 는 ${feature} 규칙에 안 맞음`).toBe(true);
    }
  });

  it("채용 묶음(recruit) 키는 모두 recruit 기능에 묶인다", () => {
    const recruit = CAPABILITY_GROUPS.find((group) => group.id === "recruit");
    for (const key of recruit?.keys ?? []) expect(CAPABILITY_FEATURE[key as Capability]).toBe("recruit");
  });
});

describe("단계별 권한 보기 문구 — ko · ja · en", () => {
  const TPV_KEYS = ["tpvEntry", "tpvEntryMeta", "tpvTitle", "tpvSub", "tpvTierAria", "tpvCan", "tpvCannot", "tpvBack", "tpvNoneOn", "wPermCount", "wPermOnlyOn", "wPermGroupCount"] as const;
  for (const locale of ["ko", "ja", "en"] as const) {
    it(`${locale}: 문구 · 묶음 이름 · 줄 이름이 모두 있다`, () => {
      const c = getDictionary(locale).admin.users.console;
      for (const key of TPV_KEYS) expect(typeof c[key] === "string" && c[key].length > 0).toBe(true);
      expect(c.tpvTitle).toContain("{tier}");
      expect(c.tpvEntryMeta).toContain("{tier}");
      for (const group of CAPABILITY_GROUPS) expect(c.permGroups[group.id]).toBeTruthy();
      for (const key of keysOf("admin", ALL)) expect((c.keys as Record<string, { label: string }>)[key]?.label).toBeTruthy();
    });
  }
  it("세 언어가 서로 다른 글이다(복사 누락 방지)", () => {
    const [ko, ja, en] = (["ko", "ja", "en"] as const).map((l) => getDictionary(l).admin.users.console);
    expect(new Set([ko.tpvCan, ja.tpvCan, en.tpvCan]).size).toBe(3);
    expect(new Set([ko.tpvSub, ja.tpvSub, en.tpvSub]).size).toBe(3);
    expect(ko.keys["admin_web.access"].label).toBe("관리 화면 열기");
  });
});
