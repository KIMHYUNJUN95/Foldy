// 떠 있는 유라의 그림을 웹 그림(src/components/ai/yura-art.ts)에서 뽑는다 — 손으로 옮기지 않는다.
// 앱은 큰 그림(물방울 4개)의 두 얼굴만 쓴다: 평소(idle) · 기다리는 손님이 있을 때(alert). 웹의 움직임용 class 는 앱에서 뜻이 없어 뗀다.

/** 앱이 쓰는 얼굴: 앱 키 → 웹 상태. */
const FACES = { idle: 'idle', alert: 'alert' };

/** @param {{ large: Record<string, string> }} art 웹의 `YURA_ART`. */
export function buildYuraArt(art) {
  return Object.fromEntries(
    Object.entries(FACES).map(([key, state]) => [
      key,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${art.large[state].replace(/ class="[^"]*"/g, '')}</svg>`,
    ]),
  );
}

/** @param {Record<string, string>} faces */
export function renderYuraArt(faces) {
  return (
    `// 자동 생성 — 웹 유라 그림(src/components/ai/yura-art.ts)에서 뽑은 것. 손으로 고치지 않는다(npm run gen:yura).\n` +
    `export const yuraArt = ${JSON.stringify(faces, null, 2)} as const;\n`
  );
}
