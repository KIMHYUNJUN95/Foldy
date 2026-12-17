import { act, createElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import MobileError from "@/app/mobile/error";
import { getDictionary } from "@/lib/i18n";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), screen: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/components/fallback-screen", () => ({
  FALLBACK_PRIMARY: "", FALLBACK_SECONDARY: "",
  FallbackScreen: (props: unknown) => { mocks.screen(props); return null; },
}));

it.each(["ko", "ja", "en"])("%s 연결 복구와 수동 재시도 때 서버부터 다시 읽는다", async locale => {
  const noop = () => {};
  const doc = { nodeType: 9, documentElement: { lang: locale }, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
  const net = { onLine: false };
  vi.stubGlobal("navigator", net);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document: doc, HTMLIFrameElement: class {} }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const log = vi.spyOn(console, "error").mockImplementation(noop);
  const reset = vi.fn();
  mocks.refresh.mockClear();
  try {
    const { createRoot } = await import("react-dom/client");
    const root = createRoot({ nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: doc, addEventListener: noop, removeEventListener: noop } as unknown as Element);
    await act(async () => root.render(createElement(MobileError, { error: new Error("offline"), reset })));
    const shell = getDictionary(locale).appShell;
    const screen = () => mocks.screen.mock.calls.at(-1)?.[0];
    expect(screen()).toMatchObject({ title: shell.offlineTitle, body: shell.offlineBody });
    expect(mocks.refresh).not.toHaveBeenCalled();
    net.onLine = true;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen().title).toBe(shell.errorTitle);
    expect(mocks.refresh).toHaveBeenCalledBefore(reset);
    const retry: ReactElement<{onClick: () => void}> = screen().children[0];
    await act(async () => retry.props.onClick());
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    expect(reset).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
    window.dispatchEvent(new Event("online"));
    expect(reset).toHaveBeenCalledTimes(2);
  } finally {
    log.mockRestore();
    vi.unstubAllGlobals();
  }
});
