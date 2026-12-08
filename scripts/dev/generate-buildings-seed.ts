/**
 * 0-D ① — 지금 코드 상수로 한 회사의 `buildings` 시드 SQL 을 만든다(파일만 쓴다, DB 에 붙지 않는다).
 *
 *   npx tsx scripts/dev/generate-buildings-seed.ts --org-slug=<slug>
 *   npx tsx scripts/dev/generate-buildings-seed.ts --org-name="<회사 이름>"
 *
 * 쓰기: scripts/dev/out/buildings-seed-<slug|name>.sql (git 제외). 조직 id 는 SQL 에 박지 않는다 — slug · 이름으로 찾고
 * 정확히 한 곳이 아니면 SQL 이 멈춘다. 출입 번호 · 비밀번호는 넣지 않는다(property-map-links 의 번호 칸은 읽지 않음).
 * 운영 적용은 사용자 허락 뒤(SQL Editor), 마이그레이션 202612080001 이 먼저. 문서: docs/engineering/17-appendix/17c-0D.md §6.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  LEGACY_MATCH_CORPUS,
  buildLegacyBuildingSeedRows,
  renderBuildingsSeedSql,
  type SeedTarget,
} from "./buildings-seed-data";

function readArg(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() || null : null;
}

const slug = readArg("org-slug");
const name = readArg("org-name");
if ((slug ? 1 : 0) + (name ? 1 : 0) !== 1) {
  console.error("사용법: --org-slug=<slug> 또는 --org-name=<이름> 중 하나");
  process.exit(1);
}
const target: SeedTarget = slug ? { slug } : { name: name as string };

const rows = buildLegacyBuildingSeedRows();
const sql = renderBuildingsSeedSql(target, rows, LEGACY_MATCH_CORPUS);

const root = path.resolve(__dirname, "../..");
const outDir = path.join(root, "scripts/dev/out");
mkdirSync(outDir, { recursive: true });
const fileLabel = (slug ?? (name as string)).replace(/[^A-Za-z0-9_-]+/g, "_") || "org";
const out = path.join(outDir, `buildings-seed-${fileLabel}.sql`);
writeFileSync(out, sql);
console.log(`건물 ${rows.length}개 · 매처 검사 이름 ${LEGACY_MATCH_CORPUS.length}개 → ${path.relative(root, out)}`);
