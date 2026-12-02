import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * 사진 답장(47 §4-1) — 경로 확인 · 되돌아옴 맞추기 · 발송(한 장씩 POST) · 서버 액션. 세션 · DB · 저장소 · Beds24 는 가짜.
 * DB 함수(guest_message_enqueue_reply 의 p_photos)는 guest-message-reply-photos-sql.test.ts 에서 PGlite 로.
 */
const state = vi.hoisted(() => ({
  session: null as null | {
    organization: { id: string };
    user: { id: string; preferredLanguage: "ko" | "ja" | "en" };
    capabilities: string[];
  },
  db: null as unknown,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id !== "platform",
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
vi.mock("@/lib/guest-messages/adapter-server", () => ({
  createServerBeds24GuestMessageAdapter: () => {
    throw new Error("real adapter must not be built in tests");
  },
}));

import { prepareGuestReplyPhotoUpload, sendGuestReply } from "@/actions/guest-messages";
import { beds24MessagePayload, createBeds24GuestMessageAdapter } from "@/lib/guest-messages/beds24-adapter";
import { planIngest } from "@/lib/guest-messages/ingest-plan";
import { outgoingImageViewsFor, outgoingPhotoKey, providerAttachmentCount } from "@/lib/guest-messages/message-media";
import {
  OUTBOX_PHOTO_LIMIT,
  OUTBOX_PRE_SEND_RETRY_SEC,
  processOutboxBatch,
  type AttachmentLoad,
  type OutboxRow,
  type OutboxUpdate,
} from "@/lib/guest-messages/outbox";
import {
  bookingPhotoCaption,
  channelAcceptsGif,
  isImagesOnlyEcho,
  isPhotoCaption,
  isOrgOutgoingMediaPath,
  isPhotoSendableChannel,
  isReplyPhotoMimeForChannel,
  replyPhotoMimesFor,
  replyPhotoPath,
  replyPhotoSendName,
  validateReplyPhotoPaths,
} from "@/lib/guest-messages/reply-photos";
import { hasImageSignature, loadOutboxPhoto } from "@/lib/guest-messages/reply-photos-server";
import type { NormalizedMessage } from "@/lib/guest-messages/types";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(900);
const OTHER_ORG = uuid(901);
const USER = uuid(800);
const CONV = uuid(1);
const OTHER_CONV = uuid(2);
const UPLOAD = uuid(700);
const RES = uuid(300);
const KEY = "key-12345678";

const photoPath = (n: number, mime: "image/jpeg" | "image/png" | "image/gif" = "image/jpeg", conv = CONV, org = ORG) =>
  replyPhotoPath({ organizationId: org, conversationId: conv, uploadId: UPLOAD, index: n, mime });

describe("경로 확인", () => {
  it("이 조직 · 이 대화의 out 경로만 통과한다", () => {
    expect(photoPath(1)).toBe(`${ORG}/${CONV}/out/${UPLOAD}/1.jpg`);
    expect(isOrgOutgoingMediaPath(photoPath(1), ORG, CONV)).toBe(true);
    expect(isOrgOutgoingMediaPath(photoPath(2, "image/png"), ORG, CONV)).toBe(true);
    expect(isOrgOutgoingMediaPath(photoPath(1, "image/jpeg", CONV, OTHER_ORG), ORG, CONV)).toBe(false);
    expect(isOrgOutgoingMediaPath(photoPath(1, "image/jpeg", OTHER_CONV), ORG, CONV)).toBe(false);
    expect(isOrgOutgoingMediaPath(`${ORG}/${CONV}/out/${UPLOAD}/../1.jpg`, ORG, CONV)).toBe(false);
    expect(isOrgOutgoingMediaPath(`${ORG}/${CONV}/out/${UPLOAD}/6.jpg`, ORG, CONV)).toBe(false);
    expect(isOrgOutgoingMediaPath(`${ORG}/${CONV}/out/${UPLOAD}/1.webp`, ORG, CONV)).toBe(false);
    // 받은 사진 사본 모양(4칸)은 보낸 사진이 아니다.
    expect(isOrgOutgoingMediaPath(`${ORG}/${CONV}/${uuid(5)}/0.jpg`, ORG, CONV)).toBe(false);
  });

  it("validateReplyPhotoPaths — 없음은 빈 목록, 6장 · 중복 · 남의 경로는 거절", () => {
    expect(validateReplyPhotoPaths(undefined, ORG, CONV)).toEqual({ ok: true, photos: [], paths: [] });
    expect(validateReplyPhotoPaths([photoPath(1), photoPath(2, "image/png")], ORG, CONV)).toMatchObject({
      ok: true,
      photos: [{ index: 1, mime: "image/jpeg" }, { index: 2, mime: "image/png" }],
    });
    const six = [1, 2, 3, 4, 5, 5].map((n, i) => replyPhotoPath({ organizationId: ORG, conversationId: CONV, uploadId: uuid(710 + i), index: n, mime: "image/jpeg" }));
    expect(validateReplyPhotoPaths(six, ORG, CONV)).toEqual({ ok: false, errorKey: "too_many_photos" });
    expect(validateReplyPhotoPaths([photoPath(1), photoPath(1)], ORG, CONV)).toEqual({ ok: false, errorKey: "photo_missing" });
    expect(validateReplyPhotoPaths([photoPath(1, "image/jpeg", OTHER_CONV)], ORG, CONV)).toEqual({ ok: false, errorKey: "photo_missing" });
    expect(validateReplyPhotoPaths("x", ORG, CONV)).toEqual({ ok: false, errorKey: "photo_missing" });
  });

  it("파일 앞 바이트로 형식을 본다", () => {
    expect(hasImageSignature(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg")).toBe(true);
    expect(hasImageSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]), "image/png")).toBe(true);
    expect(hasImageSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]), "image/jpeg")).toBe(false);
  });
});

describe("GIF — 채널마다 받는 형식(Airbnb 만 GIF)", () => {
  const GIF89A = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01];
  const GIF87A = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61, 0x01];

  it("채널 → 형식 규칙 하나", () => {
    expect(replyPhotoMimesFor("airbnb")).toEqual(["image/jpeg", "image/png", "image/gif"]);
    expect(replyPhotoMimesFor("booking")).toEqual(["image/jpeg", "image/png"]);
    expect(replyPhotoMimesFor("expedia")).toEqual([]);
    expect(replyPhotoMimesFor(null)).toEqual([]);
    expect(isReplyPhotoMimeForChannel("airbnb", "image/gif")).toBe(true);
    expect(isReplyPhotoMimeForChannel("booking", "image/gif")).toBe(false);
    expect(isReplyPhotoMimeForChannel("booking", "image/png")).toBe(true);
    expect(isReplyPhotoMimeForChannel("airbnb", "image/webp")).toBe(false);
    expect(isReplyPhotoMimeForChannel("agoda", "image/jpeg")).toBe(false);
    expect(channelAcceptsGif("airbnb")).toBe(true);
    expect(channelAcceptsGif("booking")).toBe(false);
    expect(isPhotoSendableChannel("airbnb")).toBe(true);
    expect(isPhotoSendableChannel("booking")).toBe(true);
    expect(isPhotoSendableChannel("vrbo")).toBe(false);
  });

  it("GIF 경로 · 이름 · 앞 바이트(GIF87a · GIF89a)", () => {
    expect(photoPath(1, "image/gif")).toBe(`${ORG}/${CONV}/out/${UPLOAD}/1.gif`);
    expect(validateReplyPhotoPaths([photoPath(1, "image/gif")], ORG, CONV)).toMatchObject({ ok: true, photos: [{ mime: "image/gif" }] });
    expect(replyPhotoSendName(2, "image/gif")).toBe("photo-2.gif");
    expect(hasImageSignature(new Uint8Array(GIF89A), "image/gif")).toBe(true);
    expect(hasImageSignature(new Uint8Array(GIF87A), "image/gif")).toBe(true);
    expect(hasImageSignature(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x38, 0x61, 0x01]), "image/gif")).toBe(false);
    expect(hasImageSignature(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0]), "image/gif")).toBe(false);
    expect(hasImageSignature(new Uint8Array(GIF89A), "image/jpeg")).toBe(false);
  });

  it("Beds24 어댑터 — Booking.com 의 GIF 는 부르지 않고 photo_channel, Airbnb 의 GIF 는 그대로 싣는다", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([{ success: true, new: { id: 77 } }]), { status: 200 }));
    const adapter = adapterWith(fetchImpl);
    const gif = { base64: "R0lG", name: "photo-1.gif", mimeType: "image/gif" };
    const refused = await adapter.send([{ outboxId: "b1", providerBookingId: "1", body: "", channel: "booking", attachment: gif }]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(refused.items).toEqual([{ outboxId: "b1", ok: false, reason: "photo_channel" }]);
    expect(beds24MessagePayload({ outboxId: "a1", providerBookingId: "1", body: "", channel: "airbnb", attachment: gif }, 1)).toEqual({
      bookingId: 1,
      attachment: "R0lG",
      attachmentName: "photo-1.gif",
      attachmentMimeType: "image/gif",
    });
  });

  it("발송 직전 사진 읽기 — Booking.com 대화의 GIF 줄은 내려받지 않고 다시 해도 안 될 실패", async () => {
    const download = vi.fn(async () => ({ data: new Blob([new Uint8Array(GIF89A)]), error: null }));
    const client = { storage: { from: () => ({ download }) } } as never;
    const row = { id: "o1", conversation_id: CONV, attachments: [{ path: photoPath(1, "image/gif"), mime: "image/gif", bytes: 7, name: "photo-1.gif" }] };
    expect(await loadOutboxPhoto(client, ORG, row, "booking")).toEqual({ ok: false, permanent: true });
    expect(download).not.toHaveBeenCalled();
    expect(await loadOutboxPhoto(client, ORG, row, "airbnb")).toEqual({
      ok: true,
      attachment: { base64: Buffer.from(GIF89A).toString("base64"), name: "photo-1.gif", mimeType: "image/gif" },
    });
  });
});

describe("보기 · 첨부 수", () => {
  it("보낸 사진은 첨부 수에 넣지 않고, 서명된 주소로 outgoing 보기를 만든다", () => {
    const attachments = [{ kind: "outgoing_photo", path: photoPath(1), mime: "image/jpeg", bytes: 10, name: "photo-1.jpg" }];
    expect(providerAttachmentCount(attachments)).toBe(0);
    expect(outgoingImageViewsFor(attachments, { [outgoingPhotoKey(photoPath(1))]: { full: "https://s/full", thumb: null } })).toEqual([
      { sourceUrl: "outgoing:0", thumb: "https://s/full", full: "https://s/full", fallback: null, stored: true, unavailable: false, outgoing: true },
    ]);
    expect(outgoingImageViewsFor(attachments, null)[0]).toMatchObject({ unavailable: true, stored: false, outgoing: true });
  });
});

function hostEcho(over: Partial<NormalizedMessage>): NormalizedMessage {
  return {
    provider: "beds24",
    externalId: "e1",
    providerBookingId: "96951347",
    direction: "host",
    providerSource: "host",
    body: "",
    sentAt: "2026-11-30T02:00:05.000Z",
    timeAssumedUtc: false,
    read: true,
    attachments: [],
    externalPropertyId: null,
    externalRoomId: null,
    booking: null,
    ...over,
  };
}

const photoRow = (id: string, groupIndex: number, sentAt = "2026-11-30T02:00:00.000Z") => ({
  id,
  status: "sent" as const,
  external_id: null,
  body: "",
  sent_at: sentAt,
  created_at: sentAt,
  attachments: [{ path: photoPath(groupIndex), mime: "image/jpeg", bytes: 10, name: `photo-${groupIndex}.jpg` }],
  group_index: groupIndex,
});

describe("되돌아옴 맞추기", () => {
  it("사진만 온 되돌아옴인가", () => {
    expect(isImagesOnlyEcho({ body: '<img src="https://a0.muscache.com/im/pictures/x.jpg">' })).toBe(true);
    expect(isImagesOnlyEcho({ body: "  ", attachments: [{ url: "x" }] })).toBe(true);
    expect(isImagesOnlyEcho({ body: "" })).toBe(false);
    expect(isImagesOnlyEcho({ body: 'Hi <img src="x">' })).toBe(false);
  });

  it("Booking.com 사진의 번호 글 「(n/N)」만 붙은 되돌아옴도 사진만으로 본다(사진이 있을 때만)", () => {
    expect(isImagesOnlyEcho({ body: '(2/3) <img src="https://a0.muscache.com/im/pictures/x.jpg">' })).toBe(true);
    expect(isImagesOnlyEcho({ body: "(1/1)", attachments: [{ url: "x" }] })).toBe(true);
    expect(isImagesOnlyEcho({ body: "(1/1)" })).toBe(false);
    expect(isImagesOnlyEcho({ body: "Room (1/2) map", attachments: [{ url: "x" }] })).toBe(false);
  });

  it("Booking.com 글 + 첫 사진(한 줄로 나감)의 번호 없는 되돌아옴 — 글 줄과 짝 사진 줄을 같은 번호로, 새 줄 없음", () => {
    const plan = planIngest({
      incoming: [
        hostEcho({ externalId: "m1", body: 'Here is the map <img src="https://a0.muscache.com/im/pictures/1.jpg">' }),
        hostEcho({ externalId: "m2", body: '(2/2) <img src="https://a0.muscache.com/im/pictures/2.jpg">', sentAt: "2026-11-30T02:00:06.000Z" }),
      ],
      existingExternalIds: new Set(),
      sentOutbox: [
        { id: "t", status: "uncertain", external_id: null, body: "Here is the map", sent_at: null, created_at: "2026-11-30T02:00:00.000Z", attachments: [], group_index: 0, reply_group_id: "t" },
        { ...photoRow("p1", 1), status: "uncertain", reply_group_id: "t" },
        { ...photoRow("p2", 2), reply_group_id: "t" },
      ],
    });
    expect(plan.echoMerges.map((m) => [m.message.externalId, m.outboxId, m.matchedBy])).toEqual([
      ["m1", "t", "body"],
      ["m1", "p1", "merged"],
      ["m2", "p2", "photo"],
    ]);
    expect(plan.inserts).toEqual([]);
  });

  it("글만 온 되돌아옴(Airbnb 처럼 따로)은 사진 줄을 짝으로 가져가지 않는다", () => {
    const plan = planIngest({
      incoming: [hostEcho({ externalId: "m1", body: "Here is the map https://maps.app/x" })],
      existingExternalIds: new Set(),
      sentOutbox: [
        { id: "t", status: "sent", external_id: null, body: "Here is the map https://maps.app/x", sent_at: "2026-11-30T02:00:00.000Z", attachments: [], group_index: 0, reply_group_id: "t" },
        { ...photoRow("p1", 1), reply_group_id: "t" },
      ],
    });
    expect(plan.echoMerges.map((m) => [m.outboxId, m.matchedBy])).toEqual([["t", "body"]]);
  });

  it("글 + 사진 되돌아옴은 사진과 한 줄로 나간 글 줄에만 — 앞서 같은 글을 글만 보낸 줄이 가로채지 않는다", () => {
    const plan = planIngest({
      incoming: [hostEcho({ externalId: "m1", body: 'Here is the map <img src="https://a0.muscache.com/im/pictures/1.jpg">' })],
      existingExternalIds: new Set(),
      sentOutbox: [
        { id: "old", status: "uncertain", external_id: null, body: "Here is the map", sent_at: null, created_at: "2026-11-30T01:00:00.000Z", attachments: [], group_index: 0, reply_group_id: null },
        { id: "t", status: "uncertain", external_id: null, body: "Here is the map", sent_at: null, created_at: "2026-11-30T02:00:00.000Z", attachments: [], group_index: 0, reply_group_id: "t" },
        { ...photoRow("p1", 1), status: "uncertain", reply_group_id: "t" },
      ],
    });
    expect(plan.echoMerges.map((m) => [m.outboxId, m.matchedBy])).toEqual([
      ["t", "body"],
      ["p1", "merged"],
    ]);
  });

  it("같은 번호를 가진 글 + 첫 사진 큐 줄 — 번호로 맞추면 글 줄에", () => {
    const plan = planIngest({
      incoming: [hostEcho({ externalId: "x9", body: "Here is the map" })],
      existingExternalIds: new Set(),
      sentOutbox: [
        { ...photoRow("p1", 1), external_id: "x9", reply_group_id: "t" },
        { id: "t", status: "sent", external_id: "x9", body: "Here is the map", sent_at: "2026-11-30T02:00:00.000Z", attachments: [], group_index: 0, reply_group_id: "t" },
      ],
    });
    expect(plan.echoMerges.map((m) => [m.outboxId, m.matchedBy])).toEqual([["t", "external_id"]]);
    expect(plan.inserts).toEqual([]);
  });

  it("사진만 → 가장 오래된 번호 없는 사진 줄에 차례로(15분 안)", () => {
    const plan = planIngest({
      incoming: [
        hostEcho({ externalId: "e1", body: '<img src="https://a0.muscache.com/im/pictures/1.jpg">' }),
        hostEcho({ externalId: "e2", body: '<img src="https://a0.muscache.com/im/pictures/2.jpg">', sentAt: "2026-11-30T02:00:06.000Z" }),
        hostEcho({ externalId: "e3", body: '<img src="https://a0.muscache.com/im/pictures/3.jpg">', sentAt: "2026-11-30T02:30:00.000Z" }),
      ],
      existingExternalIds: new Set(),
      sentOutbox: [photoRow("p2", 2), photoRow("p1", 1)],
    });
    expect(plan.echoMerges.map((m) => [m.message.externalId, m.outboxId, m.matchedBy])).toEqual([
      ["e1", "p1", "photo"],
      ["e2", "p2", "photo"],
    ]);
    // 15분 넘은 것은 새 줄로.
    expect(plan.inserts.map((m) => m.externalId)).toEqual(["e3"]);
  });

  it("글 + 사진 — 글은 받은 번호로, 사진은 사진 규칙으로. 글 되돌아옴이 사진 줄을 가져가지 않는다", () => {
    const plan = planIngest({
      incoming: [
        hostEcho({ externalId: "t1", body: "Here is the map", sentAt: "2026-11-30T02:00:01.000Z" }),
        hostEcho({ externalId: "e1", body: '<img src="https://a0.muscache.com/im/pictures/1.jpg">' }),
      ],
      existingExternalIds: new Set(),
      sentOutbox: [
        { id: "t", status: "sent", external_id: "t1", body: "Here is the map", sent_at: "2026-11-30T02:00:00.000Z", attachments: [], group_index: 0 },
        photoRow("p1", 1),
      ],
    });
    expect(plan.echoMerges.map((m) => [m.message.externalId, m.outboxId, m.matchedBy])).toEqual([
      ["t1", "t", "external_id"],
      ["e1", "p1", "photo"],
    ]);
    expect(plan.inserts).toEqual([]);
  });
});

const now = new Date("2026-11-30T02:00:00.000Z");
const unknownCredit = { remaining: null, resetsAt: null, requestCost: null };

function outboxRow(over: Partial<OutboxRow>): OutboxRow {
  return {
    id: "o1",
    kind: "reply",
    status: "queued",
    attempts: 0,
    next_try_at: "2026-11-30T01:59:00.000Z",
    created_at: "2026-11-30T01:59:00.000Z",
    body: "",
    provider_booking_id: "96951347",
    channel: "airbnb",
    ...over,
  };
}

const photoAttachments = (n: number) => [{ path: photoPath(n), mime: "image/jpeg", bytes: 10, name: `photo-${n}.jpg` }];

function response(status: number, json: unknown) {
  return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
}

function adapterWith(fetchImpl: unknown) {
  return createBeds24GuestMessageAdapter({
    fetchImpl: fetchImpl as typeof fetch,
    resolveToken: async () => ({ ok: true, token: "t" }),
    baseUrl: "https://beds24.test/api/v2",
    gate: async () => ({ blocked: false as const }),
  });
}

describe("발송 — 사진은 한 장씩", () => {
  it("글 묶음 뒤 사진마다 POST 하나 · 번호 없는 성공은 sent · 형식 이름은 서버가 정한 것", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as Array<Record<string, unknown>>;
      bodies.push(payload);
      return response(200, payload.map((item) => (item.attachment ? { success: true } : { success: true, new: { id: 501 } })));
    });
    const result = await processOutboxBatch({
      rows: [
        outboxRow({ id: "t", body: "Here is the map" }),
        outboxRow({ id: "p1", attachments: photoAttachments(1), created_at: "2026-11-30T01:59:00.001Z" }),
        outboxRow({ id: "p2", attachments: photoAttachments(2), created_at: "2026-11-30T01:59:00.002Z" }),
      ],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: async (row) => ({ ok: true, attachment: { base64: `B64-${row.id}`, name: `photo-${row.id}.jpg`, mimeType: "image/jpeg" } }),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(bodies).toEqual([
      [{ bookingId: 96951347, message: "Here is the map" }],
      [{ bookingId: 96951347, attachment: "B64-p1", attachmentName: "photo-p1.jpg", attachmentMimeType: "image/jpeg" }],
      [{ bookingId: 96951347, attachment: "B64-p2", attachmentName: "photo-p2.jpg", attachmentMimeType: "image/jpeg" }],
    ]);
    expect(result.updates.map((u) => [u.id, u.status, u.external_id])).toEqual([
      ["t", "sent", "501"],
      ["p1", "sent", null],
      ["p2", "sent", null],
    ]);
  });

  it("「could not be sent」 거절은 provider_rejected(이유 모름 · 다시 보내기 가능), 다음 사진은 그대로 보낸다", async () => {
    let call = 0;
    const fetchImpl = vi.fn(async () => {
      call += 1;
      return response(200, [call === 1 ? { success: false, errors: [{ message: "message could not be sent" }] } : { success: true }]);
    });
    const result = await processOutboxBatch({
      rows: [outboxRow({ id: "p1", attachments: photoAttachments(1) }), outboxRow({ id: "p2", attachments: photoAttachments(2), created_at: "2026-11-30T01:59:01.000Z" })],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: async () => ({ ok: true, attachment: { base64: "B64", name: "photo-1.jpg", mimeType: "image/jpeg" } }),
    });
    expect(result.updates.map((u) => [u.id, u.status, u.error_code])).toEqual([
      ["p1", "failed", "provider_rejected"],
      ["p2", "sent", null],
    ]);
  });

  it("보내기 전 취소 확인(blockedReason) · 사진 못 읽음 · 사진 안 되는 채널은 Beds24 를 부르지 않는다", async () => {
    const fetchImpl = vi.fn();
    const loader = vi.fn(async (row: OutboxRow): Promise<AttachmentLoad> =>
      row.id === "p2" ? { ok: false, permanent: true } : { ok: true, attachment: { base64: "B64", name: "photo-1.jpg", mimeType: "image/jpeg" } },
    );
    const result = await processOutboxBatch({
      rows: [
        outboxRow({ id: "p1", attachments: photoAttachments(1), blockedReason: "booking_not_sendable" }),
        outboxRow({ id: "p2", attachments: photoAttachments(2), conversationId: "c2" }),
        outboxRow({ id: "p3", attachments: photoAttachments(3), channel: "expedia", conversationId: "c3" }),
      ],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: loader,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(loader.mock.calls.map(([row]) => row.id)).toEqual(["p2", "p3"]);
    expect(result.updates.map((u) => [u.id, u.status, u.error_code, u.attempts])).toEqual([
      ["p1", "failed", "booking_not_sendable", 1],
      ["p2", "failed", "attachment_invalid", 1],
      ["p3", "failed", "photo_channel", 1],
    ]);
  });

  it("Beds24 에 실을 모양 · 거절 문구", () => {
    expect(beds24MessagePayload({ outboxId: "o", providerBookingId: "1", body: "  ", channel: "airbnb", attachment: { base64: "B", name: "photo-1.png", mimeType: "image/png" } }, 1)).toEqual({
      bookingId: 1,
      attachment: "B",
      attachmentName: "photo-1.png",
      attachmentMimeType: "image/png",
    });
    expect(beds24MessagePayload({ outboxId: "o", providerBookingId: "1", body: "hi", channel: "airbnb" }, 1)).toEqual({ bookingId: 1, message: "hi" });
    // Booking.com 사진은 글이 꼭 — 빈 글이 와도 「(1/1)」(마지막 안전망).
    expect(beds24MessagePayload({ outboxId: "o", providerBookingId: "1", body: " ", channel: "booking", attachment: { base64: "B", name: "photo-1.jpg", mimeType: "image/jpeg" } }, 1)).toEqual({
      bookingId: 1,
      message: "(1/1)",
      attachment: "B",
      attachmentName: "photo-1.jpg",
      attachmentMimeType: "image/jpeg",
    });
  });
});

describe("발송 — Booking.com 사진은 글과 함께(47 §4-1)", () => {
  const load = async (row: OutboxRow): Promise<AttachmentLoad> => ({ ok: true, attachment: { base64: `B64-${row.id}`, name: `photo-${row.id}.jpg`, mimeType: "image/jpeg" } });
  const bookingGroup = (n: number, over: Partial<OutboxRow> = {}) =>
    outboxRow({ id: `p${n}`, channel: "booking", attachments: photoAttachments(n), created_at: `2026-11-30T01:59:00.00${n}Z`, replyGroupId: "t", groupIndex: n, groupPhotoCount: 3, ...over });
  const recorder = (reply: (item: Record<string, unknown>) => unknown) => {
    const bodies: Array<Array<Record<string, unknown>>> = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as Array<Record<string, unknown>>;
      bodies.push(payload);
      return response(200, payload.map(reply));
    });
    return { bodies, fetchImpl };
  };

  it("번호 글 모양", () => {
    expect(bookingPhotoCaption(1, 1)).toBe("(1/1)");
    expect(bookingPhotoCaption(2, 5)).toBe("(2/5)");
    expect(bookingPhotoCaption(3, 1)).toBe("(3/3)");
    expect(isPhotoCaption(" (2/5) ")).toBe(true);
    expect(isPhotoCaption("(2/5) hi")).toBe(false);
  });

  it("글 + 첫 사진은 한 줄(message = 글), 나머지 사진은 「(n/N)」 — 두 큐 줄은 같은 번호로 sent", async () => {
    const { bodies, fetchImpl } = recorder((item) => (item.message === "Here is the map" ? { success: true, new: { id: 777 } } : { success: true }));
    const result = await processOutboxBatch({
      rows: [outboxRow({ id: "t", channel: "booking", body: "Here is the map" }), bookingGroup(1), bookingGroup(2), bookingGroup(3)],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(bodies).toEqual([
      [{ bookingId: 96951347, message: "Here is the map", attachment: "B64-p1", attachmentName: "photo-p1.jpg", attachmentMimeType: "image/jpeg" }],
      [{ bookingId: 96951347, message: "(2/3)", attachment: "B64-p2", attachmentName: "photo-p2.jpg", attachmentMimeType: "image/jpeg" }],
      [{ bookingId: 96951347, message: "(3/3)", attachment: "B64-p3", attachmentName: "photo-p3.jpg", attachmentMimeType: "image/jpeg" }],
    ]);
    expect(result.updates.map((u) => [u.id, u.status, u.external_id])).toEqual([
      ["t", "sent", "777"],
      ["p1", "sent", "777"],
      ["p2", "sent", null],
      ["p3", "sent", null],
    ]);
  });

  it("합친 줄이 거절되면 글 줄 · 첫 사진 줄 둘 다 failed · provider_rejected(같은 결과)", async () => {
    const { fetchImpl } = recorder(() => ({ success: false, errors: [{ message: "message could not be sent" }] }));
    const result = await processOutboxBatch({
      rows: [outboxRow({ id: "t", channel: "booking", body: "Hi" }), bookingGroup(1, { groupPhotoCount: 1 })],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.updates.map((u) => [u.id, u.status, u.error_code])).toEqual([
      ["t", "failed", "provider_rejected"],
      ["p1", "failed", "provider_rejected"],
    ]);
  });

  it("사진만 답장(한 장) — 「(1/1)」", async () => {
    const { bodies, fetchImpl } = recorder(() => ({ success: true }));
    await processOutboxBatch({
      rows: [bookingGroup(1, { replyGroupId: "p1", groupPhotoCount: 1 })],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(bodies[0][0].message).toBe("(1/1)");
  });

  it("다시 보내기 — 글 줄이 이미 나간 첫 사진은 혼자 「(1/N)」, 묶음 정보를 몰라도 글 없이 나가지 않는다", async () => {
    const { bodies, fetchImpl } = recorder(() => ({ success: true }));
    await processOutboxBatch({
      rows: [bookingGroup(1), outboxRow({ id: "x", channel: "booking", attachments: photoAttachments(4), created_at: "2026-11-30T01:59:01.000Z" })],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(bodies.map((b) => b[0].message)).toEqual(["(1/3)", "(1/1)"]);
  });

  it("첫 사진을 못 읽으면 사진 줄만 실패하고 글 줄은 글로 나간다", async () => {
    const { bodies, fetchImpl } = recorder(() => ({ success: true, new: { id: 5 } }));
    const result = await processOutboxBatch({
      rows: [outboxRow({ id: "t", channel: "booking", body: "Hi" }), bookingGroup(1)],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: async () => ({ ok: false, permanent: true }),
    });
    expect(bodies).toEqual([[{ bookingId: 96951347, message: "Hi" }]]);
    expect(result.updates.map((u) => [u.id, u.status, u.error_code])).toEqual([
      ["p1", "failed", "attachment_invalid"],
      ["t", "sent", null],
    ]);
  });

  it("합친 줄이 429 면 글 줄 · 첫 사진 줄 둘 다 queued 로, 시도 횟수는 그대로 · 사진 줄에 짝 표시", async () => {
    const send = vi.fn(async () => ({ kind: "rate_limited" as const, retryAfterSec: 60, credit: unknownCredit, items: [] }));
    const result = await processOutboxBatch({
      rows: [outboxRow({ id: "t", channel: "booking", body: "Hi", attempts: 2 }), bookingGroup(1, { attempts: 2, groupPhotoCount: 1 })],
      adapter: { send },
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.updates.map((u) => [u.id, u.status, u.attempts, u.next_try_at, u.pairedWith ?? null])).toEqual([
      ["t", "queued", 2, "2026-11-30T02:01:00.000Z", null],
      ["p1", "queued", 2, "2026-11-30T02:01:00.000Z", "t"],
    ]);
  });

  it("합친 줄이 연결 오류 · 시간 초과(결과 모름)면 둘 다 uncertain — 다시 보내지 않는다", async () => {
    for (const errorCode of ["network_error", "timeout"]) {
      const send = vi.fn(async () => ({ kind: "failed" as const, phase: "uncertain" as const, errorCode, credit: null, items: [] }));
      const result = await processOutboxBatch({
        rows: [outboxRow({ id: "t", channel: "booking", body: "Hi" }), bookingGroup(1, { groupPhotoCount: 1 })],
        adapter: { send },
        creditReserve: 20,
        credit: unknownCredit,
        now,
        loadAttachment: load,
      });
      expect(result.updates.map((u) => [u.id, u.status, u.attempts, u.error_code, u.pairedWith ?? null])).toEqual([
        ["t", "uncertain", 1, errorCode, null],
        ["p1", "uncertain", 1, errorCode, "t"],
      ]);
    }
  });

  it("Airbnb 는 그대로 — 글 줄 따로, 사진은 글 없이", async () => {
    const { bodies, fetchImpl } = recorder((item) => (item.attachment ? { success: true } : { success: true, new: { id: 1 } }));
    await processOutboxBatch({
      rows: [outboxRow({ id: "t", body: "Hi" }), bookingGroup(1, { channel: "airbnb" }), bookingGroup(2, { channel: "airbnb" })],
      adapter: adapterWith(fetchImpl),
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(bodies).toEqual([
      [{ bookingId: 96951347, message: "Hi" }],
      [{ bookingId: 96951347, attachment: "B64-p1", attachmentName: "photo-p1.jpg", attachmentMimeType: "image/jpeg" }],
      [{ bookingId: 96951347, attachment: "B64-p2", attachmentName: "photo-p2.jpg", attachmentMimeType: "image/jpeg" }],
    ]);
  });
});

// ── 서버 액션 ───────────────────────────────────────────────────────────────

type Tables = Record<string, Array<Record<string, unknown>>>;
let fake: ReturnType<typeof createFakeSupabase>;
let storageFiles: Map<string, { size: number; mimetype?: string; head?: number[] }>;
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d];
const GIF_HEAD = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01];
let signedUploads: string[];
let enqueueSeq = 0;

function conversation(over: Record<string, unknown> = {}) {
  return {
    id: CONV,
    organization_id: ORG,
    provider: "beds24",
    provider_booking_id: "96951347",
    reservation_id: null,
    property_name: "아라키초A",
    room_label: "101",
    channel: "airbnb",
    booking_status: "confirmed",
    check_in_date: "2026-12-01",
    check_out_date: "2026-12-03",
    guest_name: "Emma",
    guest_language: "en",
    status: "awaiting",
    snooze_until: null,
    last_guest_at: "2026-11-30T01:00:00.000Z",
    last_reply_at: null,
    last_message_at: "2026-11-30T01:00:00.000Z",
    ...over,
  };
}

const RPC = {
  guest_message_enqueue_reply: (args: Record<string, unknown>, tables: Tables) => {
    const id = uuid(500 + ++enqueueSeq);
    tables.guest_message_outbox.push({ id, organization_id: args.p_organization_id, body: args.p_body, idempotency_key: args.p_idempotency_key });
    return { data: [{ outbox_id: id, duplicate: false, same_body: true }], error: null };
  },
};

function setup(conv: Record<string, unknown> = {}, reservations: Array<Record<string, unknown>> = []) {
  fake = createFakeSupabase(
    {
      guest_conversations: [conversation(conv), conversation({ id: OTHER_CONV, organization_id: OTHER_ORG })],
      guest_messages: [],
      guest_message_outbox: [],
      guest_message_channel_state: [],
      reservations,
      memberships: [{ user_id: USER, organization_id: ORG, status: "active" }],
      profiles: [{ id: USER, name: "Staff A" }],
    },
    RPC,
  );
  const bucket = {
    createSignedUploadUrl: async (path: string) => {
      signedUploads.push(path);
      return { data: { path, token: `tok-${signedUploads.length}`, signedUrl: `https://s/${signedUploads.length}` }, error: null };
    },
    list: async (folder: string) => ({
      data: [...storageFiles.entries()]
        .filter(([path]) => path.startsWith(`${folder}/`))
        .map(([path, meta]) => ({ name: path.slice(folder.length + 1), metadata: { size: meta.size, mimetype: meta.mimetype } })),
      error: null,
    }),
    download: async (path: string) => {
      const file = storageFiles.get(path);
      if (!file) return { data: null, error: { message: "nf" } };
      const head = file.head ?? (path.endsWith(".png") ? PNG_HEAD : path.endsWith(".gif") ? GIF_HEAD : JPEG_HEAD);
      return { data: new Blob([new Uint8Array(head)]), error: null };
    },
  };
  state.db = Object.assign(fake.client, { storage: { from: () => bucket } });
}

beforeEach(() => {
  state.session = {
    organization: { id: ORG },
    user: { id: USER, preferredLanguage: "ko" },
    capabilities: ["guest_messages.view", "guest_messages.reply"],
  };
  storageFiles = new Map();
  signedUploads = [];
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "");
  setup();
});

describe("prepareGuestReplyPhotoUpload", () => {
  it("답장 권한 · 이 조직 대화에 서명된 올림 자리를 고른 순서대로", async () => {
    const result = await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 2, mimes: ["image/jpeg", "image/png"] });
    expect(result).toMatchObject({ ok: true, bucket: "guest-message-media", maxBytes: 3 * 1024 * 1024 });
    if (!result.ok) throw new Error("expected ok");
    expect(result.uploads.map((u) => [u.mime, u.token])).toEqual([["image/jpeg", "tok-1"], ["image/png", "tok-2"]]);
    expect(result.uploads[0].path).toBe(`${ORG}/${CONV}/out/${result.uploadId}/1.jpg`);
    expect(result.uploads[1].path).toBe(`${ORG}/${CONV}/out/${result.uploadId}/2.png`);
  });

  it("권한 없음 · 남의 대화 · 개수 · 형식 · 채널 · 취소된 예약은 막는다(올림 자리를 만들지 않음)", async () => {
    state.session = { ...state.session!, capabilities: ["guest_messages.view"] };
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/jpeg"] })).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = { ...state.session!, capabilities: ["guest_messages.view", "guest_messages.reply"] };
    expect(await prepareGuestReplyPhotoUpload({ conversationId: OTHER_CONV, count: 1, mimes: ["image/jpeg"] })).toEqual({ ok: false, errorKey: "not_found" });
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 6, mimes: Array(6).fill("image/jpeg") })).toEqual({ ok: false, errorKey: "too_many_photos" });
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/webp"] })).toEqual({ ok: false, errorKey: "photo_type" });
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 0, mimes: [] })).toEqual({ ok: false, errorKey: "invalid" });

    setup({ channel: "expedia" });
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/jpeg"] })).toEqual({ ok: false, errorKey: "photo_channel" });
    setup({ booking_status: "cancelled" });
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/jpeg"] })).toEqual({ ok: false, errorKey: "booking_not_sendable" });
    // 예약 줄이 있으면 예약 줄이 기준(대화의 booking_status 가 낡아도).
    setup({ reservation_id: RES }, [{ id: RES, organization_id: ORG, status: "cancelled", raw_payload: { status: "cancelled" } }]);
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/jpeg"] })).toEqual({ ok: false, errorKey: "booking_not_sendable" });
    expect(signedUploads).toEqual([]);
  });
});

describe("GIF — 서버 액션이 채널마다 막는다", () => {
  it("올림 자리: Airbnb 는 GIF 자리(.gif)를 주고, Booking.com 은 photo_type 으로 막는다", async () => {
    const ok = await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/gif"] });
    if (!ok.ok) throw new Error("expected ok");
    expect(ok.uploads[0]).toMatchObject({ mime: "image/gif", path: `${ORG}/${CONV}/out/${ok.uploadId}/1.gif` });
    setup({ channel: "booking" });
    signedUploads = [];
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 2, mimes: ["image/jpeg", "image/gif"] })).toEqual({ ok: false, errorKey: "photo_type" });
    expect(signedUploads).toEqual([]);
    expect(await prepareGuestReplyPhotoUpload({ conversationId: CONV, count: 1, mimes: ["image/png"] })).toMatchObject({ ok: true });
  });

  it("답장 넣기: Airbnb 는 GIF 를 그대로 넘기고, Booking.com 은 GIF 가 있으면 넣지 않는다 · 앞 바이트가 GIF 가 아니면 photo_type", async () => {
    const gifHead = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01];
    storageFiles.set(photoPath(1, "image/gif"), { size: 2_000_000, mimetype: "image/gif", head: gifHead });
    const send = () => sendGuestReply({ conversationId: CONV, body: "", idempotencyKey: KEY, photos: [photoPath(1, "image/gif")] });
    expect(await send()).toMatchObject({ ok: true });
    expect(fake.rpcCalls.find((c) => c.name === "guest_message_enqueue_reply")?.args).toMatchObject({
      p_photos: [{ path: photoPath(1, "image/gif"), mime: "image/gif", bytes: 2_000_000, name: "photo-1.gif" }],
    });

    setup({ channel: "booking" });
    storageFiles.set(photoPath(1, "image/gif"), { size: 2_000_000, mimetype: "image/gif", head: gifHead });
    expect(await send()).toEqual({ ok: false, errorKey: "photo_type" });
    expect(fake.rpcCalls.filter((c) => c.name === "guest_message_enqueue_reply")).toEqual([]);

    setup();
    storageFiles.set(photoPath(1, "image/gif"), { size: 10, mimetype: "image/gif", head: JPEG_HEAD });
    expect(await send()).toEqual({ ok: false, errorKey: "photo_type" });
  });
});

describe("sendGuestReply + photos", () => {
  it("사진만 보내기 — 글 없이 넣고, DB 함수에 확인한 사진(크기 · 서버가 정한 이름)을 넘긴다", async () => {
    storageFiles.set(photoPath(1), { size: 1234, mimetype: "image/jpeg" });
    storageFiles.set(photoPath(2, "image/png"), { size: 99, mimetype: "image/png" });
    const result = await sendGuestReply({ conversationId: CONV, body: "", idempotencyKey: KEY, photos: [photoPath(1), photoPath(2, "image/png")] });
    expect(result).toMatchObject({ ok: true, duplicate: false });
    const call = fake.rpcCalls.find((c) => c.name === "guest_message_enqueue_reply");
    expect(call?.args).toMatchObject({
      p_body: "",
      p_photos: [
        { path: photoPath(1), mime: "image/jpeg", bytes: 1234, name: "photo-1.jpg" },
        { path: photoPath(2, "image/png"), mime: "image/png", bytes: 99, name: "photo-2.png" },
      ],
    });
  });

  it("글도 사진도 없으면 invalid · 글만은 p_photos 가 빈 목록", async () => {
    expect(await sendGuestReply({ conversationId: CONV, body: "  ", idempotencyKey: KEY })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await sendGuestReply({ conversationId: CONV, body: "  ", idempotencyKey: KEY, photos: [] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await sendGuestReply({ conversationId: CONV, body: "Hi", idempotencyKey: KEY })).toMatchObject({ ok: true });
    expect(fake.rpcCalls.find((c) => c.name === "guest_message_enqueue_reply")?.args).toMatchObject({ p_body: "Hi", p_photos: [] });
  });

  it("올리지 않은 사진 · 5MB 넘음 · 형식 다름 · 남의 경로 · 취소된 예약 · 사진 안 되는 채널은 넣지 않는다", async () => {
    const send = (photos: string[]) => sendGuestReply({ conversationId: CONV, body: "map", idempotencyKey: KEY, photos });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "photo_missing" });
    storageFiles.set(photoPath(1), { size: 3 * 1024 * 1024 + 1, mimetype: "image/jpeg" });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "photo_too_large" });
    storageFiles.set(photoPath(1), { size: 10, mimetype: "image/png" });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "photo_type" });
    expect(await send([photoPath(1, "image/jpeg", OTHER_CONV, OTHER_ORG)])).toEqual({ ok: false, errorKey: "photo_missing" });

    storageFiles.set(photoPath(1), { size: 10, mimetype: "image/jpeg" });
    setup({ booking_status: "cancelled" });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "booking_not_sendable" });
    setup({ channel: "agoda" });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "photo_channel" });
    expect(fake.rpcCalls.filter((c) => c.name === "guest_message_enqueue_reply")).toEqual([]);
  });
});

describe("발송 작업 — 사진 줄", () => {
  const photoOutbox = (id: string, n: number) => ({
    id,
    organization_id: ORG,
    conversation_id: CONV,
    kind: "reply",
    body: "",
    attachments: [{ path: photoPath(n), mime: "image/jpeg", bytes: 4, name: `photo-${n}.jpg` }],
    reply_group_id: uuid(560),
    group_index: n,
    status: "queued",
    attempts: 0,
    next_try_at: "2026-11-30T01:00:00.000Z",
    created_at: `2026-11-30T01:00:00.00${n}Z`,
    idempotency_key: `${KEY}:p${n}`,
  });

  async function run(send: ReturnType<typeof vi.fn>, download: (path: string) => Uint8Array | null) {
    const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
    const client = fake.client as unknown as Record<string, unknown>;
    client.storage = {
      from: () => ({
        download: async (path: string) => {
          const bytes = download(path);
          return bytes ? { data: new Blob([bytes as BlobPart]), error: null } : { data: null, error: { message: "nf" } };
        },
      }),
    };
    return runGuestOutbox(fake.client as never, ORG, { enabled: true, adapter: { send } as never, now: new Date("2026-11-30T02:00:00.000Z") });
  }

  it("저장소에서 읽은 사진을 base64 로 한 장씩 실어 보낸다", async () => {
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(561), 1), photoOutbox(uuid(562), 2));
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => ({
      kind: "sent" as const,
      items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })),
      credit: { remaining: 900, resetsAt: null, requestCost: 1 },
    }));
    await run(send, () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([items]) => (items as Array<{ attachment?: unknown }>)[0].attachment)).toEqual([
      { base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64"), name: "photo-1.jpg", mimeType: "image/jpeg" },
      { base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64"), name: "photo-2.jpg", mimeType: "image/jpeg" },
    ]);
    expect(fake.tables.guest_message_outbox.map((row) => row.status)).toEqual(["sent", "sent"]);
  });

  it("보내기 직전 예약이 취소됐으면 부르지 않고 booking_not_sendable · 형식이 다른 파일은 attachment_unavailable", async () => {
    setup({ reservation_id: RES }, [{ id: RES, organization_id: ORG, status: "cancelled", raw_payload: { status: "cancelled" } }]);
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(561), 1));
    const send = vi.fn();
    await run(send, () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
    expect(send).not.toHaveBeenCalled();
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "failed", error_code: "booking_not_sendable" });

    setup();
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(562), 1));
    await run(send, () => new Uint8Array([0x00, 0x01, 0x02, 0x03]));
    expect(send).not.toHaveBeenCalled();
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "failed", error_code: "attachment_invalid" });
  });

  it("저장소를 잠깐 못 읽으면 실패가 아니라 5분 뒤 다시(시도 횟수 +1), 3번째도 못 읽으면 attachment_unavailable", async () => {
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(561), 1));
    const send = vi.fn();
    await run(send, () => null);
    expect(send).not.toHaveBeenCalled();
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({
      status: "queued",
      attempts: 1,
      error_code: "attachment_unavailable",
      next_try_at: new Date(Date.parse("2026-11-30T02:00:00.000Z") + OUTBOX_PRE_SEND_RETRY_SEC * 1000).toISOString(),
    });
    fake.tables.guest_message_outbox[0].attempts = 2;
    fake.tables.guest_message_outbox[0].next_try_at = "2026-11-30T01:00:00.000Z";
    await run(send, () => null);
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "failed", attempts: 3, error_code: "attachment_unavailable" });
  });

  it("429 가 사진 2/5 에서 멈추면 끝난 1장은 sent 로 남고, 다음 바퀴가 나머지를 순서대로 보낸다", async () => {
    for (let n = 1; n <= 5; n++) fake.tables.guest_message_outbox.push(photoOutbox(uuid(560 + n), n));
    const order: string[] = [];
    let calls = 0;
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => {
      calls += 1;
      if (calls === 2) return { kind: "rate_limited" as const, retryAfterSec: 30, items: [], credit: null };
      order.push(items[0].outboxId);
      return { kind: "sent" as const, items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })), credit: null };
    });
    await run(send, () => new Uint8Array(JPEG_HEAD));
    expect(fake.tables.guest_message_outbox.map((row) => row.status)).toEqual(["sent", "queued", "queued", "queued", "queued"]);
    // 다음 바퀴(30초 뒤 넉넉히)
    const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
    await runGuestOutbox(fake.client as never, ORG, { enabled: true, adapter: { send } as never, now: new Date("2026-11-30T02:05:00.000Z") });
    expect(order).toEqual([uuid(561), uuid(562), uuid(563), uuid(564), uuid(565)]);
    expect(fake.tables.guest_message_outbox.every((row) => row.status === "sent")).toBe(true);
  });

  it("어댑터가 셋째 사진에서 던져도 앞 두 장의 sent 는 남고, 보내던 셋째만 uncertain · 아직 안 보낸 넷째는 queued", async () => {
    for (let n = 1; n <= 4; n++) fake.tables.guest_message_outbox.push(photoOutbox(uuid(560 + n), n));
    let calls = 0;
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => {
      calls += 1;
      if (calls === 3) throw new Error("boom");
      return { kind: "sent" as const, items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })), credit: null };
    });
    await expect(run(send, () => new Uint8Array(JPEG_HEAD))).rejects.toThrow();
    expect(fake.tables.guest_message_outbox.map((row) => row.status)).toEqual(["sent", "sent", "uncertain", "queued"]);
  });

  const groupText = () => ({
    ...photoOutbox(uuid(560), 0),
    body: "Here is the map",
    attachments: [],
    group_index: 0,
    created_at: "2026-11-30T01:00:00.000Z",
    idempotency_key: KEY,
  });
  const sentItems = (items: Array<{ outboxId: string }>) => ({
    kind: "sent" as const,
    items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: "991" })),
    credit: null,
  });

  it("Booking.com 대화 — DB 의 묶음(reply_group_id · group_index)으로 글 + 첫 사진을 한 줄, 둘째는 「(2/2)」 · 세 줄 다 sent", async () => {
    setup({ channel: "booking" });
    fake.tables.guest_message_outbox.push(groupText(), photoOutbox(uuid(561), 1), photoOutbox(uuid(562), 2));
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => sentItems(items));
    await run(send, () => new Uint8Array(JPEG_HEAD));
    const sent = send.mock.calls.map(([items]) => (items as Array<{ outboxId: string; body: string; attachment?: { name: string }; companionOutboxIds?: string[] }>)[0]);
    expect(sent.map((item) => [item.outboxId, item.body, item.attachment?.name ?? null, item.companionOutboxIds ?? []])).toEqual([
      [uuid(560), "Here is the map", "photo-1.jpg", [uuid(561)]],
      [uuid(562), "(2/2)", "photo-2.jpg", []],
    ]);
    expect(fake.tables.guest_message_outbox.map((row) => [row.status, row.external_id ?? null])).toEqual([
      ["sent", "991"],
      ["sent", "991"],
      ["sent", "991"],
    ]);
  });

  it("Booking.com 합친 줄에서 어댑터가 던지면 글 줄 · 첫 사진 줄 둘 다 uncertain(다시 보내지 않음)", async () => {
    setup({ channel: "booking" });
    fake.tables.guest_message_outbox.push(groupText(), photoOutbox(uuid(561), 1), photoOutbox(uuid(562), 2));
    const send = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(run(send, () => new Uint8Array(JPEG_HEAD))).rejects.toThrow();
    expect(fake.tables.guest_message_outbox.map((row) => row.status)).toEqual(["uncertain", "uncertain", "queued"]);
  });

  it("Booking.com 합친 줄의 결과는 한 문장으로 같이 적는다 — 그 저장이 실패하면 두 줄 다 uncertain(한쪽만 sent 로 남지 않음)", async () => {
    setup({ channel: "booking" });
    fake.tables.guest_message_outbox.push(groupText(), photoOutbox(uuid(561), 1));
    const client = fake.client as unknown as { from: (table: string) => Record<string, unknown> };
    const realFrom = client.from;
    let failSave = true;
    client.from = (table: string) => {
      const api = realFrom(table);
      if (table !== "guest_message_outbox") return api;
      const realUpdate = api.update as (value: Record<string, unknown>) => Record<string, unknown>;
      api.update = (value: Record<string, unknown>) => {
        const chain = realUpdate(value);
        if (value.status === "sent" && failSave) {
          failSave = false;
          chain.select = () => Promise.resolve({ data: null, error: { message: "boom" } });
        }
        return chain;
      };
      return api;
    };
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => sentItems(items));
    await run(send, () => new Uint8Array(JPEG_HEAD));
    expect(send).toHaveBeenCalledTimes(1);
    expect(fake.tables.guest_message_outbox.map((row) => [row.status, row.error_code ?? null, row.external_id ?? null])).toEqual([
      ["uncertain", "save_failed", null],
      ["uncertain", "save_failed", null],
    ]);
  });

  it("Booking.com 합친 줄의 sent 는 두 줄을 한 번에 적는다", async () => {
    setup({ channel: "booking" });
    fake.tables.guest_message_outbox.push(groupText(), photoOutbox(uuid(561), 1));
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => sentItems(items));
    await run(send, () => new Uint8Array(JPEG_HEAD));
    const sentWrites = fake.writes.filter(
      (w) => w.table === "guest_message_outbox" && w.op === "update" && (w.payload as { status?: string }).status === "sent",
    );
    expect(sentWrites.map((w) => (w.matched ?? []).map((row) => row.id))).toEqual([[uuid(560), uuid(561)]]);
  });

  const textOutbox = (id: string, at: string) => ({
    id,
    organization_id: ORG,
    conversation_id: CONV,
    kind: "reply",
    body: "새 글",
    attachments: [],
    reply_group_id: null,
    group_index: 0,
    status: "queued",
    attempts: 0,
    next_try_at: at,
    created_at: at,
    idempotency_key: `k-${id}`,
  });
  const okSend = (order: string[]) =>
    vi.fn(async (items: Array<{ outboxId: string }>) => {
      order.push(...items.map((item) => item.outboxId));
      return { kind: "sent" as const, items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })), credit: null };
    });

  it("동시 두 바퀴 — 바퀴 1 이 사진을 보내는 중(sending)이면 바퀴 2 는 그 뒤 새 글을 먼저 보내지 않는다", async () => {
    fake.tables.guest_message_outbox.push(
      { ...photoOutbox(uuid(561), 1), status: "sending", claimed_at: "2026-11-30T01:59:50.000Z" },
      textOutbox(uuid(570), "2026-11-30T01:59:55.000Z"),
    );
    const order: string[] = [];
    const result = await run(okSend(order), () => new Uint8Array(JPEG_HEAD));
    expect(order).toEqual([]);
    expect(result).toEqual({ ran: false, reason: "not_claimed" });
    expect(fake.tables.guest_message_outbox[1].status).toBe("queued");
  });

  it("잠깐 실패로 미룬 사진 뒤의 같은 대화 줄은 다음 바퀴에 먼저 나가지 않는다 — 미룬 줄 차례가 되면 순서대로", async () => {
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(561), 1), photoOutbox(uuid(562), 2), textOutbox(uuid(570), "2026-11-30T01:00:01.000Z"));
    const order: string[] = [];
    const send = okSend(order);
    const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
    let firstFails = true;
    const client = fake.client as unknown as Record<string, unknown>;
    client.storage = {
      from: () => ({
        download: async (path: string) =>
          path.endsWith("/1.jpg") && firstFails ? { data: null, error: { message: "nf" } } : { data: new Blob([new Uint8Array(JPEG_HEAD)]), error: null },
      }),
    };
    const at = (iso: string) => runGuestOutbox(fake.client as never, ORG, { enabled: true, adapter: { send } as never, now: new Date(iso) });
    await at("2026-11-30T02:00:00.000Z");
    expect(fake.tables.guest_message_outbox.map((row) => row.status)).toEqual(["queued", "queued", "queued"]);
    firstFails = false;
    await at("2026-11-30T02:01:00.000Z"); // 첫 사진 다시 시도 시각(02:05) 전
    expect(order).toEqual([]);
    await at("2026-11-30T02:06:00.000Z");
    expect(order).toEqual([uuid(561), uuid(562), uuid(570)]);
  });

  it("시간 한도가 이미 지났으면 잡지 않는다(time_budget) · 사진 내려받기에 시간 제한 신호", async () => {
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(561), 1));
    const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
    const send = vi.fn();
    expect(
      await runGuestOutbox(fake.client as never, ORG, { enabled: true, adapter: { send } as never, now: new Date("2026-11-30T02:00:00.000Z"), deadlineMs: Date.now() - 1 }),
    ).toEqual({ ran: false, reason: "time_budget" });
    expect(fake.tables.guest_message_outbox[0].status).toBe("queued");

    let signal: unknown;
    const client = fake.client as unknown as Record<string, unknown>;
    client.storage = {
      from: () => ({
        download: async (_path: string, _opts?: unknown, params?: { signal?: AbortSignal }) => {
          signal = params?.signal;
          return { data: new Blob([new Uint8Array(JPEG_HEAD)]), error: null };
        },
      }),
    };
    await runGuestOutbox(fake.client as never, ORG, { enabled: true, adapter: { send: okSend([]) } as never, now: new Date("2026-11-30T02:00:00.000Z") });
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("POST 성공 뒤 저장 전에 웹훅이 먼저 와도(sending 줄) 사진은 한 줄 · 큐 줄은 sent — 뒤늦은 저장은 충돌 없이 넘어간다", async () => {
    fake.tables.guest_message_outbox.push(photoOutbox(uuid(561), 1));
    fake.tables.guest_messages.push({
      id: uuid(590),
      organization_id: ORG,
      conversation_id: CONV,
      provider: "beds24",
      direction: "host",
      body: "",
      external_id: null,
      outbox_id: uuid(561),
      sent_at: "2026-11-30T01:00:00.001Z",
      attachments: [{ kind: "outgoing_photo", path: photoPath(1), mime: "image/jpeg", bytes: 4, name: "photo-1.jpg" }],
    });
    const { ingestConversationMessages, EMPTY_SEED } = await import("@/lib/guest-messages/store");
    const send = vi.fn(async (items: Array<{ outboxId: string }>) => {
      // Beds24 는 받았고, 결과를 저장하기 전에 되돌아옴 웹훅이 먼저 들어온다.
      await ingestConversationMessages(fake.client as never, {
        organizationId: ORG,
        provider: "beds24",
        providerBookingId: "96951347",
        seed: EMPTY_SEED,
        messages: [hostEcho({ externalId: "echo-1", body: '<img src="https://a0.muscache.com/im/pictures/1.jpg">', sentAt: "2026-11-30T02:00:03.000Z" })],
        now: new Date("2026-11-30T02:00:04.000Z"),
      });
      expect(fake.tables.guest_message_outbox[0].status).toBe("sent");
      return { kind: "sent" as const, items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })), credit: null };
    });
    await run(send, () => new Uint8Array(JPEG_HEAD));
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "sent", external_id: "echo-1" });
    expect(fake.tables.guest_messages.filter((row) => row.conversation_id === CONV && row.direction === "host")).toHaveLength(1);
    expect(fake.tables.guest_messages[0]).toMatchObject({ outbox_id: uuid(561), external_id: "echo-1" });
  });

  it("다시 보내기는 시도 횟수를 0 으로 — 잠깐 실패 3번 규칙이 새로 시작", async () => {
    fake.tables.guest_message_outbox.push({ ...photoOutbox(uuid(561), 1), status: "failed", attempts: 3, error_code: "attachment_unavailable" });
    const { retryGuestOutbox } = await import("@/actions/guest-messages");
    expect(await retryGuestOutbox(uuid(561))).toEqual({ ok: true });
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "queued", attempts: 0 });
  });
});

describe("발송 — 순서 · 바퀴 예산", () => {
  const text = (id: string, at: string, conversationId = "c1") =>
    outboxRow({ id, body: `text ${id}`, created_at: at, next_try_at: at, conversationId });
  const pic = (id: string, at: string, conversationId = "c1") =>
    outboxRow({ id, attachments: photoAttachments(1), created_at: at, next_try_at: at, conversationId });
  const okAll = () =>
    vi.fn(async (items: Array<{ outboxId: string }>) => ({
      kind: "sent" as const,
      items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })),
      credit: unknownCredit,
    }));
  const load = async (): Promise<AttachmentLoad> => ({ ok: true, attachment: { base64: "B", name: "photo-1.jpg", mimeType: "image/jpeg" } });

  it("만든 시각 순서 — 답장 A 의 사진이 답장 B 의 글보다 먼저, 이어진 글 줄만 한 POST 로", async () => {
    const send = okAll();
    await processOutboxBatch({
      rows: [
        text("bText", "2026-11-30T01:59:30.000Z", "c2"),
        text("aText", "2026-11-30T01:59:00.000Z"),
        pic("aP1", "2026-11-30T01:59:00.001Z"),
        text("cText", "2026-11-30T01:59:40.000Z", "c3"),
      ],
      adapter: { send },
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
    });
    expect(send.mock.calls.map(([items]) => items.map((item: { outboxId: string }) => item.outboxId))).toEqual([["aText"], ["aP1"], ["bText", "cText"]]);
  });

  it(`사진은 한 바퀴에 ${OUTBOX_PHOTO_LIMIT}장까지 — 나머지와 그 뒤 같은 대화 줄은 미룬다`, async () => {
    const send = okAll();
    const rows = Array.from({ length: OUTBOX_PHOTO_LIMIT + 2 }, (_, i) => pic(`p${i}`, `2026-11-30T01:59:00.${String(i).padStart(3, "0")}Z`));
    rows.push(text("later", "2026-11-30T01:59:50.000Z"), text("other", "2026-11-30T01:59:51.000Z", "c9"));
    const result = await processOutboxBatch({ rows, adapter: { send }, creditReserve: 20, credit: unknownCredit, now, loadAttachment: load });
    expect(send).toHaveBeenCalledTimes(OUTBOX_PHOTO_LIMIT + 1);
    expect(result.deferredIds).toEqual([`p${OUTBOX_PHOTO_LIMIT}`, `p${OUTBOX_PHOTO_LIMIT + 1}`, "later"]);
    expect(result.updates.map((u) => u.id)).toContain("other");
  });

  it("시간 예산이 지나면 남은 묶음은 보내지 않고 미룬다(time_budget)", async () => {
    const send = okAll();
    let clock = 0;
    const result = await processOutboxBatch({
      rows: [pic("p1", "2026-11-30T01:59:00.001Z"), pic("p2", "2026-11-30T01:59:00.002Z")],
      adapter: {
        send: async (items) => {
          clock = 100;
          return send(items);
        },
      },
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
      deadlineMs: 50,
      clock: () => clock,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ stoppedReason: "time_budget", deferredIds: ["p2"] });
  });

  it("묶음마다 결과를 바로 넘긴다(onGroupDone)", async () => {
    const seen: string[][] = [];
    await processOutboxBatch({
      rows: [text("t", "2026-11-30T01:59:00.000Z"), pic("p1", "2026-11-30T01:59:00.001Z")],
      adapter: { send: okAll() },
      creditReserve: 20,
      credit: unknownCredit,
      now,
      loadAttachment: load,
      onGroupDone: async (updates: OutboxUpdate[]) => {
        seen.push(updates.map((u) => u.id));
      },
    });
    expect(seen).toEqual([["t"], ["p1"]]);
  });
});

describe("되돌아옴 시각 기준 · 사진 확인 보강", () => {
  it("사진만 온 되돌아옴은 sent → uncertain → sending 순 · sending 은 잡은 시각이 되돌아옴보다 앞일 때만", () => {
    const row = (id: string, status: "sent" | "uncertain" | "sending", at: string) => ({
      id,
      status,
      external_id: null,
      body: "",
      sent_at: status === "sent" ? at : null,
      created_at: at,
      claimed_at: at,
      attachments: photoAttachments(1),
      group_index: 1,
    });
    const echo = (id: string, at: string) => hostEcho({ externalId: id, body: '<img src="https://a0.muscache.com/im/pictures/1.jpg">', sentAt: at });
    const match = (sentOutbox: ReturnType<typeof row>[], at = "2026-11-30T05:00:10.000Z") =>
      planIngest({ incoming: [echo("e1", at)], existingExternalIds: new Set(), sentOutbox }).echoMerges.map((m) => m.outboxId);
    // sent 가 uncertain · sending 보다 먼저(시각이 더 뒤여도)
    expect(match([row("u1", "uncertain", "2026-11-30T04:59:00.000Z"), row("s1", "sent", "2026-11-30T05:00:05.000Z"), row("g1", "sending", "2026-11-30T04:58:00.000Z")])).toEqual(["s1"]);
    // uncertain 이 sending 보다 먼저
    expect(match([row("g1", "sending", "2026-11-30T04:58:00.000Z"), row("u1", "uncertain", "2026-11-30T04:59:00.000Z")])).toEqual(["u1"]);
    // POST 는 성공했는데 저장 전(함수가 잘림 · 웹훅이 먼저) — 잡은 시각이 앞인 sending 줄에 붙어 새 host 줄을 만들지 않는다
    expect(match([row("g1", "sending", "2026-11-30T05:00:02.000Z")])).toEqual(["g1"]);
    // 직원이 Airbnb 앱에서 직접 보낸 사진(05:00:10)은 그 뒤에 잡힌(아직 POST 전) sending 줄에 붙지 않는다
    expect(match([row("g1", "sending", "2026-11-30T05:00:20.000Z")])).toEqual([]);
    const direct = planIngest({ incoming: [echo("e9", "2026-11-30T05:00:10.000Z")], existingExternalIds: new Set(), sentOutbox: [row("g1", "sending", "2026-11-30T05:00:20.000Z")] });
    expect(direct.inserts.map((m) => m.externalId)).toEqual(["e9"]);
  });

  it("다시 보내기 · 429 로 밀린 사진 줄 — 만든 시각이 오래돼도 잡은 시각(claimed_at) 기준으로 잇는다", () => {
    const plan = planIngest({
      incoming: [hostEcho({ externalId: "e1", body: '<img src="https://a0.muscache.com/im/pictures/1.jpg">', sentAt: "2026-11-30T05:00:05.000Z" })],
      existingExternalIds: new Set(),
      sentOutbox: [
        {
          id: "p1",
          status: "uncertain",
          external_id: null,
          body: "",
          sent_at: null,
          created_at: "2026-11-30T02:00:00.000Z",
          claimed_at: "2026-11-30T05:00:00.000Z",
          attachments: photoAttachments(1),
          group_index: 1,
        },
      ],
    });
    expect(plan.echoMerges.map((m) => [m.outboxId, m.matchedBy])).toEqual([["p1", "photo"]]);
  });

  it("저장소 형식 정보가 없거나 앞 바이트가 그 형식이 아니면 photo_type", async () => {
    const send = (photos: string[]) => sendGuestReply({ conversationId: CONV, body: "map", idempotencyKey: KEY, photos });
    storageFiles.set(photoPath(1), { size: 10 });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "photo_type" });
    storageFiles.set(photoPath(1), { size: 10, mimetype: "image/jpeg", head: PNG_HEAD });
    expect(await send([photoPath(1)])).toEqual({ ok: false, errorKey: "photo_type" });
    expect(fake.rpcCalls.filter((c) => c.name === "guest_message_enqueue_reply")).toEqual([]);
  });

  it("Beds24 POST 에 시간 제한 신호를 단다", async () => {
    let signal: AbortSignal | undefined;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return response(200, [{ success: true }]);
    });
    await adapterWith(fetchImpl).send([{ outboxId: "o", providerBookingId: "1", body: "hi", channel: "airbnb" }]);
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});
