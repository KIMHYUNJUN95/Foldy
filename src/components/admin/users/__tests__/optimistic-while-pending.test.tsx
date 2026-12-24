import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { panelEscape } from "../panel-escape";

vi.mock("server-only", () => ({}));
vi.mock("@/actions/member-tier", () => ({ changeMemberTier: async () => ({ ok: false, error: "invalid" }) }));

const { optimisticWhilePending, usePendingOptimistic } = await import("@/components/shared/member-tier-ui");

// 단계 · 상태의 낙관적 값(0-J 뒤 후보) — 저장이 끝난 뒤에는 늘 서버 값. 예전에는 서버 값이 「바뀔 때」만 비워서,
// 새로 읽은 값이 그대로면(남이 되돌림 · 서버가 다른 값을 돌려줌 · 새로고침 실패) 낙관적 값이 계속 남았다.
describe("optimisticWhilePending", () => {
  it("저장 중에는 고른 값을 보인다(옛 값으로 깜빡이지 않는다)", () => {
    expect(optimisticWhilePending(true, "manager", "staff")).toBe("manager");
  });

  it("저장이 끝나면 서버 값 — A→B 저장 뒤 남이 B→A 로 되돌려 서버 값이 그대로여도 낙관적 값이 남지 않는다", () => {
    expect(optimisticWhilePending(false, "manager", "staff")).toBe("staff");
  });

  it("저장이 끝나고 서버가 다른 값을 돌려주면 그 값", () => {
    expect(optimisticWhilePending(false, "manager", "admin")).toBe("admin");
  });

  it("고른 값이 없으면 저장 중이어도 서버 값(같은 패널의 다른 저장)", () => {
    expect(optimisticWhilePending(true, null, "staff")).toBe("staff");
  });

  it("서버 값이 없을 때(단계를 못 읽음)도 같은 규칙", () => {
    expect(optimisticWhilePending<string | null>(false, "staff", null)).toBeNull();
    expect(optimisticWhilePending<string | null>(true, "staff", null)).toBe("staff");
  });
});

// 훅을 실제로 돌린다 — 화면을 못 그리는 환경이라 렌더 중 상태 바꾸기로 「고름 + 저장 시작 → 저장 끝 → 다른 저장 시작」을 밟는다.
describe("usePendingOptimistic (실제 실행)", () => {
  it("저장 중에는 고른 값, 끝나면 서버 값, 그 뒤 다른 저장이 시작돼도 옛 고른 값이 돌아오지 않는다", () => {
    const seen = new Map<number, string>();
    function Probe() {
      const [step, setStep] = useState(0);
      const pending = step === 1 || step === 3;
      const [shown, setOptimistic] = usePendingOptimistic<string>(pending, "staff");
      seen.set(step, shown);
      if (step === 0) {
        setOptimistic("manager");
        setStep(1);
      } else if (step < 3) {
        setStep(step + 1);
      }
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect([...seen.entries()]).toEqual([
      [0, "staff"],
      [1, "manager"],
      [2, "staff"],
      [3, "staff"],
    ]);
  });
});

describe("panelEscape", () => {
  it("권한 보기에서는 저장 중에도 Esc 로 사람 정보로 돌아간다", () => {
    expect(panelEscape({ permView: true, confirmOpen: false, saving: false })).toBe("perm");
    expect(panelEscape({ permView: true, confirmOpen: false, saving: true })).toBe("perm");
  });

  it("패널 자체는 저장 중에 닫지 않는다", () => {
    expect(panelEscape({ permView: false, confirmOpen: false, saving: false })).toBe("panel");
    expect(panelEscape({ permView: false, confirmOpen: false, saving: true })).toBeNull();
  });

  it("확인 창이 열려 있으면 패널은 Esc 를 받지 않는다", () => {
    expect(panelEscape({ permView: false, confirmOpen: true, saving: false })).toBeNull();
    expect(panelEscape({ permView: true, confirmOpen: true, saving: false })).toBeNull();
  });
});

// 화면 연결(소스 확인) — 화면을 못 그리는 환경이라, 세 화면이 위 규칙에 실제로 물려 있는지만 본다.
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const squash = (text: string) => text.replace(/\s+/g, " ");

describe("화면 연결", () => {
  it.each(["src/components/admin/users/users-console.tsx", "src/components/mobile/users/mobile-member-detail.tsx"])(
    "%s — 상태는 usePendingOptimistic 으로, 옛 「바뀌면 비우기」 키는 없다",
    (path) => {
      const src = read(path);
      expect(src).toMatch(/const \[status, setOptStatus\] = usePendingOptimistic<string>\(pending, /);
      expect(src).not.toMatch(/optStatus \?\?/);
      expect(src).not.toMatch(/dataKey/);
    },
  );

  it("단계 훅은 usePendingOptimistic 값을 그대로 내보낸다", () => {
    const src = read("src/components/shared/member-tier-ui.tsx");
    expect(src).toMatch(/const \[value, setOptTier\] = usePendingOptimistic<OrgTier \| null>\(pending, currentTier\);/);
    expect(src).not.toMatch(/optTier \?\? currentTier/);
    expect(squash(src)).toContain("return [optimisticWhilePending(pending, optimistic, server), setOptimistic];");
  });

  it("사람 패널 Esc 는 panelEscape → 패널 훅 하나(window 캡처로 따로 듣지 않는다)", () => {
    const src = squash(read("src/components/admin/users/users-console.tsx"));
    expect(src).toContain(
      "const esc = panelEscape({ permView, confirmOpen: confirm !== null || tierChange.target !== null, saving: pending || tierChange.pending });",
    );
    expect(src).toContain('useAdminPanelA11y<HTMLElement>(esc === "perm" ? () => setPermView(false) : onClose, { disabled: esc === null });');
    expect(src).not.toContain('window.addEventListener("keydown"');
  });

  it("시급 화면 — stale 이면 확인 창 닫기 → 새로 읽기 → 사람 화면과 같은 안내, 고른 값은 서버 값이 바뀔 때 되돌린다", () => {
    const src = squash(read("src/components/admin/attendance/attendance-wages-client.tsx"));
    expect(src).toContain('} else if (res.reason === "stale") {');
    const branch = src.slice(src.indexOf('} else if (res.reason === "stale") {'));
    const steps = ["setEmpConfirm(false);", "router.refresh();", "onToast(staleText);"].map((step) => branch.indexOf(step));
    expect(steps.every((at) => at > 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps[2]).toBeLessThan(branch.indexOf("} else {"));
    expect(src).toContain("staleText={dictionary.admin.users.console.errStale}");
    expect(src).toContain('if (syncedEmp !== currentEmp) { setSyncedEmp(currentEmp); setEmpType(currentEmp === "salaried" ? "salaried" : "hourly"); }');
    expect(src).toContain('console.warn("[wages] setEmploymentType threw", error);');
  });

  it("시급 화면 — 시급 바꾸기도 stale 이면 새로 읽기 → 같은 안내(패널은 그대로), 던지면 패널에 실패, 화면이 본 열린 줄을 넘긴다", () => {
    const src = squash(read("src/components/admin/attendance/attendance-wages-client.tsx"));
    const apply = src.slice(src.indexOf("function doApply() {"));
    expect(apply).toContain("expectedOpenId: row.history.find((h) => h.to == null)?.id ?? null,");
    expect(apply).toContain('console.warn("[wages] setHourlyRate threw", error); setErr(c.wageActionFailed); return;');
    const branch = apply.slice(apply.indexOf('} else if (res.reason === "stale") {'));
    const end = branch.indexOf("} else {");
    const steps = ["router.refresh();", "onToast(staleText);"].map((step) => branch.indexOf(step));
    expect(steps.every((at) => at > 0 && at < end)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(branch.slice(0, end)).not.toContain("onClose(");
  });
});
