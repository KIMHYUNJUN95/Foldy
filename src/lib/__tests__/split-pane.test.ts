import { describe, expect, it } from "vitest";
import { isPaneDocument, isSplitPaneMessage, matchesDetail, paneLinkReplaces, SPLIT_DETAIL_PATTERNS as P } from "@/lib/split-pane";

describe("split pane detail patterns", () => {
  it("opens details (and their edit screens) in the pane", () => {
    expect(matchesDetail(P.tasks, "/mobile/tasks/abc?occurrence=2026-10-05")).toBe(true);
    expect(matchesDetail(P.tasks, "/mobile/tasks/abc/edit")).toBe(true);
    expect(matchesDetail(P.requests, "/mobile/requests/maintenance/12")).toBe(true);
    expect(matchesDetail(P.requests, "/mobile/requests/orders/9")).toBe(true);
    expect(matchesDetail(P.complaints, "/mobile/complaints/reviews/77")).toBe(true);
    expect(matchesDetail(P.board, "/mobile/board/5/edit")).toBe(true);
    expect(matchesDetail(P.linen, "/mobile/linen-return/record/3")).toBe(true);
  });

  it("keeps create screens and sub-lists out of the pane", () => {
    expect(matchesDetail(P.tasks, "/mobile/tasks/new")).toBe(false);
    expect(matchesDetail(P.tasks, "/mobile/tasks/projects/1")).toBe(false);
    expect(matchesDetail(P.requests, "/mobile/requests/lost-found/disposed")).toBe(false);
    expect(matchesDetail(P.requests, "/mobile/requests/orders/new")).toBe(false);
    expect(matchesDetail(P.complaints, "/mobile/complaints/new")).toBe(false);
    expect(matchesDetail(P.board, "/mobile/board/compose")).toBe(false);
    expect(matchesDetail(P.suggestions, "/mobile/suggestions/referenced")).toBe(false);
    expect(matchesDetail(P.bugs, "/mobile/bugs")).toBe(false);
  });

  it("users opens a member detail, not the invites tab (2026-10-20)", () => {
    expect(matchesDetail(P.users, "/mobile/users/cb934ba7-66b2-49a9-abdc-3fff26fa80ab")).toBe(true);
    expect(matchesDetail(P.users, "/mobile/users/invites")).toBe(false);
    expect(matchesDetail(P.users, "/mobile/users")).toBe(false);
    expect(matchesDetail(P.users, "/mobile/users/documents")).toBe(false);
    // J5 ④ — 단계별 권한 보기는 같은 칸 안에서 바뀐다. 서류 · 초대 아래 주소 · 시프트는 아니다.
    expect(matchesDetail(P.users, "/mobile/users/cb934ba7-66b2-49a9-abdc-3fff26fa80ab/permissions")).toBe(true);
    expect(matchesDetail(P.users, "/mobile/users/documents/permissions")).toBe(false);
    expect(matchesDetail(P.users, "/mobile/users/invites/permissions")).toBe(false);
    expect(matchesDetail(P.users, "/mobile/users/documents/cb934ba7-66b2-49a9-abdc-3fff26fa80ab")).toBe(false);
    expect(matchesDetail(P.users, "/mobile/users/cb934ba7-66b2-49a9-abdc-3fff26fa80ab/shift")).toBe(false);
  });

  it("staff papers open one person, not the list (R4 2026-10-26)", () => {
    expect(matchesDetail(P.staffDocs, "/mobile/users/documents/cb934ba7-66b2-49a9-abdc-3fff26fa80ab")).toBe(true);
    expect(matchesDetail(P.staffDocs, "/mobile/users/documents/cb934ba7-66b2-49a9-abdc-3fff26fa80ab?upload=1")).toBe(true);
    expect(matchesDetail(P.staffDocs, "/mobile/users/documents")).toBe(false);
    // 연결(PMS 0-C-3) — Slack · Beds24 상세만 칸으로, 목록 자체는 아니다.
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/slack")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/beds24?slack=connected")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations")).toBe(false);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/pricelabs")).toBe(false);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/channels/0b0e9c1e-1111-4222-8333-444455556666")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/channels/0b0e9c1e-1111-4222-8333-444455556666/events")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/channels/0b0e9c1e-1111-4222-8333-444455556666/log")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/channels/0b0e9c1e-1111-4222-8333-444455556666/logs")).toBe(false);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/channels")).toBe(false);
    // Slack 하위(리포트 채널 · 예비 웹훅)와 웹훅 목록도 칸 안에서 — 빠지면 칸이 닫히고 화면 전체가 넘어간다.
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/slack/backup")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/slack/reports/work_report")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/slack/reports")).toBe(false);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/slack/reports/a/b")).toBe(false);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/webhooks")).toBe(true);
    expect(matchesDetail(P.integrations, "/mobile/settings/integrations/webhooks/x")).toBe(false);
  });

  it("notifications open any feature detail in the pane, nothing else (2026-10-05)", () => {
    expect(matchesDetail(P.notifications, "/mobile/requests/maintenance/abc?from=notif")).toBe(true);
    expect(matchesDetail(P.notifications, "/mobile/tasks/123")).toBe(true);
    expect(matchesDetail(P.notifications, "/mobile/announcements/9")).toBe(true);
    expect(matchesDetail(P.notifications, "/mobile/attendance/correction/status")).toBe(false);
    expect(matchesDetail(P.notifications, "/mobile/calendar")).toBe(false);
    expect(matchesDetail(P.notifications, "/mobile/tasks/new")).toBe(false);
  });

  it("only trusts its own message shape", () => {
    expect(isSplitPaneMessage({ kind: "mutated", type: "stayops-pane" })).toBe(true);
    expect(isSplitPaneMessage({ type: "other" })).toBe(false);
    expect(isSplitPaneMessage(null)).toBe(false);
  });
});

describe("칸 안 하위 화면 링크는 바꿔 넣기(paneLinkReplaces)", () => {
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
  const root = (pane: boolean) => ({ hasAttribute: (name: string) => pane && name === "data-pane" });
  it("태블릿 칸(html[data-pane]) 안이면 replace — ‹ 뒤로 한 번에 같은 화면이 두 번 쌓이지 않게", () => {
    expect(isPaneDocument(root(true))).toBe(true);
    expect(paneLinkReplaces({ ...click, inPane: isPaneDocument(root(true)) })).toBe(true);
  });
  it("폰 · 폴드(칸 밖)는 push 그대로 — 밀어서 뒤로가 돌아올 곳이 있게", () => {
    expect(isPaneDocument(root(false))).toBe(false);
    expect(isPaneDocument(null)).toBe(false);
    expect(paneLinkReplaces({ ...click, inPane: false })).toBe(false);
  });
  it("새 탭 · 다른 단추 · 이미 막힌 클릭은 건드리지 않는다", () => {
    expect(paneLinkReplaces({ ...click, inPane: true, metaKey: true })).toBe(false);
    expect(paneLinkReplaces({ ...click, inPane: true, ctrlKey: true })).toBe(false);
    expect(paneLinkReplaces({ ...click, inPane: true, shiftKey: true })).toBe(false);
    expect(paneLinkReplaces({ ...click, inPane: true, button: 1 })).toBe(false);
    expect(paneLinkReplaces({ ...click, inPane: true, defaultPrevented: true })).toBe(false);
  });
});
