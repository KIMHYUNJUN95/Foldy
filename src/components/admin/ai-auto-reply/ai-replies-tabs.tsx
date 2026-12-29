import Link from "next/link";
import { AI_PERFORMANCE_PATH } from "@/lib/ai/performance-format";
import { AUTO_REPLY_PATH } from "./auto-reply-view";

type AiRepliesTab = "kb" | "auto" | "performance";

const PATHS: Record<AiRepliesTab, string> = { kb: "/admin/ai-replies", auto: AUTO_REPLY_PATH, performance: AI_PERFORMANCE_PATH };

/** AI 응대 관리 안의 화면 줄 — 지식베이스 · 자동 응답 · 성과. 세 페이지가 같은 줄을 그린다. */
export function AiRepliesTabs({ current, ariaLabel, labels }: { current: AiRepliesTab; ariaLabel: string; labels: Record<AiRepliesTab, string> }) {
  return (
    <nav className="gm-tabs" aria-label={ariaLabel}>
      {(["kb", "auto", "performance"] as const).map((tab) => (
        <Link key={tab} href={PATHS[tab]} className="gm-tab" aria-current={current === tab ? "page" : undefined}>
          {labels[tab]}
        </Link>
      ))}
    </nav>
  );
}
