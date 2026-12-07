import { purgeNavCaches } from "@/lib/nav-cache";
import { clearOrgScopedStorage } from "@/lib/org-storage";

/**
 * 회사가 바뀐 뒤 화면 쪽 마무리 — 초대 코드로 다른 회사에 들어갈 때와 회사 바꾸기 화면(PMS 0-B)이 같이 쓴다.
 * 이전 회사의 브라우저 저장값 · 서비스 워커 화면 저장본을 지운 뒤 전체 새로 불러오기로 이동한다
 * (부드러운 이동은 이전 회사 화면 · 캐시를 그대로 들고 간다).
 */
export async function finishOrgSwitch(
  href: string,
  navigate: (href: string) => void = (target) => window.location.assign(target),
): Promise<void> {
  clearOrgScopedStorage();
  await purgeNavCaches();
  navigate(href);
}
