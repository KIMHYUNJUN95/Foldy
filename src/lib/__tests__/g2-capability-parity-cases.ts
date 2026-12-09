// 0-G G2 — 권한 판정 대조표(TS `capabilityAllowed` ↔ DB `has_capability`). 같은 칸을 DB 에서 돌린 결과와 줄마다 비교한다.
// `expected` 는 레지스트리(src/config/capabilities.ts)를 읽지 않고 아래 규칙 · 역할 기본표를 손으로 적어 만든다 — 구현을 그대로
// 베끼면 대조가 되지 않는다. 규칙(17e §5 · G-D1 고침 · G-D8):
//   1) 그 회사 활성 멤버십 없음 → false (운영자여도. 비상 접근은 G3)
//   2) 활성 운영자(platform_admins.is_active) + 활성 멤버 → 모든 키 true (차단도 무시)
//   3) 차단 && 역할이 owner · senior_managing_director 가 아님 → false
//   4) 개인 부여 → true
//   5) 역할 기본
// `platform_bypass` 는 더 이상 아무도 통과시키지 않는다.

export const G2_PARITY_ROLES = ["owner", "senior_managing_director", "office_admin", "part_time_staff"] as const;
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

/** 역할 기본(손으로 적음, 2026-12-09 레지스트리 기준). 전무는 owner 와 같다. 제안함 전체 보기는 기본 역할 없음(G-D8 예외). */
const ROLE_DEFAULTS: Record<ParityKey, readonly ParityRole[]> = {
  "user.manage": ["owner", "senior_managing_director"],
  "attendance.correction_takeover": ["owner", "senior_managing_director"],
  "suggestion.manage_any": [],
  "board.moderate": ["owner", "senior_managing_director", "office_admin"],
};

const DENY_IMMUNE: readonly ParityRole[] = ["owner", "senior_managing_director"];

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
  const granted = c.override === "granted" || c.override === "granted_and_denied";
  const denied = c.override === "denied" || c.override === "granted_and_denied";
  if (denied && !DENY_IMMUNE.includes(c.role)) return false;
  if (granted) return true;
  return ROLE_DEFAULTS[c.key].includes(c.role);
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

/** 4 역할 × 운영자 2 × 멤버십 2 × 부여/차단 4 × 키 4 = 256 칸. DB 쪽은 같은 `id` 로 결과를 내면 된다. */
export const G2_CAPABILITY_PARITY_CASES: readonly G2ParityCase[] = buildCases();
