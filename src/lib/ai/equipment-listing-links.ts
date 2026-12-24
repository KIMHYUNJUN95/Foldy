/**
 * Beds24 가 아는 「객실 ↔ 에어비앤비 리스팅」을 룸 링크와 맞추는 순수 규칙(docs/product/51a §10-18). DB · 네트워크를 모른다.
 *
 * 룸 링크가 비어 있는 객실만 채운다 — 사람이 넣은 번호는 바꾸지 않는다. 같은 리스팅을 룸 링크와 Beds24 가 **다른 실제 객실**에
 * 붙여 두었으면 어느 쪽이 맞는지 정하지 않고 `mismatched` 로 돌려준다(그 리스팅은 설비를 채우지 않는다).
 */
export type Beds24RoomListing = { externalPropertyId: string; externalRoomId: string; listingId: string };

const LISTING_ID = /^\d{4,24}$/;
const digits = (value: unknown): string | null => {
  // 리스팅 번호는 19자리도 있다 — 안전한 정수 밖의 숫자는 이미 자릿수를 잃었으므로 받지 않는다.
  const text = typeof value === "string" ? value.trim() : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
  return /^\d{1,24}$/.test(text) ? text : null;
};
const list = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object") : [];

/** `GET /channels/settings?channel=airbnb` 응답 — `data[].properties[].roomTypes[]` 의 번호만 읽는다(안내 글 · 요금 설정은 보지 않는다). */
export function readBeds24RoomListings(json: unknown, externalPropertyId: string): Beds24RoomListing[] {
  const out: Beds24RoomListing[] = [];
  for (const channel of list((json as { data?: unknown } | null)?.data)) {
    if (channel.channel !== undefined && channel.channel !== "airbnb") continue;
    for (const property of list(channel.properties)) {
      // 물은 숙소의 객실만 — 다른 숙소가 섞여 와도 잇지 않는다.
      if (property.id !== undefined && digits(property.id) !== externalPropertyId) continue;
      for (const room of list(property.roomTypes)) {
        if (room.enabled === false) continue;
        const externalRoomId = digits(room.id);
        const listingId = digits(room.airbnbListingId);
        if (externalRoomId && listingId && LISTING_ID.test(listingId)) out.push({ externalPropertyId, externalRoomId, listingId });
      }
    }
  }
  return out;
}

export type ListingLinkPlan = {
  /** 룸 링크 줄이 없는 객실 → 새 줄. */
  insert: Array<{ roomId: string; listingId: string }>;
  /** 줄은 있는데 리스팅 번호가 빈 객실 → 번호만. */
  fill: Array<{ roomId: string; listingId: string }>;
  mismatched: Set<string>;
  /** 룸 링크와 Beds24 가 같은 객실이라고 하는 리스팅. */
  matched: Set<string>;
};

export function planListingLinks(input: {
  /** `group` = 실제 객실(같은 방을 여러 판매 유닛이 나눠 팔면 같은 값). */
  rooms: ReadonlyArray<{ id: string; externalPropertyId: string | null; externalRoomId: string | null; group: string }>;
  /** `hostUrl` = 사람이 적은 주소. 번호를 못 뽑은 주소가 있으면 그 줄은 채우지 않는다. */
  links: ReadonlyArray<{ roomId: string; listingId: string | null; hostUrl?: string | null }>;
  beds24: readonly Beds24RoomListing[];
}): ListingLinkPlan {
  const roomOf = new Map(input.rooms.flatMap((room) => (room.externalPropertyId && room.externalRoomId ? [[`${room.externalPropertyId}/${room.externalRoomId}`, room] as const] : [])));
  const groupOf = new Map(input.rooms.map((room) => [room.id, room.group]));
  const linkOf = new Map(input.links.map((link) => [link.roomId, link]));
  const groups = (pairs: ReadonlyArray<readonly [string, string]>) => {
    const out = new Map<string, Set<string>>();
    for (const [listingId, group] of pairs) out.set(listingId, (out.get(listingId) ?? new Set()).add(group));
    return out;
  };
  const known = input.beds24.flatMap((entry) => {
    const room = roomOf.get(`${entry.externalPropertyId}/${entry.externalRoomId}`);
    return room ? [{ room, listingId: entry.listingId }] : [];
  });
  const ours = groups(input.links.flatMap((link) => (link.listingId && groupOf.has(link.roomId) ? [[link.listingId, groupOf.get(link.roomId) as string] as const] : [])));
  const theirs = groups(known.map((entry) => [entry.listingId, entry.room.group] as const));

  const plan: ListingLinkPlan = { insert: [], fill: [], mismatched: new Set(), matched: new Set() };
  const taken = new Set<string>();
  for (const { room, listingId } of known) {
    const mine = ours.get(listingId);
    if (mine) {
      const same = [...mine].some((group) => theirs.get(listingId)?.has(group));
      (same ? plan.matched : plan.mismatched).add(listingId);
      continue;
    }
    const link = linkOf.get(room.id);
    if (link?.listingId || link?.hostUrl || taken.has(room.id)) continue;
    taken.add(room.id);
    (link ? plan.fill : plan.insert).push({ roomId: room.id, listingId });
  }
  return plan;
}
