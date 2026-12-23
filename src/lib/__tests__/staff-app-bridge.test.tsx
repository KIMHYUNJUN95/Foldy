// R2-2 — 앱 표시가 서버 첫 그림에 그대로 실리는지(깜빡임 · 하이드레이션 차이 없음)와 보안 문자 화면의 빈 키 안내.
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AppCaptcha } from "@/app/auth/app-captcha/app-captcha";
import { StaffAppProvider, useStaffApp } from "@/components/native/staff-app-bridge";

vi.mock("@/app/auth/login/turnstile-widget", () => ({
  TurnstileWidget: ({ siteKey }: { siteKey: string }) => <div data-widget={siteKey} />,
}));

function Probe() {
  return <span>{useStaffApp() ? "app" : "web"}</span>;
}

const copy = { done: "DONE", failed: "FAILED", prompt: "PROMPT", unavailable: "UNAVAILABLE" };

describe("StaffAppProvider", () => {
  it("값이 없으면(브라우저 · PWA · Capacitor 앱) 웹 모양", () => {
    expect(renderToString(<Probe />)).toContain("web");
    expect(renderToString(<StaffAppProvider value={false}><Probe /></StaffAppProvider>)).toContain("web");
  });

  it("서버가 준 값이 첫 그림에 바로 쓰인다", () => {
    expect(renderToString(<StaffAppProvider value><Probe /></StaffAppProvider>)).toContain("app");
  });
});

describe("보안 문자 화면", () => {
  it("키가 있으면 안내 문구와 위젯만 그린다 — 토큰 자리(숨은 칸 · 폼)는 없다", () => {
    const html = renderToString(<AppCaptcha copy={copy} lang="ja" siteKey="site-key" />);
    expect(html).toContain("PROMPT");
    expect(html).toContain('data-widget="site-key"');
    expect(html).toContain('lang="ja"');
    expect(html).not.toContain("UNAVAILABLE");
    expect(html).not.toMatch(/<form|<input/);
  });

  it("키가 없으면 멈춰 있지 않고 안내한다", () => {
    const html = renderToString(<AppCaptcha copy={copy} lang="ko" siteKey={null} />);
    expect(html).toContain("UNAVAILABLE");
    expect(html).not.toContain("data-widget");
  });
});
