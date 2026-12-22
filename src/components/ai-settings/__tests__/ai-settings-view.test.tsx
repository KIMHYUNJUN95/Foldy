import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AiSettingsView, type AiSettingsViewState } from "@/components/ai-settings/ai-settings-view";
import { getDictionary } from "@/lib/i18n";
import { getYuraMemorySettingsCopy } from "@/lib/yura-memory-settings-i18n";

const consent = (over: Partial<AiSettingsViewState["consents"]["overseas_processing"]> = {}) => ({
  signed: true,
  signedAt: "2026-12-16T01:00:00.000Z",
  signedByName: "관리자",
  outdated: false,
  withdrawn: false,
  revokedAt: null,
  revokedByName: null,
  textVersion: "2026-12-16",
  ...over,
});

const state = (over: Partial<AiSettingsViewState> = {}): AiSettingsViewState => ({
  enabled: true,
  paused: false,
  pausedAt: null,
  pausedByName: null,
  setupStep: 6,
  capBlocked: null,
  consents: { overseas_processing: consent(), past_conversation_use: consent() },
  ...over,
});

const LOCALE_TAG = { ko: "ko-KR", ja: "ja-JP", en: "en-US" } as const;

function render(locale: "ko" | "ja" | "en", over: Partial<AiSettingsViewState> = {}, counts = { drafts: 1234, kbCandidates: 0, testChats: 6, yuraChats: 0, yuraMemories: 0 }) {
  const d = getDictionary(locale);
  const html = renderToStaticMarkup(
    <AiSettingsView
      copy={{ s: d.aiSettings, setup: { on: d.aiSetup.on, ask: d.aiSetup.ask, consent: d.aiSetup.consent, band: d.aiSetup.band }, yura: getYuraMemorySettingsCopy(locale) }}
      state={state(over)}
      usage={{ percent: 40, counts }}
      access={{ view: true, pause: true, resume: true, revoke: true }}
      variant="mobile"
      localeTag={LOCALE_TAG[locale]}
      timeZone="Asia/Tokyo"
      month={12}
      resetMonth={{ year: 2027, month: 1 }}
      resumeHref="/admin/ai-setup"
      saving={false}
      yura={null}
      onMemory={() => {}}
      onPause={() => {}}
      onRevoke={() => {}}
    />,
  ).replaceAll("&#x27;", "'");
  return { html, s: d.aiSettings };
}

describe("설정 › AI 화면 — 한도 상태 머리글", () => {
  it.each(["ko", "ja", "en"] as const)("%s — 한도 0 회사는 「다시 시작」 날짜 대신 문의 안내", (locale) => {
    const { html, s } = render(locale, { capBlocked: "zero" });
    expect(html).toContain(s.capZeroTitle);
    expect(html).toContain(s.capZeroBody);
    expect(html).not.toContain(s.capBody.split("{date}")[0]);
    expect(s.capZeroBody).not.toContain("{date}");
  });

  it.each(["ko", "ja", "en"] as const)("%s — 한도를 다 쓴 회사는 다시 시작하는 날짜가 들어간다", (locale) => {
    const { html, s } = render(locale, { capBlocked: "reached" });
    expect(html).toContain(s.capTitle);
    expect(html).not.toContain("{date}");
    expect(html).not.toContain(s.capZeroTitle);
  });
});

describe("설정 › AI 화면 — 횟수 숫자는 화면 언어 형식", () => {
  it.each(["ko", "ja", "en"] as const)("%s — 1234 는 그 언어 형식으로", (locale) => {
    const { html } = render(locale);
    expect(html).toContain(new Intl.NumberFormat(LOCALE_TAG[locale]).format(1234));
  });

  it("금액은 어디에도 없다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const { html } = render(locale);
      expect(html).not.toMatch(/[$¥￥]|USD|JPY/);
    }
  });
});
