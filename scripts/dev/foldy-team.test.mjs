import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "vitest";

const script = fileURLToPath(new URL("./foldy-team.mjs", import.meta.url));

test("linked worktrees share claims, protect handoff and serialize competing writes", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "foldy-team-")));
  const root = join(base, "root");
  const other = join(base, "other");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: base, env });
  const run = async (cwd, ...args) => JSON.parse((await promisify(execFile)(process.execPath, [script, ...args], { cwd, env })).stdout);
  try {
    git("init", "-q", root);
    git("-C", root, "-c", "user.name=test", "-c", "user.email=a@example.invalid", "commit", "-qm", "test", "--allow-empty");
    git("-C", root, "worktree", "add", "-q", "--detach", other);
    expect(await run(root, "list")).toEqual([]);
    symlinkSync("src/lib", join(root, "alias"));
    await expect(run(root, "claim", "claude", "a", "alias")).rejects.toThrow(/링크/);
    await expect(run(root, "claim", "claude", "a", "alias/file")).rejects.toThrow(/링크/);
    const [{ generation }] = await run(root, "claim", "claude", "a", "src/lib/");
    await expect(run(other, "claim", "codex", "b", "./src/Lib/file.ts")).rejects.toThrow(/겹칩니다/);
    await expect(run(other, "claim", "codex", "b", "src")).rejects.toThrow(/겹칩니다/);
    await expect(run(root, "claim", "codex", "b", "../outside")).rejects.toThrow(/상대 경로/);
    await expect(run(other, "release", "claude", "a", generation)).rejects.toThrow(/담당자/);
    await expect(run(root, "release", "codex", "a", generation)).rejects.toThrow(/담당자/);
    await run(root, "handoff", "claude", "a", generation, "review");
    expect(await run(other, "list")).toMatchObject([{ note: "review" }]);
    await run(root, "release", "claude", "a", generation);
    const [next] = await run(root, "claim", "claude", "a", "src/lib/");
    expect(next.generation).not.toBe(generation);
    await expect(run(root, "release", "claude", "a")).rejects.toThrow(/generation/);
    await expect(run(root, "release", "claude", "a", generation)).rejects.toThrow(/generation/);
    await expect(run(root, "handoff", "claude", "a", generation, "old")).rejects.toThrow(/generation/);
    expect(await run(other, "list")).toEqual([next]);
    await run(root, "release", "claude", "a", next.generation);
    const results = await Promise.allSettled([run(root, "claim", "claude", "c", "src"), run(other, "claim", "codex", "d", "src")]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await run(root, "list")).toHaveLength(1);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}, 15000);
