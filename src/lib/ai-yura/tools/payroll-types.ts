/** 유라 급여 보기 묶음(Y5-8)의 로더 계약 — 문서 51c 「Y5-8 에서 정한 세부」. 남의 사람별 금액은 이 모양에 자리가 없다. */
import type { PayrollRoundStatus } from "@/lib/payroll-approval";
import type { AppSession } from "@/lib/session";
import type { YuraSurface } from "./types";

type NoPermission = { ok: false; error: "no_permission" };

/** 합계를 말하려면 금액이 있는 **다른 사람**이 이만큼은 있어야 한다(묻는 사람은 자기 금액을 빼서 나머지를 알 수 있다). */
export const PAY_TOTAL_OTHERS_MIN = 3;

export type YuraMyPay = {
  currencyCode: string;
  month: string;
  /** 월급제만인 달은 화면처럼 금액이 없다. 기록이 없는 달도 0 이 아니라 「기록 없음」. */
  state: "expected" | "finalized" | "no_records" | "salaried";
  /** `expected` · `finalized` 일 때만. */
  pay: null | {
    allowanceTotal: number;
    excludedRecords: number;
    grossTotal: number;
    /** 월급제로 일한 날이 섞인 달 — 그날들은 금액에 없다. */
    hasSalariedDays: boolean;
    paidMinutes: number;
    rates: { hourlyRate: number; paidMinutes: number }[];
    /** 시급 · 고용 형태가 없어 0 으로 계산된 근무 수. */
    recordsWithoutRate: number;
  };
};

/**
 * 합계를 말하지 않는 까닭. 굳기 전에는 앞뒤 값을 빼서 한 사람의 금액이 나오므로 말하지 않는다.
 * `no_or_few_amounts` 는 일부러 흐리게 — 누가 0 인지 드러내지 않는다.
 */
export const PAY_WITHHELD_REASONS = ["not_locked_yet", "uncalculated_people", "too_few_people", "no_or_few_amounts", "given_to_one_person"] as const;
export type YuraPayWithheld = (typeof PAY_WITHHELD_REASONS)[number];
export type YuraPayTotal = { amount: number; currencyCode: string; withheld: null } | { withheld: YuraPayWithheld };

/** 확인이 필요한 까닭 — 지급 방법 · 원천세 구분이 드러나지 않는 묶음 이름. */
export const PAY_CHECK_REASONS = ["attendance_not_closed", "tax_or_insurance_setting", "payment_info", "name_in_katakana", "entry_to_check"] as const;
export type YuraPayCheckReason = (typeof PAY_CHECK_REASONS)[number];

export type YuraPaySlot = { approver: string | null; approvedAt: string | null; approvedBy: string | null };
export type YuraPayRound = {
  accountantSentAt: string | null;
  accountantSentBy: string | null;
  finalApproval: YuraPaySlot;
  /** 최종 승인자가 비어 결재를 요청할 수 없거나(준비 중) 끝낼 수 없다(결재 중). */
  finalApproverNotSet: boolean;
  /** 1차 결재 칸을 안 쓰는 회사면 null. */
  firstApproval: YuraPaySlot | null;
  /** 결재할 사람이 묻는 사람인데 본인이 요청해서 찍을 수 없다. */
  askerBlockedAsRequester: boolean;
  askersTurn: boolean;
  paidAt: string | null;
  requestedAt: string | null;
  requestedBy: string | null;
  /** 돌려보냈고 그 뒤로 다시 요청하지 않았을 때만. `reason` 은 숫자까지 가린 글. */
  returned: { at: string; by: string | null; reason: string } | null;
  status: PayrollRoundStatus;
  waitingFor: string | null;
};
type PrepNumbers = {
  /** 근태 마감이 끝난 사람. */
  attendanceClosed: number;
  /** 바뀐 뒤 아직 확인하지 않은 계좌 수 — 화면이 보여 주는 사람(`payroll.view`)에게만, 아니면 null. */
  bankChangesToConfirm: number | null;
  confirmedPaid: number;
  needsCheck: number;
  people: number;
  reasonCounts: Partial<Record<YuraPayCheckReason, number>>;
  /** 대상이 없으면 null. */
  total: YuraPayTotal | null;
  uncalculated: number;
};
export type YuraPayrollStatus =
  | NoPermission
  | { ok: true; kind: "before_start"; month: string; startMonth: string }
  /** 새 계산을 시작하기 전 달(대시보드의 옛 급여 표) — `null` 이면 다 읽지 못해 수를 말하지 않는다. */
  | { ok: true; kind: "old_format"; month: string; startMonth: string; numbers: null | { attendanceClosed: number; excludedRecords: number; hourlyPeople: number; total: YuraPayTotal | null } }
  | { ok: true; kind: "prep"; month: string; numbers: null | PrepNumbers; payday: { date: string; movedFrom: string | null }; round: YuraPayRound; toCheck: { name: string; reasons: YuraPayCheckReason[] }[] };

export type YuraPayAllowances =
  | NoPermission
  | {
      ok: true;
      active: number;
      byCategory: { regular: number; special: number };
      byType: { dailyFixed: number; hourlyExtra: number };
      cancelled: number;
      /** 모두에게 준 것과 한 사람에게 준 것(건수). */
      forEveryone: number;
      forOnePerson: number;
      month: string;
      /** 다 읽지 못해 합계를 셈하지 않았다. */
      readCapped: boolean;
      /** 급여에 실제로 들어간 추가 수당 합계 — 유효한 수당이 없거나 다 읽지 못했으면 null. */
      total: YuraPayTotal | null;
    };

export type YuraCarryOverPreview =
  | NoPermission
  | { ok: true; state: "locked" }
  | { ok: true; state: "ready"; fromMonth: string; people: null | { memo: number; overtimeWeekend: number; special: number; withholding: number } };

export type YuraPayrollLoaders = {
  myPay(session: AppSession, month: string): Promise<YuraMyPay>;
  payAllowances(session: AppSession, month: string): Promise<YuraPayAllowances>;
  payrollCarryOver(session: AppSession, month: string, surface: YuraSurface): Promise<YuraCarryOverPreview>;
  payrollStatus(session: AppSession, month: string, surface: YuraSurface): Promise<YuraPayrollStatus>;
};
