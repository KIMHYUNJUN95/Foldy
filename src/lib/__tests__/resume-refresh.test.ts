import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createResumeLiveScheduler } from "@/lib/resume-live-refresh";
import { ResumeRefresh } from "@/components/shell/resume-refresh";

const state = vi.hoisted(() => ({
  refresh: vi.fn(), reload: vi.fn(), overlay: false, cleanup: () => {},
}));
vi.mock("react", () => ({ useEffect: (setup: () => () => void) => { state.cleanup = setup(); } }));
vi.mock("next/navigation", () => ({ useRouter: () => state, usePathname: () => "/mobile" }));
vi.mock("@/lib/swipe-back/controller", () => ({ hasOpenOverlay: () => state.overlay }));

const doc = Object.assign(new EventTarget(), {
  photoDraft: false, unsavedDraft: false,
  querySelector(selector: string) {
    if (selector === '[data-unsaved-draft="true"]') return this.unsavedDraft ? {} : null;
    return this.photoDraft && selector === '[data-photo-draft="true"]' ? {} : null;
  },
  visibilityState: "visible", activeElement: null, querySelectorAll: () => [] as { value: string }[],
});
const location = { href: "https://example.org/mobile", reload: state.reload };
const pending = vi.fn<typeof fetch>();
let resolveBuild: (res: Response) => void;
function visibility(value: string) {
  doc.visibilityState = value;
  doc.dispatchEvent(new Event("visibilitychange"));
}
function resume(ms = 300_000) {
  visibility("hidden");
  vi.advanceTimersByTime(ms);
  visibility("visible");
}
async function respond(build = "new") {
  resolveBuild(Response.json({ build }));
  await vi.advanceTimersByTimeAsync(0);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("FOLDY_DEPLOY_ID", "old");
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("window", Object.assign(new EventTarget(), { location }));
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", pending.mockImplementation(() => new Promise<Response>((resolve) => { resolveBuild = resolve; })));
  location.href = "https://example.org/mobile";
  state.overlay = false;
  doc.visibilityState = "visible";
  doc.photoDraft = false;
  doc.unsavedDraft = false;
  doc.querySelectorAll = () => [];
  ResumeRefresh();
});
afterEach(() => {
  state.cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("짧은 복귀와 중복 이벤트를 건너뛰고 새 배포만 다시 연다", async () => {
  resume(299_999);
  expect(pending).not.toHaveBeenCalled();
  resume();
  visibility("visible");
  await respond();
  expect(pending).toHaveBeenCalledTimes(1);
  expect(state.reload).toHaveBeenCalledTimes(1);
  expect(state.refresh).not.toHaveBeenCalled();
});
it.each(["draft", "overlay", "input"])("응답 대기 중 %s 보호", async kind => {
  resume();
  if (kind === "draft") doc.querySelectorAll = () => [{ value: "draft" }];
  if (kind === "overlay") state.overlay = true;
  if (kind === "input") doc.dispatchEvent(new Event("input"));
  await respond();
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledTimes(1);
});
it.each(["hidden", "unmount", "route", "offline"])("응답 대기 중 %s 뒤에는 무시", async kind => {
  resume();
  if (kind === "hidden") visibility("hidden");
  if (kind === "unmount") state.cleanup();
  if (kind === "route") location.href += "?next=1";
  if (kind === "offline") vi.stubGlobal("navigator", { onLine: false });
  await respond();
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.refresh).not.toHaveBeenCalled();
});
it("시간 초과는 서버 내용만 한 번 갱신하고 늦은 응답을 버린다", async () => {
  resume();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(pending.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(state.refresh).toHaveBeenCalledTimes(1);
  await respond();
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledTimes(1);
});

it("같은 배포면 서버 내용만 갱신한다", async () => {
  resume();
  await respond("old");
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledTimes(1);
});

it("두 번째 복귀 중 첫 응답이 도착해도 새 요청을 취소하지 않는다", async () => {
  resume();
  const stale = resolveBuild;
  resume();
  stale(Response.json({ build: "new" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(pending.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(pending.mock.calls[1][1]?.signal?.aborted).toBe(false);
  expect(state.reload).not.toHaveBeenCalled();
  await respond();
  expect(state.reload).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("배포 확인 중 다시 숨겼다가 곧바로 돌아오면 확인을 이어 간다", async () => {
  resume();
  resume(1_000);
  expect(pending).toHaveBeenCalledTimes(2);
  expect(pending.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await respond("old");
  expect(state.refresh).toHaveBeenCalledTimes(1);
  resume(1_000);
  expect(pending).toHaveBeenCalledTimes(2);
});

it("다른 주소로 돌아오면 이전 화면의 확인을 이어 가지 않는다", () => {
  resume();
  visibility("hidden");
  location.href += "?new=1";
  vi.advanceTimersByTime(1_000);
  visibility("visible");
  expect(pending).toHaveBeenCalledTimes(1);
});

it.each(["before", "during"])("사진만 첨부한 초안도 보호한다 (%s)", async timing => {
  doc.photoDraft = timing === "before";
  resume();
  if (timing === "during") {
    doc.photoDraft = true;
    await respond();
  } else {
    expect(pending).not.toHaveBeenCalled();
  }
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledTimes(1);
});

it("시각 변경 뒤 포커스와 저장 막대가 없어도 설정 화면의 초안을 지키고 저장 후 새 배포를 반영한다", async () => {
  doc.unsavedDraft = true;
  resume();
  expect(pending).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledTimes(1);
  doc.unsavedDraft = false;
  resume();
  await respond();
  expect(state.reload).toHaveBeenCalledTimes(1);
});

it("배포 확인 중 버튼으로 변경한 설정도 보호한다", async () => {
  resume();
  doc.unsavedDraft = true;
  await respond();
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledTimes(1);
});

it.each([100, 1200])("5분 복귀와 실시간 갱신을 한 번만 실행한다 (배포 확인 %ims)", async delay => {
  const subs = Array.from({ length: 2 }, () => createResumeLiveScheduler({ refresh: state.refresh }));
  const sync = () => subs.forEach(s => doc.visibilityState === "hidden" ? s.onHidden() : s.onVisible());
  doc.addEventListener("visibilitychange", sync);
  try {
    resume();
    vi.advanceTimersByTime(delay);
    await respond("old");
    vi.advanceTimersByTime(1500);
    expect(state.refresh).toHaveBeenCalledTimes(1);
  } finally {
    doc.removeEventListener("visibilitychange", sync);
    subs.forEach(s => s.dispose());
  }
});

it.each(["change", "reconnect"])("복귀 직후 %s 신호는 새로 읽고 직접 갱신도 유지한다", async signal => {
  const custom = vi.fn();
  const live = createResumeLiveScheduler({ refresh: state.refresh });
  const local = createResumeLiveScheduler({ refresh: state.refresh }, () => custom);
  live.onHidden();
  local.onHidden();
  resume();
  live.onVisible();
  local.onVisible();
  await respond("old");
  if (signal === "change") live.onSignal(true);
  else live.onReconnect();
  vi.advanceTimersByTime(700);
  expect(state.refresh).toHaveBeenCalledTimes(2);
  expect(custom).toHaveBeenCalledOnce();
  live.dispose();
  local.dispose();
});

it("짧은 복귀에서도 같은 갱신 함수만 묶고 다른 라우터는 따로 읽는다", () => {
  const other = vi.fn();
  const subs = [state.refresh, state.refresh, other].map(refresh => createResumeLiveScheduler({ refresh }));
  subs.forEach(sub => sub.onHidden());
  resume(90_000);
  subs.forEach(sub => sub.onVisible());
  vi.advanceTimersByTime(700);
  expect(pending).not.toHaveBeenCalled();
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(other).toHaveBeenCalledOnce();
  subs.forEach(sub => sub.dispose());
});

function network(onLine: boolean) {
  vi.stubGlobal("navigator", { onLine });
  window.dispatchEvent(new Event(onLine ? "online" : "offline"));
}

it("오프라인 복귀 뒤 재연결과 실시간 조회를 합치고 사진 초안을 지킨다", () => {
  const live = createResumeLiveScheduler(state);
  doc.photoDraft = true;
  network(false);
  resume();
  expect(pending).not.toHaveBeenCalled();
  network(true);
  live.onReconnect();
  network(true);
  vi.advanceTimersByTime(700);
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(state.reload).not.toHaveBeenCalled();
  live.dispose();
});

it("숨은 동안 연결이 회복되면 보일 때 한 번만 읽는다", () => {
  visibility("hidden");
  network(false);
  network(true);
  vi.advanceTimersByTime(300_000);
  expect(state.refresh).not.toHaveBeenCalled();
  visibility("visible");
  vi.advanceTimersByTime(700);
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(pending).not.toHaveBeenCalled();
});

it("재연결 직후 잠깐 숨겼으면 대기 중이던 조회를 다음 복귀로 넘긴다", () => {
  network(false);
  network(true);
  resume(1_000);
  vi.advanceTimersByTime(700);
  expect(state.refresh).toHaveBeenCalledOnce();
});

const nativeStatus = vi.hoisted(() => ({
  emit: (_status: { connected: boolean }) => { void _status; },
  remove: vi.fn(async () => {}),
}));
vi.mock("@capacitor/network", () => ({
  Network: {
    async addListener(_event: string, handler: typeof nativeStatus.emit) {
      nativeStatus.emit = handler;
      return { remove: nativeStatus.remove };
    },
    getStatus: async () => ({ connected: false }),
  },
}));

it("WebView의 offline 상태가 늦게 풀려도 OS 재연결을 한 번 처리한다", async () => {
  state.cleanup();
  Object.assign(window, { Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true } });
  network(false);
  ResumeRefresh();
  await vi.dynamicImportSettled();
  resume();
  nativeStatus.emit({ connected: true });
  nativeStatus.emit({ connected: true });
  network(true);
  vi.advanceTimersByTime(700);
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(state.reload).not.toHaveBeenCalled();
  state.cleanup();
  expect(nativeStatus.remove).toHaveBeenCalledOnce();
});

it("pagehide 뒤 pageshow만 받아도 미뤘던 재연결을 한 번 처리한다", () => {
  window.dispatchEvent(new Event("pagehide"));
  network(false);
  network(true);
  vi.advanceTimersByTime(300_000);
  expect(state.refresh).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("pageshow"));
  vi.advanceTimersByTime(700);
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(pending).not.toHaveBeenCalled();
});

it("첫 pageshow는 무시하고 복귀 신호가 겹쳐도 새 배포를 한 번만 연다", async () => {
  window.dispatchEvent(new Event("pageshow"));
  expect(pending).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("pagehide"));
  vi.advanceTimersByTime(300_000);
  window.dispatchEvent(new Event("pageshow"));
  expect(pending).toHaveBeenCalledOnce();
  visibility("visible");
  await respond();
  expect(pending).toHaveBeenCalledOnce();
  expect(state.reload).toHaveBeenCalledOnce();
});

it("숨은 상태의 pageshow는 기다리고 보일 때 초안을 보호한다", () => {
  visibility("hidden");
  vi.advanceTimersByTime(300_000);
  window.dispatchEvent(new Event("pageshow"));
  expect(pending).not.toHaveBeenCalled();
  doc.unsavedDraft = true;
  visibility("visible");
  window.dispatchEvent(new Event("pageshow"));
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(state.reload).not.toHaveBeenCalled();
  expect(pending).not.toHaveBeenCalled();
});
