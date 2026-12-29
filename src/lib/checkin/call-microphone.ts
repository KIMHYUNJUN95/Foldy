// 통화 마이크의 수명 — 통화가 끝나면 어느 단계의 마이크든 끈다.
// LiveKit 의 `disconnect()` 는 방에 실린 것만 끈다. 허락 창이 떠 있는 사이 끝난 통화는 나중에 허락한 마이크를 방에 실으려고 15초까지 켜 둔다.

type Microphone = { stop: () => void };
type LocalMicrophones<Args extends unknown[], T extends Microphone> = { createTracks: (...args: Args) => Promise<T[]> };

/** `setMicrophoneEnabled` 를 부르기 전에 건다(그 함수가 `createTracks` 로 마이크를 연다). 돌려준 함수를 통화가 끝날 때 부른다. */
export function holdMicrophone<Args extends unknown[], T extends Microphone>(local: LocalMicrophones<Args, T>): () => void {
  const open = local.createTracks.bind(local);
  const held = new Set<T>();
  let ended = false;
  local.createTracks = async (...args) => {
    const tracks = await open(...args);
    if (ended) {
      for (const track of tracks) track.stop();
      throw new Error("call-ended");
    }
    for (const track of tracks) held.add(track);
    return tracks;
  };
  return () => {
    ended = true;
    for (const track of held) track.stop();
    held.clear();
  };
}
