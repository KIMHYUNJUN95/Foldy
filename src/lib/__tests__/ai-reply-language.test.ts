import { describe, expect, it } from "vitest";
import { replyLanguage, writtenLanguage } from "@/lib/ai/reply-language";

describe("고객이 쓴 글의 언어", () => {
  it.each([
    ["흡연 가능한 방은 없나요?", "ko"],
    ["WiFi 비밀번호가 뭐예요?", "ko"],
    ["Re: You have a message from Harbor Stay Apartment Hotel\n주차 되나요?\nSent from my iPhone", "ko"],
    ["駐車場はありますか？", "ja"],
    ["チェックインは可能？ Wi-Fi password", "ja"],
    ["Where can I find the wifi password?", "en"],
    ["Is 이즈미 빌딩 the right place for the taxi?", "en"],
    ["Can we meet at たこ焼き shop near the building?", "en"],
    // 숙소 영어 낱말이 섞인 한국어 · 일본어.
    ["early check-in 가능한가요?", "ko"],
    ["Late check out 되나요? early check in도요", "ko"],
    ["door code 안돼요", "ko"],
    ["301호 room key door code 뭐예요", "ko"],
    ["check in code 주세요", "ko"],
    ["early check in できますか", "ja"],
    ["late check out可能ですか？", "ja"],
    // 짧은 영어 질문.
    ["Can I check in early?", "en"],
    ["Is there parking?", "en"],
    ["The door code doesn't work", "en"],
    ["I can't open the door", "en"],
    ["Hello, we have arrived", "en"],
    ["No hot water", "en"],
    ["What's the address?", "en"],
    ["Hi I'm 김민수, arriving 3pm tomorrow", "en"],
    ["How to go to 아라키초A?", "en"],
    ["Any コンビニ nearby?", "en"],
    ["Parking available?\n나의 iPhone에서 보냄", "en"],
    ["주차 되나요?\niPhoneから送信", "ko"],
    // 글만으로는 모른다 — 짧은 인사 · 한자만 · 다른 언어 · 주소만.
    ["ok", null],
    ["Thank you!", null],
    ["Arigatou gozaimasu", null],
    ["Early check in dekimasu ka", null],
    ["Check in time wa nanji", null],
    ["Late check out doenayo", null],
    ["请问有停车场吗？", null],
    ["我想去無印の店", null],
    ["請問ドンキホーテ怎麼走？", null],
    ["¿Hay aparcamiento en el edificio?", null],
    ["¿Hay aparcamiento?\niPhoneから送信", null],
    ["Wo ist der Schlüssel für die Wohnung?", null],
    ["https://maps.example.com/where-is-the-room", null],
    ["😊👍", null],
    ["", null],
  ])("%s → %s", (text, lang) => expect(writtenLanguage(text)).toBe(lang));
});

describe("답할 언어 — 가장 최근에 쓴 글부터, 모두 모르면 대화 언어 › 영어", () => {
  it("방금 쓴 글이 앞서 쓴 글 · 대화 언어보다 먼저다", () => {
    expect(replyLanguage(["흡연 가능한 방은 없나요?"], "en")).toBe("ko");
    expect(replyLanguage(["駐車場はありますか？"], null)).toBe("ja");
    expect(replyLanguage(["감사합니다", "I can't open the door"], "ko")).toBe("en");
    expect(replyLanguage(["Hello, we are a family of four and we would like to know the check in time.", "주차 되나요?"], "en")).toBe("ko");
  });
  it("방금 쓴 글로 모르면 그 앞 글을 본다", () => {
    expect(replyLanguage(["駐車場はありますか？", "주차 되나요?", "ok"], "en")).toBe("ko");
  });
  it("그래도 모르면 대화 언어, 지원하지 않는 언어는 영어", () => {
    expect(replyLanguage(["Thank you!"], "ko")).toBe("ko");
    expect(replyLanguage(["了解"], "Japanese")).toBe("ja");
    expect(replyLanguage(["请问有停车场吗？"], "zh")).toBe("en");
    expect(replyLanguage([], null)).toBe("en");
  });
});
