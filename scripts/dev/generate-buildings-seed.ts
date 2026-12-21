/**
 * 0-D ① — 지금 코드 상수로 한 회사의 `buildings` 시드 SQL 을 만든다(파일만 쓴다, DB 에 붙지 않는다).
 *
 *   npx tsx scripts/dev/generate-buildings-seed.ts --org-slug=<slug>
 *   npx tsx scripts/dev/generate-buildings-seed.ts --org-name="<회사 이름>"
 *   … --with-automation-order   (새 칸 시드에서 sort_order 도 자동 알림 순서로 — 캘린더 순서가 같이 바뀐다. 확인 뒤에만)
 *
 * 쓰기: scripts/dev/out/buildings-seed-<slug|name>.sql (git 제외). 조직 id 는 SQL 에 박지 않는다 — slug · 이름으로 찾고
 * 정확히 한 곳이 아니면 SQL 이 멈춘다. 출입 번호 · 비밀번호는 넣지 않는다(property-map-links 의 번호 칸은 읽지 않음).
 * 0-D ⑤ S2: 파일 하나 더 — scripts/dev/out/buildings-generalization-seed-<slug|name>.sql. **이미 있는 건물 줄**의 새 칸
 * (운영 제외 · 셀프 체크인 · 방 코드 · 급여 코드)만 조직 조건 + 건물 키로 UPDATE 한다(마이그레이션 202701210101 이 먼저).
 * 0-D ⑤ S3-1: 파일 하나 더 — scripts/dev/out/buildings-checkin-seed-<slug|name>.sql. 이미 있는 건물 줄의 체크인 칸
 * (손님 링크 id = 지금 건물 키 · 독채 · 방 이름 예외 · 추가 언어 이름)과 이름 별칭만 UPDATE 한다(마이그레이션 202701230101 이 먼저).
 * 운영 적용은 사용자 허락 뒤(SQL Editor), 마이그레이션 202612080001 이 먼저. 문서: docs/engineering/17-appendix/17c-0D.md §6.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  LEGACY_MATCH_CORPUS,
  buildLegacyBuildingCheckinSeedRows,
  buildLegacyBuildingSeedRows,
  renderBuildingsCheckinSeedSql,
  renderBuildingsGeneralizationSeedSql,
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

const automationOrder = process.argv.slice(2).includes("--with-automation-order");
const generalizationOut = path.join(outDir, `buildings-generalization-seed-${fileLabel}.sql`);
writeFileSync(generalizationOut, renderBuildingsGeneralizationSeedSql(target, rows, { automationOrder }));
console.log(`새 칸(0-D ⑤ S2) UPDATE ${rows.length}줄${automationOrder ? " + 자동 알림 순서" : ""} → ${path.relative(root, generalizationOut)}`);

const checkinRows = buildLegacyBuildingCheckinSeedRows();
const checkinOut = path.join(outDir, `buildings-checkin-seed-${fileLabel}.sql`);
writeFileSync(checkinOut, renderBuildingsCheckinSeedSql(target, checkinRows));
console.log(`체크인 칸(0-D ⑤ S3-1) UPDATE ${checkinRows.length}줄 → ${path.relative(root, checkinOut)}`);
