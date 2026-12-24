import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * PMS 0-F 안 C 3차 — 프로젝트 표 3개에 「선택한 회사」 RESTRICTIVE 정책(마이그레이션 202702050101).
 * 문서: docs/engineering/17-multi-tenant-foundation.md §3-4. 선례: selected-org-rls-tasks.test.ts(2차).
 *
 * (a) 마이그레이션 모양 — projects 는 자기 회사 칸으로, 회사 칸이 없는 자식 표 2개는 부모(projects)로.
 * (b) 이 표들을 읽는 곳 — 서비스 롤이거나 머리말 붙은 사용자 클라이언트. 머리말 없는 곳은 확인한 목록 그대로.
 * (c) 실제 Postgres(PGlite)로 — 두 회사 소속자가 A 선택 · B 선택 · 머리말 없음일 때 보이는 줄, 정책 되풀이 없음.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/selected-org-rls-projects.test.ts
 */

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, "supabase/migrations");
/** 머리말 읽기(selected_organization_header_raw)를 만든 곳. */
const HELPER_FILE = "202612080201_selected_org_helper.sql";
/** 지금의 selected_organization_ids() · platform_access_organization_ids() 본문(0-G G3 — 비상 접근 회사 포함). */
const CURRENT_HELPER_FILE = "202612100101_g3_platform_access_grants.sql";
/** 이 표들과 tasks 계열의 지금 SELECT 정책(0-G G3 — 비상 접근 갈래 · 프로젝트 참여 갈래). */
const CURRENT_POLICY_FILE = "202612100103_g3_remove_select_policies.sql";
/** 2차 — tasks · task_participants 의 「선택한 회사」 정책. 되풀이 확인에 같이 싣는다. */
const TASKS_FILE = "202702020101_selected_org_tasks_suggestions.sql";
const FILE = "202702050101_selected_org_projects.sql";
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const readRaw = (file: string) => readFileSync(join(MIGRATIONS_DIR, file), "utf8");
const readSql = (file: string) => (existsSync(join(MIGRATIONS_DIR, file)) ? readRaw(file).replace(/--.*$/gm, "") : "");

/** 회사 칸(organization_id not null)이 있는 표. */
const ORG_TABLES = ["projects"] as const;
/** 회사 칸이 없는 자식 표 — 부모 projects 의 회사로 판정. */
const CHILD_TABLES = ["project_participants", "project_sections"] as const;
const ALL_TABLES = [...ORG_TABLES, ...CHILD_TABLES];
/** 프로젝트를 정책에서 보는 이웃 표 — 되풀이 확인용으로 지금 정책을 같이 싣는다. */
const NEIGHBOR_TABLES = ["tasks", "task_participants"] as const;

const ORG_COND = "(organization_id = any ((select public.selected_organization_ids())::uuid[]))";
const childCond = (table: string) =>
  `(exists (select 1 from public.projects p where p.id = ${table}.project_id and p.organization_id = any ((select public.selected_organization_ids())::uuid[])))`;

describe("selected-org RLS 3차 (a) 마이그레이션 모양", () => {
  const sql = readSql(FILE);

  it("projects — RESTRICTIVE · for all · to authenticated · using = with check(InitPlan 감싸기)", () => {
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

  it("회사 칸이 없는 자식 표 2개 — 부모 projects 의 회사로 같은 조건", () => {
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

  it("정책은 이 3개뿐 · 기존 정책을 지우거나 바꾸지 않는다 · 새 함수 · 권한 변경 없음", () => {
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

  it("한 트랜잭션 · lock_timeout — 선례와 같은 틀", () => {
    expect(sql).toMatch(/^\s*begin;\s*set local lock_timeout = '5s';/);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
  });

  it("머리말 주석에 되돌리기 SQL 과 읽기 전용 확인 SQL 이 있다", () => {
    const raw = existsSync(join(MIGRATIONS_DIR, FILE)) ? readRaw(FILE) : "";
    for (const table of ALL_TABLES) {
      expect(raw, table).toContain(`--   drop policy if exists "org selected: ${table}" on public.${table};`);
    }
    expect(raw).toMatch(/-- 확인\(읽기만\)/);
    expect(raw).toMatch(/from pg_policies/);
  });

  it("2차 파일은 이 표들을 건드리지 않았다(범위 밖으로 남겼던 것) · 이 파일은 2차 표를 건드리지 않는다", () => {
    const touchesMine = new RegExp(`policy [^;]*? on public\\.(${ALL_TABLES.join("|")})\\b`, "i");
    expect(touchesMine.test(readSql(TASKS_FILE))).toBe(false);
    expect(sql).not.toMatch(/on public\.(tasks|task_\w+|staff_suggestion\w*)\b/);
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

/** 머리말을 싣는 꼴(2차 가드와 같은 식) — 값이 이름(변수 · 속성 · 호출)일 때만. */
const HEADER_CLIENT_CALL =
  /getSupabaseServerClient\(\{ organizationId(?:: (?!null\b|undefined\b)[A-Za-z_$][\w$.]*(?:\([\w$., ]*\))?)? \}\)/;

describe("selected-org RLS 3차 (b) 이 표를 읽는 곳의 클라이언트", () => {
  const fromTable = new RegExp(`\\.from\\(\\s*["'\`](${ALL_TABLES.join("|")})["'\`]`);
  const anyClient = /get(Session)?Supabase(Server|Service)?Client\(/;
  const readers = listSourceFiles(join(ROOT, "src"))
    .map((full) => ({ rel: full.slice(ROOT.length + 1), text: readFileSync(full, "utf8") }))
    .filter(({ text }) => fromTable.test(text));

  /** 표를 읽는 줄마다 — 그 줄 위로 가장 가까운 「클라이언트를 만드는 줄」과 그것을 감싼 함수 이름. */
  const reads = readers.flatMap(({ rel, text }) => {
    const lines = text.split("\n");
    const out: Array<{ rel: string; line: number; client: string; fn: string }> = [];
    lines.forEach((line, i) => {
      if (!fromTable.test(line)) return;
      let client = "";
      for (let j = i; j >= 0 && !client; j -= 1) if (anyClient.test(lines[j])) client = lines[j];
      let fn = "";
      for (let j = i; j >= 0 && !fn; j -= 1) {
        fn = lines[j].match(/^(?:export )?(?:default )?(?:async )?function (\w+)|^(?:export )?const (\w+) = /)?.slice(1).find(Boolean) ?? "";
      }
      out.push({ rel, line: i + 1, client, fn });
    });
    return out;
  });

  it("읽는 파일은 확인한 목록 그대로다(새 파일이 생기면 클라이언트를 확인하고 더한다)", () => {
    expect(readers.map(({ rel }) => rel).sort()).toEqual([
      "src/app/admin/tasks/actions.ts",
      "src/app/mobile/tasks/[id]/actions.ts",
      "src/app/mobile/tasks/[id]/page.tsx",
      "src/app/mobile/tasks/projects/actions.ts",
      // 유라의 업무 관리 읽기(Y5-6b-2) — 화면 본체(projects.ts · tasks.ts)와 같은 getSessionSupabaseClient(session) 로만 읽는다.
      "src/lib/ai-yura/chat/tasks-loaders.ts",
      "src/lib/projects.ts",
      "src/lib/tasks.ts",
    ]);
    // 클라이언트를 인자로 받아 읽는 파일은 없다 — 모든 읽기 줄 위에 클라이언트를 만드는 줄이 있다.
    expect(reads.filter((r) => !r.client).map((r) => `${r.rel}:${r.line}`)).toEqual([]);
  });

  it("서버 액션 · 상세 화면의 읽기 · 쓰기는 서비스 롤(RLS 밖 — 회사 조건은 코드가 건다)", () => {
    const service = reads.filter((r) => r.client.includes("getSupabaseServiceClient("));
    expect([...new Set(service.map((r) => r.rel))].sort()).toEqual([
      "src/app/admin/tasks/actions.ts",
      "src/app/mobile/tasks/[id]/actions.ts",
      "src/app/mobile/tasks/[id]/page.tsx",
      "src/app/mobile/tasks/projects/actions.ts",
    ]);
  });

  it("사용자 클라이언트로 읽는 곳 — 머리말 붙은 것(본체 3 · 유라 로더), 머리말 없는 것은 확인한 1곳뿐", () => {
    const user = reads.filter((r) => !r.client.includes("getSupabaseServiceClient("));
    const withHeader = user.filter((r) => r.client.includes("getSessionSupabaseClient(") || HEADER_CLIENT_CALL.test(r.client));
    const withoutHeader = user.filter((r) => !withHeader.includes(r));
    expect([...new Set(withHeader.map((r) => `${r.rel}#${r.fn}`))].sort()).toEqual([
      // 유라 로더 — 본체가 삼킨 읽기 실패를 가르는 확인 읽기와 이름 읽기. 모두 getSessionSupabaseClient(session) + 회사 조건.
      // projectRows 로 잡히는 줄은 그 아래 `const loaders: … = {` 의 도구별 읽기다(형 표기가 있는 const 는 위 식이 이름으로 잡지 않는다).
      "src/lib/ai-yura/chat/tasks-loaders.ts#checkedScope",
      "src/lib/ai-yura/chat/tasks-loaders.ts#membersPartial",
      "src/lib/ai-yura/chat/tasks-loaders.ts#projectRows",
      "src/lib/ai-yura/chat/tasks-loaders.ts#taskRows",
      "src/lib/projects.ts#getProjectDetail",
      "src/lib/projects.ts#getVisibleProjects",
      "src/lib/tasks.ts#loadTaskScope",
    ]);
    // getProjectMembership 은 머리말 없이 project_participants 를 읽는다 — 정책이 걸려도 「소속 전부」라 지금과 같다(좁혀지지 않음).
    // 넘겨받는 project id 가 이미 고른 회사의 할 일에서 나온 것이라 다른 회사 줄을 읽을 길이 없다 — 그대로 둔다(2026-12-24 결정, 문서 17 §3-4).
    expect([...new Set(withoutHeader.map((r) => `${r.rel}#${r.fn}`))].sort()).toEqual(["src/lib/tasks.ts#getProjectMembership"]);
  });
});

/** 마이그레이션에서 함수 하나의 `create or replace function … $function$;` 를 그대로 꺼낸다(본문을 손으로 옮기지 않는다). */
function functionSql(file: string, name: string): string {
  const raw = readRaw(file);
  const match = raw.match(new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?\\$function\\$;`));
  if (!match) throw new Error(`${file}: public.${name}() 를 찾지 못했다`);
  return match[0];
}

/** 표들의 지금 SELECT 정책(drop + create)을 마이그레이션에서 그대로 꺼낸다. */
function currentPolicySql(tables: readonly string[]): string[] {
  const raw = readRaw(CURRENT_POLICY_FILE);
  const re = new RegExp(
    `drop policy if exists "[^"]+" on public\\.(${tables.join("|")});\\ncreate policy "[^"]+" on public\\.\\1\\n[^;]+;`,
    "g",
  );
  return raw.match(re) ?? [];
}

/** 2차 파일에서 tasks · task_participants 의 「선택한 회사」 정책(drop + create)만 꺼낸다. */
function selectedTaskPolicySql(): string[] {
  const raw = readRaw(TASKS_FILE);
  const re = new RegExp(
    `drop policy if exists "org selected: (${NEIGHBOR_TABLES.join("|")})" on public\\.\\1;\\ncreate policy "org selected: \\1" on public\\.\\1\\n[^;]+;`,
    "g",
  );
  return raw.match(re) ?? [];
}

describe("selected-org RLS 3차 (c-0) 시험이 싣는 도우미 · 정책이 지금 것인가", () => {
  it("도우미 본문을 꺼낸 파일보다 뒤에서 그 함수를 다시 정의하지 않는다", () => {
    const names = ["selected_organization_ids", "selected_organization_header_raw", "platform_access_organization_ids", "is_task_participant", "is_project_participant"];
    const latest: Record<string, string> = {};
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readSql(file);
      for (const name of names) {
        if (new RegExp(`create (or replace )?function public\\.${name}\\(`).test(sql)) latest[name] = file;
      }
    }
    expect(latest.selected_organization_ids).toBe(CURRENT_HELPER_FILE);
    expect(latest.platform_access_organization_ids).toBe(CURRENT_HELPER_FILE);
    expect(latest.selected_organization_header_raw).toBe(HELPER_FILE);
    // 아래 둘은 본문을 SCHEMA 에 옮겨 적었다 — 처음 만든 뒤 바뀌지 않았어야 한다.
    expect(latest.is_task_participant).toBe("202606100003_todo_tasks.sql");
    expect(latest.is_project_participant).toBe("202606150002_projects.sql");
  });

  it("지금 SELECT 정책 — 프로젝트 표 6개 · 이웃 표 4개를 꺼낸다 · 그 뒤 마이그레이션은(2 · 3차 말고) 이 표들의 정책을 건드리지 않는다", () => {
    expect(currentPolicySql(ALL_TABLES)).toHaveLength(6);
    expect(currentPolicySql(NEIGHBOR_TABLES)).toHaveLength(4);
    expect(selectedTaskPolicySql()).toHaveLength(2);
    const touches = new RegExp(`(create|drop|alter) policy [^;]*? on public\\.(${[...ALL_TABLES, ...NEIGHBOR_TABLES].join("|")})\\b`, "i");
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f > CURRENT_POLICY_FILE && f !== FILE && f !== TASKS_FILE)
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
const BOTH = "10000000-0000-4000-8000-000000000001"; // A · B 소속, P_A · P_B 참여
const ONLY_A = "10000000-0000-4000-8000-000000000002"; // A 만, P_A 참여
const OUTSIDER = "10000000-0000-4000-8000-000000000003"; // A · B 소속, 어느 프로젝트에도 참여하지 않음
const MANAGER = "10000000-0000-4000-8000-000000000004"; // A · B 의 업무 관리자(task.manage_any), 참여자는 아님
const MANAGER_A = "10000000-0000-4000-8000-000000000005"; // A 에서만 업무 관리자, B 는 일반 직원 · P_B 참여
const OPERATOR = "10000000-0000-4000-8000-000000000006"; // 플랫폼 운영자 — 소속 없음, A 에 승인된 비상 접근
const P_A = "40000000-0000-4000-8000-00000000000a";
const P_A2 = "40000000-0000-4000-8000-0000000000a2"; // A 의 다른 프로젝트 — BOTH 는 참여하지 않는다
const P_B = "40000000-0000-4000-8000-00000000000b";
const T_A = "20000000-0000-4000-8000-00000000000a"; // P_A 의 작업
const T_B = "20000000-0000-4000-8000-00000000000b"; // P_B 의 작업

// Supabase 에 원래 있는 것 + 표의 칸(줄여서) + 정책이 부르는 도우미. **정책과 selected_organization_ids() ·
// platform_access_organization_ids() 는 여기 적지 않는다** — beforeAll 이 마이그레이션에서 그대로 꺼내 싣는다.
// is_task_participant · is_project_participant 는 처음 정의 그대로 옮겼다((c-0)가 뒤에서 안 바뀐 것을 본다).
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

  create table public.projects (
    id uuid primary key,
    organization_id uuid not null references public.organizations(id),
    created_by_user_id uuid not null
  );
  create table public.project_participants (
    project_id uuid not null references public.projects(id) on delete cascade,
    user_id uuid not null,
    role text not null default 'member',
    unique (project_id, user_id)
  );
  create table public.project_sections (id serial primary key, project_id uuid not null references public.projects(id) on delete cascade, title text not null);
  create table public.tasks (
    id uuid primary key,
    organization_id uuid not null references public.organizations(id),
    created_by_user_id uuid not null,
    project_id uuid references public.projects(id),
    deleted_at timestamptz
  );
  create table public.task_participants (task_id uuid not null references public.tasks(id), user_id uuid not null);

  create function public.is_task_participant(target_task_id uuid) returns boolean
    language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.task_participants tp where tp.task_id = target_task_id and tp.user_id = auth.uid()) $f$;
  create function public.is_project_participant(target_project_id uuid) returns boolean
    language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.project_participants pp where pp.project_id = target_project_id and pp.user_id = auth.uid()) $f$;

  do $$
  declare t text;
  begin
    foreach t in array array['projects','project_participants','project_sections','tasks','task_participants']
    loop
      execute format('alter table public.%I enable row level security', t);
      execute format('grant select on public.%I to authenticated', t);
      execute format('grant all on public.%I to service_role', t);
    end loop;
  end $$;
`;

const SEED = `
  insert into public.organizations (id) values ('${ORG_A}'), ('${ORG_B}'), ('${ORG_C}');
  insert into public.memberships (organization_id, user_id, can_manage) values
    ('${ORG_A}', '${BOTH}', false), ('${ORG_B}', '${BOTH}', false),
    ('${ORG_A}', '${ONLY_A}', false),
    ('${ORG_A}', '${OUTSIDER}', false), ('${ORG_B}', '${OUTSIDER}', false),
    ('${ORG_A}', '${MANAGER}', true), ('${ORG_B}', '${MANAGER}', true),
    ('${ORG_A}', '${MANAGER_A}', true), ('${ORG_B}', '${MANAGER_A}', false);
  insert into public.platform_admins (user_id) values ('${OPERATOR}');
  insert into public.platform_access_grants (organization_id, operator_user_id, status, expires_at) values
    ('${ORG_A}', '${OPERATOR}', 'approved', now() + interval '1 hour'),
    ('${ORG_B}', '${OPERATOR}', 'approved', now() - interval '1 hour');   -- 끝난 승인
  insert into public.projects (id, organization_id, created_by_user_id) values
    ('${P_A}', '${ORG_A}', '${BOTH}'), ('${P_A2}', '${ORG_A}', '${ONLY_A}'), ('${P_B}', '${ORG_B}', '${BOTH}');
  insert into public.project_participants (project_id, user_id, role) values
    ('${P_A}', '${BOTH}', 'owner'), ('${P_A}', '${ONLY_A}', 'member'),
    ('${P_A2}', '${ONLY_A}', 'owner'),
    ('${P_B}', '${BOTH}', 'owner'), ('${P_B}', '${MANAGER_A}', 'member');
  insert into public.project_sections (project_id, title) values
    ('${P_A}', 'a-1'), ('${P_A}', 'a-2'), ('${P_A2}', 'a2-1'), ('${P_B}', 'b-1');
  insert into public.tasks (id, organization_id, created_by_user_id, project_id) values
    ('${T_A}', '${ORG_A}', '${BOTH}', '${P_A}'), ('${T_B}', '${ORG_B}', '${BOTH}', '${P_B}');
`;

/** 표마다 「줄이 어느 회사 것인지」. 자식 표는 부모 id 로 회사를 가린다(B 의 프로젝트는 P_B 하나). */
const ORG_OF_ROW: Record<(typeof ALL_TABLES)[number], string> = {
  projects: "organization_id",
  project_participants: `case when project_id = '${P_B}' then '${ORG_B}'::uuid else '${ORG_A}'::uuid end`,
  project_sections: `case when project_id = '${P_B}' then '${ORG_B}'::uuid else '${ORG_A}'::uuid end`,
};

type Counts = Record<string, { a: number; b: number }>;
const counts = (projects: [number, number], participants: [number, number], sections: [number, number]): Counts => ({
  projects: { a: projects[0], b: projects[1] },
  project_participants: { a: participants[0], b: participants[1] },
  project_sections: { a: sections[0], b: sections[1] },
});
const NONE = counts([0, 0], [0, 0], [0, 0]);

describe.skipIf(!PGLITE_DIR)("selected-org RLS 3차 (c) 두 회사 소속자 · 참여자 · 업무 관리자 · 비상 접근 — PGlite", () => {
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

  const side = (rows: Counts, pick: "a" | "b"): Counts =>
    Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, pick === "a" ? { a: r.a, b: 0 } : { a: 0, b: r.b }]));

  const USERS = { BOTH, ONLY_A, OUTSIDER, MANAGER, MANAGER_A, OPERATOR };
  /** 정책을 덧대기 전 — 머리말 없음일 때 사용자마다 보이는 줄. */
  const before: Record<string, Counts> = {};
  /** 정책을 덧대기 전 — 머리말 A 를 실어도 B 줄이 보이던 것(이 마이그레이션이 막는 빈틈). */
  let beforeBothPickedA: Counts;

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    // 도우미: 머리말 읽기는 0201, 지금의 selected_organization_ids · platform_access_organization_ids 는 G3(1210_0101) 본문 그대로.
    await db.exec(readRaw(HELPER_FILE));
    await db.exec(functionSql(CURRENT_HELPER_FILE, "platform_access_organization_ids"));
    await db.exec(functionSql(CURRENT_HELPER_FILE, "selected_organization_ids"));
    await db.exec("grant execute on function public.platform_access_organization_ids() to authenticated");
    // 지금 SELECT 정책 — G3(1210_0103)의 글자 그대로(프로젝트 표 6개 + tasks · task_participants 4개) + 2차의 tasks 쪽 정책.
    for (const statement of currentPolicySql([...ALL_TABLES, ...NEIGHBOR_TABLES])) await db.exec(statement);
    for (const statement of selectedTaskPolicySql()) await db.exec(statement);
    await db.exec(SEED);
    for (const [name, id] of Object.entries(USERS)) before[name] = await visible(id);
    beforeBothPickedA = await visible(BOTH, ORG_A);
    await db.exec(readRaw(FILE));
    await db.exec(readRaw(FILE)); // 다시 돌려도 안전한가.
  });

  it("표마다 RESTRICTIVE 정책이 하나씩(ALL · authenticated) — 기존 PERMISSIVE 정책 2개는 그대로", async () => {
    const { rows } = await db.query<{ tablename: string; restrictive: number; permissive: number }>(
      `select tablename,
              count(*) filter (where permissive = 'RESTRICTIVE' and cmd = 'ALL' and roles = '{authenticated}')::int as restrictive,
              count(*) filter (where permissive = 'PERMISSIVE')::int as permissive
         from pg_policies where schemaname = 'public' and tablename = any ($1) group by tablename`,
      [ALL_TABLES],
    );
    expect(rows).toHaveLength(ALL_TABLES.length);
    for (const row of rows) {
      expect(row.restrictive, row.tablename).toBe(1);
      expect(row.permissive, row.tablename).toBe(2);
    }
  });

  it("덧대기 전 바탕 — 참여자 · 비참여자 · 업무 관리자 · 운영자가 보던 줄(시험 데이터가 뜻한 대로인지)", () => {
    expect(before.BOTH).toEqual(counts([1, 1], [2, 2], [2, 1])); // P_A · P_B. 같은 회사의 P_A2 는 참여하지 않아 안 보인다.
    expect(before.ONLY_A).toEqual(counts([2, 0], [3, 0], [3, 0]));
    expect(before.OUTSIDER).toEqual(NONE);
    expect(before.MANAGER).toEqual(counts([2, 1], [3, 2], [3, 1])); // 두 회사 전체.
    expect(before.MANAGER_A).toEqual(counts([2, 1], [3, 2], [3, 1])); // A 는 관리자로 전체, B 는 참여한 P_B.
    expect(before.OPERATOR).toEqual(counts([2, 0], [3, 0], [3, 0])); // 승인된 A 만.
  });

  it("빈틈 재현 — 덧대기 전에는 A 를 골라도 B 의 프로젝트 · 참여자 · 구역이 읽혔다", () => {
    expect(beforeBothPickedA).toEqual(before.BOTH);
    expect(beforeBothPickedA.projects.b + beforeBothPickedA.project_participants.b + beforeBothPickedA.project_sections.b).toBeGreaterThan(0);
  });

  it("머리말 없음 — 사용자 6명 모두 덧대기 전과 한 줄도 다르지 않다", async () => {
    for (const [name, id] of Object.entries(USERS)) expect(await visible(id), name).toEqual(before[name]);
  });

  it("두 회사 소속 참여자 — A 를 고르면 A 줄만, B 를 고르면 B 줄만(3개 표 모두)", async () => {
    expect(await visible(BOTH, ORG_A)).toEqual(counts([1, 0], [2, 0], [2, 0]));
    expect(await visible(BOTH, ORG_B)).toEqual(counts([0, 1], [0, 2], [0, 1]));
  });

  it("머리말로 한 회사를 고르면 — 그 회사 줄은 덧대기 전 그대로, 다른 회사 줄은 0 (사용자 6명 × A · B)", async () => {
    for (const [name, id] of Object.entries(USERS)) {
      // 고른 회사가 소속(또는 승인된 비상 접근)이 아니면 0줄.
      const canA = true;
      const canB = name !== "ONLY_A" && name !== "OPERATOR";
      expect(await visible(id, ORG_A), `${name} A`).toEqual(canA ? side(before[name], "a") : NONE);
      expect(await visible(id, ORG_B), `${name} B`).toEqual(canB ? side(before[name], "b") : NONE);
    }
  });

  it("한 회사 소속자는 머리말이 있든 없든 같다", async () => {
    expect(await visible(ONLY_A, ORG_A)).toEqual(before.ONLY_A);
  });

  it("비참여자 — 어느 회사를 골라도 0줄(정책은 넓히지 않는다)", async () => {
    expect(await visible(OUTSIDER, ORG_A)).toEqual(NONE);
    expect(await visible(OUTSIDER, ORG_B)).toEqual(NONE);
    // 같은 회사 안에서 참여하지 않은 프로젝트(P_A2)는 A 를 골라도 여전히 안 보인다.
    const seen = await asUser(BOTH, ORG_A, async () => (await db.query(`select 1 from public.projects where id = '${P_A2}'`)).rows.length);
    expect(seen).toBe(0);
  });

  it("업무 관리자(task.manage_any) — 고른 회사 전체를 읽고 다른 회사는 0", async () => {
    expect(await visible(MANAGER, ORG_A)).toEqual(counts([2, 0], [3, 0], [3, 0]));
    expect(await visible(MANAGER, ORG_B)).toEqual(counts([0, 1], [0, 2], [0, 1]));
    // A 에서만 관리자인 사람: A 를 고르면 A 전체, B 를 고르면 참여한 프로젝트만 — B 를 골랐다고 A 의 관리자 권한이 새지 않는다.
    expect(await visible(MANAGER_A, ORG_A)).toEqual(counts([2, 0], [3, 0], [3, 0]));
    expect(await visible(MANAGER_A, ORG_B)).toEqual(counts([0, 1], [0, 2], [0, 1]));
  });

  it("속하지 않은 회사 · 형식이 틀린 값은 0줄(닫힘)", async () => {
    expect(await visible(BOTH, ORG_C)).toEqual(NONE);
    expect(await visible(BOTH, "not-a-uuid")).toEqual(NONE);
    expect(await visible(ONLY_A, ORG_B)).toEqual(NONE);
    expect(await visible(MANAGER, ORG_C)).toEqual(NONE);
  });

  it("비상 접근(운영자 · A 에 승인) — 머리말 없음 · A 는 그대로, 승인이 끝난 B · 승인 없는 C 는 0줄", async () => {
    expect(await visible(OPERATOR, ORG_A)).toEqual(before.OPERATOR);
    expect(await visible(OPERATOR, ORG_B)).toEqual(NONE);
    expect(await visible(OPERATOR, ORG_C)).toEqual(NONE);
  });

  it("정책 되풀이 없음 — tasks ↔ projects ↔ 자식 표를 한 쿼리로 엮어도 오류 없이 돌고 고른 회사 줄만 나온다", async () => {
    const joined = (userId: string, header?: string) =>
      asUser(userId, header, async () => {
        const { rows } = await db.query<{ task: string; project: string; members: number; sections: number }>(
          `select t.id as task, p.id as project,
                  (select count(*)::int from public.project_participants pp where pp.project_id = p.id) as members,
                  (select count(*)::int from public.project_sections ps where ps.project_id = p.id) as sections
             from public.tasks t
             join public.projects p on p.id = t.project_id
            where not exists (select 1 from public.task_participants tp where tp.task_id = t.id)
            order by t.id`,
        );
        return rows;
      });
    const rowA = { task: T_A, project: P_A, members: 2, sections: 2 };
    const rowB = { task: T_B, project: P_B, members: 2, sections: 1 };
    expect(await joined(BOTH)).toEqual([rowA, rowB]);
    expect(await joined(BOTH, ORG_A)).toEqual([rowA]);
    expect(await joined(BOTH, ORG_B)).toEqual([rowB]);
    expect(await joined(MANAGER, ORG_A)).toEqual([rowA]);
    expect(await joined(OUTSIDER, ORG_A)).toEqual([]);
  });

  it("자식 표 정책은 부모 정책에 기대지 않는다 — projects 의 정책을 빼도 참여자 · 구역은 고른 회사 줄만", async () => {
    // 지금의 자식 표 읽기 정책은 부모 projects 를 사용자 권한으로 읽어서, projects 의 정책만으로도 자식 줄이 같이 좁혀진다.
    // 그래도 자식 표에 따로 두는 까닭: 읽기 정책의 꼴이 바뀌어도(부모를 안 읽게 되어도) 경계가 남게.
    await db.exec(`drop policy "org selected: projects" on public.projects`);
    try {
      expect(await visible(BOTH, ORG_A)).toEqual(counts([1, 1], [2, 0], [2, 0])); // projects 만 두 회사가 다 보인다.
      expect(await visible(BOTH, ORG_B)).toEqual(counts([1, 1], [0, 2], [0, 1]));
      expect(await visible(MANAGER, ORG_A)).toEqual(counts([2, 1], [3, 0], [3, 0]));
    } finally {
      await db.exec(readRaw(FILE));
    }
    expect(await visible(BOTH, ORG_A)).toEqual(counts([1, 0], [2, 0], [2, 0]));
  });

  it("앱의 읽기 꼴(자식 → 부모 inner join) — loadTaskScope 처럼 project_participants 에서 projects 를 따라가도 고른 회사만", async () => {
    const mine = (header?: string) =>
      asUser(BOTH, header, async () => {
        const { rows } = await db.query<{ project_id: string }>(
          `select pp.project_id from public.project_participants pp
             join public.projects p on p.id = pp.project_id
            where pp.user_id = '${BOTH}' order by pp.project_id`,
        );
        return rows.map((r) => r.project_id);
      });
    expect(await mine()).toEqual([P_A, P_B]);
    expect(await mine(ORG_A)).toEqual([P_A]);
    expect(await mine(ORG_B)).toEqual([P_B]);
  });

  it("쓰기 — authenticated 는 여전히 못 쓴다(권한 없음). 정책이 쓰기 길을 열지 않는다", async () => {
    const tryWrite = (sql: string) =>
      asUser(BOTH, ORG_A, async () => {
        try {
          await db.exec(sql);
          return "ok";
        } catch (error) {
          return (error as { code?: string }).code ?? "error";
        }
      });
    expect(await tryWrite(`insert into public.projects (id, organization_id, created_by_user_id) values (gen_random_uuid(), '${ORG_A}', '${BOTH}')`)).toBe("42501");
    expect(await tryWrite(`update public.project_sections set title = 'x'`)).toBe("42501");
    expect(await tryWrite(`delete from public.project_participants`)).toBe("42501");
  });

  it("with check 가 실제로 막는다 — 쓰기 권한이 생긴다면: 고르지 않은 회사 줄 넣기는 거절, 고른 회사 줄은 된다(부모 · 자식)", async () => {
    // 지금은 authenticated 에 쓰기 권한이 없어 with check 가 닿지 않는다. 시험 안에서만 insert 권한과 「무엇이든 허용」 PERMISSIVE 정책을
    // 잠깐 주어, 남는 경계가 이 마이그레이션의 RESTRICTIVE with check 하나뿐이게 만든 뒤 실제로 평가시킨다.
    const SIM_USER = "10000000-0000-4000-8000-0000000000ff";
    const NEW_A = "4f000000-0000-4000-8000-00000000000a";
    const NEW_B = "4f000000-0000-4000-8000-00000000000b";
    const tryInsert = (header: string | undefined, sql: string) =>
      asUser(BOTH, header, async () => {
        try {
          await db.exec(sql);
          return "ok";
        } catch (error) {
          const { code, message } = error as { code?: string; message?: string };
          // 권한 없음과 RLS 거절은 둘 다 42501 이라 글로 가른다.
          return /row-level security/.test(message ?? "") ? "rls" : (code ?? "error");
        }
      });
    const project = (id: string, org: string) =>
      `insert into public.projects (id, organization_id, created_by_user_id) values ('${id}', '${org}', '${BOTH}')`;
    const participant = (projectId: string) => `insert into public.project_participants (project_id, user_id) values ('${projectId}', '${SIM_USER}')`;
    const section = (projectId: string) => `insert into public.project_sections (project_id, title) values ('${projectId}', 'sim-with-check')`;

    for (const table of ALL_TABLES) {
      await db.exec(`grant insert on public.${table} to authenticated`);
      await db.exec(`create policy "sim insert any" on public.${table} for insert to authenticated with check (true)`);
    }
    await db.exec(`grant usage on all sequences in schema public to authenticated`);
    try {
      // A 를 고른 두 회사 소속자: B 줄은 부모도 자식도 못 넣는다.
      expect(await tryInsert(ORG_A, project(NEW_B, ORG_B))).toBe("rls");
      expect(await tryInsert(ORG_A, participant(P_B))).toBe("rls");
      expect(await tryInsert(ORG_A, section(P_B))).toBe("rls");
      // 고른 회사 줄은 된다.
      expect(await tryInsert(ORG_A, project(NEW_A, ORG_A))).toBe("ok");
      expect(await tryInsert(ORG_A, participant(P_A))).toBe("ok");
      expect(await tryInsert(ORG_A, section(P_A))).toBe("ok");
      // 자식의 with check 는 부모를 사용자 권한으로 읽는다 — 읽을 수 없는 부모(참여하지 않은 방금 그 프로젝트 · A2)의 자식은
      // 고른 회사여도 못 넣는다(읽기 정책보다 넓어지지 않는다). B 를 고르면 A 줄이 막힌다.
      expect(await tryInsert(ORG_A, section(NEW_A))).toBe("rls");
      expect(await tryInsert(ORG_A, section(P_A2))).toBe("rls");
      expect(await tryInsert(ORG_B, section(P_A))).toBe("rls");
      expect(await tryInsert(ORG_B, participant(P_A2))).toBe("rls");
      expect(await tryInsert(ORG_B, project(NEW_B, ORG_B))).toBe("ok");
      // 속하지 않은 회사 · 형식이 틀린 머리말은 닫힘.
      expect(await tryInsert(ORG_C, section(P_A))).toBe("rls");
      expect(await tryInsert("not-a-uuid", section(P_A))).toBe("rls");
      // 머리말이 없으면 소속 전부 — 두 회사 모두 된다(좁히지 않는다).
      expect(await tryInsert(undefined, section(P_B))).toBe("ok");
      // 소속이 아닌 회사는 머리말이 없어도 못 넣는다.
      expect(await tryInsert(undefined, project("4f000000-0000-4000-8000-00000000000c", ORG_C))).toBe("rls");
    } finally {
      await db.exec("reset role");
      await db.exec(`delete from public.project_sections where title = 'sim-with-check'`);
      await db.exec(`delete from public.project_participants where user_id = '${SIM_USER}'`);
      await db.exec(`delete from public.projects where id::text like '4f000000-%'`);
      await db.exec(`revoke usage on all sequences in schema public from authenticated`);
      for (const table of ALL_TABLES) {
        await db.exec(`drop policy "sim insert any" on public.${table}`);
        await db.exec(`revoke insert on public.${table} from authenticated`);
      }
    }
    // 시험이 준 권한 · 정책 · 줄이 남지 않았다.
    expect(await tryInsert(ORG_A, section(P_A))).toBe("42501");
    expect(await visible(BOTH, ORG_A)).toEqual(counts([1, 0], [2, 0], [2, 0]));
  });

  it("서비스 롤은 정책과 무관하게 전부 읽는다", async () => {
    await db.query("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-foldy-org": ORG_A })]);
    await db.exec("set role service_role");
    try {
      const { rows } = await db.query<{ p: number; pp: number; ps: number }>(
        `select (select count(*)::int from public.projects) as p,
                (select count(*)::int from public.project_participants) as pp,
                (select count(*)::int from public.project_sections) as ps`,
      );
      expect(rows[0]).toEqual({ p: 3, pp: 5, ps: 4 });
    } finally {
      await db.exec("reset role");
    }
  });
});
