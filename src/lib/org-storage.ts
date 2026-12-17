/**
 * 회사에 묶인 브라우저 저장 값의 키 규칙(PMS 0-B, 2026-12-07).
 *
 * - 회사 데이터를 담는 값은 `foldy:org:<회사 id>:<키>` 에 둔다 — 한 기기에서 회사를 바꿔도 다른 회사 값을 읽지 않는다.
 * - 예전 키(회사 이름 없음)는 처음 읽을 때 **지금 회사 키로 한 번 옮기고** 지운다(쓰던 값이 사라지지 않게).
 * - 회사를 바꿀 때 `clearOrgScopedStorage()` 가 회사 키 + 회사에 묶인 옛 키를 지운다. 화면 접힘 같은 기기 설정은 남긴다.
 * - 모든 접근은 try/catch — 사파리 비공개 창 · 가득 참에서도 화면은 멀쩡해야 한다.
 * 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-B · 저장 키 규칙」
 */

export type OrgStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export const ORG_STORAGE_PREFIX = "foldy:org:";

export function orgKey(organizationId: string, key: string): string {
  return `${ORG_STORAGE_PREFIX}${organizationId}:${key}`;
}

/**
 * 회사 데이터인데 회사 이름 없이 저장되던(또는 짧게 살아 그대로 둔) 키 — 회사를 바꿀 때 지운다.
 * 손님 메시지 초안(`foldy:gm-drafts:v1`)은 안쪽 키가 이미 `회사 id : 사용자 id : 대화 id` 라 섞이지 않아 지우지 않는다(돌아오면 이어 쓰기).
 */
const ORG_BOUND_KEYS: readonly string[] = [
  "foldy.cleaning.manualBuilding",
  "stayops.ops-sales-excluded.v2",
  "foldy-linen-just-saved",
  "stayops:swipe-snapshots",
];
const ORG_BOUND_PREFIXES: readonly string[] = [ORG_STORAGE_PREFIX, "taskDraft:", "linen-draft:"];

export function browserLocalStorage(): OrgStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function browserSessionStorage(): OrgStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readOrgItem(
  storage: OrgStorage | null,
  organizationId: string,
  key: string,
  legacyKey?: string,
): string | null {
  if (!storage) return null;
  try {
    const scoped = orgKey(organizationId, key);
    const value = storage.getItem(scoped);
    if (!legacyKey) return value;
    const legacy = storage.getItem(legacyKey);
    if (legacy === null) return value;
    if (value !== null) {
      storage.removeItem(legacyKey);
      return value;
    }
    // 새 키에 먼저 쓰고, 성공한 뒤에만 옛 키를 지운다 — 가득 참이면 옛 값이 남아 다음에 다시 옮긴다.
    try {
      storage.setItem(scoped, legacy);
    } catch {
      return legacy;
    }
    storage.removeItem(legacyKey);
    return legacy;
  } catch {
    return null;
  }
}

export function writeOrgItem(storage: OrgStorage | null, organizationId: string, key: string, value: string): void {
  if (!storage) return;
  try {
    storage.setItem(orgKey(organizationId, key), value);
  } catch {
    // 가득 참 · 막힘 — 이번 화면은 그대로 된다.
  }
}

export function removeOrgItem(storage: OrgStorage | null, organizationId: string, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(orgKey(organizationId, key));
  } catch {
    // 막힘 — 지울 수 없으면 둔다.
  }
}

function clearOne(storage: OrgStorage): void {
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key === null) continue;
    if (ORG_BOUND_KEYS.includes(key) || ORG_BOUND_PREFIXES.some((prefix) => key.startsWith(prefix))) doomed.push(key);
  }
  for (const key of doomed) storage.removeItem(key);
}

/** 회사를 바꿀 때 — 회사 키와 회사에 묶인 옛 키만 지운다. 기본은 이 브라우저의 localStorage · sessionStorage. */
export function clearOrgScopedStorage(
  storages: ReadonlyArray<OrgStorage | null> = [browserLocalStorage(), browserSessionStorage()],
): void {
  for (const storage of storages) {
    if (!storage) continue;
    try {
      clearOne(storage);
    } catch {
      // 한 저장소가 막혀도 다른 저장소는 정리한다.
    }
  }
}
