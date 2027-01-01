import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Y4b — 「유라에게 묻기」 메뉴 줄: 손님 메시지 권한과 상관없이, 서버 한 장이 물을 수 있다고(chat) 할 때만. 문서 51b §12-1 · 16.
const peek = vi.hoisted(() => ({ value: null as { visible: boolean; chat: boolean } | null, seen: [] as [string, boolean, string][] }));
vi.mock("@/components/ai/yura-snapshot", () => ({
  // 셸은 한 장 전체가 아니라 불리언 하나만 본다 — 1분마다 새 한 장이 와도 값이 같으면 셸이 다시 그려지지 않게(Y4b 리뷰 4).
  useYuraSnapshotFlag: (owner: string, enabled: boolean, flag: "chat" | "visible") => {
    peek.seen.push([owner, enabled, flag]);
    return enabled && Boolean(peek.value?.[flag]);
  },
}));

import { useYuraChatEntry } from "@/components/ai/yura-chat-entry";
import { getDictionary } from "@/lib/i18n";
import { yuraChatDictionary } from "@/lib/yura-chat-i18n";

function probe() {
  let out: ReturnType<typeof useYuraChatEntry> | null = null;
  function Probe() {
    out = useYuraChatEntry("u1", "o1");
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return out as unknown as ReturnType<typeof useYuraChatEntry>;
}

describe("useYuraChatEntry", () => {
  it("서버 한 장이 chat 이라고 하면 보인다 — 유라가 안 보이는 스태프도", () => {
    peek.value = { visible: false, chat: true };
    expect(probe().visible).toBe(true);
    peek.value = { visible: true, chat: true };
    expect(probe().visible).toBe(true);
  });
  it("회사 AI 가 꺼져 있거나 한 장이 아직 없으면 안 보인다", () => {
    peek.value = { visible: false, chat: false };
    expect(probe().visible).toBe(false);
    peek.value = null;
    expect(probe().visible).toBe(false);
  });
  it("권한으로 거르지 않고 같은 사람 · 회사의 한 장을 본다", () => {
    peek.seen.length = 0;
    probe();
    expect(peek.seen).toEqual([["u1:o1", true, "chat"]]);
  });
});

describe("셸이 다시 그려지는 범위(Y4b 리뷰 4)", () => {
  const read = (rel: string) => readFileSync(path.resolve(rel), "utf8");
  it("메뉴 줄 훅 둘 다 한 장 전체를 구독하지 않는다 — 불리언만", () => {
    const snapshot = read("src/components/ai/yura-snapshot.ts");
    expect(snapshot).not.toContain("useYuraSnapshotPeek");
    for (const file of ["src/components/ai/yura-chat-entry.ts", "src/components/ai/yura-restore.ts"]) {
      expect(read(file)).toContain("useYuraSnapshotFlag(");
    }
  });
  it("채팅 저장소를 못 받아도 조용히 넘어간다(다음 누름에 다시 시도) · 메뉴 줄로 열었다고 알린다", () => {
    const src = read("src/components/ai/yura-chat-entry.ts");
    expect(src).toMatch(/import\("@\/components\/ai\/yura-chat\/yura-chat-store"\)[\s\S]*?\.catch\(/);
    expect(src).toContain('yuraChatStore.open(owner, "entry")');
  });
});

describe("닫은 뒤 초점(Y4b 리뷰 9)", () => {
  const read = (rel: string) => readFileSync(path.resolve(rel), "utf8");
  it("줄로 돌아오는 초점은 접힌 사이드바를 펼치지 않는다 — 조용한 초점 표시를 사이드바가 본다", () => {
    expect(read("src/components/ai/yura-chat-entry.ts")).toContain('setAttribute("data-quiet-focus"');
    expect(read("src/components/shell/use-admin-sidebar.ts")).toMatch(/:focus-visible"\) && !event\.target\.hasAttribute\("data-quiet-focus"\)/);
  });
  it("초점이 실제로 줄에 갔을 때만 참을 돌려준다", () => {
    expect(read("src/components/ai/yura-chat-entry.ts")).toContain("return document.activeElement === row;");
  });
  it("유라가 보이는 사람 · 안 보이는 사람 둘 다 같은 함수로 줄에 초점을 준다", () => {
    for (const file of ["src/components/ai/yura-float-layer.tsx", "src/components/ai/yura-chat/yura-chat-only.tsx"]) {
      expect(read(file)).toContain("focusYuraChatEntry()");
    }
  });
  it("유라 판의 「유라에게 묻기」 줄은 물을 수 있을 때만(운영자 지원 보기는 숨김)", () => {
    const src = read("src/components/ai/yura-float-layer.tsx");
    // 판을 떼어 낸 뒤(23a §7-29)에도 같다 — 웹 셸은 판에 넘길 값 묶음에서, 직원 앱의 동반 화면은 판에 바로 넘길 때 같은 판정으로 고른다.
    expect(src).toMatch(/onAsk:\s*yuraChatEntryVisible\(snapshot\)\s*\?[\s\S]{0,200}?:\s*undefined/);
    expect(read("src/components/ai/yura-float-companion.tsx")).toMatch(/onAsk=\{\s*yuraChatEntryVisible\(snapshot\)\s*\?[\s\S]{0,200}?:\s*undefined\s*\}/);
    // 판은 하나(`YuraFloatPanelSheet`)이고, 받은 값이 없으면 줄을 그리지 않는다. 다른 곳에서 줄을 켜는 길이 없다.
    expect(src.match(/onAsk=\{/g) ?? []).toEqual([]);
    expect((read("src/components/ai/yura-float-companion.tsx").match(/onAsk=\{/g) ?? []).length).toBe(1);
    expect(src).toMatch(/\{onAsk \? \(/);
  });
});

describe("문구", () => {
  it("메뉴 줄 이름은 세 언어 모두 채팅 안의 이름(「유라에게 묻기」)과 같다 — 셸 묶음에 채팅 사전을 싣지 않으려고 따로 둔 값", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const label = getDictionary(locale).guestMessages.assist.yura.float.askYura;
      expect(label).toBe(yuraChatDictionary[locale].entry);
      expect(label.length).toBeGreaterThan(0);
    }
  });
});

describe("셸 연결", () => {
  const read = (rel: string) => readFileSync(path.resolve(rel), "utf8");

  it("모바일 셸 — 서랍 · 태블릿 사이드바가 쓰는 같은 줄 목록에 「유라에게 묻기」가 들어간다(사전 문구 · 누르면 채팅 열기)", () => {
    const src = read("src/components/shell/mobile-shell.tsx");
    const items = src.slice(src.indexOf("const yuraActionItems"), src.indexOf("];", src.indexOf("const yuraActionItems")));
    expect(items).toContain('id: "yura-chat"');
    expect(items).toContain("label: dictionary.guestMessages.assist.yura.float.askYura");
    expect(items).toContain("onSelect: yuraChat.open");
    expect(src).toContain("useYuraChatEntry(");
  });

  it("대시보드 줄 — 접힌 레일에서도 이름이 있게 aria-label, title 없음, 닫은 뒤 초점이 돌아올 표시", () => {
    const src = read("src/components/shell/admin-shell.tsx");
    const fn = src.slice(src.indexOf("function AdminYuraChatEntry"));
    const button = fn.slice(fn.indexOf("<button"), fn.indexOf(">", fn.indexOf("<button")));
    expect(button).toContain("aria-label={label}");
    expect(button).toContain("onClick={open}");
    expect(button).toContain("data-yura-chat-entry");
    expect(button).not.toContain("title=");
    expect(fn).toContain("useYuraChatEntry(");
  });

  it("진입(YuraFloat) — 권한이 없는 사람도 서버 한 장을 묻고, 유라가 안 보여도 물을 수 있으면 채팅만 붙인다", () => {
    const src = read("src/components/ai/yura-float.tsx");
    expect(src).toContain("useYuraSnapshot(owner, top)");
    expect(src).not.toContain("if (!canView) endYuraChat()");
    expect(src).toMatch(/snapshot\.chat \? <YuraChatOnly/);
  });

  it("채팅만 붙이는 조각 — 떠 있는 유라 없이 같은 겉(YuraChatHost)을 연다", () => {
    const src = read("src/components/ai/yura-chat/yura-chat-only.tsx");
    expect(src).toContain("selectYuraOpenFor(owner)");
    expect(src).toContain("<YuraChatHost");
    // 조회 실패는 채팅이 열려 있든 아니든 한 장을 덮지 않는다(settleYuraSnapshotRead) — 따로 붙들지 않는다.
    expect(src).not.toContain("holdYuraSnapshot");
  });
});
