import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 「유라에게 묻기」 Y3 — 기억 저장 함수(yura_memory_upsert) · 기억 지우기 함수 잠금 순서 고침(yura_memory_forget). 202701270101.
 * 문서: docs/product/51b-yura-chat-design.md §10
 *
 * PGlite 설치 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛰고 경고 줄을 남긴다) — Y1 · Y2 검사와 같다.
 */

const read = (file: string) => readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8");
const Y1 = read("202701250101_yura_chat_y1.sql");
const Y2 = read("202701250201_yura_chat_y2.sql");
const FILE = "202701270101_yura_chat_y3.sql";
const SQL = read(FILE);
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const SIGNATURE = "public.yura_memory_upsert(uuid, uuid, uuid, text, extensions.vector, text, timestamptz, timestamptz)";
const FORGET = "public.yura_memory_forget(uuid, uuid, uuid)";

describe("유라 Y3 — 파일", () => {
  it("회사 · 사람 데이터를 넣지 않는다 · 표를 바꾸지 않는다(함수만)", () => {
    expect(CODE.replace(/create or replace function[\s\S]*?\$\$;/g, "")).not.toMatch(/\b(insert into|alter table|create table|drop |delete from|update public)\b/i);
  });
  it("TRUNCATE · 전체 권한을 주지 않는다 — 실행은 service_role 만", () => {
    const grants = CODE.match(/\bgrant [^;]*;/gi) ?? [];
    expect(grants).toHaveLength(2);
    for (const grant of grants) expect(grant).not.toMatch(/truncate|\ball\b|authenticated|anon|public\b(?!\.)/i);
    expect(CODE).toContain(`revoke all on function ${SIGNATURE} from public, anon, authenticated;`);
    expect(CODE).toContain(`grant execute on function ${SIGNATURE} to service_role;`);
    expect(CODE).toContain(`revoke all on function ${FORGET} from public, anon, authenticated;`);
    expect(CODE).toContain(`grant execute on function ${FORGET} to service_role;`);
  });
  it("함수는 둘(저장 · 지우기) · 잠금을 오래 기다리지 않는다 — invoker · search_path 는 아래 DB 검사가 실제로 읽는다", () => {
    const functions = CODE.match(/create or replace function[\s\S]*?\$\$;?/g) ?? [];
    expect(functions).toHaveLength(2);
    expect(CODE).toContain("set local lock_timeout = '5s';");
  });
  it("넣기 · 고치기는 한 문장(on conflict)이고, 더 새 요약일 때만 고친다", () => {
    expect(CODE).toMatch(/on conflict \(conversation_id\) do update[\s\S]*where m\.covers_until < excluded\.covers_until;/);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
/** 설정 줄이 없는 회사 — 기본값(80% · 하루 50번)으로 읽어야 한다. */
const ORG_EMPTY = "00000000-0000-4000-8000-00000000000e";
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const CARL = "10000000-0000-4000-8000-000000000003";
/** A 회사에는 있고 B 회사에서는 빠진(removed) 사람. */
const DUAL = "10000000-0000-4000-8000-000000000004";
/** A 회사에서 빠진 사람. */
const GONE = "10000000-0000-4000-8000-000000000005";
const FRESH = "10000000-0000-4000-8000-000000000006";
/** A 회사에서 정지된 사람 · 초대 중인 사람 — 질문은 못 하지만 대화는 지우지 않는다. */
const SUSP = "10000000-0000-4000-8000-000000000007";
const INVITED = "10000000-0000-4000-8000-000000000008";
/** 계정을 지워 볼 사람. */
const LEAVER = "10000000-0000-4000-8000-000000000009";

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
  create function public.selected_organization_ids() returns uuid[] language sql stable security definer set search_path = '' as
    $f$ select '{}'::uuid[] $f$;
  create function public.set_updated_at() returns trigger language plpgsql as
    $f$ begin new.updated_at = now(); return new; end $f$;

  create type public.membership_status as enum ('invited', 'active', 'suspended', 'removed');
  create table public.memberships (
    organization_id uuid not null references public.organizations (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    status public.membership_status not null default 'active',
    unique (organization_id, user_id)
  );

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
    decision_reasons text[] not null default '{}'::text[],
    created_at timestamptz not null default now(),
    constraint ai_runs_id_org_key unique (id, organization_id),
    constraint ai_runs_kind_check check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval', 'test_chat'))
  );
  create table public.guest_reply_assist_events (organization_id uuid not null, created_at timestamptz not null default now(), cost_micro_usd bigint not null default 0);
  create table public.guest_reply_candidate_runs (organization_id uuid not null, started_at timestamptz not null default now(), cost_micro_usd bigint not null default 0);
  grant select, insert, update, delete on public.ai_runs, public.ai_org_settings, public.guest_reply_assist_events, public.guest_reply_candidate_runs, public.memberships to service_role;

  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

  insert into public.organizations (id) values ('${ORG_A}'), ('${ORG_B}'), ('${ORG_EMPTY}');
  insert into auth.users (id) values ('${ANNA}'), ('${BEN}'), ('${CARL}'), ('${DUAL}'), ('${GONE}'), ('${FRESH}'), ('${SUSP}'), ('${INVITED}'), ('${LEAVER}');
  insert into public.memberships (organization_id, user_id, status) values
    ('${ORG_A}', '${ANNA}', 'active'), ('${ORG_A}', '${BEN}', 'active'), ('${ORG_A}', '${GONE}', 'removed'),
    ('${ORG_B}', '${CARL}', 'active'), ('${ORG_A}', '${DUAL}', 'active'), ('${ORG_B}', '${DUAL}', 'removed'),
    ('${ORG_EMPTY}', '${FRESH}', 'active'), ('${ORG_A}', '${SUSP}', 'suspended'), ('${ORG_A}', '${INVITED}', 'invited'),
    ('${ORG_A}', '${LEAVER}', 'active');
  insert into public.ai_org_settings (organization_id, enabled) values ('${ORG_A}', true), ('${ORG_B}', true);
`;

async function asRole<T>(db: Db, role: "service_role" | "authenticated" | "anon", run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.exec(`set role ${role}`);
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

async function openDb(): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const { vector } = await import(pathToFileURL(join(base, "vector/index.js")).href);
  const { pg_trgm } = await import(pathToFileURL(join(base, "contrib/pg_trgm.js")).href);
  const db = new PGlite({ extensions: { pg_trgm, vector } }) as Db;
  await db.exec(SCHEMA);
  return db;
}


const VEC = (value: number) => `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? value : 0.01)).join(",")}]`;
const T = (minute: number) => `2026-12-22T03:${String(minute).padStart(2, "0")}:00.123456+00:00`;
type MemoryRow = { summary: string; covers_until: string; embed_model: string | null; has_embedding: boolean; organization_id: string; user_id: string };

describe("유라 Y3 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[yura-chat-y3-sql] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다 — Y1 검사 파일 머리 주석의 설치 방법을 보세요.\n");
  });

  describe.runIf(Boolean(PGLITE_DIR))("적용 뒤", () => {
    let db: Db;
    let conv: string;

    const converse = async (org: string, user: string) =>
      (await db.query<{ id: string }>(`insert into public.yura_conversations (organization_id, user_id) values ($1, $2) returning id`, [org, user])).rows[0].id;
    const upsert = async (
      org: string,
      user: string,
      conversation: string,
      minute: number,
      over: { summary?: string; embedding?: string | null; model?: string | null; role?: "service_role" | "authenticated" | "anon"; expected?: string | null; covers?: string } = {},
    ) => {
      // 「읽을 때 본 지운 시각」 — 따로 주지 않으면 지금 값(= 그 사이 지우기가 없었던 보통 흐름).
      const expected = "expected" in over ? over.expected : await clearedAt(conversation);
      return asRole(db, over.role ?? "service_role", async () =>
        (
          await db.query<{ ok: boolean }>(`select public.yura_memory_upsert($1, $2, $3, $4, $5::extensions.vector, $6, $7::timestamptz, $8::timestamptz) as ok`, [
            org,
            user,
            conversation,
            over.summary ?? `요약 ${minute}`,
            "embedding" in over ? over.embedding : VEC(0.5),
            "model" in over ? over.model : "voyage-test",
            over.covers ?? T(minute),
            expected,
          ])
        ).rows[0].ok,
      );
    };
    const clearedAt = async (conversation: string) =>
      (await db.query<{ t: string | null }>(`select memory_cleared_at::text as t from public.yura_conversations where id = $1`, [conversation])).rows[0]?.t ?? null;
    const forget = (org: string, user: string, memoryId: string) =>
      asRole(db, "service_role", async () => (await db.query<{ ok: boolean }>(`select public.yura_memory_forget($1, $2, $3) as ok`, [org, user, memoryId])).rows[0].ok);
    const memoryId = async (conversation: string) => (await db.query<{ id: string }>(`select id from public.yura_memories where conversation_id = $1`, [conversation])).rows[0].id;
    const body = async (name: string) =>
      (await db.query<{ src: string }>(`select lower(p.prosrc) as src from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [name])).rows.map((r) => r.src);
    const rows = async (conversation: string) =>
      (
        await db.query<MemoryRow>(
          `select summary, covers_until::text, embed_model, embedding is not null as has_embedding, organization_id, user_id from public.yura_memories where conversation_id = $1`,
          [conversation],
        )
      ).rows;

    beforeAll(async () => {
      db = await openDb();
      await db.exec(Y1);
      await db.exec(Y2);
      await db.exec(SQL);
      // 다시 돌려도 같다(재실행 안전).
      await db.exec(SQL);
    });
    beforeEach(async () => {
      await db.exec(`delete from public.yura_conversations`);
      conv = await converse(ORG_A, ANNA);
    });

    it("처음이면 줄을 만든다 — 회사 · 사람 · 임베딩 · 모델이 그대로 들어간다", async () => {
      expect(await upsert(ORG_A, ANNA, conv, 1)).toBe(true);
      const saved = await rows(conv);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ embed_model: "voyage-test", has_embedding: true, organization_id: ORG_A, summary: "요약 1", user_id: ANNA });
    });

    it("더 새 요약이면 같은 줄을 고친다 — 줄은 하나뿐", async () => {
      await upsert(ORG_A, ANNA, conv, 1);
      expect(await upsert(ORG_A, ANNA, conv, 3)).toBe(true);
      const saved = await rows(conv);
      expect(saved).toHaveLength(1);
      expect(saved[0].summary).toBe("요약 3");
    });

    it("늦게 끝난 옛 요약(같은 시각 포함)은 새 요약을 덮지 못한다", async () => {
      await upsert(ORG_A, ANNA, conv, 3);
      expect(await upsert(ORG_A, ANNA, conv, 1)).toBe(false);
      expect(await upsert(ORG_A, ANNA, conv, 3, { summary: "같은 시각 다른 요약" })).toBe(false);
      const saved = await rows(conv);
      expect(saved).toHaveLength(1);
      expect(saved[0].summary).toBe("요약 3");
    });

    // PGlite 는 연결이 하나라 두 호출이 실제로 겹치지 않는다 — 여기서는 「끝나는 순서」만 본다. 잠금 순서는 아래 함수 본문 검사가 본다.
    it("두 요약이 어느 순서로 끝나도 줄 하나 · 새 요약이 남는다(순서만 확인 — 진짜 동시 실행은 아니다)", async () => {
      for (const order of [[1, 2], [2, 1]]) {
        await db.exec(`delete from public.yura_memories`);
        await Promise.all(order.map((minute) => upsert(ORG_A, ANNA, conv, minute)));
        const saved = await rows(conv);
        expect(saved).toHaveLength(1);
        expect(saved[0].summary).toBe("요약 2");
      }
    });

    it("남의 대화에는 쓰지 못한다 — 다른 사람 · 다른 회사 · 없는 대화", async () => {
      expect(await upsert(ORG_A, BEN, conv, 1)).toBe(false);
      expect(await upsert(ORG_B, ANNA, conv, 1)).toBe(false);
      expect(await upsert(ORG_B, CARL, conv, 1)).toBe(false);
      expect(await upsert(ORG_A, ANNA, "20000000-0000-4000-8000-00000000dead", 1)).toBe(false);
      expect(await rows(conv)).toEqual([]);
    });

    it("「기억 지우기」 시각보다 뒤가 아닌 요약은 쓰지 않는다 — 지운 기억이 되살아나지 않는다", async () => {
      await db.query(`update public.yura_conversations set memory_cleared_at = $2::timestamptz where id = $1`, [conv, T(5)]);
      expect(await upsert(ORG_A, ANNA, conv, 4)).toBe(false);
      expect(await upsert(ORG_A, ANNA, conv, 5)).toBe(false);
      expect(await rows(conv)).toEqual([]);
      expect(await upsert(ORG_A, ANNA, conv, 6)).toBe(true);
      expect((await rows(conv))[0].summary).toBe("요약 6");
    });

    it("지우기 함수(yura_memory_forget) 뒤에 도착한, 지우기 전 글의 요약은 거절된다", async () => {
      await upsert(ORG_A, ANNA, conv, 1);
      expect(await forget(ORG_A, ANNA, await memoryId(conv))).toBe(true);
      expect(await rows(conv)).toEqual([]);
      // 지우기는 실제 시계 시각을 남긴다 — 시험의 T(…)(2026-12-22)는 실제 시계보다 앞이거나 뒤일 수 있어, 지운 시각을 읽어 그 앞 시각으로 부른다.
      const before = (await db.query<{ t: string }>(`select (memory_cleared_at - interval '1 second')::text as t from public.yura_conversations where id = $1`, [conv])).rows[0].t;
      expect(await upsert(ORG_A, ANNA, conv, 0, { covers: before, embedding: null, model: null, summary: "늦은 요약" })).toBe(false);
      expect(await rows(conv)).toEqual([]);
    });

    it("읽을 때 본 지운 시각과 지금 값이 다르면 쓰지 않는다 — 읽기와 저장 사이의 「기억 지우기」를 놓치지 않는다", async () => {
      await upsert(ORG_A, ANNA, conv, 1);
      // 요약 작업이 글을 읽었다(그때 지운 시각 = 없음) → 그 사이 사용자가 기억을 지웠다 → 요약이 늦게 도착한다.
      const seen = await clearedAt(conv);
      expect(seen).toBeNull();
      expect(await forget(ORG_A, ANNA, await memoryId(conv))).toBe(true);
      // 덮은 시각이 지운 시각보다 한참 뒤여도(시계 차이 · 같은 거래 시각) 거절해야 한다.
      const later = (await db.query<{ t: string }>(`select (memory_cleared_at + interval '1 hour')::text as t from public.yura_conversations where id = $1`, [conv])).rows[0].t;
      expect(await upsert(ORG_A, ANNA, conv, 0, { covers: later, expected: seen })).toBe(false);
      expect(await upsert(ORG_A, ANNA, conv, 0, { covers: later, expected: T(1) })).toBe(false);
      expect(await rows(conv)).toEqual([]);
      // 지운 뒤에 다시 읽은(= 새 지운 시각을 본) 요약은 들어간다.
      expect(await upsert(ORG_A, ANNA, conv, 0, { covers: later, expected: await clearedAt(conv) })).toBe(true);
      // 지운 적이 없는데 「지운 시각을 봤다」고 해도 다르면 거절.
      const fresh = await converse(ORG_A, ANNA);
      expect(await upsert(ORG_A, ANNA, fresh, 1, { expected: T(0) })).toBe(false);
    });

    it("지우기는 거래 시작 시각이 아니라 실제 시계 시각을 남긴다 — 긴 거래 안에서도 그 전에 쓴 글보다 뒤다", async () => {
      await upsert(ORG_A, ANNA, conv, 1);
      const id = await memoryId(conv);
      await db.exec("begin");
      try {
        await db.query(`insert into public.yura_messages (organization_id, user_id, conversation_id, role, content, created_at) values ($1, $2, $3, 'user', '지우기 직전 글', clock_timestamp())`, [ORG_A, ANNA, conv]);
        await db.query(`select pg_sleep(0.02)`);
        await db.query(`select public.yura_memory_forget($1, $2, $3)`, [ORG_A, ANNA, id]);
        const check = (
          await db.query<{ after_start: boolean; after_message: boolean }>(
            `select c.memory_cleared_at > now() as after_start,
                    c.memory_cleared_at > (select max(m.created_at) from public.yura_messages m where m.conversation_id = c.id) as after_message
               from public.yura_conversations c where c.id = $1`,
            [conv],
          )
        ).rows[0];
        expect(check).toEqual({ after_message: true, after_start: true });
      } finally {
        await db.exec("rollback");
      }
    });

    it("지우기 함수: 내 기억만 지우고(true), 남의 것 · 없는 것은 false — 이름 · 인자 · 돌려주는 값은 Y1 그대로", async () => {
      await upsert(ORG_A, ANNA, conv, 1);
      const id = await memoryId(conv);
      expect(await forget(ORG_A, BEN, id)).toBe(false);
      expect(await forget(ORG_B, ANNA, id)).toBe(false);
      expect(await forget(ORG_A, ANNA, "20000000-0000-4000-8000-00000000dead")).toBe(false);
      expect(await rows(conv)).toHaveLength(1);
      expect(await clearedAt(conv)).toBeNull();
      expect(await forget(ORG_A, ANNA, id)).toBe(true);
      expect(await rows(conv)).toEqual([]);
      expect(await clearedAt(conv)).not.toBeNull();
      expect(await forget(ORG_A, ANNA, id)).toBe(false);
      const shape = (await db.query<{ args: string; result: string }>(`select pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'yura_memory_forget'`)).rows;
      expect(shape).toEqual([{ args: "p_organization_id uuid, p_user_id uuid, p_memory_id uuid", result: "boolean" }]);
    });

    it("잠금 순서(함수 본문): 저장 · 지우기 모두 대화 줄을 먼저 잡고 기억 줄을 건드린다 — 서로 반대로 잡아 멈추는 일이 없다", async () => {
      const [save] = await body("yura_memory_upsert");
      const [erase] = await body("yura_memory_forget");
      // 함수가 겹쳐 정의되지 않았다(옛 인자 모양이 남아 있지 않다).
      expect(await body("yura_memory_upsert")).toHaveLength(1);
      expect(await body("yura_memory_forget")).toHaveLength(1);
      const at = (src: string, needle: RegExp) => src.search(needle);
      // 저장: 대화 줄 잠금(for share) → 기억 줄 쓰기.
      const saveLock = at(save, /from public\.yura_conversations[\s\S]*?for share/);
      expect(saveLock).toBeGreaterThanOrEqual(0);
      expect(at(save, /insert into public\.yura_memories/)).toBeGreaterThan(saveLock);
      // 지우기: 대화 줄 잠금(for no key update) → 기억 줄 지우기 → 대화 줄 고치기. 잠금 앞에는 기억 줄을 잠그는 문장이 없다.
      const eraseLock = at(erase, /from public\.yura_conversations[\s\S]*?for no key update/);
      const eraseDelete = at(erase, /delete from public\.yura_memories/);
      const eraseUpdate = at(erase, /update public\.yura_conversations/);
      expect(eraseLock).toBeGreaterThanOrEqual(0);
      expect(eraseDelete).toBeGreaterThan(eraseLock);
      expect(eraseUpdate).toBeGreaterThan(eraseDelete);
      expect(erase.slice(0, eraseLock)).not.toMatch(/delete from|update public|for update|for share|for key share/);
      expect(erase).toContain("clock_timestamp()");
      expect(erase).not.toMatch(/\bnow\(\)/);
    });

    it("두 함수 모두 부른 사람 권한(security invoker) · 빈 search_path — pg_proc 을 직접 읽는다", async () => {
      const found = (
        await db.query<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>(
          `select p.proname, p.prosecdef, p.proconfig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('yura_memory_upsert', 'yura_memory_forget') order by p.proname`,
        )
      ).rows;
      expect(found.map((f) => f.proname)).toEqual(["yura_memory_forget", "yura_memory_upsert"]);
      for (const fn of found) {
        expect(fn.prosecdef).toBe(false);
        expect(fn.proconfig).toHaveLength(1);
        expect(fn.proconfig![0]).toMatch(/^search_path=(""|'')?$/);
      }
    });

    it("실행 권한: service_role 만 — has_function_privilege 로 읽는다(PUBLIC 포함)", async () => {
      for (const signature of [SIGNATURE, FORGET]) {
        const granted = (
          await db.query<{ service: boolean; authenticated: boolean; anon: boolean; everyone: boolean }>(
            `select has_function_privilege('service_role', $1, 'execute') as service,
                    has_function_privilege('authenticated', $1, 'execute') as authenticated,
                    has_function_privilege('anon', $1, 'execute') as anon,
                    exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = $1::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') as everyone`,
            [signature],
          )
        ).rows[0];
        expect(granted).toEqual({ anon: false, authenticated: false, everyone: false, service: true });
      }
    });

    it("Y3 적용 뒤에도 사람(authenticated) · 익명은 임베딩 칸을 읽지 못한다 — 42501", async () => {
      await upsert(ORG_A, ANNA, conv, 1);
      for (const role of ["authenticated", "anon"] as const) {
        expect(await errorCode(() => asRole(db, role, () => db.query(`select embedding from public.yura_memories`)))).toBe("42501");
        expect(await errorCode(() => asRole(db, role, () => db.query(`select * from public.yura_memories`)))).toBe("42501");
      }
    });

    it("지금 그 회사의 일하는 구성원(active)이 아니면 저장하지 않는다 — 빠진 사람 · 멈춘 사람 · 다른 회사에서만 일하는 사람", async () => {
      // GONE: A 회사에서 빠짐(removed). SUSP: A 회사에서 멈춤(suspended). DUAL: A 회사는 일하는 중, B 회사에서는 빠짐.
      const gone = await converse(ORG_A, GONE);
      const susp = await converse(ORG_A, SUSP);
      const dualA = await converse(ORG_A, DUAL);
      const dualB = await converse(ORG_B, DUAL);
      expect(await upsert(ORG_A, GONE, gone, 1)).toBe(false);
      expect(await upsert(ORG_A, SUSP, susp, 1)).toBe(false);
      expect(await upsert(ORG_B, DUAL, dualB, 1)).toBe(false);
      expect(await rows(gone)).toEqual([]);
      expect(await rows(susp)).toEqual([]);
      expect(await rows(dualB)).toEqual([]);
      // 같은 사람이라도 일하는 회사의 대화에는 저장된다 — 회사마다 따로 본다.
      expect(await upsert(ORG_A, DUAL, dualA, 1)).toBe(true);
      expect((await rows(dualA))[0]).toMatchObject({ organization_id: ORG_A, user_id: DUAL });
      // 요약을 만드는 사이에 빠진 사람: 저장 순간에 거절된다.
      await db.query(`update public.memberships set status = 'removed' where organization_id = $1 and user_id = $2`, [ORG_A, DUAL]);
      try {
        expect(await upsert(ORG_A, DUAL, dualA, 2)).toBe(false);
        expect((await rows(dualA))[0].summary).toBe("요약 1");
      } finally {
        await db.query(`update public.memberships set status = 'active' where organization_id = $1 and user_id = $2`, [ORG_A, DUAL]);
      }
    });

    it("임베딩이 없어도 요약은 저장한다(모델 이름도 비운다) — 그 줄은 검색에 안 나오고, 다음 요약이 채운다", async () => {
      expect(await upsert(ORG_A, ANNA, conv, 1, { embedding: null })).toBe(true);
      expect((await rows(conv))[0]).toMatchObject({ embed_model: null, has_embedding: false, summary: "요약 1" });
      const other = await converse(ORG_A, ANNA);
      const search = () =>
        asRole(db, "service_role", async () =>
          (await db.query<{ summary: string }>(`select summary from public.yura_memory_search($1, $2, $3::extensions.vector, 3, $4)`, [ORG_A, ANNA, VEC(0.5), other])).rows.map((r) => r.summary),
        );
      expect(await search()).toEqual([]);
      await upsert(ORG_A, ANNA, conv, 2);
      expect(await search()).toEqual(["요약 2"]);
    });

    it("저장한 기억은 주인만 찾는다 — 지금 대화 · 다른 사람 · 다른 회사에는 안 나온다", async () => {
      const benConv = await converse(ORG_A, BEN);
      const carlConv = await converse(ORG_B, CARL);
      await upsert(ORG_A, ANNA, conv, 1, { summary: "안나 기억" });
      await upsert(ORG_A, BEN, benConv, 1, { summary: "벤 기억" });
      await upsert(ORG_B, CARL, carlConv, 1, { summary: "칼 기억" });
      const search = (org: string, user: string, exclude: string | null) =>
        asRole(db, "service_role", async () =>
          (await db.query<{ summary: string }>(`select summary from public.yura_memory_search($1, $2, $3::extensions.vector, 3, $4)`, [org, user, VEC(0.5), exclude])).rows.map((r) => r.summary),
        );
      expect(await search(ORG_A, ANNA, null)).toEqual(["안나 기억"]);
      expect(await search(ORG_A, ANNA, conv)).toEqual([]);
      expect(await search(ORG_B, ANNA, null)).toEqual([]);
      expect(await search(ORG_A, BEN, null)).toEqual(["벤 기억"]);
    });

    it("4,000자를 넘는 요약은 표 제약이 막는다(서버가 먼저 자른다)", async () => {
      expect(await errorCode(() => upsert(ORG_A, ANNA, conv, 1, { summary: "가".repeat(4001) }))).toBe("23514");
    });

    it("사람(authenticated) · 익명은 부르지 못한다", async () => {
      expect(await errorCode(() => upsert(ORG_A, ANNA, conv, 1, { role: "authenticated" }))).toBe("42501");
      expect(await errorCode(() => upsert(ORG_A, ANNA, conv, 1, { role: "anon" }))).toBe("42501");
      expect(await rows(conv)).toEqual([]);
    });
  });
});
