// OS 확인 · 안내 창을 하나씩 띄우고 답을 받는 규칙. 순수 함수(띄우기는 ui/confirm.ts).
// 한 번에 하나만 뜨고, 답은 한 번만 받고, 묻는 사이 대상이 바뀌었으면 「예」여도 하지 않는다.

/** 창을 띄운다. 받은 함수를 답이 정해졌을 때 부른다(여러 번 불러도 처음 것만 친다). */
type Show = (answer: (yes: boolean) => void) => void;

export type AskGate = {
  /** 확인. 이미 떠 있거나 앱이 뒤에 있으면 띄우지 않고 false. */
  ask: (show: Show) => Promise<boolean>;
  /** 안내. 떠 있는 창이 닫히고 앱이 앞에 있을 때 차례로 띄운다. 같은 `key` 가 기다리거나 떠 있으면 더하지 않는다. */
  tell: (key: string, show: Show) => void;
  /** 기다리는 안내를 버린다(로그아웃 · 회사 바꾸기). 떠 있는 창은 그대로다. */
  forget: () => void;
  /** 앱 상태(`AppState`). iOS 의 `inactive`(알림 센터 등)는 앞을 떠났지만 창은 그대로 있다. */
  follow: (state: string | null | undefined) => void;
  isOpen: () => boolean;
  subscribe: (listener: () => void) => () => void;
};

/**
 * 띄운 지 이만큼 안에 앞을 떠나 뒤(`background`)까지 갔으면 창이 못 떴을 수 있다(iOS 는 화면 없는 창이 되고, Android 는 버려진다 — 답이 영영 안 온다).
 * 돌아왔을 때 취소로 끝내 문을 푼다. 사실은 떠 있었더라도 그 창의 「예」는 치지 않으니, 다시 물으면 된다.
 */
const DOUBT_MS = 500;

/**
 * `staleMs` — 이만큼 지나도 답이 없는데 새로 확인하면 앞의 것은 잃어버린 창으로 보고 취소로 끝낸다.
 * Android 는 화면(Activity)이 새로 만들어지면 확인 창의 답이 끝내 오지 않을 수 있다 — 그 뒤 모든 확인이 막히면 안 된다.
 */
export function createAskGate({ now, staleMs }: { now: () => number; staleMs: number }): AskGate {
  type Open = { at: number; key: string | null; doubtful: boolean; settle: (yes: boolean) => void };
  let open: Open | null = null;
  let away = false;
  let leftAt = 0;
  let waiting: { key: string; show: Show }[] = [];
  const listeners = new Set<() => void>();
  const set = (next: Open | null) => {
    open = next;
    listeners.forEach((listener) => listener());
  };
  const present = (key: string | null, show: Show, done: (yes: boolean) => void) => {
    const lost = open;
    const mine: Open = {
      at: now(),
      key,
      doubtful: false,
      settle: (yes) => {
        done(yes);
        if (open !== mine) return;
        set(null);
        pump();
      },
    };
    set(mine);
    lost?.settle(false);
    try {
      show(mine.settle);
    } catch {
      mine.settle(false);
    }
  };
  function pump() {
    if (open || away) return;
    const next = waiting.shift();
    if (next) present(next.key, next.show, () => undefined);
  }
  return {
    ask: (show) =>
      new Promise<boolean>((resolve) => {
        if (away || (open && now() - open.at < staleMs)) return resolve(false);
        present(null, show, resolve);
      }),
    tell: (key, show) => {
      if (open?.key === key || waiting.some((item) => item.key === key)) return;
      waiting.push({ key, show });
      pump();
    },
    forget: () => {
      waiting = [];
    },
    follow: (state) => {
      const next = state === 'background' || state === 'inactive';
      if (next && !away) leftAt = now();
      away = next;
      if (state === 'background' && open && leftAt - open.at < DOUBT_MS) open.doubtful = true;
      if (away) return;
      if (open?.doubtful) open.settle(false);
      pump();
    },
    isOpen: () => open !== null,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** 물을 때의 대상(대화 · 회사)이 답할 때도 그대로인가. null 은 화면이 사라진 것이다. */
export function sameTarget(asked: string | null, now: string | null): boolean {
  return asked !== null && asked === now;
}
