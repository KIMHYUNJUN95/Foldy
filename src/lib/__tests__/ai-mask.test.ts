import { describe, expect, it } from "vitest";

import { isMaskedText, MASK, maskForModel, maskedPrompt, type MaskedText } from "@/lib/ai/mask";

/**
 * 가리기 함수 하나(51 §4-4 · 51a §6 시험 2) — 모델 · 임베딩 · 외부 AI 로 나가는 모든 글이 지난다.
 * 표본은 고정: 바꾸려면 「왜 이 표본이 더는 가려지지 않아도 되는가」를 같이 적는다.
 */
const guest = (text: string, extra: Partial<Parameters<typeof maskForModel>[1]> = {}) =>
  maskForModel(text, { source: "guest", ...extra }).text;

describe("손님 글 — 가리는 것", () => {
  it.each([
    ["일본 휴대폰", "My number is 090-1234-5678 thanks"],
    ["일본 국번", "Call 03-1234-5678 please"],
    ["일본 무료", "0120-123-456"],
    ["한국 휴대폰", "제 번호는 010-1234-5678 입니다"],
    ["국제 +81", "Reach me at +81 90 1234 5678"],
    ["국제 +82", "+82-10-1234-5678"],
    ["미국", "My phone is (415) 555-0142"],
    ["미국 하이픈", "+1-415-555-0142"],
    ["영국", "+44 20 7946 0958"],
    ["중국", "+86 138 0013 8000"],
    ["대만", "+886 912 345 678"],
    ["장음 구분자", "090ー1234ー5678"],
    ["전각 하이픈", "090－1234－5678"],
    ["전각 숫자 · 하이픈", "電話は０９０－１２３４－５６７８です"],
    ["전각 숫자 붙여 씀", "０９０１２３４５６７８"],
    ["괄호 국번", "(090)1234-5678"],
    ["괄호 가운데", "03(1234)5678"],
    ["전각 괄호", "０３（１２３４）５６７８"],
    ["한국 서울 국번", "02-123-4567"],
    ["미국 하이픈만", "415-555-0142"],
    ["영문에 붙은 전화", "abc090-1234-5678"],
  ])("전화 — %s", (_label, text) => {
    const out = guest(text);
    expect(out).toContain(MASK);
    expect(out.normalize("NFKC")).not.toMatch(/\d{3,}/);
  });

  it("이메일", () => {
    expect(guest("mail me: emma.smith+trip@example.co.uk ok")).toBe(`mail me: ${MASK} ok`);
  });

  it.each([
    ["우편번호 + 도로 번지", "〒160-0023 東京都新宿区西新宿1-2-3 に送ってください"],
    ["도도부현 없이 구 + 丁目", "新宿区大久保2丁目3番4号 です"],
    ["번지 하이픈", "大阪府大阪市北区梅田3-1-1"],
    ["한자 숫자 번지", "新宿区西新宿二丁目8番1号 です"],
    ["전각 번지", "渋谷区神南１－２－３"],
  ])("일본 주소 — %s", (_label, text) => {
    const out = guest(text);
    expect(out).toContain(MASK);
    expect(out).not.toMatch(/\d-\d|丁目|\d{3}-\d{4}|[１-９]/);
  });

  it.each([
    ["번지 세 칸 + 지명", "Address: 1-2-3 Nishi-Shinjuku, Tokyo"],
    ["chome", "2-chome 8-1 Nishishinjuku"],
  ])("영문 일본 주소 — %s", (_label, text) => {
    const out = guest(text);
    expect(out).toContain(MASK);
    expect(out).not.toMatch(/\d-\d|chome/i);
  });

  it("이메일 로컬 부분이 이름과 같아도 도메인까지", () => {
    expect(guest("write to emma@example.com", { names: ["Emma"] })).toBe(`write to ${MASK}`);
    expect(guest("ｅｍｍａ＠ｅｘａｍｐｌｅ．ｃｏｍ")).toBe(MASK);
  });

  it("영문 이름 — 대화 손님 이름 조각(낱말 경계)", () => {
    expect(guest("Hi, this is Emma Smith. Can I check in early?", { names: ["Emma Smith"] })).toBe(
      `Hi, this is ${MASK} ${MASK}. Can I check in early?`,
    );
    // 이름이 다른 낱말 안에 있으면 그대로(「Ann」 ≠ 「planning」).
    expect(guest("We are planning to arrive late", { names: ["Ann"] })).toBe("We are planning to arrive late");
  });

  it.each([
    ["Airbnb 확인 코드", "Reservation HMABCD1234 here"],
    ["Booking 번호", "Booking number 4123456789"],
    ["Beds24 예약 번호", "Booking 71234567 for next week"],
  ])("예약 번호 — %s", (_label, text) => {
    const out = guest(text);
    expect(out).toContain(MASK);
    expect(out).not.toMatch(/HM[A-Z0-9]{8}|\d{7,}/);
  });

  it("넘겨받은 예약 번호는 짧아도 가린다 — 대소문자 무시", () => {
    expect(guest("my booking is AB-551 thanks", { reservationNumbers: ["AB-551"] })).toBe(`my booking is ${MASK} thanks`);
    expect(guest("my booking is ab-551 thanks", { reservationNumbers: ["AB-551"] })).toBe(`my booking is ${MASK} thanks`);
  });

  it("날짜는 남기고 바로 뒤 전화만 가린다", () => {
    expect(guest("05.12.2026 090-1234-5678")).toBe(`05.12.2026 ${MASK}`);
  });

  it("같은 값 가리기는 영숫자 경계 · 전각도", () => {
    expect(guest("total 1234円", { secrets: ["123"] })).toBe("total 1234円");
    expect(guest("code 123 please", { secrets: ["123"] })).toBe(`code ${MASK} please`);
    expect(guest("暗証番号は１２３４です", { secrets: ["1234"] })).toBe(`暗証番号は${MASK}です`);
    expect(guest("see the other one", { reservationNumbers: ["the"] })).toBe(`see ${MASK} other one`);
    expect(guest("there and 1530", { reservationNumbers: ["the", "153"] })).toBe("there and 1530");
  });

  it("소문자 확인 코드 · 대소문자 다른 비밀 값", () => {
    expect(guest("code hmabcd1234 ok")).toBe(`code ${MASK} ok`);
    expect(guest("wifi SAKURA-Guest", { secrets: ["sakura-guest"] })).toBe(`wifi ${MASK}`);
    expect(guest("hmmmmmmmmm let me think")).toBe("hmmmmmmmmm let me think");
  });

  it.each([
    ["일본 여권", "passport TK1234567"],
    ["한국 여권", "여권번호 M12345678 입니다"],
    ["재류카드", "在留カード AB12345678CD"],
    ["카드 번호", "card 4111 1111 1111 1111 exp"],
    ["전각 카드 번호", "カード ４１１１－１１１１－１１１１－１１１１"],
    ["소문자 여권 아님 · 붙여 쓴 카드", "card 4111111111111111"],
  ])("신분증 · 카드 — %s", (_label, text) => {
    const out = guest(text);
    expect(out).toContain(MASK);
    expect(out.normalize("NFKC")).not.toMatch(/\d{4,}/);
  });

  it("출입 번호 · 와이파이 값(비밀 목록)", () => {
    expect(guest("Door 50101 and wifi pass wifi-pass", { secrets: ["50101", "wifi-pass"] })).toBe(`Door ${MASK} and wifi pass ${MASK}`);
  });
});

describe("손님 글 — 남기는 것(뜻이 사라지지 않게)", () => {
  it.each([
    "Can we check in at 15:00 on 2026-11-20?",
    "We arrive on 11/20 around 9pm, 2 adults and 1 child.",
    "Is it 10-15 minutes from the station?",
    "Room 302 has no towels",
    "Late check-out costs 3,000 yen?",
    "東京駅から何分ですか？",
    "We arrive 05.12.2026 and leave 08.12.2026",
    "Dates: 03 12 2026 to 06 12 2026",
    "Is parking 500-1000 yen?",
    "駐車場は1500-2000円ですか",
    "Is parking 500-1000 EUR?",
    "Parking is \u20ac500-1000 per day",
    "Parking is \u00a5500-1000 per day",
    "Parking is \uffe5500-1000 per day",
    "2-3泊の予定です",
    "We stay 2-3 nights",
    "Check-in 15:00-22:00, 2026-12-14",
    "We arrive 05.12.2026 15:00",
    "on 05.12.2026 15 people",
    "from 03 12 2026 10 guests",
    "2026.12.05 14:30 check in",
    "12/05/2026 3 nights",
  ])("%s", (text) => {
    expect(guest(text)).toBe(text);
  });
});

describe("회사 글(source: org) — 비밀 값만 가린다", () => {
  it("건물 주소 · 회사 전화는 회사 데이터라 남긴다", () => {
    const text = "Address: 東京都新宿区大久保1-2-3 / Front desk: 03-1234-5678 / code 50101";
    expect(maskForModel(text, { source: "org", secrets: ["50101"] }).text).toBe(
      `Address: 東京都新宿区大久保1-2-3 / Front desk: 03-1234-5678 / code ${MASK}`,
    );
  });
});

describe("MaskedText · maskedPrompt", () => {
  it("maskForModel 결과만 MaskedText 다 — 글자를 같은 모양으로 꾸며도 아니다", () => {
    const masked = maskForModel("hello", { source: "org" });
    expect(isMaskedText(masked)).toBe(true);
    expect(isMaskedText({ text: "hello" })).toBe(false);
    expect(isMaskedText("hello")).toBe(false);
    // 펼쳐 복사하면 표시가 따라가지 않는다.
    expect(isMaskedText({ ...masked })).toBe(false);
  });

  it("틀 글자(코드 안 글자)는 그대로, 끼워 넣는 값은 MaskedText 만", () => {
    const name = maskForModel("Emma asked", { source: "guest", names: ["Emma"] });
    const prompt = maskedPrompt`Q: ${name}\nend`;
    expect(isMaskedText(prompt)).toBe(true);
    expect(prompt.text).toBe(`Q: ${MASK} asked\nend`);
    expect(() => maskedPrompt`Q: ${"raw guest text" as unknown as MaskedText}`).toThrow(/unmasked/);
  });

  it("같은 글을 두 번 가려도 같다(멱등)", () => {
    const once = guest("Call +81 90 1234 5678, mail a@b.jp", { names: ["Emma"] });
    expect(guest(once, { names: ["Emma"] })).toBe(once);
  });
});
