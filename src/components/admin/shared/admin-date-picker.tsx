"use client";

// 공용 관리자 콘솔 날짜 선택기 프리미티브.
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { shiftMonthKey } from "./admin-month-key";
import { usePopoverAlign } from "./popover-align";

export type AdminDatePickerLabels = {
  prevMonth: string;
  nextMonth: string;
  today: string;
  /** `yearStep` 을 켰을 때 앞뒤 해 단추 이름(`dictionary.admin.shared.datePrevYear` · `dateNextYear`). */
  prevYear?: string;
  nextYear?: string;
  prevDay?: string;
  nextDay?: string;
  open?: string;
  todayTag?: string;
  pastTag?: string;
};

type InlineDatePickerProps = {
  value: string;
  onChange: (value: string) => void;
  /**
   * 방아쇠에 **값 대신** 보여줄 글자. 고른 날짜가 곧 다른 뜻을 갖는 화면을 위한 것이다 —
   * 판매 캘린더는 고른 날이 30일 창의 **시작일**이라 방아쇠에 `09/23 → 10/22` 가 떠야 한다.
   * 주지 않으면 지금처럼 값을 그대로 보여준다.
   */
  display?: string;
  min?: string;
  max?: string;
  /** 읽기 전용 표시(예: 폼이 스스로 계산하는 종료일). 팝오버는 열리지 않는다. */
  disabled?: boolean;
  localeTag: string;
  ariaLabel: string;
  placeholder?: string;
  labels: Pick<AdminDatePickerLabels, "prevMonth" | "nextMonth" | "today" | "prevYear" | "nextYear">;
  /**
   * 「오늘」 날짜 키(YYYY-MM-DD)를 화면이 직접 줄 때(기본 = 도쿄 오늘). 회사 운영일이 아닌 **보는 사람 기기 날짜**가
   * 기준인 화면(예: 서비스 점검 끝 시각 — docs/product/58)만 쓴다. 「오늘」 단추와 빈 값일 때 처음 달에 쓰인다.
   */
  todayKey?: string;
  /**
   * 머리에 앞뒤 **해** 단추(«  ») 를 더한다(기본 꺼짐, 2026-12-03). 재류카드 만료일처럼 몇 년 뒤 날짜를 고르는 칸용 —
   * 달 화살표만으로는 수십 번 눌러야 한다. 켤 때는 `labels.prevYear` · `nextYear` 를 함께 넘긴다.
   */
  yearStep?: boolean;
};

type RosterNavDatePickerProps = {
  date: string;
  todayDate: string;
  localeTag: string;
  basePath: string;
  labels: AdminDatePickerLabels;
  /**
   * 미래 날짜 이동 허용 여부(기본 false).
   *
   * 근무표(roster)는 지나간 사실을 보는 화면이라 미래를 막는 것이 맞다. 반면 청소 현황은 대상이
   * **예약에서 파생**되어 내일·다음 주도 계산되고, 그게 인력 배치의 근거가 된다(2026-08-04).
   * 그래서 화면이 스스로 정하도록 열어 둔다 — 기본값은 기존 동작 그대로다.
   */
  allowFuture?: boolean;
  /**
   * 날짜별 숫자 표시(예: 청소 배정 하루 보기의 「미배정 방 수」). 달력을 열거나 달을 넘길 때 그달 값을 불러온다 —
   * 주면 칸이 숫자가 들어갈 만큼 커진다(`.amp__pop--marks`). 0 · 없는 날은 표시하지 않는다.
   */
  loadMarks?: (monthKey: string) => Promise<Record<string, number>>;
  /** 숫자 표시의 뜻(칸 aria-label 뒤에 붙음) — 「미배정 {n}」. */
  markLabel?: string;
};

type AdminDatePickerProps = InlineDatePickerProps | RosterNavDatePickerProps;

function parseDateKey(key: string): Date {
  return new Date(`${key}T00:00:00+09:00`);
}

function formatDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/** 피커의 「오늘」 키 — 화면이 준 `todayKey` 가 있으면 그것, 없으면 도쿄 오늘(기본). */
export function adminDatePickerToday(todayKey?: string, now: Date = new Date()): string {
  return todayKey ?? formatDateKey(now);
}

function shiftDateKey(key: string, delta: number): string {
  const date = parseDateKey(key);
  date.setUTCDate(date.getUTCDate() + delta);
  return formatDateKey(date);
}

/** 달 · 해 넘기기 — 도쿄 달 키 정수 산술(`shiftMonthKey`, CLAUDE.md §4a). 해 = ±12달. */
export function adminDatePickerStep(monthKey: string, deltaMonths: number): string {
  return shiftMonthKey(monthKey, deltaMonths);
}

/**
 * 단일 날짜 피커의 팝오버 머리(달 이름 + 화살표). `yearStep` 이면 바깥쪽에 해 단추가 붙는다.
 * 그리기만 하는 조각이라 따로 내보낸다(정적 그리기 테스트).
 */
export function AdminDatePickerHeader({
  month,
  onMonthChange,
  localeTag,
  labels,
  yearStep = false,
}: {
  month: string;
  onMonthChange: (month: string) => void;
  localeTag: string;
  labels: Pick<AdminDatePickerLabels, "prevMonth" | "nextMonth" | "prevYear" | "nextYear">;
  yearStep?: boolean;
}) {
  return (
    <div className="adp__hd">
      <span className="adp__navs">
        {yearStep ? (
          <button type="button" className="adp__nav" aria-label={labels.prevYear} onClick={() => onMonthChange(adminDatePickerStep(month, -12))}>
            <ChevronsLeft aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className="adp__nav" aria-label={labels.prevMonth} onClick={() => onMonthChange(adminDatePickerStep(month, -1))}>
          <ChevronLeft aria-hidden="true" />
        </button>
      </span>
      <span className="adp__ml">{monthLabel(month, localeTag)}</span>
      <span className="adp__navs">
        <button type="button" className="adp__nav" aria-label={labels.nextMonth} onClick={() => onMonthChange(adminDatePickerStep(month, 1))}>
          <ChevronRight aria-hidden="true" />
        </button>
        {yearStep ? (
          <button type="button" className="adp__nav" aria-label={labels.nextYear} onClick={() => onMonthChange(adminDatePickerStep(month, 12))}>
            <ChevronsRight aria-hidden="true" />
          </button>
        ) : null}
      </span>
    </div>
  );
}

function monthLabel(monthKey: string, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
  }).format(new Date(`${monthKey}-01T00:00:00+09:00`));
}

function tokyoDayOfWeek(dateKey: string): number {
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    weekday: "short",
  }).format(new Date(`${dateKey}T00:00:00+09:00`));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(label);
}

function daysInMonthKey(monthKey: string): number {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function buildCalendarCells(
  monthKey: string,
  todayDate: string,
  selectedDate: string,
  allowFuture = false,
) {
  const firstDow = tokyoDayOfWeek(`${monthKey}-01`);
  const days = daysInMonthKey(monthKey);
  const cells: Array<{ key: string | null; day: number | null; future: boolean; selected: boolean }> =
    [];

  for (let i = 0; i < firstDow; i++) cells.push({ key: null, day: null, future: false, selected: false });
  for (let day = 1; day <= days; day++) {
    const key = `${monthKey}-${String(day).padStart(2, "0")}`;
    cells.push({ key, day, future: !allowFuture && key > todayDate, selected: key === selectedDate });
  }
  return cells;
}

function InlineDatePicker({
  value,
  onChange,
  display,
  min,
  max,
  disabled = false,
  localeTag,
  ariaLabel,
  placeholder,
  labels,
  yearStep = false,
  todayKey,
}: InlineDatePickerProps) {
  const resolveToday = () => adminDatePickerToday(todayKey);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const align = usePopoverAlign(open, rootRef, popRef);
  // 값이 비어 있어도(아직 선택 전) 안전하게 동작한다: min 의 달로, 없으면 오늘의 달로 대체해,
  // 첫 선택 전에도 달력이 항상 유효한 달을 그리게 한다.
  const [calendarMonth, setCalendarMonth] = useState(
    () => value.slice(0, 7) || min?.slice(0, 7) || resolveToday().slice(0, 7),
  );
  const upperDate = max ?? "9999-12-31";
  const cells = useMemo(
    () => buildCalendarCells(calendarMonth, upperDate, value),
    [calendarMonth, upperDate, value],
  );
  const dowLabels = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(localeTag, { timeZone: "Asia/Tokyo", weekday: "narrow" }).format(
          new Date(`2026-06-${String(i + 7).padStart(2, "0")}T00:00:00+09:00`),
        ),
      ),
    [localeTag],
  );

  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(targetDate: string) {
    if ((min && targetDate < min) || (max && targetDate > max)) return;
    setOpen(false);
    onChange(targetDate);
  }

  return (
    <div className="adp" ref={rootRef}>
      <button
        type="button"
        className="adp__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!open) {
            setCalendarMonth(value.slice(0, 7) || min?.slice(0, 7) || resolveToday().slice(0, 7));
          }
          setOpen((current) => !current);
        }}
      >
        <span className={value ? undefined : "adp__ph"}>{display || value || placeholder || ""}</span>
        <CalendarDays className="adp__trigger-ic" aria-hidden="true" />
      </button>
      {open ? (
        <div ref={popRef} className="adp__pop" data-align={align} role="dialog" aria-label={ariaLabel}>
          <AdminDatePickerHeader
            labels={labels}
            localeTag={localeTag}
            month={calendarMonth}
            onMonthChange={setCalendarMonth}
            yearStep={yearStep}
          />
          <div className="adp__wd">
            {dowLabels.map((label, i) => (
              <span key={`${label}-${i}`}>{label}</span>
            ))}
          </div>
          <div className="adp__grid">
            {cells.map((cell, i) =>
              cell.key ? (
                <button
                  key={cell.key}
                  type="button"
                  className={`adp__cell${cell.selected ? " sel" : ""}`}
                  disabled={(min ? cell.key < min : false) || (max ? cell.key > max : false)}
                  onClick={() => choose(cell.key!)}
                >
                  {cell.day}
                </button>
              ) : (
                <span key={`blank-${i}`} aria-hidden="true" className="adp__cell is-blank" />
              ),
            )}
          </div>
          <button type="button" className="adp__today" onClick={() => choose(resolveToday())}>
            {labels.today}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RosterNavDatePicker({
  date,
  todayDate,
  localeTag,
  basePath,
  labels,
  allowFuture = false,
  loadMarks,
  markLabel,
}: RosterNavDatePickerProps) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const align = usePopoverAlign(open, rootRef, popRef);
  const [calendarMonth, setCalendarMonth] = useState(date.slice(0, 7));
  const [marks, setMarks] = useState<Record<string, Record<string, number>>>({});
  useEffect(() => {
    if (!open || !loadMarks || marks[calendarMonth]) return;
    let alive = true;
    loadMarks(calendarMonth)
      .then((values) => {
        if (alive) setMarks((current) => ({ ...current, [calendarMonth]: values }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, loadMarks, marks, calendarMonth]);
  const monthMarks = marks[calendarMonth] ?? {};
  const cells = useMemo(
    () => buildCalendarCells(calendarMonth, todayDate, date, allowFuture),
    [allowFuture, calendarMonth, date, todayDate],
  );
  const dowLabels = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(localeTag, {
          timeZone: "Asia/Tokyo",
          weekday: "narrow",
        }).format(new Date(Date.UTC(2026, 5, i + 7, 12))),
      ),
    [localeTag],
  );
  const fullLabel = useMemo(() => {
    const d = parseDateKey(date);
    const md = new Intl.DateTimeFormat(localeTag, {
      timeZone: "Asia/Tokyo",
      month: "long",
      day: "numeric",
    }).format(d);
    const dow = new Intl.DateTimeFormat(localeTag, {
      timeZone: "Asia/Tokyo",
      weekday: "short",
    }).format(d);
    return `${md} (${dow})`;
  }, [date, localeTag]);

  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function go(targetDate: string) {
    const nextDate = !allowFuture && targetDate > todayDate ? todayDate : targetDate;
    setOpen(false);
    router.push(`${basePath}?date=${nextDate}`);
  }
  function toggle() {
    if (!open) {
      setCalendarMonth(date.slice(0, 7));
      // 열 때마다 새로 — 그 사이 배정이 바뀌었을 수 있다.
      setMarks({});
    }
    setOpen((value) => !value);
  }

  return (
    <div className="amp" ref={rootRef}>
      <button
        type="button"
        className="chipbtn amp__arw"
        aria-label={labels.prevDay ?? labels.prevMonth}
        onClick={() => go(shiftDateKey(date, -1))}
      >
        <span className="ic">
          <ChevronLeft />
        </span>
      </button>
      <button
        type="button"
        className="amp__label"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={labels.open ?? labels.today}
        onClick={toggle}
      >
        {fullLabel}
      </button>
      <button
        type="button"
        className="chipbtn amp__arw"
        aria-label={labels.nextDay ?? labels.nextMonth}
        onClick={() => go(shiftDateKey(date, 1))}
        disabled={!allowFuture && date >= todayDate}
      >
        <span className="ic">
          <ChevronRight />
        </span>
      </button>

      {open ? (
        <div ref={popRef} className={`amp__pop amp__pop--day${loadMarks ? " amp__pop--marks" : ""}`} data-align={align} role="dialog" aria-label={labels.open ?? labels.today}>
          <div className="amp__hd">
            <button
              type="button"
              className="adp__nav"
              aria-label={labels.prevMonth}
              onClick={() =>
                setCalendarMonth((month) => adminDatePickerStep(month, -1))
              }
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <span className="amp__yr">{monthLabel(calendarMonth, localeTag)}</span>
            <button
              type="button"
              className="adp__nav"
              aria-label={labels.nextMonth}
              disabled={!allowFuture && calendarMonth >= todayDate.slice(0, 7)}
              onClick={() =>
                setCalendarMonth((month) => adminDatePickerStep(month, 1))
              }
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <div className="adp__wd">
            {dowLabels.map((label, i) => (
              <span key={`${label}-${i}`} className={i === 0 ? "sun" : i === 6 ? "sat" : ""}>
                {label}
              </span>
            ))}
          </div>
          <div className="adp__grid">
            {cells.map((cell, i) =>
              cell.key ? (
                <button
                  key={cell.key}
                  type="button"
                  className={`adp__cell${cell.selected ? " sel" : ""}${
                    cell.key === todayDate && !cell.selected ? " today" : ""
                  }`}
                  disabled={cell.future}
                  aria-label={monthMarks[cell.key] && markLabel ? `${cell.day} · ${markLabel.replace("{n}", String(monthMarks[cell.key]))}` : undefined}
                  onClick={() => go(cell.key!)}
                >
                  {cell.day}
                  {/* 숫자가 없는 날도 자리를 둔다 — 날짜 숫자 높이가 칸마다 같게. */}
                  {loadMarks ? <span className="adp__mark" aria-hidden="true">{monthMarks[cell.key] || ""}</span> : null}
                </button>
              ) : (
                <span key={`blank-${i}`} aria-hidden="true" className="adp__cell is-blank" />
              ),
            )}
          </div>
          <button type="button" className="adp__today" onClick={() => go(todayDate)}>
            {labels.today}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function AdminDatePicker(props: AdminDatePickerProps) {
  if ("value" in props) return <InlineDatePicker {...props} />;
  return <RosterNavDatePicker {...props} />;
}
