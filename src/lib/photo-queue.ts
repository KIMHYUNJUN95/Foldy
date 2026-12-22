// 여러 품목에서 동시에 골라도 원본 비트맵을 한 장만 펼친다.
let tail = Promise.resolve();

export function queuePhoto<T>(work: () => Promise<T>): Promise<T> {
  const result = tail.then(work);
  tail = result.then(() => undefined, () => undefined);
  return result;
}
