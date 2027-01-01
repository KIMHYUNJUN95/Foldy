import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { YURA_EXCLUDED_ACTIONS } from "@/lib/ai-yura/tools/excluded-actions";
import { YURA_ACTION_LIMITS } from "@/lib/ai-yura/tools/action-limits";
import { YURA_PLANNED_ACTIONS } from "@/lib/ai-yura/tools/planned-actions";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraActionLimit, YuraBundle, YuraExcludedAction, YuraPlannedAction, YuraTool } from "@/lib/ai-yura/tools/types";
import { actionTargetExists, checkYuraActionCoverage, exportedFunctionNames, isServerActionFile, scanServerActions, unregisteredMessage } from "./action-coverage";

/**
 * 유라 등록 검사(문서 51c §7) — **새 서버 액션을 더하면 이 테스트가 실패한다.**
 * 고치는 법: 유라가 할 일이면 `src/lib/ai-yura/tools/planned-actions.ts`(또는 묶음의 도구 `action`)에,
 * 아니면 `excluded-actions.ts` 에 이유와 함께 적는다.
 */

const ROOT = process.cwd();
const real = scanServerActions(ROOT);
const check = (over: Partial<Parameters<typeof checkYuraActionCoverage>[0]> = {}) =>
  checkYuraActionCoverage({
    bundles: YURA_BUNDLES,
    excluded: YURA_EXCLUDED_ACTIONS,
    limits: YURA_ACTION_LIMITS,
    planned: YURA_PLANNED_ACTIONS,
    scanned: real.keys,
    targetExists: (key) => actionTargetExists(ROOT, key),
    ...over,
  });

describe("유라 등록부 — 지금 코드", () => {
  it("훑기가 서버 액션을 찾는다(빈 결과로 통과하지 않는다)", () => {
    expect(real.keys.length).toBeGreaterThan(500);
    expect(real.keys).toContain("src/actions/yura-chat.ts#listYuraConversationsAction");
  });

  it("함수인지 알 수 없는 내보내기가 없다", () => {
    expect(real.unsupported).toEqual([]);
  });

  it("모든 서버 액션이 도구 · 예정 · 제외 중 정확히 한 곳에 있고, 목록의 모양이 맞다", () => {
    expect(check()).toEqual([]);
  });

  it("세 목록의 합이 훑은 수와 같다", () => {
    const registered = YURA_BUNDLES.flatMap((bundle) => bundle.tools).filter((tool) => real.keys.includes(tool.action)).length;
    expect(registered + Object.keys(YURA_PLANNED_ACTIONS).length + Object.keys(YURA_EXCLUDED_ACTIONS).length).toBe(real.keys.length);
  });
});

describe("유라 등록부 — 새 서버 액션을 더하면 실패한다", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yura-coverage-"));
  afterAll(() => fs.rmSync(temp, { force: true, recursive: true }));
  const write = (rel: string, source: string) => {
    const full = path.join(temp, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, source);
  };

  it("파일 이름이 아니라 「use server」 표시로 찾는다", () => {
    write("src/app/demo/whatever-name.ts", `// 머리말\n/* 주석 */\n"use server";\n\nimport { x } from "y";\nexport type Input = { a: string };\nexport async function createDemoThing(input: Input) {\n  return x(input);\n}\nexport const renameDemoThing = async (id: string) => id;\nfunction hidden() {}\n`);
    write("src/app/demo/actions.ts", `import "server-only";\nexport async function notAnAction() {}\n`);
    write("src/app/demo/__tests__/actions.test.ts", `"use server";\nexport async function inTest() {}\n`);
    const scanned = scanServerActions(temp);
    expect(scanned.keys).toEqual(["src/app/demo/whatever-name.ts#createDemoThing", "src/app/demo/whatever-name.ts#renameDemoThing"]);
    expect(scanned.unsupported).toEqual([]);
  });

  it("등록하지 않은 새 서버 액션 → 정해진 글로 실패", () => {
    const added = scanServerActions(temp).keys;
    const problems = check({ scanned: [...real.keys, ...added] });
    expect(problems).toEqual(added.map(unregisteredMessage));
    expect(problems[0]).toBe("새 서버 액션 `src/app/demo/whatever-name.ts#createDemoThing` 이 유라에 등록되지 않았습니다. 도구로 등록하거나 제외 목록에 이유를 적으세요.");
  });

  it("예정 목록이나 제외 목록에 적으면 통과한다", () => {
    const [first, second] = scanServerActions(temp).keys;
    const problems = check({
      excluded: { ...YURA_EXCLUDED_ACTIONS, [second]: { note: "화면 보조", reason: "screen_only" } },
      planned: { ...YURA_PLANNED_ACTIONS, [first]: { bundle: "demo", risk: "low", stage: "Y6" } },
      scanned: [...real.keys, first, second],
    });
    expect(problems).toEqual([]);
  });

  it("훑기가 읽지 못하는 내보내기는 따로 알린다", () => {
    expect(exportedFunctionNames(`export { a } from "./a";\nexport default async function b() {}\nexport const c = wrap(async () => {});\nexport const d = 1;\n`).unsupported).toHaveLength(4);
    expect(isServerActionFile(`'use server'\nexport async function a() {}`)).toBe(true);
    expect(isServerActionFile(`import "x";\n"use server";`)).toBe(false);
    expect(exportedFunctionNames(`export const a = async () => {}, b = async () => {};\n`).unsupported).toHaveLength(1);
  });

  it("함수 안에 쓴 「use server」도 놓치지 않고 알린다", () => {
    write("src/app/inline/page.tsx", `export default function Page() {\n  async function save() {\n    "use server";\n  }\n  return null;\n}\n`);
    write("src/app/inline/one-line.tsx", `const save = async () => { "use server"; };\n`);
    expect(scanServerActions(temp).unsupported).toHaveLength(2);
    fs.rmSync(path.join(temp, "src/app/inline"), { recursive: true });
  });
});

describe("유라 등록부 — 규칙마다 실패하는 경우", () => {
  const A = "src/app/demo/actions.ts#doThing";
  const B = "src/app/demo/actions.ts#otherThing";
  const tool = (over: Partial<YuraTool> = {}): YuraTool => ({
    action: A,
    capability: ["ops_admin.access"],
    description: "Demo.",
    guard: "in-action",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "demo_thing",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: async () => ({ data: {}, evidence: [], ok: true }),
    secretOutput: false,
    ...over,
  });
  const bundle = (tools: YuraTool[], over: Partial<YuraBundle> = {}): YuraBundle => ({
    anyCapability: [],
    defaultLevel: "read",
    key: "demo",
    keywords: { en: ["demo"], ja: ["デモ"], ko: ["데모"] },
    summary: "Demo bundle.",
    surfaces: ["admin"],
    tools,
    ...over,
  });
  const run = (input: { bundles?: YuraBundle[]; limits?: Record<string, YuraActionLimit>; planned?: Record<string, YuraPlannedAction>; excluded?: Record<string, YuraExcludedAction>; scanned?: string[]; targetExists?: (key: string) => boolean }) =>
    checkYuraActionCoverage({ bundles: [], excluded: {}, planned: {}, scanned: [], targetExists: () => false, ...input });

  it("바른 등록은 통과한다", () => {
    expect(run({ bundles: [bundle([tool()])], excluded: { [B]: { note: "화면 보조", reason: "screen_only" } }, scanned: [A, B] })).toEqual([]);
  });

  it("일부만 허용한 액션은 제한을 지킨다고 적어야 도구가 된다", () => {
    const limits = { [A]: { note: "멈춤만", secretOutput: true } };
    expect(run({ limits, planned: { [A]: { bundle: "demo", risk: "read", stage: "Y5-2" } }, scanned: [A] })).toEqual([]);
    expect(run({ bundles: [bundle([tool()])], limits, scanned: [A] })).toHaveLength(2);
    expect(run({ bundles: [bundle([tool({ secretOutput: true })])], limits, scanned: [A] })).toHaveLength(1);
    expect(run({ bundles: [bundle([tool({ limitHandled: "멈춤만 부른다", secretOutput: true })])], limits, scanned: [A] })).toEqual([]);
  });

  it("제한이 있는 액션을 제외로 옮기거나 지우면 실패(제한이 조용히 사라지지 않게)", () => {
    const limits = { [A]: { note: "멈춤만" } };
    expect(run({ excluded: { [A]: { note: "lib 본체를 부른다", reason: "replaced" } }, limits, scanned: [A] })).toHaveLength(1);
    expect(run({ limits })).toHaveLength(1);
  });

  it("없어진 함수를 가리키면 실패(도구 · 예정 · 제외)", () => {
    expect(run({ bundles: [bundle([tool()])] })).toHaveLength(1);
    expect(run({ planned: { [A]: { bundle: "demo", risk: "read", stage: "Y5-2" } } })).toHaveLength(1);
    expect(run({ excluded: { [A]: { note: "x", reason: "replaced" } } })).toHaveLength(1);
    // lib 본체를 가리키는 도구는 그 함수가 실제로 있으면 된다.
    expect(run({ bundles: [bundle([tool({ action: "src/lib/demo.ts#readDemo" })])], targetExists: () => true })).toEqual([]);
  });

  it("같은 함수가 두 곳에 있으면 실패", () => {
    expect(run({ bundles: [bundle([tool()])], planned: { [A]: { bundle: "demo", risk: "read", stage: "Y5-2" } }, scanned: [A] })).toHaveLength(1);
    expect(run({ excluded: { [A]: { note: "x", reason: "replaced" } }, planned: { [A]: { bundle: "demo", risk: "read", stage: "Y5-2" } }, scanned: [A] })).toHaveLength(1);
  });

  it("제외 이유가 8가지가 아니거나 note 가 비면 실패", () => {
    expect(run({ excluded: { [A]: { note: "x", reason: "because" as never } }, scanned: [A] })).toHaveLength(1);
    expect(run({ excluded: { [A]: { note: "  ", reason: "secret" } }, scanned: [A] })).toHaveLength(1);
  });

  it("forbidden · auth · platform 은 도구로도 예정으로도 둘 수 없다", () => {
    for (const reason of ["forbidden", "auth", "platform"] as const) {
      expect(run({ bundles: [bundle([tool()])], excluded: { [A]: { note: "x", reason } }, scanned: [A] }).some((p) => p.includes("51c §5-7"))).toBe(true);
      expect(run({ excluded: { [A]: { note: "x", reason } }, planned: { [A]: { bundle: "demo", risk: "high", stage: "Y7" } }, scanned: [A] }).some((p) => p.includes("51c §5-7"))).toBe(true);
    }
  });

  it("도구에 판정 칸이 빠지면 실패", () => {
    for (const over of [{ risk: undefined }, { capability: [] }, { permissionSource: undefined }, { guard: undefined }] as Array<Partial<YuraTool>>) {
      expect(run({ bundles: [bundle([tool(over as never)])], scanned: [A] })).toHaveLength(1);
    }
    expect(run({ bundles: [bundle([tool({ capability: "own", permissionSource: "own" })])], scanned: [A] })).toEqual([]);
  });

  it("낮음인데 되돌리기도 이유도 없으면 실패", () => {
    const write = {} as NonNullable<YuraTool["write"]>;
    expect(run({ bundles: [bundle([tool({ risk: "low", write })])], scanned: [A] })).toHaveLength(1);
    expect(run({ bundles: [bundle([tool({ noUndoReason: "다시 누르면 된다", risk: "low", write })])], scanned: [A] })).toEqual([]);
    expect(run({ bundles: [bundle([tool({ risk: "low", write: { ...write, undo: async () => ({ ok: true }) } })])], scanned: [A] })).toEqual([]);
  });

  it("쓰는 도구인데 확인 카드의 틀이 없거나, 읽기인데 있으면 실패", () => {
    expect(run({ bundles: [bundle([tool({ risk: "medium" })])], scanned: [A] })).toHaveLength(1);
    expect(run({ bundles: [bundle([tool({ risk: "read", write: {} as NonNullable<YuraTool["write"]> })])], scanned: [A] })).toHaveLength(1);
  });

  it("손님 · Beds24 · 돈으로 나가는데 높음이 아니면 실패(도구 · 예정)", () => {
    const write = {} as NonNullable<YuraTool["write"]>;
    for (const outside of ["guest", "beds24", "money"] as const) {
      expect(run({ bundles: [bundle([tool({ write, outside, risk: "medium" })])], scanned: [A] })).toHaveLength(1);
      expect(run({ bundles: [bundle([tool({ write, outside, risk: "high" })])], scanned: [A] })).toEqual([]);
      expect(run({ planned: { [A]: { bundle: "demo", outside, risk: "medium", stage: "Y6" } }, scanned: [A] })).toHaveLength(1);
    }
  });

  it("쓰는 도구에 확인 카드가 없으면 실패", () => {
    expect(run({ bundles: [bundle([tool({ risk: "medium" })])], scanned: [A] })).toHaveLength(1);
  });

  it("예정 목록의 단계가 위험과 맞지 않으면 실패", () => {
    expect(run({ planned: { [A]: { bundle: "demo", risk: "read", stage: "Y6" } }, scanned: [A] })).toHaveLength(1);
    expect(run({ planned: { [A]: { bundle: "demo", risk: "high", stage: "Y6" } }, scanned: [A] })).toHaveLength(1);
    expect(run({ planned: { [A]: { bundle: "Demo Bundle", risk: "low", stage: "Y6" } }, scanned: [A] })).toHaveLength(1);
  });

  it("묶음 낱말이 세 언어 모두 없으면 실패", () => {
    expect(run({ bundles: [bundle([tool()], { keywords: { en: ["demo"], ja: [], ko: ["데모"] } })], scanned: [A] })).toHaveLength(1);
  });

  it("묶음의 도구 설명이 상한을 넘으면 실패", () => {
    expect(run({ bundles: [bundle([tool({ description: "x".repeat(4001) })])], scanned: [A] })).toHaveLength(1);
  });

  it("도구 이름 · 묶음 이름이 겹치거나 load_bundle 을 쓰면 실패", () => {
    expect(run({ bundles: [bundle([tool(), tool({ action: B })])], scanned: [A, B] })).toHaveLength(1);
    expect(run({ bundles: [bundle([tool({ name: "load_bundle" })])], scanned: [A] })).toHaveLength(1);
    expect(run({ bundles: [bundle([tool()]), bundle([tool({ action: B, name: "demo_other" })])], scanned: [A, B] })).toHaveLength(1);
  });
});
