// 0-G G3 Q9 — 「누가」 한 곳(activityActorText): Foldy 운영팀 지원 보기 줄은 회사 직원처럼 안 보이게 그린다.
import { describe, expect, it } from "vitest";

import { activityActorText, activityTargetText, FOLDY_SUPPORT_ACTOR_KIND, isFoldySupportActor } from "@/lib/activity-log-model";
import { getDictionary } from "@/lib/i18n";

describe("activityActorText", () => {
  const d = getDictionary("ko").activityLog;
  const labels = { ...d, sources: d.sources as Record<string, string> };

  it("지원 보기 표시가 있으면 「Foldy 운영팀 · 이름」 — 이름이 없으면 팀 이름만", () => {
    const meta = { actor_kind: FOLDY_SUPPORT_ACTOR_KIND, grant_id: "g" };
    expect(activityActorText({ actor_kind: "user", actor_name: "김운영", metadata: meta }, labels)).toBe("Foldy 운영팀 · 김운영");
    expect(activityActorText({ actor_kind: "user", actor_name: "  ", metadata: meta }, labels)).toBe("Foldy 운영팀");
  });

  it("세 언어 모두 키가 있고 {name} 을 채운다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const ld = getDictionary(locale).activityLog;
      const text = activityActorText(
        { actor_kind: "user", actor_name: "A", metadata: { actor_kind: FOLDY_SUPPORT_ACTOR_KIND } },
        { ...ld, sources: ld.sources as Record<string, string> },
      );
      expect(text.startsWith("Foldy")).toBe(true);
      expect(text.endsWith(" · A")).toBe(true);
    }
  });

  it("표시가 없으면 예전 그대로 — 이름 · 삭제된 사용자 · 시스템", () => {
    expect(activityActorText({ actor_kind: "user", actor_name: "김직원", metadata: {} }, labels)).toBe("김직원");
    expect(activityActorText({ actor_kind: "user", actor_name: null }, labels)).toBe(d.unknownActor);
    expect(activityActorText({ actor_kind: "system", actor_name: null, system_source: "nope" }, labels)).toBe(d.systemActor);
  });

  it("isFoldySupportActor — 정확한 값만", () => {
    expect(isFoldySupportActor({ actor_kind: "foldy_support" })).toBe(true);
    expect(isFoldySupportActor({ actor_kind: "user" })).toBe(false);
    expect(isFoldySupportActor(null)).toBe(false);
    expect(isFoldySupportActor([])).toBe(false);
  });
});

describe("activityTargetText — 대상이 Foldy 운영팀", () => {
  const d = getDictionary("en").activityLog;
  const ctx = {
    buildingLabels: {},
    localeTag: "en-US",
    targetTypes: {},
    redacted: d.redacted,
    foldySupport: { actor: d.foldySupportActor, team: d.foldySupportTeam },
  } as unknown as Parameters<typeof activityTargetText>[1];

  it("metadata.target_kind = foldy_support 면 「Foldy support · 이름」", () => {
    expect(activityTargetText({ target_label: "Kim", metadata: { target_kind: FOLDY_SUPPORT_ACTOR_KIND } }, ctx)).toBe("Foldy support · Kim");
  });

  it("표시가 없으면 대상 이름 그대로", () => {
    expect(activityTargetText({ target_label: "/admin/users", metadata: {} }, ctx)).toBe("/admin/users");
  });
});
