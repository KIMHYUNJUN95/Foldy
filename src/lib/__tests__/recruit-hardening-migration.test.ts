import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 채용 점검 수정(2026-12-03, 202612030101) — 마이그레이션 정적 확인 + 실제 역할로 표 권한 · 실시간 칸 · 회사 설정 제약.
 * 문서: docs/engineering/05-rls-permissions.md 「채용 점검 수정(2026-12-03)」 · docs/product/30-recruit-workflow.md
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/recruit-hardening-migration.test.ts
 */

const FILE = "202612030101_recruit_hardening.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const RECRUIT_TABLES = ["job_applications", "job_application_deletions", "recruit_sync_state"] as const;
const HIDDEN = ["raw_payload", "resume_source_url"] as const;
/** authenticated 가 읽을 수 있는 칸 — 실시간 신호 칸. 읽기 정책 식은 organization_id 만 본다. */
const SIGNAL_COLUMNS = ["id", "organization_id", "status", "updated_at"] as const;
const COLUMNS = [
  "id", "organization_id", "source", "external_id",
  "job_external_id", "job_title", "employment_type", "applied_position",
  "applicant_name", "age", "gender", "phone", "kakao_id", "address",
  "commute_time", "uniform_size", "nationality", "visa_type", "visa_period",
  "work_days", "days_per_week", "duration", "start_date",
  "has_industry_exp", "industry_tasks", "source_channel", "motivation",
  "resume_file_name", "resume_source_url", "resume_path",
  "status", "status_changed_at", "status_changed_by_user_id", "review_note",
  "applied_at", "imported_at", "raw_payload", "created_at", "updated_at",
] as const;

describe("채용 점검 수정 — 파일", () => {
  it("파일 전체가 한 거래(begin; … commit;)", () => {
    const body = CODE.trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
  });

  it("채용 표 3개 모두 anon · authenticated 회수", () => {
    const revoked = CODE.match(/revoke all on table([^;]*)from anon, authenticated;/)?.[1] ?? "";
    for (const t of RECRUIT_TABLES) expect(revoked, t).toContain(`public.${t}`);
  });

  it("authenticated 칸 select 는 실시간 신호 칸(+ 읽기 정책 식이 보는 organization_id)만", () => {
    const granted = CODE.match(/grant select \(([^)]*)\) on public\.job_applications to authenticated;/)?.[1] ?? "";
    const cols = granted.split(",").map((c) => c.trim()).filter(Boolean);
    expect(cols.sort()).toEqual([...SIGNAL_COLUMNS].sort());
    for (const c of COLUMNS) if (!(SIGNAL_COLUMNS as readonly string[]).includes(c)) expect(cols).not.toContain(c);
    expect(CODE).not.toMatch(/grant select on (table )?public\.job_applications to authenticated/);
  });

  it("validate 전 회사 설정 제약은 not valid(이미 켠 회사가 있어도 적용 실패 없음)", () => {
    expect(CODE).toMatch(/organization_settings_recruit_ingest_needs_project\s+check \([^;]*\) not valid;/);
  });

  it("메모 저장 함수는 service_role 만 실행", () => {
    expect(CODE).toMatch(/revoke all on function public\.recruit_save_review_note\(uuid, uuid, text, text\) from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant execute on function public\.recruit_save_review_note\(uuid, uuid, text, text\) to service_role;/);
  });

  it("문서에 남기는 운영자 SQL 은 자리표시만(실제 조직 id · 프로젝트 없음)", () => {
    expect(SQL).toContain("'<ORG_ID>'");
    expect(SQL).toContain("'<FIREBASE_PROJECT_ID>'");
    expect(SQL).not.toMatch(/haru-recruit|stayari/);
    expect(SQL).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 실제 역할로 — PGlite
// ─────────────────────────────────────────────────────────────────────────────

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";
const ORG2 = "00000000-0000-4000-8000-00000000000b";
const MEMBER = "00000000-0000-4000-8000-000000000001";

/** 적용 전 운영과 같은 모양 — 표 단위 grant all(anon · authenticated 에 TRUNCATE 포함) + 읽기 정책 + publication. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema public, auth to anon, authenticated, service_role;

  create table public.organizations (id uuid primary key);
  insert into public.organizations values ('${ORG}'), ('${ORG2}');
  create table public.organization_settings (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    recruit_ingest_enabled boolean not null default false,
    updated_at timestamptz not null default now()
  );
  insert into public.organization_settings (organization_id) values ('${ORG}'), ('${ORG2}');

  create table public.job_applications (
    ${COLUMNS.map((c) =>
      c === "id" ? "id uuid primary key default gen_random_uuid()"
      : c === "organization_id" ? "organization_id uuid not null"
      : c === "raw_payload" ? "raw_payload jsonb not null default '{}'::jsonb"
      : `${c} text`,
    ).join(",\n    ")}
  );
  create table public.job_application_deletions (organization_id uuid not null, source text not null, external_id text not null,
    primary key (organization_id, source, external_id));
  create table public.recruit_sync_state (id boolean primary key default true, last_run_at timestamptz);
  ${RECRUIT_TABLES.map((t) => `alter table public.${t} enable row level security;`).join("\n  ")}
  -- 읽기 정책 대신 「멤버면 읽기」로 단순화(capability 함수는 이 검사와 무관).
  create policy "job applications: capability can read" on public.job_applications
    for select to authenticated using (organization_id = '${ORG}'::uuid and auth.uid() = '${MEMBER}'::uuid);
  insert into public.job_applications (organization_id, applicant_name, raw_payload, resume_source_url)
    values ('${ORG}', 'A', '{"x":1}', 'https://example.invalid/a.pdf');

  create publication supabase_realtime;
  alter publication supabase_realtime add table public.job_applications;

  grant all on all tables in schema public to anon, authenticated, service_role;
`;

async function asRole<T>(db: Db, role: "anon" | "authenticated" | "service_role", uid: string | null, run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
  await db.exec(`set role ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
}

async function errorOf(run: () => Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { code: e.code ?? "unknown", message: e.message ?? "" };
  }
}

describe("채용 점검 수정 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[recruit-hardening-migration] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("채용 점검 수정 — PGlite(실제 역할)", () => {
  let db: Db;
  let truncateBefore: { code: string; message: string } | null = { code: "unset", message: "" };

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    // 적용 전 빈틈 재현 — authenticated 가 채용 표를 TRUNCATE 할 수 있었다(거래 안에서 되돌림).
    truncateBefore = await asRole(db, "authenticated", MEMBER, async () => {
      await db.exec("begin");
      try {
        return await errorOf(() => db.query("truncate public.recruit_sync_state"));
      } finally {
        await db.exec("rollback");
      }
    });
    // 이미 받기를 켠 회사(프로젝트 id 칸 없음) — 제약이 not valid 라 마이그레이션은 그래도 적용돼야 한다.
    await db.query("update public.organization_settings set recruit_ingest_enabled = true where organization_id = $1", [ORG2]);
    await db.exec(SQL);
    await db.exec(SQL); // 두 번 돌려도 같은 결과(멱등).
  });

  it("적용 전에는 authenticated 가 TRUNCATE 할 수 있었다(재현)", () => {
    expect(truncateBefore).toBeNull();
  });

  it("anon · authenticated 는 채용 표 3개에 쓰기 · TRUNCATE 불가", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const t of RECRUIT_TABLES) {
        const truncated = await asRole(db, role, MEMBER, () => errorOf(() => db.query(`truncate public.${t}`)));
        expect(truncated?.code, `${role} truncate ${t}`).toBe("42501");
        const deleted = await asRole(db, role, MEMBER, () => errorOf(() => db.query(`delete from public.${t}`)));
        expect(deleted?.code, `${role} delete ${t}`).toBe("42501");
      }
    }
  });

  it("authenticated 는 신호 칸만 정책대로 읽고, 이름 · 메모 · 원문 · 원본 주소는 못 읽는다", async () => {
    for (const c of [...HIDDEN, "applicant_name", "phone", "review_note"]) {
      const err = await asRole(db, "authenticated", MEMBER, () => errorOf(() => db.query(`select ${c} from public.job_applications`)));
      expect(err?.code, c).toBe("42501");
    }
    const rows = await asRole(db, "authenticated", MEMBER, () =>
      db.query<{ status: string | null }>("select id, organization_id, status, updated_at from public.job_applications"),
    );
    expect(rows.rows).toHaveLength(1);
    const stranger = await asRole(db, "authenticated", "00000000-0000-4000-8000-0000000000ff", () =>
      db.query("select id from public.job_applications"),
    );
    expect(stranger.rows).toHaveLength(0);
    const anon = await asRole(db, "anon", null, () => errorOf(() => db.query("select id from public.job_applications")));
    expect(anon?.code).toBe("42501");
  });

  it("deletions · sync_state 는 authenticated 읽기도 없음", async () => {
    for (const t of ["job_application_deletions", "recruit_sync_state"]) {
      const err = await asRole(db, "authenticated", MEMBER, () => errorOf(() => db.query(`select * from public.${t}`)));
      expect(err?.code, t).toBe("42501");
    }
  });

  it("service_role 은 그대로 모두 읽고 쓴다", async () => {
    const rows = await asRole(db, "service_role", null, () =>
      db.query<{ raw_payload: unknown }>("select raw_payload, resume_source_url from public.job_applications"),
    );
    expect(rows.rows).toHaveLength(1);
    await asRole(db, "service_role", null, () => db.query("update public.recruit_sync_state set last_run_at = now()"));
  });

  it("실시간 publication 은 id · organization_id · status · updated_at 만", async () => {
    const { rows } = await db.query<{ attnames: string[] }>(
      "select attnames::text[] as attnames from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'job_applications'",
    );
    expect(rows).toHaveLength(1);
    expect([...rows[0].attnames].sort()).toEqual(["id", "organization_id", "status", "updated_at"]);
  });

  it("이미 켠 회사가 있어도 적용됨(not valid) — 운영자 SQL 전 validate 는 실패, 채운 뒤엔 통과", async () => {
    const early = await errorOf(() =>
      db.query("alter table public.organization_settings validate constraint organization_settings_recruit_ingest_needs_project"),
    );
    expect(early?.code).toBe("23514");
    await db.query("update public.organization_settings set recruit_ingest_enabled = false where organization_id = $1", [ORG2]);
    await db.query("alter table public.organization_settings validate constraint organization_settings_recruit_ingest_needs_project");
  });

  it("회사 설정: 받기 켬은 프로젝트 id 필수 · 형식 검사", async () => {
    const noProject = await errorOf(() =>
      db.query("update public.organization_settings set recruit_ingest_enabled = true where organization_id = $1", [ORG2]),
    );
    expect(noProject?.code).toBe("23514");
    const badProject = await errorOf(() =>
      db.query("update public.organization_settings set recruit_firestore_project_id = 'Bad_Project' where organization_id = $1", [ORG2]),
    );
    expect(badProject?.code).toBe("23514");
    const badUrl = await errorOf(() =>
      db.query("update public.organization_settings set recruit_site_url = 'http://plain.example' where organization_id = $1", [ORG2]),
    );
    expect(badUrl?.code).toBe("23514");
    await db.query(
      "update public.organization_settings set recruit_ingest_enabled = true, recruit_firestore_project_id = 'example-proj', recruit_site_url = 'https://recruit.example/jobs' where organization_id = $1",
      [ORG],
    );
  });

  it("메모 저장 함수: 본 메모 그대로일 때만 · 다른 회사 not_found · authenticated 실행 불가", async () => {
    const { rows: ids } = await db.query<{ id: string }>("select id from public.job_applications where organization_id = $1 limit 1", [ORG]);
    const id = ids[0].id;
    const call = (org: string, note: string | null, expected: string | null) =>
      asRole(db, "service_role", null, () =>
        db.query<{ r: string }>("select public.recruit_save_review_note($1, $2, $3, $4) as r", [org, id, note, expected]),
      ).then((res) => res.rows[0].r);
    expect(await call(ORG, "첫 메모", null)).toBe("ok");
    expect(await call(ORG, "덮기", "옛 메모")).toBe("stale");
    expect(await call(ORG, "x".repeat(2000), "첫 메모")).toBe("ok");
    expect(await call(ORG, null, "x".repeat(2000))).toBe("ok");
    expect(await call(ORG2, "남의 회사", null)).toBe("not_found");
    const denied = await asRole(db, "authenticated", MEMBER, () =>
      errorOf(() => db.query("select public.recruit_save_review_note($1, $2, 'x', null)", [ORG, id])),
    );
    expect(denied?.code).toBe("42501");
  });

  it("앱의 원문 크기 재기(jsonbTextBytes)가 DB 의 octet_length(raw_payload::text)와 같다", async () => {
    const { jsonbTextBytes } = await import("@/lib/recruit/payload");
    const samples: unknown[] = [
      { a: 1, b: [1, 2, 3], c: { d: "한글 텍스트", e: null, f: true } },
      { list: Array.from({ length: 50 }, (_, i) => i), nested: [[], {}, [{}]], q: 'say "hi"\n\t\\' },
      { "키": "値", emoji: "😀", num: 1.5, neg: -0.25, big: 123456789 },
      [1, "two", { three: 3 }],
    ];
    for (const sample of samples) {
      const { rows } = await db.query<{ n: number }>("select octet_length(($1::jsonb)::text) as n", [JSON.stringify(sample)]);
      expect(jsonbTextBytes(sample), JSON.stringify(sample)).toBe(Number(rows[0].n));
    }
  });

  it("NUL · 짝 없는 서러게이트가 든 문서 — 그대로는 DB 가 거부, 다듬은 값은 들어간다", async () => {
    const { normalizeApplication } = await import("@/lib/recruit/payload");
    const document = { name: "김\u0000하루", memo: "깨진 \ud83d 글자", "키\u0000": ["a\udc00b"] };
    const rawErr = await errorOf(() => db.query("select ($1::jsonb)::text", [JSON.stringify(document)]));
    expect(rawErr).toBeTruthy();
    const normalized = normalizeApplication({ source: "applications", externalId: "doc-1", document });
    expect(normalized).not.toBeNull();
    await db.query(
      "insert into public.job_applications (organization_id, applicant_name, raw_payload) values ($1, $2, $3::jsonb)",
      [ORG, normalized!.applicantName, JSON.stringify(normalized!.rawPayload)],
    );
  });

  it("원문 64KB 넘으면 거부", async () => {
    const big = JSON.stringify({ x: "a".repeat(70_000) });
    const err = await errorOf(() =>
      db.query("insert into public.job_applications (organization_id, raw_payload) values ($1, $2::jsonb)", [ORG, big]),
    );
    expect(err?.code).toBe("23514");
  });
});
