import { act, useEffect } from "react";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 교통비 패널 — 승인 · 반려 직후 처리자 이름이 역할 이름으로 보이던 것(2026-11-29 리뷰).
 * 처리 전 읽은 상세는 reviewerName=null 이라, 상태가 바뀌면 상세를 다시 읽어야 이름이 보인다.
 * 실제 `useTransportDetail` 을 react-dom + act 로 돌린다(jsdom 없음 — guest-messages-write-throw 시험과 같은 방식).
 */

const noop = () => {};
const fakeDocument = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
(globalThis as { document?: unknown }).document = fakeDocument;
(globalThis as { window?: unknown }).window = { document: fakeDocument, addEventListener: noop, removeEventListener: noop, HTMLIFrameElement: class {} };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Detail = { ok: true; reviewerName: string | null } | { ok: false; reason: string };
type Hook = typeof import("@/components/admin/attendance/use-transport-detail").useTransportDetail;
let createRoot: typeof import("react-dom/client").createRoot;
let useTransportDetail: Hook;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ useTransportDetail } = await import("@/components/admin/attendance/use-transport-detail"));
});

describe("useTransportDetail — 상태가 바뀌면 상세를 다시 읽는다", () => {
  it("submitted → approved: 처리자 이름이 서버 값으로 바뀐다 · 같은 상태로 다시 그려도 더 읽지 않는다", async () => {
    let serverReviewer: string | null = null;
    const calls: string[] = [];
    const load = async (userId: string, ym: string): Promise<Detail> => {
      calls.push(`${userId}|${ym}`);
      return { ok: true, reviewerName: serverReviewer };
    };
    const errors: unknown[] = [];
    const seen: { current: Detail | null } = { current: null };
    function Probe({ status }: { status: string }) {
      const { detail } = useTransportDetail<Detail>("u1", "2026-11", status, load, (r) => errors.push(r));
      useEffect(() => {
        seen.current = detail;
      });
      return null;
    }
    const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
    const root = createRoot(container as unknown as Element);
    await act(async () => root.render(<Probe status="submitted" />));
    expect(seen.current).toEqual({ ok: true, reviewerName: null });

    serverReviewer = "김현준";
    await act(async () => root.render(<Probe status="approved" />));
    expect(seen.current).toEqual({ ok: true, reviewerName: "김현준" });
    expect(calls).toHaveLength(2);

    await act(async () => root.render(<Probe status="approved" />));
    expect(calls).toHaveLength(2);
    expect(errors).toEqual([]);
    await act(async () => root.unmount());
  });

  it("읽기 실패는 onError 로 넘긴다(던짐은 null)", async () => {
    const errors: unknown[] = [];
    function Probe({ fail }: { fail: "result" | "throw" }) {
      useTransportDetail<Detail>(
        "u1",
        "2026-11",
        fail,
        async () => {
          if (fail === "throw") throw new Error("network");
          return { ok: false, reason: "error" };
        },
        (r) => errors.push(r),
      );
      return null;
    }
    const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
    const root = createRoot(container as unknown as Element);
    await act(async () => root.render(<Probe fail="result" />));
    await act(async () => root.render(<Probe fail="throw" />));
    expect(errors).toEqual([{ ok: false, reason: "error" }, null]);
    await act(async () => root.unmount());
  });
});
