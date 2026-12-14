import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 답장 사진 GIF 마이그레이션(202611300002)을 202611300001 위에 **실제 Postgres(PGlite)** 로 두 번 올려 돌린다. 47 §4-1
 * Airbnb 대화만 GIF, Booking.com 은 jpeg · png — 앱 `replyPhotoMimesFor()` 와 같은 규칙인지 본다.
 *
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/guest-message-reply-photo-gif-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const BASE = "202611300001_guest_message_reply_photos.sql";
const FILE = "202611300002_guest_message_reply_photo_gif.sql";
const ORG = "00000000-0000-4000-8000-000000000001";
const AIRBNB = "00000000-0000-4000-8000-0000000000c1";
const BOOKING = "00000000-0000-4000-8000-0000000000c3";
const USER = "00000000-0000-4000-8000-0000000000a1";
const UPLOAD = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-11-30T03:00:00.000Z";

const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");

describe("GIF 마이그레이션 파일 — PGlite 없이", () => {
  it("인자 그대로(drop 없음) · service_role 만 · 잡기 함수는 건드리지 않음 · lock_timeout", () => {
    const sql = read(FILE).replace(/--.*$/gm, "");
    expect(sql).not.toMatch(/drop function/i);
    expect(sql).not.toMatch(/guest_message_claim_outbox/);
    expect(sql).toMatch(/revoke all on function public\.guest_message_enqueue_reply\([^)]*jsonb\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.guest_message_enqueue_reply\([^)]*jsonb\) to service_role;/);
    expect(sql).toMatch(/security definer\s+set search_path = ''/);
    expect(sql).not.toMatch(/to authenticated/);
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
    organization_id uuid not null,
    channel text
  );
  insert into public.guest_conversations (id, organization_id, channel) values
    ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'airbnb'),
    ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-000000000001', 'booking');
  create table public.guest_message_outbox (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    conversation_id uuid not null,
    kind text not null check (kind in ('reply', 'auto', 'ai')),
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

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };
function photo(n: number, mime: string, conv = AIRBNB, ext = EXT[mime] ?? "jpg") {
  return { path: `${ORG}/${conv}/out/${UPLOAD}/${n}.${ext}`, mime, bytes: 1000 + n, name: `photo-${n}.${ext}` };
}

describe.skipIf(!PGLITE_DIR)("GIF 답장 사진 DB 함수 — PGlite", () => {
  let db: Db;

  async function enqueue(key: string, photos: unknown[], conv = AIRBNB): Promise<EnqueueRow> {
    const { rows } = await db.query<EnqueueRow>(
      `select * from public.guest_message_enqueue_reply($1, $2, 'beds24', '', null, null, $3, $4, $5::timestamptz, null, $6::jsonb)`,
      [ORG, conv, key, USER, NOW, JSON.stringify(photos)],
    );
    return rows[0];
  }

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read(BASE));
    await db.exec(read(FILE));
    await db.exec(read(FILE)); // 다시 돌려도 안전한가.
  });

  it("함수는 하나 · 실행은 service_role 만 · 칸 설명에 gif", async () => {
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
    const comment = await db.query<{ c: string }>(
      `select col_description('public.guest_message_outbox'::regclass, a.attnum) as c
       from pg_attribute a where a.attrelid = 'public.guest_message_outbox'::regclass and a.attname = 'attachments'`,
    );
    expect(comment.rows[0].c).toContain("jpg|png|gif");
  });

  it("Airbnb 대화는 GIF 를 받아 줄 · 대기 메시지에 그대로 남긴다", async () => {
    const r = await enqueue("gif-airbnb-1", [photo(1, "image/gif"), photo(2, "image/jpeg")]);
    expect(r.duplicate).toBe(false);
    const { rows } = await db.query<{ mime: string; group_index: number }>(
      `select attachments->0->>'mime' as mime, group_index from public.guest_message_outbox
       where reply_group_id = $1 order by group_index`,
      [r.outbox_id],
    );
    expect(rows).toEqual([{ mime: "image/gif", group_index: 1 }, { mime: "image/jpeg", group_index: 2 }]);
    const msg = await db.query<{ kind: string; mime: string }>(
      `select m.attachments->0->>'kind' as kind, m.attachments->0->>'mime' as mime
       from public.guest_messages m join public.guest_message_outbox o on o.id = m.outbox_id
       where o.id = $1`,
      [r.outbox_id],
    );
    expect(msg.rows[0]).toEqual({ kind: "outgoing_photo", mime: "image/gif" });
  });

  it("Booking.com 대화는 GIF 를 bad photo 로 막고 아무 줄도 남기지 않는다 · jpeg · png 는 그대로 받는다", async () => {
    await expect(enqueue("gif-booking-1", [photo(1, "image/gif", BOOKING)], BOOKING)).rejects.toThrow(/bad photo/);
    const left = await db.query(`select 1 from public.guest_message_outbox where idempotency_key like 'gif-booking-1%'`);
    expect(left.rows).toHaveLength(0);
    expect((await enqueue("png-booking-1", [photo(1, "image/png", BOOKING)], BOOKING)).duplicate).toBe(false);
  });

  it("형식과 다른 확장자 · 모르는 형식은 막는다", async () => {
    await expect(enqueue("ext-1", [photo(1, "image/gif", AIRBNB, "jpg")])).rejects.toThrow(/bad photo/);
    await expect(enqueue("ext-2", [photo(1, "image/jpeg", AIRBNB, "gif")])).rejects.toThrow(/bad photo/);
    await expect(enqueue("ext-3", [photo(1, "image/webp", AIRBNB, "webp")])).rejects.toThrow(/bad photo/);
  });
});
