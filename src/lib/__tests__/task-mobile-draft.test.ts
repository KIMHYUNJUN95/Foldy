import { afterEach, expect, it, vi } from "vitest";
import { readTaskDraft, storeTaskDraft, taskDraftName, TASK_DRAFT_TTL } from "@/lib/task-mobile-draft";

afterEach(() => vi.unstubAllGlobals());

it("사용자·업무·프로젝트·구역·지시별로 키를 나눈다", () => {
  const base = taskDraftName("u", undefined, "p", "s");
  expect(new Set([
    base, taskDraftName("v", undefined, "p", "s"), taskDraftName("u", "t", "p", "s"),
    taskDraftName("u", undefined, "q", "s"), taskDraftName("u", undefined, "p", "a"),
    taskDraftName("u", undefined, "p", "s", true),
  ]).size).toBe(6);
});

it("다른 회사·버전과 만료된 초안은 복원하지 않는다", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } });
  const key = taskDraftName("u", "t");
  const value = { title: "work" };
  storeTaskDraft("org", key, "1", value);
  expect(readTaskDraft("org", key, "1")).toEqual(value);
  expect(readTaskDraft("other", key, "1")).toBeNull();
  expect(readTaskDraft("org", key, "2")).toBe("stale");
  expect(readTaskDraft("org", key, "1", Date.now() + TASK_DRAFT_TTL)).toBeNull();
  expect(data.size).toBe(0);
});
