/**
 * 유라 수리 · 분실물 · 주문 · 불만 · 리뷰의 위치 풀이(Y5-5) — 문서 51c 「Y5-5 에서 정한 세부」의 「위치」.
 * 순수하다(DB · 네트워크 없음). 읽기는 `chat/requests-loaders.ts` 가 한다.
 *
 * 화면의 이름 정규화(`getCanonicalPropertyName`)는 회사 1번 이름의 부분 일치라, 다른 회사의 서로 다른 건물을 합치고 이름을 바꾼다.
 * 그래서 유라는 화면의 풀이(`resolveRequestCatalogLocation` · 방 목록의 정규화된 건물 이름)를 그대로 쓰지 않고 아래 규칙으로 푼다.
 *
 * 1. **지금 회사의 건물은 서로 합치지 않는다.** 건물의 키는 회사 데이터의 그 건물(건물 표에 이어진 숙소는 그 건물, 아니면 숙소 한 줄)이고,
 *    보여 주는 이름은 회사 데이터의 이름(건물 표의 기준 이름 · 숙소 이름)이나 기록에 저장된 이름뿐이다.
 * 2. 이름 → 건물: 먼저 일반 정규화(NFKC · 대소문자 · 공백 · `_` `-` `·`)로 회사 데이터의 이름들과 **정확히 같은지** 본다.
 * 3. 없을 때만 `getCanonicalPropertyName(이름)` 을 쓰되, 그 결과가 한 건물의 이름(회사 데이터의 이름 · 건물 표의 기준 이름)과 정확히 같을 때만 그 건물로 본다.
 *    방 목록의 건물 이름(화면 정규화의 결과)은 다른 회사의 「Kabukicho East」 와 「Kabukicho South」 를 같게 만든다 — 그래서 **그 이름을 내는 건물이 회사 안에 하나뿐일 때만** 쓴다:
 *    건물 표에 이어지지 않은 숙소는 그때 그 이름도 제 이름으로 받고(화면이 그 이름으로 저장한다) 그 이름으로 보여 준다. 둘 이상이면 쓰지 않는다.
 * 4. 후보가 둘 이상이면 묶지 않는다(저장된 이름은 그대로 · 물은 이름은 `ambiguous`).
 * 5. 방: 목록 이름과 글자가 같은 것이 먼저, 꾸밈(「Room」 · 「호」 · 「号室」)을 뗀 것이 다음, `_N` 떼기 · 표시용 이름은 앞에서 못 찾았고 하나로 정해질 때만 쓴다.
 *    목록에 따로 있는 방은 합치지 않는다 — 다만 화면이 `_N` 을 실제로 떼는 건물(`getUnsuffixedRoomKey`)이고 그 건물이 위 3 으로 하나로 정해졌으면
 *    「201」 · 「201_2」 는 목록에 둘 다 있어도 한 방이다(같은 방의 판매 단위). 「A301」 · 「301」 은 어디서나 다른 방이다.
 */
import { getCanonicalPropertyName, getUnsuffixedRoomKey } from "@/lib/room-label-normalization";
import type { ActiveRoomCatalogItem } from "@/lib/rooms";

const fold = (text: string) => text.normalize("NFKC").toLowerCase();
/** 건물 이름의 비교 키 — 일반 정규화뿐이다(회사 고유 이름표 없음). */
export const siteNameKey = (name: string) => fold(name).replace(/[\s_\-·・]+/g, "");
/** 방 이름의 글자 비교 키 — 공백만 지운다(`Dorm_1` ≠ `Dorm_2` · `201` ≠ `201_2` · `和室` ≠ `和`). */
const roomNorm = (label: string) => fold(label).replace(/\s+/g, "");
/** 꾸밈을 뗀 방 키 — 「Room 201」 「#201」 「201호」 「201号室」 → `201`. 「室」 은 「号室」 꼴에서만 뗀다. */
export const roomPlainKey = (label: string) =>
  roomNorm(label)
    .replace(/#/g, "")
    .replace(/^(?:room|rm|unit)(?=\d)/, "")
    .replace(/(?:호실|호|号室|号)$/, "");

export type PlacePropertyRow = { id: string; name: string | null; building_id: string | null };
export type PlaceBuildingRow = { id: string; key: string; canonicalName: string; otherNames: readonly string[] };
export type PlaceData = { items: readonly ActiveRoomCatalogItem[]; properties: readonly PlacePropertyRow[]; buildings: readonly PlaceBuildingRow[] };

export type SiteRoom = {
  /** 건물 안에서 방을 가르는 키(목록 이름의 글자 키 — `_N` 을 합치는 건물에서는 뗀 이름의 키). */
  key: string;
  /** 보여 주는 이름 — 표시용 이름이 건물 안에서 하나뿐이면 그것, 겹치면 목록 이름. */
  name: string;
  /** 목록 이름(합친 방은 `_N` 을 뗀 이름). */
  label: string;
  /** 이 방으로 모인 목록 이름 전부(「201」 · 「201_2」). */
  labels: string[];
  canonicals: string[];
  display: string;
  /** 화면이 이 방에 쓰는 건물 이름(`_N` 떼기 조건에만 쓴다 — 보여 주지 않는다). */
  screenProperty: string;
};
export type Site = {
  key: string;
  name: string;
  propertyIds: string[];
  rooms: SiteRoom[];
  /** 정확히 같아야 하는 이름들의 키(회사 데이터). */
  exact: Set<string>;
  /** `getCanonicalPropertyName` 결과와 견주는 이름들의 키 — 이 건물의 이름 · 건물 표의 기준 이름(숙소 줄을 못 읽은 건물만 방 목록 이름). */
  canon: Set<string>;
  /** 방 이름 앞에 붙은 건물 이름을 떼는 데 쓰는 글(접은 글). */
  texts: Set<string>;
};
export type Sites = { list: Site[]; byPropertyId: Map<string, Site> };

export function buildSites(data: PlaceData): Sites {
  const byKey = new Map<string, Site>();
  const byPropertyId = new Map<string, Site>();
  const buildings = new Map(data.buildings.map((building) => [building.id, building]));
  const ensure = (key: string, name: string): Site => {
    let site = byKey.get(key);
    if (!site) {
      site = { canon: new Set(), exact: new Set(), key, name, propertyIds: [], rooms: [], texts: new Set() };
      byKey.set(key, site);
    }
    return site;
  };
  const addNames = (site: Site, names: readonly (string | null | undefined)[]) => {
    for (const name of names) {
      const text = name?.trim();
      if (!text || !siteNameKey(text)) continue;
      site.exact.add(siteNameKey(text));
      site.texts.add(fold(text));
    }
  };
  // 방 목록의 건물 이름(화면 정규화의 결과) — 숙소마다 하나. 방이 없는 숙소는 같은 함수로 낸다.
  const catalogName = new Map<string, string>();
  for (const item of data.items) if (!catalogName.has(item.propertyId) && item.propertyName.trim()) catalogName.set(item.propertyId, item.propertyName.trim());
  /** 방 목록 이름 → 그 이름을 내는 건물들. 하나뿐일 때만 그 이름이 그 건물을 가리킨다. */
  const yields = new Map<string, Set<Site>>();
  const addYield = (name: string, site: Site) => {
    const key = siteNameKey(name);
    if (key) yields.set(key, (yields.get(key) ?? new Set<Site>()).add(site));
  };
  for (const property of data.properties) {
    const raw = property.name?.trim() ?? "";
    const building = property.building_id ? buildings.get(property.building_id) : undefined;
    let site: Site;
    if (building?.canonicalName.trim()) {
      site = ensure(`b:${building.id}`, building.canonicalName.trim());
      addNames(site, [building.canonicalName, building.key, ...building.otherNames, raw]);
    } else if (raw) {
      site = ensure(`p:${property.id}`, raw);
      addNames(site, [raw]);
    } else continue;
    site.canon.add(siteNameKey(site.name));
    if (building?.canonicalName.trim()) site.canon.add(siteNameKey(building.canonicalName));
    site.propertyIds.push(property.id);
    byPropertyId.set(property.id, site);
    addYield(catalogName.get(property.id) ?? (raw ? getCanonicalPropertyName(raw) : ""), site);
  }
  for (const item of data.items) {
    if (byPropertyId.has(item.propertyId)) continue;
    // 숙소 줄을 못 읽은 방(시험 · 드문 경우) — 방 목록의 이름이 아는 전부다.
    const name = item.propertyName.trim();
    if (!name) continue;
    const site = ensure(`c:${name}`, name);
    addNames(site, [name]);
    site.canon.add(siteNameKey(name));
    site.propertyIds.push(item.propertyId);
    byPropertyId.set(item.propertyId, site);
    addYield(name, site);
  }
  const onlyYield = (name: string, site: Site) => {
    const found = yields.get(siteNameKey(name));
    return found?.size === 1 && found.has(site);
  };
  // 건물 표에 이어지지 않은 숙소 — 방 목록 이름을 내는 건물이 이 숙소 하나뿐이면 그 이름도 제 이름이다(화면이 그 이름으로 저장하고 보여 준다).
  for (const site of byKey.values()) {
    if (!site.key.startsWith("p:")) continue;
    const id = site.propertyIds[0];
    const raw = data.properties.find((property) => property.id === id)?.name?.trim() ?? "";
    const name = (id ? catalogName.get(id) : undefined) ?? (raw ? getCanonicalPropertyName(raw) : "");
    if (!name || !onlyYield(name, site)) continue;
    addNames(site, [name]);
    site.canon.add(siteNameKey(name));
    site.name = name;
  }
  for (const item of data.items) {
    const site = byPropertyId.get(item.propertyId);
    if (!site) continue;
    // 화면이 `_N` 을 실제로 떼는 건물이고 그 건물이 하나로 정해졌을 때만 「201」 · 「201_2」 를 한 방으로 본다.
    const base = onlyYield(item.propertyName, site) ? getUnsuffixedRoomKey(item.propertyName, item.roomLabel) : item.roomLabel;
    const key = roomNorm(base);
    if (!key) continue;
    const same = site.rooms.find((room) => room.key === key);
    if (same) {
      if (!same.labels.includes(item.roomLabel)) same.labels.push(item.roomLabel);
      if (!same.canonicals.includes(item.canonicalRoomLabel)) same.canonicals.push(item.canonicalRoomLabel);
      continue;
    }
    // 합친 방의 표시용 이름은 `_N` 을 뗀 쪽이다 — 목록이 `_N` 방을 먼저 주어도 그 이름으로 보이지 않게 한다.
    const display = item.displayRoomLabel && roomNorm(item.displayRoomLabel) !== roomNorm(item.roomLabel) ? item.displayRoomLabel : base;
    site.rooms.push({ canonicals: [item.canonicalRoomLabel], display: display.trim(), key, label: base.trim(), labels: [item.roomLabel], name: base.trim(), screenProperty: item.propertyName });
  }
  for (const site of byKey.values()) {
    for (const room of site.rooms) {
      const shown = roomNorm(room.display);
      room.name = site.rooms.some((other) => other !== room && (roomNorm(other.display) === shown || other.key === shown)) ? room.label.trim() : room.display.trim();
    }
  }
  return { byPropertyId, list: [...byKey.values()] };
}

/** 이름 → 건물 후보. 하나면 그 건물, 둘 이상이면 묶지 않는다(부르는 쪽이 정한다). */
export function findSites(sites: Sites, name: string): Site[] {
  const key = siteNameKey(name);
  if (!key) return [];
  const exact = sites.list.filter((site) => site.exact.has(key));
  if (exact.length > 0) return exact;
  const canonical = siteNameKey(getCanonicalPropertyName(name));
  return canonical ? sites.list.filter((site) => site.canon.has(canonical)) : [];
}

/** 글 앞에 건물 이름이 붙어 있으면(「North House 201」) 그 건물과 나머지. 가장 긴 이름을 쓴다. 건물이 하나로 정해질 때만. */
export function splitSitePrefix(sites: readonly Site[], text: string): { site: Site; rest: string } | null {
  const folded = fold(text.trim());
  let best: { site: Site; length: number } | null = null;
  let tie = false;
  for (const site of sites) {
    for (const name of site.texts) {
      if (!folded.startsWith(`${name} `)) continue;
      if (!best || name.length > best.length) {
        best = { length: name.length, site };
        tie = false;
      } else if (name.length === best.length && best.site !== site) tie = true;
    }
  }
  if (!best || tie) return null;
  // 접은 글과 원문의 길이가 다를 수 있다(NFKC) — 원문에서 같은 접은 길이가 되는 자리를 찾는다.
  const raw = text.trim();
  let cut = 0;
  while (cut < raw.length && fold(raw.slice(0, cut)).length < best.length) cut += 1;
  return { rest: raw.slice(cut).trim(), site: best.site };
}

/** 방 이름을 맞추는 단계(앞 단계가 먼저). 각 단계는 그 건물에서 맞는 방들. */
function roomSteps(site: Site, label: string): SiteRoom[][] {
  const text = label.trim();
  const exact = roomNorm(text);
  const plain = roomPlainKey(text);
  return [
    site.rooms.filter((room) => room.key === exact || room.labels.some((own) => roomNorm(own) === exact)),
    site.rooms.filter((room) => room.canonicals.some((own) => roomNorm(own) === exact) || roomNorm(room.name) === exact),
    site.rooms.filter((room) => roomPlainKey(room.label) === plain || roomPlainKey(room.name) === plain || room.labels.some((own) => roomPlainKey(own) === plain)),
    // 약한 맞춤 — 화면과 같은 조건의 `_N` 떼기, 화면의 표시용 이름. 앞에서 못 찾았을 때만 온다.
    site.rooms.filter((room) => {
      const unsuffixed = roomPlainKey(getUnsuffixedRoomKey(room.screenProperty, text));
      return (unsuffixed !== plain && roomPlainKey(room.label) === unsuffixed) || roomPlainKey(room.display) === plain;
    }),
  ];
}
const ROOM_STEPS = 4;

/** 한 건물 안에서 방 하나로 정해지면 그 방. 처음 맞은 단계에서 둘 이상이면 정하지 않는다. */
export function findRoom(site: Site, label: string): SiteRoom | null {
  if (!roomPlainKey(label)) return null;
  for (const found of roomSteps(site, label)) if (found.length > 0) return found.length === 1 ? found[0]! : null;
  return null;
}

/** 여러 건물에서 같은 방 이름을 찾는다 — 처음 맞은 단계의 것만 모은다(글자가 같은 방이 있으면 약한 맞춤은 쓰지 않는다). */
export function findRoomsAcross(sites: readonly Site[], label: string): { site: Site; room: SiteRoom }[] {
  if (!roomPlainKey(label)) return [];
  const steps = sites.map((site) => ({ site, steps: roomSteps(site, label) }));
  for (let index = 0; index < ROOM_STEPS; index += 1) {
    const found = steps.flatMap(({ site, steps: own }) => (own[index]!.length === 1 && own.slice(0, index).every((earlier) => earlier.length === 0) ? [{ room: own[index]![0]!, site }] : []));
    if (found.length > 0) return found;
  }
  return [];
}

/** 가리기 전 위치. `siteKey` · `roomKey` 는 거르는 데만 쓰고 밖으로 나가지 않는다. `*Known` = 회사 데이터의 이름이라 그대로 내보낸다. */
export type RawPlace = { property: string | null; room: string | null; propertyKnown: boolean; roomKnown: boolean; siteKey: string | null; roomKey: string | null };
export const looseSiteKey = (name: string) => `l:${siteNameKey(name)}`;
export const looseRoomKey = (label: string) => `l:${roomPlainKey(label)}`;
export const knownRoomKey = (room: SiteRoom) => `r:${room.key}`;

/**
 * 기록 한 줄의 위치. 저장된 건물 이름이 있으면 그 건물 안에서만 방을 찾는다(방 번호만 보고 다른 건물로 풀지 않는다).
 * 없으면 방 이름 칸에서 찾는다: 건물 이름 그대로 · 「건물 방」 · 회사 전체에서 하나뿐인 방. 못 정하면 적힌 글 그대로 둔다.
 */
export function resolveStoredPlace(sites: Sites, roomLabel: string | null, storedProperty: string | null, buildingOnly = false): RawPlace {
  const stored = storedProperty?.trim() || null;
  let label = (roomLabel ?? "").trim();
  if (label === "-") label = "";
  const inSite = (site: Site, text: string): RawPlace => {
    const base = { property: site.name, propertyKnown: true, siteKey: site.key };
    if (buildingOnly || !text || site.exact.has(siteNameKey(text))) return { ...base, room: null, roomKey: null, roomKnown: false };
    const room = findRoom(site, text);
    return room ? { ...base, room: room.name, roomKey: knownRoomKey(room), roomKnown: true } : { ...base, room: text, roomKey: looseRoomKey(text), roomKnown: false };
  };
  if (stored !== null) {
    const found = findSites(sites, stored);
    if (fold(label).startsWith(`${fold(stored)} `)) label = label.slice(stored.length).trim();
    if (found.length === 1) {
      const split = splitSitePrefix([found[0]!], label);
      return inSite(found[0]!, split ? split.rest : label);
    }
    const base = { property: stored, propertyKnown: false, siteKey: looseSiteKey(stored) };
    if (buildingOnly || !label || siteNameKey(label) === siteNameKey(stored)) return { ...base, room: null, roomKey: null, roomKnown: false };
    return { ...base, room: label, roomKey: looseRoomKey(label), roomKnown: false };
  }
  if (!label) return { property: null, propertyKnown: false, room: null, roomKey: null, roomKnown: false, siteKey: null };
  const whole = findSites(sites, label);
  if (whole.length === 1) return inSite(whole[0]!, "");
  const split = splitSitePrefix(sites.list, label);
  if (split) return inSite(split.site, split.rest);
  const across = buildingOnly ? [] : findRoomsAcross(sites.list, label);
  if (across.length === 1) return { property: across[0]!.site.name, propertyKnown: true, room: across[0]!.room.name, roomKey: knownRoomKey(across[0]!.room), roomKnown: true, siteKey: across[0]!.site.key };
  return { property: null, propertyKnown: false, room: buildingOnly ? null : label, roomKey: buildingOnly ? null : looseRoomKey(label), roomKnown: false, siteKey: null };
}

export type AskedProperty = { kind: "one"; keys: string[]; name: string } | { kind: "ambiguous"; names: string[] } | { kind: "none" };

/** 사람이 물은 건물 이름 → 건물. `loose` = 기록에 적힌(가려지지 않은) 목록 밖 이름들. 저장된 이름과 같은 순서로 푼다. */
export function resolveAskedProperty(sites: Sites, loose: readonly string[], asked: string): AskedProperty {
  const found = findSites(sites, asked);
  if (found.length > 0) {
    const names = [...new Set(found.map((site) => site.name))].sort((left, right) => left.localeCompare(right));
    // 이름까지 같은 건물들은 사람이 가를 수 없다 — 함께 본다.
    return names.length === 1 ? { keys: found.map((site) => site.key), kind: "one", name: names[0]! } : { kind: "ambiguous", names };
  }
  const key = siteNameKey(asked);
  const name = key ? loose.find((candidate) => siteNameKey(candidate) === key) : undefined;
  return name === undefined ? { kind: "none" } : { keys: [looseSiteKey(name)], kind: "one", name };
}
