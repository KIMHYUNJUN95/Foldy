import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { AiSetupState } from "@/lib/ai/setup-types";
import { getDictionary } from "@/lib/i18n";
import { AiSetupBand } from "../ai-setup-band";

/**
 * 지식베이스 위 띠의 글 · 버튼 — 「동의 기록이 있어야 AI 가 돈다」(51a §12-4, 2026-12-24).
 * 기록이 없는 회사에 「초안은 계속 만든다」고 말하지 않고, 성공할 수 없는 「다시 켜기」를 권하지 않는다.
 */
const consent = (signed: boolean, outdated = false, withdrawn = false) => ({ signed, signedAt: null, signedByName: null, outdated, withdrawn, revokedAt: null, revokedByName: null, textVersion: null });
const live = consent(true);
const none = consent(false);
const older = consent(false, true);

const state = (over: Partial<AiSetupState> = {}): AiSetupState => ({
  enabled: true,
  paused: false,
  pausedAt: null,
  pausedByName: null,
  setupStep: 6,
  setupCompletedAt: "2026-12-16T01:00:00.000Z",
  consents: { overseas_processing: live, past_conversation_use: live, auto_send_terms: none },
  profile: { guestDisplayName: "", tone: "polite", emoji: false, languages: ["en"], signature: {}, disclosureText: {} },
  profileSavedAt: null,
  disclosureDefaults: { en: "AI wrote this" },
  hasBeds24: false,
  canOpenIntegrations: true,
  hasStoredConversations: false,
  pendingCandidates: 0,
  approvedItems: 0,
  stepHasData: { 3: false, 4: false, 5: false },
  draftWeeks: 4,
  accessInfoDaysBefore: 3,
  canManage: true,
  canTest: true,
  capBlocked: null,
  ...over,
});

const LOCALES = ["ko", "ja", "en"] as const;

function render(locale: (typeof LOCALES)[number], over: Partial<AiSetupState> = {}, supportMode = false) {
  const d = getDictionary(locale);
  const html = renderToStaticMarkup(<AiSetupBand copy={d.aiSetup} settingsCopy={d.aiSettings} state={state(over)} supportMode={supportMode} />).replaceAll("&#x27;", "'");
  return { html, c: d.aiSetup.band, s: d.aiSettings };
}

describe("지식베이스 띠 — 해외 처리 동의", () => {
  it("동의가 살아 있는 켜진 회사는 띠가 없다", () => {
    expect(render("ko").html).toBe("");
  });

  it.each(LOCALES)("%s — 기록이 없는 켜진 회사: 초안이 안 생긴다고 말하고 서명으로 보낸다", (locale) => {
    const { html, c } = render(locale, { consents: { overseas_processing: none, past_conversation_use: live, auto_send_terms: none } });
    expect(html).toContain(c.consentTitle);
    expect(html).toContain(c.withdrawnStaff);
    expect(html).not.toContain(c.consentBody);
    expect(html).not.toContain(c.consentOutdated);
    expect(html).toContain('href="/admin/ai/setup?step=1"');
    expect(html).toContain(c.sign);
  });

  it.each(LOCALES)("%s — 옛 판 동의: AI 는 돌고 있으니 「초안은 계속 만든다」", (locale) => {
    const { html, c } = render(locale, { consents: { overseas_processing: older, past_conversation_use: live, auto_send_terms: none } });
    expect(html).toContain(c.consentOutdated);
    expect(html).not.toContain(c.withdrawnStaff);
  });

  it("옛 판 동의 + 한도에 걸림: 「계속 만든다」고 말하지 않는다", () => {
    const { html, c } = render("ko", { capBlocked: "reached", consents: { overseas_processing: older, past_conversation_use: live, auto_send_terms: none } });
    expect(html).toContain(c.consentOutdatedCap);
    expect(html).not.toContain(c.consentOutdated);
  });

  it("기록이 없으면 한도에 걸려 있어도 「초안이 생기지 않는다」가 먼저", () => {
    const { html, c } = render("ko", { capBlocked: "zero", consents: { overseas_processing: none, past_conversation_use: live, auto_send_terms: none } });
    expect(html).toContain(c.withdrawnStaff);
    expect(html).not.toContain(c.consentBodyCap);
  });
});

describe("지식베이스 띠 — 멈춘 데다 동의 기록도 없는 회사", () => {
  const over = { paused: true, consents: { overseas_processing: none, past_conversation_use: live, auto_send_terms: none } };

  it.each(LOCALES)("%s — 어드민: 「다시 켜기」 대신 서명으로 가는 링크", (locale) => {
    const { html, c, s } = render(locale, over);
    expect(html).toContain(c.consentTitle);
    expect(html).toContain(c.withdrawnStaff);
    expect(html).toContain('href="/admin/ai/setup?step=1"');
    expect(html).not.toContain(s.kbResume);
    expect(html).not.toContain("/admin/settings/ai");
  });

  it.each(LOCALES)("%s — 매니저: 어드민에게 알리라는 말, 서명 링크는 없다", (locale) => {
    const { html, c, s } = render(locale, { ...over, canManage: false });
    expect(html).toContain(c.askAdmin);
    expect(html).not.toContain("step=1");
    expect(html).not.toContain(s.kbResume);
    expect(html).not.toContain(c.pausedAsk);
  });

  it("동의가 살아 있는 멈춘 회사는 그대로 멈춤 띠 + 설정에서 다시 켜기", () => {
    const { html, c, s } = render("ko", { paused: true });
    expect(html).toContain(c.pausedTitle);
    expect(html).toContain(s.kbResume);
    expect(html).toContain('href="/admin/settings/ai"');
  });
});
