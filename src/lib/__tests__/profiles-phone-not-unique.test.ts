import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 전화번호 중복 허용(202702200101) — 색인을 없애는 마이그레이션을 **실제 Postgres(PGlite)** 로 돌리고,
 * 앱에 「전화번호 중복」 오류 길이 남지 않았는지 소스를 훑는다.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/profiles-phone-not-unique.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const BASE = "202606240006_account_deletion.sql";
const FILE = "202702200101_profiles_phone_not_unique.sql";
const INDEX = "profiles_phone_number_unique";
const ROOT = process.cwd();
const read = (name: string) => readFileSync(join(ROOT, "supabase/migrations", name), "utf8");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx|mjs|js|sql)$/.test(name)) out.push(path);
  }
  return out;
}

describe("전화번호 중복 허용 — 파일", () => {
  it("마이그레이션: 색인만 지운다 · 다시 돌려도 같음 · lock_timeout · 새 색인 없음", () => {
    const sql = read(FILE).replace(/--.*$/gm, "");
    expect(sql).toContain(`drop index if exists public.${INDEX};`);
    expect(sql).toMatch(/set local lock_timeout = '5s';/);
    expect(sql).not.toMatch(/create\s+(unique\s+)?index/i);
    expect(sql).not.toMatch(/\b(alter|delete|update|truncate)\b/i);
  });

  it("마이그레이션 주석에 적용 순서와 되돌리기(중복이 있으면 실패)가 있다", () => {
    const sql = read(FILE);
    expect(sql).toContain("적용 순서");
    expect(sql).toContain("되돌리기");
    expect(sql).toContain("having count(*) > 1");
  });

  it("앱 · 스크립트 어디에도 phone_duplicate · phoneDuplicateHelp · 색인 이름에 기대는 코드가 없다", () => {
    const self = relative(ROOT, join(ROOT, "src/lib/__tests__/profiles-phone-not-unique.test.ts"));
    const hits: string[] = [];
    for (const top of ["src", "apps", "scripts"]) {
      for (const path of sourceFiles(join(ROOT, top))) {
        const rel = relative(ROOT, path);
        if (rel === self) continue;
        const text = readFileSync(path, "utf8");
        for (const word of ["phone_duplicate", "phoneDuplicateHelp", INDEX]) {
          if (text.includes(word)) hits.push(`${rel}: ${word}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("뒤의 마이그레이션이 색인을 다시 만들지 않는다", () => {
    const later = readdirSync(join(ROOT, "supabase/migrations")).filter((name) => name > FILE && name.endsWith(".sql"));
    for (const name of later) expect(read(name).replace(/--.*$/gm, "")).not.toContain(INDEX);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

// profiles 에서 이 색인과 관계있는 칸만. 색인은 실제 202606240006 이 만든다.
const SCHEMA = `
  create table public.profiles (
    id uuid primary key,
    name text not null,
    phone_number text not null
  );
`;

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";
const PHONE = "+81-90-0000-0000";

describe.skipIf(!PGLITE_DIR)("전화번호 중복 허용 — PGlite", () => {
  let db: Db;
  const indexCount = async () =>
    (
      await db.query<{ n: number }>(
        `select count(*)::int as n from pg_indexes where schemaname = 'public' and indexname = $1`,
        [INDEX],
      )
    ).rows[0].n;
  const insert = (id: string, phone: string) =>
    db.query(`insert into public.profiles (id, name, phone_number) values ($1, 'x', $2)`, [id, phone]);

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read(BASE));
  });

  it("적용 전: 두 계정이 같은 번호를 쓰지 못한다(23505)", async () => {
    expect(await indexCount()).toBe(1);
    await insert(A, PHONE);
    await expect(insert(B, PHONE)).rejects.toMatchObject({ code: "23505" });
  });

  it("적용 뒤: 같은 번호를 쓸 수 있다 — 새로 넣기 · 고치기 모두", async () => {
    await db.exec(read(FILE));
    expect(await indexCount()).toBe(0);
    await insert(B, PHONE);
    await insert(C, "+81-90-1111-1111");
    await db.query(`update public.profiles set phone_number = $2 where id = $1`, [C, PHONE]);
    const rows = await db.query<{ n: number }>(`select count(*)::int as n from public.profiles where phone_number = $1`, [PHONE]);
    expect(rows.rows[0].n).toBe(3);
  });

  it("두 번 적용해도 된다 · 데이터는 그대로", async () => {
    await db.exec(read(FILE));
    expect(await indexCount()).toBe(0);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.profiles`)).rows[0].n).toBe(3);
  });

  it("되돌리기는 중복이 이미 있으면 실패한다(주석에 적은 대로)", async () => {
    await expect(
      db.exec(`create unique index ${INDEX} on public.profiles (phone_number) where deleted_at is null;`),
    ).rejects.toMatchObject({ code: "23505" });
    expect(await indexCount()).toBe(0);
  });
});
