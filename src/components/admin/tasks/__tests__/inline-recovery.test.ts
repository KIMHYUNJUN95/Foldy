import { expect, it } from "vitest";
import { InlineRecovery } from "../inline-recovery";

it("연속 등록 중 첫 저장 실패가 다음 글이나 사진을 덮지 않는다", () => {
  const recovery = new InlineRecovery();
  const canRestore = recovery.afterReset();
  expect(canRestore()).toBe(true);
  recovery.changed();
  expect(canRestore()).toBe(false);
});

it("두 번째 등록까지 마친 빈칸에는 마지막 저장 실패만 복원한다", () => {
  const recovery = new InlineRecovery();
  const first = recovery.afterReset();
  const second = recovery.afterReset();
  expect(second()).toBe(true);
  expect(first()).toBe(false);
});
