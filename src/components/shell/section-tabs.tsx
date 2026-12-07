import Link from "next/link";
import "./section-tabs.css";

/**
 * 합친 메뉴의 화면 탭 줄(메뉴 합치기 0-H, 2026-12-07) — 예: 공지 | 게시판. 화면 머리 바로 아래에 둔다.
 *
 * 탭은 주소 링크다(화면마다 주소 그대로) — 바꾸는 움직임은 셸의 탭 전환(제자리 바꾸기) 하나뿐이고, 여기는 고른 탭 배경만 바뀐다.
 * 보일 탭 목록은 서버가 `resolveMobileSection()` 으로 거른 것 — 둘 미만이면 부르는 쪽이 그리지 않는다.
 * 도메인 계약: docs/product/16-mobile-navigation.md 「합친 메뉴 · 화면 탭 줄」.
 */
export function SectionTabs({
  ariaLabel,
  currentId,
  tabs,
}: {
  /** 탭 줄 이름(화면 읽기) — 보통 합친 메뉴 이름. */
  ariaLabel: string;
  currentId: string;
  tabs: readonly { id: string; href: string; label: string }[];
}) {
  if (tabs.length < 2) return null;
  return (
    // `data-section-tabs` = 셸이 탭 전환(밀어 넣기 없음)으로 본다. 탭이 늘어 줄이 가로로 넘치게 되면 `data-swipe-back="off"` 를 다시 단다.
    <nav aria-label={ariaLabel} className="section-tabs" data-section-tabs="">
      {tabs.map((tab) => {
        const current = tab.id === currentId;
        return (
          <Link
            aria-current={current ? "page" : undefined}
            className={current ? "section-tabs__tab is-on" : "section-tabs__tab"}
            href={tab.href}
            key={tab.id}
            // 옆 탭은 형제 화면이다 — 기록을 쌓지 않아 뒤로가기가 탭 사이를 오가지 않고 이 메뉴 전으로 간다.
            replace
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
