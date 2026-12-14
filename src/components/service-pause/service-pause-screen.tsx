"use client";

import "./service-pause.css";

import type { Ref } from "react";
import { FoldyMark } from "@/components/brand/foldy-mark";
import { useMinuteNow } from "@/components/shared/use-minute-now";
import type { ServicePauseState } from "@/lib/service-pause/types";
import type { ServicePauseScreenCopy } from "./copy";
import { formatServicePauseEnd, pickServicePauseBody, type ServicePauseLocale } from "./format";

export type ServicePauseCopy = ServicePauseScreenCopy;

type Props = {
  copy: ServicePauseCopy;
  locale: ServicePauseLocale;
  messages: ServicePauseState["messages"];
  endsAt: string | null;
  /** 「다시 열렸어요」 판(점검이 끝난 직후 잠깐). */
  reopened?: boolean;
  /** 로그아웃 단추 — 로그인한 사람에게만. 미리 보기에서는 모양만(눌러도 아무 일 없음). */
  signOut?: "form" | "preview" | false;
  titleId?: string;
  /** 덮개(alertdialog)의 aria-describedby 대상. */
  bodyId?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  /** 미리 보기 판은 화면 읽기 대상의 제목이 아니다(h1 대신 p). */
  preview?: boolean;
};

/**
 * 점검 화면 한 장 — 서버 점검 화면 · 덮개 · /ops 미리 보기가 같이 쓴다(가운데 정렬, 모든 폭 같은 모양).
 * 예상 종료는 보는 사람 기기 시간대라 붙은 뒤에만 글자로 바꾼다(서버 그림엔 비워 둔다).
 */
export function ServicePauseScreen({
  copy,
  locale,
  messages,
  endsAt,
  reopened = false,
  signOut = false,
  titleId,
  bodyId,
  titleRef,
  preview = false,
}: Props) {
  const now = useMinuteNow();
  const endText = now ? formatServicePauseEnd(endsAt, { locale, templates: copy, now }) : null;
  const TitleTag = preview ? "p" : "h1";

  if (reopened) {
    return (
      <div className="sp-screen" lang={locale}>
        <div className="sp-screen__mark">
          <FoldyMark size={64} />
        </div>
        <TitleTag className="sp-screen__title" id={titleId} ref={titleRef} tabIndex={-1}>
          {copy.reopenedTitle}
        </TitleTag>
        <p className="sp-screen__body" id={bodyId} role="status">
          {copy.reopenedBody}
        </p>
      </div>
    );
  }

  return (
    <div className="sp-screen" lang={locale}>
      <div className="sp-screen__mark">
        <FoldyMark size={64} />
      </div>
      <TitleTag className="sp-screen__title" id={titleId} ref={titleRef} tabIndex={-1}>
        {copy.screenTitle}
      </TitleTag>
      <p className="sp-screen__body" id={bodyId}>{pickServicePauseBody(messages, locale, copy.defaultBody)}</p>
      {endsAt ? (
        <div className="sp-screen__end">
          <span>{copy.endLabel}</span>
          {/* 붙기 전엔 자리만 — 서버와 기기 시간대가 달라 hydration 이 어긋나지 않게. */}
          <span className="sp-screen__end-value">{endText ?? " "}</span>
        </div>
      ) : null}
      <p className="sp-screen__foot">
        <span aria-hidden="true" className="sp-screen__dot" />
        {copy.footer}
      </p>
      {signOut === "form" ? (
        <form action="/auth/sign-out" method="post">
          <button className="sp-screen__signout" type="submit">
            {copy.signOut}
          </button>
        </form>
      ) : signOut === "preview" ? (
        <span aria-disabled="true" className="sp-screen__signout" data-press="off" style={{ display: "inline-flex", alignItems: "center" }}>
          {copy.signOut}
        </span>
      ) : null}
    </div>
  );
}
