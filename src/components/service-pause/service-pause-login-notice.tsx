"use client";

import { useMinuteNow } from "@/components/shared/use-minute-now";
import { formatServicePauseEnd, type ServicePauseLocale, type ServicePauseTimeTemplates } from "./format";

export type ServicePauseLoginCopy = ServicePauseTimeTemplates & {
  loginTitle: string;
  loginBody: string;
  loginBodyWithEnd: string;
};

/** 로그인 화면 위 한 줄(결정 3) — 점검 중에만. 로그인 화면 공용 `banner--info` 모양을 그대로 쓴다. 끝 시각은 기기 시간대. */
export function ServicePauseLoginNotice({
  copy,
  locale,
  endsAt,
  flush = false,
}: {
  copy: ServicePauseLoginCopy;
  locale: ServicePauseLocale;
  endsAt: string | null;
  /** 간격을 부모(gap)가 정하는 자리 — 기본 위 여백을 뺀다. */
  flush?: boolean;
}) {
  const now = useMinuteNow();
  const when = now ? formatServicePauseEnd(endsAt, { locale, templates: copy, now }) : null;
  const body = when ? copy.loginBodyWithEnd.replace("{when}", when) : copy.loginBody;
  return (
    <div className="banner banner--info" role="status" style={flush ? { marginTop: 0 } : undefined}>
      <span className="banner__ic">
        <span className="ic">
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
            <path d="M12 16v-4.5M12 8h.01" stroke="currentColor" strokeLinecap="round" strokeWidth="1.9" />
          </svg>
        </span>
      </span>
      <div style={{ wordBreak: locale === "ko" ? "keep-all" : undefined }}>
        <div className="banner__t">{copy.loginTitle}</div>
        <div>{body}</div>
      </div>
    </div>
  );
}
