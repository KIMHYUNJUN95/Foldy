import { describe, expect, it } from "vitest";
import { clearYuraHome, readYuraHome, setYuraHome } from "@/components/ai/yura-home";

const SPOT = { side: "left", inset: 40, anchor: "top", lift: 120 } as const;

describe("유라 자리 — 로그인 세션 단위", () => {
  it("같은 사람 · 같은 화면 종류만 읽는다 — 다른 사람이면 첫 렌더부터 구석", () => {
    setYuraHome("u1:admin", SPOT);
    expect(readYuraHome("u1:admin")).toEqual(SPOT);
    expect(readYuraHome("u2:admin")).toBeNull();
    expect(readYuraHome("u1:mobile")).toBeNull();
  });

  it("로그인 화면(로그아웃 · 다시 로그인)에서 비운다 — 같은 사람이 다시 들어와도 구석", () => {
    setYuraHome("u1:admin", SPOT);
    clearYuraHome();
    expect(readYuraHome("u1:admin")).toBeNull();
  });

  it("「처음 자리로」 = 없음", () => {
    setYuraHome("u1:mobile", SPOT);
    setYuraHome("u1:mobile", null);
    expect(readYuraHome("u1:mobile")).toBeNull();
  });
});
