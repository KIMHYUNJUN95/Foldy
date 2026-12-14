import { ShieldCheck } from "lucide-react";
import Link from "next/link";

import "@/components/integrations/integrations.css";
import "./support-access.css";
import type { Dictionary } from "@/lib/i18n";

type Copy = Dictionary["supportAccess"];

/** 모바일 설정 › 연결 목록의 「Foldy 지원 접근」 줄(0-G G5) — 어드민 단계에게만 부른다. 배지 숫자 = 승인 대기 수(0이면 숫자 없음). 태블릿은 SplitList 가 오른쪽 칸에 연다. */
export function SupportAccessRow({ copy, pendingCount, href }: { copy: Copy; pendingCount: number; href: string }) {
  return (
    <section className="itg-group" aria-labelledby="itg-group-support">
      <h2 id="itg-group-support">{copy.title}</h2>
      <div className="itg-rows">
        <Link className="itg-row" href={href}>
          <span aria-hidden="true" className="sa-row-ic">
            <ShieldCheck />
          </span>
          <span className="itg-row__t">
            <b>{copy.title}</b>
            <span>{copy.rowHint}</span>
          </span>
          {pendingCount > 0 ? (
            <span aria-label={copy.rowBadgeAria.replace("{count}", String(pendingCount))} className="sa-row-badge">
              {pendingCount}
            </span>
          ) : null}
        </Link>
      </div>
    </section>
  );
}
