/**
 * 유라 로더 · 도구가 부르는 표와 칸이 진짜 DB 에 있는가(`src/types/database.ts` 기준).
 * 없는 칸을 골라도 tsc 는 결과를 쓰지 않으면 잡지 못한다 — Y5-8 에서 `payroll_month_inputs.id` 를 불러 관리자 도구가 모두 실패했다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { answerRows, db, fakeClient, missingColumnsIn, resetDb } from "./yura-fake-db";

const OPS = /\.(select|eq|neq|is|in|gt|gte|lt|lte|not|order|or)\(\s*["`]([^"`]*)["`]/g;
/** 글자로 적은 표 · 칸만 본다(이름으로 넘긴 칸은 가짜 DB 가 실행하면서 본다). */
const queriesIn = (text: string) => [...text.matchAll(/\.from\("([a-z_]+)"\)([\s\S]*?)(?=\.from\("|;\n)/g)].map((hit) => ({ ops: [...hit[2]!.matchAll(OPS)].map((op) => [op[1]!, op[2]!] as [string, string]), table: hit[1]! }));

it("유라 코드의 모든 질의가 있는 칸만 부른다", () => {
  const files = ["src/lib/ai-yura/chat", "src/lib/ai-yura/tools"].flatMap((dir) => readdirSync(dir).map((name) => `${dir}/${name}`));
  const queries = files.flatMap((file) => queriesIn(readFileSync(file, "utf8")));
  expect(queries.length).toBeGreaterThan(100);
  expect(missingColumnsIn(queries)).toEqual([]);
});
it("검사가 없는 칸을 잡는다", () => {
  expect(missingColumnsIn(queriesIn('db.from("payroll_month_inputs").select("id", exact).eq("organisation_id", x);\n'))).toEqual(["payroll_month_inputs.id", "payroll_month_inputs.organisation_id"]);
  expect(missingColumnsIn([{ ops: [["select", "id, who:profiles!inner(name, nope), user_id"]], table: "memberships" }])).toEqual(["profiles.nope"]);
});
it("진짜에서 되는 꼴은 거짓으로 잡지 않는다 — 별칭 · 외래키 이름 · 외래키 칸 · JSON 길 · 딸린 표의 정렬과 거르기", () => {
  const good: [string, ...unknown[]][][] = [
    [["select", "id, who:profiles!memberships_user_id_fkey(name, label:name), user_id"], ["eq", "who.name", "a"], ["order", "name", { referencedTable: "profiles" }], ["order", "profiles(name)"]],
    [["select", "id, who:user_id(name)"], ["order", "name", { referencedTable: "who" }]],
    [["select", "*, created:created_at::text"], ["or", "user_id.is.null,user_id.not.in.(a,b),and(tier.eq.staff,status.eq.active)"]],
  ];
  for (const ops of good) expect(missingColumnsIn([{ ops, table: "memberships" }])).toEqual([]);
  expect(missingColumnsIn([{ ops: [["select", "book:raw_payload->>bookId, raw_payload->status"], ["eq", "raw_payload->>bookId", "1"]], table: "reservations" }])).toEqual([]);
  expect(missingColumnsIn([{ ops: [["select", "id, who:profiles(name)"], ["eq", "who.nope", 1], ["order", "nah", { referencedTable: "profiles" }]], table: "memberships" }])).toEqual(["profiles.nope", "profiles.nah"]);
});
it("고른 칸만 돌려준다 — 별칭 · JSON 길 · 딸린 표까지, maybeSingle 에 여러 줄이면 오류", () => {
  const row = { id: 1, raw_payload: { bookId: "b" }, room_label: "secret" };
  expect(answerRows({ ops: [["select", "id, book:raw_payload->>bookId"]], table: "reservations" }, [row]).data).toEqual([{ book: "b", id: 1 }]);
  expect(answerRows({ ops: [["select", "who:profiles(name)"]], table: "memberships" }, [{ id: 1 }], () => ({ email: "x", name: "a" })).data).toEqual([{ who: { name: "a" } }]);
  expect(answerRows({ ops: [["select", "id"], ["maybeSingle"]], table: "reservations" }, [row, row]).error?.code).toBe("PGRST116");
  expect(answerRows({ ops: [["select", "id"], ["maybeSingle"]], table: "reservations" }, [])).toEqual({ data: null, error: null });
});
it("가짜 DB — 없는 칸은 진짜처럼 오류, 모르는 표는 던진다", async () => {
  resetDb();
  const client = fakeClient(false) as unknown as { from(table: string): { select(cols: string): Promise<{ data: unknown; error: { code: string } | null }> & { eq(col: string, value: unknown): Promise<{ error: { code: string } | null }> } } };
  expect((await client.from("payroll_month_inputs").select("id")).error?.code).toBe("42703");
  expect((await client.from("memberships").select("id").eq("nope", 1)).error?.code).toBe("42703");
  expect((await client.from("memberships").select("id, user_id")).error).toBeNull();
  expect([...db.missingColumns]).toEqual(["payroll_month_inputs.id", "memberships.nope"]);
  expect(() => client.from("no_such_table")).toThrow("database.ts 에 없는 표");
});
