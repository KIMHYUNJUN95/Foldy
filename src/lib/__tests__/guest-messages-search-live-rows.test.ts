import { describe, expect, it } from "vitest";
import { reduceSearchAnswer, initialSearchAnswerState, type SearchAnswerState } from "@/lib/guest-messages/inbox-search";
import { createSearchRunner, SEARCH_INSERT_GAP_MS } from "@/lib/guest-messages/search-runner";

/**
 * 검색 중 실시간 · 내 동작(2026-12-29, 운영 8초 제한 57014 — 검색 RPC 가 2시간에 1,440번).
 * 신호 · 내 동작 뒤에는 결과 안의 바뀐 대화만 줄로 다시 읽고, 검색 전체는 검색어 · 필터 변경 · 제출 · 따라잡기 ·
 * 드문 끼워 넣기(60초 간격 · 보일 때만)에서만 다시 돈다. docs/product/47-guest-messaging.md §5-10 「실시간」
 */

function fakeTimers() {
  let clock = 0;
  let nextId = 1;
  const queue = new Map<number, { at: number; run: () => void }>();
  return {
    timers: {
      setTimeout: (run: () => void, ms: number) => {
        const id = nextId++;
        queue.set(id, { at: clock + ms, run });
        return id;
      },
      clearTimeout: (handle: unknown) => {
        queue.delete(handle as number);
      },
      now: () => clock,
    },
    advance(ms: number) {
      const end = clock + ms;
      for (;;) {
        const due = [...queue.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        queue.delete(due[0]);
        clock = due[1].at;
        due[1].run();
      }
      clock = end;
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
};

function setup(options: { held?: string[]; visible?: boolean } = {}) {
  const clock = fakeTimers();
  let held = options.held ?? [];
  let visible = options.visible ?? true;
  const full: Array<{ query: string; resolve: (v: string) => void }> = [];
  const rows: Array<{ ids: string[]; resolve: (v: string) => void; reject: (e: unknown) => void }> = [];
  const results: Array<{ query: string; result: string | null; mode: string; seq: number }> = [];
  const rowResults: Array<{ query: string; result: string | null; seq: number; ids: string[] }> = [];
  const runner = createSearchRunner<string, string>({
    fetch: (query) => new Promise((resolve) => full.push({ query, resolve })),
    isOk: (result) => result !== "fail",
    rowsOk: (result) => result !== "fail",
    onResult: (query, result, info) => results.push({ query, result, ...info }),
    fetchRows: (ids) => new Promise((resolve, reject) => rows.push({ ids: [...ids], resolve, reject })),
    onRows: (query, result, info) => rowResults.push({ query, result, ...info }),
    heldIds: () => held,
    isVisible: () => visible,
    timers: clock.timers,
  });
  return {
    clock,
    runner,
    full,
    rows,
    results,
    rowResults,
    setHeld: (ids: string[]) => (held = ids),
    setVisible: (value: boolean) => (visible = value),
    answerFull: async (i: number) => {
      full[i].resolve(`full:${full[i].query}`);
      await flush();
    },
    failFull: async (i: number) => {
      full[i].resolve("fail");
      await flush();
    },
    failRows: async (i: number, how: "answer" | "throw") => {
      if (how === "answer") rows[i].resolve("fail");
      else rows[i].reject(new Error("network"));
      await flush();
    },
    answerRows: async (i: number) => {
      rows[i].resolve(`rows:${rows[i].ids.join(",")}`);
      await flush();
    },
  };
}

async function ready(s: ReturnType<typeof setup>, query = "kim") {
  s.runner.submit(query);
  await s.answerFull(s.full.length - 1);
}

describe("러너 — 신호 · 내 동작 뒤엔 바뀐 줄만", () => {
  it("결과 안 대화가 바뀌면 줄 다시 읽기만 — 검색 RPC 는 다시 안 부른다", async () => {
    const s = setup({ held: ["c1", "c2", "c3"] });
    await ready(s);
    s.runner.changed(["c2", "zz"]);
    expect(s.full).toHaveLength(1);
    expect(s.rows.map((r) => r.ids)).toEqual([["c2"]]);
    await s.answerRows(0);
    expect(s.rowResults).toEqual([{ query: "kim", result: "rows:c2", seq: expect.any(Number), ids: ["c2"] }]);
    s.clock.advance(10_000);
    expect(s.full).toHaveLength(1);
  });

  it("내 동작(처리 끝 등)도 같은 길 — 여러 번 눌러도 검색 RPC 0번", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    for (let i = 0; i < 5; i += 1) s.runner.changed(["c1"]);
    expect(s.full).toHaveLength(1);
    // 한 번에 하나 — 묻는 동안 온 것은 끝난 뒤 한 번으로 모은다.
    expect(s.rows).toHaveLength(1);
    await s.answerRows(0);
    expect(s.rows).toHaveLength(2);
    await s.answerRows(1);
    expect(s.rows).toHaveLength(2);
    expect(s.full).toHaveLength(1);
  });

  it("결과 밖 대화만 바뀌면 줄 읽기도 없다(끼워 넣기 후보로만 남김)", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["zz"]);
    expect(s.rows).toHaveLength(0);
    expect(s.full).toHaveLength(1);
  });

  it("입력 중(300ms 대기)이거나 검색어가 없으면 아무것도 안 한다", async () => {
    const s = setup({ held: ["c1"] });
    s.runner.changed(["c1"]);
    expect(s.rows).toHaveLength(0);
    await ready(s);
    s.runner.type("kimu");
    s.runner.changed(["c1"]);
    expect(s.rows).toHaveLength(0);
  });

  it("50개가 넘으면 50개씩 나눠 읽는다(서버 상한)", async () => {
    const many = Array.from({ length: 60 }, (_, i) => `c${i}`);
    const s = setup({ held: many });
    await ready(s);
    s.runner.changed(many);
    expect(s.rows[0].ids).toHaveLength(50);
    await s.answerRows(0);
    expect(s.rows[1].ids).toHaveLength(10);
  });
});

describe("러너 — 검색 전체는 검색어 · 제출 · 따라잡기 · 드문 끼워 넣기만", () => {
  it("검색어가 바뀌면(입력 300ms 뒤) · 제출하면 전체 검색(갈아 끼우기)", async () => {
    const s = setup();
    s.runner.type("kim");
    s.clock.advance(300);
    expect(s.full.map((c) => c.query)).toEqual(["kim"]);
    await s.answerFull(0);
    s.runner.submit("kim");
    expect(s.full.map((c) => c.query)).toEqual(["kim", "kim"]);
    await s.answerFull(1);
    expect(s.results.map((r) => r.mode)).toEqual(["replace", "replace"]);
  });

  it("새로 들어맞을 수 있는 대화(결과 밖 신호)는 앞 전체 검색에서 60초가 지나야 한 번 — 합치기", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["zz"]);
    s.clock.advance(SEARCH_INSERT_GAP_MS - 1);
    s.runner.changed(["yy"]);
    expect(s.full).toHaveLength(1);
    s.clock.advance(1);
    expect(s.full).toHaveLength(2);
    await s.answerFull(1);
    expect(s.results[1].mode).toBe("merge");
    // 그 뒤 신호가 없으면 다시 돌지 않는다.
    s.clock.advance(SEARCH_INSERT_GAP_MS * 3);
    expect(s.full).toHaveLength(2);
  });

  it("숨은 동안엔 끼워 넣지 않고, 보이면 그때 한 번", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.setVisible(false);
    s.runner.changed(["zz"]);
    s.clock.advance(SEARCH_INSERT_GAP_MS * 2);
    expect(s.full).toHaveLength(1);
    s.setVisible(true);
    s.runner.onVisible();
    expect(s.full).toHaveLength(2);
  });

  it("타이머가 울릴 때 숨어 있으면 건너뛰고, 다시 보일 때 돈다", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["zz"]);
    s.setVisible(false);
    s.clock.advance(SEARCH_INSERT_GAP_MS);
    expect(s.full).toHaveLength(1);
    s.setVisible(true);
    s.runner.onVisible();
    expect(s.full).toHaveLength(2);
  });

  it("따라잡기(오래 숨음 · 다시 붙음 · 홍수)는 합치기 전체 검색 — 간격이 지났으면 바로, 아니면 간격 끝에", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.clock.advance(SEARCH_INSERT_GAP_MS + 5_000); // 오래 숨었다가 돌아옴
    s.runner.catchUp();
    expect(s.full).toHaveLength(2);
    await s.answerFull(1);
    expect(s.results[1].mode).toBe("merge");
    s.runner.catchUp(); // 곧바로 또(다시 붙음) — 60초를 기다린다
    expect(s.full).toHaveLength(2);
    s.clock.advance(SEARCH_INSERT_GAP_MS);
    expect(s.full).toHaveLength(3);
  });

  it("제출로 새로 찾으면 기다리던 끼워 넣기는 버린다(새 결과가 이미 다 담음)", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["zz"]);
    s.clock.advance(30_000);
    s.runner.submit("kim");
    await s.answerFull(1);
    s.clock.advance(SEARCH_INSERT_GAP_MS * 2);
    expect(s.full).toHaveLength(2);
  });

  it("검색어를 지우면 기다리던 줄 읽기 · 끼워 넣기는 모두 멈춘다", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["c1", "zz"]);
    s.runner.type(null);
    await s.answerRows(0);
    expect(s.rowResults).toEqual([]);
    s.clock.advance(SEARCH_INSERT_GAP_MS * 2);
    expect(s.full).toHaveLength(1);
  });

  it("전체 검색 도중 바뀐 대화는 그 답을 그린 뒤 새 결과 기준으로 줄 다시 읽기", async () => {
    const s = setup({ held: [] });
    s.runner.submit("kim");
    s.runner.changed(["c1", "c9"]);
    expect(s.rows).toHaveLength(0);
    s.setHeld(["c1", "c2"]); // 답이 그려진 뒤 손에 든 결과
    await s.answerFull(0);
    expect(s.rows.map((r) => r.ids)).toEqual([["c1"]]);
  });
});

describe("러너 — 늦은 답", () => {
  it("줄 읽기 답이 검색어가 바뀐 뒤 오면 버린다", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["c1"]);
    s.runner.submit("kimura");
    await s.answerRows(0);
    expect(s.rowResults).toEqual([]);
  });

  it("요청마다 번호가 커진다 — 나중에 시작한 것이 더 큰 번호", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["c1"]);
    s.runner.submit("kim");
    await s.answerFull(1);
    await s.answerRows(0);
    expect(s.rowResults[0].seq).toBeLessThan(s.results[1].seq);
  });
});

// ── 결과 상태(번호 · 자리 유지) ────────────────────────────────────────────────

type Item = { row: { id: string; state: string }; match: { hits: string[]; snippet: null } };
const item = (id: string, state = "awaiting", hits = ["name"]): Item => ({ row: { id, state }, match: { hits, snippet: null } });
const payload = (...items: Item[]) => ({ results: items, truncated: false, bodyRecentOnly: false });
const idsOf = (state: SearchAnswerState<Item>) => (state.answer?.status === "ready" ? state.answer.results.map((r) => r.row.id) : null);
const rowOf = (state: SearchAnswerState<Item>, id: string) =>
  state.answer?.status === "ready" ? state.answer.results.find((r) => r.row.id === id)?.row : undefined;

function base() {
  return reduceSearchAnswer(initialSearchAnswerState<Item>(), {
    type: "result",
    query: "kim",
    seq: 1,
    mode: "replace",
    result: payload(item("c1"), item("c2"), item("c3")),
  });
}

describe("러너 — 실패", () => {
  it("검색 실패 뒤에는 신호 · 따라잡기 · 60초 경과가 와도 RPC 0번 · 줄 읽기 0번, 제출하면 1번", async () => {
    const s = setup({ held: [] });
    s.runner.submit("kim");
    await s.failFull(0);
    s.runner.changed(["c1", "zz"]);
    s.runner.catchUp();
    s.clock.advance(SEARCH_INSERT_GAP_MS * 3);
    s.runner.onVisible();
    s.runner.catchUp();
    await flush();
    expect(s.full).toHaveLength(1);
    expect(s.rows).toHaveLength(0);
    s.runner.submit("kim");
    expect(s.full).toHaveLength(2);
    expect(s.full[1].query).toBe("kim");
  });

  it("검색 실패 뒤 검색어를 바꾸면 다시 찾고, 성공하면 끼워 넣기도 다시 돈다", async () => {
    const s = setup({ held: ["c1"] });
    s.runner.submit("kim");
    await s.failFull(0);
    s.runner.type("kimu");
    s.clock.advance(300);
    expect(s.full.map((f) => f.query)).toEqual(["kim", "kimu"]);
    await s.answerFull(1);
    s.runner.changed(["zz"]);
    s.clock.advance(SEARCH_INSERT_GAP_MS);
    expect(s.full).toHaveLength(3);
  });

  it("검색 실패로 끝나면 그 사이 기다리던 합치기도 보내지 않는다", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.clock.advance(SEARCH_INSERT_GAP_MS);
    s.runner.submit("kim");
    s.runner.catchUp(); // 묻는 중이라 dirty 만 — 아래 실패 뒤 저절로 돌면 안 된다
    await s.failFull(1);
    s.clock.advance(SEARCH_INSERT_GAP_MS * 2);
    expect(s.full).toHaveLength(2);
  });

  it("합치기 검색이 실패해도 실패 상태가 아니다(보이던 결과 유지) — 줄 읽기는 계속", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.catchUp();
    s.clock.advance(SEARCH_INSERT_GAP_MS);
    expect(s.full).toHaveLength(2);
    await s.failFull(1);
    s.runner.changed(["c1"]);
    expect(s.rows).toHaveLength(1);
  });

  for (const how of ["answer", "throw"] as const) {
    it(`줄 다시 읽기가 실패하면(${how === "answer" ? "실패 답" : "던짐"}) 다음 60초 합치기에서 바로잡는다`, async () => {
      const s = setup({ held: ["c1"] });
      await ready(s);
      s.runner.changed(["c1"]);
      await s.failRows(0, how);
      expect(s.full).toHaveLength(1);
      s.clock.advance(SEARCH_INSERT_GAP_MS - 1);
      expect(s.full).toHaveLength(1);
      s.clock.advance(1);
      expect(s.full).toHaveLength(2);
      expect(s.results).toHaveLength(1);
      await s.answerFull(1);
      expect(s.results[1].mode).toBe("merge");
    });
  }

  it("줄 다시 읽기가 성공하면 합치기를 부르지 않는다", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["c1"]);
    await s.answerRows(0);
    s.clock.advance(SEARCH_INSERT_GAP_MS * 2);
    expect(s.full).toHaveLength(1);
  });

  it("줄 읽기를 기다리는 중에 사라지면(dispose) 답이 와도 onRows 를 부르지 않는다", async () => {
    const s = setup({ held: ["c1"] });
    await ready(s);
    s.runner.changed(["c1"]);
    s.runner.dispose();
    await s.answerRows(0);
    expect(s.rowResults).toHaveLength(0);
    s.clock.advance(SEARCH_INSERT_GAP_MS * 2);
    expect(s.full).toHaveLength(1);
  });

  it("검색어를 바꾸면 앞 검색어로 모아 둔 변화(전체 검색 도중 온 신호)는 버린다", async () => {
    const s = setup({ held: ["c1"] });
    s.runner.submit("kim");
    s.runner.changed(["c1"]); // 묻는 중 → 그 답 뒤로
    s.runner.type("lee");
    await s.answerFull(0); // 지난 검색어 답 — 버림
    s.clock.advance(300);
    await s.answerFull(1);
    expect(s.rows).toHaveLength(0);
  });
});

describe("결과 상태 — 줄 고치기 · 자리 유지 · 늦은 답", () => {
  it("완료 처리한 대화는 결과에서 사라지지 않고 그 자리에서 상태만 바뀐다", () => {
    const next = reduceSearchAnswer(base(), {
      type: "rows",
      query: "kim",
      seq: 2,
      result: { updates: [{ row: { id: "c2", state: "done" }, matches: false }], missing: [] },
    });
    expect(idsOf(next)).toEqual(["c1", "c2", "c3"]);
    expect(rowOf(next, "c2")?.state).toBe("done");
  });

  it("고친 줄은 자리를 지킨다 — 새 메시지로 최신이 돼도 맨 위로 튀지 않는다", () => {
    const next = reduceSearchAnswer(base(), {
      type: "rows",
      query: "kim",
      seq: 2,
      result: { updates: [{ row: { id: "c3", state: "awaiting" }, matches: true }], missing: [] },
    });
    expect(idsOf(next)).toEqual(["c1", "c2", "c3"]);
  });

  it("지워진 대화(missing)만 뺀다", () => {
    const next = reduceSearchAnswer(base(), { type: "rows", query: "kim", seq: 2, result: { updates: [], missing: ["c1"] } });
    expect(idsOf(next)).toEqual(["c2", "c3"]);
  });

  it("늦게 온 줄 읽기(번호가 작음)는 더 새 답을 덮지 않는다", () => {
    const newer = reduceSearchAnswer(base(), {
      type: "rows",
      query: "kim",
      seq: 5,
      result: { updates: [{ row: { id: "c2", state: "done" }, matches: false }], missing: [] },
    });
    const late = reduceSearchAnswer(newer, {
      type: "rows",
      query: "kim",
      seq: 3,
      result: { updates: [{ row: { id: "c2", state: "awaiting" }, matches: true }], missing: [] },
    });
    expect(rowOf(late, "c2")?.state).toBe("done");
  });

  it("줄 읽기보다 먼저 시작한 전체 검색 답이 늦게 와도 그 줄은 줄 읽기 값을 지킨다", () => {
    const rows = reduceSearchAnswer(base(), {
      type: "rows",
      query: "kim",
      seq: 4,
      result: { updates: [{ row: { id: "c2", state: "done" }, matches: false }], missing: [] },
    });
    const merged = reduceSearchAnswer(rows, { type: "result", query: "kim", seq: 3, mode: "merge", result: payload(item("c1"), item("c2"), item("c3")) });
    expect(rowOf(merged, "c2")?.state).toBe("done");
  });

  it("다른 검색어의 줄 읽기 답은 버린다", () => {
    const state = base();
    const next = reduceSearchAnswer(state, {
      type: "rows",
      query: "kimura",
      seq: 9,
      result: { updates: [{ row: { id: "c2", state: "done" }, matches: false }], missing: [] },
    });
    expect(next).toBe(state);
  });

  it("합치기 — 새로 맞은 대화는 맨 위에 끼우고, 있던 줄 순서는 그대로 · 빠진 줄도 남긴다", () => {
    const merged = reduceSearchAnswer(base(), {
      type: "result",
      query: "kim",
      seq: 6,
      mode: "merge",
      result: payload(item("c3", "done"), item("n1"), item("c1")),
    });
    expect(idsOf(merged)).toEqual(["n1", "c1", "c2", "c3"]);
    expect(rowOf(merged, "c3")?.state).toBe("done");
  });

  it("합치기 실패는 보이던 결과를 지킨다(실패 화면으로 바꾸지 않음)", () => {
    const state = base();
    expect(reduceSearchAnswer(state, { type: "result", query: "kim", seq: 6, mode: "merge", result: null })).toBe(state);
  });

  it("갈아 끼우기(검색어 · 제출)는 서버 순서 그대로", () => {
    const next = reduceSearchAnswer(base(), { type: "result", query: "kim", seq: 6, mode: "replace", result: payload(item("c3"), item("c1")) });
    expect(idsOf(next)).toEqual(["c3", "c1"]);
  });
});
