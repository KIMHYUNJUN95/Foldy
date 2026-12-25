import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AiSettingsView, type AiSettingsViewState } from "@/components/ai-settings/ai-settings-view";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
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

const NEVER = consent({ signed: false, signedAt: null, signedByName: null, textVersion: null });

const state = (over: Partial<AiSettingsViewState> = {}): AiSettingsViewState => ({
  enabled: true,
  paused: false,
  pausedAt: null,
  pausedByName: null,
  setupStep: 6,
  capBlocked: null,
  consents: { overseas_processing: consent(), past_conversation_use: consent(), auto_send_terms: NEVER },
  ...over,
});

const LOCALE_TAG = { ko: "ko-KR", ja: "ja-JP", en: "en-US" } as const;

type Opts = { variant?: "pc" | "mobile"; access?: { view: boolean; pause: boolean; resume: boolean; revoke: boolean } };
const ADMIN = { view: true, pause: true, resume: true, revoke: true };
const MANAGER = { view: true, pause: false, resume: false, revoke: false };

function render(locale: "ko" | "ja" | "en", over: Partial<AiSettingsViewState> = {}, counts = { drafts: 1234, kbCandidates: 0, testChats: 6, autoReplies: 0, yuraChats: 0, yuraMemories: 0 }, opts: Opts = {}) {
  const d = getDictionary(locale);
  const html = renderToStaticMarkup(
    <AiSettingsView
      copy={{ s: d.aiSettings, setup: { on: d.aiSetup.on, ask: d.aiSetup.ask, consent: d.aiSetup.consent, band: d.aiSetup.band }, yura: getYuraMemorySettingsCopy(locale) }}
      state={state(over)}
      usage={{ percent: 40, counts }}
      access={opts.access ?? ADMIN}
      variant={opts.variant ?? "mobile"}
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

describe("설정 › AI 화면 — 해외 처리 동의 기록이 없는 켜진 회사", () => {
  const none = { overseas_processing: consent({ signed: false }), past_conversation_use: consent(), auto_send_terms: NEVER };

  it.each(["ko", "ja", "en"] as const)("%s — 서명하라고 말하고, 「초안은 계속 만든다」고 말하지 않는다", (locale) => {
    const d = getDictionary(locale);
    const { html, s } = render(locale, { consents: none });
    expect(html).toContain(d.aiSetup.band.consentTitle);
    expect(html).toContain(s.pausedBody);
    expect(html).not.toContain(d.aiSetup.band.consentBody);
  });

  describe("멈춘 데다 동의 기록도 없는 회사 — 다시 켜기는 성공할 수 없다", () => {
    it.each(["ko", "ja", "en"] as const)("%s — 어드민(PC)에게는 다시 켜기 대신 1단계 동의로 가는 링크", (locale) => {
      const d = getDictionary(locale);
      const { html, s } = render(locale, { paused: true, pausedAt: "2026-12-20T01:00:00.000Z", consents: none }, undefined, { variant: "pc" });
      expect(html).toContain(d.aiSetup.band.consentTitle);
      expect(html).toContain(s.pausedBody);
      expect(html).toContain('href="/admin/ai/setup?step=1"');
      expect(html).toContain(d.aiSetup.band.sign);
      expect(html).not.toContain("data-ai-switch");
      expect(html).not.toContain(s.withdrawnBody);
      // 멈춘 사실 · 시각은 그대로 보인다.
      expect(html).toContain("ais-head__by");
    });

    it.each(["ko", "ja", "en"] as const)("%s — 어드민(모바일)에게는 「PC 에서」 한 줄, 어드민 화면 링크는 없다", (locale) => {
      const { html, s } = render(locale, { paused: true, consents: none });
      expect(html).toContain(s.pcOnly);
      expect(html).not.toContain("/admin/");
      expect(html).not.toContain("data-ai-switch");
    });

    it.each(["ko", "ja", "en"] as const)("%s — 매니저에게는 어드민에게 알리라는 말, 버튼 · 링크는 없다", (locale) => {
      const d = getDictionary(locale);
      const { html } = render(locale, { paused: true, consents: none }, undefined, { variant: "pc", access: MANAGER });
      expect(html).toContain(d.aiSetup.band.consentTitle);
      expect(html).toContain(d.aiSetup.band.withdrawnAsk);
      expect(html).not.toContain("data-ai-switch");
      expect(html).not.toContain("step=1");
    });

    it("동의가 살아 있는 멈춘 회사는 그대로 다시 켜기", () => {
      const d = getDictionary("ko");
      const { html, s } = render("ko", { paused: true }, undefined, { variant: "pc" });
      expect(html).toContain(s.pausedTitle);
      expect(html).toContain(d.aiSetup.on.resume);
      expect(html).toContain("data-ai-switch");
      expect(html).not.toContain(d.aiSetup.band.consentTitle);
    });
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

describe("설정 › AI 화면 — 자동 발송 동의 줄", () => {
  const withAuto = (auto: ReturnType<typeof consent>) => ({ consents: { overseas_processing: consent(), past_conversation_use: consent(), auto_send_terms: auto } });
  const signed = consent({ textVersion: "2026-12-25" });
  const revoked = consent({ signed: false, signedAt: null, signedByName: null, withdrawn: true, revokedAt: "2026-12-25T01:00:00.000Z", revokedByName: "관리자", textVersion: "2026-12-25" });

  it.each(["ko", "ja", "en"] as const)("%s — 한 번도 묻지 않은 회사에는 줄도 「다시 동의」도 없고 머리글은 그대로", (locale) => {
    const d = getDictionary(locale);
    const { html, s } = render(locale);
    expect(html).not.toContain(d.aiSetup.consent.cTitle);
    expect(html.match(/ais-row--consent/g)).toHaveLength(2);
    expect(html).toContain(s.onTitle);
    expect(html).toContain(s.onBody);
    expect(html).not.toContain(s.notAgreed);
  });

  it.each(["ko", "ja", "en"] as const)("%s — 서명했으면 판 · 이름 · 전문 5줄 · 거두기 창이 있고 머리글이 바뀐다", (locale) => {
    const d = getDictionary(locale);
    const c = d.aiSetup.consent;
    const { html, s } = render(locale, withAuto(signed));
    expect(html).toContain(c.cTitle);
    expect(html).toContain(c.cBody);
    expect(html).toContain("2026-12-25");
    for (const line of [c.cFull1, c.cFull2, c.cFull3, c.cFull4, c.cFull5]) expect(html).toContain(line);
    expect(html).toContain(d.aiSetup.ask.autoTitle);
    expect(html).toContain(d.aiSetup.ask.autoAgain);
    expect(html).toContain(s.onBodyAuto);
    expect(html).not.toContain(s.onBody);
  });

  it("거뒀으면 줄과 거둔 기록은 남고 거두기는 없다. 머리글은 켜짐 그대로", () => {
    const d = getDictionary("ko");
    const { html, s } = render("ko", withAuto(revoked), undefined, { variant: "pc" });
    expect(html).toContain(d.aiSetup.consent.cTitle);
    expect(html).toContain("에 거둠");
    expect(html).not.toContain(d.aiSetup.ask.autoTitle);
    expect(html).toContain(s.onTitle);
    expect(html).toContain(s.onBody);
    expect(html).not.toContain(d.aiSetup.band.consentTitle);
    expect(html).not.toContain("step=1");
  });

  it("매니저는 보기만", () => {
    const { html } = render("ko", withAuto(signed), undefined, { access: MANAGER });
    expect(html).toContain(getDictionary("ko").aiSetup.consent.cTitle);
    expect(html).not.toContain(getDictionary("ko").aiSetup.ask.autoTitle);
  });

  it("전문은 자동 응답의 동의 창과 같은 글이다(부르는 말만 「손님」)", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const c = getDictionary(locale).aiSetup.consent;
      expect([c.cFull1, c.cFull2, c.cFull3, c.cFull4, c.cFull5]).toEqual(aiAutoReplyDictionary[locale].consent.terms.map((line) => line.replace("고객", "손님")));
    }
  });
});
