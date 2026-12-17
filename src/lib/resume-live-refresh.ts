import { createRouterLiveScheduler, type LiveRefreshScheduler } from "./live-refresh-schedule";

type Router = { refresh(): void };

// Next의 useRouter는 호출마다 다른 객체를 줄 수 있어 공유하는 refresh 함수로 묶는다.
// 한 번의 복귀에서만 배포 확인과 기본 갱신 중 먼저 끝난 쪽이 화면을 읽는다.
const routers = new WeakMap<Router["refresh"], Router>();
const resumes = new WeakMap<Router["refresh"], () => void>();

export function beginResume({ refresh: read }: Router) {
  const href = window.location.href;
  let refreshed = false;
  const refresh = () => {
    if (refreshed && window.location.href === href) return;
    refreshed = true;
    read();
  };
  resumes.set(read, refresh);
  return {
    refresh,
    dispose() {
      if (resumes.get(read) === refresh) resumes.delete(read);
    },
  };
}

export function createResumeLiveScheduler(
  { refresh: read }: Router,
  getOnChange?: () => (() => void) | undefined,
): LiveRefreshScheduler {
  let shared = routers.get(read);
  if (!shared) {
    shared = {
      refresh() {
        const resume = resumes.get(read);
        resumes.delete(read);
        if (resume) resume();
        else read();
      },
    };
    routers.set(read, shared);
  }
  const scheduler = createRouterLiveScheduler(shared, getOnChange);
  return {
    ...scheduler,
    onSignal(visible) {
      // 복귀 뒤 도착한 변경과 재연결은 이전 조회에 포함됐다고 가정할 수 없다.
      if (!getOnChange?.()) resumes.delete(read);
      scheduler.onSignal(visible);
    },
    onReconnect() {
      if (!getOnChange?.()) resumes.delete(read);
      scheduler.onReconnect();
    },
  };
}
