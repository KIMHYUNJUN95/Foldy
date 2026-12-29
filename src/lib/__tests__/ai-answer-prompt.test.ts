import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { promisesFollowUp } from "@/lib/ai/answer-core";
import { buildAutoReplySystemPrompt, buildDraftSystemPrompt, businessPhrase } from "@/lib/guest-messages/ai-business-context";

const phrase = businessPhrase({ description: null, organizationName: "Harbor Stay" });
const profile = { guestDisplayName: "Harbor", tone: "friendly", emoji: false, languages: ["en"], signature: { en: "Harbor team" } };

describe("자동 응답 전용 지시문(51d §5-12)", () => {
  it("직원용 초안 지시문과 따로다 — 두루뭉술하게 쓰고 확인할 점에 적으라는 말이 없다", () => {
    const prompt = buildAutoReplySystemPrompt(phrase);
    expect(prompt).toContain(phrase);
    expect(prompt).not.toContain("A staff member reads your draft");
    expect(prompt).not.toContain("write the sentence neutrally");
    expect(prompt).not.toContain('Write such answers as "we will check"');
    expect(prompt).toContain('kind = "direct"');
    // 직원용 초안은 그대로.
    expect(buildDraftSystemPrompt(phrase)).toContain("write the sentence neutrally");
  });

  it("안전 규칙은 남는다 — 비밀값 · 자리 표시 · 그날 사정 · 돈", () => {
    const prompt = buildAutoReplySystemPrompt(phrase);
    for (const part of ["{entry_code_room}", "{wifi}", "Never write a door code", "early check-in", "refund"]) expect(prompt).toContain(part);
  });

  it("와이파이 이름을 다르게 불러도 같은 것으로 본다 — 출입 번호와 헷갈리면 넘긴다", () => {
    const prompt = buildAutoReplySystemPrompt(phrase);
    for (const part of ["SSID", "network ID", "access ID", "door or building access", "does not mention Wi-Fi or internet", "outside or downstairs", "does not work or connect"]) expect(prompt).toContain(part);
  });

  it("회사 말투 · 서명은 초안과 같은 블록을 쓴다", () => {
    const block = buildDraftSystemPrompt(phrase, profile).slice(buildDraftSystemPrompt(phrase).length);
    expect(block).toContain("Harbor team");
    expect(buildAutoReplySystemPrompt(phrase, profile)).toBe(buildAutoReplySystemPrompt(phrase) + block);
  });
});

describe("확인 뒤 다시 알려 주겠다는 답(promisesFollowUp)", () => {
  it.each([
    "We will check on a refill and get back to you.",
    "Our team will confirm this and let you know.",
    "I'll look into it for you.",
    "A staff member will check and resend the link to you shortly.",
    "Let me check and get back to you.",
    "주차 가능 여부를 확인해 보겠으니 잠시만 기다려 주세요.",
    "확인 후 다시 안내드리겠습니다.",
    "담당자가 확인하여 연락드리겠습니다.",
    "ご用意があるか確認の上、改めてご連絡いたします。",
    "スタッフが確認いたします。",
    "確認でき次第、お知らせします。",
    "We'll send someone up right away.",
    "Our staff will be in touch.",
    "Please wait while we check.",
    "확인해 드릴게요.",
    "확인하고 알려드릴게요.",
    "담당자가 곧 연락드리겠습니다.",
    "수건을 가져다드리겠습니다.",
    "確認します。",
    "確認後ご連絡いたします。",
    "折り返しご連絡いたします。",
    "少々お待ちください。",
  ])("막는다: %s", (text) => expect(promisesFollowUp(text)).toBe(true));

  it.each([
    "Check-in starts at 3:00 PM.",
    "Once we confirm your registration, you can go straight to your room.",
    "Please check the card next to the TV. Let us know if you need anything else.",
    "You will find the Wi-Fi details on the card.",
    "체크인은 오후 3시부터예요. 등록이 확인되면 바로 객실로 가시면 돼요.",
    "TV 옆 카드를 확인해 주세요.",
    "온라인 등록을 해 주시면 저희가 확인한 뒤 바로 객실로 들어가실 수 있어요.",
    "등록 확인 후 바로 입실하실 수 있습니다.",
    "テレビ横のカードをご確認の上、接続してください。",
    "We can confirm that check-out is at 11:00 AM.",
    "Your team can check in from 3:00 PM.",
    "Your team will check in at the front desk.",
    "テレビ横のカードをご確認ください。",
    "登録の確認が完了しましたら、そのままお部屋へお進みください。",
  ])("그대로 둔다: %s", (text) => expect(promisesFollowUp(text)).toBe(false));
});
