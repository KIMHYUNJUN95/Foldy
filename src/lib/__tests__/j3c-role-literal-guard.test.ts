import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 0-J J3c — 조직 역할(organization_role) 이름을 직접 비교하는 곳은 아래 고정 목록만. 권한은 키(`capabilityAllowed`) · 순서는 단계(`actorRankInOrg`)로.
// 새로 역할 문자열 비교를 넣으면 이 시험이 깨진다 — 키 · 단계로 바꾸거나, 정말 역할이어야 하면 이유와 함께 목록에 넣는다(17f §5 「J3c 결과」).
const ROLES = "owner|senior_managing_director|office_admin|field_manager|cs_staff|staff|part_time_staff|developer_super_admin";
const PATTERN = new RegExp(
  [
    `(role|Role)[A-Za-z_.?]*\\s*(===|!==)\\s*"(${ROLES})"`,
    `"(${ROLES})"\\s*(===|!==)`,
    `\\.(eq|neq)\\("role",\\s*"(${ROLES})"\\)`,
    `\\.in\\("role"`,
    // 수정 1차(2026-12-10) — 역할 배열 · 도우미 · 홑따옴표 비교도 센다.
    `(Roles|ROLES)\\b[^\\n;]*\\.includes\\(`,
    `hasAnyRole\\(`,
    `(role|Role)[A-Za-z_.?]*\\s*(===|!==)\\s*'(${ROLES})'`,
    `'(${ROLES})'\\s*(===|!==)`,
  ].join("|"),
  "g",
);

/**
 * 파일 → 허용 개수(정확히 이 수 — 줄어들면 목록도 줄인다). 「맨 위」는 어드민 단계(2026-12-10 — 대표 역할 없음)라 owner 역할 판정은 남기지 않는다.
 * 0-J J6c 2단계에서 옛 역할 표 · 값 검사 · 기본값 · 공지 옮김 규칙을 모두 지웠다 — 남은 것은 표시 이름표 하나와 조직 역할이 아닌 프로젝트 owner/member 뿐.
 * 옛 역할 키 자체의 출입은 `j6c-2-role-guard.test.ts` 가 따로 지킨다.
 */
const ALLOWED: Record<string, number> = {
  // 프로젝트 · 할 일의 owner/member — 조직 역할이 아님
  "src/app/admin/tasks/actions.ts": 1,
  "src/app/mobile/tasks/projects/actions.ts": 2,
  "src/components/tasks/project-detail-view.tsx": 3,
  "src/components/admin/tasks/admin-tasks-console.tsx": 1,
  "src/lib/projects.ts": 3,
  "src/lib/tasks.ts": 1,
  // 주석 안 `.in("role", …)` 설명
  "src/lib/cleaning.ts": 1,
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules") walk(path, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

describe("조직 역할 이름 직접 비교 — 고정 목록만(0-J J3c)", () => {
  const counts: Record<string, number> = {};
  for (const file of walk("src")) {
    const n = (readFileSync(file, "utf8").match(PATTERN) ?? []).length;
    if (n > 0) counts[file] = n;
  }

  it("목록 밖에서 역할 이름을 비교하지 않는다 · 목록 안 개수는 정확히 그 수", () => {
    expect(counts).toEqual(ALLOWED);
  });

  it("owner 역할로 「맨 위」를 판정하는 곳이 없다(맨 위 = 어드민 단계)", () => {
    const ownerCompare = /(role|Role)[A-Za-z_.?]*\s*(===|!==)\s*"owner"|"owner"\s*(===|!==)|\.eq\("role",\s*"owner"\)/;
    const hits = Object.keys(counts).filter(
      (file) => !file.includes("tasks") && !file.includes("projects") && ownerCompare.test(readFileSync(file, "utf8")),
    );
    expect(hits).toEqual([]);
  });

  it("공지 받는 사람 판정(읽기 · 알림 · 사진 경로)이 역할을 보지 않는다(0-J J4)", () => {
    for (const file of [
      "src/lib/announcements.ts",
      "src/lib/notifications/create.ts",
      "src/app/api/announcement-images/[...path]/route.ts",
      "src/lib/admin-announcements.ts",
    ]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/target_roles\s*\??\.includes|\.in\("role"/);
      expect(text, file).not.toMatch(/읽기 권한 — J4/);
    }
  });


  it("청소 「미신청」은 역할로 거르지 않는다(R-J14)", () => {
    expect(readFileSync("src/components/admin/cleaning-assign/assign-day-board.tsx", "utf8")).not.toMatch(PATTERN);
  });
});
