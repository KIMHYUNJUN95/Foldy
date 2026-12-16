import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CleaningCompletionPanel } from "@/components/cleaning/cleaning-completion-panel";

vi.mock("@/app/mobile/cleaning/actions", () => ({
  cancelCleaningSession: vi.fn(),
  completeCleaningSession: vi.fn(),
}));

function renderTimer(startedAt: string) {
  const props: ComponentProps<typeof CleaningCompletionPanel> = {
    sessionId: "session",
    startedAt,
    initialNowMs: Date.parse("2026-12-16T01:30:00Z"),
    startedAtLabel: "",
    taskLabel: "",
    roomLabel: "",
    metaLine: "",
    lostHref: "/mobile/requests",
    maintenanceHref: "/mobile/requests",
    labels: {} as ComponentProps<typeof CleaningCompletionPanel>["labels"],
  };
  return renderToStaticMarkup(createElement(CleaningCompletionPanel, props));
}

it("진행 중인 청소에 다시 들어가면 첫 HTML부터 경과 시간과 링을 함께 표시한다", () => {
  const html = renderTimer("2026-12-16T09:00:00+09:00");
  expect(html).toContain(">1:30:00</span>");
  expect(html).toContain(`stroke-dasharray="${Math.PI * 88} ${2 * Math.PI * 88}"`);
});

it.each(["invalid", "2026-12-16T02:00:00Z"])("시작 시각 오류나 미래 시각은 0초로 처리한다 (%s)", startedAt => {
  const html = renderTimer(startedAt);
  expect(html).toContain(">0:00</span>");
  expect(html).not.toContain("NaN");
});
