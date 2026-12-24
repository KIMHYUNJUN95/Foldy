import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { disclosureFor } from "@/lib/ai/auto-reply-run";
import { channelContentIssues } from "@/lib/ai/channel-content-rules";
import { AI_DISCLOSURE_DEFAULTS } from "@/lib/ai/setup-model";

const inquiry = { channel: "airbnb", booked: false };
const airbnb = { channel: "airbnb", booked: true };
const booking = { channel: "booking", booked: true };

describe("고객 연락처를 묻는 답(51 R2 · 51d §7)", () => {
  it.each([
    "Could you share your phone number so we can call you?",
    "Please send us your email address.",
    "What is your WhatsApp?",
    "Please let us know your home address.",
    "Please contact us on WhatsApp.",
    "전화번호를 알려 주세요.",
    "연락처 남겨주시면 전화드리겠습니다.",
    "이메일 주소를 보내 주시겠어요?",
    "카카오톡으로 연락 주세요.",
    "お電話番号を教えていただけますか。",
    "メールアドレスをお知らせください。",
    "ご住所をお送りください。",
    "Please message us your phone number.",
    "Please type your phone number.",
    "Would you mind sharing your cell number?",
    "What's the best number to reach you?",
    "Please drop your number here.",
    "Search for our LINE account and send a message.",
    "Our team is on Messenger.",
    "Let's continue on Signal.",
    "번호 남겨 주세요.",
    "전화번호를 남기시면 연락드리겠습니다.",
    "성함과 연락처 회신 바랍니다.",
    "주소를 알려 주세요.",
    "메일을 알려 주세요.",
    "카카오로 문의 주세요.",
    "電話番号を記入してください。",
    "お電話番号を伝えてください。",
    "連絡先を返信してください。",
    "お電話番号を頂戴できますでしょうか。",
    "電話番号をお聞かせください。",
    "電話番号は何番ですか。",
    "メールアドレスをご指定ください。",
    "Could you send your number?",
    "Could you provide a contact number?",
    "Please leave a phone number.",
    "Please fill in your phone number.",
    "Your email address, please.",
    "Which email should we use?",
    "전화번호가 어떻게 되세요?",
    "전화번호를 전달해 주세요.",
    "연락 가능한 번호를 알려 주세요.",
    "체크인을 위해 연락처가 필요합니다.",
    "お電話番号をお伺いできますか。",
    "電話番号をご連絡ください。",
    "ご連絡先をお教えください。",
    "携帯電話の番号を教えてください。",
    "住所を教えてください。",
    "Please add us on LINE.",
    "DM us on Instagram.",
    "라인으로 연락 주세요.",
    "LINEでお問い合わせください。",
    "LINEを追加してください。",
  ])("막는다: %s", (text) => {
    expect(channelContentIssues(text, airbnb)).toContain("contact_requested");
    expect(channelContentIssues(text, booking)).toContain("contact_requested");
  });

  it.each([
    "Check-in starts at 4 PM. Please let us know your arrival time.",
    "The confirmation was sent to your email by the booking site.",
    "The nearest station is on the Oedo Line.",
    "체크인은 오후 4시부터입니다. 도착 시간을 알려 주세요.",
    "숙소 주소는 예약 내역에서 확인하실 수 있습니다.",
    "チェックインは16時からです。到着時刻をお知らせください。",
    "住所は予約内容に記載されています。",
    "Please tell us your flight number and arrival time.",
    "Please tell us your number of guests.",
    "Please send your booking number.",
    "宿の住所は予約内容の画面でご確認いただけます。",
    "이메일로 보내 주신 내용 확인했습니다.",
    "예약 번호를 알려 주세요.",
    "주소는 예약 내역에 있으니 도착 시간을 알려 주세요.",
    "Please have your phone ready at the entrance.",
    "You will need your phone to open the door lock.",
    "숙소 연락처가 필요하시면 말씀해 주세요.",
    "緊急連絡先が必要な場合はお知らせください。",
    "The Yamanote Line identification mark is green.",
    "Take the train on Line 2.",
    "We will send you our phone number.",
    "2호선 라인으로 갈아타세요.",
    "山手LINEで新宿駅まで行けます。",
  ])("막지 않는다: %s", (text) => {
    expect(channelContentIssues(text, airbnb)).toEqual([]);
  });
});

describe("Airbnb 예약 전 — 링크 · 연락처", () => {
  it.each([
    "See https://example.com",
    "Map: maps.app.goo.gl/abc123",
    "Call 03-1234-5678 any time.",
    "Call +1 415 555 0142.",
    "Call 09012345678.",
    "Write to stay@example.org",
    "Find us at @haru_stay",
    "Call 03/1234/5678.",
    "See haru.tokyo",
    "See foldy.app for details",
    "Call 090・1234・5678.",
    "Call 82-10-1234-5678.",
    "Call 1-415-555-0142.",
    "Call 4155550142.",
    "대표번호는 1588-1234입니다.",
  ])("막는다: %s", (text) => {
    expect(channelContentIssues(text, inquiry)).toEqual(["airbnb_inquiry_link"]);
  });

  it("예약 뒤에는 회사 전화 · 링크를 막지 않는다", () => {
    expect(channelContentIssues("Call 03-1234-5678 or see https://example.com", airbnb)).toEqual([]);
  });

  it.each(["Check-in is 16:00-22:00.", "The fee is 1500-2000 yen.", "You asked about 2026-12-20 to 2026-12-23.", "Please book on Airbnb.com first.", "The fee is 1500-2000円.", "Quiet hours are 10 p.m. to 8 a.m., e.g. no music.", "Check-in is 2026.12.20 16:00."])("시간 · 금액 · 날짜 · 채널 이름은 막지 않는다: %s", (text) => {
    expect(channelContentIssues(text, inquiry)).toEqual([]);
  });
});

describe("Booking.com — 링크", () => {
  it.each(["See https://example.com/guide", "See www.booking.com", "Map: bit.ly/3abc", "Video: youtu.be", "See haru.tokyo"])("막는다: %s", (text) => {
    expect(channelContentIssues(text, booking)).toEqual(["booking_link"]);
  });
  it("채널 이름 「Booking.com」 과 회사 전화는 막지 않는다", () => {
    expect(channelContentIssues("Please change it in the Booking.com app, or call 03-1234-5678.", booking)).toEqual([]);
  });
});

describe("AI 안내 문구도 같은 규칙", () => {
  it("채널이 막는 글이 든 회사 문구는 기본 문구로 바꾼다", () => {
    const stored = { en: "AI helper. More: https://example.com" };
    expect(disclosureFor(stored, "en", inquiry)).toBe(AI_DISCLOSURE_DEFAULTS.en);
    expect(disclosureFor(stored, "en", booking)).toBe(AI_DISCLOSURE_DEFAULTS.en);
    expect(disclosureFor(stored, "en", airbnb)).toBe(stored.en);
    expect(disclosureFor({ en: "AI helper. Add us on LINE." }, "en", airbnb)).toBe(AI_DISCLOSURE_DEFAULTS.en);
  });
});
