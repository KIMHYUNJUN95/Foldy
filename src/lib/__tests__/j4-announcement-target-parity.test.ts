import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { organizationRoles } from "@/config/roles";
import {
  announcementTargetFromRoles,
  isAnnouncementTarget,
  type AnnouncementTarget,
} from "@/lib/announcement-target";
import { resolveEmploymentType, type EmploymentHistoryRow } from "@/lib/employment-type";

/**
 * 0-J J4 리뷰 L7 — 공지 대상 판정 SQL ↔ TS 같은 답. 마이그레이션 글자 그대로의 함수(`member_employment_type` ·
 * `is_announcement_target` · 옛 역할 → 새 칸 두 함수)를 PGlite 에 올리고, 같은 멤버 · 같은 대상을 TS 함수(`isAnnouncementTarget` +
 * `resolveEmploymentType` · `announcementTargetFromRoles`)와 맞춘다. 빈 칸 · 이력 없음 · 이력이 역할을 덮음 · 팀 · 「전체」 · 활성 아님.
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 돈다(없으면 건너뛰고 경고 줄을 남긴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/j4-announcement-target-parity.test.ts
 */

const MIGRATIONS = join(process.cwd(), "supabase/migrations");
const J4 = readFileSync(join(MIGRATIONS, "202612170101_j4_rls_capabilities.sql"), "utf8");
const J2 = readFileSync(join(MIGRATIONS, "202612130101_j2_tier_backfill.sql"), "utf8");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

/** 마이그레이션에서 함수 하나를 글자 그대로 꺼낸다(`create or replace function public.<name>(` … `$function$;`). */
function functionDefinition(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + "$function$".length);
  expect(end, name).toBeGreaterThan(start);
  return sql.slice(start, end + "$function$;".length);
}

describe("J4 대상 판정 — 마이그레이션에서 꺼낼 함수", () => {
  it("네 함수 · 단계 기본값 함수가 모두 있다", () => {
    for (const name of [
      "member_employment_type",
      "is_announcement_target",
      "announcement_target_tiers_from_roles",
      "announcement_target_employment_from_roles",
    ]) {
      expect(functionDefinition(J4, name)).toContain("$function$");
    }
    expect(functionDefinition(J2, "default_tier_for_role")).toContain("$function$");
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-0000000000aa";
const TEAM_A = "00000000-0000-4000-8000-0000000000a1";
const TEAM_B = "00000000-0000-4000-8000-0000000000a2";
const TZ = "Asia/Tokyo";

type Member = {
  id: string;
  role: (typeof organizationRoles)[number];
  tier: "admin" | "manager" | "staff";
  teamId: string | null;
  status: "active" | "suspended";
  /** 오늘 기준 일 수(음수 = 과거) — 이력 줄. */
  history: { type: "hourly" | "salaried"; fromDays: number; toDays: number | null }[];
};

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MEMBERS: Member[] = [
  { id: uid(1), role: "owner", tier: "admin", teamId: null, status: "active", history: [] },
  { id: uid(2), role: "cs_staff", tier: "manager", teamId: TEAM_A, status: "active", history: [] },
  // 이력 없음 → 역할 기본값(아르바이트 = 시급, 그 밖 = 월급)
  { id: uid(3), role: "part_time_staff", tier: "staff", teamId: TEAM_A, status: "active", history: [] },
  { id: uid(4), role: "staff", tier: "staff", teamId: TEAM_B, status: "active", history: [] },
  // 이력이 역할을 덮는다
  { id: uid(5), role: "part_time_staff", tier: "staff", teamId: TEAM_B, status: "active", history: [{ type: "salaried", fromDays: -30, toDays: null }] },
  { id: uid(6), role: "staff", tier: "staff", teamId: null, status: "active", history: [{ type: "hourly", fromDays: -10, toDays: 0 }] },
  // 끝난 줄 · 앞으로 시작할 줄만 → 오늘은 역할 기본값
  { id: uid(7), role: "staff", tier: "staff", teamId: TEAM_A, status: "active", history: [{ type: "hourly", fromDays: -40, toDays: -1 }, { type: "hourly", fromDays: 1, toDays: null }] },
  // 겹치는 줄 — 가장 늦게 시작한 줄
  { id: uid(8), role: "field_manager", tier: "manager", teamId: TEAM_B, status: "active", history: [{ type: "salaried", fromDays: -60, toDays: null }, { type: "hourly", fromDays: -5, toDays: null }] },
  // 단계가 역할 기본과 다름(단계 칸을 본다)
  { id: uid(9), role: "part_time_staff", tier: "manager", teamId: null, status: "active", history: [] },
  // 활성 아님 → 언제나 대상 아님
  { id: uid(10), role: "staff", tier: "staff", teamId: TEAM_A, status: "suspended", history: [] },
];

function targets(): AnnouncementTarget[] {
  const tiersSets: ("admin" | "manager" | "staff")[][] = [[], ["admin"], ["staff"], ["manager", "staff"], ["admin", "manager", "staff"]];
  const typeSets: ("hourly" | "salaried")[][] = [[], ["hourly"], ["salaried"], ["hourly", "salaried"]];
  const teamSets: string[][] = [[], [TEAM_A], [TEAM_A, TEAM_B]];
  const out: AnnouncementTarget[] = [{ scope: "everyone", tiers: [], employmentTypes: [], teamIds: [] }];
  // 「전체」인데 칸이 채워져 있어도 전체(옛 행 · 잘못 저장된 행)
  out.push({ scope: "everyone", tiers: ["admin"], employmentTypes: ["hourly"], teamIds: [TEAM_A] });
  for (const tiers of tiersSets) {
    for (const employmentTypes of typeSets) {
      for (const teamIds of teamSets) out.push({ scope: "roles", tiers, employmentTypes, teamIds });
    }
  }
  return out;
}

describe("J4 대상 판정 SQL ↔ TS — PGlite", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[j4-announcement-target-parity] FOLDY_PGLITE_DIR 가 없어 SQL ↔ TS 비교를 건너뜁니다 — 파일 머리 주석의 설치 방법을 보세요.\n");
  });

  describe.skipIf(!PGLITE_DIR)("실제 SQL 로", () => {
    let db: Db;
    let today: string;

    beforeAll(async () => {
      const mod = await import(pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href);
      db = new mod.PGlite() as Db;
      const roles = organizationRoles.map((role) => `'${role}'`).join(", ");
      await db.exec(`
        create schema if not exists auth;
        create or replace function auth.uid() returns uuid language sql stable as
          $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
        create type public.organization_role as enum (${roles});
        create type public.org_tier as enum ('admin', 'manager', 'staff');
        create type public.membership_status as enum ('invited', 'active', 'suspended', 'removed');
        create type public.announcement_target_scope as enum ('everyone', 'roles');
        create table public.organizations (id uuid primary key, timezone text not null);
        create table public.memberships (
          organization_id uuid not null, user_id uuid not null, role public.organization_role not null,
          tier public.org_tier not null, team_id uuid, status public.membership_status not null,
          primary key (organization_id, user_id)
        );
        create table public.employment_type_history (
          id bigserial primary key, organization_id uuid not null, user_id uuid not null,
          employment_type text not null check (employment_type in ('hourly', 'salaried')),
          effective_from date not null, effective_to date
        );
        ${functionDefinition(J2, "default_tier_for_role")}
        ${functionDefinition(J4, "announcement_target_tiers_from_roles")}
        ${functionDefinition(J4, "announcement_target_employment_from_roles")}
        ${functionDefinition(J4, "member_employment_type")}
        ${functionDefinition(J4, "is_announcement_target")}
      `);
      await db.query("insert into public.organizations values ($1, $2)", [ORG, TZ]);
      const { rows } = await db.query<{ today: string }>(`select ((now() at time zone '${TZ}')::date)::text as today`);
      today = rows[0].today;
      for (const m of MEMBERS) {
        await db.query("insert into public.memberships values ($1, $2, $3, $4, $5, $6)", [ORG, m.id, m.role, m.tier, m.teamId, m.status]);
        for (const h of m.history) {
          await db.query(
            `insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, effective_to)
             values ($1, $2, $3, $4::date + $5::int, case when $6::int is null then null else $4::date + $6::int end)`,
            [ORG, m.id, h.type, today, h.fromDays, h.toDays],
          );
        }
      }
    });

    /** 배열은 글자 꼴(`{a,b}`)로 넘긴다 — PGlite 는 빈 JS 배열을 빈 글자로 보낸다. */
    const pgArray = (values: readonly string[]) => `{${values.join(",")}}`;

    function addDays(date: string, days: number): string {
      const d = new Date(`${date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    }

    function tsEmployment(m: Member): "hourly" | "salaried" {
      const rows: EmploymentHistoryRow[] = m.history.map((h) => ({
        employment_type: h.type,
        effective_from: addDays(today, h.fromDays),
        effective_to: h.toDays === null ? null : addDays(today, h.toDays),
      }));
      return resolveEmploymentType(rows, m.role, today);
    }

    it("고용 형태 — member_employment_type 이 resolveEmploymentType 과 같다", async () => {
      for (const m of MEMBERS) {
        const { rows } = await db.query<{ t: string }>("select public.member_employment_type($1, $2, $3::date) as t", [ORG, m.id, today]);
        expect(rows[0].t, m.id).toBe(tsEmployment(m));
      }
    });

    it("대상 판정 — 멤버 10명 × 대상 62개가 모두 같다", async () => {
      const all = targets();
      let compared = 0;
      let matched = 0;
      for (const m of MEMBERS) {
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [m.id]);
        const tsMember = m.status === "active"
          ? { userId: m.id, tier: m.tier, employmentType: tsEmployment(m), teamId: m.teamId }
          : null;
        for (const t of all) {
          const { rows } = await db.query<{ ok: boolean }>(
            `select public.is_announcement_target($1, $2::public.announcement_target_scope, $3::public.org_tier[], $4::text[], $5::uuid[]) as ok`,
            [ORG, t.scope, pgArray(t.tiers), pgArray(t.employmentTypes), pgArray(t.teamIds)],
          );
          expect(rows[0].ok, `${m.id} ${JSON.stringify(t)}`).toBe(isAnnouncementTarget(t, tsMember));
          compared += 1;
          if (rows[0].ok) matched += 1;
        }
      }
      expect(compared).toBe(MEMBERS.length * all.length);
      // 한쪽 답만 나오는 표가 아니다(대상 · 대상 아님이 둘 다 충분히 섞여 있다).
      expect(matched).toBeGreaterThan(50);
      expect(compared - matched).toBeGreaterThan(50);
    });

    it("구성원이 아니면(로그인 없음 포함) 「전체」도 대상 아님", async () => {
      for (const sub of ["", uid(999)]) {
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub]);
        const { rows } = await db.query<{ ok: boolean }>(
          "select public.is_announcement_target($1, 'everyone', '{}', '{}', '{}') as ok",
          [ORG],
        );
        expect(rows[0].ok).toBe(false);
      }
    });

    it("옛 역할 → 새 칸 — 역할 조합 128가지 모두 announcementTargetFromRoles 와 같다", async () => {
      for (let mask = 0; mask < 1 << organizationRoles.length; mask += 1) {
        const roles = organizationRoles.filter((_, i) => (mask & (1 << i)) !== 0);
        const { rows } = await db.query<{ tiers: string[]; types: string[] }>(
          `select public.announcement_target_tiers_from_roles($1::public.organization_role[])::text[] as tiers,
                  public.announcement_target_employment_from_roles($1::public.organization_role[]) as types`,
          [pgArray(roles)],
        );
        const ts = announcementTargetFromRoles(roles);
        expect({ tiers: rows[0].tiers, types: rows[0].types }, roles.join()).toEqual({ tiers: ts.tiers, types: ts.employmentTypes });
      }
    });
  });
});
