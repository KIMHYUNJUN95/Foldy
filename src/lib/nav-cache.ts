/**
 * 서비스 워커의 화면 저장본(`stayops-nav-*`, public/sw.js)을 지운다 — 로그인 화면(`NavCachePurge`)과
 * 회사 바꾸기(PMS 0-B)가 같이 쓴다. 저장본은 이전 사람 · 이전 회사 화면을 담고 있어 먼저 그려질 수 있다.
 */
export async function purgeNavCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("stayops-nav")).map((k) => caches.delete(k)));
  } catch {
    // 지우지 못해도 화면은 서버에서 새로 받는다.
  }
}
