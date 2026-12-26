/**
 * 유라 로더 · 도구가 부르는 표와 칸이 진짜 DB 에 있는가(`src/types/database.ts` 기준).
 * 없는 칸을 골라도 tsc 는 결과를 쓰지 않으면 잡지 못한다 — Y5-8 에서 `payroll_month_inputs.id` 를 불러 관리자 도구가 모두 실패했다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { answerRows, db, DB_COLUMNS, DB_NULLABLE, fakeClient, missingColumnsIn, resetDb } from "./yura-fake-db";

const OPS = /\.(select|eq|neq|is|in|gt|gte|lt|lte|not|order|or)\(\s*["`]([^"`]*)["`]/g;
/** 글자로 적은 표 · 칸만 본다(이름으로 넘긴 칸은 가짜 DB 가 실행하면서 본다). */
const queriesIn = (text: string) => [...text.matchAll(/\.from\("([a-z_]+)"\)([\s\S]*?)(?=\.from\("|;\n)/g)].map((hit) => ({ ops: [...hit[2]!.matchAll(OPS)].map((op) => [op[1]!, op[2]!] as [string, string]), table: hit[1]! }));

/**
 * 손으로 쓴 줄 타입(`rowsOf<{…}>` · `everyRow<이름>`)이 null 이 올 수 있는 칸을 null 없이 적은 자리(「표.칸」).
 * 표는 뒤따르는 첫 `.from("표")`, 없으면(결과를 변수로 받은 경우) 그 파일에서 타입의 칸을 모두 고르는 하나뿐인 표.
 */
function nullMistakesIn(text: string, skipped: string[] = []): string[] {
  const fieldsOf = (body: string) => [...body.matchAll(/([a-z0-9_]+)\??:\s*([^;}]+)/g)].map((hit) => [hit[1]!, hit[2]!] as const);
  const selects = queriesIn(text).map(({ ops, table }) => ({ picked: ops.find(([op]) => op === "select")?.[1] ?? "", table }));
  const out: string[] = [];
  // 모양을 알아보지 못한 자리는 건너뛴 것으로 적는다. DB 타입에서 뽑은 것(`Pick<Tables<…>>`)은 tsc 가 본다.
  for (const [, type] of text.matchAll(/(?<!function )\b(?:rowsOf|rowOf|everyRow|rowsRead)<(?!\{[^{}]*\}>\(|[A-Z][A-Za-z]*>\()([^;(]{0,80})/g)) if (!/^(?:Pick<)?Tables</.test(type!)) skipped.push(type!);
  for (const hit of text.matchAll(/(?<!function )\b(?:rowsOf|rowOf|everyRow|rowsRead)<(?:\{([^{}]*)\}|([A-Z][A-Za-z]*))>\((?=([\s\S]{0,400}))/g)) {
    const body = hit[1] ?? new RegExp(`type ${hit[2]} = \\{([^{}]*)\\}`).exec(text)?.[1];
    if (!body) {
      if (!new RegExp(`type ${hit[2]} = (?:Pick<Tables<|Database\\[)`).test(text)) skipped.push(hit[2]!);
      continue;
    }
    const fields = fieldsOf(body);
    const near = /^[^;]*?\.from\("([a-z_]+)"\)/.exec(hit[3]!)?.[1];
    const tables = near ? [near] : [...new Set(selects.filter(({ picked }) => fields.every(([name]) => new RegExp(`\\b${name}\\b`).test(picked))).map((item) => item.table))];
    if (tables.length !== 1) {
      skipped.push(hit[1] ?? hit[2]!);
      continue;
    }
    for (const [name, type] of fields) if (DB_COLUMNS.get(tables[0]!)?.has(name) && DB_NULLABLE.has(`${tables[0]}.${name}`) && !/\bnull\b|\bunknown\b/.test(type)) out.push(`${tables[0]}.${name}`);
  }
  return out;
}
it("손으로 쓴 줄 타입이 null 이 올 수 있는 칸을 빠뜨리지 않는다", () => {
  expect(nullMistakesIn('type RunRow = { id: string; target_date: string };\nconst a = everyRow<RunRow>((from, to) => db.from("automation_runs").select("id, target_date"));\n')).toEqual(["automation_runs.target_date"]);
  expect(nullMistakesIn('const r = await db.from("automation_runs").select("id, locale");\nconst a = rowsOf<{ locale: string | null }>(r, "x");\nconst b = rowsOf<{ locale: string }>(r, "x");\n')).toEqual(["automation_runs.locale"]);
  const dir = "src/lib/ai-yura/chat";
  const skipped: Record<string, number> = {};
  const found = readdirSync(dir).flatMap((name) => {
    const missed: string[] = [];
    const mistakes = nullMistakesIn(readFileSync(`${dir}/${name}`, "utf8"), missed);
    if (missed.length > 0) skipped[name] = missed.length;
    return mistakes.map((mistake) => `${name}: ${mistake}`);
  });
  expect(found).toEqual([]);
  // 표를 알아내지 못해 보지 않은 자리 — 늘면 그 자리의 null 을 눈으로 확인하고(또는 DB 타입에서 뽑고) 수를 고친다.
  expect(skipped).toEqual({ "attendance-admin-loaders.ts": 5, "connections-loaders.ts": 1, "my-work-loaders.ts": 2, "news-loaders.ts": 3, "payroll-loaders.ts": 3, "people-admin-loaders.ts": 2, "suggestions-loaders.ts": 2, "tasks-loaders.ts": 5 });
});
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
