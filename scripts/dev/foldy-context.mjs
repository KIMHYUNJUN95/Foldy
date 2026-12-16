// Shared read-only hook. Never read the prompt, credentials or other sessions.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const mode = process.argv[2];
if (mode === "start") {
  const summary = readFileSync(root + "docs/planning/00-session-start.md", "utf8");
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const dirs = (path) => readdirSync(root + path, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[a-z][a-z0-9-]*$/.test(entry.name))
    .map(entry => entry.name).sort().join(", ");
  console.log(summary);
  console.log("Foldy · 현재 작업 트리", git("rev-parse", "--short", "HEAD"),
    git("--no-optional-locks", "status", "-sb", "-uno").split("\n")[0]);
  for (const path of ["src", "src/app", "apps", "docs"]) console.log(path, dirs(path));
  console.log("공통 규칙 CLAUDE.md와 해당 문서를 직접 읽고 현재 작업 트리의 구현과 비교한다.");
  try {
    const team = execFileSync(process.execPath, [root + "scripts/dev/foldy-team.mjs", "list"],
      { cwd: root, encoding: "utf8", timeout: 2000, stdio: ["ignore","pipe","ignore"] });
    const summary = JSON.parse(team).map(({ id, owner, paths }) => ({ id, owner, paths }));
    console.log("공동 작업 현황 (참고용, 전체는 foldy-team.mjs list)", JSON.stringify(summary).slice(0, 2000));
  } catch {
    console.log("공동 현황 조회 실패. 수정 전에 foldy-team.mjs list로 확인하세요.");
  }
} else if (mode === "prompt") {
  console.log("Foldy · 한국어 · 여러 회사 지원 · 관련 문서와 스킬 확인 · 구현 전 지시 확인 · 문서와 테스트 동기화 · 수정 전 foldy-team.mjs list 및 claim · 커밋/푸시/배포는 각각 승인.");
} else if (mode === "agent") {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (/haiku/i.test(input.tool_input?.model ?? "")) {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse",
      permissionDecision: "deny", permissionDecisionReason: "Foldy Claude 모델 규칙을 확인하세요." } }));
  }
} else {
  throw new Error("Expected start, prompt or agent");
}
