import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
