import "server-only";

/**
 * 지식베이스 화면(묶음 E0) 서버 읽기 · 쓰기 도우미 — `src/actions/knowledge-base.ts` 가 쓴다. docs/product/51a §10-8.
 *
 * - 모든 쿼리는 service_role + `organization_id` 조건(사람 쓰기 RLS 정책 없음, 51a §3-3). 조직 id 는 액션이 세션에서 넘긴다.
 * - 비밀 값(와이파이 · 출입 번호)은 이 파일 밖으로 나가지 않는다 — 글에서 자리 표시로 바꾸는 데만 쓴다.
 */

import { maskGreetingNames } from "@/lib/guest-messages/ai-assist-model";
import { getOrgBuildingCatalog, getOrgBuildingNames } from "@/lib/buildings/catalog";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import {
  KB_LIMITS,
  KB_USAGE_WINDOW_DAYS,
  itemState,
  isDefaultTopicKey,
  pickLocalizedName,
  placeholdersOf,
  replaceSecretValues,
  sanitizeTexts,
  toKbCandidate,
  translatedLangsOf,
  type KbSecretValues,
} from "@/lib/ai/kb-model";
import type {
  KbAudience,
  KbBuilding,
  KbCandidate,
  KbCandidateSource,
  KbItemDetail,
  KbItemSummary,
  KbScope,
  KbStatus,
  KbTopic,
} from "@/lib/ai/kb-types";
import { GUEST_LANGS } from "@/lib/guest-messages/guest-info-model";
import { loadBuildingGuestInfos } from "@/lib/guest-messages/guest-info-server";
import { localizeBuildingName } from "@/lib/room-label-normalization";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { zonedToday } from "@/lib/zoned-date";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export const ITEM_COLUMNS =
  "id, topic_key, scope, building_id, room_id, audience, status, source, valid_from, valid_until, version, approved_at, created_at, updated_at";

export type ItemRow = {
  id: string;
  topic_key: string;
  scope: KbScope;
  building_id: string | null;
  room_id: string | null;
  audience: KbAudience;
  status: KbStatus;
  source: "manual" | "questionnaire" | "beds24_import" | "past_conversation" | "saved_reply" | "staff_edit";
  valid_from: string | null;
  valid_until: string | null;
  version: number;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
};

type TextRow = { item_id: string; lang: string; body: string; machine_translated: boolean };

export type KbOrgContext = { timezone: string; today: string; baseLang: string; languages: string[] };

function fail(what: string, error: { code?: string } | null): never {
  throw new Error(`kb ${what} failed: ${error?.code ?? "unknown"}`);
}

export async function loadKbOrgContext(service: Service, organizationId: string, now: Date = new Date()): Promise<KbOrgContext> {
  const [org, settings] = await Promise.all([
    service.from("organizations").select("timezone, default_locale").eq("id", organizationId).maybeSingle(),
    service.from("ai_org_settings").select("languages").eq("organization_id", organizationId).maybeSingle(),
  ]);
  if (org.error) fail("org read", org.error);
  if (settings.error) fail("ai settings read", settings.error);
  const timezone = org.data?.timezone;
  if (!timezone) throw new Error("kb org timezone missing");
  const baseLang = org.data?.default_locale ?? "en";
  const langs = settings.data?.languages?.length ? settings.data.languages : [...GUEST_LANGS];
  return { timezone, today: zonedToday(timezone, now), baseLang, languages: [...new Set([baseLang, ...langs])] };
}

/** 지난 30일 근거로 쓰인 횟수(시험 실행 제외) — DB 함수 `ai_kb_usage_counts`. */
export async function loadKbUsage(
  service: Service,
  organizationId: string,
  itemIds: readonly string[] | null,
  now: Date = new Date(),
): Promise<Map<string, number>> {
  if (itemIds && itemIds.length === 0) return new Map();
  const since = new Date(now.getTime() - KB_USAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await service.rpc("ai_kb_usage_counts", {
    p_organization_id: organizationId,
    p_since: since,
    ...(itemIds ? { p_item_ids: [...itemIds] } : {}),
  });
  if (error) fail("usage read", error);
  return new Map(((data ?? []) as Array<{ item_id: string; uses: number }>).map((row) => [row.item_id, Number(row.uses) || 0]));
}

/** 건물 칸의 비밀 값(모든 건물의 와이파이 이름 · 비밀번호 / 공용 출입 번호). 방 번호는 저장소 안에서 가린다(51a §10-9). */
export async function loadKbSecrets(service: Service, organizationId: string): Promise<KbSecretValues> {
  const buildings = await loadBuildingGuestInfos(service, organizationId);
  const wifi: string[] = [];
  const entry: string[] = [];
  for (const building of buildings) {
    for (const value of [building.guestInfo.wifiName, building.guestInfo.wifiPassword]) if (value.trim()) wifi.push(value);
    for (const access of building.sharedAccess) if (access.code.trim()) entry.push(access.code);
  }
  return { wifi, entry };
}

export async function loadItemRows(service: Service, organizationId: string, ids?: readonly string[]): Promise<ItemRow[]> {
  const rows: ItemRow[] = [];
  // 한 번에 1,000줄까지만 온다 — 객실마다 답이 있는 회사도 끝까지 읽는다.
  for (let from = 0; ; from += 1_000) {
    let query = service.from("knowledge_items").select(ITEM_COLUMNS).eq("organization_id", organizationId);
    if (ids) query = query.in("id", [...ids]);
    const { data, error } = await query.order("topic_key").order("created_at").order("id").range(from, from + 999);
    if (error) fail("items read", error);
    rows.push(...((data ?? []) as ItemRow[]));
    if ((data ?? []).length < 1_000) return rows;
  }
}

export async function loadTextRows(service: Service, organizationId: string, itemIds?: readonly string[]): Promise<TextRow[]> {
  if (itemIds && itemIds.length === 0) return [];
  let query = service.from("knowledge_item_texts").select("item_id, lang, body, machine_translated").eq("organization_id", organizationId);
  if (itemIds) query = query.in("item_id", [...itemIds]);
  const { data, error } = await query.order("lang");
  if (error) fail("texts read", error);
  return (data ?? []) as TextRow[];
}

export function toSummary(row: ItemRow, texts: readonly TextRow[], ctx: KbOrgContext, usage: ReadonlyMap<string, number>): KbItemSummary {
  const validFrom = row.valid_from;
  const validUntil = row.valid_until;
  return {
    id: row.id,
    topicKey: row.topic_key,
    scope: row.scope,
    buildingId: row.building_id,
    roomId: row.room_id,
    audience: row.audience,
    status: row.status,
    state: itemState({ status: row.status, validFrom, validUntil }, ctx.today),
    validFrom,
    validUntil,
    languages: texts.map((text) => ({ lang: text.lang, machineTranslated: text.machine_translated })),
    translatedLangs: translatedLangsOf(
      texts.map((text) => text.lang),
      ctx.languages,
    ),
    usage30d: usage.get(row.id) ?? 0,
    placeholders: placeholdersOf(texts.map((text) => text.body)),
    version: row.version,
    source: row.source,
    updatedAt: row.updated_at,
  };
}

export async function loadKbItemDetail(service: Service, organizationId: string, id: string, ctx: KbOrgContext): Promise<KbItemDetail | null> {
  const [rows, texts, usage] = await Promise.all([
    loadItemRows(service, organizationId, [id]),
    loadTextRows(service, organizationId, [id]),
    loadKbUsage(service, organizationId, [id]),
  ]);
  const row = rows[0];
  if (!row) return null;
  return {
    ...toSummary(row, texts, ctx, usage),
    texts: texts.map((text) => ({ lang: text.lang, body: text.body, machineTranslated: text.machine_translated })),
    approvedAt: row.approved_at,
    createdAt: row.created_at,
  };
}

/** 주제 열 — 플랫폼 기본 20개(이름은 i18n) + 회사가 더한 주제(이름 = 회사 값). 기본 키 줄은 「자동 금지」 표시만 가져온다. */
export async function loadKbTopics(service: Service, organizationId: string, locale: string): Promise<KbTopic[]> {
  const { data, error } = await service
    .from("knowledge_topics_custom")
    .select("key, name, never_auto, created_at")
    .eq("organization_id", organizationId)
    .order("created_at");
  if (error) fail("topics read", error);
  const rows = data ?? [];
  const neverAuto = new Map(rows.map((row) => [row.key, row.never_auto]));
  return [
    ...KB_DEFAULT_TOPIC_KEYS.map((key) => ({ key, name: null, custom: false, neverAuto: neverAuto.get(key) ?? false })),
    ...rows
      .filter((row) => !isDefaultTopicKey(row.key))
      .map((row) => ({ key: row.key, name: pickLocalizedName(row.name, locale), custom: true, neverAuto: row.never_auto })),
  ];
}

export async function topicExists(service: Service, organizationId: string, key: string): Promise<boolean> {
  if (isDefaultTopicKey(key)) return true;
  const { data, error } = await service
    .from("knowledge_topics_custom")
    .select("key")
    .eq("organization_id", organizationId)
    .eq("key", key)
    .maybeSingle();
  if (error) fail("topic read", error);
  return Boolean(data);
}

/** 건물 열 — 보관 건물 빼고 카탈로그 순서 · 방은 `rooms.property_id → properties.building_id`. */
export async function loadKbBuildings(service: Service, organizationId: string, locale: string): Promise<KbBuilding[]> {
  const [catalog, names, properties, rooms] = await Promise.all([
    getOrgBuildingCatalog(organizationId),
    getOrgBuildingNames(organizationId, locale),
    service.from("properties").select("id, building_id").eq("organization_id", organizationId),
    service.from("rooms").select("id, property_id, room_label").eq("organization_id", organizationId).order("room_label"),
  ]);
  if (properties.error) fail("properties read", properties.error);
  if (rooms.error) fail("rooms read", rooms.error);
  const buildingOfProperty = new Map((properties.data ?? []).map((row) => [row.id, row.building_id]));
  const roomsByBuilding = new Map<string, Array<{ id: string; label: string }>>();
  for (const room of rooms.data ?? []) {
    const buildingId = buildingOfProperty.get(room.property_id);
    if (!buildingId) continue;
    const list = roomsByBuilding.get(buildingId) ?? [];
    list.push({ id: room.id, label: room.room_label });
    roomsByBuilding.set(buildingId, list);
  }
  return catalog.list.map((building) => ({
    id: building.id,
    canonicalName: building.canonicalName,
    name: localizeBuildingName(building.canonicalName, names),
    rooms: roomsByBuilding.get(building.id) ?? [],
  }));
}

export async function buildingBelongs(organizationId: string, buildingId: string): Promise<boolean> {
  const catalog = await getOrgBuildingCatalog(organizationId);
  return catalog.byId.has(buildingId);
}

const CANDIDATE_COLUMNS = "id, source, topic_key, building_id, room_id, draft_body, created_at, status, differs_from_item_id";

export type CandidateRow = {
  id: string;
  source: KbCandidateSource;
  topic_key: string | null;
  building_id: string | null;
  room_id: string | null;
  draft_body: unknown;
  created_at: string;
  status: "pending" | "approved" | "dismissed";
  differs_from_item_id?: string | null;
};

/** 대기 후보를 한 번에 읽는 수 — 검토 한 건의 근거가 중간에서 잘리지 않게 넉넉히(API 한 번 상한). 메뉴 숫자도 같은 수까지 센다. */
export const KB_PENDING_READ_LIMIT = 1_000;

export async function loadCandidateRows(
  service: Service,
  organizationId: string,
  filter: { ids?: readonly string[]; pendingOnly?: boolean; excludedOnly?: boolean },
): Promise<CandidateRow[]> {
  let query = service.from("knowledge_candidates").select(CANDIDATE_COLUMNS).eq("organization_id", organizationId);
  if (filter.ids) query = query.in("id", [...filter.ids]);
  if (filter.pendingOnly) query = query.eq("status", "pending");
  if (filter.excludedOnly) query = query.eq("status", "dismissed").eq("draft_body->>review_state", "excluded");
  const { data, error } = await query.order("created_at", { ascending: false }).limit(filter.pendingOnly ? KB_PENDING_READ_LIMIT : 200);
  if (error) fail("candidates read", error);
  return (data ?? []) as CandidateRow[];
}

/** 후보 → 화면 모양. 글 속 실제 비밀 값은 자리 표시로 바꿔 보여 준다(값은 화면에 안 나감). */
export function candidateForView(row: CandidateRow, secrets: KbSecretValues): KbCandidate {
  const candidate = toKbCandidate(row);
  // 예전에 가져온 지난 대화에는 인사말의 고객 이름이 남아 있을 수 있다 — 화면 · 번역 · 정리 모두 가린 글로.
  const past = row.source === "past_conversation";
  const cleanText = (text: string) => replaceSecretValues(past ? maskGreetingNames(text) : text, secrets).body;
  const clean = (text: string | null) => (text ? cleanText(text) : text);
  return {
    ...candidate,
    question: clean(candidate.question),
    answer: clean(candidate.answer),
    bodies: Object.fromEntries(Object.entries(candidate.bodies).map(([lang, body]) => [lang, replaceSecretValues(body, secrets).body])),
    ...(candidate.review
      ? {
          review: {
            ...candidate.review,
            texts: Object.fromEntries(Object.entries(candidate.review.texts).map(([lang, body]) => [lang, cleanText(body)])),
            varies: Object.fromEntries(Object.entries(candidate.review.varies).map(([lang, body]) => [lang, cleanText(body)])),
          },
        }
      : {}),
  };
}

/**
 * 넘긴 일 답장 → 승인 대기 후보(같은 넘긴 일은 한 번만 — (조직, source, source_ref) 고유).
 * 「보내고 닫기」(`sendAndCloseHandoff`)와 지식베이스 「넘긴 일에서 후보 만들기」가 같이 쓴다.
 * 돌려주는 `created` = 이번에 새로 만들었나(이미 있으면 그 후보 id · false).
 */
/**
 * 넘긴 일 뒤에 그 대화로 실제 보낸 우리 글(최신 20개) — 보낸 글(body)과 직원 언어 원문(body_translated). 후보의 답은 이 안에서만 고른다.
 */
export async function loadHandoffReplies(
  service: Service,
  organizationId: string,
  conversationId: string,
  handoffCreatedAt: string,
): Promise<Array<{ body: string; original: string | null }>> {
  const replies = await service
    .from("guest_messages")
    .select("body, body_translated")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "host")
    .gte("sent_at", handoffCreatedAt)
    .order("sent_at", { ascending: false })
    .limit(20);
  if (replies.error) fail("reply read", replies.error);
  return ((replies.data ?? []) as Array<{ body: string | null; body_translated: string | null }>)
    .filter((row) => row.body?.trim())
    .map((row) => ({ body: row.body!.trim(), original: row.body_translated?.trim() || null }));
}

/** 화면이 보낸 글 중 실제 보낸 우리 글(보낸 글 또는 원문)과 같은 첫 번째. 없으면 null. */
export function pickSentAnswer(replies: ReadonlyArray<{ body: string; original: string | null }>, wanted: ReadonlyArray<string>): string | null {
  const sent = new Set(replies.flatMap((row) => (row.original ? [row.body, row.original] : [row.body])));
  return wanted.map((text) => text.trim()).find((text) => text && sent.has(text)) ?? null;
}

export async function saveHandoffKbCandidate(
  service: Service,
  input: {
    organizationId: string;
    handoffId: string;
    conversationId: string;
    buildingId: string | null;
    roomId?: string | null;
    topicKey?: string | null;
    reasonCode: string;
    createdAt: string;
    answer: string;
  },
): Promise<{ id: string; created: boolean } | null> {
  const sourceRef = `handoff:${input.handoffId}`;
  const findExisting = () =>
    service
      .from("knowledge_candidates")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("source", "handoff")
      .eq("source_ref", sourceRef)
      .maybeSingle();
  const before = await findExisting();
  if (before.error) {
    console.error("[kb] candidate read", before.error.code ?? "unknown");
    return null;
  }
  if (before.data) return { id: before.data.id, created: false };
  const question = await service
    .from("guest_messages")
    .select("body")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .eq("direction", "guest")
    .lte("sent_at", input.createdAt)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (question.error) console.error("[kb] candidate question read", question.error.code ?? "unknown");
  // 저장 전 가리기 — 저장소(Vault) 값(DB 안) 다음 건물 정보 칸 값. 못 가리면 저장하지 않는다.
  const rawQuestion = question.data?.body ? question.data.body.slice(0, KB_LIMITS.candidateText) : null;
  const [masked, secrets] = await Promise.all([
    maskStoredAccessCodes(service, input.organizationId, [input.answer, rawQuestion ?? ""]).catch(() => null),
    loadKbSecrets(service, input.organizationId).catch(() => null),
  ]);
  if (!masked || !secrets) {
    console.error("[kb] candidate mask failed");
    return null;
  }
  const [cleanAnswer, cleanQuestion] = sanitizeTexts(
    [
      { lang: "answer", body: masked[0] },
      { lang: "question", body: masked[1] },
    ],
    secrets,
  ).texts.map((text) => text.body);
  const res = await service
    .from("knowledge_candidates")
    .upsert(
      {
        organization_id: input.organizationId,
        source: "handoff",
        source_ref: sourceRef,
        building_id: input.buildingId,
        room_id: input.roomId ?? null,
        topic_key: input.topicKey ?? null,
        draft_body: {
          kind: "handoff",
          handoff_id: input.handoffId,
          conversation_id: input.conversationId,
          reason_code: input.reasonCode,
          question: rawQuestion === null ? null : cleanQuestion.slice(0, KB_LIMITS.candidateText),
          answer: cleanAnswer.slice(0, KB_LIMITS.candidateText),
        },
      },
      { onConflict: "organization_id,source,source_ref", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (res.error) {
    console.error("[kb] candidate save", res.error.code ?? "unknown");
    return null;
  }
  if (res.data?.id) return { id: res.data.id, created: true };
  // 그 사이 다른 요청이 먼저 넣었다(고유 키로 건너뜀).
  const raced = await findExisting();
  return raced.data ? { id: raced.data.id, created: false } : null;
}
