// 작업 트리 루트에서 node scripts/dev/foldy-team.mjs 뒤에 다음 인자를 붙인다.
// list
// claim <claude|codex> <task-id> <상대 경로...>
// handoff <claude|codex> <task-id> <generation> "검증 결과와 다음 할 일"  (선점 유지)
// release <claude|codex> <task-id> <generation>  (담당자와 작업 트리가 일치할 때만)
// 로컬 협업용이다. 비밀값은 적지 않는다. Git 명령이나 직접 편집을 차단하지 않는다.
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";

const git = (...args) => execFileSync("git", ["rev-parse", ...args], { encoding: "utf8" }).trimEnd();
const key = path => path.normalize("NFC").toLowerCase();
const inside = (a, b) => key(a + "/").startsWith(key(b + "/"));

function checkedPath(input) {
  const path = input.split(sep).join("/").replace(/^\.\//, "").replace(/\/$/, "");
  const parts = path.split("/");
  if (isAbsolute(input) || /[\p{Cc}*?\\]/u.test(path) ||
    parts.some(p => !p || [".", "..", ".git"].includes(key(p))) ||
    inside(path, ".claude/worktrees")) throw Error("작업 트리 안의 실제 상대 경로를 지정하세요.");
  for (let i = 1; i <= parts.length; i++) {
    if (lstatSync(parts.slice(0, i).join("/"), { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("링크를 경유하지 말고 원본 경로를 지정하세요.");
  }
  return path;
}

function run([action, owner, id, ...args]) {
  const root = git("--show-toplevel");
  const file = join(git("--path-format=absolute", "--git-common-dir"), "foldy-team.json");
  const read = () => {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return [];
    if (!stat.isFile()) throw Error("현황 파일을 확인하세요.");
    const board = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(board)) throw Error("현황 형식을 확인하세요.");
    return board;
  };
  if (action === "list" && !owner) return read();
  if (process.cwd() !== root || !["claude", "codex"].includes(owner) ||
    !id || !/^[a-zA-Z0-9._-]{1,80}$/.test(id) || !["claim", "handoff", "release"].includes(action))
    throw Error("작업 트리 루트에서 실행하세요. 사용법은 스크립트 상단을 확인하세요.");
  const lock = file + ".lock";
  mkdirSync(lock, { mode: 0o700 });
  try {
    const board = read();
    const task = board.find(row => row.id === id);
    const branch = git("--abbrev-ref", "HEAD");
    const updated = new Date().toISOString();
    if (action === "claim") {
      if (task || !args.length) throw Error("새 작업 ID와 경로가 필요합니다.");
      const paths = args.map(checkedPath);
      for (const row of board) {
        if (row.paths.some(a => paths.some(b => inside(a, b) || inside(b, a))))
          throw Error("경로가 겹칩니다. 기존 작업 " + row.id);
      }
      board.push({ id, generation: randomUUID(), owner, root, branch, paths, updated });
    } else {
      if (!task || task.owner !== owner || task.root !== root || task.branch !== branch)
        throw Error("담당자, 작업 트리, 브랜치와 작업 ID를 확인하세요.");
      const generation = args.shift();
      if (!generation || generation !== task.generation)
        throw Error("처음 선점할 때 받은 generation을 확인하세요.");
      if (action === "handoff" && args.length === 1 && args[0].trim()) {
        Object.assign(task, { note: args[0], updated });
      } else if (action === "release" && !args.length) {
        board.splice(board.indexOf(task), 1);
      } else throw Error("인계할 때만 메모 한 개를 입력하세요.");
    }
    const pending = join(lock, "pending");
    writeFileSync(pending, JSON.stringify(board, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(pending, file);
    return board;
  } finally {
    // Only this invocation successfully created the private lock directory.
    // Clean a partial write too, without hiding the original failure.
    try {
      rmSync(join(lock, "pending"), { force: true });
      rmdirSync(lock);
    } catch (error) {
      console.error("잠금 해제 실패", error.message);
      process.exitCode = 1;
    }
  }
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
