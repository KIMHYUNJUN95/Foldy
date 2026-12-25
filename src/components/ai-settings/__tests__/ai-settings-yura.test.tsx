import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AiSettingsView, type AiSettingsViewState } from "@/components/ai-settings/ai-settings-view";
import type { AiUsageCounts } from "@/lib/ai/ai-settings-model";
import { getDictionary } from "@/lib/i18n";
import { getYuraMemorySettingsCopy } from "@/lib/yura-memory-settings-i18n";

/** 설정 › AI — 「유라 기억」 스위치와 유라 사용량 줄(51b §11-2). */

const consent = {
  signed: true,
  signedAt: "2026-12-16T01:00:00.000Z",
  signedByName: "관리자",
  outdated: false,
  withdrawn: false,
  revokedAt: null,
  revokedByName: null,
  textVersion: "2026-12-16",
};
const STATE: AiSettingsViewState = {
  enabled: true,
  paused: false,
  pausedAt: null,
  pausedByName: null,
  setupStep: 6,
  capBlocked: null,
  consents: { overseas_processing: consent, past_conversation_use: consent, auto_send_terms: { ...consent, signed: false, signedAt: null, signedByName: null, textVersion: null } },
};
const LOCALES = ["ko", "ja", "en"] as const;
const LOCALE_TAG = { ko: "ko-KR", ja: "ja-JP", en: "en-US" } as const;
const ZERO: AiUsageCounts = { drafts: 0, kbCandidates: 0, testChats: 0, autoReplies: 0, yuraChats: 0, yuraMemories: 0 };

type Yura = { memoryEnabled: boolean; canManage: boolean } | null;

function render(
  locale: (typeof LOCALES)[number],
  yura: Yura = { canManage: true, memoryEnabled: true },
  counts: AiUsageCounts | null = { ...ZERO, yuraChats: 1234, yuraMemories: 56 },
  percent: number | null = 40,
) {
  const d = getDictionary(locale);
  const y = getYuraMemorySettingsCopy(locale);
  const html = renderToStaticMarkup(
    <AiSettingsView
      copy={{ s: d.aiSettings, setup: { on: d.aiSetup.on, ask: d.aiSetup.ask, consent: d.aiSetup.consent, band: d.aiSetup.band }, yura: y }}
      state={STATE}
      usage={{ percent, counts }}
      access={{ view: true, pause: true, resume: true, revoke: true }}
      variant="mobile"
      localeTag={LOCALE_TAG[locale]}
      timeZone="Asia/Tokyo"
      month={12}
      resetMonth={{ year: 2027, month: 1 }}
      resumeHref=""
      saving={false}
      yura={yura}
      onPause={() => {}}
      onRevoke={() => {}}
      onMemory={() => {}}
    />,
  ).replaceAll("&#x27;", "'");
  return { html, s: d.aiSettings, y };
}

const switchTag = (html: string) => html.match(/<button[^>]*role="switch"[^>]*>/)?.[0] ?? null;

describe("문구 — ko · ja · en 이 같은 칸을 모두 채운다", () => {
  it("세 언어의 칸이 같고 빈 문구가 없다", () => {
    const keys = Object.keys(getYuraMemorySettingsCopy("ko")).sort();
    for (const locale of LOCALES) {
      const copy = getYuraMemorySettingsCopy(locale);
      expect(Object.keys(copy).sort()).toEqual(keys);
      for (const value of Object.values(copy)) expect(value.trim()).not.toBe("");
    }
  });
  it("한국어 문구에는 한자가 없다", () => {
    expect(Object.values(getYuraMemorySettingsCopy("ko")).join("")).not.toMatch(/\p{Script=Han}/u);
  });
});

describe("문구 — 끄면 기억이 어떻게 되는지 적는다(Y4b)", () => {
  it("꺼도 이미 있는 요약은 남아 있고 답에는 쓰지 않는다고 세 언어로 말한다", () => {
    expect(getYuraMemorySettingsCopy("ko").memoryBody).toMatch(/지워지지 않/);
    expect(getYuraMemorySettingsCopy("ko").memoryBody).toMatch(/쓰지 않/);
    expect(getYuraMemorySettingsCopy("ja").memoryBody).toMatch(/削除されず/);
    expect(getYuraMemorySettingsCopy("ja").memoryBody).toMatch(/使われません/);
    expect(getYuraMemorySettingsCopy("en").memoryBody).toMatch(/are kept/);
    expect(getYuraMemorySettingsCopy("en").memoryBody).toMatch(/not used/);
  });
});

describe("「유라 기억」 스위치", () => {
  it.each(LOCALES)("%s — 바꿀 수 있는 사람에게는 켜진 스위치와 설명", (locale) => {
    const { html, y } = render(locale);
    expect(html).toContain(y.memoryTitle);
    expect(html).toContain(y.memoryBody);
    expect(switchTag(html)).toContain('aria-checked="true"');
    expect(switchTag(html)).not.toContain("disabled");
    expect(html).not.toContain(y.managerNote);
  });
  it.each(LOCALES)("%s — 꺼 둔 회사는 꺼진 스위치", (locale) => {
    const { html } = render(locale, { canManage: true, memoryEnabled: false });
    expect(switchTag(html)).toContain('aria-checked="false"');
  });
  it.each(LOCALES)("%s — 바꿀 수 없는 사람에게는 스위치 대신 지금 상태와 안내", (locale) => {
    const on = render(locale, { canManage: false, memoryEnabled: true });
    expect(switchTag(on.html)).toBeNull();
    expect(on.html).toContain(`>${on.y.stateOn}<`);
    expect(on.html).toContain(on.y.managerNote);
    const off = render(locale, { canManage: false, memoryEnabled: false });
    expect(off.html).toContain(`>${off.y.stateOff}<`);
  });
  it("저장하는 동안에는 스위치가 잠긴다", () => {
    const d = getDictionary("ko");
    const html = renderToStaticMarkup(
      <AiSettingsView
        copy={{ s: d.aiSettings, setup: { on: d.aiSetup.on, ask: d.aiSetup.ask, consent: d.aiSetup.consent, band: d.aiSetup.band }, yura: getYuraMemorySettingsCopy("ko") }}
        state={STATE}
        usage={{ percent: null, counts: ZERO }}
        access={{ view: true, pause: true, resume: true, revoke: true }}
        variant="pc"
        localeTag="ko-KR"
        timeZone={null}
        month={12}
        resetMonth={{ year: 2027, month: 1 }}
        resumeHref=""
        saving
        yura={{ canManage: true, memoryEnabled: true }}
        onPause={() => {}}
        onRevoke={() => {}}
        onMemory={() => {}}
      />,
    );
    expect(switchTag(html)).toContain("disabled");
  });
  it("설정을 읽지 못하면 줄을 그리지 않는다 — 나머지 화면은 그대로", () => {
    const { html, y, s } = render("ko", null);
    expect(html).not.toContain(y.memoryBody);
    expect(switchTag(html)).toBeNull();
    expect(html).toContain(s.usesH);
  });
});

describe("이번 달 사용량 — 유라 줄", () => {
  it.each(LOCALES)("%s — 유라 질문 · 기억 요약 횟수를 그 언어 숫자 형식으로", (locale) => {
    const { html, y, s } = render(locale);
    const num = new Intl.NumberFormat(LOCALE_TAG[locale]);
    expect(html).toContain(`<dt>${y.rowChats}</dt><dd class="num">${s.count.replace("{n}", num.format(1234))}</dd>`);
    expect(html).toContain(`<dt>${y.rowMemories}</dt><dd class="num">${s.count.replace("{n}", num.format(56))}</dd>`);
  });
  it("유라만 쓴 회사도 「아직 쓴 기록이 없어요」가 아니라 횟수를 보여 준다", () => {
    const { html, s, y } = render("ko", { canManage: true, memoryEnabled: true }, { ...ZERO, yuraChats: 3 }, null);
    expect(html).not.toContain(s.usageEmpty);
    expect(html).toContain(y.rowChats);
  });
  it("아무것도 안 쓴 새 회사는 빈 안내", () => {
    const { html, s, y } = render("ko", { canManage: true, memoryEnabled: true }, ZERO, null);
    expect(html).toContain(s.usageEmpty);
    expect(html).not.toContain(y.rowChats);
  });
  it("금액은 없다", () => {
    for (const locale of LOCALES) expect(render(locale).html).not.toMatch(/[$¥￥]|USD|JPY/);
  });
});
