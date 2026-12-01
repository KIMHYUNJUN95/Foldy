"use client";

import { useState } from "react";
import { Calendar } from "lucide-react";
import { DatePickerSheet } from "@/components/shell/date-picker-sheet";
import { tokyoToday } from "@/lib/tokyo-date";
import { cn } from "@/lib/utils";
import { dotDateKey } from "@/lib/users-display";

export type DateSheetFieldLabels = {
  title: string;
  prevMonth: string;
  nextMonth: string;
  today: string;
  chooseYear: string;
  placeholder: string;
};

/**
 * 모바일 폼의 날짜 칸 — 네이티브 `<input type="date">` 대신 단추 + 공용 `DatePickerSheet`(2026-12-01, 생년월일).
 * 폼 전송 값은 그대로 YYYY-MM-DD 숨은 입력(`name`)이라 서버 액션은 바뀌지 않는다.
 */
export function DateSheetField({
  name,
  defaultValue = "",
  locale,
  labels,
  className,
  max,
  min,
  id,
  zIndexClassName,
}: {
  name: string;
  defaultValue?: string;
  locale: string;
  labels: DateSheetFieldLabels;
  /** 둘레 입력칸과 같은 모양 클래스(높이 · 테두리 · 둥글기). */
  className?: string;
  /** "today" = 도쿄 오늘(생년월일). 그 밖은 YYYY-MM-DD. */
  max?: string;
  min?: string;
  id?: string;
  /** 다른 시트 안에서 열 때 그 위로(예: 고치기 시트 안 생년월일). */
  zIndexClassName?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [today, setToday] = useState<string | null>(null);

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-label={`${labels.title}: ${value ? dotDateKey(value) : labels.placeholder}`}
        className={cn("flex items-center justify-between gap-2 text-left", className)}
        data-empty={value ? undefined : ""}
        id={id}
        onClick={() => setToday(tokyoToday())}
        type="button"
      >
        <span className={cn("min-w-0 truncate tabular-nums", !value && "font-medium text-text-done")}>
          {value ? dotDateKey(value) : labels.placeholder}
        </span>
        <Calendar aria-hidden="true" className="shrink-0 text-muted-foreground" size={18} strokeWidth={1.8} />
      </button>
      {/* 숨은 입력은 브라우저 required 검사를 받지 않는다 — 빈 값은 서버 검사(isValidBirthDate 등)가 막는다. */}
      <input name={name} type="hidden" value={value} />
      {today ? (
        <DatePickerSheet
          labels={{
            title: labels.title,
            prevMonth: labels.prevMonth,
            nextMonth: labels.nextMonth,
            today: labels.today,
            chooseYear: labels.chooseYear,
          }}
          locale={locale}
          max={max === "today" ? today : max}
          min={min}
          onClose={() => setToday(null)}
          onSelect={setValue}
          today={today}
          showToday={max !== "today"}
          value={value}
          zIndexClassName={zIndexClassName}
        />
      ) : null}
    </>
  );
}
