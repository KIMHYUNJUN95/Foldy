import { describe, expect, it } from "vitest";

import { AI_TEST_DEFAULT_QUESTIONS } from "@/lib/ai/test-questions";
import { forbiddenTopicsOf } from "@/lib/ai/decide";
import { assistTopicFlags, isGeneralLuggageQuestion } from "@/lib/guest-messages/ai-assist-model";

/** 51 §3-1 (2026-12-25) — 짐은 「정해진 보관 규칙을 묻는 글」만 금지에서 뺀다. 애매하면 직원. */
describe("짐 — 일반 안내와 그날 사정 가르기", () => {
  it.each([
    "Can we leave our luggage after check-out?",
    "Is it possible to store our bags before check-in?",
    "Do you offer luggage storage?",
    "Could we keep our suitcases somewhere once we check out?",
    "Where can we store our luggage until check-in?",
    "체크아웃 후에 짐을 맡길 수 있나요?",
    "체크인 시간 전에 캐리어를 보관할 수 있을까요?",
    "짐 보관 되나요?",
    "チェックアウト後に荷物を預けられますか？",
    "チェックインまでスーツケースを置いておけますか？",
    "退房后可以寄存行李吗？",
    "Hi Mia, is there anywhere we can put our bags before we can check in?",
    "안녕하세요, 혹시 체크아웃 후에도 짐을 맡길 수 있을까요?",
    "すみません、チェックイン時間前に荷物を預かっていただくことは可能でしょうか？",
    "Is luggage storage available before check-in and after check-out?",
    "Good morning! Do you have luggage storage after check-out?",
    "체크인 전에 짐만 맡길 수 있을까요?",
    "짐 보관 서비스 이용할 수 있나요?",
    "チェックイン前に荷物だけ預けることはできますか？",
    "チェックアウト後に荷物を預けるサービスはありますか？",
    "请问可以在入住前寄存行李吗",
    "Will we be able to leave our luggage after check-out?",
    "チェックアウト後、荷物はどこに預けられますか？",
  ])("일반 안내: %s", (text) => {
    expect(isGeneralLuggageQuestion(text)).toBe(true);
    expect(forbiddenTopicsOf(text)).toEqual([]);
  });

  it.each([
    "Can I leave my luggage?",
    "We just arrived, can we leave our luggage before check-in?",
    "Can we store our bags in the room before check-in?",
    "Can we leave our luggage after check-out until 6pm?",
    "Can we leave our luggage after check-out tomorrow?",
    "Can we leave our bags for two days after check-out?",
    "The lockers are full, can we store our luggage after check-out?",
    "We left our luggage after check-out, is that okay?",
    "Can we ship our luggage to you before check-in?",
    "Can we get a late check-out or luggage storage?",
    "Is luggage storage free after check-out?",
    "We will leave our luggage after check-out.",
    "Can someone help carry our suitcases after check-in?",
    "지금 체크인 전에 짐을 맡길 수 있나요?",
    "체크인 전에 방에 짐을 넣어도 되나요?",
    "체크아웃 후 두 시까지 캐리어 보관 가능한가요?",
    "체크인 전에 짐을 택배로 보내도 되나요?",
    "짐 보관하러 왔는데 어디에 두면 되나요?",
    "We came for luggage storage, where do we go?",
    "오늘 체크아웃 후에 짐 맡길 수 있나요?",
    "本日チェックイン前に荷物を預けられますか？",
    "チェックアウト後、夕方まで荷物を預けられますか？",
    "荷物を部屋に置けますか？",
    "明天退房后可以寄存行李吗？",
    "可以把行李放在房间里吗？",
    // 목록에 없는 사정 — 아는 말만 허용하므로 새 표현도 직원에게 간다.
    "짐 보관했는데 없어졌어요. 확인 가능한가요?",
    "My suitcase is missing, can you check storage after check-out?",
    "짐 보관함이 안 열려요. 어떻게 하나요?",
    "짐 보관함에 자리가 없는데 어디에 두나요?",
    "The lockers are not available, can we store our luggage after check-out?",
    "荷物預かりの場所が開きません。どうすればいいですか？",
    "行李寄存处打不开，可以怎么办？",
    "Can we access the unit before check-in to drop our bags?",
    "체크인 전에 객실에 짐을 두고 가도 되나요?",
    "チェックイン前に客室に荷物を置けますか？",
    "入住前可以把行李放在客房吗？",
    "Can we leave our luggage before check-in? We are waiting outside.",
    "We are here, can we leave our luggage before check-in?",
    "체크인 전에 짐 맡길 수 있나요? 숙소 앞이에요",
    "入住前可以寄存行李吗？我们在楼下",
    "Can we store our luggage after check-out for a month?",
    "Can we store our luggage after check-out this weekend?",
    "Can we store our luggage after check-out until half past two?",
    "체크아웃 후 짐을 일주일 보관할 수 있나요?",
    "체크아웃 후 짐을 한 시간 보관할 수 있나요?",
    "チェックアウト後に荷物を一週間預けられますか？",
    "退房后行李可以寄存两天吗？",
    "짐 보관 중인데 언제 가지러 가면 되나요?",
    "Can we store luggage after check-out and add a guest?",
    "Can we leave our bags after check-out and stay an additional day?",
    "체크아웃 후 짐 맡길 수 있나요? 수건도 더 주세요",
    "退房后可以寄存行李吗？可以多住一天吗？",
    "Can we check in before check-in time and leave our luggage?",
    "체크인 전에 입실 가능한가요? 짐 보관도 되나요?",
    // 아는 말끼리만으로 다른 이야기를 하는 꼴.
    "Can we leave after check-out time? We have so much luggage.",
    "Can we keep the airbnb after check-out for our luggage?",
    "Where is our luggage? We put it in the lobby after check-out.",
    "We put our bags there after check-out. Where is it?",
    "荷物がありません。荷物預かりの場所はどこですか？",
    "チェックアウト後、荷物はどこにありますか？",
    "我的行李在哪里？退房后放在酒店的",
    "Can we leave our bags in the house before check-in?",
    "Can we be in the house first before check-in and leave our luggage?",
    "체크인 전에 숙소에 짐을 두고 가도 되나요?",
    "チェックイン前に宿に荷物を置いてもいいですか？",
    "入住前可以把行李放在民宿吗？",
    "We are in the lobby, can we leave our luggage before check-in?",
    "We are there, can we leave our luggage before check-in?",
    "我们在酒店，入住前可以寄存行李吗？",
    "ロッカーがありませんが、チェックアウト後に荷物を預けられますか？",
    "荷物預かりの場所に荷物を置くことができません。どうすればいいですか？",
    "Can you drop off our bags at the hotel after check-out?",
    "Can you drop off our bags after check-out?",
    "체크아웃 후에 짐을 호텔로 해 주실 수 있나요? 보관이요",
    "We will be there in the morning, can we leave our luggage before check-in?",
    "Can we leave our luggage in the evening after check-out?",
    "Can we be there before check-in time? We want to leave our bags.",
    "Do you have my bag? It should be in the luggage storage.",
    "Is my bag in the luggage storage?",
    "Do you have our luggage in storage after check-out?",
    "체크인 전에 이용할 수 있나요? 짐을 두고 싶은데요",
    "荷物預かりの荷物はどこですか？",
  ])("직원에게: %s", (text) => {
    expect(isGeneralLuggageQuestion(text)).toBe(false);
    expect(forbiddenTopicsOf(text)).toContain("day_dependent");
  });

  it("직원이 쓰는 초안의 「확인 필요」는 그대로다(49 §4)", () => {
    expect(assistTopicFlags("Can we leave our luggage after check-out?").dayDependent).toBe(true);
    expect(assistTopicFlags("체크아웃 후에 짐을 맡길 수 있나요?").dayDependent).toBe(true);
    expect(assistTopicFlags("Where can I buy a suitcase?").dayDependent).toBe(false);
  });

  it("시험 채팅 기본 질문의 짐은 일반 안내다", () => {
    const luggage = AI_TEST_DEFAULT_QUESTIONS.find((question) => question.key === "luggage")!;
    for (const text of Object.values(luggage.text)) expect(isGeneralLuggageQuestion(text), text).toBe(true);
  });
});

describe("charge — 요금과 충전", () => {
  it.each(["Do you have a phone charger?", "Are there chargers in the room?", "It is fully charged", "I have fully charged but it’s still dark", "Can I charge my phone in the lounge?", "Where can we charge an EV?", "Can I charge my iPhone?", "I will not turn on the heater", "We did not turn on the AC", "Do not turn on the AC?"])("충전: %s", (text) => {
    expect(assistTopicFlags(text).sensitive).toBe(false);
  });

  it.each(["Is there an extra charge?", "Why was my card charged twice?", "Do you charge for parking?", "What are these charges?", "The device won't turn on", "It is still not turned on", "The tablet is not charging", "The charger is broken", "Why was I charged a device?", "They charged the camera and my card is wrong", "I was fully charged, please explain", "My card has been fully charged!", "I have been fully charged.", "The key won't work from outside", "I was fully charged twice", "They fully charged the amount", "Is the charger extra?", "Do you charge a phone deposit?", "Why did you charge a battery fee?", "You charged the device rental twice", "Do you charge an EV fee?", "Can you charge my watch rental to the card?", "I was fully charged for the stay", "The charger won't work", "Can't turn the heater on", "The lights don't turn on", "The AC isn’t turning on"])("요금 · 고장: %s", (text) => {
    expect(assistTopicFlags(text).sensitive).toBe(true);
  });
});
