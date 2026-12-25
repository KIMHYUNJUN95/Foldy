/**
 * 사람 이름 · 공지 제목으로 찾기(Y5-7b) — 문서 51c 「Y5-7b 에서 정한 세부」. 순수하다.
 * 가린 값(초대 코드 · 카드 번호)을 조금씩 넣어 가며 맞혀 볼 수 없게, 원래 글에 맞은 것이라도 **가린 글에 찾는 말이 남아 있을 때만** 맞은 것으로 친다.
 */

/** 띄어쓰기 · 전각 · 대소문자를 맞춘 글자. */
export const squash = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** 찾을 글 하나 — 원래 글, 가린 글(자르기 전), 답에 보이는 글. */
export type SearchText = { raw: string; masked: string; shown: string };

/**
 * 똑같은 것이 있으면 그것만, 없으면 포함하는 것(자리 번호).
 * `safeWanted` 는 찾는 말에서 초대 코드를 지운 것 — 코드가 흔한 말(「WELCOME」)이어도 그 말이 **통째로** 든 물음은 맞고, 조각은 맞지 않는다.
 */
export function matchVisible(list: readonly SearchText[], wanted: string, safeWanted: string): number[] {
  const [key, safeKey] = [squash(wanted), squash(safeWanted)];
  const hits = (same: (text: string, part: string) => boolean) =>
    list.flatMap((item, index) => ((same(squash(item.raw), key) && same(squash(item.masked), safeKey)) || same(squash(item.shown), key) ? [index] : []));
  const exact = hits((text, part) => text === part);
  return exact.length > 0 ? exact : hits((text, part) => text.includes(part));
}
