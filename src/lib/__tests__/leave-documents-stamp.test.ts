import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEAVE_STAMP_FALLBACK, leaveStampChar } from "@/lib/leave-document-stamp";

// 0-J J3c(2026-12-10): 휴가계 「承認」 도장은 실제로 승인한 사람(approved_by) 본인 것 — 「本人」 칸과 같은 함수 하나로.
// 예전엔 approved_role 이 전무면 특정 사람의 글자를 박아 찍었다(누가 승인해도 같은 도장).

const root = process.cwd();
const LEAVE_FILES = [
  "src/lib/annual-leave-approvals-server.ts",
  "src/lib/annual-leave-admin-server.ts",
  "src/lib/leave-document-stamp.ts",
  "src/components/admin/attendance/leave-documents-view.tsx",
];
// 예전에 박혀 있던 도장 글자 — 시험 파일에도 글자 그대로 쓰지 않는다(코드 포인트로 만든다).
const OLD_STAMP_CHAR = String.fromCodePoint(0x912d);

describe("휴가계 도장 — 이름 첫 글자 하나의 규칙", () => {
  it("다른 승인자는 다른 도장", () => {
    expect(leaveStampChar("Tanaka Hanako")).toBe("T");
    expect(leaveStampChar("佐藤 一郎")).toBe("佐");
    expect(leaveStampChar("김하나")).toBe("김");
    expect(leaveStampChar("佐藤 一郎")).not.toBe(leaveStampChar("김하나"));
  });

  it("앞 공백은 건너뛰고, 서로게이트 쌍도 한 글자", () => {
    expect(leaveStampChar("  山田")).toBe("山");
    expect(leaveStampChar("𠮷野")).toBe("𠮷");
  });

  it("이름이 없으면 빈칸이 아니라 대체 글자", () => {
    expect(LEAVE_STAMP_FALLBACK).toBe("印");
    for (const v of [null, undefined, "", "   "]) expect(leaveStampChar(v)).toBe(LEAVE_STAMP_FALLBACK);
  });

  it("휴가 파일에 특정 사람 글자 · 「전무」 역할 값이 없다", () => {
    for (const f of LEAVE_FILES) {
      const src = readFileSync(join(root, f), "utf8");
      expect(src.includes(OLD_STAMP_CHAR), f).toBe(false);
      expect(src, f).not.toMatch(/senior_managing_director|LEAVE_STAMP_ROLE/);
    }
  });

  it("「本人」 · 「承認」 둘 다 leaveStampChar 로 채운다", () => {
    const src = readFileSync(join(root, "src/lib/annual-leave-admin-server.ts"), "utf8");
    expect(src).toContain("applicantStamp: leaveStampChar(r.applicant_name)");
    expect(src).toContain("approverStamp: leaveStampChar(approverName)");
    const view = readFileSync(join(root, "src/components/admin/attendance/leave-documents-view.tsx"), "utf8");
    expect(view).toContain("{doc.applicantStamp}");
    expect(view).toContain("{doc.approverStamp}");
    expect(view).not.toMatch(/approverRole/);
  });
});
