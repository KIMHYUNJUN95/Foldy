import type { DayStartSource } from "@/lib/attendance-first-start";

export type DayStartSourceCopy = {
  startSourceApplication: string;
  startSourceAssignment: string;
  startSourceWorkConditions: string;
  startSourceDefault: string;
  startUnitHour: string;
  startUnitMinute: string;
};

/** 기준 시각이 어디서 왔는지 — 모바일 · 대시보드가 같은 이름을 쓴다(사전 키 이름이 같다). */
export function dayStartSourceLabel(source: DayStartSource, copy: DayStartSourceCopy): string {
  switch (source) {
    case "application":
      return copy.startSourceApplication;
    case "assignment":
      return copy.startSourceAssignment;
    case "work_conditions":
      return copy.startSourceWorkConditions;
    case "default":
      return copy.startSourceDefault;
  }
}

/** 「12분」 · 「1시간 20분」 · 「2시간」 — 한 시간이 넘으면 시간으로 묶는다. */
export function minutesText(minutes: number, copy: Pick<DayStartSourceCopy, "startUnitHour" | "startUnitMinute">): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 ? `${hours}${copy.startUnitHour}` : "", rest > 0 || hours === 0 ? `${rest}${copy.startUnitMinute}` : ""]
    .filter(Boolean)
    .join(" ");
}
