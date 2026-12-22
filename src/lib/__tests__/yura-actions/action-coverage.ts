import fs from "node:fs";
import path from "node:path";
import {
  YURA_EXCLUDE_REASONS,
  YURA_HIGH_ONLY_OUTSIDE,
  YURA_NEVER_TOOL_REASONS,
  YURA_PLANNED_STAGES,
  type YuraActionLimit,
  type YuraBundle,
  type YuraExcludedAction,
  type YuraPlannedAction,
} from "@/lib/ai-yura/tools/types";

/**
 * 유라 등록 검사(문서 51c §7) — 서버 액션 훑기 + 세 목록(도구 · 예정 · 제외) 맞추기.
 * 테스트 전용이다(파일을 읽는다). 실제 검사는 `yura-action-coverage.test.ts`.
 */

export type ScannedActions = {
  /** `파일 경로#함수 이름`(저장소 뿌리 기준, `/` 구분). */
  keys: string[];
  /** 함수인지 알 수 없는 내보내기(`export { … }` · `export default` · `export *` · 감싼 함수) — 훑기가 놓치지 않게 실패로 돌린다. */
  unsupported: string[];
};

const SOURCE_FILE = /\.(ts|tsx)$/;
const TEST_FILE = /\.test\./;
const SKIP_DIRS = new Set(["__tests__", "node_modules"]);
const FUNCTION_VALUE = String.raw`(?:async\s*)?(?:\(|function\b|[A-Za-z0-9_$]+\s*=>)`;
const EXPORT_FUNCTION = /^export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)/gm;
const EXPORT_CONST_FUNCTION = new RegExp(String.raw`^export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*(?::[^=]+)?=\s*${FUNCTION_VALUE}`, "gm");
const EXPORT_OTHER = /^export\s+(?!type\b|interface\b|async\s+function\b|function\b)(.{0,80})/gm;
const CONST_FUNCTION_REST = new RegExp(String.raw`^(?:const|let|var)\s+[A-Za-z0-9_$]+\s*(?::[^=]+)?=\s*${FUNCTION_VALUE}`);

/** `export const a = …, b = async () => …` 한 줄 선언. */
const EXPORT_CONST_PAIR = /^export\s+(?:const|let|var)\s.*[})\w]\s*,\s*[A-Za-z0-9_$]+\s*=\s*(?:async\b|function\b|\([^)]*\)\s*=>).*$/gm;
/** 파일 첫 문장이 아닌 자리의 `"use server"` 문장(함수 안 액션). 주석 줄은 빼고 본다. */
const INLINE_USE_SERVER = /^(?!\s*(?:\/\/|\*|\/\*)).*(?:^|[{;])\s*["']use server["']\s*(?:;|$)/m;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)) out.push(full);
  }
  return out;
}

/** 파일의 첫 문장이 `"use server"` 인가 — 앞의 빈 줄 · 주석은 건너뛴다. 파일 이름은 보지 않는다. */
export function isServerActionFile(source: string): boolean {
  const body = source.replace(/^\uFEFF/, "").replace(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, "");
  return /^["']use server["'];?/.test(body);
}

export function exportedFunctionNames(source: string): { names: string[]; unsupported: string[] } {
  const names = new Set<string>();
  for (const match of source.matchAll(EXPORT_FUNCTION)) names.add(match[1]);
  for (const match of source.matchAll(EXPORT_CONST_FUNCTION)) names.add(match[1]);
  const unsupported = [...source.matchAll(EXPORT_OTHER)].map((match) => match[1].trim()).filter((rest) => !CONST_FUNCTION_REST.test(rest));
  // 한 줄에 선언 둘(`a = …, b = async …`) — 뒤의 것은 이름으로 잡히지 않는다.
  for (const match of source.matchAll(EXPORT_CONST_PAIR)) unsupported.push(match[0].slice(0, 80));
  return { names: [...names], unsupported };
}

/** `root/src` 아래의 `"use server"` 파일이 밖으로 내보낸 함수 전부. */
export function scanServerActions(root: string): ScannedActions {
  const keys: string[] = [];
  const unsupported: string[] = [];
  for (const file of walk(path.join(root, "src"))) {
    const source = fs.readFileSync(file, "utf8");
    const rel = path.relative(root, file).split(path.sep).join("/");
    if (!isServerActionFile(source)) {
      if (INLINE_USE_SERVER.test(source)) unsupported.push(`${rel}: 함수 안 "use server" — 파일로 옮기세요`);
      continue;
    }
    const found = exportedFunctionNames(source);
    for (const name of found.names) keys.push(`${rel}#${name}`);
    for (const rest of found.unsupported) unsupported.push(`${rel}: export ${rest}`);
  }
  return { keys: keys.sort(), unsupported };
}

/** `파일#함수` 가 실제로 있는가(lib 본체를 가리키는 도구용). */
export function actionTargetExists(root: string, key: string): boolean {
  const [file, name] = key.split("#");
  if (!file || !name) return false;
  const full = path.join(root, file);
  if (!fs.existsSync(full)) return false;
  return exportedFunctionNames(fs.readFileSync(full, "utf8")).names.includes(name);
}

const KEY_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;
const RISKS = ["read", "low", "medium", "high"];
const PERMISSION_SOURCES = ["session", "db", "rpc", "own"];
const GUARDS = ["in-action", "in-lib", "loader"];
/** 한 묶음의 도구 설명(설명 + 입력 설명) 글자 수 상한 — 비용이 슬금슬금 늘지 않게. 넘기면 설명을 줄이거나 묶음을 나눈다. */
export const BUNDLE_DESCRIPTION_CHARS_MAX = 4000;
/** 묶음 고르기 · 불러오기 도구의 이름 — 묶음의 도구가 이 이름을 쓰지 못한다. */
const RESERVED_TOOL_NAMES = ["load_bundle"];

export const unregisteredMessage = (key: string) => `새 서버 액션 \`${key}\` 이 유라에 등록되지 않았습니다. 도구로 등록하거나 제외 목록에 이유를 적으세요.`;

export function bundleDescriptionChars(bundle: YuraBundle): number {
  return bundle.tools.reduce((sum, tool) => sum + tool.description.length + JSON.stringify(tool.input_schema).length, 0);
}

/** 세 목록과 훑은 결과를 맞춘다. 돌려주는 글이 하나라도 있으면 실패다. */
export function checkYuraActionCoverage(input: {
  scanned: readonly string[];
  bundles: readonly YuraBundle[];
  planned: Readonly<Record<string, YuraPlannedAction>>;
  excluded: Readonly<Record<string, YuraExcludedAction>>;
  /** 일부만 허용한 액션(51c §4 · §5-6 · §5-7). */
  limits?: Readonly<Record<string, YuraActionLimit>>;
  /** 훑은 목록에 없는 `action`(lib 본체)이 실제로 있는지. */
  targetExists: (key: string) => boolean;
}): string[] {
  const problems: string[] = [];
  const scanned = new Set(input.scanned);
  const tools = input.bundles.flatMap((bundle) => bundle.tools.map((tool) => ({ bundle, tool })));
  const toolActions = new Map<string, string>();
  for (const { tool } of tools) toolActions.set(tool.action, tool.name);

  // 1. 어느 쪽에도 없다 · 3. 두 곳 이상에 있다
  for (const key of scanned) {
    const places = [toolActions.has(key) ? "도구" : null, Object.hasOwn(input.planned, key) ? "예정 목록" : null, Object.hasOwn(input.excluded, key) ? "제외 목록" : null].filter(Boolean);
    if (places.length === 0) problems.push(unregisteredMessage(key));
    if (places.length > 1) problems.push(`\`${key}\` 이 ${places.join(" · ")}에 함께 있습니다. 한 곳에만 두세요.`);
  }

  // 2. 없어진 함수를 가리킨다
  for (const key of Object.keys(input.planned)) if (!scanned.has(key)) problems.push(`예정 목록의 \`${key}\` 은 없는 서버 액션입니다(이름 바꿈 · 삭제).`);
  for (const key of Object.keys(input.excluded)) if (!scanned.has(key)) problems.push(`제외 목록의 \`${key}\` 은 없는 서버 액션입니다(이름 바꿈 · 삭제).`);
  for (const [action, name] of toolActions) {
    if (!scanned.has(action) && !input.targetExists(action)) problems.push(`도구 \`${name}\` 의 action \`${action}\` 을 찾을 수 없습니다.`);
  }

  // 4. 제외 이유 · 5. 절대 안 하는 것은 도구 · 예정이 될 수 없다
  for (const [key, entry] of Object.entries(input.excluded)) {
    if (!YURA_EXCLUDE_REASONS.includes(entry.reason)) problems.push(`제외 목록 \`${key}\` 의 이유 코드 \`${String(entry.reason)}\` 는 정해진 8가지가 아닙니다.`);
    if (typeof entry.note !== "string" || !entry.note.trim()) problems.push(`제외 목록 \`${key}\` 의 note 가 비었습니다.`);
    if (YURA_NEVER_TOOL_REASONS.includes(entry.reason) && (toolActions.has(key) || Object.hasOwn(input.planned, key))) {
      problems.push(`\`${key}\` 은 ${entry.reason} 입니다 — 도구 · 예정 목록에 둘 수 없습니다(51c §5-7).`);
    }
  }

  // 예정 목록의 모양
  for (const [key, entry] of Object.entries(input.planned)) {
    if (!RISKS.includes(entry.risk)) problems.push(`예정 목록 \`${key}\` 의 risk 가 틀렸습니다.`);
    if (!YURA_PLANNED_STAGES.includes(entry.stage)) problems.push(`예정 목록 \`${key}\` 의 stage 가 틀렸습니다.`);
    if (!KEY_PATTERN.test(entry.bundle)) problems.push(`예정 목록 \`${key}\` 의 bundle 이름이 틀렸습니다.`);
    const expected = entry.risk === "read" ? entry.stage.startsWith("Y5-") : entry.risk === "high" ? entry.stage === "Y7" : entry.stage === "Y6";
    if (!expected) problems.push(`예정 목록 \`${key}\` 의 stage(${entry.stage})가 risk(${entry.risk})와 맞지 않습니다(읽기 = Y5 · 낮음 · 중간 = Y6 · 높음 = Y7).`);
    if (entry.outside && YURA_HIGH_ONLY_OUTSIDE.includes(entry.outside) && entry.risk !== "high") problems.push(`예정 목록 \`${key}\` 은 바깥(${entry.outside})으로 나가는데 risk 가 high 가 아닙니다.`);
  }

  // 일부만 허용한 액션 — 도구가 될 때 제한이 조용히 사라지지 않게
  for (const [key, limit] of Object.entries(input.limits ?? {})) {
    const found = tools.find(({ tool }) => tool.action === key)?.tool;
    if (found) {
      if (!found.limitHandled?.trim()) problems.push(`도구 \`${found.name}\` 의 액션에는 제한이 있습니다(${limit.note}). 어떻게 지키는지 limitHandled 에 적고 테스트를 두세요.`);
      if (limit.secretOutput && !found.secretOutput) problems.push(`도구 \`${found.name}\` 의 결과에는 비밀 칸이 섞입니다(${limit.note}). secretOutput 을 true 로 두고 그 칸을 빼세요.`);
    } else if (!Object.hasOwn(input.planned, key)) {
      problems.push(`제한이 있는 \`${key}\` 이 도구에도 예정 목록에도 없습니다. 다른 함수로 옮겼으면 action-limits.ts 의 열쇠도 같이 옮기세요(${limit.note}).`);
    }
  }

  // §7-3 — 묶음 · 도구의 모양
  const bundleKeys = new Set<string>();
  const toolNames = new Set<string>();
  const allToolNames = new Set(tools.map(({ tool }) => tool.name));
  const seenActions = new Set<string>();
  for (const bundle of input.bundles) {
    if (!KEY_PATTERN.test(bundle.key)) problems.push(`묶음 이름 \`${bundle.key}\` 이 틀렸습니다(영문 소문자 · 숫자 · 밑줄).`);
    if (bundleKeys.has(bundle.key)) problems.push(`묶음 \`${bundle.key}\` 이 두 번 있습니다.`);
    bundleKeys.add(bundle.key);
    for (const lang of ["ko", "ja", "en"] as const) {
      const words = bundle.keywords?.[lang] ?? [];
      if (words.length === 0 || words.some((word) => !word.trim() || word !== word.toLowerCase())) problems.push(`묶음 \`${bundle.key}\` 의 ${lang} 낱말이 없거나 틀렸습니다(세 언어 모두 · 소문자).`);
    }
    if (bundle.surfaces.length === 0) problems.push(`묶음 \`${bundle.key}\` 의 surfaces 가 비었습니다.`);
    if (!bundle.summary.trim() || /[\n<>]/.test(bundle.summary)) problems.push(`묶음 \`${bundle.key}\` 의 summary 가 비었거나 한 줄이 아닙니다.`);
    if (bundle.defaultLevel !== "off" && bundle.defaultLevel !== "read") problems.push(`묶음 \`${bundle.key}\` 의 기본값은 off 또는 read 여야 합니다(쓰기는 회사가 켠다).`);
    if (bundleDescriptionChars(bundle) > BUNDLE_DESCRIPTION_CHARS_MAX) problems.push(`묶음 \`${bundle.key}\` 의 도구 설명이 ${BUNDLE_DESCRIPTION_CHARS_MAX}자를 넘습니다(${bundleDescriptionChars(bundle)}자).`);
  }
  for (const { bundle, tool } of tools) {
    const at = `도구 \`${tool.name}\`(${bundle.key})`;
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.name) || RESERVED_TOOL_NAMES.includes(tool.name)) problems.push(`${at}의 이름이 틀렸습니다.`);
    if (toolNames.has(tool.name)) problems.push(`${at}의 이름이 두 번 있습니다.`);
    toolNames.add(tool.name);
    if (seenActions.has(tool.action)) problems.push(`${at}의 action \`${tool.action}\` 을 다른 도구도 가리킵니다.`);
    seenActions.add(tool.action);
    if (!RISKS.includes(tool.risk)) problems.push(`${at}에 risk 가 없습니다.`);
    if (!PERMISSION_SOURCES.includes(tool.permissionSource)) problems.push(`${at}에 permissionSource 가 없습니다.`);
    if (!GUARDS.includes(tool.guard)) problems.push(`${at}에 guard 가 없습니다.`);
    const capabilityOk = tool.capability === "member" || tool.capability === "own" || (Array.isArray(tool.capability) && tool.capability.length > 0);
    if (!capabilityOk) problems.push(`${at}에 capability(또는 own · member)가 없습니다.`);
    if (typeof tool.secretOutput !== "boolean" || !tool.outside) problems.push(`${at}에 outside · secretOutput 이 없습니다.`);
    if (tool.risk === "low" && !tool.undo && !tool.noUndoReason?.trim()) problems.push(`${at}는 낮음인데 되돌리기(undo)도, 없는 이유도 없습니다.`);
    if (tool.undo && !allToolNames.has(tool.undo)) problems.push(`${at}의 undo \`${tool.undo}\` 는 없는 도구입니다.`);
    if (YURA_HIGH_ONLY_OUTSIDE.includes(tool.outside) && tool.risk !== "high") problems.push(`${at}는 바깥(${tool.outside})으로 나가는데 risk 가 high 가 아닙니다.`);
    if (["low", "medium", "high"].includes(tool.risk) && !tool.card) problems.push(`${at}는 쓰는 도구인데 확인 카드(card)가 없습니다.`);
  }
  return problems;
}
