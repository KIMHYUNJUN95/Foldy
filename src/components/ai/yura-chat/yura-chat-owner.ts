// 「유라에게 묻기」의 사람 · 회사(`owner`) 바뀜과 끝남을 알리는 자리 — 화면 쪽 알림판일 뿐, 주인 표시(`"사람:회사"`)를 만드는 함수는
// 여기 없다: `src/lib/ai-yura/chat/chat-model.ts` 의 `yuraChatOwnerKey` 가 원본이고(서버 액션과 같이 쓴다 — 서버가 화면 폴더를
// 불러오지 않게) 이 파일은 화면 코드가 한 곳에서 받도록 다시 내보내기만 한다.
// 셸 묶음에 들어가는 얇은 조각(yura-float.tsx · yura-chat-entry.ts)이 부르므로 아무것도 불러오지 않는다. 채팅 저장소
// (yura-chat-store.ts)는 처음 열릴 때(또는 채팅만 붙는 조각이 붙을 때)에야 받아지고, 받아지면 여기를 듣는다: 사람 · 회사가 바뀌는
// 순간 지난 사람 것을 버린다. 유라도 채팅도 안 보이는 사람(AI 꺼진 회사)으로 바뀌어도 불린다 — A → B → A 로 돌아왔을 때 저절로 열리지 않게.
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
 * 더는 물을 수 없다 — 서버가 제대로 답했는데 유라도 안 보이고 물을 수도 없을 때(200 + `visible:false, chat:false`: AI 를 껐다 ·
 * 회사에서 빠졌다 — `yuraChatShouldEnd`). 채팅을 닫고 흐르던 답도 끊는다: 다시 켜도 저절로 열리지 않는다.
 * 조회 실패(503 등)나, 유라만 안 보이게 된 경우(단계가 내려갔지만 회사 AI 는 켜짐 — 메뉴 줄로 계속 묻는다)로는 부르지 않는다.
 */
export function endYuraChat() {
  enders.forEach((fn) => fn());
}

export function onYuraChatEnd(fn: () => void) {
  enders.add(fn);
}
