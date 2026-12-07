import Link from "next/link";
import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { ReviewRangeChip } from "./review-range-chip";
import { RANGE_PRESET_DAYS } from "./review-list";
import { getDictionary, type Locale } from "@/lib/i18n";
import "./feedback-mobile.css";

export type FeedbackView = "manual" | "reviews" | "rooms";

/**
 * 한 덩어리(«7월 26일 – 10월 23일»)가 중간에서 끊기지 않게 — 띄어쓰기는 줄바꿈 없는 칸으로, 대시 «–» 뒤는 글자 붙임표
 * (U+2060)로 막는다(브라우저는 대시 뒤에서 줄을 바꿀 수 있다).
 */
const keepTogether = (text: string) =>
  text.replace(/ /g, "\u00a0").replace(/–/g, "–\u2060");

/**
 * 기간 줄 글자 — 프리셋과 맞으면 «최근 N일 · 9월 10일 – 10월 9일», 아니면 날짜만.
 * 좁으면 « · » 에서만 두 줄로 나뉜다(덩어리 안은 줄바꿈 없는 칸 + CSS keep-all). 달은 short — ko · ja 는 long 과
 * 같은 글자이고 영어만 «Jul 26 – Oct 23» 으로 짧아진다.
 */
export function rangeLine(
  locale: Locale,
  from: string,
  to: string,
  days: number | null,
): string {
  const t = getDictionary(locale).complaints;
  const fmt = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const span = keepTogether(
    `${fmt.format(new Date(`${from}T00:00:00Z`))} – ${fmt.format(new Date(`${to}T00:00:00Z`))}`,
  );
  return days
    ? `${keepTogether(t.wRecentDays.replace("{n}", String(days)))} · ${span}`
    : span;
}

/**
 * 게스트 피드백 모바일 머리 — 화이트 리디자인(2026-10-14, 시안 FB-Phone · FBManual-Phone · FBRooms-Phone).
 * 제목 · 기간 줄(누르면 공용 범위 캘린더 시트) · 「+ 컴플레인 등록」 → 보기 셋 세그(수동 컴플레인 옆 미처리 수).
 * 수동 컴플레인 보기에는 기간이 없다(오래된 미처리가 기간 밖으로 숨으면 안 된다 — PC 와 같다).
 */
export function FeedbackHead({
  locale,
  view,
  openCount,
  canCreate,
  range,
  baseParams,
  title,
  sectionTabs,
}: {
  locale: Locale;
  view: FeedbackView;
  openCount: number;
  canCreate: boolean;
  range: { from: string; to: string; days: number | null } | null;
  /** 기간을 바꿀 때 유지할 쿼리(보기 · 고르기). */
  baseParams: Record<string, string>;
  /** 합친 메뉴(0-H 「손님 메시지」) 제목 — 탭 줄이 있을 때만. 없으면 이 화면 이름. */
  title?: string;
  /** 「메시지 | 피드백」 탭 줄 — 있으면 제목 바로 아래에 두고, 기간 줄 · 등록 단추는 그 아래 줄로 내린다(시안 m-fb). */
  sectionTabs?: ReactNode;
}) {
  const dict = getDictionary(locale);
  const t = dict.complaints;
  const tabs: { id: FeedbackView; label: string; count?: number }[] = [
    { id: "reviews", label: t.wTabReviews },
    { id: "manual", label: t.wTabManual, count: openCount },
    { id: "rooms", label: t.wTabRooms },
  ];

  return (
    <div className="fbw fbw-head">
      {sectionTabs ? (
        <div>
          <h1>{title ?? t.pageTitle}</h1>
          {sectionTabs}
        </div>
      ) : null}
      {/* 탭 줄이 제목을 가져가면 기간 줄 · 등록 단추가 없을 때 이 줄은 비어 간격만 남는다 — 그리지 않는다. */}
      {sectionTabs && !range && !canCreate ? null : (
        <div className={range ? "fbw-head__top has-range" : "fbw-head__top"}>
          <div className="fbw-head__tt">
            {sectionTabs ? null : <h1>{t.pageTitle}</h1>}
            {range ? (
              <ReviewRangeChip
                from={range.from}
                to={range.to}
                locale={locale}
                baseParams={baseParams}
                variant="line"
                labels={{
                  chip: rangeLine(locale, range.from, range.to, range.days),
                  title: t.rangeTitle,
                  apply: dict.common.apply,
                  clear: dict.common.clear,
                  close: dict.common.close,
                  previousMonth: t.rangePrevMonth,
                  nextMonth: t.rangeNextMonth,
                  selectStart: t.rangeHintStart,
                  selectEnd: t.rangeHintEnd,
                  summary: t.rangeSummary,
                  presets: RANGE_PRESET_DAYS.map((days) => ({
                    days,
                    label: t.rangeDays.replace("{n}", String(days)),
                  })),
                }}
              />
            ) : null}
          </div>
          {canCreate ? (
            <Link href="/mobile/complaints/new" className="fbw-head__new">
              <Plus aria-hidden="true" />
              {t.createAction}
            </Link>
          ) : null}
        </div>
      )}
      <nav className="fbw-tabs" aria-label={t.pageTitle}>
        {tabs.map((tab) => (
          <Link
            key={tab.id}
            href={`/mobile/complaints?view=${tab.id}`}
            className={view === tab.id ? "on" : undefined}
            aria-current={view === tab.id ? "page" : undefined}
            scroll={false}
          >
            {tab.label}
            {tab.count ? <b>{tab.count}</b> : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}
