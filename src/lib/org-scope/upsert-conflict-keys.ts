/**
 * upsert 충돌 키 검사 (PMS 0-F 4단계, 문서 17 §3 · 마이그레이션 202612070201).
 *
 * 서비스 롤의 `insert … on conflict (<키>) do update` 는 키가 같은 **다른 회사 행**을 덮고 organization_id 까지 바꾼다(행을 빼앗음).
 * 그래서 조직 소유 표의 upsert 는 `onConflict` 에 organization_id 가 있어야 한다 — `orgScoped().upsert` 가 런타임에 막는 것과 같은 규칙을
 * 직접 `.from("<표>").upsert(…)` 에도 정적으로 건다. 예외는 **DB 가 증명하는 키만** 아래 고정 목록에(표 × 키 단위, 이유 필수).
 *
 * 찾는 모양: `<수신자>.from("<표>").upsert(<값>, <옵션>)` — 옵션은 객체 리터럴의 `onConflict: "<문자열>"` 이거나, 같은 파일의
 * `const x = { onConflict: "…" }` 를 가리키는 이름. 옵션이 없으면 기본 키로 충돌한다(`null` 로 센다 — 기본 키가 `id`(uuid) 면 새 줄 id 를
 * 호출부가 만들지 않는 한 충돌이 없지만, 그것도 고정 목록으로 묶어 늘지 않게 한다). `ignoreDuplicates: true`(do nothing)는 줄을 바꾸지
 * 않으므로 통과. 대상은 organization_id 칸이 있는 조직 소유 표(`ORG_OWNED_TABLES`)만 — 칸 없는 자식 표는 옮길 회사 칸이 없다.
 * 못 보는 것: `const q = x.from("t"); q.upsert(…)` 처럼 체인이 끊긴 곳 · 옵션을 다른 파일에서 가져온 곳(`"(알 수 없음)"` 로 센다).
 * 값(payload)의 organization_id 는 일부러 검사하지 않는다(2026-12-07 리뷰 결정 — 값은 대개 다른 함수가 만든 배열이라 정적으로 못 읽는다).
 * 빼먹어도 빼앗기는 안 생긴다: 칸이 not null 이라 insert 줄이 23502 로 실패하고, do update 의 set 에 organization_id 가 없으면 충돌 줄의
 * 회사가 그대로다. 「부모 복합 외래키」 예외가 막는 것은 값에 **다른 회사** organization_id 를 넣은 경우(23503)다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { listSourceFiles } from "@/lib/org-scope/analyze-org-scope";

const ORG_COLUMN = "organization_id";
/** 옵션이 없을 때 — Postgres 기본 키로 충돌. */
export const PRIMARY_KEY_CONFLICT = "(기본 키)";
/** 옵션을 읽지 못함(다른 파일 값 · 계산된 값). */
export const UNKNOWN_CONFLICT = "(알 수 없음)";

export type UpsertConflictFinding = {
  file: string;
  line: number;
  table: string;
  /** 정규화한 충돌 키("a,b") · `PRIMARY_KEY_CONFLICT` · `UNKNOWN_CONFLICT`. */
  conflict: string;
  hasOrganization: boolean;
  /** `ignoreDuplicates: true`(on conflict do nothing) — 충돌 줄을 바꾸지 않으므로 빼앗을 수 없다. */
  ignoreDuplicates: boolean;
};

/** 왜 조직 없는 키가 안전한가 — DB 가 증명하는 것만. */
export type UpsertConflictExemptionKind =
  | "부모 복합 외래키" // (부모 id, organization_id) → 부모 (id, organization_id): 다른 회사 부모 id 로는 줄을 못 옮김(23503)
  | "기본 키에 조직"; // 옵션 없음 — 기본 키 자체에 organization_id 가 들어 있다

export type UpsertConflictExemption = {
  table: string;
  conflict: string;
  kind: UpsertConflictExemptionKind;
  reason: string;
};

/**
 * 조직 없는 충돌 키 예외 — **표 × 키** 단위(같은 키를 쓰는 호출 곳이 늘어도 이유는 하나). 늘릴 때는 리뷰에서 DB 증명을 본다.
 * 4단계 처음 정리(2026-12-07): Beds24 건물 번호 키 두 곳(beds24_deferred_refreshes · beds24_property_rates_state)은 키를
 * (organization_id, external_property_id) 로 바꿔 목록에 없다 · 부모 uuid 키 여덟 표는 202612070201 복합 외래키로 증명.
 */
export const ORG_UPSERT_CONFLICT_EXEMPTIONS: readonly UpsertConflictExemption[] = [
  {
    table: "room_daily_rates",
    conflict: "room_id,stay_date",
    kind: "부모 복합 외래키",
    reason: "room_daily_rates_room_org_fkey → rooms (id, organization_id), 202612070201",
  },
  {
    table: "review_translations",
    conflict: "external_review_id,source_part,target_locale",
    kind: "부모 복합 외래키",
    reason: "review_translations_review_org_fkey → external_reviews (id, organization_id), 202612070201",
  },
  {
    table: "announcement_reads",
    conflict: "announcement_id,user_id",
    kind: "부모 복합 외래키",
    reason: "announcement_reads_announcement_org_fkey → announcements (id, organization_id), 202612070201",
  },
  {
    table: "announcement_popup_dismissals",
    conflict: "announcement_id,user_id",
    kind: "부모 복합 외래키",
    reason: "announcement_popup_dismissals_announcement_org_fkey → announcements (id, organization_id), 202612070201",
  },
  {
    table: "task_occurrence_state",
    conflict: "task_id,occurrence_date",
    kind: "부모 복합 외래키",
    reason: "task_occurrence_state_task_org_fkey → tasks (id, organization_id), 202612070201",
  },
  {
    table: "task_occurrence_order",
    conflict: "task_id,occurrence_date",
    kind: "부모 복합 외래키",
    reason: "task_occurrence_order_task_org_fkey → tasks (id, organization_id), 202612070201",
  },
  {
    table: "guest_reply_pairs",
    conflict: "question_message_id",
    kind: "부모 복합 외래키",
    reason: "guest_reply_pairs_question_org_fkey → guest_messages (id, organization_id), 202612070201",
  },
  {
    table: "guest_saved_reply_embeddings",
    conflict: "saved_reply_id",
    kind: "부모 복합 외래키",
    reason: "guest_saved_reply_embeddings_reply_org_fkey → guest_message_saved_replies (id, organization_id), 202612070201",
  },
  {
    table: "auto_message_runs",
    conflict: "rule_id,provider,provider_booking_id",
    kind: "부모 복합 외래키",
    reason: "auto_message_runs_rule_fkey → auto_message_rules (id, organization_id), 202611130004",
  },
  {
    table: "beds24_integration_sync_state",
    conflict: "integration_id",
    kind: "부모 복합 외래키",
    reason: "beds24_integration_sync_state_integration_fk → organization_integrations (id, organization_id), 202612020012",
  },
  {
    table: "job_application_deletions",
    conflict: PRIMARY_KEY_CONFLICT,
    kind: "기본 키에 조직",
    reason: "primary key (organization_id, source, external_id), 202609100004",
  },
];

function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

function stringValue(node: ts.Node | undefined): string | null {
  if (!node) return null;
  const e = ts.isExpression(node) ? unwrap(node) : node;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  return null;
}

export function normalizeConflict(raw: string): string {
  return raw
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .join(",");
}

/** 같은 파일의 `const name = <초기값>` 을 찾는다(가장 가까운 것 하나 — 파일 안 이름 겹침은 드물다). */
function constInitializer(sf: ts.SourceFile, name: string): ts.Expression | null {
  let found: ts.Expression | null = null;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      found = node.initializer;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function conflictOf(sf: ts.SourceFile, options: ts.Expression | undefined): { conflict: string; ignoreDuplicates: boolean } {
  if (!options) return { conflict: PRIMARY_KEY_CONFLICT, ignoreDuplicates: false };
  let obj = unwrap(options);
  if (ts.isIdentifier(obj)) {
    const init = constInitializer(sf, obj.text);
    if (!init) return { conflict: UNKNOWN_CONFLICT, ignoreDuplicates: false };
    obj = unwrap(init);
  }
  if (!ts.isObjectLiteralExpression(obj)) return { conflict: UNKNOWN_CONFLICT, ignoreDuplicates: false };
  let conflict = PRIMARY_KEY_CONFLICT;
  let ignoreDuplicates = false;
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) return { conflict: UNKNOWN_CONFLICT, ignoreDuplicates: false };
    if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) continue;
    if (prop.name.text === "onConflict") {
      const value = stringValue(prop.initializer);
      conflict = value === null ? UNKNOWN_CONFLICT : normalizeConflict(value);
    } else if (prop.name.text === "ignoreDuplicates") {
      ignoreDuplicates = unwrap(prop.initializer).kind === ts.SyntaxKind.TrueKeyword;
    }
  }
  return { conflict, ignoreDuplicates };
}

/** `.upsert(…)` 의 수신자가 `<x>.from("<표>")` 이면 그 표 이름. */
function upsertTable(call: ts.CallExpression): string | null {
  if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "upsert") return null;
  const recv = unwrap(call.expression.expression);
  if (!ts.isCallExpression(recv) || !ts.isPropertyAccessExpression(recv.expression) || recv.expression.name.text !== "from") return null;
  return stringValue(recv.arguments[0]);
}

export function findUpsertConflicts(file: string, text: string, ownedTables: ReadonlySet<string>): UpsertConflictFinding[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out: UpsertConflictFinding[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const table = upsertTable(node);
      if (table && ownedTables.has(table)) {
        const { conflict, ignoreDuplicates } = conflictOf(sf, node.arguments[1]);
        out.push({
          file,
          line: sf.getLineAndCharacterOfPosition(node.expression.getEnd()).line + 1,
          table,
          conflict,
          hasOrganization: conflict.split(",").includes(ORG_COLUMN),
          ignoreDuplicates,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

export function findProjectUpsertConflicts(root: string, ownedTables: ReadonlySet<string>): UpsertConflictFinding[] {
  const out: UpsertConflictFinding[] = [];
  for (const file of listSourceFiles(root)) {
    if (file.startsWith("src/lib/org-scope/")) continue;
    const text = readFileSync(path.join(root, file), "utf8");
    if (text.includes(".upsert(")) out.push(...findUpsertConflicts(file, text, ownedTables));
  }
  return out;
}

/** 조직 없는 키(do nothing 제외) 중 예외 목록에 없는 것 — 가드 테스트가 비어 있기를 본다. */
export function unexemptedConflicts(
  findings: readonly UpsertConflictFinding[],
  exemptions: readonly UpsertConflictExemption[] = ORG_UPSERT_CONFLICT_EXEMPTIONS,
): UpsertConflictFinding[] {
  const allowed = new Set(exemptions.map((e) => `${e.table}|${normalizeConflict(e.conflict)}`));
  return findings.filter((f) => !f.hasOrganization && !f.ignoreDuplicates && !allowed.has(`${f.table}|${f.conflict}`));
}
