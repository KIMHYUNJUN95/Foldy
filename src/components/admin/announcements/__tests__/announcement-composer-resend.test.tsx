import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// 공지 작성 창 — 응답이 사라진 저장을 다시 누를 때(2026-12-24). 이 저장소의 시험 환경은 node 라(화면을 그려 단추를 누를 수 없음)
// 작성 창의 저장 판정을 `createAnnouncementSaveSession` 으로 빼서 그 함수를 시험한다(announcement-composer.tsx 안).
vi.mock("@/app/admin/announcements/actions", () => ({
  cleanupAnnouncementImagePaths: vi.fn(),
  countAnnouncementRecipients: vi.fn(),
  saveAnnouncementConsole: vi.fn(),
}));
vi.mock("@/lib/supabase/browser", () => ({ getSupabaseBrowserClient: vi.fn() }));

import { createAnnouncementSaveSession } from "../announcement-composer";

const ID = "11111111-1111-4111-8111-111111111111";
const ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const photo = (id: string) => ({ id, file: new File(["x"], `${id}.jpg`, { type: "image/jpeg" }) });

function harness() {
  let key = 0;
  const session = createAnnouncementSaveSession(ID, () => `k${++key}`);
  const uploads: string[] = [];
  const saves: { id: string; urls: string[] }[] = [];
  const cleaned: string[][] = [];
  let failUploadAt: number | null = null;
  const answers: ("throw" | { ok: true } | { ok: false; error: string })[] = [];
  const run = (images: ReturnType<typeof photo>[]) =>
    session.run({
      organizationId: ORG,
      images,
      upload: async (path) => {
        if (failUploadAt !== null && uploads.length === failUploadAt) {
          failUploadAt = null;
          throw new Error("upload failed");
        }
        uploads.push(path);
        return `url:${path}`;
      },
      save: async (id, urls) => {
        saves.push({ id, urls });
        const answer = answers.shift() ?? { ok: true as const };
        if (answer === "throw") throw new Error("Failed to fetch");
        return answer;
      },
      cleanup: (_id, paths) => cleaned.push(paths),
    });
  return {
    session,
    run,
    uploads,
    saves,
    cleaned,
    answers,
    failUploadAfter: (n: number) => {
      failUploadAt = n;
    },
  };
}

describe("공지 작성 창 — 응답이 사라진 저장 다시 누르기", () => {
  it("다시 눌러도 같은 id 로 보낸다", async () => {
    const h = harness();
    h.answers.push("throw", { ok: true });
    expect(await h.run([])).toEqual({ kind: "unknown" });
    expect(await h.run([])).toEqual({ kind: "saved" });
    expect(h.saves.map((s) => s.id)).toEqual([ID, ID]);
    expect(h.session.announcementId).toBe(ID);
  });

  it("저장이 던지면 밖으로 던지지 않고 「모름」으로 끝난다 — 쓰던 글이 남고, 올린 사진을 지우지 않는다", async () => {
    const h = harness();
    h.answers.push("throw");
    await expect(h.run([photo("a")])).resolves.toEqual({ kind: "unknown" });
    expect(h.session.resultUnknown()).toBe(true);
    expect(h.cleaned).toEqual([]);
  });

  it("다시 누를 때 사진을 다시 올리지 않고 같은 주소를 보낸다", async () => {
    const h = harness();
    h.answers.push("throw", { ok: true });
    await h.run([photo("a"), photo("b")]);
    const again = [photo("a"), photo("b")];
    expect(await h.run(again)).toEqual({ kind: "saved" });
    expect(h.uploads).toEqual([`${ORG}/${ID}/k1.jpg`, `${ORG}/${ID}/k2.jpg`]);
    expect(h.saves[1]?.urls).toEqual(h.saves[0]?.urls);
    expect(h.session.resultUnknown()).toBe(false);
    expect(h.cleaned).toEqual([]);
  });

  it("그사이 사진을 빼고 더했으면 — 남은 사진은 그대로, 새 사진만 올리고, 뺀 사진은 저장이 확인된 뒤에 정리한다", async () => {
    const h = harness();
    h.answers.push("throw", { ok: true });
    await h.run([photo("a"), photo("b")]);
    expect(await h.run([photo("b"), photo("c")])).toEqual({ kind: "saved" });
    expect(h.uploads).toEqual([`${ORG}/${ID}/k1.jpg`, `${ORG}/${ID}/k2.jpg`, `${ORG}/${ID}/k3.jpg`]);
    expect(h.saves[1]?.urls).toEqual([`url:${ORG}/${ID}/k2.jpg`, `url:${ORG}/${ID}/k3.jpg`]);
    expect(h.cleaned).toEqual([[`${ORG}/${ID}/k1.jpg`]]);
  });

  it("서버가 분명히 거절하면 올린 사진을 정리하고, 다음에는 지운 주소를 다시 쓰지 않고 새로 올린다", async () => {
    const h = harness();
    h.answers.push({ ok: false, error: "save_failed" }, { ok: true });
    expect(await h.run([photo("a")])).toEqual({ kind: "rejected", error: "save_failed", afterUnknown: false });
    expect(h.cleaned).toEqual([[`${ORG}/${ID}/k1.jpg`]]);
    expect(await h.run([photo("a")])).toEqual({ kind: "saved" });
    expect(h.uploads).toEqual([`${ORG}/${ID}/k1.jpg`, `${ORG}/${ID}/k2.jpg`]);
    expect(h.saves[1]?.urls).toEqual([`url:${ORG}/${ID}/k2.jpg`]);
    expect(h.saves[1]?.id).toBe(ID);
  });

  it("「모름」 뒤에 온 거절은 afterUnknown — 앞선 저장이 들어갔을 수 있다고 안내할 수 있게", async () => {
    const h = harness();
    h.answers.push("throw", { ok: false, error: "conflict" });
    await h.run([photo("a")]);
    expect(await h.run([photo("a")])).toEqual({ kind: "rejected", error: "conflict", afterUnknown: true });
    expect(h.session.resultUnknown()).toBe(false);
    // 화면은 올린 경로를 넘기고 기억을 비운다 — 앞선 저장이 쓰는 사진이 섞여 있으면 서버가 통째로 거절해 지우지 않는다.
    expect(h.cleaned).toEqual([[`${ORG}/${ID}/k1.jpg`]]);
  });

  it("사진 올리기가 실패하면 — 보통은 올린 것까지 정리, 「모름」 상태에서는 지우지 않는다", async () => {
    const h = harness();
    h.failUploadAfter(1);
    expect(await h.run([photo("a"), photo("b")])).toEqual({ kind: "upload_failed" });
    expect(h.cleaned).toEqual([[`${ORG}/${ID}/k1.jpg`]]);
    expect(h.saves).toEqual([]);

    const u = harness();
    u.answers.push("throw");
    await u.run([photo("a")]);
    u.failUploadAfter(1);
    expect(await u.run([photo("a"), photo("b")])).toEqual({ kind: "upload_failed" });
    expect(u.cleaned).toEqual([]);
    expect(u.session.resultUnknown()).toBe(true);
  });
});

describe("공지 작성 창 — 저장 묶음의 안전장치", () => {
  it("저장이 도는 중에 또 부르면 두 번째는 무시한다 — 올리기 · 저장이 겹치지 않는다", async () => {
    const session = createAnnouncementSaveSession(ID, () => "k");
    let release: (value: { ok: true }) => void = () => {};
    const save = vi.fn(() => new Promise<{ ok: true }>((resolve) => (release = resolve)));
    const upload = vi.fn(async (path: string) => `url:${path}`);
    const input = { organizationId: ORG, images: [photo("a")], upload, save, cleanup: vi.fn() };
    const first = session.run(input);
    await expect(session.run(input)).resolves.toEqual({ kind: "ignored" });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    release({ ok: true });
    await expect(first).resolves.toEqual({ kind: "saved" });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    // 끝난 뒤에는 다시 돌 수 있다.
    const again = session.run({ ...input, images: [] });
    release({ ok: true });
    await expect(again).resolves.toEqual({ kind: "saved" });
  });

  it("Next 의 이동용 오류(redirect)는 삼키지 않고 다시 던진다 — 「모름」으로 바꾸지 않는다", async () => {
    const session = createAnnouncementSaveSession(ID);
    const redirectError = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" });
    const input = {
      organizationId: ORG,
      images: [],
      upload: async () => "",
      save: async () => {
        throw redirectError;
      },
      cleanup: vi.fn(),
    };
    await expect(session.run(input)).rejects.toBe(redirectError);
    expect(session.resultUnknown()).toBe(false);
    // 던진 뒤에도 잠기지 않는다.
    await expect(session.run({ ...input, save: async () => ({ ok: true as const }) })).resolves.toEqual({ kind: "saved" });
  });
});

describe("공지 작성 창 — 연결", () => {
  const source = readFileSync(join(process.cwd(), "src/components/admin/announcements/announcement-composer.tsx"), "utf8");

  it("저장 묶음(id)은 작성 창이 열릴 때 한 번만 만든다 — 저장할 때마다 새 id 를 만들지 않는다", () => {
    expect(source).toMatch(/useState\(\(\) => createAnnouncementSaveSession\(item\?\.id \?\? crypto\.randomUUID\(\)\)\)/);
    expect(source).not.toMatch(/const announcementId = item\?\.id \?\? crypto\.randomUUID\(\)/);
  });

  it("새 공지 요청임을 서버에 알린다(isNew)", () => {
    expect(source).toMatch(/saveAnnouncementConsole\(\{\s*announcementId,\s*isNew,/);
  });
});
