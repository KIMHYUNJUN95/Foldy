// 지금 사람 · 회사(`owner`)를 셸이 알리는 자리 — 셸 묶음에 들어가는 얇은 진입(yura-float.tsx)이 부르므로 아무것도 불러오지 않는다.
// 채팅 저장소(yura-chat-store.ts)는 열릴 때에야 받아지고, 받아지면 여기를 듣는다: 사람 · 회사가 바뀌는 순간 지난 사람 것을 버린다.
// 유라가 안 보이는 사람(스태프 · AI 꺼진 회사)으로 바뀌어도 불린다 — 그래야 A → B → A 로 돌아왔을 때 저절로 열리지 않는다.

// 주인 표시 함수는 서버와 같이 쓰는 chat-model 에 있다(서버 액션이 화면 폴더를 불러오지 않게) — 여기서는 다시 내보내기만.
export { yuraChatOwnerKey } from "@/lib/ai-yura/chat/chat-model";

let owner: string | null = null;
const listeners = new Set<(owner: string) => void>();

export function setYuraChatOwner(next: string) {
  if (next === owner) return;
  owner = next;
  listeners.forEach((fn) => fn(next));
}

/** 듣기 시작한다. 이미 알려진 사람이 있으면 바로 한 번 부른다. */
export function onYuraChatOwner(fn: (owner: string) => void) {
  listeners.add(fn);
  if (owner !== null) fn(owner);
}

const enders = new Set<() => void>();

/**
 * 유라가 내려갔다 — 서버가 제대로 답한 숨김(200 + `visible:false`: AI 를 껐다 · 권한이 회수됐다)이거나 셸이 먼저 거른 경우.
 * 채팅을 닫고 흐르던 답도 끊는다: 다시 보이게 돼도(AI 다시 켬) 저절로 열리지 않는다. 조회 실패(503 등)로는 부르지 않는다.
 */
export function endYuraChat() {
  enders.forEach((fn) => fn());
}

export function onYuraChatEnd(fn: () => void) {
  enders.add(fn);
}
