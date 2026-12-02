import { describe, expect, it } from "vitest";
import {
  attachReducer,
  buildAttachItems,
  canSendWithPhotos,
  compressionStep,
  dragCarriesFiles,
  groupOutgoingPhotos,
  photoBlockReason,
  photoComposerState,
  photoGroupView,
  photoHintKey,
  photosBusy,
  remainingSlots,
  sentPhotoSelection,
  type AttachItem,
} from "@/components/guest-messages/reply-photos-model";
import type { InboxMessage, InboxMessageOutbox } from "@/lib/guest-messages/inbox-model";

const item = (id: string, status: AttachItem["status"] = "uploading"): AttachItem => ({
  id,
  previewUrl: `blob:${id}`,
  blob: new Blob(["x"]),
  mime: "image/jpeg",
  status,
  progress: status === "ready" ? 1 : 0,
  path: status === "ready" ? `org/conv/out/u/${id}.jpg` : null,
  note: null,
});

const MB = 1024 * 1024;

describe("attachReducer", () => {
  it("caps at 5 photos", () => {
    const state = attachReducer([], { type: "add", items: ["a", "b", "c", "d", "e", "f"].map((id) => item(id)) });
    expect(state.map((i) => i.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(remainingSlots(state)).toBe(0);
    expect(attachReducer(state, { type: "add", items: [item("g")] })).toBe(state);
  });

  it("moves progress forward only while uploading, then ready with a path", () => {
    let state = attachReducer([], { type: "add", items: [item("a")] });
    state = attachReducer(state, { type: "progress", id: "a", progress: 0.6 });
    state = attachReducer(state, { type: "progress", id: "a", progress: 0.3 });
    expect(state[0].progress).toBe(0.6);
    state = attachReducer(state, { type: "uploaded", id: "a", path: "p/1.jpg" });
    expect(state[0]).toMatchObject({ status: "ready", progress: 1, path: "p/1.jpg" });
    state = attachReducer(state, { type: "progress", id: "a", progress: 0.1 });
    expect(state[0].progress).toBe(1);
  });

  it("retries only failed photos and removes one without touching others", () => {
    let state = attachReducer([], { type: "add", items: [item("a"), item("b", "ready")] });
    state = attachReducer(state, { type: "failed", id: "a" });
    expect(state[0]).toMatchObject({ status: "failed", path: null });
    state = attachReducer(state, { type: "retry", id: "b" });
    expect(state[1].status).toBe("ready");
    state = attachReducer(state, { type: "retry", id: "a" });
    expect(state[0]).toMatchObject({ status: "uploading", progress: 0 });
    state = attachReducer(state, { type: "remove", id: "a" });
    expect(state.map((i) => i.id)).toEqual(["b"]);
    expect(attachReducer(state, { type: "clear" })).toEqual([]);
  });
});

describe("photo composer rules", () => {
  it("blocks for internal notes first, then channel, then cancelled booking", () => {
    expect(photoBlockReason({ mode: "note", cancelled: true, channelOk: false })).toBe("note");
    expect(photoBlockReason({ mode: "reply", cancelled: true, channelOk: false })).toBe("channel");
    expect(photoBlockReason({ mode: "reply", cancelled: true, channelOk: true })).toBe("cancelled");
    expect(photoBlockReason({ mode: "reply", cancelled: false, channelOk: true })).toBeNull();
  });

  it("allows a photo-only send, and blocks send while uploading or failed", () => {
    const ready = photoComposerState([item("a", "ready")], null);
    expect(canSendWithPhotos("", ready, "reply")).toBe(true);
    expect(ready.readyPaths).toEqual(["org/conv/out/u/a.jpg"]);
    const uploading = photoComposerState([item("a", "ready"), item("b")], null);
    expect(canSendWithPhotos("hello", uploading, "reply")).toBe(false);
    const failed = photoComposerState([item("a", "failed")], null);
    expect(canSendWithPhotos("hello", failed, "reply")).toBe(false);
    expect(canSendWithPhotos("", photoComposerState([], null), "reply")).toBe(false);
  });

  it("hides photos in note mode but keeps them, and they come back in reply mode", () => {
    const items = [item("a", "ready"), item("b", "failed")];
    const note = photoComposerState(items, "note");
    expect(note).toMatchObject({ visible: false, readyPaths: [], uploading: false, failed: false, count: 2 });
    expect(canSendWithPhotos("memo", note, "note")).toBe(true);
    expect(canSendWithPhotos("", note, "note")).toBe(false);
    const back = photoComposerState(items, null);
    expect(back).toMatchObject({ visible: true, failed: true, count: 2 });
  });

  it("cancelled booking sends text only", () => {
    const state = photoComposerState([item("a", "ready")], "cancelled");
    expect(state.readyPaths).toEqual([]);
    expect(canSendWithPhotos("hi", state, "reply")).toBe(true);
    expect(canSendWithPhotos("", state, "reply")).toBe(false);
  });

  it("picks the hint: wait while uploading, max when full, otherwise separate", () => {
    expect(photoHintKey(photoComposerState([], null))).toBeNull();
    expect(photoHintKey(photoComposerState([item("a")], null))).toBe("wait");
    expect(photoHintKey(photoComposerState([item("a", "ready")], null))).toBe("separate");
    const five = ["a", "b", "c", "d", "e"].map((id) => item(id, "ready"));
    expect(photoHintKey(photoComposerState(five, null))).toBe("max");
    expect(photoComposerState(five, null).canAdd).toBe(false);
  });

  it("shrinks once when too big, then blocks", () => {
    expect(compressionStep(2 * MB, 0)).toBe("ok");
    expect(compressionStep(4 * MB, 0)).toBe("shrink");
    expect(compressionStep(4 * MB, 1)).toBe("too_large");
    expect(compressionStep(0, 0)).toBe("shrink");
  });
});

const outbox = (id: string, status: InboxMessageOutbox["status"], replyGroupId: string | null, extra: Partial<InboxMessageOutbox> = {}): InboxMessageOutbox => ({
  id,
  kind: "reply",
  status,
  errorCode: null,
  nextTryAt: null,
  retryable: true,
  locked: false,
  replyGroupId,
  ...extra,
});

const msg = (id: string, body: string, ob: InboxMessageOutbox | null, outgoing = true): InboxMessage => ({
  id,
  direction: "host",
  body,
  bodyTranslated: null,
  translatedLang: null,
  bodyLang: null,
  sentAt: "2026-11-30T03:00:00Z",
  authorName: null,
  attachmentCount: 0,
  images: body
    ? []
    : [{ sourceUrl: "outgoing:1", thumb: "t", full: "f", fallback: null, stored: true, unavailable: false, outgoing }],
  outbox: ob,
});

describe("groupOutgoingPhotos", () => {
  it("merges consecutive photo rows of one reply and keeps the text row apart", () => {
    const items = groupOutgoingPhotos([
      msg("t", "Here you go", outbox("o0", "sent", "o0")),
      msg("p1", "", outbox("o1", "sent", "o0")),
      msg("p2", "", outbox("o2", "failed", "o0")),
      msg("q1", "", outbox("o3", "sent", "o3")),
    ]);
    expect(items.map((i) => (i.kind === "message" ? i.message.id : i.messages.map((m) => m.id).join("+")))).toEqual([
      "t",
      "p1+p2",
      "q1",
    ]);
  });

  it("does not treat a guest or empty host message without our photos as a photo row", () => {
    const plain = msg("x", "", outbox("o9", "sent", null), false);
    expect(groupOutgoingPhotos([plain])[0].kind).toBe("message");
  });
});

describe("photoGroupView", () => {
  it("counts failed photos and retries only retryable, unlocked failed rows", () => {
    const view = photoGroupView([
      msg("p1", "", outbox("o1", "sent", "g")),
      msg("p2", "", outbox("o2", "failed", "g")),
      msg("p3", "", outbox("o3", "failed", "g", { locked: true })),
      msg("p4", "", outbox("o4", "uncertain", "g")),
    ]);
    expect(view).toEqual({ pending: false, failedCount: 2, uncertainCount: 1, retryIds: ["o2"], uncertainIds: ["o4"] });
  });

  it("is pending while any photo is queued or sending", () => {
    expect(photoGroupView([msg("p1", "", outbox("o1", "queued", "g"))]).pending).toBe(true);
  });
});

describe("after send — remove only the photos that went out", () => {
  it("removeMany drops only the given ids", () => {
    const state = [item("a", "ready"), item("b"), item("c", "ready")];
    expect(attachReducer(state, { type: "removeMany", ids: ["a", "c"] }).map((i) => i.id)).toEqual(["b"]);
  });

  it("sentPhotoSelection picks ready items only when photos are active", () => {
    const items = [item("a", "ready"), item("b"), item("c", "failed"), item("d", "ready")];
    expect(sentPhotoSelection(items, null)).toEqual({
      ids: ["a", "d"],
      paths: ["org/conv/out/u/a.jpg", "org/conv/out/u/d.jpg"],
    });
    // 취소된 예약 · 내부 메모: 글만 나가므로 사진은 남긴다(사용자 결정 7).
    expect(sentPhotoSelection(items, "cancelled")).toEqual({ ids: [], paths: [] });
    expect(sentPhotoSelection(items, "note")).toEqual({ ids: [], paths: [] });
  });

  it("photosBusy is true while any active photo is uploading or failed", () => {
    expect(photosBusy(photoComposerState([item("a", "ready")], null))).toBe(false);
    expect(photosBusy(photoComposerState([item("a")], null))).toBe(true);
    expect(photosBusy(photoComposerState([item("a", "failed")], null))).toBe(true);
    expect(photosBusy(photoComposerState([item("a")], "note"))).toBe(false);
  });

  it("a photo still compressing (not yet in items) keeps send off and shows the wait hint", () => {
    const empty = photoComposerState([], null, 1);
    expect(empty.compressing).toBe(true);
    expect(photosBusy(empty)).toBe(true);
    expect(canSendWithPhotos("hello", empty, "reply")).toBe(false);
    expect(photoHintKey(empty)).toBe("wait");

    const withReady = photoComposerState([item("a", "ready")], null, 2);
    expect(photosBusy(withReady)).toBe(true);
    expect(canSendWithPhotos("", withReady, "reply")).toBe(false);

    // 다 줄이면 다시 켜진다 · 메모 칸이나 막힌 대화에선 줄이는 중이어도 글은 나간다.
    expect(canSendWithPhotos("hello", photoComposerState([], null, 0), "reply")).toBe(true);
    expect(canSendWithPhotos("hello", photoComposerState([], "note", 1), "note")).toBe(true);
    expect(photosBusy(photoComposerState([], "cancelled", 1))).toBe(false);
  });
});

describe("buildAttachItems — leaving the conversation while photos are being prepared", () => {
  const deps = (over: Partial<Parameters<typeof buildAttachItems>[1]> = {}) => {
    const created: string[] = [];
    const revoked: string[] = [];
    const notices: string[] = [];
    let n = 0;
    const d: Parameters<typeof buildAttachItems>[1] = {
      room: () => 5,
      prepare: async () => ({ ok: true as const, blob: new Blob(["x"]), mime: "image/jpeg" as const, note: null }),
      createUrl: () => {
        const url = `blob:${(n += 1)}`;
        created.push(url);
        return url;
      },
      revoke: (url) => revoked.push(url),
      isDisposed: () => false,
      nextId: () => `id${n}`,
      onNotice: (notice) => notices.push(notice),
      ...over,
    };
    return { d, created, revoked, notices };
  };
  const file = () => new File(["x"], "a.jpg", { type: "image/jpeg" });

  it("builds uploading items and reports unreadable ones", async () => {
    let i = 0;
    const { d, notices } = deps({
      prepare: async () => ((i += 1) === 2 ? { ok: false as const, reason: "unreadable" as const } : { ok: true as const, blob: new Blob(["x"]), mime: "image/jpeg" as const, note: null }),
    });
    const items = await buildAttachItems([file(), file(), file()], d);
    expect(items).toHaveLength(2);
    expect(items.every((it) => it.status === "uploading")).toBe(true);
    expect(notices).toEqual(["unreadable"]);
  });

  it("revokes every created preview and returns nothing when disposed mid-way", async () => {
    let disposed = false;
    let calls = 0;
    const { d, created, revoked } = deps({
      isDisposed: () => disposed,
      prepare: async () => {
        calls += 1;
        if (calls === 2) disposed = true;
        return { ok: true as const, blob: new Blob(["x"]), mime: "image/jpeg" as const, note: null };
      },
    });
    const items = await buildAttachItems([file(), file(), file()], d);
    expect(items).toEqual([]);
    expect(calls).toBe(2);
    expect(revoked.sort()).toEqual(created.sort());
  });

  it("drops what no longer fits and revokes it", async () => {
    let room = 5;
    const { d, revoked } = deps({ room: () => room });
    const promise = buildAttachItems([file(), file(), file()], d);
    room = 1;
    const items = await promise;
    expect(items).toHaveLength(1);
    expect(revoked).toHaveLength(2);
  });
});

describe("GIF — 큰 GIF 고르기 · 멈춘 사진 안내(47 §4-1)", () => {
  const choice = (id: string): AttachItem => ({ ...item(id), mime: "image/gif", status: "gif_choice" });

  it("a big GIF waiting for the choice blocks sending and shows the question first", () => {
    const state = photoComposerState([item("a", "ready"), choice("b")], null);
    expect(state.choosing).toBe(true);
    expect(photosBusy(state)).toBe(true);
    expect(canSendWithPhotos("hi", state, "reply")).toBe(false);
    expect(photoHintKey(state)).toBe("gif_choice");
    // 메모 칸 · 막힌 대화에선 사진 줄이 꺼져 있어 묻지 않는다.
    expect(photosBusy(photoComposerState([choice("b")], "note"))).toBe(false);
  });

  it("converted turns only a waiting GIF into an uploading still JPEG", () => {
    const blob = new Blob(["jpg"]);
    let state = attachReducer([choice("b")], { type: "converted", id: "b", blob, mime: "image/jpeg", previewUrl: "blob:new" });
    expect(state[0]).toMatchObject({ status: "uploading", progress: 0, mime: "image/jpeg", note: "still", previewUrl: "blob:new", path: null });
    expect(state[0].blob).toBe(blob);
    // 이미 올라가는 칸에는 다시 적용하지 않는다.
    state = attachReducer([item("c")], { type: "converted", id: "c", blob, mime: "image/jpeg", previewUrl: "blob:x" });
    expect(state[0]).toMatchObject({ mime: "image/jpeg", note: null, previewUrl: "blob:c" });
  });

  it("at the 5-photo limit the limit hint wins over the still note", () => {
    const five: AttachItem[] = ["a", "b", "c", "d", "e"].map((id) => ({ ...item(id, "ready"), note: id === "a" ? ("still" as const) : null }));
    const state = photoComposerState(five, null);
    expect(state.still).toBe(true);
    expect(photoHintKey(state)).toBe("max");
  });

  it("a still photo adds the still note once uploads are done", () => {
    const still: AttachItem = { ...item("a", "ready"), note: "still" };
    const state = photoComposerState([still], null);
    expect(state.still).toBe(true);
    expect(photoHintKey(state)).toBe("still");
    expect(photoHintKey(photoComposerState([{ ...item("a"), note: "still" }], null))).toBe("wait");
    expect(canSendWithPhotos("", state, "reply")).toBe(true);
  });

  it("buildAttachItems keeps a choice GIF out of the upload queue (status gif_choice, mime gif)", async () => {
    let n = 0;
    const items = await buildAttachItems([new File(["g"], "a.gif", { type: "image/gif" })], {
      room: () => 5,
      prepare: async (f) => ({ ok: "choice" as const, blob: f }),
      createUrl: () => `blob:${(n += 1)}`,
      revoke: () => {},
      isDisposed: () => false,
      nextId: () => "g1",
      onNotice: () => {},
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "g1", status: "gif_choice", mime: "image/gif", note: null, path: null });
  });

  it("buildAttachItems carries the still note from prepare", async () => {
    const items = await buildAttachItems([new File(["g"], "a.gif", { type: "image/gif" })], {
      room: () => 5,
      prepare: async () => ({ ok: true as const, blob: new Blob(["j"]), mime: "image/jpeg" as const, note: "still" as const }),
      createUrl: () => "blob:1",
      revoke: () => {},
      isDisposed: () => false,
      nextId: () => "s1",
      onNotice: () => {},
    });
    expect(items[0]).toMatchObject({ status: "uploading", mime: "image/jpeg", note: "still" });
  });
});

describe("dragCarriesFiles", () => {
  it("파일 끌기만 true — 글 · 링크 끌기와 빈 값은 false", () => {
    expect(dragCarriesFiles(["Files"])).toBe(true);
    expect(dragCarriesFiles(["text/plain", "Files"])).toBe(true);
    expect(dragCarriesFiles(["text/plain", "text/uri-list"])).toBe(false);
    expect(dragCarriesFiles([])).toBe(false);
    expect(dragCarriesFiles(null)).toBe(false);
  });
});
