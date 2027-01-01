import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { pickYuraLevels } from "@/components/ai-settings/ai-settings-pick";
import { YuraLevels, YuraLevelsLink, type YuraLevelsData } from "@/components/ai-settings/yura-levels";
import type { YuraBundleChoice } from "@/lib/ai-yura/tools/bundle-levels";
import { getYuraLevelsCopy } from "@/lib/yura-levels-i18n";

vi.mock("@/components/providers/session-provider", async (original) => ({ ...(await original<object>()), useSession: () => ({ session: { user: { preferredLanguage: "ko" } } }) }));
/** PC 고르기에 넘어간 것 — 고른 뒤 화면이 거르지 않는지 본다. */
const dropdowns = vi.hoisted(() => [] as Array<{ value: string; onChange: (value: string) => void }>);
vi.mock("@/components/admin/shared/adm-dropdown", async (original) => {
  const { AdmDropdown } = await original<typeof import("@/components/admin/shared/adm-dropdown")>();
  return {
    AdmDropdown: (props: Parameters<typeof AdmDropdown>[0]) => {
      dropdowns.push(props as never);
      return <AdmDropdown {...props} />;
    },
  };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}) }));

/** 설정 › AI 「유라가 할 수 있는 일」(51b §11-5). */
const copy = getYuraLevelsCopy("ko");
const bundle = (key: string, level: YuraBundleChoice["level"] = "read", levels: YuraBundleChoice["levels"] = ["off", "read"]): YuraBundleChoice => ({ changes: [], key, level, levels });
const DATA: YuraLevelsData = { bundles: [bundle("sales_calendar"), bundle("cleaning", "off")], canManage: true };
const NOTE = "권한이 있는 사람만";
const draw = (data: YuraLevelsData, variant: "pc" | "mobile" = "pc", saving = false) =>
  renderToStaticMarkup(<YuraLevels copy={copy} data={data} managerNote={NOTE} onLevel={() => {}} onRetry={() => {}} saving={saving} variant={variant} />);

describe("「유라가 할 수 있는 일」", () => {
  it("서버가 준 묶음의 줄만 보인다", () => {
    const html = draw(DATA);
    expect(html.match(/data-yura-row/g)).toHaveLength(2);
    expect(html).toContain(copy.rows.calendar.name);
    expect(html).not.toContain(copy.rows.tasks.name);
    expect(html).not.toContain(NOTE);
  });

  it("읽지 못하면 줄도 단계도 없이 까닭과 다시 시도만 — 「사용 안 함」처럼 보이지 않는다", () => {
    const html = draw("failed");
    expect(html).toContain(copy.loadFailed);
    expect(html).toContain(copy.retry);
    expect(html).not.toContain("data-yura-row");
    expect(html).not.toContain(copy.levels.off);
    expect(renderToStaticMarkup(<YuraLevelsLink copy={copy} data="failed" href="/x" />)).toContain(copy.loadFailed);
  });

  it.each(["pc", "mobile"] as const)("%s — 바꿀 수 없는 사람에게는 단추 없이 값과 한 줄 안내", (variant) => {
    const html = draw({ ...DATA, canManage: false }, variant);
    expect(html).not.toContain("<button");
    expect(html).toContain(NOTE);
    expect(html).toContain(copy.levels.read);
  });

  it("모바일은 줄 전체가 시트를 여는 단추이고, 저장 중에는 눌리지 않는다", () => {
    expect(draw(DATA, "mobile").match(/aria-haspopup="dialog"/g)).toHaveLength(2);
    expect(draw(DATA, "mobile", true).match(/disabled=""/g)).toHaveLength(2);
  });

  it("폰 · 폴드의 한 줄은 단계마다 몇 줄인지 말한다", () => {
    const html = renderToStaticMarkup(<YuraLevelsLink copy={copy} data={DATA} href="/x" />);
    expect(html).toContain("조회 1 · 사용 안 함 1");
  });

  it("줄 안의 단계가 서로 다르면 「일부만」 — 값 · 요약 모두, 고르기에는 체크가 없다", () => {
    const mixed: YuraLevelsData = { bundles: [bundle("cleaning"), bundle("linen", "off"), bundle("news")], canManage: true };
    for (const variant of ["pc", "mobile"] as const) expect(draw(mixed, variant)).toContain("일부만 조회");
    expect(renderToStaticMarkup(<YuraLevelsLink copy={copy} data={mixed} href="/x" />)).toContain("조회 1 · 일부만 조회 1");
    expect(renderToStaticMarkup(<YuraLevelsLink copy={copy} data={{ bundles: [bundle("news"), bundle("tasks")], canManage: true }} href="/x" />)).toContain("2개 항목 모두 「조회」");
  });

  it("보이는 값을 다시 골라도 그대로 넘긴다 — 섞인 줄은 고른 값이 없는 것으로 보인다", () => {
    dropdowns.length = 0;
    const onLevel = vi.fn();
    const bundles = [bundle("news"), bundle("cleaning"), bundle("linen", "off")];
    renderToStaticMarkup(<YuraLevels copy={copy} data={{ bundles, canManage: true }} managerNote={NOTE} onLevel={onLevel} onRetry={() => {}} saving={false} variant="pc" />);
    expect(dropdowns.map((item) => item.value)).toEqual(["", "read"]);
    dropdowns[1].onChange("read");
    expect(onLevel).toHaveBeenCalledWith(expect.objectContaining({ key: "news", keys: ["news"] }), "read");
  });

  it("볼 수 없는 세션은 구역이 없고, 그 밖의 실패는 읽기 실패다", () => {
    expect(pickYuraLevels({ error: "forbidden", ok: false })).toBeNull();
    expect(pickYuraLevels({ error: "failed", ok: false })).toBe("failed");
    expect(pickYuraLevels(null)).toBe("failed");
  });
});
