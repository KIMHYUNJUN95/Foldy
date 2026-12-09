import { describe, expect, it } from "vitest";
import { bankConfirmBlock, canConfirmBank, maskedNumber, parseBankInput, sameAccount, usableAccount, type BankAccount } from "@/lib/payroll-bank";
import { getPayrollBankCopy } from "@/lib/payroll-bank-i18n";

/** 급여 계좌 규칙(docs/product/39 §3-A). 계좌는 모두 가짜. */
const base = {
  bankName: "みずほ銀行",
  branchName: "新宿支店",
  accountType: "ordinary",
  accountNumber: "1234567",
  holderKana: "グエン ヴァン アン",
};

describe("parseBankInput", () => {
  it("정상 입력", () => {
    const r = parseBankInput(base);
    expect(r).toEqual({ ok: true, account: base });
  });

  it("전각 숫자 · 하이픈 · 공백을 받고, 짧으면 앞을 0으로", () => {
    const r = parseBankInput({ ...base, accountNumber: "１２-３ ４５" });
    expect(r.ok && r.account.accountNumber).toBe("0012345");
  });

  it("8자리 · 글자 섞인 번호는 거절", () => {
    expect(parseBankInput({ ...base, accountNumber: "12345678" })).toEqual({ ok: false, field: "accountNumber" });
    expect(parseBankInput({ ...base, accountNumber: "12a4567" })).toEqual({ ok: false, field: "accountNumber" });
  });

  it("명의 — 히라가나 · 반각 가타카나는 전각 가타카나로 바꿔 받고, 한글 · 한자는 거절", () => {
    const hira = parseBankInput({ ...base, holderKana: "ぐえん　あん" });
    expect(hira.ok && hira.account.holderKana).toBe("グエン アン");
    const half = parseBankInput({ ...base, holderKana: "ｸﾞｴﾝ ｱﾝ" });
    expect(half.ok && half.account.holderKana).toBe("グエン アン");
    expect(parseBankInput({ ...base, holderKana: "응우옌" })).toEqual({ ok: false, field: "holderKana" });
    expect(parseBankInput({ ...base, holderKana: "山田" })).toEqual({ ok: false, field: "holderKana" });
  });

  it("빈 칸 · 종류는 그 칸으로 알려 준다", () => {
    expect(parseBankInput({ ...base, bankName: "  " })).toEqual({ ok: false, field: "bankName" });
    expect(parseBankInput({ ...base, branchName: "" })).toEqual({ ok: false, field: "branchName" });
    expect(parseBankInput({ ...base, accountType: "savings" })).toEqual({ ok: false, field: "accountType" });
    expect(parseBankInput(null)).toEqual({ ok: false, field: "bankName" });
  });
});

describe("usableAccount — 이체는 확인된 계좌만(2026-12-02)", () => {
  const prev = base as BankAccount;
  const next: BankAccount = { ...prev, bankName: "りそな銀行", accountNumber: "0098812" };
  const bank = (over: Partial<Parameters<typeof usableAccount>[0]>) => ({
    current: next,
    pending: false,
    pendingChangedBy: null,
    confirmed: null,
    updatedAt: "",
    ...over,
  });
  it("확인 전 + 이전 계좌 있음 → 이전 계좌", () => {
    expect(usableAccount(bank({ pending: true, confirmed: prev }))).toBe(prev);
  });
  it("처음 등록(확인한 계좌 없음) → 이체 불가(null)", () => {
    expect(usableAccount(bank({ pending: true, confirmed: null }))).toBeNull();
  });
  it("확인됨 → 확인한 값", () => {
    expect(usableAccount(bank({ pending: false, confirmed: next }))).toBe(next);
  });
  it("예전 행(확인 칸 없이 pending=false) → 지금 값", () => {
    expect(usableAccount(bank({ pending: false, confirmed: null }))).toBe(next);
  });
  it("가림 · 같은 계좌", () => {
    expect(maskedNumber("0098812")).toBe("•••8812");
    expect(sameAccount(prev, { ...prev })).toBe(true);
    expect(sameAccount(prev, next)).toBe(false);
    expect(sameAccount(null, null)).toBe(true);
  });
});

describe("bankConfirmBlock — 바꾼 사람은 확인하지 못한다", () => {
  const input = { viewerId: "u-admin", isSelf: false, canManage: true, pendingChangedBy: null as string | null };
  it("권한 없음 → forbidden", () => {
    expect(bankConfirmBlock({ ...input, role: "office_admin", canManage: false })).toBe("forbidden");
  });
  it("남이 바꾼 것 → 확인 가능", () => {
    expect(bankConfirmBlock({ ...input, role: "office_admin", pendingChangedBy: "u-staff" })).toBeNull();
  });
  it("내가 바꾼 남의 계좌 → same_person", () => {
    expect(bankConfirmBlock({ ...input, role: "office_admin", pendingChangedBy: "u-admin" })).toBe("same_person");
  });
  it("대표(owner)만 자기가 바꾼 것도 확인 가능(대표 계좌는 대표만 확인 규칙과 맞춤)", () => {
    expect(bankConfirmBlock({ ...input, role: "owner", pendingChangedBy: "u-admin" })).toBeNull();
    expect(bankConfirmBlock({ ...input, role: "owner", isSelf: true, pendingChangedBy: "u-admin" })).toBeNull();
  });
  it("전무는 자기가 바꾼 것을 확인 못 함(예외 없음)", () => {
    const role = "senior_managing_director" as const;
    expect(bankConfirmBlock({ ...input, role, pendingChangedBy: "u-admin" })).toBe("same_person");
    expect(bankConfirmBlock({ ...input, role, isSelf: true, pendingChangedBy: "u-admin" })).toBe("same_person");
    expect(bankConfirmBlock({ ...input, role, pendingChangedBy: "u-other" })).toBeNull();
  });
  it("역할 이름 developer_super_admin 은 대표급이 아니다 — 본인 계좌는 forbidden(0-G G1)", () => {
    const role = "developer_super_admin" as const;
    expect(bankConfirmBlock({ ...input, role, pendingChangedBy: "u-admin" })).toBe("same_person");
    expect(bankConfirmBlock({ ...input, role, isSelf: true, pendingChangedBy: "u-admin" })).toBe("forbidden");
  });
});

describe("문구", () => {
  it("세 언어 키가 같다", () => {
    const keys = Object.keys(getPayrollBankCopy("ko")).sort();
    expect(Object.keys(getPayrollBankCopy("ja")).sort()).toEqual(keys);
    expect(Object.keys(getPayrollBankCopy("en")).sort()).toEqual(keys);
    expect(getPayrollBankCopy("xx")).toBe(getPayrollBankCopy("ko"));
  });
});

describe("isYuchoBank", () => {
  it("유초은행 이름을 알아본다", async () => {
    const { isYuchoBank } = await import("@/lib/payroll-bank");
    expect(isYuchoBank("ゆうちょ銀行")).toBe(true);
    expect(isYuchoBank("ﾕｳﾁｮ")).toBe(true); // 반각도 NFKC 로
    expect(isYuchoBank("Japan Post Bank")).toBe(true);
    expect(isYuchoBank("三井住友銀行")).toBe(false);
  });
});

describe("canConfirmBank — 본인 계좌 확정은 대표(owner 계열)만", () => {
  it("남의 계좌는 payroll.manage 만 있으면 확정", () => {
    expect(canConfirmBank({ role: "office_admin", isSelf: false, canManage: true })).toBe(true);
    expect(canConfirmBank({ role: "office_admin", isSelf: false, canManage: false })).toBe(false);
  });
  it("본인 계좌는 owner · 전무만", () => {
    expect(canConfirmBank({ role: "office_admin", isSelf: true, canManage: true })).toBe(false);
    expect(canConfirmBank({ role: "owner", isSelf: true, canManage: true })).toBe(true);
    expect(canConfirmBank({ role: "senior_managing_director", isSelf: true, canManage: true })).toBe(true);
    expect(canConfirmBank({ role: "developer_super_admin", isSelf: true, canManage: true })).toBe(false); // 0-G G1 — 개발자 갈래 삭제
    expect(canConfirmBank({ role: "owner", isSelf: true, canManage: false })).toBe(false);
  });
});
