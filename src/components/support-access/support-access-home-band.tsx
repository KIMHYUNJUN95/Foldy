import Link from "next/link";

import "./support-access.css";
import type { Dictionary } from "@/lib/i18n";
import { oneLineReason, type SupportAccessItem } from "@/lib/support-access";

type Copy = Dictionary["supportAccess"];

/** 홈 위 한 줄 「Foldy 지원 접근 요청 · 이름 · 이유 (4시간)」(0-G G5 띠 ①) — 어드민 단계에게만 부른다. 링크는 각자 자기 설정 화면(대시보드 ↔ 모바일 링크 없음). 서버가 그려 자리를 먼저 잡는다. */
export function SupportAccessHomeBand({ copy, href, pending }: { copy: Copy; href: string; pending: readonly SupportAccessItem[] }) {
  const first = pending[0];
  if (!first) return null;
  const text = copy.homeBand
    .replace("{name}", first.operatorName ?? copy.operatorFallback)
    .replace("{reason}", oneLineReason(first.reason))
    .replace("{hours}", String(first.durationHours));
  const more = pending.length > 1 ? copy.homeBandMore.replace("{count}", String(pending.length - 1)) : "";
  return (
    <Link aria-label={copy.homeBandRegion} className="sa-homeband" href={href}>
      <span className="sa-homeband__t">{text}</span>
      {more ? <span className="sa-homeband__m">{more}</span> : null}
    </Link>
  );
}
