import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("모바일 하위 로딩은 공통 셸을 사용한다", () => {
  const root = "src/app/mobile";
  const files = readdirSync(root, { recursive: true, encoding: "utf8" });
  expect(readFileSync(join(root, "loading.tsx"), "utf8")).toContain("<MobileShellPlaceholder");
  for (const file of files.filter(name => name.endsWith("/loading.tsx"))) {
    expect(readFileSync(join(root, file), "utf8"), file).toContain("@/app/mobile/loading");
  }
});

it("건물·객실·예약·검색 결과를 기다리는 동안 같은 로딩을 사용한다", () => {
  const picker = readFileSync("src/components/tasks/context-picker-sheet.tsx", "utf8");
  expect(picker).not.toContain("<Loader2");
  for (const flag of ["resSearchLoading", "buildingsLoading", "roomsLoading", "resLoading"]) {
    expect(picker).toMatch(new RegExp(flag + "\\s*\\?\\s*\\(\\s*<PickerLoading"));
  }
});
