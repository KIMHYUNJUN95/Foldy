/**
 * 조직 소유 표 목록을 다시 만든다 (PMS 0-F, 문서 17 §3-2 1번).
 *
 *   npx tsx scripts/dev/org-owned-tables.ts
 *
 * 읽기: src/types/database.ts → 쓰기: src/lib/org-scope/owned-tables.generated.ts (커밋한다).
 * DB 타입을 다시 만든 뒤 돌린다. 가드 테스트가 생성 파일이 낡았으면 실패한다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deriveOwnedTables, renderOwnedTablesModule } from "../../src/lib/org-scope/derive-owned-tables";

const root = path.resolve(__dirname, "../..");
const source = readFileSync(path.join(root, "src/types/database.ts"), "utf8");
const result = deriveOwnedTables(source);
const out = path.join(root, "src/lib/org-scope/owned-tables.generated.ts");
writeFileSync(out, renderOwnedTablesModule(result));
console.log(`조직 소유 표 ${result.owned.length}개 · 자식 표 ${result.children.length}개 → ${path.relative(root, out)}`);
