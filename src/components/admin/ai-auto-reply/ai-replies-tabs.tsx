import Link from "next/link";
import { AUTO_REPLY_PATH } from "./auto-reply-view";

/** AI 응대 관리 안의 화면 줄 — 지식베이스 · 자동 응답. 두 페이지가 같은 줄을 그린다. */
export function AiRepliesTabs({ current, ariaLabel, labels }: { current: "kb" | "auto"; ariaLabel: string; labels: { kb: string; auto: string } }) {
  return (
    <nav className="gm-tabs" aria-label={ariaLabel}>
      <Link href="/admin/ai-replies" className="gm-tab" aria-current={current === "kb" ? "page" : undefined}>
        {labels.kb}
      </Link>
      <Link href={AUTO_REPLY_PATH} className="gm-tab" aria-current={current === "auto" ? "page" : undefined}>
        {labels.auto}
      </Link>
    </nav>
  );
}
