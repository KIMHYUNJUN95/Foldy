import { describe, expect, it } from "vitest";
import {
  clearOrgScopedStorage,
  orgKey,
  readOrgItem,
  removeOrgItem,
  writeOrgItem,
  type OrgStorage,
} from "@/lib/org-storage";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function fakeStorage(initial: Record<string, string> = {}): OrgStorage & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

function throwingStorage(): OrgStorage {
  const fail = () => {
    throw new Error("SecurityError");
  };
  return { length: 0, key: fail, getItem: fail, setItem: fail, removeItem: fail };
}

describe("orgKey", () => {
  it("foldy:org:<회사>:<키>", () => {
    expect(orgKey(A, "cleaning.manualBuilding")).toBe(`foldy:org:${A}:cleaning.manualBuilding`);
  });
});

describe("읽기 · 쓰기 — 회사마다 따로", () => {
  it("A 회사에 쓴 값은 B 회사에서 안 보인다", () => {
    const s = fakeStorage();
    writeOrgItem(s, A, "k", "a-value");
    expect(readOrgItem(s, A, "k")).toBe("a-value");
    expect(readOrgItem(s, B, "k")).toBeNull();
    removeOrgItem(s, A, "k");
    expect(readOrgItem(s, A, "k")).toBeNull();
  });

  it("옛 키(회사 이름 없음)는 처음 읽을 때 지금 회사 키로 한 번 옮기고 지운다", () => {
    const s = fakeStorage({ "foldy.cleaning.manualBuilding": "아라키초A" });
    expect(readOrgItem(s, A, "cleaning.manualBuilding", "foldy.cleaning.manualBuilding")).toBe("아라키초A");
    expect(s.dump()).toEqual({ [orgKey(A, "cleaning.manualBuilding")]: "아라키초A" });
    // 옮긴 뒤 다른 회사는 그 값을 물려받지 않는다.
    expect(readOrgItem(s, B, "cleaning.manualBuilding", "foldy.cleaning.manualBuilding")).toBeNull();
  });

  it("새 키가 이미 있으면 옛 키는 지우기만(새 값 우선)", () => {
    const s = fakeStorage({ "old": "stale", [orgKey(A, "k")]: "fresh" });
    expect(readOrgItem(s, A, "k", "old")).toBe("fresh");
    expect(s.dump()).toEqual({ [orgKey(A, "k")]: "fresh" });
  });

  it("새 키 쓰기가 실패(가득 참)하면 옛 값을 지우지 않는다", () => {
    const s = fakeStorage({ old: "keep-me" });
    const full = { ...s, setItem: () => {
      throw new Error("QuotaExceededError");
    } } as OrgStorage;
    Object.defineProperty(full, "length", { get: () => s.length });
    expect(readOrgItem(full, A, "k", "old")).toBe("keep-me");
    expect(s.dump()).toEqual({ old: "keep-me" });
  });

  it("저장소가 없거나 던져도 조용히 null", () => {
    expect(readOrgItem(null, A, "k", "old")).toBeNull();
    expect(readOrgItem(throwingStorage(), A, "k", "old")).toBeNull();
    expect(() => writeOrgItem(throwingStorage(), A, "k", "v")).not.toThrow();
    expect(() => removeOrgItem(throwingStorage(), A, "k")).not.toThrow();
  });
});

describe("clearOrgScopedStorage — 회사 바꿀 때 정리", () => {
  it("회사 키 · 회사에 묶인 옛 키만 지우고 화면 접힘 같은 기기 설정은 남긴다", () => {
    const local = fakeStorage({
      [orgKey(A, "cleaning.manualBuilding")]: "x",
      [orgKey(B, "ops.salesExcluded")]: "[]",
      "foldy.cleaning.manualBuilding": "legacy",
      "stayops.ops-sales-excluded.v2": "[]",
      // 남아야 하는 것
      "foldy.mobileSideNav.collapsed": "1",
      "foldy.entryDay.admin": "2026-12-07",
      "foldy.calPick.view": "list",
      "foldy:announcement-popup-hidden-until:user-1": "{}",
    });
    const session = fakeStorage({
      "taskDraft:create:new": "{}",
      "linen-draft:create:아라키초A:": "{}",
      [orgKey(A, "taskDraft:create:new")]: "{}",
      "foldy-linen-just-saved": "{}",
      "stayops:swipe-snapshots": "[]",
      // 남아야 하는 것
      "foldy:gm-drafts:v1": "{}",
      "stayops:history-urls": "{}",
      "foldy.loginRise": "{}",
    });

    clearOrgScopedStorage([local, session]);

    expect(local.dump()).toEqual({
      "foldy.mobileSideNav.collapsed": "1",
      "foldy.entryDay.admin": "2026-12-07",
      "foldy.calPick.view": "list",
      "foldy:announcement-popup-hidden-until:user-1": "{}",
    });
    expect(session.dump()).toEqual({
      "foldy:gm-drafts:v1": "{}",
      "stayops:history-urls": "{}",
      "foldy.loginRise": "{}",
    });
  });

  it("저장소가 던져도 멈추지 않는다", () => {
    const ok = fakeStorage({ [orgKey(A, "k")]: "v" });
    expect(() => clearOrgScopedStorage([throwingStorage(), ok, null])).not.toThrow();
    expect(ok.dump()).toEqual({});
  });
});
