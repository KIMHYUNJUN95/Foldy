import { Webhook } from "lucide-react";

import type { WebhookLogoKind } from "./webhook-display";

/**
 * 웹훅 줄 · 머리의 로고(0-I D · 문서 56b). 서비스는 서버가 URL 에서 읽어 준 값(`service`)으로만 고른다.
 *   * Make = 공식 앱 아이콘을 왼쪽 흰 칸에.
 *   * Zapier = 왼쪽 칸은 일반 웹훅 아이콘, 이름 옆에 공식 로고 전체(`WebhookName`).
 *   * 그 밖 = 일반 웹훅 아이콘.
 */
const MAKE_SRC = "/brand/integrations/make.svg";
const ZAPIER_SRC = "/brand/integrations/zapier.svg";

export function WebhookLogo({ kind, size = "row" }: { kind: WebhookLogoKind; size?: "row" | "head" }) {
  if (kind === "make") {
    return (
      <span className={`itg-logo is-slack is-make is-${size}`} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- 작은 고정 SVG 로고 — 이미지 최적화가 필요 없다 */}
        <img alt="" decoding="async" draggable={false} src={MAKE_SRC} suppressHydrationWarning />
      </span>
    );
  }
  return (
    <span className={`itg-logo is-webhook is-${size}`} aria-hidden="true">
      <Webhook aria-hidden="true" strokeWidth={1.8} />
    </span>
  );
}

/** 이름 — Zapier 이면 이름 옆에 공식 로고(목록 14px · 머리 20px 높이, 크기는 CSS). */
export function WebhookName({ kind, name, as: Tag = "b" }: { kind: WebhookLogoKind; name: string; as?: "b" | "h2" }) {
  if (kind !== "zapier") return <Tag>{name}</Tag>;
  return (
    <Tag className="whk-nm">
      <span>{name}</span>
      {/* eslint-disable-next-line @next/next/no-img-element -- 작은 고정 SVG 로고 */}
      <img alt="Zapier" decoding="async" draggable={false} src={ZAPIER_SRC} suppressHydrationWarning />
    </Tag>
  );
}
