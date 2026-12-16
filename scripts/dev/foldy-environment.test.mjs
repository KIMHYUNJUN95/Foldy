import { test, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, copyFileSync, lstatSync, symlinkSync, readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

test("공유할 파일만으로 역할·스킬·훅이 동작하고 개인 설정은 제외된다", () => {
  const cwd = mkdtempSync(join(tmpdir(), "foldy-shared-"));
  try {
    const files = execFileSync("git", ["ls-files","-z","--cached","--others","--exclude-standard","--",
      ".claude/agents",".claude/skills",".claude/settings.example.json",".agents/skills",".codex/agents",
      ".codex/hooks.json",".gitignore","scripts/dev/foldy-*.mjs","docs/planning/00-session-start.md"],
      { encoding:"utf8" }).split("\0").filter(Boolean);
    for (const file of files) {
      const dest = join(cwd,file);
      mkdirSync(dirname(dest), { recursive:true });
      if (lstatSync(file).isSymbolicLink()) symlinkSync(readlinkSync(file), dest);
      else copyFileSync(file,dest);
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
    const run = (cmd,args,input="") => execFileSync(cmd,args,{cwd,input,encoding:"utf8",env:{...env,HOME:cwd}});
    run("git",["init","-q"]);
    const result = run(process.execPath,["scripts/dev/foldy-assistants.mjs","--check"]);
    expect(result).toMatch(/roles: 14, audits: 8, shared: 5, local: 0/);
    const context = (mode,input) => run(process.execPath,["scripts/dev/foldy-context.mjs",mode],input);
    for (const file of [".claude/settings.example.json",".codex/hooks.json"]) {
      const {hooks} = JSON.parse(readFileSync(join(cwd,file),"utf8"));
      expect(hooks.SessionStart[0].hooks[0].command).toContain('foldy-context.mjs" start');
      expect(hooks.UserPromptSubmit[0].hooks[0].command).toContain('foldy-context.mjs" prompt');
    }
    expect(context("agent",JSON.stringify({tool_input:{model:"haiku"}}))).toContain('"deny"');
    expect(context("agent","{}")).toBe("");
    expect(context("prompt","mock-private-input")).not.toContain("mock-private-input");
    const start = execFileSync(process.execPath,["scripts/dev/foldy-context.mjs","start"],{encoding:"utf8"});
    expect(start).toContain("공동 작업 현황");
    expect(context("prompt")).toContain("foldy-team");
  } finally {
    rmSync(cwd,{recursive:true,force:true});
  }
});
