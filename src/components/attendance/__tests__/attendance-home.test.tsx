import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AttendanceHome } from "../attendance-home";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/mobile/attendance/actions", () => ({}));
vi.mock("@/components/shell/bottom-sheet", () => ({ BottomSheet: () => null }));

it.each(["idle", "open", "break"] as const)("%s 상태는 첫 렌더부터 근태 본문을 표시한다", (state) => {
  const session = {
    initialNow: Date.parse("2026-12-17T10:00:00+09:00"),
    clockInAt: "2026-12-17T09:00:00+09:00", clockInTimeLabel: "09:00", siteName: "Test",
    openBreakStartedAt: state === "break" ? "2026-12-17T09:58:00+09:00" : null,
    closedBreakSeconds: 0, breakCount: 0,
  };
  const render = () => renderToStaticMarkup(
    <AttendanceHome locale="ko" todayLabel="12월 17일" state={state} openSession={state === "idle" ? null : session} />,
  );
  const html = render();
  expect(html).toContain('class="att-main"');
  expect(html).not.toContain('class="skel"');
  const clock = vi.spyOn(Date, "now").mockReturnValue(session.initialNow + 9000);
  try { expect(render()).toBe(html); } finally { clock.mockRestore(); }
});
