/**
 * 스와이프 뒤로가기의 「아래에 깔리는 이전 화면」 — 화면을 떠나는 순간의 DOM 복제본.
 *
 * 문서: docs/product/16-mobile-navigation.md 「뒤로가기 — 화면 스와이프」
 *
 * 네이티브 앱은 이전 화면이 메모리에 살아 있어 밀 때 아래에 그릴 수 있다. Next App Router 는 이동하면 이전 화면을
 * 없애므로, **떠나는 순간 화면의 DOM 을 복제해** 기록 번호별로 보관한다(Hotwire Native · Safari 가 떠날 때 화면을 찍어 두는
 * 것과 같은 자리). 이미지가 아니라 같은 DOM · 같은 CSS 라 해상도 · 글꼴이 그대로이고, 캡처 권한이나 네이티브 빌드가 필요 없다.
 *
 * **보이는 부분만 복제한다(2026-10-08 병목 점검).** 밀 때 보이는 것은 떠날 때의 한 화면뿐이다. 통째로 복제하면 긴 목록
 * (노드 9천 개)에서 복제 22ms · 스크롤 수집 40ms · 붙여 배치하기 145ms(CPU 4배 감속 기준)가 들어 드래그 첫 프레임이 끊겼다.
 * 그래서 위에서부터 내려가며 화면(± 여유) 밖에 있는 요소는 **같은 태그 · 같은 크기의 빈 칸**으로 바꾼다 — 자리와 스크롤
 * 높이는 그대로라 스크롤 위치를 되돌릴 수 있다. 블록 흐름에서 연달아 화면 밖인 형제는 칸 하나로 합친다.
 *
 * - 스크롤 위치는 복제되지 않으므로, 내려가는 길에 만난 스크롤 영역의 위치를 복제본 요소와 짝지어 둔다.
 * - `<iframe>`(2분할 칸)은 다시 불러오므로 빈 칸으로, `<canvas>` 는 그림을 옮겨 그린다, `<svg>` 는 통째로.
 * - 같은 번호의 다른 주소(대체 이동 · 기록이 갈라진 뒤)는 주소를 대조해 쓰지 않는다.
 * - 메모리 — 최근 `MAX_SNAPSHOTS` 개만 둔다.
 * - **새로고침 · 앱을 다시 연 뒤에도 쓰게(2026-10-20 점검)** — 맡긴 복제본을 한가할 때 HTML 로 sessionStorage 에도 둔다(최근
 *   `MAX_STORED` 개, 사용자별). 전에는 메모리에만 있어서 새로고침 뒤나 5단계보다 깊이 갔다 돌아올 때 밀면 아래가 빈 회색 판이었다.
 *   스크롤 위치는 복제본 요소의 `data-sb-scroll` 에 적어 두어 HTML 로 되살려도 맞춘다.
 * - **개인정보(2026-10-26)** — 복제본에는 게스트 이름 · 연락처 같은 화면 내용이 그대로 들어 있다. 그래서 로그아웃할 때
 *   (`clearSwipeSnapshots`) · 다른 사용자가 화면을 잡을 때(`trackScreen` 의 사용자가 바뀌면) 메모리 · sessionStorage 를 모두 비운다.
 *   `data-no-snapshot` 이 붙은 요소는 속을 복제하지 않고 같은 크기의 빈 칸으로 둔다(민감한 칸 opt-out).
 * - **`data-snapshot-ignore`** — 이 안의 변화(1초마다 바뀌는 경과 시계 · 당겨서 새로고침 띠)는 「화면이 바뀌었다」로 세지 않는다.
 *   전엔 시계가 바뀔 때마다 다시 복제가 잡혀 1.5초마다 화면 전체를 복제했다.
 */

type ScrollMark = [element: HTMLElement, top: number, left: number];

export type ScreenSnapshot = {
  url: string;
  node: HTMLElement;
  scrolls: ScrollMark[];
};

const MAX_SNAPSHOTS = 5;
const MAX_STORED = 10;
/** 한 화면 HTML 이 이보다 크면 저장하지 않는다(sessionStorage 는 보통 5MB). */
const MAX_STORED_CHARS = 600_000;
const STORAGE_KEY = "stayops:swipe-snapshots";
const SCROLL_ATTR = "data-sb-scroll";
/** 지금 로그인한 사용자 — 저장본은 이 사용자 것만 쓴다(같은 탭에서 다른 계정으로 바뀌어도 남의 화면이 깔리지 않게). */
let owner = "";
/** 로그아웃 뒤 — 사용자가 다시 화면을 잡을 때까지(`trackScreen`) 아무것도 저장하지 않는다(떠나는 화면의 마지막 맡김 포함). */
let suspended = false;
const NO_SNAPSHOT_ATTR = "data-no-snapshot";
const IGNORE_SELECTOR = "[data-snapshot-ignore]";
/** 화면 밖이라도 이 거리(px) 안이면 복제한다 — 경계에 걸친 줄의 그림자 · 테두리가 잘리지 않게. */
const MARGIN = 48;
const snapshots = new Map<number, ScreenSnapshot>();

function remember(index: number, snapshot: ScreenSnapshot) {
  snapshots.delete(index);
  snapshots.set(index, snapshot);
  while (snapshots.size > MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value as number);
}

// 같은 기록 번호에 연속으로 맡기면 최신 복제본만 직렬화한다. 사용자 전환 시 예약도 무효화한다.
let pendingWrites = new Map<number, ScreenSnapshot>();
const invalidated = new Set<number>();
const serialized = new Map<number, StoredSnapshot | null>();

type Viewport = { top: number; bottom: number; left: number; right: number };

function isOutside(rect: DOMRect, view: Viewport): boolean {
  if (rect.width === 0 && rect.height === 0) return false; // 크기 없는 것(절대 위치 자식을 품은 껍데기 등)은 따라 내려간다
  return rect.bottom < view.top || rect.top > view.bottom || rect.right < view.left || rect.left > view.right;
}

/** 화면 밖 요소 자리 — 같은 태그 · 클래스(여백 · 테두리 규칙 유지)에 크기만 고정하고 속은 비운다. */
function placeholderFor(element: Element, rect: DOMRect): Element {
  const shell = element.cloneNode(false) as Element;
  if (shell instanceof HTMLElement || shell instanceof SVGElement) {
    shell.removeAttribute("id");
    shell.style.cssText += `;box-sizing:border-box;width:${rect.width}px;height:${rect.height}px;min-height:${rect.height}px;max-height:${rect.height}px;overflow:hidden;`;
  }
  return shell;
}

/** 블록 흐름(세로로 쌓이는) 부모인가 — 그렇다면 화면 밖 형제들을 칸 하나로 합쳐도 자리가 같다. */
function isBlockFlow(parent: Element): boolean {
  const style = getComputedStyle(parent);
  if (style.display === "block" || style.display === "flow-root") return true;
  return style.display === "flex" && style.flexDirection === "column" && style.flexWrap === "nowrap";
}

function copyCanvas(source: HTMLCanvasElement, target: HTMLCanvasElement) {
  try {
    target.getContext("2d")?.drawImage(source, 0, 0);
  } catch {
    // WebGL · 오염된 캔버스 — 빈 채로 둔다.
  }
}

/** `source` 의 보이는 부분만 복제한다. `scrolls` 에 스크롤 영역 위치를 모은다. */
function cloneVisible(source: Element, view: Viewport, scrolls: ScrollMark[]): Element {
  if (source instanceof SVGSVGElement) return source.cloneNode(true) as Element;
  if (source instanceof HTMLIFrameElement) {
    const blank = document.createElement("div");
    blank.className = source.className;
    return blank;
  }
  const copy = source.cloneNode(false) as Element;
  // 같은 id 가 둘이면 label · aria-labelledby · getElementById 가 엉킨다(svg 안의 그라데이션 id 는 그대로 — 그림이 깨진다).
  if (copy instanceof HTMLElement) copy.removeAttribute("id");
  if (source instanceof HTMLCanvasElement) {
    copyCanvas(source, copy as HTMLCanvasElement);
    return copy;
  }
  if (source instanceof HTMLElement && (source.scrollTop !== 0 || source.scrollLeft !== 0)) {
    scrolls.push([copy as HTMLElement, source.scrollTop, source.scrollLeft]);
    copy.setAttribute(SCROLL_ATTR, `${source.scrollTop},${source.scrollLeft}`);
  }

  const mergeable = source.childElementCount > 8 && isBlockFlow(source);
  // 연달아 화면 밖인 형제 묶음 — 첫 요소의 위 여백 · 끝 요소의 아래 여백을 칸에 옮겨야 여백 겹침까지 같은 자리가 된다.
  let run: { first: Element; firstRect: DOMRect; lastRect: DOMRect; last: Element } | null = null;
  const flush = () => {
    if (!run) return;
    const spacer = document.createElement("div");
    const marginTop = getComputedStyle(run.first).marginTop;
    const marginBottom = getComputedStyle(run.last).marginBottom;
    spacer.style.cssText = `height:${Math.max(0, run.lastRect.bottom - run.firstRect.top)}px;margin:${marginTop} 0 ${marginBottom};flex:none;`;
    copy.appendChild(spacer);
    run = null;
  };

  for (let child = source.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      flush();
      copy.appendChild(child.cloneNode(false));
      continue;
    }
    if (!(child instanceof Element)) continue;
    const rect = child.getBoundingClientRect();
    if (child.hasAttribute(NO_SNAPSHOT_ATTR)) {
      // 복제 제외 — 자리만 같은 크기 빈 칸으로(내용은 메모리 · 저장본 어디에도 남지 않는다).
      flush();
      // 속성(aria-label · title · data-*)에도 내용이 들 수 있어 태그 · 클래스만 옮긴다.
      const blank = document.createElement(child instanceof HTMLElement ? child.tagName.toLowerCase() : "div");
      if (child.getAttribute("class")) blank.setAttribute("class", child.getAttribute("class")!);
      blank.setAttribute("style", `box-sizing:border-box;width:${rect.width}px;height:${rect.height}px;overflow:hidden;visibility:hidden;`);
      copy.appendChild(blank);
      continue;
    }
    if (isOutside(rect, view)) {
      // 흐름 순서대로 아래로 이어지는 형제만 묶는다(절대 위치 등 순서를 벗어난 것은 제 칸). 요소마다 getComputedStyle 을
      // 부르면 긴 목록에서 그것만으로 수백 ms 가 들어(2026-10-08 측정) 위치 비교로 대신한다.
      const inFlow = !run || rect.top >= run.lastRect.bottom - 1;
      if (mergeable && inFlow) {
        if (run) {
          run.last = child;
          run.lastRect = rect;
        } else {
          run = { first: child, firstRect: rect, last: child, lastRect: rect };
        }
      } else {
        flush();
        copy.appendChild(placeholderFor(child, rect));
      }
      continue;
    }
    flush();
    copy.appendChild(cloneVisible(child, view, scrolls));
  }
  flush();
  return copy;
}

function buildSnapshot(root: HTMLElement): Omit<ScreenSnapshot, "url"> | null {
  const startedAt = performance.now();
  try {
    const view: Viewport = {
      bottom: window.innerHeight + MARGIN,
      left: -MARGIN,
      right: window.innerWidth + MARGIN,
      top: -MARGIN,
    };
    const scrolls: ScrollMark[] = [];
    const node = cloneVisible(root, view, scrolls) as HTMLElement;
    return { node, scrolls };
  } catch {
    return null;
  } finally {
    // 성능 패널 · 실기기 원격 디버깅에서 비용을 바로 보이게.
    performance.measure?.("swipe-back:capture", { start: startedAt });
  }
}

/** 화면이 바뀐 뒤 한가할 때 다시 복제하기까지 기다리는 시간 · 최소 간격(ms) — 시계처럼 계속 바뀌는 화면이 CPU 를 잡아먹지 않게. */
const RECAPTURE_DELAY_MS = 250;
const RECAPTURE_MIN_INTERVAL_MS = 1500;

export type ScreenCapture = {
  /** 화면을 떠날 때 — 지금 복제본을 기록 번호 `index` 에 맡긴다(오래됐으면 그 자리에서 다시 복제). */
  commit: (index: number, url: string) => void;
  dispose: () => void;
};

/**
 * 화면 하나의 복제본을 **미리, 한가할 때** 만들어 둔다(2026-10-08 병목 점검).
 *
 * 떠나는 순간(이동 커밋 안)에 복제하면 DOM 이 반쯤 바뀐 상태라 화면 전체를 다시 배치하게 된다 — 긴 목록에서 복제 자체는
 * 27ms 인데 강제 배치가 155ms 를 더했다(CPU 4배 감속). 그래서:
 * - 화면이 뜬 뒤 · 스크롤이 멈춘 뒤 · 내용이 바뀐 뒤 한가할 때(requestIdleCallback) 복제해 둔다.
 * - 다른 화면 링크는 클릭 처리를 막지 않고 다음 유휴 시간에 먼저 복제한다. 같은 탭을 다시 누르면 기존 예약을 유지한다.
 * - 떠날 때는 만들어 둔 것을 맡기기만 한다. 그래도 오래됐으면(버튼으로 이동 직전에 내용이 바뀐 경우) 그 자리에서 복제한다.
 */
type StoredSnapshot = { index: number; url: string; owner: string; html: string };

function readStored(): StoredSnapshot[] {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? (parsed as StoredSnapshot[]) : [];
  } catch {
    return [];
  }
}

function writeStored(entries: StoredSnapshot[]) {
  // 자리가 모자라면 오래된 것부터 버리고 다시.
  for (let list = entries; list.length > 0; list = list.slice(1)) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      return;
    } catch {
      // 계속 줄인다.
    }
  }
  // 용량 부족으로 교체에 실패해도 오래된 복제본은 되살리지 않는다.
  try { window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* 저장소가 막힌 환경 */ }
}

/** 맡긴 복제본을 한가할 때 HTML 로 저장한다. */
function persist(index: number, snapshot: ScreenSnapshot | null) {
  if (suspended || !owner) return;
  const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 200));
  const who = owner;
  const batch = pendingWrites;
  const schedule = invalidated.size === 0;
  invalidated.add(index);
  batch.delete(index);
  serialized.delete(index);
  if (snapshot) batch.set(index, snapshot);
  while (batch.size > MAX_STORED) {
    const oldest = batch.keys().next().value as number;
    batch.delete(oldest);
    serialized.delete(oldest);
  }
  if (!schedule) return;
  const step = () => {
    // 로그아웃 뒤 같은 계정으로 돌아와도 이전 예약을 되살리지 않는다.
    if (suspended || who !== owner || batch !== pendingWrites || !invalidated.size) return;
    // 한 번에 한 화면만 직렬화한다. 대기 중 교체된 번호는 새 복제본을 다시 읽는다.
    for (const [key, value] of batch) {
      if (serialized.has(key)) continue;
      const html = value.node.outerHTML;
      serialized.set(key, html.length <= MAX_STORED_CHARS ? { html, index: key, owner: who, url: value.url } : null);
      break;
    }
    if (serialized.size < batch.size) {
      idle(step);
      return;
    }
    // 전체 묶음이 준비되면 저장소는 한 번만 읽고 쓴다.
    const entries = readStored().filter((entry) => !invalidated.has(entry.index) && entry.owner === who);
    for (const key of batch.keys()) {
      const entry = serialized.get(key);
      if (entry) entries.push(entry);
    }
    serialized.clear();
    batch.clear();
    invalidated.clear();
    if (entries.length) writeStored(entries.slice(-MAX_STORED));
    else {
      try { window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* 저장소가 막힌 환경 */ }
    }
  };
  idle(step);
}

/** 저장해 둔 HTML 로 복제본을 되살린다(`index` 가 null 이면 그 주소의 가장 최근 것). 스크립트는 들어 있지 않지만 혹시 몰라 걷어 낸다. */
function restoreStored(index: number | null, url: string): ScreenSnapshot | null {
  const entry = readStored()
    .filter((item) => !invalidated.has(item.index) && (index === null || item.index === index) && item.url === url && item.owner === owner)
    .pop();
  if (!entry) return null;
  const template = document.createElement("template");
  template.innerHTML = entry.html;
  const node = template.content.firstElementChild;
  if (!(node instanceof HTMLElement)) return null;
  for (const script of node.querySelectorAll("script")) script.remove();
  const scrolls: ScrollMark[] = [];
  for (const element of [node, ...node.querySelectorAll<HTMLElement>(`[${SCROLL_ATTR}]`)]) {
    const mark = element.getAttribute(SCROLL_ATTR);
    if (!mark) continue;
    const [top, left] = mark.split(",").map(Number);
    scrolls.push([element, top || 0, left || 0]);
  }
  return { node, scrolls, url };
}

/**
 * 밑그림 전부 비우기 — 메모리 · sessionStorage. 로그아웃 버튼(`<form action={signOut}>` 의 onSubmit)에서 부른다. 다음
 * `trackScreen` 까지는 새로 저장하지 않는다(로그아웃으로 떠나는 화면이 마지막으로 맡기는 복제본도 버린다).
 */
export function clearSwipeSnapshots(): void {
  invalidated.clear();
  serialized.clear();
  pendingWrites.clear();
  pendingWrites = new Map();
  snapshots.clear();
  owner = "";
  suspended = true;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // 저장소를 못 쓰는 환경 — 메모리만 비운다.
  }
}

/** 사용자가 바뀌었다 — 앞 사용자의 밑그림을 메모리 · 저장본에서 모두 버린다. */
function adoptOwner(ownerId: string) {
  suspended = false;
  if (ownerId === owner) return;
  invalidated.clear();
  serialized.clear();
  pendingWrites.clear();
  pendingWrites = new Map();
  snapshots.clear();
  owner = ownerId;
  const stored = readStored();
  const mine = stored.filter((entry) => entry.owner === ownerId);
  if (mine.length === stored.length) return;
  try {
    if (mine.length === 0) window.sessionStorage.removeItem(STORAGE_KEY);
    else writeStored(mine);
  } catch {
    // 무시
  }
}

/** `ownerId` — 지금 사용자(저장본을 사용자별로 가른다). */
export function trackScreen(root: HTMLElement, ownerId: string): ScreenCapture {
  adoptOwner(ownerId);
  const session = pendingWrites;
  let latest: Omit<ScreenSnapshot, "url"> | null = null;
  let stale = true;
  let lastBuiltAt = -Infinity;
  let lastScrollAt = -Infinity;
  let timer = 0;
  let idleHandle = 0;
  const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 50));
  const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout;

  function build() {
    window.clearTimeout(timer);
    timer = 0;
    if (idleHandle) cancelIdle(idleHandle);
    idleHandle = 0;
    latest = buildSnapshot(root);
    stale = latest === null;
    lastBuiltAt = performance.now();
  }

  function scheduleIdle() {
    timer = 0;
    idleHandle = idle(() => {
      idleHandle = 0;
      if (!stale || !root.isConnected || suspended || session !== pendingWrites || owner !== ownerId) return;
      // 관성 스크롤이 이어지거나 손짓으로 판이 움직이는 동안은 마지막 위치를 기다린다.
      if (
        performance.now() - lastScrollAt < RECAPTURE_DELAY_MS ||
        document.documentElement.hasAttribute("data-gesture") ||
        root.querySelector("[data-ptr-active]")
      ) {
        schedule();
        return;
      }
      build();
    }, { timeout: 1500 });
  }

  function schedule() {
    if (timer || idleHandle) return;
    const wait = Math.max(RECAPTURE_DELAY_MS, RECAPTURE_MIN_INTERVAL_MS - (performance.now() - lastBuiltAt));
    timer = window.setTimeout(scheduleIdle, wait);
  }

  function markStale() {
    stale = true;
    schedule();
  }

  // 스와이프 엔진이 판 · 루트 · 당겨서 새로고침 띠에 거는 인라인 스타일은 화면 내용이 바뀐 게 아니다. 띠를 세면 미는 동안
  // 다시 복제가 잡혀 놓은 뒤 움직임 한가운데서 메인 스레드를 수십 ms 잡았다(2026-10-21 120Hz 점검).
  const isIgnored = (node: Node) => {
    const element = node instanceof Element ? node : node.parentElement;
    return Boolean(element?.closest(IGNORE_SELECTOR));
  };
  const isContentChange = (records: MutationRecord[]) =>
    records.some(
      (record) =>
        !(
          (record.type === "attributes" &&
            (record.attributeName === "style" || record.attributeName === "data-ptr-active") &&
            (record.target === root ||
              (record.target as Element).hasAttribute?.("data-swipe-surface") ||
              (record.target as Element).hasAttribute?.("data-ptr-indicator"))) ||
          isIgnored(record.target)
        ),
    );
  const observer = new MutationObserver((records) => {
    if (isContentChange(records)) markStale();
  });
  observer.observe(root, { attributes: true, characterData: true, childList: true, subtree: true });

  const onScroll = () => {
    lastScrollAt = performance.now();
    markStale();
  };
  root.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onScroll, { passive: true });

  const onClick = (event: MouseEvent) => {
    if (!stale || idleHandle || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!anchor || anchor.href === window.location.href || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
    window.clearTimeout(timer);
    scheduleIdle();
  };
  root.addEventListener("click", onClick, true);

  schedule();

  return {
    commit(index, url) {
      // 로그아웃 중 — 떠나는 화면을 맡기지 않는다.
      if (suspended || session !== pendingWrites || owner !== ownerId) return;
      // 아직 전달 안 된 변경(같은 커밋 직전의 것)도 센다.
      if (isContentChange(observer.takeRecords())) stale = true;
      if (stale || !latest) build();
      if (!latest) {
        persist(index, null);
        snapshots.delete(index);
        return;
      }
      const snapshot = { ...latest, url };
      remember(index, snapshot);
      persist(index, snapshot);
    },
    dispose() {
      observer.disconnect();
      root.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      root.removeEventListener("click", onClick, true);
      window.clearTimeout(timer);
      if (idleHandle) cancelIdle(idleHandle);
    },
  };
}

/** 기록 번호 `index` 의 밑그림 — 주소가 다르면(그 번호에 다른 화면이 들어섰으면) 없다. 메모리에 없으면 저장본에서 되살린다. */
export function getSnapshot(index: number, url: string): ScreenSnapshot | null {
  const snapshot = pendingWrites.get(index) ?? snapshots.get(index);
  if (snapshot) return snapshot.url === url ? snapshot : null;
  if (invalidated.has(index)) return null;
  const stored = restoreStored(index, url);
  if (stored) remember(index, stored);
  return stored;
}

/** 복제본을 붙인 뒤 스크롤 위치를 되돌린다(붙어 있어야 scrollTop 이 먹는다). */
export function restoreSnapshotScroll(snapshot: ScreenSnapshot): void {
  for (const [element, top, left] of snapshot.scrolls) {
    element.scrollTop = top;
    element.scrollLeft = left;
  }
}

/** 기록 번호 없이 주소로 — 앱 안 이전 기록이 없어 위 화면으로 갈 때, 그 화면을 이 탭에서 본 적이 있으면 그 모습을 깐다. */
export function getSnapshotByUrl(url: string): ScreenSnapshot | null {
  let found: ScreenSnapshot | null = null;
  for (const snapshot of snapshots.values()) if (snapshot.url === url) found = snapshot;
  for (const snapshot of pendingWrites.values()) if (snapshot.url === url) found = snapshot;
  return found ?? restoreStored(null, url);
}
