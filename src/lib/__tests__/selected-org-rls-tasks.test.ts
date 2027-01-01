import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * PMS 0-F 안 C 2차 — 할 일 · 제안함 표에 「선택한 회사」 RESTRICTIVE 정책(마이그레이션 202702020101).
 * 문서: docs/engineering/17-multi-tenant-foundation.md §3-4.
 *
 * (a) 마이그레이션 모양 — 회사 칸이 있는 표 8개는 1차와 같은 조건, 회사 칸이 없는 자식 표 2개는 부모(tasks)로.
 * (b) 이 표들을 사용자 클라이언트로 읽는 파일은 머리말 붙은 `getSessionSupabaseClient(session)` 만 쓴다.
 * (c) 실제 Postgres(PGlite)로 — 두 회사 소속자가 A 선택 · B 선택 · 머리말 없음일 때 보이는 줄.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/selected-org-rls-tasks.test.ts
 */

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, "supabase/migrations");
/** 머리말 읽기(selected_organization_header_raw)를 만든 곳. */
const HELPER_FILE = "202612080201_selected_org_helper.sql";
/** 지금의 selected_organization_ids() · platform_access_organization_ids() 본문(0-G G3 — 비상 접근 회사 포함). */
const CURRENT_HELPER_FILE = "202612100101_g3_platform_access_grants.sql";
/** 이 표들의 지금 SELECT 정책 18개(0-G G3 — 비상 접근 갈래 · 프로젝트 참여 갈래). */
const CURRENT_POLICY_FILE = "202612100103_g3_remove_select_policies.sql";
const FILE = "202702020101_selected_org_tasks_suggestions.sql";
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const readRaw = (file: string) => readFileSync(join(MIGRATIONS_DIR, file), "utf8");
const readSql = (file: string) => (existsSync(join(MIGRATIONS_DIR, file)) ? readRaw(file).replace(/--.*$/gm, "") : "");

/** 회사 칸(organization_id not null)이 있는 표. */
const ORG_TABLES = [
  "tasks",
  "task_occurrence_order",
  "task_occurrence_state",
  "task_report_schedules",
  "staff_suggestions",
  "staff_suggestion_comments",
  "staff_suggestion_events",
  "staff_suggestion_references",
] as const;

/** 회사 칸이 없는 자식 표 — 부모 tasks 의 회사로 판정. */
const CHILD_TABLES = ["task_participants", "task_updates"] as const;

const ALL_TABLES = [...ORG_TABLES, ...CHILD_TABLES];

const ORG_COND = "(organization_id = any ((select public.selected_organization_ids())::uuid[]))";
const childCond = (table: string) =>
  `(exists (select 1 from public.tasks t where t.id = ${table}.task_id and t.organization_id = any ((select public.selected_organization_ids())::uuid[])))`;

describe("selected-org RLS 2차 (a) 마이그레이션 모양", () => {
  const sql = readSql(FILE);

  it("회사 칸이 있는 표 8개 — RESTRICTIVE · for all · to authenticated · using = with check(InitPlan 감싸기)", () => {
    for (const table of ORG_TABLES) {
      const expected =
        `create policy "org selected: ${table}" on public.${table}\n` +
        `  as restrictive\n` +
        `  for all\n` +
        `  to authenticated\n` +
        `  using ${ORG_COND}\n` +
        `  with check ${ORG_COND};`;
      expect(sql, table).toContain(expected);
    }
  });

  it("회사 칸이 없는 자식 표 2개 — 부모 tasks 의 회사로 같은 조건", () => {
    for (const table of CHILD_TABLES) {
      const expected =
        `create policy "org selected: ${table}" on public.${table}\n` +
        `  as restrictive\n` +
        `  for all\n` +
        `  to authenticated\n` +
        `  using ${childCond(table)}\n` +
        `  with check ${childCond(table)};`;
      expect(sql, table).toContain(expected);
    }
  });

  it("정책은 이 10개뿐 · 기존 정책을 지우거나 바꾸지 않는다 · 새 함수 없음", () => {
    const created = [...sql.matchAll(/create policy "([^"]+)" on public\.(\w+)/g)].map((m) => `${m[1]}|${m[2]}`);
    expect(created.sort()).toEqual(ALL_TABLES.map((t) => `org selected: ${t}|${t}`).sort());
    const dropped = [...sql.matchAll(/drop policy if exists "([^"]+)" on public\.(\w+)/g)].map((m) => `${m[1]}|${m[2]}`);
    expect(dropped.sort()).toEqual(created.sort());
    expect(sql).not.toMatch(/as permissive/);
    expect(sql).not.toMatch(/create (or replace )?function/i);
    expect(sql).not.toMatch(/\b(grant|revoke|alter table|security definer)\b/i);
    // 플랫폼 운영자 예외 갈래는 0-G G2(202612090101)에서 없앴다 — 다시 넣지 않는다.
    expect(sql).not.toMatch(/is_platform_admin/);
  });

  it("머리말 주석에 되돌리기 SQL 과 읽기 전용 확인 SQL 이 있다", () => {
    const raw = existsSync(join(MIGRATIONS_DIR, FILE)) ? readRaw(FILE) : "";
    for (const table of ALL_TABLES) {
      expect(raw, table).toContain(`--   drop policy if exists "org selected: ${table}" on public.${table};`);
    }
    expect(raw).toMatch(/-- 확인\(읽기만\)/);
    expect(raw).toMatch(/from pg_policies/);
  });

  it("뒤 마이그레이션이 이 표들에 사용자 역할 쓰기 권한을 주지 않는다(주면 with check 가 실제 경계가 된다 — 같이 검토)", () => {
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f > FILE)
      .sort();
    for (const file of later) {
      for (const stmt of readSql(file).split(";")) {
        if (!/\bgrant\b[^;]*\b(insert|update|delete|all)\b/i.test(stmt)) continue;
        if (!/\bto\b[^;]*\b(authenticated|anon|public)\b/i.test(stmt)) continue;
        for (const table of ALL_TABLES) {
          expect(stmt, `${file}: ${table}`).not.toMatch(new RegExp(`public\\.${table}\\b`, "i"));
        }
      }
    }
  });
});

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * 세션이 손에 없는 곳은 회사 id 를 직접 실어도 된다(getSessionSupabaseClient 가 하는 일) — 단, 값이 이름(변수 · 속성 · 호출)일 때만.
 * `organizationId: null` · `undefined` · 빈 객체는 머리말을 싣지 않으므로 받지 않는다.
 */
const HEADER_CLIENT_CALL =
  /getSupabaseServerClient\(\{ organizationId(?:: (?!null\b|undefined\b)[A-Za-z_$][\w$.]*(?:\([\w$., ]*\))?)? \}\)/;

describe("selected-org RLS 2차 (b) 사용자 클라이언트는 머리말 붙은 것만", () => {
  /** 이 표를 읽지 않는 줄에만 붙이는 표시(1차 가드와 같은 문구). */
  const MARK = "selected-org: 1차 표를 읽지 않는 도우미";
  const fromTable = new RegExp(`\\.from\\(\\s*["'\`](${ALL_TABLES.join("|")})["'\`]`);
  const readers = listSourceFiles(join(ROOT, "src"))
    .map((full) => ({ rel: full.slice(ROOT.length + 1), text: readFileSync(full, "utf8") }))
    .filter(({ text }) => fromTable.test(text));

  it("머리말을 싣는 꼴만 예외로 받는다 — null · undefined · 빈 값은 안 된다", () => {
    for (const ok of [
      "await getSupabaseServerClient({ organizationId: selected });",
      "await getSupabaseServerClient({ organizationId });",
      "await getSupabaseServerClient({ organizationId: sessionOrganizationId(session) });",
    ]) {
      expect(HEADER_CLIENT_CALL.test(ok), ok).toBe(true);
    }
    for (const bad of [
      "await getSupabaseServerClient();",
      "await getSupabaseServerClient({});",
      "await getSupabaseServerClient({ organizationId: null });",
      "await getSupabaseServerClient({ organizationId: undefined });",
      "await getSupabaseServerClient({ organizationId: nullish ?? null });",
      'await getSupabaseServerClient({ organizationId: "" });',
    ]) {
      expect(HEADER_CLIENT_CALL.test(bad), bad).toBe(false);
    }
  });

  it("이 표를 .from() 으로 읽는 파일에는 머리말 없는 getSupabaseServerClient() 가 표시 없이 남지 않는다", () => {
    const offenders: string[] = [];
    for (const { rel, text } of readers) {
      const lines = text.split("\n");
      lines.forEach((line, i) => {
        if (!line.includes("getSupabaseServerClient(")) return;
        if (HEADER_CLIENT_CALL.test(line)) return;
        if (line.includes(MARK) || (lines[i - 1] ?? "").includes(MARK)) return;
        offenders.push(`${rel}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("표시가 붙은 머리말 없는 클라이언트는 그 함수 안에서 이 표를 읽지 않는다", () => {
    const offenders: string[] = [];
    for (const { rel, text } of readers) {
      if (!text.includes(MARK)) continue;
      const lines = text.split("\n");
      lines.forEach((line, i) => {
        if (!line.includes(MARK)) return;
        // 표시부터 다음 클라이언트를 만드는 줄(또는 파일 맨 바깥 선언)까지 — 그 클라이언트가 읽는 범위.
        for (let j = i + 2; j < lines.length; j += 1) {
          if (/get(Session)?Supabase(Server|Service)?Client\(/.test(lines[j]) || /^(export )?(async )?function /.test(lines[j])) break;
          if (fromTable.test(lines[j])) offenders.push(`${rel}:${j + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  /**
   * 한계: 이 가드는 **클라이언트를 인자로 받는** 파일까지 따라가지 못한다(어떤 클라이언트가 넘어오는지는 호출부가 정한다).
   * 그래서 그런 파일은 목록으로 묶어 둔다 — 새 파일이 생기면 여기서 실패하고, 호출부가 서비스 롤이나 머리말 붙은 사용자
   * 클라이언트(`getSessionSupabaseClient`)를 넘기는지 사람이 확인한 뒤 목록에 더한다. 2026-12-24 확인:
   *  · task-link-server.ts — admin/messages/page.tsx · guest-message-tasks.ts 는 서비스 롤, inbox-server.ts 를 거치는 사용자
   *    클라이언트(admin/layout.tsx · nav-badges.ts · guest-messages.ts · yura-server.ts)는 모두 getSessionSupabaseClient.
   *  · task-reminders.ts — api/tasks/reminders/route.ts 서비스 롤(크론).
   *  · task-images.ts — 할 일 서버 액션들 · task-create.ts 서비스 롤.
   *  · request-image-access.ts(2027-01-02) — 사진 판정 공용 함수. api/request-images route 는 getSessionSupabaseClient,
   *    app-api/requests.ts 는 createAppUserClient(서버가 정한 회사 머리말). 읽기에 회사 조건도 직접 건다.
   */
  it("클라이언트를 인자로 받아 이 표를 읽는 파일은 확인한 목록 그대로다", () => {
    const makesClient = /getSupabase(Server|Service)Client\(|getSessionSupabaseClient\(/;
    const passedIn = readers.filter(({ text }) => !makesClient.test(text)).map(({ rel }) => rel);
    expect(passedIn.sort()).toEqual([
      "src/lib/guest-messages/task-link-server.ts",
      "src/lib/notifications/task-reminders.ts",
      "src/lib/request-image-access.ts",
      "src/lib/task-images.ts",
    ]);
  });

  it("그 파일들을 가져다 쓰는 곳에 머리말 없는 사용자 클라이언트가 없다(한 단계 · inbox-server 를 거치는 곳 포함)", () => {
    const modules = ["guest-messages/task-link-server", "notifications/task-reminders", "task-images", "guest-messages/inbox-server", "request-image-access"];
    const importsOne = new RegExp(`from "@/lib/(${modules.join("|")})"`);
    /** 그 모듈에서 상수만 가져오고 사용자 클라이언트는 다른 표에만 쓰는 곳 — 손으로 확인. */
    // 2027-01-02: `src/actions/request-delete.ts` 가 여기 있었다(REQUEST_IMAGE_BUCKET 만 가져옴). 본체가 `src/lib/request-delete-ops.ts` 로
    // 옮겨 가 클라이언트를 인자로 받으니 이제 해당 없음 — 지금은 빈 목록이다.
    const CONSTANT_ONLY = new Set<string>();
    const offenders: string[] = [];
    for (const full of listSourceFiles(join(ROOT, "src"))) {
      const rel = full.slice(ROOT.length + 1);
      const text = readFileSync(full, "utf8");
      if (!importsOne.test(text) || CONSTANT_ONLY.has(rel)) continue;
      text.split("\n").forEach((line, i) => {
        if (line.includes("getSupabaseServerClient(") && !HEADER_CLIENT_CALL.test(line)) offenders.push(`${rel}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

/** 마이그레이션에서 함수 하나의 `create or replace function … $function$;` 를 그대로 꺼낸다(본문을 손으로 옮기지 않는다). */
function functionSql(file: string, name: string): string {
  const raw = readRaw(file);
  const match = raw.match(new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?\\$function\\$;`));
  if (!match) throw new Error(`${file}: public.${name}() 를 찾지 못했다`);
  return match[0];
}

/** 이 10개 표의 지금 SELECT 정책(drop + create)을 마이그레이션에서 그대로 꺼낸다. */
function currentPolicySql(): string[] {
  const raw = readRaw(CURRENT_POLICY_FILE);
  const re = new RegExp(
    `drop policy if exists "[^"]+" on public\\.(${ALL_TABLES.join("|")});\\ncreate policy "[^"]+" on public\\.\\1\\n[^;]+;`,
    "g",
  );
  return raw.match(re) ?? [];
}

describe("selected-org RLS 2차 (c-0) 시험이 싣는 도우미 · 정책이 지금 것인가", () => {
  const FUNCTIONS = [
    "selected_organization_ids",
    "selected_organization_header_raw",
    "platform_access_organization_ids",
    "is_task_participant",
    "is_project_participant",
    "can_view_staff_suggestion",
  ];

  it("도우미 본문을 꺼낸 파일보다 뒤에서 그 함수를 다시 정의하지 않는다(정의가 바뀌면 이 시험이 싣는 파일도 바꾼다)", () => {
    const latest: Record<string, string> = {};
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readSql(file);
      for (const name of FUNCTIONS) {
        if (new RegExp(`create (or replace )?function public\\.${name}\\(`).test(sql)) latest[name] = file;
      }
    }
    expect(latest.selected_organization_ids).toBe(CURRENT_HELPER_FILE);
    expect(latest.platform_access_organization_ids).toBe(CURRENT_HELPER_FILE);
    expect(latest.selected_organization_header_raw).toBe(HELPER_FILE);
    // 아래 셋은 본문을 SCHEMA 에 옮겨 적었다 — 처음 만든 뒤 바뀌지 않았어야 한다.
    expect(latest.is_task_participant).toBe("202606100003_todo_tasks.sql");
    expect(latest.is_project_participant).toBe("202606150002_projects.sql");
    expect(latest.can_view_staff_suggestion).toBe("202606160001_staff_suggestions.sql");
  });

  it("지금 SELECT 정책 18개를 꺼낸다 · 그 뒤 마이그레이션은(이 파일 말고) 이 표들의 정책을 건드리지 않는다", () => {
    expect(currentPolicySql()).toHaveLength(18);
    const touches = new RegExp(`(create|drop|alter) policy [^;]*? on public\\.(${ALL_TABLES.join("|")})\\b`, "i");
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f > CURRENT_POLICY_FILE && f !== FILE)
      .filter((f) => touches.test(readSql(f)));
    expect(later).toEqual([]);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ORG_C = "00000000-0000-4000-8000-00000000000c";
const BOTH = "10000000-0000-4000-8000-000000000001"; // A · B 소속
const ONLY_A = "10000000-0000-4000-8000-000000000002"; // A 만
const MANAGER = "10000000-0000-4000-8000-000000000003"; // A · B 의 할 일 · 제안 관리자
const OPERATOR = "10000000-0000-4000-8000-000000000004"; // 플랫폼 운영자 — 어느 회사 소속도 아님, A 에 승인된 비상 접근
const OPERATOR_NO_GRANT = "10000000-0000-4000-8000-000000000005"; // 플랫폼 운영자 — 승인된 접근 없음
const PROJECT_ONLY = "10000000-0000-4000-8000-000000000006"; // A · B 소속, 프로젝트 참여자(작업 참여자는 아님)
const PROJECT_TASK = "10000000-0000-4000-8000-000000000007"; // A · B 소속, 프로젝트 참여자 + 그 프로젝트 작업의 참여자
const T_A = "20000000-0000-4000-8000-00000000000a";
const T_A_DELETED = "20000000-0000-4000-8000-0000000000ad";
const T_A_PROJECT = "20000000-0000-4000-8000-0000000000af";
const T_B = "20000000-0000-4000-8000-00000000000b";
const P_A = "40000000-0000-4000-8000-00000000000a";
const S_A = "30000000-0000-4000-8000-00000000000a";
const S_B = "30000000-0000-4000-8000-00000000000b";

// Supabase 에 원래 있는 것 + 표의 칸(줄여서) + 정책이 부르는 도우미. **정책과 selected_organization_ids() ·
// platform_access_organization_ids() 는 여기 적지 않는다** — beforeAll 이 마이그레이션에서 그대로 꺼내 싣는다.
// is_task_participant · is_project_participant · can_view_staff_suggestion 은 처음 정의 그대로 옮겼다((c-0)가 뒤에서 안 바뀐 것을 본다).
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema auth to authenticated, anon, service_role;
  grant usage on schema public to authenticated, anon, service_role;

  create table public.organizations (id uuid primary key);
  create table public.memberships (
    organization_id uuid not null references public.organizations(id),
    user_id uuid not null,
    status text not null default 'active',
    can_manage boolean not null default false
  );
  create table public.platform_admins (user_id uuid primary key, is_active boolean not null default true);
  create table public.platform_access_grants (
    organization_id uuid not null references public.organizations(id),
    operator_user_id uuid not null,
    status text not null,
    expires_at timestamptz,
    revoked_at timestamptz
  );
  create function public.is_platform_admin() returns boolean
    language sql stable security definer set search_path = '' as
    $f$ select exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.is_active = true) $f$;
  create function public.current_user_active_organization_ids() returns uuid[]
    language sql stable security definer set search_path = '' as
    $f$ select coalesce(array_agg(m.organization_id), '{}'::uuid[]) from public.memberships m
        where m.user_id = auth.uid() and m.status = 'active' $f$;
  -- 권한 판정은 줄였다(단계 → 권한 표 대신 can_manage 한 칸). 정책이 부르는 모양(이름 · 인자 · 반환)은 같다.
  create function public.capability_organization_ids(p_key text) returns uuid[]
    language sql stable security definer set search_path = '' as
    $f$ select coalesce(array_agg(m.organization_id), '{}'::uuid[]) from public.memberships m
        where m.user_id = auth.uid() and m.status = 'active' and m.can_manage $f$;

  create table public.project_participants (project_id uuid not null, user_id uuid not null);
  create table public.tasks (
    id uuid primary key,
    organization_id uuid not null references public.organizations(id),
    created_by_user_id uuid not null,
    project_id uuid,
    deleted_at timestamptz
  );
  create table public.task_participants (task_id uuid not null references public.tasks(id), user_id uuid not null);
  create table public.task_updates (id serial primary key, task_id uuid not null references public.tasks(id), created_by_user_id uuid);
  create table public.task_occurrence_order (organization_id uuid not null, task_id uuid not null references public.tasks(id));
  create table public.task_occurrence_state (organization_id uuid not null, task_id uuid not null references public.tasks(id));
  create table public.task_report_schedules (organization_id uuid not null, user_id uuid not null);
  create table public.staff_suggestions (
    id uuid primary key,
    organization_id uuid not null references public.organizations(id),
    created_by_user_id uuid not null,
    recipient_user_id uuid
  );
  create table public.staff_suggestion_comments (organization_id uuid not null, suggestion_id uuid not null references public.staff_suggestions(id));
  create table public.staff_suggestion_events (organization_id uuid not null, suggestion_id uuid not null references public.staff_suggestions(id));
  create table public.staff_suggestion_references (organization_id uuid not null, suggestion_id uuid not null references public.staff_suggestions(id), user_id uuid not null);

  create function public.is_task_participant(target_task_id uuid) returns boolean
    language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.task_participants tp where tp.task_id = target_task_id and tp.user_id = auth.uid()) $f$;
  create function public.is_project_participant(target_project_id uuid) returns boolean
    language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.project_participants pp where pp.project_id = target_project_id and pp.user_id = auth.uid()) $f$;
  create function public.can_view_staff_suggestion(target_suggestion_id uuid) returns boolean
    language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.staff_suggestions s where s.id = target_suggestion_id
                       and (s.created_by_user_id = auth.uid() or s.recipient_user_id = auth.uid()))
        or exists (select 1 from public.staff_suggestion_references r where r.suggestion_id = target_suggestion_id and r.user_id = auth.uid()) $f$;

  do $$
  declare t text;
  begin
    foreach t in array array['tasks','task_participants','task_updates','task_occurrence_order','task_occurrence_state',
      'task_report_schedules','staff_suggestions','staff_suggestion_comments','staff_suggestion_events','staff_suggestion_references']
    loop
      execute format('alter table public.%I enable row level security', t);
      execute format('grant select on public.%I to authenticated', t);
      execute format('grant all on public.%I to service_role', t);
    end loop;
  end $$;
`;

// 0-G G3(202612100103)가 다시 만들지 않은 SELECT 정책은 이것 하나 — 로컬 DB pg_policies(2026-12-24)의 조건 그대로.
// 비상 접근 갈래가 없다(운영자는 일지 예약을 보지 못한다 — 지금 동작).
const REPORT_SCHEDULE_POLICY = `
  create policy "task report schedules: read own" on public.task_report_schedules for select to authenticated using (
    user_id = (select auth.uid()) and organization_id = any ((select public.current_user_active_organization_ids())::uuid[]));
`;

const SEED = `
  insert into public.organizations (id) values ('${ORG_A}'), ('${ORG_B}'), ('${ORG_C}');
  insert into public.memberships (organization_id, user_id, can_manage) values
    ('${ORG_A}', '${BOTH}', false), ('${ORG_B}', '${BOTH}', false),
    ('${ORG_A}', '${ONLY_A}', false),
    ('${ORG_A}', '${MANAGER}', true), ('${ORG_B}', '${MANAGER}', true),
    ('${ORG_A}', '${PROJECT_ONLY}', false), ('${ORG_B}', '${PROJECT_ONLY}', false),
    ('${ORG_A}', '${PROJECT_TASK}', false), ('${ORG_B}', '${PROJECT_TASK}', false);
  insert into public.platform_admins (user_id) values ('${OPERATOR}'), ('${OPERATOR_NO_GRANT}');
  insert into public.platform_access_grants (organization_id, operator_user_id, status, expires_at) values
    ('${ORG_A}', '${OPERATOR}', 'approved', now() + interval '1 hour'),
    ('${ORG_B}', '${OPERATOR}', 'approved', now() - interval '1 hour'),   -- 끝난 승인
    ('${ORG_B}', '${OPERATOR_NO_GRANT}', 'requested', null);             -- 아직 승인 전
  insert into public.project_participants (project_id, user_id) values ('${P_A}', '${PROJECT_ONLY}'), ('${P_A}', '${PROJECT_TASK}');
  insert into public.tasks (id, organization_id, created_by_user_id, project_id, deleted_at) values
    ('${T_A}', '${ORG_A}', '${BOTH}', null, null),
    ('${T_A_DELETED}', '${ORG_A}', '${BOTH}', null, now()),
    ('${T_A_PROJECT}', '${ORG_A}', '${MANAGER}', '${P_A}', null),
    ('${T_B}', '${ORG_B}', '${BOTH}', null, null);
  insert into public.task_participants (task_id, user_id) values
    ('${T_A}', '${BOTH}'), ('${T_A}', '${ONLY_A}'), ('${T_A_DELETED}', '${BOTH}'), ('${T_B}', '${BOTH}'),
    ('${T_A_PROJECT}', '${PROJECT_TASK}'), ('${T_B}', '${PROJECT_TASK}');
  insert into public.task_updates (task_id, created_by_user_id) values
    ('${T_A}', '${BOTH}'), ('${T_A_DELETED}', '${BOTH}'), ('${T_B}', '${BOTH}'), ('${T_A_PROJECT}', '${MANAGER}');
  insert into public.task_occurrence_order (organization_id, task_id) values ('${ORG_A}', '${T_A}'), ('${ORG_B}', '${T_B}');
  insert into public.task_occurrence_state (organization_id, task_id) values ('${ORG_A}', '${T_A}'), ('${ORG_B}', '${T_B}');
  insert into public.task_report_schedules (organization_id, user_id) values ('${ORG_A}', '${BOTH}'), ('${ORG_B}', '${BOTH}'), ('${ORG_A}', '${ONLY_A}');
  insert into public.staff_suggestions (id, organization_id, created_by_user_id) values
    ('${S_A}', '${ORG_A}', '${BOTH}'), ('${S_B}', '${ORG_B}', '${BOTH}');
  insert into public.staff_suggestion_comments (organization_id, suggestion_id) values ('${ORG_A}', '${S_A}'), ('${ORG_B}', '${S_B}');
  insert into public.staff_suggestion_events (organization_id, suggestion_id) values ('${ORG_A}', '${S_A}'), ('${ORG_B}', '${S_B}');
  insert into public.staff_suggestion_references (organization_id, suggestion_id, user_id) values
    ('${ORG_A}', '${S_A}', '${ONLY_A}'), ('${ORG_B}', '${S_B}', '${BOTH}');
`;

/** 표마다 「줄이 어느 회사 것인지」. 자식 표는 부모 id 로 회사를 가린다(B 의 할 일은 T_B 하나). */
const ORG_OF_ROW: Record<(typeof ALL_TABLES)[number], string> = {
  tasks: "organization_id",
  task_occurrence_order: "organization_id",
  task_occurrence_state: "organization_id",
  task_report_schedules: "organization_id",
  staff_suggestions: "organization_id",
  staff_suggestion_comments: "organization_id",
  staff_suggestion_events: "organization_id",
  staff_suggestion_references: "organization_id",
  task_participants: `case when task_id = '${T_B}' then '${ORG_B}'::uuid else '${ORG_A}'::uuid end`,
  task_updates: `case when task_id = '${T_B}' then '${ORG_B}'::uuid else '${ORG_A}'::uuid end`,
};

type Counts = Record<string, { a: number; b: number }>;

describe.skipIf(!PGLITE_DIR)("selected-org RLS 2차 (c) 두 회사 소속자 · 비상 접근 · 프로젝트 — PGlite", () => {
  let db: Db;

  async function asUser<T>(userId: string, header: string | undefined, fn: () => Promise<T>): Promise<T> {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
    await db.query("select set_config('request.headers', $1, false)", [
      header === undefined ? "" : JSON.stringify({ "x-foldy-org": header, accept: "application/json" }),
    ]);
    await db.exec("set role authenticated");
    try {
      return await fn();
    } finally {
      await db.exec("reset role");
    }
  }

  /** 사용자 · 머리말로 표마다 보이는 줄 수를 회사별로 센다. header: undefined = 머리말 자체가 없음. */
  const visible = (userId: string, header?: string): Promise<Counts> =>
    asUser(userId, header, async () => {
      const out: Counts = {};
      for (const table of ALL_TABLES) {
        const { rows } = await db.query<{ a: number; b: number }>(
          `select count(*) filter (where ${ORG_OF_ROW[table]} = '${ORG_A}')::int as a,
                  count(*) filter (where ${ORG_OF_ROW[table]} = '${ORG_B}')::int as b
             from public.${table}`,
        );
        out[table] = rows[0];
      }
      return out;
    });

  const sides = (rows: Counts) => ({
    a: Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, r.a > 0])),
    b: Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, r.b > 0])),
  });
  const all = (value: boolean) => Object.fromEntries(ALL_TABLES.map((t) => [t, value]));
  const onlySide = (rows: Counts, side: "a" | "b") => Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, r[side]]));
  const zeroSide = (rows: Counts, side: "a" | "b") => Object.values(rows).every((r) => r[side] === 0);

  const USERS = { BOTH, ONLY_A, MANAGER, OPERATOR, OPERATOR_NO_GRANT, PROJECT_ONLY, PROJECT_TASK };
  /** 정책을 덧대기 전 — 머리말 없음일 때 사용자마다 보이는 줄. */
  const before: Record<string, Counts> = {};

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    // 도우미: 머리말 읽기는 0201, 지금의 selected_organization_ids · platform_access_organization_ids 는 G3(1210_0101) 본문 그대로.
    // 순서 — 0201 의 옛 selected_organization_ids 가 먼저 만들어지고, G3 본문이 그것을 덮어쓴다(운영이 지나온 차례).
    await db.exec(readRaw(HELPER_FILE));
    await db.exec(functionSql(CURRENT_HELPER_FILE, "platform_access_organization_ids"));
    await db.exec(functionSql(CURRENT_HELPER_FILE, "selected_organization_ids"));
    await db.exec("grant execute on function public.platform_access_organization_ids() to authenticated");
    // 지금 SELECT 정책 18개 — G3(1210_0103)의 글자 그대로.
    for (const statement of currentPolicySql()) await db.exec(statement);
    await db.exec(REPORT_SCHEDULE_POLICY);
    await db.exec(SEED);
    for (const [name, id] of Object.entries(USERS)) before[name] = await visible(id);
    await db.exec(readRaw(FILE));
    await db.exec(readRaw(FILE)); // 다시 돌려도 안전한가.
  });

  it("싣는 selected_organization_ids() 는 비상 접근 회사를 보는 지금 본문이다", async () => {
    const { rows } = await db.query<{ src: string }>("select prosrc as src from pg_proc where proname = 'selected_organization_ids'");
    expect(rows[0].src).toContain("platform_access_organization_ids()");
    expect(rows[0].src).not.toContain("is_platform_admin");
  });

  it("표마다 RESTRICTIVE 정책이 하나씩 — 기존 정책 수는 그대로", async () => {
    const { rows } = await db.query<{ tablename: string; restrictive: number; permissive: number }>(
      `select tablename,
              count(*) filter (where permissive = 'RESTRICTIVE')::int as restrictive,
              count(*) filter (where permissive = 'PERMISSIVE')::int as permissive
         from pg_policies where schemaname = 'public' and tablename = any ($1) group by tablename`,
      [ALL_TABLES],
    );
    expect(rows).toHaveLength(ALL_TABLES.length);
    for (const row of rows) {
      expect(row.restrictive, row.tablename).toBe(1);
      expect(row.permissive, row.tablename).toBe(row.tablename === "task_report_schedules" ? 1 : 2);
    }
  });

  it("머리말 없음 — 사용자 7명 모두 덧대기 전과 한 줄도 다르지 않다", async () => {
    for (const [name, id] of Object.entries(USERS)) expect(await visible(id), name).toEqual(before[name]);
    // 두 회사 소속자는 머리말이 없으면 두 회사 줄을 모두 본다(지금 동작).
    expect(sides(before.BOTH)).toEqual({ a: all(true), b: all(true) });
  });

  it("머리말로 한 회사를 고르면 — 그 회사 줄은 덧대기 전 그대로, 다른 회사 줄은 0 (사용자 7명 × A · B)", async () => {
    for (const [name, id] of Object.entries(USERS)) {
      const pickedA = await visible(id, ORG_A);
      const pickedB = await visible(id, ORG_B);
      // 고른 회사 쪽: 멤버이거나 승인된 비상 접근이면 덧대기 전 그대로, 아니면 0.
      const canA = name !== "OPERATOR_NO_GRANT";
      const canB = name !== "ONLY_A" && name !== "OPERATOR" && name !== "OPERATOR_NO_GRANT";
      const none = Object.fromEntries(ALL_TABLES.map((t) => [t, 0]));
      expect(onlySide(pickedA, "a"), `${name} A`).toEqual(canA ? onlySide(before[name], "a") : none);
      expect(onlySide(pickedB, "b"), `${name} B`).toEqual(canB ? onlySide(before[name], "b") : none);
      expect(zeroSide(pickedA, "b"), `${name} A 를 골랐는데 B 줄`).toBe(true);
      expect(zeroSide(pickedB, "a"), `${name} B 를 골랐는데 A 줄`).toBe(true);
    }
  });

  it("A 를 고르면 A 줄만, B 를 고르면 B 줄만 — 10개 표 모두", async () => {
    expect(sides(await visible(BOTH, ORG_A))).toEqual({ a: all(true), b: all(false) });
    expect(sides(await visible(BOTH, ORG_B))).toEqual({ a: all(false), b: all(true) });
  });

  it("관리자(회사 전체를 보는 권한)도 고른 회사로 좁혀진다", async () => {
    expect(sides(await visible(MANAGER, ORG_A))).toEqual({
      a: { ...all(true), task_report_schedules: false }, // 일지 예약은 본인 줄만 — 관리자 줄이 없다.
      b: all(false),
    });
    expect(sides(await visible(MANAGER, ORG_B)).a).toEqual(all(false));
  });

  it("한 회사 소속자는 머리말이 있든 없든 같다", async () => {
    expect(await visible(ONLY_A, ORG_A)).toEqual(before.ONLY_A);
  });

  it("소속이 아닌 회사 · 형식이 틀린 값은 0줄(닫힘)", async () => {
    expect(sides(await visible(BOTH, ORG_C))).toEqual({ a: all(false), b: all(false) });
    expect(sides(await visible(BOTH, "not-a-uuid"))).toEqual({ a: all(false), b: all(false) });
    expect(sides(await visible(ONLY_A, ORG_B))).toEqual({ a: all(false), b: all(false) });
  });

  describe("비상 접근(운영자 · 회사 A 에 승인)", () => {
    /** 비상 접근 갈래가 있는 표 9개 — 일지 예약(task_report_schedules)은 본인 줄만 읽는 정책이라 운영자에게 원래 안 보인다. */
    const withAccess = { ...all(true), task_report_schedules: false };

    it("머리말 없음 — 승인된 회사 A 의 부모 · 자식 줄을 읽고, 덧댄 뒤에도 같다", async () => {
      expect(sides(before.OPERATOR)).toEqual({ a: withAccess, b: all(false) });
      expect(await visible(OPERATOR)).toEqual(before.OPERATOR);
    });

    it("머리말 A — A 의 줄을 표 9개(부모 · 자식) 모두 그대로 읽는다(정책이 비상 접근을 막지 않는다)", async () => {
      const picked = await visible(OPERATOR, ORG_A);
      expect(picked).toEqual(before.OPERATOR);
      expect(sides(picked)).toEqual({ a: withAccess, b: all(false) });
      // 자식 표: 회사 A 의 참여자 · 메모 줄 전부(지운 할 일 · 프로젝트 작업 것 포함).
      expect(picked.task_participants.a).toBe(4);
      expect(picked.task_updates.a).toBe(3);
      expect(picked.tasks.a).toBe(3);
    });

    it("머리말 B(승인이 끝난 회사) · C(승인 없음) — 0줄", async () => {
      expect(sides(await visible(OPERATOR, ORG_B))).toEqual({ a: all(false), b: all(false) });
      expect(sides(await visible(OPERATOR, ORG_C))).toEqual({ a: all(false), b: all(false) });
    });

    it("승인이 없는 운영자는 머리말이 있든 없든 0줄", async () => {
      expect(sides(before.OPERATOR_NO_GRANT)).toEqual({ a: all(false), b: all(false) });
      expect(sides(await visible(OPERATOR_NO_GRANT, ORG_B))).toEqual({ a: all(false), b: all(false) });
    });
  });

  describe("프로젝트 작업", () => {
    const rowsOfProjectTask = (userId: string, header?: string) =>
      asUser(userId, header, async () => {
        const task = await db.query(`select 1 from public.tasks where id = '${T_A_PROJECT}'`);
        const participants = await db.query(`select 1 from public.task_participants where task_id = '${T_A_PROJECT}'`);
        const updates = await db.query(`select 1 from public.task_updates where task_id = '${T_A_PROJECT}'`);
        return { task: task.rows.length, participants: participants.rows.length, updates: updates.rows.length };
      });

    it("프로젝트 참여자이자 그 작업의 참여자 — A 를 골라도 작업과 자식 줄(참여자 · 메모)이 그대로 보인다", async () => {
      const noHeader = await rowsOfProjectTask(PROJECT_TASK);
      expect(noHeader).toEqual({ task: 1, participants: 1, updates: 1 });
      expect(await rowsOfProjectTask(PROJECT_TASK, ORG_A)).toEqual(noHeader);
      expect(await rowsOfProjectTask(PROJECT_TASK, ORG_B)).toEqual({ task: 0, participants: 0, updates: 0 });
    });

    it("프로젝트 참여만 한 사람 — 작업은 보이고 자식 줄은 원래 안 보인다(기존 정책: 자식은 작업 참여자만). 머리말로 달라지지 않는다", async () => {
      const noHeader = await rowsOfProjectTask(PROJECT_ONLY);
      expect(noHeader).toEqual({ task: 1, participants: 0, updates: 0 });
      expect(await rowsOfProjectTask(PROJECT_ONLY, ORG_A)).toEqual(noHeader);
      expect(await rowsOfProjectTask(PROJECT_ONLY, ORG_B)).toEqual({ task: 0, participants: 0, updates: 0 });
    });
  });

  it("지운 할 일(soft delete)과 그 자식 줄은 고른 회사 안에서 그대로 보인다", async () => {
    const seen = await asUser(BOTH, ORG_A, async () => {
      const task = await db.query(`select id from public.tasks where id = '${T_A_DELETED}' and deleted_at is not null`);
      const participants = await db.query(`select 1 from public.task_participants where task_id = '${T_A_DELETED}'`);
      const updates = await db.query(`select 1 from public.task_updates where task_id = '${T_A_DELETED}'`);
      return [task.rows.length, participants.rows.length, updates.rows.length];
    });
    expect(seen).toEqual([1, 1, 1]);
  });

  it("서비스 롤은 정책과 무관하게 전부 읽는다", async () => {
    await db.query("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-foldy-org": ORG_A })]);
    await db.exec("set role service_role");
    try {
      const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.tasks");
      expect(rows[0].n).toBe(4);
    } finally {
      await db.exec("reset role");
    }
  });
});
