import type { DirectoryMemberVM } from "@/lib/user-management-data";

export function memberSearch(query: string) {
  const q = query.trim().toLowerCase();
  // 이메일·이름에 섞인 숫자를 전화번호 검색에 쓰지 않는다.
  const digits = /^\+?[\d\s().-]+$/.test(q) ? q.replace(/\D/g, "") : "";
  return (member: Pick<DirectoryMemberVM, "name" | "email" | "phone">) =>
    !q ||
    [member.name, member.email].join(" ").toLowerCase().includes(q) ||
    (digits.length >= 2 && member.phone.replace(/\D/g, "").includes(digits));
}
