import { describe, expect, it } from "vitest";
import { persistDismissedKey, pruneStaleDismissKeys, readDismissedKeys, type DismissStorage } from "@/lib/platform-notice-dismiss";
import { PLATFORM_NOTICE_DISMISS_PREFIX, platformNoticeDismissKey } from "@/lib/platform-notices";

function fakeStorage(initial: Record<string, string> = {}, opts: { throwOnSet?: boolean; throwOnGet?: boolean } = {}): DismissStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => {
      if (opts.throwOnGet) throw new Error("denied");
      return data.get(k) ?? null;
    },
    setItem: (k, v) => {
      if (opts.throwOnSet) throw new Error("quota");
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

describe("Foldy 안내 닫기 저장", () => {
  const k1 = platformNoticeDismissKey("n1", "2026-12-10T01:00:00Z");

  it("닫기 클릭 → 저장소에 키가 써지고 다시 읽으면 닫힘으로 나온다", () => {
    const st = fakeStorage();
    expect(persistDismissedKey(k1, st)).toBe(true);
    expect(st.data.get(k1)).toBe("1");
    expect(readDismissedKeys([k1], st, new Set())).toBe(k1);
  });

  it("setItem 이 던져도 죽지 않고 false — 메모리에 기억한 키는 그래도 닫힘", () => {
    const st = fakeStorage({}, { throwOnSet: true });
    expect(() => persistDismissedKey(k1, st)).not.toThrow();
    expect(persistDismissedKey(k1, st)).toBe(false);
    expect(readDismissedKeys([k1], st, new Set([k1]))).toBe(k1);
    expect(readDismissedKeys([k1], st, new Set())).toBe("");
  });

  it("getItem 이 던져도 안 닫힌 것으로 본다 · 저장소가 없어도 안전", () => {
    expect(readDismissedKeys([k1], fakeStorage({ [k1]: "1" }, { throwOnGet: true }), new Set())).toBe("");
    expect(readDismissedKeys([k1], null, new Set())).toBe("");
    expect(persistDismissedKey(k1, null)).toBe(false);
  });

  it("고쳐서 updated_at 이 달라지면 키가 달라져 다시 보인다", () => {
    const st = fakeStorage();
    persistDismissedKey(k1, st);
    const edited = platformNoticeDismissKey("n1", "2026-12-10T05:00:00Z");
    expect(readDismissedKeys([edited], st, new Set())).toBe("");
  });

  it("지금 없는 안내의 예전 키만 청소한다(접두사 맞는 것만)", () => {
    const old = `${PLATFORM_NOTICE_DISMISS_PREFIX}old.2026-01-01T00:00:00Z`;
    const st = fakeStorage({ [k1]: "1", [old]: "1", other: "keep" });
    expect(pruneStaleDismissKeys(new Set([k1]), st)).toBe(1);
    expect([...st.data.keys()].sort()).toEqual([k1, "other"].sort());
  });

  it("청소 중 저장소가 던져도 0", () => {
    const st = fakeStorage({ a: "1" });
    st.removeItem = () => {
      throw new Error("x");
    };
    const stale = fakeStorage({ [`${PLATFORM_NOTICE_DISMISS_PREFIX}z`]: "1" });
    stale.removeItem = () => {
      throw new Error("x");
    };
    expect(pruneStaleDismissKeys(new Set(), stale)).toBe(0);
    expect(pruneStaleDismissKeys(new Set(), null)).toBe(0);
  });
});

describe("청소 — 쿠키로 숨긴(기간 안) 안내의 닫기 기록은 지우지 않는다", () => {
  it("현재 키 + 숨긴 키를 합친 집합으로 청소하면 숨긴 키는 남고 낡은 키만 지워진다", async () => {
    const { pruneStaleDismissKeys, PLATFORM_NOTICE_DISMISS_COOKIE } = await import("@/lib/platform-notice-dismiss");
    expect(PLATFORM_NOTICE_DISMISS_COOKIE).toBeTruthy();
    const store = new Map([
      ["foldy.platformNotice.dismissed.a.t", "1"],
      ["foldy.platformNotice.dismissed.old.t", "1"],
    ]);
    const storage = {
      get length() { return store.size; },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    pruneStaleDismissKeys(new Set(["foldy.platformNotice.dismissed.a.t"]), storage as never);
    expect([...store.keys()]).toEqual(["foldy.platformNotice.dismissed.a.t"]);
  });
});
