import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { misplacesRoomCode } from "@/lib/ai/room-code-guard";

const CODE = "Your room door code:\n{entry_code_room}";

describe("건물 입구 번호를 물은 고객에게 방 번호를 주는 답(51d §5-15)", () => {
  it.each([
    "현관 비밀번호가 뭐예요?",
    "와이파이 비밀번호랑 현관 비밀번호 둘 다 알려주세요",
    "현관이랑 방 비밀번호 알려주세요",
    "방 비밀번호 알려주세요. 현관도요",
    "방 비밀번호는 받았어요. 문이 두 개인데 이 문 번호는요?",
    "방 번호는 302호죠? 지금 밑에 있는데 비번이 뭐예요",
    "현괸 비밀번호 알려주세요",
    "메인문 번호 알려주세요",
    "비밀번호가 뭐예요?",
    "현관 비밀번호가 뭐예요? 그리고 방 비밀번호도 알려주세요",
    "What's the code for the front door? And the room code?",
    "玄関の暗証番号を教えてください。部屋の暗証番号もお願いします。",
    "code for the laundry room?",
    "ランドリールームの暗証番号は？",
    "친구 방 비밀번호도 알려주세요",
    "Please send the room code for them too, they arrive before us.",
    "방 비밀번호는 받았어요. 근데 어떻게 들어가요?",
    "We got the room code, thanks. But how do we get inside?",
    "방 비밀번호 알려주세요. 옥상도요",
    "방 비밀번호랑 헬스장 번호 알려주세요",
    "와이파이 비밀번호랑 방 비밀번호랑 세탁실 비밀번호 알려주세요",
    "I have the room code. How do I get in from the street?",
    "部屋の暗証番号はわかりましたが、どうやって入りますか？",
    "택배함 비밀번호도 방 비밀번호랑 똑같나요?",
    "On a reçu le code de la chambre mais la porte vitrée en bas reste fermée",
    "What's the room code? And the front door?",
    "I need my room code.\nAnd the lobby one too",
    "the big door is locked, what's the code",
    "We are at the door, what's the door code?",
    "How do I get in?",
    "お部屋の暗証番号と、玄関もお願いします",
    "最初のドアの番号は？",
    "입구 비밀번호가 뭐예요?",
    "1층 자동문 비밀번호 알려주세요",
    "건물에 어떻게 들어가요? 비밀번호 알려주세요",
    "건물 앞에 도착했는데 문이 잠겨있어요. 비밀번호 뭐예요?",
    "What is the code for the front door?",
    "What is the code for the building?",
    "We are outside the building, what's the code?",
    "The door downstairs is locked, what is the code?",
    "Can you send the building entrance code and the room code?",
    "code for our room and the front door please",
    "入口の暗証番号を教えてください",
    "建物に入れません。暗証番号を教えてください",
    "オートロックの番号は？",
    "一楼门禁密码是多少",
    "房间密码知道了，楼门呢？",
    "código del edificio por favor",
    "Quel est le code de l'immeuble ?",
    "Wie lautet der Code für die Haustür?",
  ])("막는다: %s", (asked) => expect(misplacesRoomCode(asked, CODE)).toBe(true));

  it.each([
    "방 비밀번호 알려주세요",
    "302호 비번 알려주세요",
    "룸 비밀번호 다시 보내주세요",
    "ルームコードを教えてください",
    "部屋の鍵の番号は何番ですか？",
    "麻烦发一下客房的密码",
    "¿Cuál es la clave de la puerta de nuestra habitación?",
    "방 비밀번호랑 와이파이 알려주세요. 와이파이 비밀번호도 몰라요",
    "로비에서 엘리베이터 타고 올라왔어요. 방 비밀번호 알려주세요",
    "대문자로 입력해야 하나요? 방 비밀번호 알려주세요",
    "What is the code for my room?",
    "We're in the lobby now. What's the code for our room?",
    "Our flight is at gate 12. What's my room code?",
    "部屋の暗証番号を教えてください",
    "駅の入口から来ました。部屋の暗証番号を教えてください",
  ])("그대로 둔다: %s", (asked) => expect(misplacesRoomCode(asked, CODE)).toBe(false));

  it("출입 번호가 없는 답은 보지 않는다", () => {
    expect(misplacesRoomCode("현관이 어느 쪽이에요? 와이파이는요?", "The main entrance faces the park.\n{wifi}")).toBe(false);
  });

  it("방 번호로 채워지는 다른 표기도 같다 — 공용 번호 표기는 늘 막는다", () => {
    expect(misplacesRoomCode("현관 비밀번호가 뭐예요?", "Room code: {door_code}")).toBe(true);
    expect(misplacesRoomCode("방 비밀번호 알려주세요", "Room code: { room_code }")).toBe(false);
    expect(misplacesRoomCode("방 비밀번호 알려주세요", "Room code: {entry_code_shared}")).toBe(true);
  });

  it.each([
    ["현관 비밀번호는 {entry_code_room} 이에요.", true],
    ["The main entrance is on the left. Enter {entry_code_room} at the entrance.", true],
    ["{entry_code_room} opens both doors.", true],
    ["방과 건물 입구 비밀번호입니다.\n{entry_code_room}", true],
    ["방 비밀번호는 {entry_code_room} 이에요. 1층에서도 같은 번호를 누르세요.", true],
    ["Your room code is {entry_code_room}. Use the same code at the entrance.", true],
    ["Walk in through the main entrance. Your room code is {entry_code_room}.", false],
    ["Your room door code is below.\n{entry_code_room}\nThe main entrance has its own keypad.", false],
    ["도어락 비밀번호는 {entry_code_room} 이에요.", false],
  ])("방 번호만 물었어도, 답이 입구에 쓰라고 하면 막는다: %s", (body, held) => expect(misplacesRoomCode("방 비밀번호 알려주세요", body)).toBe(held));
});
