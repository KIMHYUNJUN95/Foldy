import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 「유라에게 묻기」 Y1 — 대화 · 글 · 기억 표(202701250101). 본인만 읽고, 회사끼리 · 사람끼리 섞이지 않는다.
 * 문서: docs/product/51b-yura-chat-design.md
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛰고 경고 줄을 남긴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/yura-chat
 */

const FILE = "202701250101_yura_chat_y1.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const TABLES = ["yura_conversations", "yura_messages", "yura_memories"] as const;

describe("유라 채팅 표 — 파일", () => {
  it("회사 · 사람 데이터를 넣지 않는다(스키마만)", () => {
    expect(CODE).not.toMatch(/insert into public\.(organizations|yura_\w+|ai_org_settings)\b/i);
  });

  it("TRUNCATE · 전체 권한을 주지 않는다", () => {
    for (const grant of CODE.match(/\bgrant [^;]*;/gi) ?? []) {
      expect(grant).not.toMatch(/truncate|\ball\b/i);
    }
  });

  it("함수는 빈 search_path", () => {
    const functions = CODE.match(/create or replace function[\s\S]*?\$\$;?/g) ?? [];
    expect(functions.length).toBeGreaterThanOrEqual(6);
    for (const fn of functions) expect(fn).toContain("set search_path = ''");
  });

  it("잠금을 오래 기다리지 않는다", () => {
    expect(CODE).toContain("set local lock_timeout = '5s';");
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ORG_EMPTY = "00000000-0000-4000-8000-00000000000e";
/** A 회사의 두 사람 · B 회사의 한 사람 · 두 회사에 다 속한 사람 · 지울 사람 · 빈 회사의 사람. */
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const CARL = "10000000-0000-4000-8000-000000000003";
const DUAL = "10000000-0000-4000-8000-000000000004";
const GONE = "10000000-0000-4000-8000-000000000005";
const FRESH = "10000000-0000-4000-8000-000000000006";

/** 적용 전 운영과 같은 모양 — 이 검사에 필요한 표 · 함수 · 제약만(이름은 운영과 같게). 회사 · 사람은 가짜. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema if not exists extensions;
  create schema auth;
  grant usage on schema public, extensions, auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;

  create table public.organizations (id uuid primary key);
  -- 고른 회사(운영은 profiles.active_organization_id + 소속 확인). 여기서는 사람마다 고른 회사 한 줄.
  create table public.test_selected (user_id uuid primary key, organization_id uuid not null);
  create function public.selected_organization_ids() returns uuid[] language sql stable security definer set search_path = '' as
    $f$ select coalesce(array_agg(s.organization_id), '{}') from public.test_selected s where s.user_id = auth.uid() $f$;
  create function public.set_updated_at() returns trigger language plpgsql as
    $f$ begin new.updated_at = now(); return new; end $f$;

  create table public.ai_org_settings (
    organization_id uuid primary key references public.organizations (id) on delete cascade,
    enabled boolean not null default false,
    paused_at timestamptz
  );
  create table public.ai_runs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations (id) on delete cascade,
    product text not null default 'guest_message' check (product in ('guest_message', 'pricing', 'checkin')),
    kind text not null,
    eval_set_id uuid,
    cost_micro_usd bigint not null default 0,
    created_at timestamptz not null default now(),
    constraint ai_runs_id_org_key unique (id, organization_id),
    constraint ai_runs_kind_check check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval', 'test_chat'))
  );
  create index ai_runs_reserved_cost_idx on public.ai_runs (created_at)
    where kind in ('kb_extract', 'test_chat') and eval_set_id is null and cost_micro_usd > 0;
  create table public.guest_reply_assist_events (organization_id uuid not null, created_at timestamptz not null default now(), cost_micro_usd bigint not null default 0);
  create table public.guest_reply_candidate_runs (organization_id uuid not null, started_at timestamptz not null default now(), cost_micro_usd bigint not null default 0);
  grant select, insert, update, delete on public.ai_runs, public.ai_org_settings, public.guest_reply_assist_events, public.guest_reply_candidate_runs to service_role;

  -- Supabase 기본 권한: 새 표 · 함수는 anon · authenticated · service_role 에 전부 열린 채 만들어진다.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

  insert into public.organizations (id) values ('${ORG_A}'), ('${ORG_B}'), ('${ORG_EMPTY}');
  insert into auth.users (id) values ('${ANNA}'), ('${BEN}'), ('${CARL}'), ('${DUAL}'), ('${GONE}'), ('${FRESH}');
  insert into public.test_selected (user_id, organization_id) values
    ('${ANNA}', '${ORG_A}'), ('${BEN}', '${ORG_A}'), ('${GONE}', '${ORG_A}'),
    ('${CARL}', '${ORG_B}'), ('${DUAL}', '${ORG_A}'), ('${FRESH}', '${ORG_EMPTY}');
  insert into public.ai_org_settings (organization_id, enabled) values ('${ORG_A}', true);
`;

async function asUser<T>(db: Db, userId: string | null, run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.exec(userId ? `set request.jwt.claim.sub = '${userId}'` : "reset request.jwt.claim.sub");
  await db.exec(`set role ${userId ? "authenticated" : "anon"}`);
  try {
    return await run();
  } finally {
    await db.exec("reset role");
    await db.exec("reset request.jwt.claim.sub");
  }
}
async function asService<T>(db: Db, run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.exec("set role service_role");
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
}
async function errorCode(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  }
}
/** 한 거래 안에서 해 보고 되돌린다 — 데이터를 바꾸지 않는다. */
async function tryAs(db: Db, who: string | null | "service", sql: string) {
  const attempt = async () => {
    await db.exec("begin");
    try {
      return await errorCode(() => db.query(sql));
    } finally {
      await db.exec("rollback");
    }
  };
  return who === "service" ? asService(db, attempt) : asUser(db, who, attempt);
}

const vec = (first: number, second: number) => `[${[first, second, ...Array.from({ length: 1022 }, () => 0)].join(",")}]`;

async function openDb(): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const { vector } = await import(pathToFileURL(join(base, "vector/index.js")).href);
  const { pg_trgm } = await import(pathToFileURL(join(base, "contrib/pg_trgm.js")).href);
  const db = new PGlite({ extensions: { pg_trgm, vector } }) as Db;
  await db.exec(SCHEMA);
  return db;
}

describe("유라 채팅 표 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[yura-chat-sql] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다 — 파일 머리 주석의 설치 방법을 보세요.\n");
  });

  describe.runIf(Boolean(PGLITE_DIR))("적용 뒤", () => {
    let db: Db;
    const conv: Record<string, string> = {};

    /** service_role 로 대화를 만든다(서버가 쓰는 길). */
    async function newConversation(key: string, org: string, user: string, over: { title?: string; last?: string; archived?: boolean; favorite?: boolean } = {}) {
      const row = await asService(db, () =>
        db.query<{ id: string }>(
          `insert into public.yura_conversations (organization_id, user_id, title, last_message_at, archived_at, favorited_at)
           values ($1, $2, $3, $4, $5, $6) returning id`,
          [org, user, over.title ?? "", over.last ?? "2026-12-20T00:00:00Z", over.archived ? "2026-12-21T00:00:00Z" : null, over.favorite ? "2026-12-21T00:00:00Z" : null],
        ),
      );
      conv[key] = row.rows[0].id;
      return conv[key];
    }
    /** at 을 주면 그 시각의 글 — 목록 순서 검사가 시계 해상도에 흔들리지 않게. */
    const say = (key: string, org: string, user: string, role: string, content: string, at: string | null = null) =>
      asService(db, () =>
        db.query(
          `insert into public.yura_messages (conversation_id, organization_id, user_id, role, content, created_at) values ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()))`,
          [conv[key], org, user, role, content, at],
        ),
      );
    const remember = (key: string, org: string, user: string, summary: string, embedding: string | null) =>
      asService(db, () =>
        db.query(
          `insert into public.yura_memories (conversation_id, organization_id, user_id, summary, embedding, covers_until) values ($1, $2, $3, $4, $5, now())`,
          [conv[key], org, user, summary, embedding],
        ),
      );
    const visible = (user: string | null, table: string) =>
      asUser(db, user, async () => (await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`)).rows[0].n);

    beforeAll(async () => {
      db = await openDb();
      await db.exec(SQL);
      // 다시 돌려도 같다(재실행 안전).
      await db.exec(SQL);

      await newConversation("anna1", ORG_A, ANNA, { title: "청소 일정", last: "2026-12-20T01:00:00Z" });
      await newConversation("anna2", ORG_A, ANNA, { title: "예약 문의", last: "2026-12-20T03:00:00Z" });
      await newConversation("annaFav", ORG_A, ANNA, { title: "자주 묻는 것", last: "2026-12-19T00:00:00Z", favorite: true });
      await newConversation("annaOld", ORG_A, ANNA, { title: "지난 일", last: "2026-12-20T05:00:00Z", archived: true });
      await newConversation("ben1", ORG_A, BEN, { title: "벤의 대화" });
      await newConversation("carl1", ORG_B, CARL, { title: "다른 회사 대화" });
      await newConversation("dualA", ORG_A, DUAL, { title: "A 에서" });
      await newConversation("dualB", ORG_B, DUAL, { title: "B 에서" });
      await newConversation("gone1", ORG_A, GONE, { title: "떠날 사람" });

      await say("anna1", ORG_A, ANNA, "user", "오늘 체크아웃 청소가 몇 건인가요?", "2026-12-21T01:00:00Z");
      await say("anna1", ORG_A, ANNA, "assistant", "오늘 체크아웃 청소는 3건입니다.", "2026-12-21T01:00:05Z");
      await say("anna2", ORG_A, ANNA, "user", "今日のチェックインは何件ですか", "2026-12-21T02:00:00Z");
      await say("annaOld", ORG_A, ANNA, "user", "Late checkout fee is 100% off_today");
      await say("ben1", ORG_A, BEN, "user", "벤만 아는 청소 메모");
      await say("carl1", ORG_B, CARL, "user", "다른 회사 청소 이야기");
      await say("dualB", ORG_B, DUAL, "user", "B 회사 청소");
      await say("gone1", ORG_A, GONE, "user", "곧 지워질 글");

      await remember("anna1", ORG_A, ANNA, "청소 건수를 물었다", vec(1, 0));
      await remember("anna2", ORG_A, ANNA, "체크인 건수를 물었다", vec(0, 1));
      await remember("annaOld", ORG_A, ANNA, "임베딩 없는 기억", null);
      await remember("ben1", ORG_A, BEN, "벤의 기억", vec(1, 0));
      await remember("carl1", ORG_B, CARL, "다른 회사 기억", vec(1, 0));
      await remember("gone1", ORG_A, GONE, "떠날 사람의 기억", vec(1, 0));
    }, 120_000);

    it("RLS 가 켜져 있고 정책은 표마다 본인 읽기 + 고른 회사 제한 둘뿐", async () => {
      const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
        `select relname, relrowsecurity from pg_class where relname = any($1) order by 1`,
        [[...TABLES]],
      );
      expect(rls.rows.map((r) => r.relrowsecurity)).toEqual([true, true, true]);
      const policies = await db.query<{ tablename: string; cmd: string; permissive: string; roles: string }>(
        `select tablename, cmd, permissive, roles::text as roles from pg_policies where tablename = any($1) order by tablename, permissive`,
        [[...TABLES]],
      );
      expect(policies.rows).toHaveLength(6);
      for (const table of TABLES) {
        expect(policies.rows.filter((p) => p.tablename === table).map((p) => [p.cmd, p.permissive, p.roles])).toEqual([
          ["SELECT", "PERMISSIVE", "{authenticated}"],
          ["ALL", "RESTRICTIVE", "{authenticated}"],
        ]);
      }
    });

    it("같은 회사의 두 사람 — 서로의 대화 · 글 · 기억이 보이지 않는다", async () => {
      expect(await visible(ANNA, "yura_conversations")).toBe(4);
      expect(await visible(BEN, "yura_conversations")).toBe(1);
      expect(await visible(ANNA, "yura_messages")).toBe(4);
      expect(await visible(BEN, "yura_messages")).toBe(1);
      const benSees = await asUser(db, BEN, () => db.query<{ user_id: string }>(`select user_id from public.yura_conversations union select user_id from public.yura_messages`));
      expect(benSees.rows.map((r) => r.user_id)).toEqual([BEN]);
      const annaMemories = await asUser(db, ANNA, () => db.query<{ summary: string }>(`select summary from public.yura_memories order by summary`));
      expect(annaMemories.rows.map((r) => r.summary)).toEqual(["임베딩 없는 기억", "청소 건수를 물었다", "체크인 건수를 물었다"]);
    });

    it("두 회사 — 다른 회사 사람에게는 아무것도 보이지 않고, 두 회사에 속한 사람도 고른 회사 것만", async () => {
      const carl = await asUser(db, CARL, () => db.query<{ organization_id: string }>(`select distinct organization_id from public.yura_conversations`));
      expect(carl.rows.map((r) => r.organization_id)).toEqual([ORG_B]);
      const dual = await asUser(db, DUAL, () => db.query<{ title: string }>(`select title from public.yura_conversations`));
      expect(dual.rows.map((r) => r.title)).toEqual(["A 에서"]);
      expect(await visible(DUAL, "yura_messages")).toBe(0);
      await db.exec(`update public.test_selected set organization_id = '${ORG_B}' where user_id = '${DUAL}'`);
      const dualB = await asUser(db, DUAL, () => db.query<{ title: string }>(`select title from public.yura_conversations`));
      expect(dualB.rows.map((r) => r.title)).toEqual(["B 에서"]);
      await db.exec(`update public.test_selected set organization_id = '${ORG_A}' where user_id = '${DUAL}'`);
    });

    it("로그인하지 않은 사람은 표를 읽지 못한다", async () => {
      for (const table of TABLES) expect(await tryAs(db, null, `select 1 from public.${table}`)).toBe("42501");
    });

    it("빈 회사 — 첫날에도 오류 없이 빈 목록 · 빈 검색", async () => {
      for (const table of ["yura_conversations", "yura_messages"]) expect(await visible(FRESH, table)).toBe(0);
      const found = await asUser(db, FRESH, () => db.query(`select * from public.yura_conversation_search($1, $2)`, [ORG_EMPTY, "청소"]));
      expect(found.rows).toEqual([]);
      const memories = await asService(db, () => db.query(`select * from public.yura_memory_search($1, $2, $3::extensions.vector)`, [ORG_EMPTY, FRESH, vec(1, 0)]));
      expect(memories.rows).toEqual([]);
      const setting = await db.query(`select 1 from public.ai_org_settings where organization_id = $1`, [ORG_EMPTY]);
      expect(setting.rows).toEqual([]);
    });

    it("목록 — 보관한 대화는 빠지고, 즐겨찾기가 먼저, 그다음 마지막 글 최신순", async () => {
      const list = await asUser(db, ANNA, () =>
        db.query<{ title: string }>(
          `select title from public.yura_conversations where archived_at is null order by is_favorite desc, last_message_at desc, id desc`,
        ),
      );
      expect(list.rows.map((r) => r.title)).toEqual(["자주 묻는 것", "예약 문의", "청소 일정"]);
      const archived = await asUser(db, ANNA, () => db.query<{ title: string }>(`select title from public.yura_conversations where archived_at is not null`));
      expect(archived.rows.map((r) => r.title)).toEqual(["지난 일"]);
    });

    it("글을 넣으면 대화의 마지막 글 시각이 따라온다", async () => {
      const id = await newConversation("touch", ORG_A, BEN, { last: "2026-01-01T00:00:00Z" });
      await say("touch", ORG_A, BEN, "user", "안녕");
      const row = await db.query<{ fresh: boolean }>(`select last_message_at > '2026-06-01'::timestamptz as fresh from public.yura_conversations where id = $1`, [id]);
      expect(row.rows[0].fresh).toBe(true);
      await asService(db, () => db.query(`delete from public.yura_conversations where id = $1`, [id]));
    });

    it("사람(authenticated)은 쓰지 못한다 — 넣기 · 고치기 · 지우기 · 비우기 모두 권한 없음", async () => {
      for (const table of TABLES) {
        expect(await tryAs(db, ANNA, `delete from public.${table}`)).toBe("42501");
        expect(await tryAs(db, ANNA, `truncate public.${table} cascade`)).toBe("42501");
      }
      expect(await tryAs(db, ANNA, `insert into public.yura_conversations (organization_id, user_id) values ('${ORG_A}', '${ANNA}')`)).toBe("42501");
      expect(await tryAs(db, ANNA, `update public.yura_conversations set title = 'x'`)).toBe("42501");
      expect(await tryAs(db, ANNA, `update public.yura_messages set content = 'x'`)).toBe("42501");
      expect(await tryAs(db, ANNA, `update public.yura_memories set summary = 'x'`)).toBe("42501");
    });

    it("임베딩 칸은 사람에게 주지 않는다", async () => {
      expect(await tryAs(db, ANNA, `select embedding from public.yura_memories`)).toBe("42501");
      expect(await tryAs(db, ANNA, `select * from public.yura_memories`)).toBe("42501");
      expect(await tryAs(db, ANNA, `select id, summary, covers_until from public.yura_memories`)).toBeNull();
    });

    it("글 순서 번호 시퀀스는 아무도 직접 만지지 못한다 — 서버의 글 넣기는 그대로 된다", async () => {
      const seq = (await db.query<{ s: string }>(`select pg_get_serial_sequence('public.yura_messages', 'seq') as s`)).rows[0].s;
      expect(seq).toBe("public.yura_messages_seq_seq");
      for (const who of [ANNA, null, "service"] as const) {
        expect(await tryAs(db, who, `select nextval('${seq}')`)).toBe("42501");
        expect(await tryAs(db, who, `select setval('${seq}', 1)`)).toBe("42501");
        expect(await tryAs(db, who, `select last_value from ${seq}`)).toBe("42501");
      }
      // 넣기는 beforeAll 의 say() 가 service_role 로 이미 했다(시퀀스 권한 없이).
    });

    it("service_role 도 필요한 것만 — 비우기 · 주인 바꾸기 · 글 고치기/지우기는 안 된다", async () => {
      for (const table of TABLES) expect(await tryAs(db, "service", `truncate public.${table} cascade`)).toBe("42501");
      expect(await tryAs(db, "service", `update public.yura_conversations set user_id = '${BEN}'`)).toBe("42501");
      expect(await tryAs(db, "service", `update public.yura_conversations set organization_id = '${ORG_B}'`)).toBe("42501");
      expect(await tryAs(db, "service", `update public.yura_messages set content = 'x'`)).toBe("42501");
      expect(await tryAs(db, "service", `delete from public.yura_messages`)).toBe("42501");
      expect(await tryAs(db, "service", `update public.yura_conversations set title = 'x', archived_at = now(), favorited_at = now() where id = '${conv.anna1}'`)).toBeNull();
    });

    it("남의 대화에는 글 · 기억을 붙일 수 없다(회사 · 사람 · 대화가 함께 맞아야 한다)", async () => {
      const insert = (org: string, user: string) =>
        `insert into public.yura_messages (conversation_id, organization_id, user_id, role, content) values ('${conv.anna1}', '${org}', '${user}', 'user', 'x')`;
      expect(await tryAs(db, "service", insert(ORG_A, BEN))).toBe("23503");
      expect(await tryAs(db, "service", insert(ORG_B, ANNA))).toBe("23503");
      expect(await tryAs(db, "service", insert(ORG_A, ANNA))).toBeNull();
      expect(
        await tryAs(db, "service", `insert into public.yura_memories (conversation_id, organization_id, user_id, summary, covers_until) values ('${conv.dualA}', '${ORG_A}', '${ANNA}', 'x', now())`),
      ).toBe("23503");
      // 대화 하나에 기억은 한 줄.
      expect(
        await tryAs(db, "service", `insert into public.yura_memories (conversation_id, organization_id, user_id, summary, covers_until) values ('${conv.anna1}', '${ORG_A}', '${ANNA}', 'x', now())`),
      ).toBe("23505");
    });

    it("글의 종류 · 모양을 지킨다", async () => {
      const insert = (cols: string, values: string) =>
        `insert into public.yura_messages (conversation_id, organization_id, user_id, ${cols}) values ('${conv.anna1}', '${ORG_A}', '${ANNA}', ${values})`;
      expect(await tryAs(db, "service", insert("role, content", `'system', 'x'`))).toBe("23514");
      expect(await tryAs(db, "service", insert("role, content", `'user', ''`))).toBe("23514");
      expect(await tryAs(db, "service", insert("role, content, context", `'user', 'x', '[]'::jsonb`))).toBe("23514");
      expect(await tryAs(db, "service", insert("role, content, evidence", `'user', 'x', '{}'::jsonb`))).toBe("23514");
      expect(await tryAs(db, "service", insert("role, content, context", `'user', 'x', '{"kind":"reservation"}'::jsonb`))).toBeNull();
    });

    describe("내 대화 찾기", () => {
      type Hit = { conversation_id: string; title: string; title_hit: boolean; matched_message_id: string | null; snippet: string | null; archived_at: string | null };
      const search = (user: string, org: string, query: string) =>
        asUser(db, user, async () => (await db.query<Hit>(`select * from public.yura_conversation_search($1, $2)`, [org, query])).rows);

      it("한국어 · 일본어 · 영어 모두 글자 그대로 찾는다(띄어쓰기 없는 말 포함)", async () => {
        const ko = await search(ANNA, ORG_A, "청소");
        expect(ko.map((r) => r.title)).toEqual(["청소 일정"]);
        expect(ko[0].title_hit).toBe(true);
        expect(ko[0].snippet).toContain("청소");
        const ja = await search(ANNA, ORG_A, "チェックイン");
        expect(ja.map((r) => r.title)).toEqual(["예약 문의"]);
        expect(ja[0].title_hit).toBe(false);
        expect(ja[0].matched_message_id).not.toBeNull();
        const en = await search(ANNA, ORG_A, "CHECKOUT fee");
        expect(en.map((r) => r.title)).toEqual(["지난 일"]);
        expect(en[0].archived_at).not.toBeNull();
      });

      it("남의 대화 · 다른 회사 대화는 나오지 않는다", async () => {
        expect((await search(BEN, ORG_A, "청소")).map((r) => r.title)).toEqual(["벤의 대화"]);
        expect(await search(ANNA, ORG_B, "청소")).toEqual([]);
        expect(await search(CARL, ORG_A, "청소")).toEqual([]);
        expect((await search(CARL, ORG_B, "청소")).map((r) => r.title)).toEqual(["다른 회사 대화"]);
      });

      it("%, _ 는 보통 글자 — 빈 검색어는 아무것도 찾지 않는다", async () => {
        expect(await search(ANNA, ORG_A, "%")).toHaveLength(1);
        expect((await search(ANNA, ORG_A, "100% off_today")).map((r) => r.title)).toEqual(["지난 일"]);
        expect(await search(ANNA, ORG_A, "off-today")).toEqual([]);
        expect(await search(ANNA, ORG_A, "   ")).toEqual([]);
        expect(await search(ANNA, ORG_A, "_")).toHaveLength(1);
      });

      it("service_role · 로그인하지 않은 사람은 부르지 못한다", async () => {
        expect(await tryAs(db, "service", `select * from public.yura_conversation_search('${ORG_A}', '청소')`)).toBe("42501");
        expect(await tryAs(db, null, `select * from public.yura_conversation_search('${ORG_A}', '청소')`)).toBe("42501");
      });
    });

    describe("내 기억에서 가까운 것", () => {
      const near = (org: string, user: string, embedding: string, exclude: string | null = null) =>
        asService(db, async () =>
          (await db.query<{ summary: string; similarity: number }>(`select summary, similarity from public.yura_memory_search($1, $2, $3::extensions.vector, 5, $4)`, [org, user, embedding, exclude])).rows,
        );

      it("그 회사의 그 사람 것만, 가까운 순서로 — 임베딩 없는 줄은 뺀다", async () => {
        const rows = await near(ORG_A, ANNA, vec(1, 0));
        expect(rows.map((r) => r.summary)).toEqual(["청소 건수를 물었다", "체크인 건수를 물었다"]);
        expect(rows[0].similarity).toBeCloseTo(1, 5);
        expect(rows[1].similarity).toBeCloseTo(0, 5);
        expect(await near(ORG_B, ANNA, vec(1, 0))).toEqual([]);
        expect((await near(ORG_A, BEN, vec(1, 0))).map((r) => r.summary)).toEqual(["벤의 기억"]);
      });

      it("지금 열어 둔 대화는 뺄 수 있다", async () => {
        expect((await near(ORG_A, ANNA, vec(1, 0), conv.anna1)).map((r) => r.summary)).toEqual(["체크인 건수를 물었다"]);
      });

      it("사람(authenticated)은 부르지 못한다", async () => {
        expect(await tryAs(db, ANNA, `select * from public.yura_memory_search('${ORG_A}', '${ANNA}', '${vec(1, 0)}'::extensions.vector)`)).toBe("42501");
      });
    });

    describe("회사 설정 · 사용량", () => {
      it("유라 기억은 기본 켜짐", async () => {
        const row = await db.query<{ yura_memory_enabled: boolean }>(`select yura_memory_enabled from public.ai_org_settings where organization_id = $1`, [ORG_A]);
        expect(row.rows[0].yura_memory_enabled).toBe(true);
      });

      it("유라 사용도 회사 한도에 센다 — 예약은 product 'yura' 로 남고, 한도를 넘으면 예약하지 않는다", async () => {
        const since = "2026-01-01T00:00:00Z";
        const reserve = (kind: string, cap: number) =>
          asService(db, async () => (await db.query<{ id: string | null }>(`select public.ai_run_reserve($1, $2, $3, $4, $5, $6) as id`, [ORG_A, kind, since, cap, 1_000_000, 300])).rows[0].id);
        const chat = await reserve("yura_chat", 1000);
        const memory = await reserve("yura_memory", 1000);
        const test = await reserve("test_chat", 1000);
        expect([chat, memory, test].every(Boolean)).toBe(true);
        const rows = await db.query<{ kind: string; product: string }>(`select kind, product from public.ai_runs where id = any($1) order by kind`, [[chat, memory, test]]);
        expect(rows.rows).toEqual([
          { kind: "test_chat", product: "guest_message" },
          { kind: "yura_chat", product: "yura" },
          { kind: "yura_memory", product: "yura" },
        ]);
        const cost = await asService(db, () => db.query<{ org: string; all: string }>(`select public.guest_reply_assist_cost_since_org($1, $2)::text as org, public.guest_reply_assist_cost_since($2)::text as all`, [ORG_A, since]));
        expect(cost.rows[0]).toEqual({ org: "900", all: "900" });
        expect(await reserve("yura_chat", 1000)).toBeNull();
        expect(await tryAs(db, "service", `select public.ai_run_reserve('${ORG_A}', 'draft', now(), 1, 1, 1)`)).toBe("22023");
        expect(await tryAs(db, ANNA, `select public.ai_run_reserve('${ORG_A}', 'yura_chat', now(), 1, 1, 1)`)).toBe("42501");

        // 사용 기록을 지워도 글은 남는다(가리키는 값만 비운다).
        await asService(db, () => db.query(`insert into public.yura_messages (conversation_id, organization_id, user_id, role, content, ai_run_id) values ($1, $2, $3, 'assistant', '답', $4)`, [conv.ben1, ORG_A, BEN, chat]));
        await db.query(`delete from public.ai_runs where id = $1`, [chat]);
        const kept = await db.query<{ ai_run_id: string | null; organization_id: string }>(`select ai_run_id, organization_id from public.yura_messages where content = '답'`);
        expect(kept.rows).toEqual([{ ai_run_id: null, organization_id: ORG_A }]);
      });
    });

    describe("지우기", () => {
      it("대화를 지우면 글 · 기억이 같이 지워진다 — 다른 대화는 그대로", async () => {
        const count = async (table: string, id: string) => (await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where conversation_id = $1`, [id])).rows[0].n;
        expect([await count("yura_messages", conv.anna1), await count("yura_memories", conv.anna1)]).toEqual([2, 1]);
        await asService(db, () => db.query(`delete from public.yura_conversations where id = $1 and organization_id = $2 and user_id = $3`, [conv.anna1, ORG_A, ANNA]));
        expect([await count("yura_messages", conv.anna1), await count("yura_memories", conv.anna1)]).toEqual([0, 0]);
        expect([await count("yura_messages", conv.anna2), await count("yura_memories", conv.anna2)]).toEqual([1, 1]);
        expect(await visible(BEN, "yura_conversations")).toBe(1);
      });

      it("기억 지우기 함수 — 내 것이 아니면 false, 아무것도 바뀌지 않는다", async () => {
        const memory = (await db.query<{ id: string }>(`select id from public.yura_memories where conversation_id = $1`, [conv.anna2])).rows[0].id;
        const forget = (org: string, user: string) =>
          asService(db, async () => (await db.query<{ ok: boolean }>(`select public.yura_memory_forget($1, $2, $3) as ok`, [org, user, memory])).rows[0].ok);
        expect(await forget(ORG_A, BEN)).toBe(false);
        expect(await forget(ORG_B, ANNA)).toBe(false);
        const state = await db.query<{ n: number; cleared: string | null }>(
          `select (select count(*)::int from public.yura_memories where id = $1) as n, memory_cleared_at as cleared from public.yura_conversations where id = $2`,
          [memory, conv.anna2],
        );
        expect(state.rows[0]).toEqual({ cleared: null, n: 1 });
      });

      it("기억 지우기 함수 — 기억을 지우고 대화에 지운 시각을 남긴다(한 번에). 대화 · 글은 남는다", async () => {
        const memory = (await db.query<{ id: string }>(`select id from public.yura_memories where conversation_id = $1`, [conv.anna2])).rows[0].id;
        const call = () => asService(db, async () => (await db.query<{ ok: boolean }>(`select public.yura_memory_forget($1, $2, $3) as ok`, [ORG_A, ANNA, memory])).rows[0].ok);
        expect(await call()).toBe(true);
        const state = await db.query<{ memories: number; messages: number; cleared: boolean }>(
          `select (select count(*)::int from public.yura_memories where conversation_id = c.id) as memories,
                  (select count(*)::int from public.yura_messages where conversation_id = c.id) as messages,
                  c.memory_cleared_at is not null as cleared
             from public.yura_conversations c where c.id = $1`,
          [conv.anna2],
        );
        expect(state.rows[0]).toEqual({ cleared: true, memories: 0, messages: 1 });
        // 이미 지운 기억은 false.
        expect(await call()).toBe(false);
      });

      it("기억 지우기 함수 — 시각을 남기지 못하면 기억도 그대로 남는다(통째로 되돌림)", async () => {
        const memory = (await db.query<{ id: string }>(`select id from public.yura_memories where conversation_id = $1`, [conv.ben1])).rows[0].id;
        // 대화 고치기를 실패하게 만든다(시험용 트리거).
        await db.exec(`
          create function public.test_block_clear() returns trigger language plpgsql as $f$ begin raise exception 'blocked' using errcode = 'P0001'; end $f$;
          create trigger test_block_clear before update of memory_cleared_at on public.yura_conversations for each row execute function public.test_block_clear();
        `);
        try {
          // 바깥 트랜잭션 없이 부른다 — 되돌리는 것은 함수 호출(문장 하나) 자체여야 한다.
          const code = await asService(db, () => errorCode(() => db.query(`select public.yura_memory_forget($1, $2, $3)`, [ORG_A, BEN, memory])));
          expect(code).toBe("P0001");
          const left = await db.query<{ n: number }>(`select count(*)::int as n from public.yura_memories where id = $1`, [memory]);
          expect(left.rows[0].n).toBe(1);
        } finally {
          await db.exec(`drop trigger test_block_clear on public.yura_conversations; drop function public.test_block_clear();`);
        }
      });

      it("기억 지우기 함수는 서버만 부른다", async () => {
        const call = `select public.yura_memory_forget('${ORG_A}', '${ANNA}', '${conv.anna1}')`;
        expect(await tryAs(db, ANNA, call)).toBe("42501");
        expect(await tryAs(db, null, call)).toBe("42501");
      });

      it("계정을 지우면 그 사람의 대화 · 글 · 기억이 모두 지워진다", async () => {
        await db.query(`delete from auth.users where id = $1`, [GONE]);
        for (const table of TABLES) {
          const left = await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where user_id = $1`, [GONE]);
          expect(left.rows[0].n).toBe(0);
        }
        expect(await visible(BEN, "yura_conversations")).toBe(1);
      });

      it("회사를 지우면 그 회사의 것이 모두 지워진다", async () => {
        await db.query(`delete from public.organizations where id = $1`, [ORG_B]);
        for (const table of TABLES) {
          const left = await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where organization_id = $1`, [ORG_B]);
          expect(left.rows[0].n).toBe(0);
        }
      });
    });
  });
});
