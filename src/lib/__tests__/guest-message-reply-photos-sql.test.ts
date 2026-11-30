import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 사진 답장 마이그레이션(202611300001)을 **실제 Postgres(PGlite)** 에 두 번 올려 돌린다. docs/product/47-guest-messaging.md §4-1
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 돈다(없으면 DB 검사는 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/guest-message-reply-photos-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const FILE = "202611300001_guest_message_reply_photos.sql";
const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER_ORG = "00000000-0000-4000-8000-000000000002";
const CONV = "00000000-0000-4000-8000-0000000000c1";
const OTHER_CONV = "00000000-0000-4000-8000-0000000000c2";
const USER = "00000000-0000-4000-8000-0000000000a1";
const UPLOAD = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-11-30T03:00:00.000Z";

function migrationSql(): string {
  return readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
}

describe("사진 답장 마이그레이션 파일 — PGlite 없이", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[guest-message-reply-photos-sql] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
  it("실행 권한은 service_role 만 · base64 칸 없음 · cascade 없음", () => {
    const sql = migrationSql().replace(/--.*$/gm, "");
    expect(sql).toMatch(/revoke all on function public\.guest_message_enqueue_reply\([^)]*jsonb\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.guest_message_enqueue_reply\([^)]*jsonb\) to service_role;/);
    expect(sql).toMatch(/revoke all on function public\.guest_message_claim_outbox\([^)]*\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.guest_message_claim_outbox\([^)]*\) to service_role;/);
    expect(sql).toMatch(/pg_advisory_xact_lock/);
    expect(sql).not.toMatch(/to authenticated/);
    expect(sql).not.toMatch(/'base64'|add column if not exists base64/i);
    expect(sql).not.toMatch(/\bcascade\b/i);
    expect(sql).toMatch(/^\s*set lock_timeout = '3s';/m);
    expect(sql.trim().endsWith("reset lock_timeout;")).toBe(true);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

// 202611120002 · 202611130001 의 두 표(이 검사에 필요한 칸만 · 같은 칸 안 조건 이름).
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
  create table public.guest_conversations (
    id uuid primary key,
    organization_id uuid not null
  );
  insert into public.guest_conversations (id, organization_id) values
    ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001'),
    ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-000000000002');
  create table public.guest_message_outbox (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    conversation_id uuid not null,
    kind text not null check (kind in ('reply', 'auto')),
    body text not null check (length(btrim(body)) > 0),
    status text not null default 'queued',
    next_try_at timestamptz not null default now(),
    idempotency_key text not null,
    created_by uuid,
    attempts integer not null default 0,
    claimed_at timestamptz,
    created_at timestamptz not null default (now() + interval '1 hour'),
    constraint guest_message_outbox_idempotency_key unique (organization_id, idempotency_key)
  );
  create table public.guest_messages (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    conversation_id uuid not null,
    provider text not null,
    direction text not null,
    body text not null default '',
    body_translated text, translated_lang text, body_lang text,
    sent_at timestamptz not null,
    author_user_id uuid,
    attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array'),
    outbox_id uuid references public.guest_message_outbox (id) on delete set null,
    constraint guest_messages_outbox_key unique (outbox_id)
  );
  create function public.guest_message_enqueue_reply(
    p_organization_id uuid, p_conversation_id uuid, p_provider text, p_body text, p_original text, p_original_lang text,
    p_idempotency_key text, p_user_id uuid, p_now timestamptz default now(), p_body_lang text default null
  ) returns table (outbox_id uuid, duplicate boolean, same_body boolean) language sql as $$ select null::uuid, false, false $$;
`;

type EnqueueRow = { outbox_id: string; duplicate: boolean; same_body: boolean };

function photo(n: number, opts: { org?: string; conv?: string; mime?: string; path?: string } = {}) {
  const ext = (opts.mime ?? "image/jpeg") === "image/png" ? "png" : "jpg";
  return {
    path: opts.path ?? `${opts.org ?? ORG}/${opts.conv ?? CONV}/out/${UPLOAD}/${n}.${ext}`,
    mime: opts.mime ?? "image/jpeg",
    bytes: 1000 + n,
    name: `photo-${n}.${ext}`,
  };
}

describe.skipIf(!PGLITE_DIR)("사진 답장 DB 함수 — PGlite", () => {
  let db: Db;

  async function enqueue(key: string, body: string, photos: unknown[], org = ORG, conv = CONV): Promise<EnqueueRow> {
    const { rows } = await db.query<EnqueueRow>(
      `select * from public.guest_message_enqueue_reply($1, $2, 'beds24', $3, null, null, $4, $5, $6::timestamptz, null, $7::jsonb)`,
      [org, conv, body, key, USER, NOW, JSON.stringify(photos)],
    );
    return rows[0];
  }

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(migrationSql());
    await db.exec(migrationSql()); // 다시 돌려도 안전한가(멱등).
  });

  it("두 번 돌린 뒤 — 함수는 새 판 하나 · 실행은 service_role 만 · 글 칸 조건 하나", async () => {
    const fns = await db.query<{ args: string }>(
      `select pg_get_function_identity_arguments(p.oid) as args from pg_proc p where p.proname = 'guest_message_enqueue_reply'`,
    );
    expect(fns.rows).toHaveLength(1);
    expect(fns.rows[0].args).toContain("p_photos jsonb");
    const grants = await db.query<{ anon: boolean; authed: boolean; service: boolean }>(
      `select has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p where p.proname = 'guest_message_enqueue_reply'`,
    );
    expect(grants.rows[0]).toEqual({ anon: false, authed: false, service: true });
    const checks = await db.query<{ conname: string }>(
      `select conname from pg_constraint where conrelid = 'public.guest_message_outbox'::regclass and contype = 'c' and conname like '%body%'`,
    );
    expect(checks.rows.map((r) => r.conname)).toEqual(["guest_message_outbox_body_check"]);
  });

  it("글만 — 예전처럼 줄 하나 · 묶음 없음", async () => {
    const res = await enqueue("text-only-1", "안녕하세요", []);
    expect(res.duplicate).toBe(false);
    const { rows } = await db.query<{ reply_group_id: string | null; group_index: number; attachments: unknown[] }>(
      `select reply_group_id, group_index, attachments from public.guest_message_outbox where id = $1`,
      [res.outbox_id],
    );
    expect(rows[0]).toEqual({ reply_group_id: null, group_index: 0, attachments: [] });
    expect((await enqueue("text-only-1", "안녕하세요", [])).same_body).toBe(true);
    expect((await enqueue("text-only-1", "다른 글", [])).same_body).toBe(false);
  });

  it("글 + 사진 2장 — 줄 3개 · 순서 · 대기 메시지에 outgoing_photo · 키 뒤에 :p<n>", async () => {
    const res = await enqueue("text-photo-1", "사진 보내요", [photo(1), photo(2, { mime: "image/png" })]);
    const { rows } = await db.query<{ id: string; body: string; idempotency_key: string; reply_group_id: string; group_index: number; attachments: Array<Record<string, unknown>> }>(
      `select id, body, idempotency_key, reply_group_id, group_index, attachments from public.guest_message_outbox
       where reply_group_id = $1 order by created_at`,
      [res.outbox_id],
    );
    expect(rows.map((r) => [r.group_index, r.body, r.idempotency_key])).toEqual([
      [0, "사진 보내요", "text-photo-1"],
      [1, "", "text-photo-1:p1"],
      [2, "", "text-photo-1:p2"],
    ]);
    expect(rows[0].id).toBe(res.outbox_id);
    expect(rows[2].attachments).toEqual([photo(2, { mime: "image/png" })]);
    const msgs = await db.query<{ body: string; attachments: Array<Record<string, unknown>> }>(
      `select m.body, m.attachments from public.guest_messages m join public.guest_message_outbox o on o.id = m.outbox_id
       where o.reply_group_id = $1 order by m.sent_at`,
      [res.outbox_id],
    );
    expect(msgs.rows).toHaveLength(3);
    expect(msgs.rows[1]).toEqual({ body: "", attachments: [{ kind: "outgoing_photo", ...photo(1) }] });
  });

  it("사진만 — 첫 사진 줄이 받은 키 · 글 줄 없음", async () => {
    const res = await enqueue("photo-only-1", "", [photo(1)]);
    const { rows } = await db.query<{ idempotency_key: string; body: string; reply_group_id: string }>(
      `select idempotency_key, body, reply_group_id from public.guest_message_outbox where reply_group_id = $1`,
      [res.outbox_id],
    );
    expect(rows).toEqual([{ idempotency_key: "photo-only-1", body: "", reply_group_id: res.outbox_id }]);
  });

  it("같은 키 다시 — 사진 목록까지 같아야 same_body", async () => {
    const first = await enqueue("dup-1", "글", [photo(1), photo(2)]);
    const again = await enqueue("dup-1", "글", [photo(1), photo(2)]);
    expect(again).toEqual({ outbox_id: first.outbox_id, duplicate: true, same_body: true });
    expect((await enqueue("dup-1", "글", [photo(1)])).same_body).toBe(false);
    expect((await enqueue("dup-1", "글", [photo(2), photo(1)])).same_body).toBe(false);
    expect((await enqueue("dup-1", "글", [])).same_body).toBe(false);
    const photoOnly = await enqueue("dup-2", "", [photo(1)]);
    expect(await enqueue("dup-2", "", [photo(1)])).toEqual({ outbox_id: photoOnly.outbox_id, duplicate: true, same_body: true });
    const count = await db.query<{ n: number }>(`select count(*)::int as n from public.guest_message_outbox where idempotency_key like 'dup-1%'`);
    expect(count.rows[0].n).toBe(3);
  });

  it("빈 답장 · 6장 · 다른 조직/대화 경로 · .. · webp 는 막는다", async () => {
    await expect(enqueue("bad-1", "  ", [])).rejects.toThrow(/empty reply/);
    await expect(enqueue("bad-2", "", [1, 2, 3, 4, 5, 6].map((n) => photo(n)))).rejects.toThrow(/bad photos/);
    await expect(enqueue("bad-3", "", [photo(1, { org: OTHER_ORG })])).rejects.toThrow(/bad photo/);
    await expect(enqueue("bad-4", "", [photo(1, { conv: OTHER_CONV })])).rejects.toThrow(/bad photo/);
    await expect(enqueue("bad-5", "", [photo(1, { path: `${ORG}/${CONV}/out/../../${OTHER_CONV}/x.jpg` })])).rejects.toThrow(/bad photo/);
    await expect(enqueue("bad-6", "", [photo(1, { mime: "image/webp" })])).rejects.toThrow(/bad photo/);
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.guest_message_outbox where idempotency_key like 'bad-%'`);
    expect(left.rows[0].n).toBe(0);
  });

  it("글 줄의 만든 시각은 p_now — 사진 줄(p_now + n ms)보다 늘 앞(DB 시계가 앞서 있어도)", async () => {
    const res = await enqueue("order-1", "글", [photo(1)]);
    const { rows } = await db.query<{ group_index: number; created_at: string }>(
      `select group_index, created_at::text as created_at from public.guest_message_outbox where reply_group_id = $1 order by created_at`,
      [res.outbox_id],
    );
    expect(rows.map((r) => r.group_index)).toEqual([0, 1]);
    const text = await db.query<{ ok: boolean }>(`select created_at = $2::timestamptz as ok from public.guest_message_outbox where id = $1`, [res.outbox_id, NOW]);
    expect(text.rows[0].ok).toBe(true);
  });

  it("대화가 그 조직 것이 아니면 처음에 막는다", async () => {
    await expect(enqueue("conv-1", "글", [], ORG, OTHER_CONV)).rejects.toThrow(/conversation not in organization/);
    await expect(enqueue("conv-2", "글", [], ORG, "00000000-0000-4000-8000-0000000000c9")).rejects.toThrow(/conversation not in organization/);
  });

  it("넣다가 고유 키가 부딪쳤는데 같은 키 줄이 없으면(사진 줄 키만 부딪침) 잘못된 번호 대신 23505 로 다시 던진다", async () => {
    await db.query(
      `insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, idempotency_key) values ($1, $2, 'reply', 'x', 'clash-1:p1')`,
      [ORG, CONV],
    );
    await expect(enqueue("clash-1", "글", [photo(1)])).rejects.toThrow(/duplicate|unique/i);
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.guest_message_outbox where idempotency_key = 'clash-1'`);
    expect(left.rows[0].n).toBe(0);
  });

  it("글 칸 조건 — 글도 사진도 없는 줄은 표가 막는다", async () => {
    await expect(
      db.query(
        `insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, idempotency_key) values ($1, $2, 'reply', '', 'raw-empty')`,
        [ORG, CONV],
      ),
    ).rejects.toThrow(/guest_message_outbox_body_check/);
  });
  describe("발송 잡기 guest_message_claim_outbox — 같은 대화의 먼저 만든 끝나지 않은 답장 줄이 있으면 잡지 않는다", () => {
    const C1 = CONV;
    const T = (sec: number) => new Date(Date.parse(NOW) + sec * 1000).toISOString();
    async function row(key: string, opts: { status?: string; at: number; next?: number; kind?: string; conv?: string }) {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, status, next_try_at, idempotency_key, created_at)
         values ($1, $2, $3, 'b', $4, $5, $6, $7) returning id`,
        [ORG, opts.conv ?? C1, opts.kind ?? "reply", opts.status ?? "queued", T(opts.next ?? -600), `claim-${key}`, T(opts.at - 3600)],
      );
      return rows[0].id;
    }
    async function claim(ids: string[]) {
      const { rows } = await db.query<{ id: string; status: string; claimed_at: string }>(
        `select id, status, claimed_at::text from public.guest_message_claim_outbox($1, $2::uuid[], $3::timestamptz)`,
        [ORG, ids, NOW],
      );
      return rows.map((r) => r.id).sort();
    }
    beforeAll(async () => {
      await db.exec(`delete from public.guest_messages; delete from public.guest_message_outbox;`);
    });

    it("바퀴 1 이 사진을 보내는 중(sending)이면 바퀴 2 는 그 뒤 새 글 줄을 잡지 않는다 — 다른 대화 · 자동 안내는 잡는다", async () => {
      await row("s1", { status: "sending", at: 0 });
      const text = await row("s2", { at: 10 });
      const other = await row("s3", { at: 11, conv: OTHER_CONV });
      const auto = await row("s4", { at: 12, kind: "auto" });
      expect(await claim([text, other, auto])).toEqual([other, auto].sort());
      const left = await db.query<{ status: string }>(`select status from public.guest_message_outbox where id = $1`, [text]);
      expect(left.rows[0].status).toBe("queued");
    });

    it("먼저 만든 줄이 미뤄져(next_try_at 이 뒤) queued 면 그 뒤 줄도 잡지 않는다 · 같이 받은 줄이면 둘 다 잡는다", async () => {
      await db.exec(`delete from public.guest_message_outbox;`);
      const held = await row("h1", { at: 0, next: 300 });
      const later = await row("h2", { at: 10 });
      expect(await claim([later])).toEqual([]);
      await db.query(`update public.guest_message_outbox set next_try_at = $2 where id = $1`, [held, T(-1)]);
      expect(await claim([later])).toEqual([]); // 먼저 만든 줄이 이번 목록에 없다
      expect(await claim([held, later])).toEqual([held, later].sort());
    });

    it("먼저 만든 줄이 끝났으면(sent · failed · uncertain · cancelled) 막지 않는다 · 잡은 시각을 적는다", async () => {
      await db.exec(`delete from public.guest_message_outbox;`);
      for (const [i, status] of ["sent", "failed", "uncertain", "cancelled"].entries()) await row(`d${i}`, { status, at: i });
      const later = await row("d9", { at: 10 });
      expect(await claim([later])).toEqual([later]);
      const got = await db.query<{ status: string; ok: boolean }>(
        `select status, claimed_at = $2::timestamptz as ok from public.guest_message_outbox where id = $1`,
        [later, NOW],
      );
      expect(got.rows[0]).toEqual({ status: "sending", ok: true });
      expect(await claim([later])).toEqual([]); // 이미 잡힘
    });

    it("다른 조직의 줄은 잡지 않는다", async () => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, idempotency_key, next_try_at) values ($1, $2, 'reply', 'b', 'claim-x', $3) returning id`,
        [OTHER_ORG, OTHER_CONV, T(-600)],
      );
      expect(await claim([rows[0].id])).toEqual([]);
    });
  });
});
