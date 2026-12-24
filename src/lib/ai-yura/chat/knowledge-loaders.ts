/**
 * 유라 「지식베이스 · AI 근거」 읽기(Y5-4b) — 문서 51c 「Y5-4b」.
 *
 * 화면이 쓰는 서버 액션을 그대로 부른다(권한 · 회사 범위는 액션이 다시 본다). 여기서 하는 일은 세 가지뿐이다.
 *  1. 나가는 글을 **자르기 전에** 가린다 — 메시지 읽기와 같은 3단계(`maskTexts`: 저장소 번호 → 건물 값 → 전화 · 이메일 · 번호 문장).
 *     가리기에 필요한 읽기가 실패하면 던진다 — 도구는 `failed` 로 답하고 원문은 나가지 않는다.
 *  2. 넘기지 않을 칸을 뺀다 — 출입 번호 끝 2자리 · 가져온 곳 이름, 자료 주소(호스트만), 가져오기 바깥 열쇠, 건물 · 방 · 후보의 내부 id.
 *  3. 건물 · 방 · 주제 이름을 보는 사람 언어로 바꾸고, 시각을 화면 시각으로 바꾼다.
 *
 * 이 길에는 쓰기 · 모델 호출 · 번역 · 봄 표시 · 감사 기록이 없다(import 목록은 `yura-knowledge.test.ts` 가 고정한다).
 */
import "server-only";

import { getConversationAiView, getEvidenceText } from "@/actions/guest-conversation-ai";
import { getReplyCandidates } from "@/actions/guest-message-candidates";
import { getKnowledgeItem, listExcludedReplies, listKnowledgeBase, listKnowledgeCandidates } from "@/actions/knowledge-base";
import { getEquipmentGrid } from "@/actions/knowledge-equipment";
import { getKnowledgeImportJob, getKnowledgeImportStatus, listKnowledgeImportJobs } from "@/actions/knowledge-import";
import { listReferenceSources } from "@/actions/knowledge-reference";
import { getReferenceSourceDetail } from "@/actions/knowledge-reference-detail";
import { listRoomAccessCodes } from "@/actions/room-access-codes";
import { groupEquipmentRooms, type EquipmentRoomGroup, type EquipmentRoomUnit } from "@/lib/ai/equipment-model";
import type { EquipmentCell, EquipmentEvidence } from "@/lib/ai/equipment-types";
import { reviewBuckets, reviewCount } from "@/lib/ai/kb-review-model";
import { KB_PENDING_READ_LIMIT, loadKbBuildings, loadKbTopics, loadTextRows } from "@/lib/ai/kb-server";
import type { KbBuilding, KbCandidate, KbImportJob, KbItemSummary, KbTopic } from "@/lib/ai/kb-types";
import type { ReferenceSource } from "@/lib/ai/reference-types";
import { getDictionary } from "@/lib/i18n";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type {
  YuraEquipmentCell,
  YuraEquipmentEvidence,
  YuraImportRun,
  YuraKnowledgeAnswer,
  YuraKnowledgeCandidate,
  YuraKnowledgeLoaders,
  YuraKnowledgePlace,
  YuraReferenceSource,
  YuraReplyCandidate,
  YuraRoomCodeKind,
  YuraRoomCodeState,
} from "../tools/knowledge-types";
import type { OutsideMaskOptions } from "../tools/outside-text";
import { maskTexts, type MaskItem } from "./guest-messages-loaders";
import { screenLocalTime } from "./screen-time";

/** 회사가 쓴 글(지식 답 · 자료 · 메모) — 주소 · 우편번호는 남긴다. 비밀 값 · 전화 · 이메일은 똑같이 가린다. */
const ORG: OutsideMaskOptions = { source: "org" };
/** 건물 · 객실 이름 — 등록된 비밀 값 · 연락처만 가린다(방 번호는 남는다). */
/** 본체 액션이 한 번에 읽는 줄 수 — 여기에 닿으면 「더 있을 수 있음」으로 알린다. */
const EXCLUDED_READ_LIMIT = 200;
const IMPORT_ITEMS_READ_LIMIT = 500;
const CODE_KINDS: readonly YuraRoomCodeKind[] = ["entry", "wifi_name", "wifi_password"];

type Failure = { ok: false; error: string };
const denied = (result: Failure) => ({ error: result.error === "forbidden" ? ("forbidden" as const) : ("failed" as const), ok: false as const });
const deniedOrMissing = (result: Failure) => ({
  error: result.error === "forbidden" ? ("forbidden" as const) : result.error === "not_found" || result.error === "invalid" ? ("not_found" as const) : ("failed" as const),
  ok: false as const,
});

const at = (value: string | null | undefined) => (value ? screenLocalTime(value) : null);
/** 바깥 서비스 이름이 든 값(가져오기 종류 · 오류 코드)을 중립 이름으로. */
const neutral = (value: string | null) => (value === null ? null : value.replace(/beds24_airbnb_listing/g, "channel_listing").replace(/beds24_property_texts/g, "channel_listing_text").replace(/beds24/g, "channel"));

/** 가릴 글을 모았다가 한 번에 가린다 — `add` 가 준 번호로 가린 글을 찾는다. */
function maskQueue(session: AppSession) {
  const items: MaskItem[] = [];
  return {
    add(text: string | null | undefined, options?: OutsideMaskOptions): number {
      items.push(options ? { options, text } : text);
      return items.length - 1;
    },
    run: () => maskTexts(session, items),
  };
}

type Places = {
  property(buildingId: string | null): string | null;
  propertyByCanonical(name: string | null): string | null;
  room(buildingId: string | null, roomId: string | null): string | null;
  list: YuraKnowledgePlace[];
};

/** 객실 이름에서 앞의 건물 이름을 뗀다(「건물 101」 → 「101」) — 세 도구가 같은 방을 같은 이름으로 부른다. */
function shortRoom(label: string, buildingNames: readonly string[]): string {
  const trimmed = label.trim();
  for (const name of buildingNames) {
    const prefix = name.trim();
    if (!prefix || trimmed.length <= prefix.length || trimmed.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) continue;
    const rest = trimmed.slice(prefix.length);
    if (!/^[\s\-_·:/]/.test(rest)) continue;
    const short = rest.replace(/^[\s\-_·:/]+/, "");
    if (short) return short;
  }
  return trimmed;
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** 겹치는 이름에 순번을 붙여 서로 다르게 만든다(겹치지 않는 이름은 그대로). */
function numbered(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  const total = new Map<string, number>();
  for (const name of names) total.set(name.trim().toLowerCase(), (total.get(name.trim().toLowerCase()) ?? 0) + 1);
  return names.map((name) => {
    const key = name.trim().toLowerCase();
    if ((total.get(key) ?? 0) < 2) return name;
    const order = (seen.get(key) ?? 0) + 1;
    seen.set(key, order);
    return `${name} (${order})`;
  });
}

const UNIT_READ_CHUNK = 100;
/** 표기가 겹치는 방들의 숙소 이름을 읽는다(회사 범위) — 설비 표와 같은 줄 이름을 만들 때만 쓴다. 읽기 실패는 던진다. */
async function loadRoomUnits(session: AppSession, rooms: ReadonlyArray<{ buildingId: string; roomId: string }>): Promise<EquipmentRoomUnit[]> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const buildingOf = new Map(rooms.map((room) => [room.roomId, room.buildingId]));
  const roomRows: Array<{ id: string; property_id: string; room_label: string | null }> = [];
  const ids = [...buildingOf.keys()];
  for (let start = 0; start < ids.length; start += UNIT_READ_CHUNK) {
    const { data, error } = await service
      .from("rooms")
      .select("id, property_id, room_label")
      .eq("organization_id", organizationId)
      .in("id", ids.slice(start, start + UNIT_READ_CHUNK));
    if (error) throw new Error(`yura room units read failed: ${error.message}`);
    roomRows.push(...(data ?? []));
  }
  const propertyName = new Map<string, string | null>();
  const propertyIds = [...new Set(roomRows.map((row) => row.property_id))];
  for (let start = 0; start < propertyIds.length; start += UNIT_READ_CHUNK) {
    const { data, error } = await service
      .from("properties")
      .select("id, name")
      .eq("organization_id", organizationId)
      .in("id", propertyIds.slice(start, start + UNIT_READ_CHUNK));
    if (error) throw new Error(`yura room units read failed: ${error.message}`);
    for (const row of data ?? []) propertyName.set(row.id, row.name);
  }
  return roomRows.flatMap((row) => {
    const buildingId = buildingOf.get(row.id);
    return buildingId ? [{ buildingId, id: row.id, propertyName: propertyName.get(row.property_id) ?? null, roomLabel: row.room_label ?? "" }] : [];
  });
}

/**
 * 건물 · 객실 목록 — 이름은 식별자라 가리지 않는다(유라의 다른 도구와 같다). 걸러내기는 내부 id 로 하고, 이름은 보여 주기 · 입력 맞추기에만 쓴다.
 * - 표시 이름이 같은 건물 둘은 `이름 (기준 이름)`(그래도 같으면 순번)으로 나눈다.
 * - 같은 건물에서 방 표기가 겹치면 설비 표와 같은 줄 이름(`groupEquipmentRooms`)을 쓴다: 같은 실제 방의 판매 단위는 한 이름으로 묶이고,
 *   숙소가 다른 방은 `101 (숙소 이름)` 으로 나뉜다. 겹치지 않는 건물은 추가로 읽지 않는다.
 */
async function placesOf(session: AppSession, buildings: readonly KbBuilding[]): Promise<Places> {
  const nameCount = new Map<string, number>();
  for (const building of buildings) nameCount.set(building.name.trim().toLowerCase(), (nameCount.get(building.name.trim().toLowerCase()) ?? 0) + 1);
  const propertyNames = numbered(
    buildings.map((building) =>
      (nameCount.get(building.name.trim().toLowerCase()) ?? 0) > 1 && building.canonicalName ? `${building.name} (${building.canonicalName})` : building.name,
    ),
  );
  const base = buildings.map((building) => building.rooms.map((room) => shortRoom(room.label, [building.name, building.canonicalName])));
  const clashing = buildings.flatMap((building, index) => {
    const labels = base[index]!.map((label) => label.toLowerCase());
    return new Set(labels).size === labels.length ? [] : building.rooms.map((room) => ({ buildingId: building.id, roomId: room.id }));
  });
  const groups = clashing.length > 0 ? groupEquipmentRooms(await loadRoomUnits(session, clashing)) : new Map<string, EquipmentRoomGroup[]>();
  const clashingBuildings = new Set(clashing.map((room) => room.buildingId));
  const roomName = new Map<string, string>();
  const list = buildings.map((building, index): YuraKnowledgePlace => {
    const labels = base[index]!;
    const groupOf = new Map((groups.get(building.id) ?? []).flatMap((group) => group.roomIds.map((roomId) => [roomId, group] as const)));
    // 줄 = 같은 실제 방(판매 단위 묶음) 하나. 묶음을 모르는 방은 방마다 한 줄.
    const rows = new Map<string, { aliases: Set<string>; label: string; roomIds: string[] }>();
    building.rooms.forEach((room, roomIndex) => {
      const group = groupOf.get(room.id);
      const key = clashingBuildings.has(building.id) ? (group ? `g:${group.key}` : `r:${room.id}`) : `l:${labels[roomIndex]!.toLowerCase()}`;
      const row = rows.get(key) ?? { aliases: new Set<string>(), label: group ? shortRoom(group.label, [building.name, building.canonicalName]) : labels[roomIndex]!, roomIds: [] };
      row.roomIds.push(room.id);
      row.aliases.add(labels[roomIndex]!);
      rows.set(key, row);
    });
    const rowList = [...rows.values()];
    const finalNames = numbered(rowList.map((row) => row.label));
    const rooms = rowList.map((row, rowIndex) => {
      const name = finalNames[rowIndex]!;
      for (const roomId of row.roomIds) roomName.set(roomId, name);
      return { aliases: [...row.aliases].filter((alias) => !sameText(alias, name)), room: name, roomIds: row.roomIds };
    });
    const property = propertyNames[index]!;
    return { aliases: sameText(property, building.name) ? [] : [building.name], property, propertyId: building.id, rooms };
  });
  const byId = new Map(buildings.map((building, index) => [building.id, propertyNames[index]!]));
  const byCanonical = new Map(buildings.map((building, index) => [building.canonicalName, propertyNames[index]!]));
  return {
    list,
    property: (buildingId) => (buildingId ? (byId.get(buildingId) ?? null) : null),
    propertyByCanonical: (name) => (name ? (byCanonical.get(name) ?? null) : null),
    room: (_buildingId, roomId) => (roomId ? (roomName.get(roomId) ?? null) : null),
  };
}

/** 회사가 붙인 주제 이름은 글과 똑같이 가린다 — 로더는 이 사본만 쓴다(묶음의 낱말 찾기도 가린 이름만 본다). 주제 키는 그대로라 키로 좁힐 수 있다. */
async function maskedTopics(session: AppSession, topics: readonly KbTopic[]): Promise<KbTopic[]> {
  const queue = maskQueue(session);
  const slots = topics.map((topic) => (topic.name ? queue.add(topic.name, ORG) : null));
  const masked = await queue.run();
  return topics.map((topic, index): KbTopic => {
    const slot = slots[index];
    return slot === null || slot === undefined ? topic : { ...topic, name: masked[slot] ?? "" };
  });
}

/** 주제 이름 — 회사 주제는 회사가 붙인 이름, 기본 주제는 화면 사전 이름, 둘 다 없으면 주제 키. */
function topicNamer(session: AppSession, topics: readonly KbTopic[]) {
  const custom = new Map(topics.flatMap((topic) => (topic.name ? [[topic.key, topic.name] as const] : [])));
  const builtin: Readonly<Record<string, string>> = getDictionary(session.user.preferredLanguage).guestMessages.aiState.topics;
  return (key: string): string => custom.get(key) ?? builtin[key] ?? key;
}

/** 건물 · 객실 목록만. */
async function loadPlaces(session: AppSession): Promise<Places> {
  return placesOf(session, await loadKbBuildings(getSupabaseServiceClient(), session.organization.id, session.user.preferredLanguage));
}

/** 「사람이 답함」으로 정한 주제인가. */
function humanOnlyOf(topics: readonly KbTopic[]) {
  const keys = new Set(topics.filter((topic) => topic.neverAuto).map((topic) => topic.key));
  return (key: string) => keys.has(key);
}

async function loadNames(session: AppSession) {
  const service = getSupabaseServiceClient();
  const [buildings, topics] = await Promise.all([
    loadKbBuildings(service, session.organization.id, session.user.preferredLanguage),
    loadKbTopics(service, session.organization.id, session.user.preferredLanguage),
  ]);
  return { humanOnly: humanOnlyOf(topics), places: await placesOf(session, buildings), topic: topicNamer(session, await maskedTopics(session, topics)) };
}

function answerOf(
  item: KbItemSummary,
  texts: YuraKnowledgeAnswer["texts"],
  names: { humanOnly: (key: string) => boolean; languages: readonly string[]; places: Places; topic: (key: string) => string },
): YuraKnowledgeAnswer {
  return {
    answerId: item.id,
    audience: item.audience,
    humanOnly: names.humanOnly(item.topicKey),
    missingLanguages: names.languages.filter((lang) => !item.languages.some((text) => text.lang === lang)),
    property: names.places.property(item.buildingId),
    propertyId: item.buildingId,
    room: names.places.room(item.buildingId, item.roomId),
    roomId: item.roomId,
    scope: item.scope,
    state: item.state,
    status: item.status,
    texts,
    topic: names.topic(item.topicKey),
    topicKey: item.topicKey,
    updatedAt: screenLocalTime(item.updatedAt),
    usedLast30Days: item.usage30d,
    validFrom: item.validFrom,
    validUntil: item.validUntil,
  };
}

async function candidatesOf(session: AppSession, candidates: readonly KbCandidate[]): Promise<{ list: YuraKnowledgeCandidate[]; places: YuraKnowledgePlace[] }> {
  const names = await loadNames(session);
  const locale = session.user.preferredLanguage;
  const queue = maskQueue(session);
  const slots = candidates.map((candidate) => {
    const reviewed = candidate.review?.texts[locale] ?? Object.values(candidate.review?.texts ?? {}).find((text) => text.trim() !== "");
    return {
      answer: queue.add(reviewed ?? candidate.answer ?? candidate.bodies?.[0] ?? "", ORG),
      clashes: (candidate.review?.clashes ?? []).map((clash) => queue.add(clash.sentence, ORG)),
      question: queue.add(candidate.question),
    };
  });
  const masked = await queue.run();
  return {
    list: candidates.map((candidate, index) => {
      const slot = slots[index]!;
      return {
        answer: masked[slot.answer] ?? "",
        createdAt: screenLocalTime(candidate.createdAt),
        differsFromApprovedAnswer: Boolean(candidate.differsFromItemId),
        property: names.places.property(candidate.buildingId),
        propertyId: candidate.buildingId,
        question: masked[slot.question] ?? "",
        replyCount: candidate.importDraft?.kind === "past_reply" ? candidate.importDraft.count : null,
        review: candidate.review
          ? {
              clashes: (candidate.review.clashes ?? []).map((clash, clashIndex) => ({
                approved: clash.approved,
                property: names.places.property(clash.buildingId),
                sentence: masked[slot.clashes[clashIndex]!] ?? "",
                topic: names.topic(clash.topicKey),
              })),
              excludedReason: candidate.review.excludedReason ?? null,
              needsCheck: Boolean(candidate.review.check),
              needsProperty: candidate.review.needsBuilding,
              state: candidate.review.state,
            }
          : null,
        room: names.places.room(candidate.buildingId, candidate.roomId),
        roomId: candidate.roomId,
        source: candidate.source === "beds24_import" ? "channel_import" : candidate.source,
        topic: candidate.topicKey ? names.topic(candidate.topicKey) : null,
        topicKey: candidate.topicKey,
      };
    }),
    places: names.places.list,
  };
}

/** 자료 주소에서 호스트 이름만 — 경로 · 쿼리 · 계정 정보는 버린다. */
function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

function referenceOf(source: ReferenceSource, title: string, places: Places): YuraReferenceSource {
  return {
    addedAt: screenLocalTime(source.createdAt),
    bytes: source.bytes,
    contentChangedAt: at(source.contentChangedAt),
    failingSince: at(source.failSince),
    host: source.kind === "link" ? hostOf(source.url) : null,
    kind: source.kind,
    language: source.language,
    lastError: neutral(source.lastErrorKey),
    lastReadAt: at(source.lastOkAt),
    lastTriedAt: at(source.lastTriedAt),
    openMaskReports: source.openMaskReports,
    pages: source.pages,
    property: places.property(source.buildingId),
    propertyId: source.buildingId,
    refreshMode: source.refreshMode,
    room: places.room(source.buildingId, source.roomId),
    roomId: source.roomId,
    scope: source.scope,
    sourceId: source.id,
    status: source.status,
    title,
  };
}

/** `running` = 지금 실제로 도는 가져오기가 있는가. 기록은 진행 중 · 대기인데 도는 일이 없으면 멈춘 실행이다(상태 · 기록 · 한 건이 같은 규칙). */
const runOf = (job: KbImportJob, running: boolean): YuraImportRun => ({
  attempt: job.attempt,
  created: job.created,
  deferred: job.deferred,
  error: neutral(job.errorCode),
  failed: job.failed,
  finishedAt: at(job.finishedAt),
  runDate: job.runDate,
  runId: job.id,
  skipped: job.skipped,
  stalled: !running && (job.status === "running" || job.status === "queued"),
  startedAt: at(job.startedAt),
  status: job.status,
  trigger: job.trigger,
});

type EvidenceSlot = { quote: number; title: number | null };

export const knowledgeLoaders: YuraKnowledgeLoaders = {
  async conversationAiState(session, conversationId) {
    const result = await getConversationAiView(conversationId);
    if (!result.ok) return deniedOrMissing(result);
    const { view } = result;
    const [pausedBy, staffName] = await maskTexts(session, [
      { options: ORG, text: view.pausedByName },
      { options: ORG, text: view.humanActive?.name },
    ]);
    return {
      ok: true,
      state: {
        knowledgeEmpty: view.kbEmpty,
        openHandoff: view.handoff ? { reason: view.handoff.reasonCode } : null,
        paused: view.paused,
        pausedBy: pausedBy || null,
        staffActive: view.humanActive ? { name: staffName || null } : null,
      },
    };
  },

  async conversationReplySources(session, conversationId) {
    // 대화를 회사 범위로 읽는 액션 — 없는 · 다른 회사 대화는 「없음」이지 「답이 없는 대화」가 아니다.
    const result = await getConversationAiView(conversationId);
    if (!result.ok) return deniedOrMissing(result);
    const messages = result.view.provenance;
    const names = await loadNames(session);
    const queue = maskQueue(session);
    const titles = messages.map((message) => message.evidence.map((chip) => (chip.kind === "kb" ? null : queue.add(chip.name, ORG))));
    const masked = await queue.run();
    const titleOf = (messageIndex: number, chipIndex: number) => {
      const slot = titles[messageIndex]?.[chipIndex];
      return slot === null || slot === undefined ? null : masked[slot] || null;
    };
    return {
      ok: true,
      replies: messages.map((message, messageIndex) => ({
        decision: message.decision,
        differsFromReference: message.referenceConflict,
        sources: message.evidence.map((chip, chipIndex) => ({
          deleted: chip.deleted,
          evidenceId: chip.kind === "kb" ? chip.id : null,
          kind: chip.kind,
          name: titleOf(messageIndex, chipIndex),
          page: chip.page,
          property: names.places.property(chip.buildingId),
          room: names.places.room(chip.buildingId, chip.roomId),
          scope: chip.scope,
          topic: chip.kind === "kb" ? names.topic(chip.topicKey) : null,
          topicKey: chip.kind === "kb" ? chip.topicKey : null,
        })),
        via: message.source,
      })),
    };
  },

  async equipmentGrid(session) {
    const result = await getEquipmentGrid();
    if (!result.ok) return denied(result);
    // 건물 · 객실 이름은 다른 두 도구와 같은 목록에서 — 설비 줄(실제 방)에는 그 방들의 지식 쪽 이름을 다른 이름으로 붙인다.
    const kbBuildings = await loadKbBuildings(getSupabaseServiceClient(), session.organization.id, session.user.preferredLanguage);
    const places = await placesOf(session, kbBuildings);
    const kbById = new Map(kbBuildings.map((building) => [building.id, building]));
    const placeById = new Map(places.list.map((place) => [place.propertyId, place]));
    const queue = maskQueue(session);
    const evidenceSlot = (evidence: EquipmentEvidence | null): EvidenceSlot | null =>
      evidence ? { quote: queue.add(evidence.quote, ORG), title: evidence.source === "reference" ? queue.add(evidence.title, ORG) : null } : null;
    const slotsOf = (cells: Record<string, EquipmentCell>, level: "building" | "room") =>
      result.kinds
        .filter((kind) => kind.level === level)
        .map((kind) => {
          const cell = cells[kind.key];
          return { cell, conflict: evidenceSlot(cell?.conflict?.evidence ?? null), evidence: evidenceSlot(cell?.evidence ?? null), kindKey: kind.key };
        });
    const kindNames = result.kinds.map((kind) => queue.add(kind.name, ORG));
    const slots = result.buildings.map((building) => ({
      cells: slotsOf(building.cells, "building"),
      rooms: building.rooms.map((room) => ({ cells: slotsOf(room.cells, "room") })),
    }));
    const roomNames = result.buildings.map((building) => {
      const kb = kbById.get(building.id);
      return numbered(building.rooms.map((room) => shortRoom(room.label, kb ? [kb.name, kb.canonicalName, building.name] : [building.name])));
    });
    const propertyNames = numbered(result.buildings.map((building) => placeById.get(building.id)?.property ?? building.name));
    const masked = await queue.run();
    const evidenceOf = (source: EquipmentEvidence, slot: EvidenceSlot): YuraEquipmentEvidence => ({
      quote: masked[slot.quote] || null,
      // Beds24 숙소 · 객실 설정도 바깥 서비스 이름 없이 채널 쪽 자료로 넘긴다.
      source: source.source === "reference" ? "reference" : "listing",
      // 리스팅 근거의 제목은 바깥 번호뿐이라 넘기지 않는다.
      title: slot.title === null ? null : masked[slot.title] || null,
    });
    const cellOf = (slot: ReturnType<typeof slotsOf>[number]): YuraEquipmentCell => {
      const { cell } = slot;
      return {
        conflict: cell?.conflict && slot.conflict ? { ...evidenceOf(cell.conflict.evidence, slot.conflict), value: cell.conflict.value } : null,
        evidence: cell?.evidence && slot.evidence ? evidenceOf(cell.evidence, slot.evidence) : null,
        kindKey: slot.kindKey,
        origin: cell?.origin ?? null,
        updatedAt: at(cell?.updatedAt),
        // 값이 없으면 「없음」이 아니라 「미확인」이다.
        value: cell?.value ?? "unconfirmed",
      };
    };
    return {
      grid: {
        conflictCount: result.conflictCount,
        kinds: result.kinds.map((kind, index) => ({ key: kind.key, level: kind.level, name: masked[kindNames[index]!] ?? "" })),
        lastFill: { conflicts: result.fill.conflicts, filled: result.fill.filled, finishedAt: at(result.fill.finishedAt), status: result.fill.status },
        properties: slots.map((building, index) => {
          const source = result.buildings[index]!;
          const property = propertyNames[index]!;
          const place = placeById.get(source.id);
          return {
            aliases: [...new Set([source.name, ...(place?.aliases ?? [])])].filter((alias) => !sameText(alias, property)),
            cells: building.cells.map(cellOf),
            property,
            propertyId: source.id,
            rooms: building.rooms.map((room, roomIndex) => {
              const unit = source.rooms[roomIndex]!;
              const name = roomNames[index]![roomIndex]!;
              const known = (place?.rooms ?? []).filter((item) => item.roomIds.some((roomId) => unit.roomIds.includes(roomId)));
              const aliases = [...new Set(known.flatMap((item) => [item.room, ...item.aliases]))].filter((alias) => !sameText(alias, name));
              return { aliases, cells: room.cells.map(cellOf), room: name, roomIds: [...unit.roomIds] };
            }),
          };
        }),
        unconfirmedCount: result.unknownCount,
      },
      ok: true,
    };
  },

  async knowledgeAnswer(session, answerId) {
    const result = await getKnowledgeItem(answerId);
    if (!result.ok) return deniedOrMissing(result);
    // 이름 · 회사 언어는 목록 액션이 이미 읽어 준다(같은 권한 문).
    const grid = await listKnowledgeBase();
    if (!grid.ok) return denied(grid);
    const masked = await maskTexts(
      session,
      result.item.texts.map((text) => ({ options: ORG, text: text.body })),
    );
    const topics = await maskedTopics(session, grid.grid.topics);
    return {
      answer: answerOf(
        result.item,
        result.item.texts.map((text, index) => ({ lang: text.lang, machineTranslated: text.machineTranslated, text: masked[index] ?? "" })),
        { humanOnly: humanOnlyOf(grid.grid.topics), languages: grid.grid.languages, places: await placesOf(session, grid.grid.buildings), topic: topicNamer(session, topics) },
      ),
      approvedAt: at(result.item.approvedAt),
      ok: true,
    };
  },

  async knowledgeAnswers(session) {
    const result = await listKnowledgeBase();
    if (!result.ok) return denied(result);
    const { grid } = result;
    const rows = await loadTextRows(getSupabaseServiceClient(), session.organization.id);
    const wanted = new Set(grid.items.map((item) => item.id));
    const own = rows.filter((row) => wanted.has(row.item_id));
    const masked = await maskTexts(
      session,
      own.map((row) => ({ options: ORG, text: row.body })),
    );
    const textsById = new Map<string, YuraKnowledgeAnswer["texts"]>();
    own.forEach((row, index) => {
      const list = textsById.get(row.item_id) ?? [];
      list.push({ lang: row.lang, machineTranslated: row.machine_translated, text: masked[index] ?? "" });
      textsById.set(row.item_id, list);
    });
    const places = await placesOf(session, grid.buildings);
    const topic = topicNamer(session, await maskedTopics(session, grid.topics));
    const humanOnly = humanOnlyOf(grid.topics);
    return {
      answers: grid.items.map((item) => answerOf(item, textsById.get(item.id) ?? [], { humanOnly, languages: grid.languages, places, topic })),
      baseLanguage: grid.baseLang,
      languages: grid.languages,
      ok: true,
      places: places.list,
      topics: grid.topics.map((item) => ({ custom: item.custom, key: item.key, name: topic(item.key), neverAuto: item.neverAuto })),
    };
  },

  async knowledgeExcludedReplies(session) {
    const result = await listExcludedReplies();
    if (!result.ok) return denied(result);
    return { ok: true, readLimitReached: result.replies.length >= EXCLUDED_READ_LIMIT, replies: (await candidatesOf(session, result.replies)).list };
  },

  async knowledgeImportRun(session, runId) {
    const result = await getKnowledgeImportJob(runId);
    if (!result.ok) return deniedOrMissing(result);
    // 지금 도는 일이 있는지 모르면 「진행 중」과 「멈춤」을 가를 수 없다 — 같은 권한 문의 상태 액션으로 확인한다.
    const status = await getKnowledgeImportStatus();
    if (!status.ok) return denied(status);
    const places = await loadPlaces(session);
    const queue = maskQueue(session);
    const fields = result.items.map((item) => queue.add(item.field, ORG));
    const masked = await queue.run();
    return {
      items: result.items.map((item, index) => ({
        field: masked[fields[index]!] || null,
        lang: item.lang,
        madeCandidate: item.candidateId !== null,
        outcome: item.outcome,
        property: places.property(item.buildingId),
        reason: neutral(item.reasonKey),
        sourceKind: neutral(item.sourceKind) ?? item.sourceKind,
      })),
      ok: true,
      readLimitReached: result.items.length >= IMPORT_ITEMS_READ_LIMIT,
      run: runOf(result.job, status.status.running),
    };
  },

  async knowledgeImportRuns() {
    const result = await listKnowledgeImportJobs();
    if (!result.ok) return denied(result);
    if (result.jobs.length === 0) return { ok: true, runs: [] };
    const status = await getKnowledgeImportStatus();
    if (!status.ok) return denied(status);
    return { ok: true, runs: result.jobs.map((job) => runOf(job, status.status.running)) };
  },

  async knowledgeImportStatus() {
    const result = await getKnowledgeImportStatus();
    if (!result.ok) return denied(result);
    const { status } = result;
    return {
      ok: true,
      status: {
        caps: { maxCandidatesPerRun: status.caps.maxCandidatesPerRun, maxPending: status.caps.maxPending },
        cooldownUntil: at(status.cooldownUntil),
        lastRun: status.lastJob ? runOf(status.lastJob, status.running) : null,
        needsConsent: status.needsConsent,
        pendingCandidateRows: status.pendingCandidates,
        running: status.running,
        // 기록은 진행 중인데 실제로 도는 일이 없다 — 멈춘 가져오기.
        stalled: !status.running && (status.lastJob?.status === "running" || status.lastJob?.status === "queued"),
      },
    };
  },

  async knowledgeReviewQueue(session) {
    const result = await listKnowledgeCandidates();
    if (!result.ok) return denied(result);
    const { list, places } = await candidatesOf(session, result.candidates);
    return {
      candidates: list,
      excludedCount: result.excludedCount,
      ok: true,
      places,
      readLimitReached: result.candidates.length >= KB_PENDING_READ_LIMIT,
      // 화면 · 메뉴 배지와 같은 수 — 같은 주제로 묶인 줄은 하나로 센다.
      reviewCount: reviewCount(reviewBuckets(result.candidates, () => null)),
    };
  },

  async referenceSource(session, sourceId) {
    const list = await listReferenceSources();
    if (!list.ok) return denied(list);
    const source = list.sources.find((item) => item.id === sourceId);
    if (!source) return { error: "not_found", ok: false };
    const detail = await getReferenceSourceDetail(sourceId);
    if (!detail.ok) return deniedOrMissing(detail);
    const places = await loadPlaces(session);
    const queue = maskQueue(session);
    const title = queue.add(source.title, ORG);
    const passages = detail.masked.map((chunk) => queue.add(chunk.body, ORG));
    const notes = detail.reports.map((report) => queue.add(report.note, ORG));
    const masked = await queue.run();
    return {
      history: detail.history.map((record) => ({ at: screenLocalTime(record.at), outcome: record.outcome, reason: neutral(record.reasonKey), trigger: record.trigger })),
      maskedPassages: detail.masked.map((chunk, index) => ({ page: chunk.page, text: masked[passages[index]!] ?? "" })),
      ok: true,
      openReports: detail.reports.map((report, index) => ({ createdAt: screenLocalTime(report.createdAt), note: masked[notes[index]!] || null, page: report.page })),
      source: referenceOf(source, masked[title] ?? "", places),
    };
  },

  async referenceSources(session) {
    const result = await listReferenceSources();
    if (!result.ok) return denied(result);
    const places = await loadPlaces(session);
    const titles = await maskTexts(
      session,
      result.sources.map((source) => ({ options: ORG, text: source.title })),
    );
    return {
      consentWithdrawn: result.consentWithdrawn,
      limits: { maxBytes: result.limits.maxBytes, maxFiles: result.limits.maxFiles, maxLinks: result.limits.maxLinks, maxPages: result.limits.maxPages },
      ok: true,
      places: places.list,
      sources: result.sources.map((source, index) => referenceOf(source, titles[index] ?? "", places)),
      usage: { bytes: result.usage.bytes, files: result.usage.files, links: result.usage.links, pages: result.usage.pages },
    };
  },

  async replyCandidates(session) {
    const result = await getReplyCandidates();
    if (!result.ok) return { error: result.errorKey === "forbidden" ? "forbidden" : "failed", ok: false };
    const locale = session.user.preferredLanguage;
    const pick = (text: { ko: string; ja: string; en: string }) => text[locale] || text.en || text.ko || text.ja;
    const places = await loadPlaces(session);
    const queue = maskQueue(session);
    const all = [...result.pending, ...result.decided];
    const slots = all.map((candidate) => ({
      body: queue.add(pick(candidate.bodies), ORG),
      note: queue.add(pick(candidate.note), ORG),
      options: candidate.options.map((option) => queue.add(pick(option.value), ORG)),
      question: queue.add(pick(candidate.question)),
      // 건물 목록에 없는 옛 이름은 회사가 쓴 글로 보고 가린다.
      oldProperty: places.propertyByCanonical(candidate.propertyName) === null ? queue.add(candidate.propertyName, ORG) : null,
      title: queue.add(pick(candidate.title), ORG),
    }));
    const masked = await queue.run();
    const list: YuraReplyCandidate[] = all.map((candidate, index) => {
      const slot = slots[index]!;
      return {
        askCount: candidate.askCount,
        body: masked[slot.body] ?? "",
        decidedAt: at(candidate.decidedAt),
        field: candidate.field,
        firstAskedAt: at(candidate.firstAskedAt),
        kind: candidate.kind,
        lastAskedAt: at(candidate.lastAskedAt),
        note: masked[slot.note] ?? "",
        options: candidate.options.map((option, optionIndex) => ({ count: option.count, value: masked[slot.options[optionIndex]!] ?? "" })),
        property: places.propertyByCanonical(candidate.propertyName) ?? (slot.oldProperty === null ? null : masked[slot.oldProperty] || null),
        question: masked[slot.question] ?? "",
        similarSavedReplyExists: candidate.similarSavedReplyId !== null,
        status: candidate.status,
        title: masked[slot.title] ?? "",
      };
    });
    return {
      available: result.available,
      decided: list.slice(result.pending.length),
      kinds: result.kinds,
      lastRun: result.lastRun
        ? {
            error: result.lastRun.errorKey,
            finishedAt: at(result.lastRun.finishedAt),
            sourceCount: result.lastRun.sourceCount,
            startedAt: screenLocalTime(result.lastRun.startedAt),
            status: result.lastRun.status,
          }
        : null,
      ok: true,
      pending: list.slice(0, result.pending.length),
      runBlocked: result.runBlocked,
    };
  },

  async replyEvidenceText(session, { conversationId, evidenceId }) {
    // 그 대화의 답에 실제로 쓰인 근거만 연다 — id 만 알아서는 다른 답을 열 수 없다.
    const view = await getConversationAiView(conversationId);
    if (!view.ok) return deniedOrMissing(view);
    const used = view.view.provenance.some((message) => message.evidence.some((chip) => chip.kind === "kb" && chip.id === evidenceId));
    if (!used) return { error: "not_found", ok: false };
    const result = await getEvidenceText(evidenceId);
    if (!result.ok) return deniedOrMissing(result);
    const [names, masked] = await Promise.all([loadNames(session), maskTexts(session, [{ options: ORG, text: result.item.body }])]);
    return {
      evidence: {
        inUse: result.item.inUse,
        lang: result.item.lang,
        scope: result.item.scope,
        text: masked[0] || null,
        topic: names.topic(result.item.topicKey),
        topicKey: result.item.topicKey,
      },
      ok: true,
    };
  },

  async roomCodeStatus(session) {
    const result = await listRoomAccessCodes();
    if (!result.ok) return denied(result);
    const { buildings } = result.board;
    const places = await placesOf(session, buildings);
    // 여기서 읽는 칸은 건물 · 방 · 종류 · 확인 필요뿐이다 — 끝 2자리와 가져온 곳 이름은 꺼내지 않는다.
    const rows = result.board.codes.map((code) => ({ buildingId: code.buildingId, kind: code.kind, needsReview: code.needsReview, roomId: code.roomId }));
    return {
      board: {
        properties: buildings.map((building) => {
          const own = rows.filter((row) => row.buildingId === building.id);
          const shared = CODE_KINDS.filter((kind) => own.some((row) => row.kind === kind && row.roomId === null && !row.needsReview));
          // 화면 · 답장 채우기와 같은 규칙: 방 번호 줄이 하나라도 있는 건물은 출입 번호를 공용으로 대신 채우지 않는다.
          const hasRoomEntries = own.some((row) => row.kind === "entry" && (row.roomId !== null || row.needsReview));
          const stateOf = (roomId: string, kind: YuraRoomCodeKind): YuraRoomCodeState => {
            if (own.some((row) => row.kind === kind && row.roomId === roomId)) return "room";
            if (kind === "entry" && hasRoomEntries) return "none";
            return shared.includes(kind) ? "building_shared" : "none";
          };
          const needsReview: Partial<Record<YuraRoomCodeKind, number>> = {};
          for (const row of own) if (row.needsReview) needsReview[row.kind] = (needsReview[row.kind] ?? 0) + 1;
          return {
            needsReview,
            property: places.property(building.id) ?? building.name,
            propertyId: building.id,
            rooms: building.rooms.map((room) => ({
              codes: { entry: stateOf(room.id, "entry"), wifi_name: stateOf(room.id, "wifi_name"), wifi_password: stateOf(room.id, "wifi_password") },
              room: places.room(building.id, room.id) ?? room.label,
              roomId: room.id,
            })),
            shared,
          };
        }),
      },
      ok: true,
      places: places.list,
    };
  },
};
