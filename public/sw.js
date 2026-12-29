/* Foldy 서비스 워커.
 *
 * 목표: (1) 설치 가능한 PWA(Android 설치 프롬프트에는 fetch 핸들러가 있는 SW 가 필요),
 * (2) 친절한 오프라인 페이지, (3) 빠른 정적 자산, (4) 설치된 앱의 **즉시 콜드 런치**
 * (전체 문서 이동에 대한 stale-while-revalidate 앱 셸 캐시로 구현).
 *
 * 콜드 런치 전략(2026-07-22): 전체 문서 이동(설치된 PWA 열기 / 강제 새로고침)은
 * 마지막으로 캐시한 사본을 즉시 내려주고 백그라운드에서 다시 검증한다. 잠깐 오래된 내용을 보여주는 대신
 * 서버 렌더가 끝나길 기다리지 않고 화면이 바로 뜬다.
 * 로그인이 필요한 운영 앱이라 두 가지 안전장치를 둔다.
 *   - 성공한 same-origin 비리다이렉트 HTML 만 캐시한다. 리다이렉트(예: 로그아웃 →
 *     /auth/login)가 나오면 콘텐츠로 내려주지 않고 오래된 로그인 상태 사본을 지운다(EVICT).
 *   - 오래된 사본을 내려준 뒤 클라이언트에 메시지를 보내 페이지가 최신 서버 데이터를 가져오게 한다(router.refresh)
 *     — 재검증이 리다이렉트로 끝났다면 강제 새로고침한다. 그래서 내용은 즉시 보이고
 *     곧 최신 상태로 스스로 바로잡힌다. 실행 중인 앱 안의 클라이언트(RSC) 이동은
 *     이 핸들러가 건드리지 않으므로 앱 내 데이터는 이전처럼 실시간이다.
 *   - 이전 배포의 캐시 사본은 절대 화면에 그리지 않는다(2026-10-19): SW 가 사본의
 *     `x-foldy-build` 헤더를 `/api/build` 와 비교해 다르면 네트워크 문서를 기다린다.
 * 배포 시 이전 캐시를 무효화하려면 캐시 이름을 올린다. */
const STATIC_CACHE = "stayops-static-v5"; // v3·v4 (2026-10-09): 로고 교체 · 흰 줄 복원 — /icons 는 cache-first 라 올려야 새 아이콘이 보인다. v5 (2026-10-22): 오프라인 화면 교체(React 없이 다시 불러오기 · 다시 시도) — 저장본을 새로 받게
const NAV_CACHE = "stayops-nav-v3"; // v3 (2026-10-09): 이름 교체(Foldy) — 이름 바꾸기 전 화면 저장본(「Stay Ops」)을 버린다
const OFFLINE_URL = "/offline";
// 오프라인 화면이 쓰는 앱 아이콘. 네트워크 없이 뜨는 화면이라 **함께 프리캐시해야** 한다 —
// 런타임 캐시에만 기대면 한 번도 받은 적 없는 기기에서 깨진 이미지가 뜬다(2026-08-04).
const OFFLINE_ICON = "/icons/icon-192.png";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL, OFFLINE_ICON]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, NAV_CACHE]);
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

// 캐시해도 되는 전체 문서 이동(즉시 콜드 런치용). 인증 흐름과 API/액션
// 엔드포인트는 항상 네트워크로 가야 한다(오래된 로그인 셸을 내려주지 않고,
// 로그인/리다이렉트를 앱 콘텐츠처럼 캐시하지 않기 위해).
function isCacheableNavigation(url) {
  if (url.origin !== self.location.origin) return false;
  const p = url.pathname;
  if (p.startsWith("/auth") || p.startsWith("/onboarding") || p.startsWith("/api")) return false;
  // SW 가 자기 기록(`/__sw/activity`)을 같은 캐시에 둔다 — 주소로 열어도 화면으로 내주지 않는다.
  if (p.startsWith("/__sw")) return false;
  return true;
}

async function offlineFallback() {
  const cache = await caches.open(STATIC_CACHE);
  return (await cache.match(OFFLINE_URL)) || Response.error();
}

/** 캐시 사본이 "방금 담은 것"으로 볼 수 있는 시간. 이 안쪽이면 새로고침 신호를 보내지 않는다. */
const NAV_FRESH_MS = 30_000;

/** 지금 배포의 이름표를 묻는 시간 한도. 넘기면(느린 망 · 오프라인) 확인을 포기하고 저장본을 그대로 내준다. */
const BUILD_CHECK_MS = 1500;

/**
 * 지금 배포의 이름표(`/api/build`, 문서 헤더 `x-foldy-build` 와 같은 값). 못 받으면 null.
 *
 * 저장본이 **옛 배포**의 화면이면 내주지 않는다(2026-10-19). 옛 화면을 먼저 그리면 곧이은 `router.refresh()` 에서
 * Next 가 빌드 차이를 보고 페이지를 통째로 다시 불러와, 진입 모션(admin-entry · app-splash)이 두 번 돌았다
 * (Edge 설치 앱에서 사용자 지적). 그 화면 안의 진입 코드도 저장 당시 버전이라 고친 동작이 첫 번째엔 안 보였다.
 */
async function liveBuild() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BUILD_CHECK_MS);
  try {
    const res = await fetch("/api/build", { cache: "no-store", signal: ctrl.signal });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body.build === "string" ? body.build : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 쓰기 뒤 옛 화면 막기(2026-12-28). 저장 직후 앱을 다시 열면 30초(NAV_FRESH_MS) 동안 저장 전 저장본이 그대로 보였다 —
 * 저장본이 "방금 담은 것"이라 새로고침 신호도 보내지 않았기 때문이다. 그래서 서버 액션 요청(같은 출처 POST +
 * `Next-Action` 헤더)을 볼 때마다 그 시각을 적어 두고(요청은 가로채지 않는다), 문서 이동에서 판정한다.
 * revalidatePath 나 응답 헤더로는 알아낼 수 없다 — 쓰기 액션 상당수가 revalidate 를 부르지 않는다.
 *
 * **사용자 조작 뒤의 액션만 센다.** 셸은 화면이 열릴 때마다 배지 · 직원 호출 · 알림 같은 읽기 액션을 저절로 돌린다. 이것까지
 * 세면 30초 안 다시 열기가 늘 새 문서를 기다려 느려진다. 그래서 화면(service-worker-register)이 누르기 · 입력 시각만
 * 보내고(`sw-user-input`, 내용 · 키 값 없음, 1초에 한 번), 액션이 그 뒤 INPUT_WINDOW_MS 안에 출발했을 때만 쓰기로 본다.
 * 액션과 입력 신호는 SW 에 닿는 순서가 바뀔 수 있어서, 둘 다 시각만 모아 두고 맞춰 보는 건 문서를 열 때(userActionAt) 한다.
 */

/** 서버 액션 하나가 끝나기까지 넉넉히 잡는 시간. SW 는 요청을 가로채지 않아 끝난 시각을 모르므로, 액션 시작 뒤 이 안에
 *  출발한 문서 요청은 쓰기 전 데이터를 담았을 수 있다고 본다. */
const ACTION_SETTLE_MS = 10_000;

/** 쓰기 뒤 새 문서를 기다리는 최대 시간. 넘기면(느린 망) 저장본을 내주고, 새 문서가 오면 새로고침 신호를 보낸다. */
const NAV_WAIT_MS = 4_000;

/** 누르기 · 입력 뒤 이 안에 출발한 액션만 쓰기로 본다. 저장 버튼 → 사진 줄이기(장당 ~1.5초) → 올리기 → 저장 액션까지
 *  보통 몇 초라서 넉넉히 잡고, 화면이 신호를 1초에 한 번만 보내는 몫도 포함한다. 사진 · 파일 올리기는 시작할 때마다 입력으로
 *  치므로(isStorageUploadRequest) 여러 장을 차례로 올려도 마지막 올리기 뒤 이 안이면 된다. */
const INPUT_WINDOW_MS = 10_000;

/** 받는 입력 시각의 허용 범위 — 기기 시계와 너무 어긋난 값은 버린다. */
const INPUT_CLOCK_SKEW_MS = 60_000;

/** 액션 · 입력 시각을 담는 자리(NAV_CACHE 안). SW 가 쉬다 다시 켜지면 메모리 값이 사라져서 저장한다.
 *  시각 숫자뿐이라 회사 · 사람 정보는 없고, 로그아웃 · 회사 전환 때 화면 저장본과 함께 지워진다. */
const ACTIVITY_PATH = "/__sw/activity";
const ACTIVITY_MAX = 32;
let activity = { actions: [], inputs: [] };
let activityLoad = null;

function isServerActionRequest(req) {
  if (req.method !== "POST" || !req.headers.has("next-action")) return false;
  try {
    return new URL(req.url).origin === self.location.origin;
  } catch {
    return false;
  }
}

/** 저장소 업로드(Supabase Storage `/storage/v1/object/…` 에 POST · PUT). 사람이 고른 사진 · 파일을 올리는 요청이라
 *  누르기와 같이 친다 — 올리기가 끝난 뒤 출발하는 저장 액션이 입력에서 멀어지는 것을 막는다. 요청은 가로채지 않는다. */
function isStorageUploadRequest(req) {
  if (req.method !== "POST" && req.method !== "PUT") return false;
  try {
    const path = new URL(req.url).pathname;
    const at = path.indexOf("/storage/v1/object/");
    if (at < 0) return false;
    // 서명 주소 만들기 · 목록 · 옮기기 · 복사는 올리기가 아니다(서명된 올리기 `upload/sign/` 는 올리기).
    const rest = path.slice(at + "/storage/v1/object/".length);
    return !/^(sign|list|move|copy|info)(\/|$)/.test(rest);
  } catch {
    return false;
  }
}

function isUserInputMessage(data, now) {
  if (!data || typeof data !== "object" || data.type !== "sw-user-input") return false;
  const at = data.at;
  return typeof at === "number" && Number.isFinite(at) && Math.abs(now - at) <= INPUT_CLOCK_SKEW_MS;
}

/** 30초 안 액션 중, 앞선 INPUT_WINDOW_MS 안에 누르기 · 입력이 있었던 가장 늦은 액션의 시각(없으면 0). 목록 순서는 상관없다. */
function userActionAt(actions, inputs, now) {
  let latest = 0;
  for (const action of actions) {
    // 미래 시각(시계가 뒤로 간 기기)은 세지 않는다 — 안 그러면 그 시각까지 모든 열기가 기다린다.
    if (action <= latest || action > now || now - action >= NAV_FRESH_MS) continue;
    if (inputs.some((input) => input <= action && action - input <= INPUT_WINDOW_MS)) latest = action;
  }
  return latest;
}

/**
 * 저장본을 어떻게 쓸지 고른다. cachedAt = 저장본을 받은 문서 요청이 **출발한** 시각(받은 시각이 아니다 — 받는 사이에 끝난
 * 쓰기는 반영되지 않았을 수 있다), lastAction = 사용자 조작 뒤 마지막 서버 액션이 출발한 시각(userActionAt).
 *   - "wait-network": 30초 안에 액션이 있었고, 저장본 요청이 그 액션이 끝났다고 볼 시각(시작 + ACTION_SETTLE_MS)보다
 *     먼저 출발했다 → 저장본을 그리지 않고 새 문서를 기다린다.
 *   - "fresh": 30초 안쪽 저장본 → 그리고 새로고침 신호를 보내지 않는다(두 번 깜빡임 막기, 2026-08-04).
 *   - "stale": 그 밖 → 그리고 새로고침 신호. 시각 헤더가 없는 예전 사본(0)은 stale 쪽으로 기운다.
 */
function navCopyMode(cachedAt, lastAction, now) {
  if (lastAction > 0 && now - lastAction < NAV_FRESH_MS && cachedAt < lastAction + ACTION_SETTLE_MS) {
    return "wait-network";
  }
  if (cachedAt > 0 && now - cachedAt < NAV_FRESH_MS) return "fresh";
  return "stale";
}

function trimActivity(list, now) {
  // 입력은 30초 안 액션과 맞춰 볼 수 있게 INPUT_WINDOW_MS 만큼 더 둔다.
  // 미래 시각(시계가 뒤로 간 기기)은 버린다 — 남겨 두면 지워지지 않는다.
  return list.filter((at) => at <= now && now - at < NAV_FRESH_MS + INPUT_WINDOW_MS).slice(-ACTIVITY_MAX);
}

function loadActivity(navCache) {
  if (!activityLoad) {
    activityLoad = (async () => {
      try {
        const cache = navCache || (await caches.open(NAV_CACHE));
        const res = await cache.match(new Request(self.location.origin + ACTIVITY_PATH));
        const saved = res ? await res.json() : null;
        if (saved && Array.isArray(saved.actions) && Array.isArray(saved.inputs)) {
          const nums = (list) => list.filter((at) => typeof at === "number" && Number.isFinite(at));
          activity = {
            actions: [...nums(saved.actions), ...activity.actions],
            inputs: [...nums(saved.inputs), ...activity.inputs],
          };
        }
      } catch {
        // 읽지 못하면 메모리 값만 — 없으면 예전 동작.
      }
    })();
  }
  return activityLoad;
}

async function rememberActivity(kind, at) {
  await loadActivity();
  const now = Date.now();
  activity = {
    actions: trimActivity(kind === "action" ? [...activity.actions, at] : activity.actions, now),
    inputs: trimActivity(kind === "input" ? [...activity.inputs, at] : activity.inputs, now),
  };
  try {
    const cache = await caches.open(NAV_CACHE);
    await cache.put(new Request(self.location.origin + ACTIVITY_PATH), new Response(JSON.stringify(activity)));
  } catch {
    // 저장 실패는 메모리 값만으로 계속한다.
  }
}

async function readUserActionAt(navCache, now) {
  await loadActivity(navCache);
  return userActionAt(activity.actions, activity.inputs, now);
}

/** 문서 요청이 출발한 시각을 헤더에 실어 저장한다(Response 에는 저장 시각이 남지 않는다). */
async function putNavCached(cache, req, res, requestedAt) {
  const body = await res.clone().blob();
  const headers = new Headers(res.headers);
  headers.set("x-so-cached-at", String(requestedAt));
  await cache.put(req, new Response(body, { status: res.status, statusText: res.statusText, headers }));
}

async function notifyNavRevalidated(res, requestedUrl) {
  const wins = await self.clients.matchAll({ type: "window" });
  // 리다이렉트/에러면 우리가 내준 캐시 사본이 더 이상 유효하지 않다는 뜻이라(로그아웃 등) 하드
  // 리로드를 시킨다. 그 외에는 조용히 서버 데이터만 다시 당긴다.
  //
  // **단, 최종 URL 이 요청한 URL 과 같으면 리다이렉트로 치지 않는다**(2026-08-04). 미들웨어가 세션
  // 쿠키를 갱신하며 같은 주소로 307 을 내보내는 경우가 있는데, 그걸 "다른 곳으로 가야 한다"로
  // 읽어서 `window.location.reload()` 를 걸었다 — 화면이 한 번 더 깜빡이는 원인이었다.
  const movedElsewhere = !!res && res.redirected && res.url && res.url !== requestedUrl;
  const redirected = !res || !res.ok || movedElsewhere;
  const message = { type: redirected ? "sw-nav-redirected" : "sw-nav-fresh" };
  for (const win of wins) win.postMessage(message);
}

// 화면이 보내는 누르기 · 입력 시각(service-worker-register). 시각 숫자 하나만 받는다 — 쓰기 판정(userActionAt)이 쓴다.
self.addEventListener("message", (event) => {
  const now = Date.now();
  if (!isUserInputMessage(event.data, now)) return;
  event.waitUntil(rememberActivity("input", Math.min(event.data.at, now)));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  // 저장소 업로드 · 서버 액션은 가로채지 않고(respondWith 없음) 출발 시각만 적는다 — 아래 문서 이동 판정(navCopyMode)이 쓴다.
  if (isStorageUploadRequest(req)) {
    event.waitUntil(rememberActivity("input", Date.now()));
    return;
  }
  if (isServerActionRequest(req)) {
    event.waitUntil(rememberActivity("action", Date.now()));
    return;
  }
  if (req.method !== "GET") return;

  // 전체 문서 이동: 캐시 가능한 앱 경로는 stale-while-revalidate, 그 외에는 network-first
  // (오프라인 폴백 포함).
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const url = new URL(req.url);

        if (!isCacheableNavigation(url)) {
          try {
            return await fetch(req);
          } catch {
            return offlineFallback();
          }
        }

        const navCache = await caches.open(NAV_CACHE);
        const cached = await navCache.match(req);

        const requestedAt = Date.now();
        const revalidate = fetch(req)
          .then(async (res) => {
            if (res.ok && !res.redirected && res.type === "basic") {
              await putNavCached(navCache, req, res, requestedAt);
            } else {
              // 리다이렉트(로그아웃 / 이동됨) 또는 오류 → 오래된 로그인 상태 사본을 버린다.
              await navCache.delete(req);
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          // 옛 배포의 저장본이면 그리지 않고 새 문서를 기다린다(처음 켤 때와 같음). 이름표가 없는 예전 사본도 옛 것으로 본다.
          // 이름표를 못 받으면(오프라인 · 1.5초 초과) 확인 없이 저장본 — 빨리 켜지는 쪽과 오프라인에서 열리는 쪽을 지킨다.
          // 새 문서 요청(revalidate)은 이미 출발해 있어, 같은 배포일 때 늘어나는 건 작은 이름표 요청 한 번뿐이다.
          const live = await liveBuild();
          if (live && live !== cached.headers.get("x-foldy-build")) {
            const res = await revalidate;
            return res || cached;
          }

          // 방금 담은 사본이면 굳이 화면을 새로고침하지 않는다(2026-08-04).
          //
          // 예전에는 캐시로 그린 **모든** 내비게이션마다 `router.refresh()` 를 걸었다. 앱을
          // 잠깐 백그라운드에 뒀다 돌아오거나 같은 화면을 연달아 열면, 캐시 페인트 → 새로고침
          // 재렌더로 화면이 두 번 깜빡였다. 사본이 몇십 초 안쪽이면 서버 데이터가 달라졌을 가능성이
          // 낮으므로 조용히 넘어간다 — 캐시 갱신 자체는 그대로 돌기 때문에 다음 진입은 최신이다.
          const cachedAt = Number(cached.headers.get("x-so-cached-at") || 0);
          const now = Date.now();
          const mode = navCopyMode(cachedAt, await readUserActionAt(navCache, now), now);

          // 저장본을 받은 뒤(또는 받는 도중) 쓰기가 있었다 → 저장 전 화면을 그리지 않고 이미 출발한 새 문서를 기다린다.
          // 새 문서가 실패하면(오프라인 등) 예전처럼 저장본. NAV_WAIT_MS 를 넘기면 저장본을 내주고 새 문서가 오면 새로고침 신호.
          if (mode === "wait-network") {
            const res = await Promise.race([
              revalidate,
              new Promise((resolve) => setTimeout(() => resolve(undefined), NAV_WAIT_MS)),
            ]);
            if (res) return res;
            if (res === undefined) {
              event.waitUntil(revalidate.then((late) => late && notifyNavRevalidated(late, req.url)));
            }
            return cached;
          }

          const fresh = mode === "fresh";
          event.waitUntil(
            revalidate.then((res) => {
              if (!fresh) return notifyNavRevalidated(res, req.url);
            }),
          );
          return cached;
        }

        // 아직 캐시 사본이 없음(첫 실행 / 방금 삭제됨): 네트워크를 쓰고, 실패하면 오프라인 페이지로 폴백한다.
        const res = await revalidate;
        return res || offlineFallback();
      })(),
    );
    return;
  }

  // 변하지 않는 정적 자산: cache-first (콘텐츠 해시가 붙어 있어 오래될 일이 없다).
  const url = new URL(req.url);
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static") || url.pathname.startsWith("/icons"))
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })(),
    );
  }
});

// ── 웹 푸시(단계 N2, docs/planning/24 §8) ──
// 글(제목 · 본문 · 이동 주소)은 서버가 받는 사람 언어로 만들어 보낸다(`src/lib/notifications/web-push-sender.ts`).
// 잠금 화면에 보이므로 서버가 이미 개인 정보를 덜어 낸 글이다. 같은 사건(tag)은 새 알림이 앞 알림을 바꾼다.
function samePushPath(raw) {
  try {
    const url = new URL(typeof raw === "string" ? raw : "/", self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : "/";
  } catch {
    return "/";
  }
}

// B1(docs/planning/24b §1 · §3): 단계(level)별로 울림을 바꾼다 — quiet = 소리 · 진동 없이(silent), urgent = 누를 때까지 남김
// (requireInteraction — Chrome · Edge 데스크톱만, Safari · Firefox 는 무시). 버튼(actions)은 Chrome · Edge(데스크톱 · Android)만 보인다.
// 브라우저마다 다른 것은 기능 확인으로만 고른다(지원 안 하면 그 칸을 빼고 보인다).
const PUSH_LEVELS = ["urgent", "immediate", "normal", "quiet"];
const PUSH_ACTIONS = ["ack", "open", "read"];

function supportsNotificationActions() {
  return typeof Notification !== "undefined" && "actions" in Notification.prototype;
}

function maxNotificationActions() {
  const max = typeof Notification !== "undefined" && typeof Notification.maxActions === "number" ? Notification.maxActions : 2;
  return Math.max(0, Math.min(max, 2));
}

// 앱 아이콘 숫자 — 설치한 PWA(iOS 16.4+ 홈 화면 · 데스크톱 Chrome · Edge 설치 앱)만. 숫자가 아니면 건드리지 않는다.
async function applyAppBadge(count) {
  if (typeof count !== "number" || !Number.isFinite(count)) return;
  const nav = self.navigator;
  try {
    if (count > 0 && typeof nav.setAppBadge === "function") await nav.setAppBadge(Math.floor(count));
    else if (count <= 0 && typeof nav.clearAppBadge === "function") await nav.clearAppBadge();
  } catch {
    /* 권한 · 지원 없음 — 무시 */
  }
}

// 열린 Foldy 탭에 알린다 — 탭 제목 숫자 · 파비콘 점 · 대시보드 소리는 화면 쪽이 이 메시지로 바꾼다.
async function tellWindows(message) {
  const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: false });
  for (const win of wins) win.postMessage(message);
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Foldy";
  // 빈 tag 에 renotify 를 주면 Chrome 이 알림을 띄우지 않는다 — tag 가 있을 때만 같이.
  const tag = typeof data.tag === "string" && data.tag ? data.tag : undefined;
  const level = PUSH_LEVELS.includes(data.level) ? data.level : "immediate"; // 서버 pushLevelFor 와 같은 기본값
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    tag,
    renotify: Boolean(tag) && level !== "quiet",
    silent: level === "quiet",
    requireInteraction: level === "urgent",
    icon: OFFLINE_ICON,
    data: {
      url: samePushPath(data.url),
      notificationId: typeof data.notificationId === "string" ? data.notificationId : null,
      incidentKey: typeof data.incidentKey === "string" ? data.incidentKey : null,
    },
  };
  if (supportsNotificationActions() && Array.isArray(data.actions)) {
    const actions = data.actions
      .filter((a) => a && PUSH_ACTIONS.includes(a.action) && typeof a.title === "string" && a.title)
      .slice(0, maxNotificationActions())
      .map((a) => ({ action: a.action, title: a.title }));
    if (actions.length > 0) options.actions = actions;
  }
  // badge(옵션)는 단색 그림이어야 한다(컬러 아이콘이면 Android 상태 표시줄에 흰 사각형) — 단색 파일이 생기기 전까지 넣지 않는다.
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      applyAppBadge(data.badge),
      tellWindows({ type: "foldy-push", level, badge: typeof data.badge === "number" ? data.badge : null }).catch(() => {}),
    ]),
  );
});

// 버튼 「확인」 · 「읽음」 — 창을 열지 않고 같은 출처 POST(로그인 쿠키가 같이 간다: SW fetch 기본 credentials = same-origin).
// 서버는 Origin · Sec-Fetch-Site 를 보고 다른 사이트 요청을 막는다(`src/app/api/notifications/action/route.ts`).
// 「확인」이 실패하면(로그아웃 · 이미 확인됨이 아닌 오류) 그 화면을 연다 — 사람이 직접 확인하게.
async function postNotificationAction(body) {
  try {
    const res = await fetch("/api/notifications/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (json && typeof json.badge === "number") {
      await applyAppBadge(json.badge);
      await tellWindows({ type: "foldy-badge", badge: json.badge }).catch(() => {});
    }
    return res.ok && json && json.ok === true;
  } catch {
    return false;
  }
}

// 누르면 같은 출처의 그 주소로 — 이 SW 가 다스리는 Foldy 창(앞에 있는 창 → 보이는 창 → 아무 창 순)을 앞으로 가져와 옮긴다.
// 다스리는 창이 없거나 옮기기가 안 되면 새 창.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const path = samePushPath(data.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      // 「읽음」 · 「확인」이 실패하면(로그아웃 · 네트워크) 그 화면을 연다 — 누른 일이 조용히 사라지지 않게.
      if (event.action === "read" && data.notificationId) {
        const ok = await postNotificationAction({ action: "read", notificationId: data.notificationId });
        if (ok) return;
      }
      if (event.action === "ack" && data.incidentKey) {
        const ok = await postNotificationAction({ action: "ack", incidentKey: data.incidentKey });
        if (ok) return;
      }
      const wins = await self.clients.matchAll({ type: "window" });
      const pick =
        wins.find((w) => w.focused) || wins.find((w) => w.visibilityState === "visible") || wins[0] || null;
      if (pick && typeof pick.navigate === "function") {
        try {
          const moved = await pick.navigate(target);
          if (moved) {
            await moved.focus();
            return;
          }
        } catch {
          /* 옮기기 실패 — 새 창으로 */
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
