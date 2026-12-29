import { act, StrictMode, useEffect, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inboxListKey, inboxSearchSlotKey } from "@/lib/guest-messages/inbox-search";

/**
 * 손님 메시지 검색 — 대화를 열었다가 뒤로 와도 검색어 · 결과가 그대로다(47 §5-10).
 *
 * 왜 사라졌나: 검색어는 주소 `q` 에 `history.replaceState` 로만 쓴다(서버 렌더 없이). 그래서 Next 라우터가 들고 있는 목록 화면
 * 저장본은 **검색어 없이 그린 것** 그대로다. 뒤로 오면 라우터가 그 저장본으로 목록을 새로 마운트하고(`initialQuery=""`), 훅이
 * 그 값만 믿어 주소에는 `q` 가 있는데 화면만 비었다. 반대로 주소에 `q` 를 달고 들어와 지운 뒤 다녀오면 지운 말이 되살아났다.
 *
 * 이 시험은 그 상황을 그대로 만든다 — 주소(`location`)와 서버가 준 값(`initialQuery`)이 서로 다른 채로 다시 마운트.
 * `guest-messages-search-tabs.test.tsx` 와 같은 방식(실제 React + 흉내 낸 DOM 몇 개).
 */

const server = vi.hoisted(() => ({
  calls: [] as { query: string; resolve: (value: unknown) => void }[],
}));

vi.mock("@/actions/guest-messages", () => ({
  searchGuestConversations: (input: { query: string }) =>
    new Promise((resolve) => {
      server.calls.push({ query: input.query, resolve });
    }),
  getGuestConversationRows: () => new Promise(() => {}),
}));

const noop = () => {};
/** 누르는 순간(capture) 등록된 듣는 함수 — 「대화를 누름」을 흉내 낼 때 부른다. */
const clickListeners = new Set<() => void>();
const fakeDocument = {
  nodeType: 9,
  activeElement: null,
  visibilityState: "visible",
  body: {},
  addEventListener: (type: string, listener: () => void) => {
    if (type === "click") clickListeners.add(listener);
  },
  removeEventListener: (type: string, listener: () => void) => {
    if (type === "click") clickListeners.delete(listener);
  },
};
const ORIGIN = "http://local";
const fakeLocation = { href: `${ORIGIN}/mobile/messages`, pathname: "/mobile/messages", search: "" };
/** 주소를 옮긴다 — 라우터 이동(대화 열기 · 뒤로)이나 훅의 `replaceState` 가 하는 일. */
function goTo(path: string) {
  const url = new URL(path, ORIGIN);
  fakeLocation.href = url.href;
  fakeLocation.pathname = url.pathname;
  fakeLocation.search = url.search;
}
const replaced: string[] = [];
vi.stubGlobal("document", fakeDocument);
vi.stubGlobal("window", {
  document: fakeDocument,
  location: fakeLocation,
  history: {
    replaceState: (_state: unknown, _unused: string, url: string) => {
      replaced.push(url);
      goTo(url);
    },
  },
  HTMLIFrameElement: class {},
  addEventListener: noop,
  removeEventListener: noop,
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Search = ReturnType<typeof import("@/components/guest-messages/use-inbox-search").useInboxSearch>;
let createRoot: typeof import("react-dom/client").createRoot;
let Provider: typeof import("@/components/guest-messages/inbox-search-provider").InboxSearchProvider;
let useSearch: typeof import("@/components/guest-messages/inbox-search-provider").useInboxSearchContext;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ InboxSearchProvider: Provider, useInboxSearchContext: useSearch } = await import(
    "@/components/guest-messages/inbox-search-provider"
  ));
});

const seen: { current: Search | null } = { current: null };
function List() {
  const search = useSearch();
  useEffect(() => {
    seen.current = search;
  });
  return null;
}

const filter = { building: null, channel: "all" as const };
const answerOf = (query: string, ...ids: string[]) => ({
  ok: true,
  query,
  results: ids.map((id) => ({ row: { id }, match: { hits: ["name"], snippet: null } })),
  truncated: false,
  bodyRecentOnly: false,
});
const ids = () => (seen.current?.answer?.status === "ready" ? seen.current.answer.results.map((r) => r.row.id) : null);

/** 누가 · 어느 회사 · 어느 목록 화면인가 — 기본은 같은 사람이 모바일 목록을 보는 것. */
type Who = { organizationId?: string; userId?: string; listPath?: string; strict?: boolean };

/** 목록 화면을 마운트한다. `serverQuery` = 서버가 그 화면을 그릴 때 본 `q`(라우터 저장본에 박힌 값). */
function mountList(serverQuery: string, who: Who = {}) {
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
  const root = createRoot(container as unknown as Element);
  const tree: ReactNode = (
    <Provider
      key={inboxSearchSlotKey(filter)}
      {...filter}
      initialQuery={serverQuery}
      listPath={who.listPath ?? "/mobile/messages"}
      organizationId={who.organizationId ?? "org-1"}
      userId={who.userId ?? "user-1"}
    >
      <List key={inboxListKey("needs_reply")} />
    </Provider>
  );
  act(() => root.render(who.strict ? <StrictMode>{tree}</StrictMode> : tree));
  return { unmount: () => act(() => root.unmount()) };
}

/** 대화 줄을 누른다 — 누르는 순간의 듣는 함수가 먼저 돌고, 그 뒤 라우터가 주소를 대화 화면으로 옮기고 목록이 사라진다. */
function openConversation(list: { unmount: () => void }) {
  act(() => {
    for (const listener of [...clickListeners]) listener();
  });
  const listUrl = `${fakeLocation.pathname}${fakeLocation.search}`;
  goTo("/mobile/messages/c1");
  list.unmount();
  return listUrl;
}

async function answer(index: number, value: unknown) {
  await act(async () => {
    server.calls[index].resolve(value);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  server.calls.length = 0;
  replaced.length = 0;
  clickListeners.clear();
  seen.current = null;
  goTo("/mobile/messages");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("대화를 열었다가 뒤로 — 검색어 · 결과", () => {
  it("검색한 뒤 다녀오면 검색어가 그대로고, 전체 검색은 한 번만 다시 한다", async () => {
    const first = mountList("");
    act(() => seen.current?.change("Smith"));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(server.calls.map((c) => c.query)).toEqual(["Smith"]);
    await answer(0, answerOf("Smith", "c1"));
    expect(fakeLocation.search).toBe("?q=Smith");

    const listUrl = openConversation(first);
    expect(listUrl).toBe("/mobile/messages?q=Smith");

    // 뒤로 — 주소는 q 가 있는 목록, 라우터 저장본은 검색어 없이 그린 것(initialQuery="").
    goTo(listUrl);
    const back = mountList("");
    expect(seen.current?.input).toBe("Smith");
    expect(seen.current?.active).toBe(true);
    expect(server.calls.map((c) => c.query)).toEqual(["Smith", "Smith"]);
    await answer(1, answerOf("Smith", "c1"));
    expect(ids()).toEqual(["c1"]);
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(server.calls.length).toBe(2);
    back.unmount();
  });

  it("빠르게 치고 300ms 안에 대화를 눌러도 마지막 글자까지 남는다", async () => {
    const first = mountList("");
    act(() => seen.current?.change("Smi"));
    act(() => seen.current?.change("Smith"));
    // 아직 입력이 멈추지 않았다 — 서버에 묻지도, 주소에 쓰지도 않은 상태.
    expect(server.calls.length).toBe(0);
    expect(fakeLocation.search).toBe("");

    const listUrl = openConversation(first);
    expect(listUrl).toBe("/mobile/messages?q=Smith");
    // 떠난 뒤 사라지며 대화 화면 주소를 건드리지 않는다.
    expect(fakeLocation.pathname).toBe("/mobile/messages/c1");
    expect(fakeLocation.search).toBe("");

    goTo(listUrl);
    const back = mountList("");
    expect(seen.current?.input).toBe("Smith");
    expect(server.calls.map((c) => c.query)).toEqual(["Smith"]);
    back.unmount();
  });

  it("검색어를 지운 뒤 다녀오면 지운 그대로 — 서버가 예전에 본 q 가 되살아나지 않는다", async () => {
    // 주소에 q 를 달고 들어왔다(새로 고침 · 주소 직접 열기) — 라우터 저장본에는 initialQuery="Smith" 가 박혀 있다.
    goTo("/mobile/messages?q=Smith");
    const first = mountList("Smith");
    expect(seen.current?.input).toBe("Smith");
    expect(server.calls.map((c) => c.query)).toEqual(["Smith"]);
    await answer(0, answerOf("Smith", "c1"));

    act(() => seen.current?.clear());
    expect(fakeLocation.search).toBe("");

    const listUrl = openConversation(first);
    expect(listUrl).toBe("/mobile/messages");

    goTo(listUrl);
    const back = mountList("Smith");
    expect(seen.current?.input).toBe("");
    expect(seen.current?.active).toBe(false);
    expect(server.calls.length).toBe(1);
    back.unmount();
  });

  it("건물 · 채널 필터가 붙은 주소에서도 q 만 읽는다", () => {
    goTo("/mobile/messages?status=done&building=b1&channel=airbnb&q=Lee%20Jiho");
    const back = mountList("");
    expect(seen.current?.input).toBe("Lee Jiho");
    expect(server.calls.map((c) => c.query)).toEqual(["Lee Jiho"]);
    back.unmount();
  });
});

describe("새로 고침 · 주소 직접 열기 — 지금 동작 그대로", () => {
  it("주소와 서버 값이 같으면 그 검색어로 한 번 찾는다", () => {
    goTo("/mobile/messages?q=Smith");
    const view = mountList("Smith");
    expect(seen.current?.input).toBe("Smith");
    expect(server.calls.map((c) => c.query)).toEqual(["Smith"]);
    expect(fakeLocation.search).toBe("?q=Smith");
    view.unmount();
  });

  it("검색어가 없으면 찾지 않는다", () => {
    const view = mountList("");
    expect(seen.current?.input).toBe("");
    expect(seen.current?.active).toBe(false);
    expect(server.calls.length).toBe(0);
    view.unmount();
  });
});

describe("대화를 열었다가 뒤로 — 결과를 바로 다시 그린다(스크롤 자리)", () => {
  async function searchAndOpen(query: string, ...rowIds: string[]) {
    const list = mountList("");
    act(() => seen.current?.change(query));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await answer(server.calls.length - 1, answerOf(query, ...rowIds));
    return openConversation(list);
  }

  it("뒤로 온 첫 그리기부터 떠날 때의 결과가 있다 — 답을 기다리지 않는다(셸이 스크롤 자리를 되돌릴 수 있게)", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1", "c2", "c3");
    const before = server.calls.length;
    goTo(listUrl);
    mountList("");
    // 새 검색의 답이 아직 오지 않았다.
    expect(server.calls.length).toBe(before + 1);
    expect(ids()).toEqual(["c1", "c2", "c3"]);
    // 답이 오면 서버 순서 · 내용으로 바뀐다(전체 검색은 그 한 번).
    await answer(before, answerOf("Tanaka", "c2", "c1"));
    expect(ids()).toEqual(["c2", "c1"]);
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(server.calls.length).toBe(before + 1);
  });

  it("들고 있던 결과는 같은 화면 · 같은 검색어일 때만 쓴다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1");
    // 다른 검색어로 직접 연 주소.
    goTo("/mobile/messages?q=Suzuki");
    const other = mountList("Suzuki");
    expect(ids()).toBeNull();
    other.unmount();
    // 한 번 지나간 뒤에는 원래 주소로 와도 남아 있지 않다(한 번만 쓴다).
    goTo(listUrl);
    mountList("");
    expect(ids()).toBeNull();
  });

  it("오래 지난 결과(5분 넘게)는 쓰지 않는다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1");
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    goTo(listUrl);
    mountList("");
    expect(ids()).toBeNull();
    expect(seen.current?.input).toBe("Tanaka");
  });

  it("회사가 다르면 들고 있던 결과를 쓰지 않는다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1");
    goTo(listUrl);
    mountList("", { organizationId: "org-2" });
    expect(ids()).toBeNull();
    expect(seen.current?.input).toBe("Tanaka");
  });

  it("사용자가 다르면(로그아웃 뒤 다른 계정) 들고 있던 결과를 쓰지 않는다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1");
    goTo(listUrl);
    mountList("", { userId: "user-2" });
    expect(ids()).toBeNull();
  });

  it("돌아와서 새 답이 오기 전에 다시 떠나도 5분 한도가 늘어나지 않는다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1");
    // 4분 뒤 돌아왔다가, 새 답이 오기 전에 다시 대화를 연다.
    vi.setSystemTime(Date.now() + 4 * 60_000);
    goTo(listUrl);
    const back = mountList("");
    expect(ids()).toEqual(["c1"]);
    openConversation(back);
    // 처음 들어 둔 때부터 6분 — 다시 떠난 때부터는 2분.
    vi.setSystemTime(Date.now() + 2 * 60_000);
    goTo(listUrl);
    mountList("");
    expect(ids()).toBeNull();
  });

  it("돌아와서 새 답을 받은 뒤 떠나면 그 답을 받은 때부터 다시 5분이다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1");
    vi.setSystemTime(Date.now() + 4 * 60_000);
    goTo(listUrl);
    const back = mountList("");
    await answer(server.calls.length - 1, answerOf("Tanaka", "c1", "c2"));
    openConversation(back);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    goTo(listUrl);
    mountList("");
    expect(ids()).toEqual(["c1", "c2"]);
  });

  it("StrictMode(개발 때 두 번 마운트)에서도 뒤로 온 첫 그리기에 검색어 · 결과가 있고 새 답으로 바뀐다", async () => {
    const listUrl = await searchAndOpen("Tanaka", "c1", "c2");
    goTo(listUrl);
    const back = mountList("", { strict: true });
    expect(seen.current?.input).toBe("Tanaka");
    expect(ids()).toEqual(["c1", "c2"]);
    await answer(server.calls.length - 1, answerOf("Tanaka", "c2"));
    expect(ids()).toEqual(["c2"]);
    back.unmount();
  });
});

describe("다른 화면에서 넘어올 때 — 그리는 순간의 주소는 아직 이전 화면 것", () => {
  it("주소가 다른 화면이면 주소의 q 를 믿지 않고 서버가 준 값을 쓴다(입력 칸 · 첫 검색 모두)", () => {
    // PC: /admin/recruit?q=kim 에서 사이드바로 메시지를 누름 — Next 는 주소를 마운트 **뒤에** 바꾼다.
    goTo("/admin/recruit?q=kim");
    const view = mountList("", { listPath: "/admin/messages" });
    goTo("/admin/messages");
    expect(seen.current?.input).toBe("");
    expect(seen.current?.active).toBe(false);
    expect(server.calls.length).toBe(0);
    view.unmount();
  });

  it("다른 화면에서 q 가 달린 목록 주소로 넘어오면 서버가 준 검색어로 한 번 찾는다", () => {
    goTo("/admin/recruit?q=kim");
    const view = mountList("Smith", { listPath: "/admin/messages" });
    goTo("/admin/messages?q=Smith");
    expect(seen.current?.input).toBe("Smith");
    expect(server.calls.map((c) => c.query)).toEqual(["Smith"]);
    view.unmount();
  });

  it("입력 칸과 첫 검색은 같은 값이다 — 그린 뒤 주소가 바뀌어도 그릴 때 정한 값으로 찾는다", async () => {
    // 대화 화면(다른 경로)에서 앞으로 이동 — 그릴 때 주소에는 q 가 없고, 마운트 직후 다른 q 가 달린 주소가 된다고 해도.
    goTo("/mobile/messages/c1");
    const view = mountList("Smith");
    goTo("/mobile/messages?q=Other");
    expect(seen.current?.input).toBe("Smith");
    expect(server.calls.map((c) => c.query)).toEqual(["Smith"]);
    view.unmount();
  });
});
