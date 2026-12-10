// 0-G G2 → 0-J J3 — 권한 판정 대조표(TS `capabilityAllowed` ↔ DB `has_capability`). 같은 칸을 DB 에서 돌린 결과와 줄마다 비교한다.
// `expected` 는 레지스트리(src/config/capabilities.ts)를 읽지 않고 아래 규칙 · 단계 기본표를 손으로 적어 만든다 — 구현을 그대로
// 베끼면 대조가 되지 않는다. 규칙(17e §5 · G-D1 고침 · 17f §3-1 J-D10):
//   1) 그 회사 활성 멤버십 없음 → false (운영자여도. 비상 접근은 G3)
//   2) 활성 운영자(platform_admins.is_active) + 활성 멤버 → 모든 키 true
//   3) 멤버십 단계 기본(어드민 · 매니저 · 스태프). 개인 부여 · 차단 행은 **판정에 들지 않는다**(J3) — 그래서 칸마다 넣어 두고 무시되는지 본다.
// 멤버십 단계는 역할 → 단계 규칙(J2 default_tier_for_role)으로 채워진다 — 아래 ROLE_TIER 에 손으로 적는다.

export const G2_PARITY_ROLES = ["owner", "office_admin", "field_manager", "part_time_staff"] as const;
export const G2_PARITY_KEYS = [
  "user.manage",
  "attendance.correction_takeover",
  "suggestion.manage_any",
  "board.moderate",
] as const;
export const G2_PARITY_OVERRIDES = ["none", "granted", "denied", "granted_and_denied"] as const;

type ParityRole = (typeof G2_PARITY_ROLES)[number];
type ParityKey = (typeof G2_PARITY_KEYS)[number];
type ParityOverride = (typeof G2_PARITY_OVERRIDES)[number];

export type ParityTier = "admin" | "manager" | "staff";

/** 역할 → 기본 단계(손으로 적음, 17f §3-1). 대조표 멤버십은 역할만 넣고 단계는 규칙으로 채워진다. */
export const G2_PARITY_ROLE_TIER: Record<ParityRole, ParityTier> = {
  owner: "admin",
  office_admin: "admin",
  field_manager: "manager",
  part_time_staff: "staff",
};

/** 단계 기본(손으로 적음, 17f §3-1 권한 표 2026-12-10). 매니저는 사용자 관리 · 게시판 정리를 갖고, 근태 넘겨받기 · 제안함 전체는 어드민만. */
const TIER_DEFAULTS: Record<ParityKey, readonly ParityTier[]> = {
  "user.manage": ["admin", "manager"],
  "attendance.correction_takeover": ["admin"],
  "suggestion.manage_any": ["admin"],
  "board.moderate": ["admin", "manager"],
};

export type G2ParityCase = {
  id: string;
  role: ParityRole;
  /** 활성 플랫폼 운영자인가(platform_admins.is_active). */
  operator: boolean;
  /** 그 회사 활성 멤버십 — "none" 이면 role 은 무시(멤버십 행 없음). */
  membership: "active" | "none";
  override: ParityOverride;
  key: ParityKey;
  expected: boolean;
};

function expectedFor(c: Omit<G2ParityCase, "id" | "expected">): boolean {
  if (c.membership === "none") return false;
  if (c.operator) return true;
  return TIER_DEFAULTS[c.key].includes(G2_PARITY_ROLE_TIER[c.role]);
}

function buildCases(): G2ParityCase[] {
  const cases: G2ParityCase[] = [];
  for (const role of G2_PARITY_ROLES)
    for (const operator of [true, false])
      for (const membership of ["active", "none"] as const)
        for (const override of G2_PARITY_OVERRIDES)
          for (const key of G2_PARITY_KEYS) {
            const base = { role, operator, membership, override, key };
            cases.push({
              id: `${role}|${operator ? "op" : "nop"}|${membership}|${override}|${key}`,
              ...base,
              expected: expectedFor(base),
            });
          }
  return cases;
}

/** 4 역할(단계 어드민 2 · 매니저 · 스태프) × 운영자 2 × 멤버십 2 × 부여/차단 4 × 키 4 = 256 칸. DB 쪽은 같은 `id` 로 결과를 내면 된다. */
export const G2_CAPABILITY_PARITY_CASES: readonly G2ParityCase[] = buildCases();
