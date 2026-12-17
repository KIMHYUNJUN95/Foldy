import { StrictMode, act, useEffect } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** 붙여 둔 사진을 버릴 때만 안내 — 보낸 사진 · 직접 뺀 사진 · strict mode 이중 마운트에는 안내 없음(47 §5-20). */

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(() => new Promise<unknown>(() => {})),
  upload: vi.fn(async () => true),
}));
vi.mock("@/actions/guest-messages", () => ({ prepareGuestReplyPhotoUpload: mocks.prepare }));
vi.mock("@/components/guest-messages/reply-photo-upload", () => ({
  prepareReplyPhoto: async (file: File) => ({ ok: true, blob: file, mime: "image/jpeg", note: null }),
  uploadReplyPhoto: mocks.upload,
  convertGifToStill: async () => ({ ok: false, reason: "unreadable" }),
}));

const noop = () => {};
const fakeDocument = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
vi.stubGlobal("document", fakeDocument);
vi.stubGlobal("window", { document: fakeDocument, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop });
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: noop }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof import("@/components/guest-messages/use-reply-photos").useReplyPhotos>;
let createRoot: typeof import("react-dom/client").createRoot;
let useReplyPhotos: typeof import("@/components/guest-messages/use-reply-photos").useReplyPhotos;
beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ useReplyPhotos } = await import("@/components/guest-messages/use-reply-photos"));
});

const seen: { current: Api | null } = { current: null };
const notices: string[] = [];
function Probe() {
  const api = useReplyPhotos("c1", (n) => notices.push(n));
  useEffect(() => {
    seen.current = api;
  });
  return null;
}

async function mount(strict = false) {
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(strict ? <StrictMode><Probe /></StrictMode> : <Probe />));
  return root;
}
const add = () => act(async () => void seen.current!.addFiles([new File(["x"], "a.jpg", { type: "image/jpeg" })]));

beforeEach(() => {
  notices.length = 0;
  seen.current = null;
});

describe("사진 버림 안내", () => {
  it("안 보낸 사진이 있는 채 떠나면 안내", async () => {
    const root = await mount();
    await add();
    expect(seen.current!.items).toHaveLength(1);
    await act(async () => root.unmount());
    expect(notices).toEqual(["discarded"]);
  });
  it("보낸 사진(removeMany)을 뺀 뒤 떠나면 안내 없음 — 같은 틱이어도", async () => {
    const root = await mount();
    await add();
    const ids = seen.current!.items.map((i) => i.id);
    await act(async () => {
      seen.current!.removeMany(ids);
      root.unmount();
    });
    expect(notices).toEqual([]);
  });
  it("사진이 없으면 안내 없음 · strict mode 이중 마운트도 없음", async () => {
    const root = await mount(true);
    await act(async () => root.unmount());
    expect(notices).toEqual([]);
  });
});

it.each(["missing", "rejected"])("사진 올림 %s 실패 시 해당 사진만 한 번 다시 올린다", async kind => {
  const root = await mount();
  const slot = { path: "test", token: "token" };
  mocks.prepare.mockResolvedValueOnce({ ok: true, bucket: "test", uploads: kind === "missing" ? [slot] : [slot, slot] });
  mocks.upload.mockClear();
  if (kind === "rejected") mocks.upload.mockResolvedValueOnce(true).mockRejectedValueOnce(new TypeError("offline"));
  const files = ["a", "b"].map(name => new File([name], name + ".jpg", { type: "image/jpeg" }));
  try {
    await act(async () => { await seen.current!.addFiles(files); });
    expect(seen.current!.items.map(i => i.status)).toEqual(["ready", "failed"]);
    const id = seen.current!.items[1].id;
    const attempts = mocks.upload.mock.calls.length;
    mocks.prepare.mockResolvedValueOnce({ ok: true, bucket: "test", uploads: [slot] });
    await act(async () => {
      seen.current!.retry(id);
      seen.current!.retry(id);
    });
    expect(mocks.upload).toHaveBeenCalledTimes(attempts + 1);
    expect(seen.current!.items.map(i => i.status)).toEqual(["ready", "ready"]);
  } finally {
    await act(async () => root.unmount());
  }
});
