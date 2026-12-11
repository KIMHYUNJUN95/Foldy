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
 * 이유: 옛 역할 표(J6) · 표시 이름표만 · J3d 에서 남긴 ★(교육 담당 — 출근 시각 기본값은 J3e 에서 근무 조건으로) · 결정 6 기본값 한 곳 · 공지 대상(J4) · 프로젝트의 owner/member(조직 역할 아님).
 */
const ALLOWED: Record<string, number> = {
  // 옛 역할 표(J6 에서 지움) — 전무가 owner 전용 키를 물려받는 규칙(판정에 안 쓰임, J3 부터 capability_tiers)
  "src/config/capabilities.ts": 2,
  // 표시 이름표만(권한 아님)
  "src/components/admin/cleaning-assign/format.ts": 3,
  "src/lib/directory-role-tag.ts": 3,
  // ★ J3d 에서 남김 — 깨끗한 짝이 없다(17f §5 「J3d 결과」): 교육 담당 기본값(field_manager, J6). 처음 출근 시각 기본값은 J3e 에서
  // 근무 조건 표(§3-5)로 옮겨 지웠다(day-state.ts 의 LATE_START_ROLES — j3e-work-conditions.test.ts 가 다시 못 들어오게 지킨다).
  "src/components/admin/cleaning-assign/assign-settings.tsx": 2,
  "src/lib/cleaning-assign/data.ts": 1,
  // 결정 6 기본값(이력 줄 없을 때 아르바이트 → 시급) — 이 한 곳뿐(J3d, employment-type.ts)
  "src/lib/employment-type.ts": 1,
  // 공지 대상 — J4 에서 판정은 단계 · 고용 형태 · 팀으로 옮김(읽기 · 알림 · 사진 경로는 역할을 안 본다). 남은 것:
  // 옛 역할 → 새 대상 옮김 규칙 한 곳(SQL 짝, J6 에서 작성 창이 바뀌면 지움) · 작성기 역할 고르기 칩(모양 그대로).
  "src/lib/announcement-target.ts": 3,
  "src/components/admin/announcements/announcement-composer.tsx": 1,
  // 역할으로 묶은 표 — J6(옛 역할 표 지우기) 대상: 현장 모드 · 현장 업무 역할 · 지우기 면제 역할(DENY_IMMUNE_ROLES —
  // J3 부터 판정에 안 쓰임). 시급 역할(hourlyRoles)은 J3d 에서 지움(고용 형태 판정으로).
  "src/config/roles.ts": 2,
  // 값 검사(들어온 문자열이 조직 역할인지 · 초대 기본 역할 후보인지) — 권한 판정 아님
  "src/actions/users.ts": 1,
  "src/lib/admin-linen-returns.ts": 1,
  "src/lib/linen-returns.ts": 1,
  "src/lib/invite-codes-server.ts": 2,
  // hasAnyRole 정의 + 안쪽 includes — 부르는 곳 없음(새로 부르면 이 수가 늘어 깨진다)
  "src/lib/admin-session.ts": 2,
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
