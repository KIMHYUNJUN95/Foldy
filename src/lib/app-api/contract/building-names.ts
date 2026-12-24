// 건물 이름을 보는 사람 언어로 — `GET /api/app/v1/me` 의 `buildingNames` 와 앱이 부를 순수 함수. 서버 모듈 없음.
// 건물 이름은 데이터다: 화면에 그릴 때만 바꾸고, 필터 · 서버로 보내는 값은 받은 이름(기준 이름) 그대로 둔다.

/**
 * 이 회사 건물 이름 표(보는 사람 언어). 주소 · 출입 코드 · 지도 같은 다른 건물 정보는 없다.
 * 빈 회사는 `{ names: {} }` — 이름을 받은 그대로 그린다.
 */
export type AppBuildingNames = {
  /** 건물을 가리키는 이름(기준 이름 · 건물 키 · 세 언어 이름, 원래 글자 + 소문자) → 보는 사람 언어 이름. */
  names: Record<string, string>;
  /**
   * 표기 규칙(있을 때만) — 위에서부터 보고 **처음 맞는 줄 하나만** 쓴다.
   * - `contains`: 받은 이름에서 공백과 `_ ( ) -` 를 지우고 소문자로 바꾼 글자에 이 중 하나가 들어 있으면 맞음.
   * - `pattern`: 받은 이름 그대로에 대소문자를 가리지 않는 정규식으로 맞춰 봄.
   * `name` 이 null 이면 「이 회사 표에 없는 건물」 — 규칙을 멈추고 `names` 에서 찾는다.
   */
  aliases?: AppBuildingAlias[];
};

export type AppBuildingAlias = { name: string | null; contains?: string[]; pattern?: string };

const PATTERN_MAX_LENGTH = 400;
const compiled = new Map<string, RegExp | null>();

function patternOf(source: unknown): RegExp | null {
  if (typeof source !== "string" || source.length === 0 || source.length > PATTERN_MAX_LENGTH) return null;
  let regex = compiled.get(source);
  if (regex === undefined) {
    try {
      regex = new RegExp(source, "i");
    } catch {
      regex = null;
    }
    if (compiled.size > 200) compiled.clear();
    compiled.set(source, regex);
  }
  return regex;
}

function foldName(value: string): string {
  return value.replace(/\s+/g, "").replace(/[_()\-]/g, "").toLowerCase();
}

function aliasMatches(alias: AppBuildingAlias | null | undefined, raw: string, folded: string): boolean {
  if (!alias || typeof alias !== "object") return false;
  if (Array.isArray(alias.contains) && alias.contains.some((part) => typeof part === "string" && part.length > 0 && folded.includes(part))) {
    return true;
  }
  return patternOf(alias.pattern)?.test(raw) === true;
}

function own(names: unknown, key: string): string | undefined {
  if (!names || typeof names !== "object" || !Object.prototype.hasOwnProperty.call(names, key)) return undefined;
  const value = (names as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * 아무 표기로 들어온 건물 이름 → 보는 사람 언어 이름. 웹 `localizeBuildingName()` 과 같은 결과:
 * 표기 규칙에 맞으면 그 이름 → 받은 글자(그대로 · 소문자)가 표에 있으면 그 이름 → 모르면 받은 이름 그대로.
 * 표가 없거나(옛 서버 · 카탈로그 읽기 실패) 빈 회사면 받은 이름 그대로.
 */
export function localizeAppBuildingName(raw: string, table: AppBuildingNames | null | undefined): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || !table || typeof table !== "object") return trimmed;
  if (Array.isArray(table.aliases)) {
    const folded = foldName(trimmed);
    const hit = table.aliases.find((alias) => aliasMatches(alias, trimmed, folded));
    if (hit && typeof hit.name === "string") return hit.name;
  }
  return own(table.names, trimmed) ?? own(table.names, trimmed.toLowerCase()) ?? trimmed;
}
