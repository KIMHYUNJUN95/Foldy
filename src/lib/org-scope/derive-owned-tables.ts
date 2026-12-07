/**
 * 조직 소유 표 목록 뽑기 (PMS 0-F 1단계, 문서 17 §3-2 1번).
 *
 * `src/types/database.ts` 를 TypeScript 컴파일러 API 로 읽어
 *  - `organization_id` 칸이 있는 표(= 조직 소유 표)
 *  - `organization_id` 는 없지만 외래 키로 조직 소유 표에 매달린 표(= 자식 표, 부모를 함께 적음)
 * 를 돌려준다. 스크립트 `scripts/dev/org-owned-tables.ts` 가 이 결과를 `owned-tables.generated.ts` 로 쓰고,
 * 가드 테스트가 같은 함수로 다시 뽑아 생성 파일이 낡지 않았는지 확인한다.
 *
 * 서버 · 화면 코드에서 가져오지 않는다(typescript 패키지를 번들에 넣지 않으려고) — 스크립트 · 테스트 전용.
 */
import ts from "typescript";

export type OwnedTableInfo = {
  schema: string;
  table: string;
};

export type ChildTableInfo = {
  schema: string;
  table: string;
  /** 따라가는 부모 표(조직 소유 표이거나, 그 표의 자식). */
  parent: string;
  /** 부모를 가리키는 칸. */
  column: string;
  /** 어디서 왔나 — `fk`: database.ts Relationships, `manual`: 아래 손 목록. */
  source: "fk" | "manual";
};

/**
 * Relationships 가 비어 있는 스키마(checkin 은 타입 생성 때 FK 를 안 실었다)에서 손으로 적는 부모 관계.
 * 표를 새로 만들거나 FK 를 바꾸면 여기도 고친다. 칸 이름 · 부모 표는 마이그레이션에서 확인한 것만 적는다.
 */
export const MANUAL_CHILD_TABLES: readonly Omit<ChildTableInfo, "source">[] = [
  // 지금은 checkin 스키마 표가 모두 organization_id 를 가진다 — 자식 표 없음.
];

/**
 * database.ts 에 타입이 없지만 organization_id 를 가진 표 — 손 목록(마이그레이션에서 확인한 것만).
 * checkin 스키마의 손님 웹 전용 표는 직원 화면 타입에 싣지 않았다(문서 17 §3-2).
 * `checkin.claim_attempts` 는 organization_id 가 없다(키 · IP 해시 시도 기록 — 플랫폼 단위 속도 제한) — 넣지 않는다.
 */
export const MANUAL_OWNED_TABLES: readonly OwnedTableInfo[] = [
  { schema: "checkin", table: "deletions" }, // 202611020002 — organization_id uuid not null
  { schema: "checkin", table: "stay_tokens" }, // 202611020002 — organization_id uuid not null
];

/**
 * FK 가 둘 이상이라 자동 선택이 틀리는 자식 표의 부모를 손으로 정한다 — 행을 **소유하는**(cascade) 부모를 적는다.
 * `linen_return_record_items` 는 `linen_items`(종류 표)도 가리키지만 행의 주인은 반납 기록(on delete cascade, 202606100002).
 */
export const CHILD_PARENT_OVERRIDES: Readonly<Record<string, { parent: string; column: string }>> = {
  linen_return_record_items: { parent: "linen_return_records", column: "return_record_id" },
};

/** 조직 소유 판단에서 빼는 표 — 표 이름이 organization_id 를 갖지만 조직 그 자체를 뜻하는 표 등. */
const EXCLUDED_OWNED: ReadonlySet<string> = new Set<string>([]);

/** 자식 표 판단에서 부모로 보지 않는 표 — 조직 · 사람 같은 바탕 표. */
const NON_PARENT_RELATIONS: ReadonlySet<string> = new Set(["organizations", "profiles", "users"]);

type ParsedTable = {
  schema: string;
  table: string;
  rowColumns: Map<string, { nullable: boolean }>;
  relationships: { columns: string[]; referencedRelation: string }[];
};

function propName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function members(node: ts.TypeNode | undefined): readonly ts.TypeElement[] {
  return node && ts.isTypeLiteralNode(node) ? node.members : [];
}

function findMember(list: readonly ts.TypeElement[], name: string): ts.PropertySignature | undefined {
  return list.find(
    (m): m is ts.PropertySignature => ts.isPropertySignature(m) && propName(m.name) === name,
  );
}

function stringLiteralsOf(node: ts.TypeNode | undefined): string[] {
  if (!node || !ts.isTupleTypeNode(node)) return [];
  return node.elements.flatMap((el) => {
    const t = ts.isNamedTupleMember(el) ? el.type : el;
    if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) return [t.literal.text];
    return [];
  });
}

function literalOf(node: ts.TypeNode | undefined): string | null {
  if (node && ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return node.literal.text;
  return null;
}

function parseTables(source: string): ParsedTable[] {
  const file = ts.createSourceFile("database.ts", source, ts.ScriptTarget.Latest, true);
  const dbAlias = file.statements.find(
    (s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === "Database",
  );
  if (!dbAlias) throw new Error("database.ts 에 `export type Database` 가 없다");

  const tables: ParsedTable[] = [];
  for (const schemaMember of members(dbAlias.type)) {
    if (!ts.isPropertySignature(schemaMember)) continue;
    const schema = propName(schemaMember.name);
    if (!schema || schema.startsWith("__")) continue;
    const tablesNode = findMember(members(schemaMember.type), "Tables");
    for (const tableMember of members(tablesNode?.type)) {
      if (!ts.isPropertySignature(tableMember)) continue;
      const table = propName(tableMember.name);
      if (!table) continue;
      const parts = members(tableMember.type);
      const rowColumns = new Map<string, { nullable: boolean }>();
      for (const col of members(findMember(parts, "Row")?.type)) {
        if (!ts.isPropertySignature(col)) continue;
        const name = propName(col.name);
        if (!name) continue;
        const text = col.type?.getText(file) ?? "";
        rowColumns.set(name, { nullable: /\bnull\b/.test(text) });
      }
      const relNode = findMember(parts, "Relationships")?.type;
      const relationships: ParsedTable["relationships"] = [];
      if (relNode && ts.isTupleTypeNode(relNode)) {
        for (const el of relNode.elements) {
          const lit = ts.isNamedTupleMember(el) ? el.type : el;
          const relMembers = members(lit);
          const referencedRelation = literalOf(findMember(relMembers, "referencedRelation")?.type);
          const columns = stringLiteralsOf(findMember(relMembers, "columns")?.type);
          if (referencedRelation) relationships.push({ columns, referencedRelation });
        }
      }
      tables.push({ schema, table, rowColumns, relationships });
    }
  }
  return tables;
}

export function deriveOwnedTables(databaseTypesSource: string): {
  owned: OwnedTableInfo[];
  children: ChildTableInfo[];
} {
  const tables = parseTables(databaseTypesSource);
  const owned = tables
    .filter((t) => t.rowColumns.has("organization_id") && !EXCLUDED_OWNED.has(t.table))
    .map(({ schema, table }) => ({ schema, table }));
  for (const manual of MANUAL_OWNED_TABLES) {
    if (!owned.some((t) => t.schema === manual.schema && t.table === manual.table)) owned.push({ ...manual });
  }
  const ownedNames = new Set(owned.map((t) => t.table));

  // 자식 표: 조직 소유 표(또는 이미 찾은 자식)를 가리키는 FK 를 가진 표. 고정점까지 반복(손자 표).
  const children = new Map<string, ChildTableInfo>();
  for (const manual of MANUAL_CHILD_TABLES) {
    children.set(manual.table, { ...manual, source: "manual" });
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of tables) {
      if (ownedNames.has(t.table) || children.has(t.table)) continue;
      // 반드시 있는(null 아님) 칸을 먼저 — 그 부모가 행의 조직을 정한다.
      const candidates = t.relationships
        .filter(
          (r) =>
            r.columns.length === 1 &&
            !NON_PARENT_RELATIONS.has(r.referencedRelation) &&
            (ownedNames.has(r.referencedRelation) || children.has(r.referencedRelation)),
        )
        .sort((a, b) => {
          const an = t.rowColumns.get(a.columns[0])?.nullable ? 1 : 0;
          const bn = t.rowColumns.get(b.columns[0])?.nullable ? 1 : 0;
          return an - bn || a.columns[0].localeCompare(b.columns[0]);
        });
      const override = CHILD_PARENT_OVERRIDES[t.table];
      const pick = override
        ? candidates.find((c) => c.referencedRelation === override.parent && c.columns[0] === override.column)
        : candidates[0];
      if (override && !pick && candidates.length) {
        throw new Error(`CHILD_PARENT_OVERRIDES.${t.table}: ${override.parent}.${override.column} FK 가 database.ts 에 없다`);
      }
      if (!pick) continue;
      children.set(t.table, {
        schema: t.schema,
        table: t.table,
        parent: pick.referencedRelation,
        column: pick.columns[0],
        source: override ? "manual" : "fk",
      });
      changed = true;
    }
  }

  const byName = (a: { schema: string; table: string }, b: { schema: string; table: string }) =>
    a.schema.localeCompare(b.schema) || a.table.localeCompare(b.table);
  return { owned: owned.sort(byName), children: [...children.values()].sort(byName) };
}

/** 생성 파일 내용. 스크립트와 가드 테스트가 같은 함수를 써서 「낡음」을 글자 그대로 비교한다. */
export function renderOwnedTablesModule(result: ReturnType<typeof deriveOwnedTables>): string {
  const ownedLines = result.owned.map((t) => `  ${JSON.stringify(t.table)}, // ${t.schema}`).join("\n");
  const childLines = result.children
    .map(
      (c) =>
        `  { table: ${JSON.stringify(c.table)}, schema: ${JSON.stringify(c.schema)}, parent: ${JSON.stringify(c.parent)}, column: ${JSON.stringify(c.column)}, source: ${JSON.stringify(c.source)} },`,
    )
    .join("\n");
  return `// 이 파일은 생성물이다 — 손으로 고치지 않는다.
// 다시 만들기: \`npx tsx scripts/dev/org-owned-tables.ts\` (src/types/database.ts 를 바꾼 뒤).
// 가드: src/lib/__tests__/org-scoped-queries.test.ts 가 낡았는지 확인한다. 설계: docs/engineering/17-multi-tenant-foundation.md §3-2.

/** \`organization_id\` 칸이 있는 표(조직 소유 표). */
export const ORG_OWNED_TABLES = [
${ownedLines}
] as const;

export type OrgOwnedTable = (typeof ORG_OWNED_TABLES)[number];

/** \`organization_id\` 없이 외래 키로 부모를 따라가는 표 — 조직은 부모 행이 정한다. */
export const ORG_CHILD_TABLES = [
${childLines}
] as const;

export type OrgChildTable = (typeof ORG_CHILD_TABLES)[number]["table"];

const ownedSet: ReadonlySet<string> = new Set(ORG_OWNED_TABLES);

export function isOrgOwnedTable(table: string): table is OrgOwnedTable {
  return ownedSet.has(table);
}
`;
}
