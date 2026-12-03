import { describe, expect, it } from "vitest";
import { pickWebhookOrganizationId } from "@/lib/beds24/webhook-organization";
import { decideMessageOrganization } from "@/lib/guest-messages/org-resolve";

/** 웹훅 예약의 조직은 DB 매핑이 정하고, 매핑이 없을 때만 서버 기본값으로 떨어진다. */
describe("pickWebhookOrganizationId", () => {
  it("uses the single mapped organization over the fallback", () => {
    expect(pickWebhookOrganizationId({ fallbackOrganizationId: "env-org", mappedOrganizationIds: ["org-a"] })).toBe("org-a");
  });

  it("keeps the fallback when the mapping includes it", () => {
    expect(
      pickWebhookOrganizationId({ fallbackOrganizationId: "org-b", mappedOrganizationIds: ["org-a", "org-b"] }),
    ).toBe("org-b");
  });

  it("falls back when there is no mapping", () => {
    expect(pickWebhookOrganizationId({ fallbackOrganizationId: "env-org", mappedOrganizationIds: [] })).toBe("env-org");
  });

  it("falls back when the mapping is ambiguous", () => {
    expect(
      pickWebhookOrganizationId({ fallbackOrganizationId: "env-org", mappedOrganizationIds: ["org-a", "org-b"] }),
    ).toBe("env-org");
  });

  it("dedupes repeated mapped rows", () => {
    expect(pickWebhookOrganizationId({ fallbackOrganizationId: null, mappedOrganizationIds: ["org-a", "org-a"] })).toBe(
      "org-a",
    );
  });

  it("returns null when nothing is known", () => {
    expect(pickWebhookOrganizationId({ fallbackOrganizationId: null, mappedOrganizationIds: [] })).toBeNull();
  });
});

/**
 * 연결 주소(0-C-2a)로 온 배달 — 조직은 연결 줄의 조직으로 고정.
 * 받는 것은 (i) 연결이 본 숙소 번호(`metadata.property_ids`) 이거나 (ii) 이미 같은 조직에 매핑된 것만.
 * 매핑 없는 낯선 숙소 번호는 null — 쓰지도 자동으로 만들지도 않는다(다른 회사 번호 선점 막기).
 */
describe("pickWebhookOrganizationId — pinned(연결 주소)", () => {
  const pin = (mapped: string[], fallback: string | null, externalPropertyId: string | null = "P1", propertyIds: string[] = []) =>
    pickWebhookOrganizationId({
      fallbackOrganizationId: fallback,
      mappedOrganizationIds: mapped,
      pinned: { propertyIds, externalPropertyId },
    });

  it("매핑 없고 연결이 본 숙소 번호도 아니면 null — 연결 회사로 떨어뜨리지 않는다", () => {
    expect(pin([], "org-b")).toBeNull();
    expect(pin([], "org-b", null, ["P1"])).toBeNull();
  });
  it("매핑 없어도 연결이 본 숙소 번호(metadata.property_ids)면 연결 조직", () => {
    expect(pin([], "org-b", "P1", ["P1", "P2"])).toBe("org-b");
  });
  it("매핑에 연결 조직이 있으면 연결 조직(연결 숙소 목록과 무관)", () => {
    expect(pin(["org-a", "org-b"], "org-b")).toBe("org-b");
    expect(pin(["org-b"], "org-b", "P9", [])).toBe("org-b");
  });
  it("매핑이 다른 조직만 가리키면 null — 연결 숙소 목록에 있어도", () => {
    expect(pin(["org-a"], "org-b")).toBeNull();
    expect(pin(["org-a"], "org-b", "P1", ["P1"])).toBeNull();
    expect(pin(["org-a", "org-c"], "org-b")).toBeNull();
  });
  it("연결 조직이 비면 null", () => {
    expect(pin([], null, "P1", ["P1"])).toBeNull();
    expect(pin(["org-a"], "  ")).toBeNull();
  });
});

/**
 * 선점 시나리오 — B 가 아직 Haru 에 안 만든 숙소 번호를 연결 주소로 먼저 보내도(자동 생성 = 매핑 생김),
 * 그 뒤 옛 주소(매핑 우선)로 온 Haru 예약이 B 로 가지 않는다.
 */
describe("숙소 번호 선점 막기 — 연결 주소 → 옛 주소", () => {
  it("B 의 연결 주소 배달은 매핑을 만들지 못하고, 옛 주소 배달은 Haru 로 간다", () => {
    const mapping = new Map<string, string>();
    const deliver = (externalPropertyId: string, fallback: string, pinned?: { propertyIds: string[] }) => {
      const mapped = mapping.has(externalPropertyId) ? [mapping.get(externalPropertyId)!] : [];
      const org = pickWebhookOrganizationId({
        fallbackOrganizationId: fallback,
        mappedOrganizationIds: mapped,
        ...(pinned ? { pinned: { propertyIds: pinned.propertyIds, externalPropertyId } } : {}),
      });
      if (org && !mapping.has(externalPropertyId)) mapping.set(externalPropertyId, org); // room-sync 자동 생성
      return org;
    };
    expect(deliver("HARU-NEW", "org-b", { propertyIds: ["B-1"] })).toBeNull();
    expect(mapping.has("HARU-NEW")).toBe(false);
    expect(deliver("HARU-NEW", "org-haru")).toBe("org-haru");
    expect(mapping.get("HARU-NEW")).toBe("org-haru");
  });
});

describe("decideMessageOrganization — pinned(연결 주소)", () => {
  it("다른 조직 매핑 · 낯선 숙소는 null, 연결이 본 숙소는 연결 조직, 같은 조직 매핑은 그대로", () => {
    const pinned = (externalPropertyId: string | null, propertyIds: string[] = []) => ({ organizationId: "org-b", propertyIds, externalPropertyId });
    expect(decideMessageOrganization(["org-a"], pinned("P1", ["P1"]))).toEqual({ organizationId: null });
    expect(decideMessageOrganization([], pinned("P1"))).toEqual({ organizationId: null });
    expect(decideMessageOrganization([], pinned("P1", ["P1"]))).toEqual({ organizationId: "org-b" });
    expect(decideMessageOrganization(["org-b"], pinned("P1"))).toEqual({ organizationId: "org-b" });
  });
  it("pinned 없이는 매핑이 정확히 한 회사일 때만(기본 회사로 떨어지지 않음)", () => {
    expect(decideMessageOrganization(["org-a"])).toEqual({ organizationId: "org-a" });
    expect(decideMessageOrganization([])).toEqual({ organizationId: null });
    expect(decideMessageOrganization(["org-a", "org-b"])).toEqual({ organizationId: null });
  });
});
