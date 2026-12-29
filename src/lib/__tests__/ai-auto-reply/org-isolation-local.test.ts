import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/types/database";

/**
 * 두 회사 분리 시험(0-F · 51d §5-6 4번) — **로컬 Supabase 전용**. 진짜 DB 함수 · 진짜 서버 코드로 자동 응답 한 바퀴를 돌린다.
 * 건물 · 방 · 숙소 이름과 예약 번호까지 똑같은 두 회사(알파 · 브라보)를 만들고, 회사마다 다른 표식을 자료 · 비밀번호 · 설정에 심는다.
 * 모델 · 임베딩만 가짜다: 받은 지시문을 모아 두고, 지시문에서 본 표식을 그대로 답에 적는다 → 한 글자라도 섞이면 드러난다.
 * 운영에서 돌리지 않는다. 가짜 회사만 쓰고 끝나면 지운다. 도는 동안 로컬 cron 두 개(AI · 발송)를 멈췄다 되돌린다.
 *   FOLDY_LOCAL_DB_CONTAINER=supabase_db_local-sb FOLDY_LOCAL_SUPABASE_URL=http://127.0.0.1:… FOLDY_LOCAL_SERVICE_KEY=… \
 *     npx vitest run src/lib/__tests__/ai-auto-reply/org-isolation-local.test.ts
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/activity-log", () => ({ logSystemActivities: vi.fn(), logActivityAfterResponse: vi.fn() }));
// 요청 사이 캐시를 열쇠로만 진짜처럼 담는다 — 열쇠에 회사가 빠진 캐시는 다른 회사 값을 돌려주게 된다.
vi.mock("next/cache", () => {
  const store = new Map<string, unknown>();
  return {
    unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>, keys: string[] = []) => async (...args: unknown[]) => {
      const key = JSON.stringify([keys, args]);
      if (!store.has(key)) store.set(key, await fn(...args));
      return store.get(key);
    },
    revalidateTag: () => undefined,
    revalidatePath: () => undefined,
  };
});
const sentOut = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/ai/providers/embeddings", async (original) => ({
  ...(await original<object>()),
  // 모든 글이 같은 방향 — 자료 검색이 비슷함으로는 아무것도 거르지 못한다. 거르는 것은 회사 조건뿐이다.
  embedTexts: async (texts: ReadonlyArray<{ text: string }>) => {
    sentOut.push(...texts.map((text) => text.text));
    return texts.map(() => Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)));
  },
}));

import { loadGuestAccessValues, revealAccessCodes } from "@/lib/ai/access-codes-server";
import { loadAutoReplyComparisons } from "@/lib/ai/auto-reply-comparisons-server";
import type { AutoReplyCompareCursor, AutoReplyComparisonPage } from "@/lib/ai/auto-reply-types";
import { enqueueAutoReply, runAutoReplies } from "@/lib/ai/auto-reply-run";
import { searchKnowledge } from "@/lib/ai/kb-search";
import { maskForModel } from "@/lib/ai/mask";
import { searchReferences } from "@/lib/ai/reference-server";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

const CONTAINER = process.env.FOLDY_LOCAL_DB_CONTAINER;
const URL_ = process.env.FOLDY_LOCAL_SUPABASE_URL ?? "";
const KEY = process.env.FOLDY_LOCAL_SERVICE_KEY ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL_);
const CRONS = ["guest-messages-ai", "guest-messages-outbox"];

const run = promisify(execFile);
async function psql(sql: string): Promise<string[]> {
  const { stdout } = await run("docker", ["exec", "-i", CONTAINER!, "psql", "-U", "postgres", "-X", "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql], { maxBuffer: 20_000_000 });
  return stdout.split("\n").filter(Boolean);
}

type Company = ReturnType<typeof company>;
/** `mark` 는 영어 낱말 하나 — 가리기 규칙에 걸리지 않고, 답 · 지시문 어디에 있어도 찾을 수 있다. */
function company(mark: string) {
  return { mark, org: randomUUID(), building: randomUUID(), property: randomUUID(), room: randomUUID(), reservation: randomUUID(), wifiId: randomUUID(), wifi: `${mark}-Wifi-Pass-77` };
}
const A = company("Alphamark");
const B = company("Bravomark");
/** 오늘 가입한 회사 — 자료 · 건물 설정이 하나도 없다. */
const EMPTY = company("Emptymark");
const ALL = [A, B, EMPTY];
const other = (c: Company) => ALL.filter((each) => each !== c);

const NOW = new Date();
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const day = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString().slice(0, 10);

let service: SupabaseClient<Database>;
let prompts: Array<{ stage: string; text: string }> = [];
let blockedCalls: string[] = [];

/** 지시문에서 본 표식을 모두 답에 적는다 — 근거가 섞이면 답도 섞인다. */
const marksIn = (text: string) => ALL.map((c) => c.mark).filter((mark) => text.includes(mark));
const deps = (topic: string, body?: string) => ({
  now: () => NOW,
  classify: (async (...args: unknown[]) => {
    prompts.push({ stage: "classify", text: JSON.stringify(args) });
    return { ok: true, parsed: { topics: [{ n: 1, topic }] }, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 10 };
  }) as never,
  draft: (async (...args: unknown[]) => {
    const text = JSON.stringify(args);
    prompts.push({ stage: "draft", text });
    return { ok: true, output: { kind: "draft", text: `${body ?? "Here is the answer."} ${marksIn(text).join(" ")}`.trim(), checks: [], needsHuman: false, reason: null }, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 10 };
  }) as never,
  compare: (async (prompt: unknown) => {
    prompts.push({ stage: "compare", text: JSON.stringify(prompt) });
    return { ok: true, answers: [1], same: true, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 10 };
  }) as never,
});

let seqA = 0;
let seqB = 0;
/** 고객이 2분 전에 물은 새 대화. 예약 번호 · 이름은 두 회사가 같다. */
async function ask(c: Company, text: string, over: Record<string, string | null> = {}): Promise<{ conversation: string; message: string }> {
  const conversation = randomUUID();
  const message = randomUUID();
  const refs = { property_id: c === EMPTY ? null : c.property, room_id: c === EMPTY ? null : c.room, reservation_id: c.reservation, ...over };
  const inserted = await service.from("guest_conversations").insert({
    id: conversation, organization_id: c.org, provider: "beds24", provider_booking_id: `same-${c.org === A.org ? (seqA += 1) : c.org === B.org ? (seqB += 1) : 1}`, channel: "airbnb", booking_status: "confirmed",
    check_in_date: day(-1), check_out_date: day(2), guest_name: `${c.mark} Guest`, guest_language: "en", property_name: "Same House", room_label: "Same House 101",
    property_id: refs.property_id, room_id: refs.room_id, reservation_id: refs.reservation_id,
  });
  expect(inserted.error).toBeNull();
  const sent = await service.from("guest_messages").insert({ id: message, organization_id: c.org, conversation_id: conversation, provider: "beds24", direction: "guest", body: text, sent_at: at(-2) });
  expect(sent.error).toBeNull();
  return { conversation, message };
}
const replyOf = async (conversation: string) => (await service.from("ai_auto_replies").select("*").eq("conversation_id", conversation).maybeSingle()).data;
const hostLines = async (conversation: string) => ((await service.from("guest_messages").select("organization_id, body").eq("conversation_id", conversation).eq("direction", "host")).data ?? []);

/** 이 회사의 모든 AI · 메시지 줄 — 다른 회사가 도는 동안 한 글자도 바뀌면 안 된다. */
const TABLES = ["ai_auto_replies", "ai_runs", "ai_handoffs", "ai_auto_samples", "ai_auto_policies", "ai_auto_building_settings", "ai_org_settings", "guest_messages", "guest_message_outbox", "guest_conversations", "knowledge_items", "knowledge_item_texts", "knowledge_source_chunks", "knowledge_candidates", "access_code_reveals", "notifications"];
const fingerprint = async (c: Company) =>
  psql(TABLES.map((t) => `select '${t}', count(*), md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public.${t} x where x.organization_id = '${c.org}'`).join(" union all ") + " order by 1;");

function seedSql(c: Company): string {
  const hash = createHash("sha256").update(c.mark).digest("hex");
  const source = randomUUID();
  const vector = `[1${",0".repeat(1023)}]`;
  const kb = (scope: "org" | "building" | "room", topic: string, text: string) => {
    const id = randomUUID();
    const target = scope === "org" ? "null, null" : scope === "building" ? `'${c.building}', null` : `'${c.building}', '${c.room}'`;
    return `insert into public.knowledge_items (id, organization_id, scope, building_id, room_id, topic_key, status, audience, source, approved_at) values ('${id}', '${c.org}', '${scope}', ${target}, '${topic}', 'approved', 'booked', 'manual', now());
      insert into public.knowledge_item_texts (organization_id, item_id, lang, body) values ('${c.org}', '${id}', 'en', '${text}');`;
  };
  const base = `
    insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values ('${c.org}', '${c.mark} Stays', 'Pacific/Auckland', 'NZD', 'NZ', 'en');
    insert into public.organization_settings (organization_id, guest_ai_monthly_cap_micro_usd, guest_messages_send_enabled, ai_business_description) values ('${c.org}', 50000000, true, 'a small stay company called ${c.mark}')
      on conflict (organization_id) do update set guest_ai_monthly_cap_micro_usd = 50000000, guest_messages_send_enabled = true, ai_business_description = excluded.ai_business_description;
    insert into public.ai_org_settings (organization_id, enabled, auto_started_at, auto_wait_minutes, auto_quality_checked_at, disclosure_text, guest_display_name, signature, profile_saved_at)
      values ('${c.org}', true, now() - interval '1 hour', 0, now(), '{"en": "Automatic reply from ${c.mark}."}', '${c.mark} Desk', '{"en": "${c.mark} Team"}', now())
      on conflict (organization_id) do update set enabled = true, auto_started_at = excluded.auto_started_at, auto_wait_minutes = 0, auto_quality_checked_at = now(), disclosure_text = excluded.disclosure_text;
    insert into public.ai_consents (organization_id, kind, text_version) select '${c.org}', k, v from (values ${Object.entries(AI_CONSENT_VERSIONS).map(([k, v]) => `('${k}', '${v}')`).join(", ")}) x(k, v);`;
  const stay = `insert into public.reservations (id, organization_id, source, source_reservation_id, property_name, room_label, guest_name, check_in_date, check_out_date, status, raw_payload)
    values ('${c.reservation}', '${c.org}', 'beds24', 'same-booking', 'Same House', 'Same House 101', '${c.mark} Guest', '${day(-1)}', '${day(2)}', 'confirmed', '{"status": "confirmed"}');`;
  if (c === EMPTY) return `${base}${stay}`;
  return `${base}${stay}
    insert into public.buildings (id, organization_id, building_key, canonical_name) values ('${c.building}', '${c.org}', 'same_house', 'Same House');
    insert into public.properties (id, organization_id, name, building_id) values ('${c.property}', '${c.org}', 'Same House', '${c.building}');
    insert into public.rooms (id, organization_id, property_id, name, room_label) values ('${c.room}', '${c.org}', '${c.property}', '101', 'Same House 101');
    insert into public.ai_auto_building_settings (organization_id, building_id, enabled) values ('${c.org}', '${c.building}', true);
    ${kb("org", "parking", `Company parking note ${c.mark}.`)}
    ${kb("building", "parking", `Building parking note ${c.mark}.`)}
    ${kb("room", "parking", `Room parking note ${c.mark}.`)}
    ${kb("org", "wifi", `Use the saved wifi values ${c.mark}.`)}
    insert into public.knowledge_sources (id, organization_id, kind, title, url, status, last_ok_at) values ('${source}', '${c.org}', 'link', '${c.mark} house guide', 'https://example.com/guide', 'active', now());
    insert into public.knowledge_source_chunks (organization_id, source_id, ord, body, content_hash, embedding, embed_model) values ('${c.org}', '${source}', 0, 'Laundry guide text ${c.mark}.', '${hash}', '${vector}', 'test');
    insert into public.access_codes (id, organization_id, building_id, kind, audience, vault_secret_id) values
      ('${c.wifiId}', '${c.org}', '${c.building}', 'wifi_password', 'guest', vault.create_secret('${c.wifi}', 'iso-${c.org}-pw')),
      (gen_random_uuid(), '${c.org}', '${c.building}', 'wifi_name', 'guest', vault.create_secret('${c.mark}-Net', 'iso-${c.org}-nm'));
    insert into public.equipment_values (organization_id, kind_key, building_id, value) values ('${c.org}', 'elevator', '${c.building}', '${c === A ? "present" : "absent"}');
    insert into public.ai_auto_policies (organization_id, topic_key, mode) select '${c.org}', t, 'auto' from unnest(array['parking', 'wifi']) t;
    with conv as (
      insert into public.guest_conversations (id, organization_id, provider, provider_booking_id, channel) select gen_random_uuid(), '${c.org}', 'beds24', 'past-' || g, 'airbnb' from generate_series(1, 60) g returning id, provider_booking_id
    ), msg as (
      insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at) select gen_random_uuid(), '${c.org}', id, 'beds24', 'guest', 'old', now() - interval '3 days' from conv returning id, conversation_id
    )
    insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, channel, verdict, compared_at)
      select '${c.org}', m.conversation_id, m.id, case when split_part(v.provider_booking_id, '-', 2)::int % 2 = 0 then 'parking' else 'wifi' end, 'airbnb', 'same', now() - interval '2 days' from msg m join conv v on v.id = m.conversation_id;`;
}

describe.skipIf(!CONTAINER || !LOCAL || !KEY)("두 회사 분리 — 자동 응답(로컬 Supabase)", () => {
  let pausedCrons: string[] = [];

  beforeAll(async () => {
    pausedCrons = await psql(`select jobname from cron.job where active and jobname in (${CRONS.map((name) => `'${name}'`).join(",")});`);
    for (const name of pausedCrons) await psql(`select cron.alter_job((select jobid from cron.job where jobname = '${name}'), active := false);`);
    for (const c of ALL) await psql(`begin; ${seedSql(c)} commit;`);
    service = createClient<Database>(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  }, 60_000);

  afterAll(async () => {
    try {
      if (process.env.FOLDY_ISO_DEBUG) {
        const rows = await psql(`select case organization_id when '${A.org}' then 'A' when '${B.org}' then 'B' else 'E' end, status, topic_key, reason_codes, left(body, 60) from public.ai_auto_replies where organization_id in ('${A.org}', '${B.org}', '${EMPTY.org}') order by created_at;`);
        console.info(`REPLIES\n${rows.join("\n")}`);
      }
      const ids = ALL.map((c) => `'${c.org}'`).join(",");
      // 예약 · 방을 먼저 지운다 — 통계 트리거가 지워지는 회사로 줄을 넣으려다 회사 삭제가 통째로 실패한다(51d §8).
      await psql(`delete from public.reservations where organization_id in (${ids}); delete from public.rooms where organization_id in (${ids}); delete from public.organizations where id in (${ids});`);
      await psql(`delete from vault.secrets where name like any (array[${ALL.map((c) => `'iso-${c.org}-%'`).join(",")}]);`);
    } finally {
      for (const name of pausedCrons) await psql(`select cron.alter_job((select jobid from cron.job where jobname = '${name}'), active := true);`);
    }
  }, 60_000);

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("VOYAGE_API_KEY", "");
    vi.stubEnv("GUEST_AI_FAKE", "");
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
    prompts = [];
    sentOut.length = 0;
    blockedCalls = [];
    // 로컬 DB 말고는 아무 데도 나가지 않는다 — 나가려던 글은 모아서 표식을 본다.
    const real = globalThis.fetch;
    if (!vi.isMockFunction(real)) {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.startsWith(`${URL_}/`)) return real(input, init);
        blockedCalls.push(String(init?.body ?? ""));
        return new Response("{}", { status: 400 });
      });
    }
  });

  const outgoing = () => [...prompts.map((p) => p.text), ...sentOut, ...blockedCalls];

  it("두 회사가 동시에 돌아도 지시문 · 답 · 안내 문구 · 서명에 자기 표식만 있다", async () => {
    const [a, b] = [await ask(A, "Is there a parking space?"), await ask(B, "Is there a parking space?")];
    const results: Record<string, string[]> = {};
    // 회사마다 지시문을 따로 모은다 — 같은 때에 돈다.
    const each = await Promise.all(
      [A, B].map(async (c) => {
        const seen: string[] = [];
        const base = deps("parking");
        const spy = (fn: unknown) => (async (...args: unknown[]) => { seen.push(JSON.stringify(args)); return (fn as (...x: unknown[]) => unknown)(...args); }) as never;
        const out = await runAutoReplies(service, c.org, { ...base, classify: spy(base.classify), draft: spy(base.draft), compare: spy(base.compare) });
        results[c.mark] = seen;
        return out;
      }),
    );
    expect(each.map((out) => [out.queued, out.failed])).toEqual([[1, 0], [1, 0]]);
    for (const [c, conversation] of [[A, a.conversation], [B, b.conversation]] as const) {
      const seen = results[c.mark].join("\n");
      // 회사 · 건물 · 방 답, 회사 설명, 서명이 모두 들어간 지시문이다(빈 지시문이라 통과한 것이 아니다).
      for (const part of [`Company parking note ${c.mark}`, `Building parking note ${c.mark}`, `Room parking note ${c.mark}`, `called ${c.mark}`, `${c.mark} Team`]) expect(seen).toContain(part);
      for (const o of other(c)) expect(seen).not.toContain(o.mark);
      const lines = await hostLines(conversation);
      expect(lines).toHaveLength(1);
      expect(lines[0].organization_id).toBe(c.org);
      expect(lines[0].body).toContain(`Automatic reply from ${c.mark}.`);
      expect(marksIn(lines[0].body)).toEqual([c.mark]);
    }
  }, 30_000);

  it("와이파이 비밀번호는 자기 회사 값만 채운다", async () => {
    const [a, b] = [await ask(A, "What is the wifi password?"), await ask(B, "What is the wifi password?")];
    for (const c of [A, B]) expect(await runAutoReplies(service, c.org, deps("wifi", "The Wi-Fi:\n{wifi}"))).toMatchObject({ queued: 1, failed: 0 });
    for (const [c, conversation] of [[A, a.conversation], [B, b.conversation]] as const) {
      const [line] = await hostLines(conversation);
      expect(line.body).toContain(c.wifi);
      expect(marksIn(line.body)).toEqual([c.mark]);
    }
    // 비밀번호는 어느 회사 것도 모델로 나가지 않는다.
    for (const c of [A, B]) for (const text of outgoing()) expect(text).not.toContain(c.wifi);
  }, 30_000);

  it("참고 자료만 있는 질문 — 비슷함이 똑같아도 자기 자료만 근거가 된다", async () => {
    for (const c of [A, B]) {
      const { conversation } = await ask(c, "How do I use the washing machine?");
      prompts = [];
      await runAutoReplies(service, c.org, deps("laundry"));
      const text = prompts.filter((p) => p.stage === "draft").map((p) => p.text).join("\n");
      expect(text).toContain(`Laundry guide text ${c.mark}`);
      for (const o of other(c)) expect(text).not.toContain(o.mark);
      expect(marksIn((await replyOf(conversation))?.body ?? "")).toEqual([c.mark]);
    }
  }, 30_000);

  it("대화가 다른 회사의 숙소 · 방을 잘못 가리켜도 그 회사 자료 · 비밀번호를 쓰지 않고 보내지 않는다", async () => {
    const wrong: Array<Record<string, string | null>> = [
      { property_id: B.property, room_id: B.room },
      { reservation_id: B.reservation },
      { property_id: B.property, room_id: B.room, reservation_id: B.reservation },
    ];
    const questions = [["parking", "Is there a parking space?", undefined], ["wifi", "What is the wifi password?", "{wifi}"]] as const;
    for (const [over, [topic, text, body]] of wrong.flatMap((each) => questions.map((question) => [each, question] as const))) {
      const { conversation } = await ask(A, text, over);
      prompts = [];
      const out = await runAutoReplies(service, A.org, deps(topic, body));
      expect(out).toMatchObject({ queued: 0, failed: 0 });
      for (const line of outgoing()) expect(line).not.toContain(B.mark);
      const reply = await replyOf(conversation);
      expect(reply?.building_id ?? null).not.toBe(B.building);
      expect(JSON.stringify(reply)).not.toContain(B.mark);
      expect(await hostLines(conversation)).toEqual([]);
    }
    expect(await loadGuestAccessValues(service, A.org, { roomId: B.room, buildingId: B.building, roomLabel: "Same House 101" }, { actorId: null, conversationId: null, includeEntry: true })).toMatchObject({ wifiPassword: null, wifiName: null, entryCode: null });
  }, 30_000);

  it("다른 회사 id 를 직접 넣어도 찾기 · 꺼내기 · 보내기가 모두 막힌다", async () => {
    const hits = await searchKnowledge(service, { organizationId: A.org, buildingId: B.building, roomId: B.room, audience: "booked", lang: "en", layered: true, now: NOW });
    expect(hits.length).toBeGreaterThan(0);
    expect(JSON.stringify(hits)).not.toContain(B.mark);
    const refs = await searchReferences(service, { organizationId: A.org, buildingId: B.building, roomId: B.room, query: maskForModel("washing machine", { source: "guest" }), limit: 50, now: NOW });
    expect(refs).toHaveLength(1);
    expect(JSON.stringify(refs)).not.toContain(B.mark);
    const revealed = await revealAccessCodes(service, A.org, [B.wifiId], { reason: "ai_fill", actorId: null, conversationId: null }).then((map) => [...map.values()], () => []);
    expect(revealed).toEqual([]);

    const { conversation } = await ask(B, "Is there a parking space?");
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "");
    await runAutoReplies(service, B.org, deps("parking"));
    const reply = (await replyOf(conversation))!;
    expect(reply.status).toBe("shadow");
    const before = await fingerprint(B);
    for (const path of ["auto", "staff"] as const) {
      const sent = await enqueueAutoReply(service, A.org, { reply, path, body: "hijack", actorId: null, includeEntry: true, autoEnabled: true, now: NOW }).then((r) => r.ok, () => false);
      expect(sent).toBe(false);
      const direct = await service.rpc("ai_auto_reply_enqueue", { p_organization_id: A.org, p_reply_id: reply.id, p_body: "hijack", p_disclosure: "x", p_now: NOW.toISOString(), p_path: path, p_actor: randomUUID(), p_auto_enabled: true });
      expect(direct.data?.[0]?.result).toBe("not_found");
    }
    const sample = await service.rpc("ai_auto_reply_record_sample", { p_organization_id: A.org, p_reply_id: reply.id, p_verdict: "different", p_now: NOW.toISOString() });
    expect(sample.data ?? false).toBe(false);
    await service.rpc("ai_auto_reply_mark_reask", { p_organization_id: A.org, p_reply_id: reply.id });
    expect(await fingerprint(B)).toEqual(before);
  }, 30_000);

  it("한 회사의 멈춤 · 넘길 단어 · 한도 · 동의 거둠은 그 회사에만 걸린다", async () => {
    const cases: Array<[string, string, string]> = [
      ["멈춤", `update public.ai_org_settings set auto_paused_at = now() where organization_id = '${B.org}'`, `update public.ai_org_settings set auto_paused_at = null where organization_id = '${B.org}'`],
      ["넘길 단어", `update public.ai_org_settings set auto_handoff_words = array['parking'] where organization_id = '${B.org}'`, `update public.ai_org_settings set auto_handoff_words = '{}' where organization_id = '${B.org}'`],
      ["한도", `update public.organization_settings set guest_ai_monthly_cap_micro_usd = 1 where organization_id = '${B.org}'`, `update public.organization_settings set guest_ai_monthly_cap_micro_usd = 50000000 where organization_id = '${B.org}'`],
      ["동의 거둠", `update public.ai_consents set revoked_at = now() where organization_id = '${B.org}'`, `update public.ai_consents set revoked_at = null where organization_id = '${B.org}'`],
    ];
    for (const [label, on, off] of cases) {
      await ask(A, "Is there a parking space?");
      await ask(B, "Is there a parking space?");
      await psql(`${on};`);
      const b = await runAutoReplies(service, B.org, deps("parking"));
      const a = await runAutoReplies(service, A.org, deps("parking"));
      await psql(`${off};`);
      expect([label, b.queued, a.queued]).toEqual([label, 0, 1]);
      // 막혔던 대화가 다음 경우에 섞이지 않게 정리한다.
      await psql(`delete from public.guest_conversations where organization_id = '${B.org}' and provider_booking_id like 'same-%';`);
    }
  }, 60_000);

  it("비교 · 품질 숫자 · 주제 내리기는 회사마다 따로", async () => {
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "");
    const { conversation } = await ask(A, "Is there a parking space?");
    await runAutoReplies(service, A.org, deps("parking"));
    await service.from("guest_messages").insert({ organization_id: A.org, conversation_id: conversation, provider: "beds24", direction: "host", origin: "staff", body: "Yes, next door.", sent_at: at(-1) });
    // 직원 글 뒤 15분을 기다린다(§5-16) — 시계를 돌리는 대신 이 대화만 그만큼 앞으로 옮긴다.
    await psql(`update public.guest_messages set sent_at = sent_at - interval '20 minutes' where conversation_id = '${conversation}';
      update public.ai_auto_replies set guest_sent_at = guest_sent_at - interval '20 minutes' where conversation_id = '${conversation}';`);
    const before = await fingerprint(B);
    prompts = [];
    expect((await runAutoReplies(service, A.org, deps("parking"))).compare?.compared ?? 0).toBeGreaterThan(0);
    for (const p of prompts) expect(p.text).not.toContain(B.mark);
    expect(await fingerprint(B)).toEqual(before);

    // 비교 보기 — 진짜 DB 에서 이어 보기까지. 알파가 알파 주제를 봐도 브라보 글은 없고, 자기 비교 수와 같다.
    const seen = new Set<string>();
    let cursor: AutoReplyCompareCursor | null = null;
    do {
      const page: AutoReplyComparisonPage = await loadAutoReplyComparisons(service, { organizationId: A.org, locale: "en" }, { topicKey: "parking", filter: "same", cursor });
      if (page.stats) expect(page.stats.same).toBe(31);
      expect(JSON.stringify(page)).not.toContain(B.mark);
      for (const item of page.items) seen.add(item.id);
      cursor = page.next;
    } while (cursor);
    expect(seen.size).toBe(31);
    const [latest] = (await loadAutoReplyComparisons(service, { organizationId: A.org, locale: "en" }, { topicKey: "parking", filter: "same", cursor: null })).items;
    expect(latest).toMatchObject({ question: "Is there a parking space?", staff: { kind: "reply", text: "Yes, next door." }, building: "Same House" });
    const theirs = await loadAutoReplyComparisons(service, { organizationId: B.org, locale: "en" }, { topicKey: "parking", filter: "same", cursor: null });
    expect(theirs.stats?.same).toBe(30);
    expect(JSON.stringify(theirs)).not.toContain(A.mark);

    // 브라보의 주차만 나쁘게 → 브라보의 주차만 내려간다.
    await psql(`update public.ai_auto_samples set verdict = 'different' where organization_id = '${B.org}' and topic_key = 'parking';
      update public.ai_org_settings set auto_quality_checked_at = now() - interval '2 days' where organization_id in ('${A.org}', '${B.org}');`);
    const modes = async (c: Company) => Object.fromEntries(((await service.from("ai_auto_policies").select("topic_key, mode").eq("organization_id", c.org)).data ?? []).map((row) => [row.topic_key, row.mode]));
    expect((await runAutoReplies(service, A.org, deps("parking"))).demoted).toBe(0);
    expect((await runAutoReplies(service, B.org, deps("parking"))).demoted).toBe(1);
    expect(await modes(A)).toEqual({ parking: "auto", wifi: "auto" });
    expect(await modes(B)).toEqual({ parking: "confirm", wifi: "auto" });
  }, 30_000);

  it("자동으로 보내지 않았을 답은 비교 보기에만 남고, 점수 · 켜기 기준에서는 빠진다(51d §5-10)", async () => {
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "");
    const quality = async () => (await service.rpc("ai_auto_quality", { p_organization_id: A.org, p_since: at(-90 * 1440) })).data?.find((row) => row.topic_key === "wifi");
    const before = await quality();
    expect(before).toMatchObject({ excluded: 0 });
    const { conversation, message } = await ask(A, "What is the wifi password?");
    // 직원이 10분 전까지 이 대화에 답하고 있었다 — 켜져 있어도 AI 가 끼어들지 않는다.
    const earlier = await service.from("guest_messages").insert([
      { organization_id: A.org, conversation_id: conversation, provider: "beds24", direction: "guest", body: `${A.mark} Guest here, the router is broken. We used ${A.wifi}.`, sent_at: at(-15) },
      { organization_id: A.org, conversation_id: conversation, provider: "beds24", direction: "host", origin: "staff", body: "A colleague is on the way.", sent_at: at(-10) },
    ]);
    expect(earlier.error).toBeNull();
    await runAutoReplies(service, A.org, deps("wifi", "Use {wifi}"));
    expect((await replyOf(conversation))?.reason_codes).toContain("human_active");
    // 앞 대화가 두 지시문에 들어가고, 손님 이름 · 와이파이 값은 가려졌다.
    for (const stage of ["classify", "draft"]) {
      const text = prompts.filter((p) => p.stage === stage).map((p) => p.text).join("\n");
      expect(text).toContain("the router is broken");
      expect(text).toContain("A colleague is on the way.");
      expect(text).not.toContain(`${A.mark} Guest here`);
      expect(text).not.toContain(A.wifi);
    }

    await service.from("guest_messages").insert({ organization_id: A.org, conversation_id: conversation, provider: "beds24", direction: "host", origin: "staff", body: "He is at your door.", sent_at: at(-1) });
    await runAutoReplies(service, A.org, deps("wifi"));
    const after = (await quality())!;
    expect(after).toMatchObject({ samples: before!.samples, same_count: before!.same_count, answered: before!.answered, excluded: 1, excluded_same: 1, excluded_reask: 0 });
    const page = await loadAutoReplyComparisons(service, { organizationId: A.org, locale: "en" }, { topicKey: "wifi", filter: "same", cursor: null });
    expect(page.items[0]).toMatchObject({ id: message, counted: false });
    expect(page.items[1].counted).toBe(true);

    // 켜기 판정도 같은 셈 — 모든 표본을 빼면 기준을 못 넘고, 되돌리면 켜진다.
    const turnOn = async () => {
      await psql(`update public.ai_auto_policies set mode = 'draft', auto_off_at = null where organization_id = '${A.org}' and topic_key = 'wifi';`);
      return (await service.rpc("ai_auto_set_topic_mode", { p_organization_id: A.org, p_topic_key: "wifi", p_mode: "auto", p_actor: null as never, p_now: NOW.toISOString(), p_quality_days: 90 })).data;
    };
    await psql(`update public.ai_org_settings set auto_min_samples = ${after.samples} where organization_id = '${A.org}';`);
    expect(await turnOn()).toBe("ok");
    await psql(`update public.ai_org_settings set auto_min_samples = ${after.samples + 1} where organization_id = '${A.org}';`);
    expect(await turnOn()).toBe("not_ready");
  }, 30_000);

  it("오늘 가입한 빈 회사 — 다른 회사 자료로 답을 만들지도 보내지도 않는다", async () => {
    const { conversation } = await ask(EMPTY, "Is there a parking space?");
    const others = await Promise.all([fingerprint(A), fingerprint(B)]);
    const out = await runAutoReplies(service, EMPTY.org, deps("parking"));
    expect(out).toMatchObject({ queued: 0, failed: 0 });
    for (const text of outgoing()) for (const c of [A, B]) expect(text).not.toContain(c.mark);
    const reply = await replyOf(conversation);
    // 자동 응답을 켠 건물이 없으면 비교만 한다.
    expect(reply).toMatchObject({ status: "shadow", body: null });
    expect(await hostLines(conversation)).toEqual([]);
    expect(await Promise.all([fingerprint(A), fingerprint(B)])).toEqual(others);
  }, 30_000);
});
