import { act, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const noop = () => {};
const fakeDocument = { activeElement: null, addEventListener: noop, body: {}, nodeType: 9, querySelector: () => null, removeEventListener: noop };
vi.stubGlobal("document", fakeDocument);
vi.stubGlobal("window", { HTMLIFrameElement: class {}, addEventListener: noop, clearTimeout: noop, document: fakeDocument, removeEventListener: noop, setTimeout: () => 0 });
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const h = vi.hoisted(() => ({ get: vi.fn(), haptic: vi.fn(), refresh: vi.fn(), set: vi.fn(), toast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("@/actions/yura-actions", () => ({ getYuraBundleLevelsAction: h.get, setYuraBundleLevelAction: h.set }));
vi.mock("@/lib/haptics", () => ({ haptic: h.haptic }));
vi.mock("@/components/tasks/task-toast", () => ({ TaskToast: () => null }));
vi.mock("@/components/admin/ai-setup/ai-setup-parts", () => ({ setupError: (error: string | undefined) => `error:${error ?? "none"}` }));
vi.mock("@/components/admin/shared/admin-toast", () => ({ ADMIN_TOAST_ERROR_MS: 1, AdminToast: () => null, useAdminToast: () => ({ dismiss: noop, setPaused: noop, showToast: h.toast, toast: null }) }));

import { useAiSettingsSave, useYuraLevels } from "@/components/ai-settings/use-ai-settings-save";
import type { YuraLevelsData, YuraLevelsProps } from "@/components/ai-settings/yura-levels";
import type { YuraBundleChoice } from "@/lib/ai-yura/tools/bundle-levels";
import { yuraLevelRows } from "@/lib/yura-level-rows";
import { getYuraLevelsCopy } from "@/lib/yura-levels-i18n";

/** 설정 › AI 의 저장 흐름 — 서버가 됐다고 한 것만 보이고, 연결이 끊기면 화면을 다시 부르지 않는다. */
const copy = getYuraLevelsCopy("ko");
const dataOf = (level: YuraBundleChoice["level"]): Exclude<YuraLevelsData, "failed"> => ({ bundles: [{ changes: [], key: "news", level, levels: ["off", "read"] }], canManage: true });
const NOTE = "권한이 있는 사람만";

async function mount(first: YuraLevelsData, run: (page: { now: () => YuraLevelsProps; load: (data: YuraLevelsData) => Promise<void> }) => Promise<void>) {
  const { createRoot } = await import("react-dom/client");
  let current!: YuraLevelsProps;
  function Probe({ loaded }: { loaded: YuraLevelsData }) {
    const levels = useYuraLevels(loaded, { copy, managerNote: NOTE }, useAiSettingsSave("pc", {} as never));
    useEffect(() => {
      current = levels!;
    });
    return null;
  }
  const container = { addEventListener: noop, nodeName: "DIV", nodeType: 1, ownerDocument: fakeDocument, removeEventListener: noop, tagName: "DIV" };
  const root = createRoot(container as unknown as Element);
  const load = async (data: YuraLevelsData) => act(async () => root.render(<Probe loaded={data} />));
  try {
    await load(first);
    await run({ load, now: () => current });
  } finally {
    await act(async () => root.unmount());
  }
}
const pick = (page: { now: () => YuraLevelsProps }, level: "off" | "read") => {
  const { data, onLevel } = page.now();
  return act(async () => onLevel(yuraLevelRows((data as Exclude<YuraLevelsData, "failed">).bundles)[0], level));
};
const shown = (page: { now: () => YuraLevelsProps }) => {
  const { data } = page.now();
  return data === "failed" ? data : data.bundles[0].level;
};

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
});

describe("단계 저장", () => {
  it("서버가 답하기 전에는 앞의 값, 답하면 서버가 돌려준 값 — 다시 읽은 값이 오면 그것을 따른다", async () => {
    let answer!: (value: unknown) => void;
    h.set.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await mount(dataOf("read"), async (page) => {
      await pick(page, "off");
      expect([shown(page), page.now().saving]).toEqual(["read", true]);
      expect(h.set).toHaveBeenCalledWith({ keys: ["news"], level: "off" });
      await act(async () => answer({ data: dataOf("off"), ok: true }));
      expect([shown(page), page.now().saving]).toEqual(["off", false]);
      expect(h.toast).toHaveBeenCalledWith("공지사항·게시판 설정을 저장했어요", false, undefined);
      expect([h.haptic.mock.calls.length, h.refresh.mock.calls.length]).toEqual([1, 1]);
      await page.load(dataOf("read"));
      expect(shown(page)).toBe("read");
    });
  });

  it("보이는 값을 다시 골라도 서버에 보낸다 — 그사이 다른 사람이 바꿨을 수 있다", async () => {
    h.set.mockResolvedValue({ data: dataOf("read"), ok: true });
    await mount(dataOf("read"), async (page) => {
      await pick(page, "read");
      expect(h.set).toHaveBeenCalledTimes(1);
    });
  });

  it("연결이 끊기면 앞의 값 그대로 알리기만 한다 — 다시 읽기를 부르지 않는다", async () => {
    h.set.mockRejectedValue(new TypeError("Failed to fetch"));
    await mount(dataOf("read"), async (page) => {
      await pick(page, "off");
      expect([shown(page), page.now().saving]).toEqual(["read", false]);
      expect(h.toast).toHaveBeenCalledWith("error:none", false, 1);
      expect(h.refresh).not.toHaveBeenCalled();
      expect(h.haptic).not.toHaveBeenCalled();
    });
  });

  it("서버가 거절하면 까닭을 알리고 다시 읽는다", async () => {
    h.set.mockResolvedValue({ error: "forbidden", ok: false });
    await mount(dataOf("read"), async (page) => {
      await pick(page, "off");
      expect(shown(page)).toBe("read");
      expect(h.toast).toHaveBeenCalledWith(NOTE, false, 1);
      expect(h.refresh).toHaveBeenCalledTimes(1);
    });
  });
});

describe("다시 시도", () => {
  it("읽히면 바로 보이고 저장 알림은 없다", async () => {
    h.get.mockResolvedValue({ data: dataOf("read"), ok: true });
    await mount("failed", async (page) => {
      await act(async () => page.now().onRetry());
      expect(shown(page)).toBe("read");
      expect(h.toast).not.toHaveBeenCalled();
    });
  });

  it("연결이 끊겨 있으면 알리기만 하고 화면은 그대로다", async () => {
    h.get.mockRejectedValue(new TypeError("Failed to fetch"));
    await mount("failed", async (page) => {
      await act(async () => page.now().onRetry());
      expect(shown(page)).toBe("failed");
      expect(h.toast).toHaveBeenCalledTimes(1);
      expect(h.refresh).not.toHaveBeenCalled();
    });
  });
});
