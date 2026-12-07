import { RequestsLinenTabs } from "@/components/requests/requests-linen-tabs";
import { RequestsSectionHead } from "@/components/requests/requests-section-head";
import type { getDictionary } from "@/lib/i18n";

/**
 * 리넨 탭 화면 머리(0-H 3/4) — 요청 화면과 같은 머리 · 바로가기 · 탭 줄(「리넨」 골라짐). 건물 고르기 · 건물 목록 화면이 쓴다.
 * 등록 · 장부 · 상세 화면은 탭 줄 없이 셸의 「요청」 줄만 켠다(다른 합친 메뉴의 상세 화면과 같다).
 */
export function LinenRequestsHead({
  dictionary,
  linenLabel,
}: {
  dictionary: ReturnType<typeof getDictionary>;
  linenLabel: string;
}) {
  const m = dictionary.mobile;
  return (
    <>
      <RequestsSectionHead copy={m.requestsHead} />
      <RequestsLinenTabs
        ariaLabel={m.requestsTabsLabel}
        linenLabel={linenLabel}
        typeTabs={[
          { id: "all", label: m.filterAll, href: "/mobile/requests" },
          { id: "maintenance", label: m.filterMaintenance, href: "/mobile/requests?type=maintenance" },
          { id: "lost-found", label: m.filterLostFound, href: "/mobile/requests?type=lost-found" },
          { id: "order", label: m.filterOrder, href: "/mobile/requests?type=order" },
        ]}
      />
    </>
  );
}
