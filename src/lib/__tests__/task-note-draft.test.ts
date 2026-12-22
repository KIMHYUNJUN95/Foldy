import { afterEach, expect, it, vi } from "vitest";
import { noteDraft } from "@/lib/task-note-draft";
import { TASK_DRAFT_TTL } from "@/lib/task-mobile-draft";
import { taskFeedback } from "@/lib/task-feedback";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const values = new Map<string,string>();
  vi.stubGlobal("window", { localStorage: {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
  } });
  return noteDraft("org", "user", "task");
}

it("업무 기록은 같은 회사, 사용자, 업무에서만 복원하고 이미 저장됐으면 비운다", () => {
  const draft = setup();
  draft.save("memo", true, "id");
  expect(noteDraft("org", "other", "task").read([])).toBeNull();
  expect(noteDraft("other", "user", "task").read([])).toBeNull();
  expect(noteDraft("org", "user", "other").read([])).toBeNull();
  expect(draft.read([])).toEqual({ body: "memo", reattach: true, id: "id" });
  expect(draft.read([{ id: "id" }])).toBeNull();
  expect(draft.read([])).toBeNull();
});

it("사진만 있던 초안도 하루 뒤에는 복원하지 않는다", () => {
  vi.useFakeTimers();
  const draft = setup();
  draft.save("", true);
  expect(draft.read([])?.reattach).toBe(true);
  vi.advanceTimersByTime(TASK_DRAFT_TTL);
  expect(draft.read([])).toBeNull();
});

it("한국어, 일본어, 영어의 진행·오류 안내를 모두 갖춘다", () => {
  for (const lang of ["ko","ja","en"]) {
    expect(Object.keys(taskFeedback(lang)).sort()).toEqual(Object.keys(taskFeedback("ko")).sort());
    expect(Object.values(taskFeedback(lang)).every(text => text.trim().length > 0)).toBe(true);
  }
});
