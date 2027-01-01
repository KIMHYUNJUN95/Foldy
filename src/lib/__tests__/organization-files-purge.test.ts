import { readFileSync, readdirSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/types/database";

/** 지운 회사의 저장소 파일 정리 — 가짜 저장소로 안전 확인 · 끝까지 지우기 · 이어 하기 · 끝남 조건을 본다. */
vi.mock("server-only", () => ({}));
const hoisted = vi.hoisted(() => ({ afterTasks: [] as Array<() => Promise<void>>, afterThrows: false, service: null as unknown }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => {
    if (hoisted.afterThrows) throw new Error("outside request");
    hoisted.afterTasks.push(task);
  },
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => hoisted.service }));

import { GET, POST } from "@/app/api/cron/organization-files/route";
import { ORGANIZATION_FILE_BUCKETS, RETAINED_FILE_BUCKETS } from "@/lib/organization-files/buckets";
import { PURGE_SETTLE_MS, purgeOrganizationFiles, purgePendingOrganizationFiles, scheduleOrganizationFilePurge } from "@/lib/organization-files/purge";

const ORG = "22222222-2222-4222-8222-222222222222";
const NEAR = "22222222-2222-4222-8222-222222222223"; // 끝 한 글자만 다름
const T0 = Date.parse("2026-12-25T00:00:00Z");
const FAR = Number.MAX_SAFE_INTEGER;

type Job = {
  organization_id: string;
  requested_at: string;
  last_attempt_at: string | null;
  attempts: number;
  completed_at: string | null;
  last_error_code: string | null;
};

class FakeService {
  files = new Map<string, Set<string>>();
  organizations = new Set<string>();
  jobs: Job[] = [];
  removeCalls: { bucket: string; paths: string[] }[] = [];
  listCalls = 0;
  organizationError = false;
  hang: (target: string) => boolean = () => false;
  jobReadError = false;
  jobWriteError = false;
  failList: (bucket: string) => boolean = () => false;
  failRemove: (bucket: string, paths: string[]) => boolean = () => false;
  ignoreRemove: (path: string) => boolean = () => false;
  onRemove: (bucket: string) => void = () => {};
  onList: () => void = () => {};

  add(bucket: string, ...paths: string[]) {
    const set = this.files.get(bucket) ?? new Set<string>();
    for (const path of paths) set.add(path);
    this.files.set(bucket, set);
  }
  all(bucket: string) {
    return [...(this.files.get(bucket) ?? [])].sort();
  }
  job(organizationId = ORG, requestedAt = T0) {
    const job: Job = {
      organization_id: organizationId,
      requested_at: new Date(requestedAt).toISOString(),
      last_attempt_at: null,
      attempts: 0,
      completed_at: null,
      last_error_code: null,
    };
    this.jobs.push(job);
    return job;
  }

  storage = {
    from: (bucket: string) => ({
      // 실제 Storage 처럼 한 단계만, 폴더는 id 없이, 최대 1000개.
      list: async (prefix: string, options: { limit: number; offset: number }) => {
        this.listCalls += 1;
        this.onList();
        if (!prefix) throw new Error("bucket root listed");
        if (this.hang(`list:${bucket}`)) return new Promise<never>(() => {});
        if (this.failList(bucket)) return { data: null, error: { message: "down" } };
        const names = new Map<string, string | null>();
        for (const path of this.files.get(bucket) ?? []) {
          if (!path.startsWith(`${prefix}/`)) continue;
          const [head, ...rest] = path.slice(prefix.length + 1).split("/");
          names.set(head, rest.length > 0 ? null : path);
        }
        const rows = [...names].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, id]) => ({ name, id }));
        return { data: rows.slice(options.offset, options.offset + Math.min(options.limit, 1000)), error: null };
      },
      remove: async (paths: string[]) => {
        this.removeCalls.push({ bucket, paths });
        if (this.hang(`remove:${bucket}`)) return new Promise<never>(() => {});
        if (this.failRemove(bucket, paths)) return { data: null, error: { message: "down" } };
        for (const path of paths) if (!this.ignoreRemove(path)) this.files.get(bucket)?.delete(path);
        this.onRemove(bucket);
        return { data: [], error: null };
      },
    }),
  };

  rpcCalls: [string, unknown][] = [];
  async rpc(name: string, args: { p_limit: number }) {
    this.rpcCalls.push([name, args]);
    if (this.hang(`rpc:${name}`)) return new Promise<never>(() => {});
    if (this.jobReadError) return { data: null, error: { code: "PGRST202" } };
    const rows = this.jobs.filter((job) => job.completed_at === null);
    rows.sort((a, b) => (a.last_attempt_at ?? "").localeCompare(b.last_attempt_at ?? ""));
    return { data: rows.slice(0, args.p_limit).map((job) => ({ organization_id: job.organization_id })), error: null };
  }

  from(table: string) {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let patch: Partial<Job> | null = null;
    let single = false;
    const run = () => {
      if (table === "organizations") {
        if (this.organizationError) return { data: null, error: { code: "XX000" } };
        const rows = [...this.organizations].map((id) => ({ id })).filter((row) => filters.every((f) => f(row)));
        return { data: rows[0] ?? null, error: null };
      }
      if (table !== "organization_file_purge_jobs") throw new Error(`unexpected table ${table}`);
      if (patch ? this.jobWriteError : this.jobReadError) return { data: null, error: { code: "PGRST205" } };
      const rows = this.jobs.filter((row) => filters.every((f) => f(row)));
      if (patch) {
        for (const row of rows) Object.assign(row, patch);
        return { data: null, error: null };
      }
      if (!single) throw new Error("job list read without the DB function");
      return { data: rows[0] ? { ...rows[0] } : null, error: null };
    };
    const chain = {
      select: () => chain,
      update: (value: Partial<Job>) => ((patch = value), chain),
      eq: (key: string, value: unknown) => (filters.push((row) => row[key] === value), chain),
      is: (key: string, value: unknown) => (filters.push((row) => row[key] === value), chain),
      maybeSingle: () => ((single = true), chain),
      then: (resolve: (value: unknown) => unknown) =>
        this.hang(`${patch ? "update" : "select"}:${table}`) ? new Promise<never>(() => {}) : Promise.resolve(run()).then(resolve),
    };
    return chain;
  }
}

let fake: FakeService;
const client = () => fake as unknown as SupabaseClient<Database>;
const purge = (id = ORG, deadline = FAR) => purgeOrganizationFiles(client(), id, deadline);
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 + 1000 });
  fake = new FakeService();
  hoisted.service = fake;
  hoisted.afterTasks = [];
  hoisted.afterThrows = false;
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("버킷 목록", () => {
  it("마이그레이션이 만드는 버킷은 모두 지우기 · 남기기 목록 중 한 곳에만 있다", () => {
    const created = new Set<string>();
    for (const file of readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql"))) {
      const sql = readFileSync(`supabase/migrations/${file}`, "utf8").replace(/--.*$/gm, "");
      for (const statement of sql.matchAll(/insert\s+into\s+storage\.buckets\b[^;]*;/gi)) {
        const ids = [...statement[0].matchAll(/\(\s*'([a-z0-9-]+)'\s*,\s*'\1'/g)].map((match) => match[1]);
        expect(ids.length, `${file}: 버킷 이름을 읽지 못했다`).toBeGreaterThan(0);
        for (const id of ids) created.add(id);
      }
    }
    expect([...created].sort()).toEqual([...ORGANIZATION_FILE_BUCKETS, ...RETAINED_FILE_BUCKETS].sort());
  });
});

describe("다른 회사 파일은 건드리지 않는다", () => {
  it("모든 버킷에서 그 회사 폴더만 지운다 — id 가 비슷한 회사 · 맨 위 파일 · 보관 버킷은 그대로", async () => {
    fake.job();
    const others = [`${NEAR}/a.jpg`, `${NEAR}/x/${ORG}/a.jpg`, `${ORG}-old/a.jpg`, `${ORG}.jpg`, "root.jpg"];
    for (const bucket of [...ORGANIZATION_FILE_BUCKETS, ...RETAINED_FILE_BUCKETS]) fake.add(bucket, `${ORG}/a.jpg`, `${ORG}/b/c/d/e/f.pdf`, ...others);
    expect(await purge()).toEqual({ status: "pending", removed: ORGANIZATION_FILE_BUCKETS.length * 2, errorCode: null });
    for (const bucket of ORGANIZATION_FILE_BUCKETS) expect(fake.all(bucket)).toEqual([...others].sort());
    for (const bucket of RETAINED_FILE_BUCKETS) expect(fake.all(bucket)).toHaveLength(others.length + 2);
    expect(fake.removeCalls.flatMap((call) => call.paths).every((path) => path.startsWith(`${ORG}/`))).toBe(true);
  });

  it.each(["", "/", "..", "%", ORG.slice(0, 8), `${ORG}/`, ` ${ORG}`, ORG.replace(/2/g, "A"), `${ORG}/../${NEAR}`])("잘못된 id 「%s」는 저장소를 부르지 않는다", async (id) => {
    fake.job(id);
    fake.add("request-images", `${ORG}/a.jpg`, `${NEAR}/a.jpg`);
    expect(await purge(id)).toEqual({ status: "failed", removed: 0, errorCode: "invalid_id" });
    expect(fake.listCalls + fake.removeCalls.length).toBe(0);
  });

  it("이상한 이름은 건너뛰고 나머지는 모두 지운다 — 끝내지 않고 unsafe_path 로 남긴다", async () => {
    const job = fake.job();
    vi.setSystemTime(T0 + PURGE_SETTLE_MS * 2);
    const odd = [`${ORG}/../${NEAR}/a.jpg`, `${ORG}//a.jpg`, `${ORG}/./a.jpg`, ...Array.from({ length: 5 }, (_, i) => `${ORG}/r/${i}//x.jpg`)];
    const good = Array.from({ length: 450 }, (_, i) => `${ORG}/r/${i}/ok.jpg`);
    fake.add("transport-receipts", ...odd, ...good, `${NEAR}/a.jpg`);
    fake.add("staff-documents", `${ORG}/a.jpg`);
    expect(await purge()).toEqual({ status: "failed", removed: 451, errorCode: "unsafe_path" });
    expect(fake.all("transport-receipts")).toEqual([...odd, `${NEAR}/a.jpg`].sort());
    expect(await purge()).toEqual({ status: "failed", removed: 0, errorCode: "unsafe_path" });
    expect(job).toMatchObject({ completed_at: null, last_error_code: "unsafe_path" });
  });
});

describe("회사가 확실히 없을 때만", () => {
  beforeEach(() => fake.add("request-images", `${ORG}/a.jpg`));

  it("회사가 있으면 아무것도 지우지 않는다", async () => {
    const job = fake.job();
    fake.organizations.add(ORG);
    expect(await purge()).toEqual({ status: "blocked", removed: 0, errorCode: "organization_exists" });
    expect(fake.removeCalls).toEqual([]);
    expect(job).toMatchObject({ completed_at: null, last_error_code: "organization_exists" });
  });

  it("회사 조회가 실패하면 지우지 않는다", async () => {
    fake.job();
    fake.organizationError = true;
    expect(await purge()).toMatchObject({ status: "failed", removed: 0, errorCode: "organization_check_failed" });
    expect(fake.removeCalls).toEqual([]);
  });

  it("지우는 도중 회사가 다시 생기면 다음 묶음부터 모든 버킷을 멈춘다", async () => {
    fake.job();
    fake.add("board-attachments", ...Array.from({ length: 450 }, (_, i) => `${ORG}/${i}.jpg`));
    fake.onRemove = () => fake.organizations.add(ORG);
    expect(await purge()).toMatchObject({ status: "blocked", errorCode: "organization_exists" });
    expect(fake.removeCalls).toHaveLength(1);
    expect(fake.all("request-images")).toHaveLength(1);
  });

  it("작업 줄이 없거나 · 못 읽거나(마이그레이션 전) · 못 적으면 지우지 않는다", async () => {
    expect(await purge()).toEqual({ status: "skipped", removed: 0, errorCode: null });
    fake.jobReadError = true;
    expect(await purge()).toMatchObject({ status: "failed", errorCode: "job_read_failed" });
    fake.jobReadError = false;
    fake.job();
    fake.jobWriteError = true;
    expect(await purge()).toMatchObject({ status: "failed", errorCode: "job_write_failed" });
    expect(fake.removeCalls).toEqual([]);
  });
});

describe("끝까지 지우기", () => {
  it("한 폴더 2,500개 · 폴더 1,300개 · 깊은 폴더를 모두 지운다", async () => {
    fake.job();
    fake.add("request-images", ...Array.from({ length: 2500 }, (_, i) => `${ORG}/flat/${i}.jpg`));
    fake.add("recruit-resumes", ...Array.from({ length: 1300 }, (_, i) => `${ORG}/${i}/cv.pdf`));
    fake.add("staff-documents", `${ORG}/${"d/".repeat(40)}x.jpg`);
    expect(await purge()).toEqual({ status: "pending", removed: 3801, errorCode: null });
    for (const bucket of ORGANIZATION_FILE_BUCKETS) expect(fake.all(bucket)).toEqual([]);
    expect(Math.max(...fake.removeCalls.map((call) => call.paths.length))).toBeLessThanOrEqual(200);
  });

  it("버킷 하나가 실패해도 다른 버킷은 지우고, 다음에 이어서 지운다", async () => {
    const job = fake.job();
    fake.add("announcement-images", `${ORG}/a.jpg`);
    fake.add("request-images", `${ORG}/a.jpg`);
    fake.add("staff-documents", `${ORG}/a.jpg`);
    fake.failList = (bucket) => bucket === "announcement-images";
    fake.failRemove = (bucket) => bucket === "request-images";
    expect(await purge()).toEqual({ status: "failed", removed: 1, errorCode: "list_failed" });
    expect(job).toMatchObject({ attempts: 1, completed_at: null, last_error_code: "list_failed" });
    fake.failList = () => false;
    fake.failRemove = () => false;
    expect(await purge()).toEqual({ status: "pending", removed: 2, errorCode: null });
    expect(job).toMatchObject({ attempts: 2, last_error_code: null });
  });

  it("지웠다고 하지만 남는 파일이 있으면 나머지는 지우고 not_removed 로 멈춘다", async () => {
    fake.job();
    fake.add("request-images", ...Array.from({ length: 500 }, (_, i) => `${ORG}/${i}.jpg`));
    fake.ignoreRemove = (path) => path === `${ORG}/0.jpg`;
    expect(await purge()).toMatchObject({ status: "failed", errorCode: "not_removed" });
    expect(fake.all("request-images")).toEqual([`${ORG}/0.jpg`]);
  });

  it("지우기 오류가 이어지면 버킷마다 세 번에서 그만둔다", async () => {
    fake.job();
    fake.add("request-images", ...Array.from({ length: 2000 }, (_, i) => `${ORG}/${i}.jpg`));
    fake.failRemove = () => true;
    expect(await purge()).toMatchObject({ status: "failed", removed: 0, errorCode: "remove_failed" });
    expect(fake.removeCalls).toHaveLength(3);
  });

  it("시간이 다 되면 남기고, 실행할 때마다 조금이라도 나아간다", async () => {
    const job = fake.job();
    fake.add("recruit-resumes", ...Array.from({ length: 30 }, (_, i) => `${ORG}/${i}/cv.pdf`));
    fake.onList = () => vi.advanceTimersByTime(1000);
    const first = await purge(ORG, Date.now() + 20_000);
    expect(first).toMatchObject({ status: "pending", errorCode: "time_limit" });
    expect(first.removed).toBeGreaterThan(0);
    expect(job.completed_at).toBeNull();
    for (let i = 0; i < 10 && fake.all("recruit-resumes").length > 0; i += 1) await purge(ORG, Date.now() + 20_000);
    expect(fake.all("recruit-resumes")).toEqual([]);
  });
});

describe("응답 없는 요청 · 버킷 차례", () => {
  /** 가짜 시계를 돌려 결과를 받는다. 걸린 시간도 돌려준다. */
  async function settle<T>(work: Promise<T>) {
    const startedAt = Date.now();
    let done = false;
    void work.finally(() => (done = true));
    for (let i = 0; i < 600 && !done; i += 1) await vi.advanceTimersByTimeAsync(1000);
    expect(done, "멈춰 있다").toBe(true);
    return { result: await work, seconds: (Date.now() - startedAt) / 1000 };
  }

  it("목록이 멈추면 그 버킷만 넘기고 다른 버킷은 지운다", async () => {
    fake.job();
    fake.add("announcement-images", `${ORG}/a.jpg`);
    fake.add("staff-documents", `${ORG}/a.jpg`);
    fake.hang = (target) => target === "list:announcement-images";
    const { result } = await settle(purge());
    expect(result).toEqual({ status: "failed", removed: 1, errorCode: "request_timeout" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("지우기가 멈추면 지웠다고 세지 않는다", async () => {
    const job = fake.job();
    fake.add("request-images", `${ORG}/a.jpg`);
    fake.hang = (target) => target === "remove:request-images";
    const { result } = await settle(purge());
    expect(result).toEqual({ status: "failed", removed: 0, errorCode: "remove_failed" });
    expect(job.completed_at).toBeNull();
  });

  it("마감을 넘겨 기다리지 않는다", async () => {
    fake.job();
    fake.add("announcement-images", `${ORG}/a.jpg`);
    fake.hang = (target) => target.startsWith("remove:");
    const { result, seconds } = await settle(purge(ORG, Date.now() + 15_000));
    expect(result).toMatchObject({ status: "pending", removed: 0, errorCode: "time_limit" });
    expect(seconds).toBeLessThanOrEqual(16);
  });

  it("앞 버킷의 지우기 실패가 다음 버킷의 시간 초과에 가려지지 않는다", async () => {
    const job = fake.job();
    fake.add("announcement-images", `${ORG}/a.jpg`);
    fake.add("board-attachments", `${ORG}/a.jpg`);
    fake.failRemove = (bucket) => bucket === "announcement-images";
    // 세 번째 목록 = 다음 버킷. 그 뒤 회사 조회가 마감까지 멈춘다.
    fake.onList = () => void (fake.listCalls === 3 && vi.setSystemTime(Date.now() + 5000));
    fake.hang = (target) => target === "select:organizations" && fake.listCalls >= 3;
    const { result } = await settle(purge(ORG, Date.now() + 12_000));
    expect(result).toEqual({ status: "failed", removed: 0, errorCode: "remove_failed" });
    expect(job.last_error_code).toBe("remove_failed");
  });

  it.each(["select:organizations", "remove:request-images"])("같은 버킷에서 지우기가 실패한 뒤 %s 가 마감에 걸려도 remove_failed 로 남는다", async (target) => {
    const job = fake.job();
    fake.add("request-images", ...Array.from({ length: 250 }, (_, i) => `${ORG}/${i}.jpg`));
    let failed = false;
    fake.failRemove = () => {
      failed = true;
      vi.setSystemTime(Date.now() + 5000);
      return true;
    };
    fake.hang = (value) => failed && value === target;
    const { result } = await settle(purge(ORG, Date.now() + 12_000));
    expect(result).toEqual({ status: "failed", removed: 0, errorCode: "remove_failed" });
    expect(job.last_error_code).toBe("remove_failed");
  });

  it.each([
    ["select:organizations", "organization_check_failed"],
    ["select:organization_file_purge_jobs", "job_read_failed"],
    ["update:organization_file_purge_jobs", "job_write_failed"],
  ])("DB 가 멈추면(%s) 지우지 않고 %s", async (target, errorCode) => {
    fake.job();
    fake.add("request-images", `${ORG}/a.jpg`);
    fake.hang = (value) => value === target;
    const { result } = await settle(purge());
    expect(result).toEqual({ status: "failed", removed: 0, errorCode });
    expect(fake.removeCalls).toEqual([]);
  });

  it("시도마다 시작 버킷이 달라, 앞 버킷이 시간을 다 써도 뒤 버킷까지 차례가 온다", async () => {
    fake.job();
    const last = ORGANIZATION_FILE_BUCKETS[ORGANIZATION_FILE_BUCKETS.length - 1];
    fake.add(last, `${ORG}/a.jpg`);
    fake.hang = (target) => target.startsWith("list:") && target !== `list:${last}`;
    for (let i = 0; i < ORGANIZATION_FILE_BUCKETS.length; i += 1) await settle(purge(ORG, Date.now() + 15_000));
    expect(fake.all(last)).toEqual([]);
  });
});

describe("끝남 — 24시간 뒤에도 비어 있을 때만", () => {
  it("비어 있어도 24시간 전에는 끝내지 않는다", async () => {
    const job = fake.job();
    vi.setSystemTime(T0 + PURGE_SETTLE_MS - 1);
    expect(await purge()).toMatchObject({ status: "pending" });
    expect(job.completed_at).toBeNull();
    vi.setSystemTime(T0 + PURGE_SETTLE_MS);
    expect(await purge()).toEqual({ status: "completed", removed: 0, errorCode: null });
    expect(job.completed_at).not.toBeNull();
    expect(await purge()).toMatchObject({ status: "skipped" });
  });

  it("늦게 들어온 파일은 지우고, 그다음 실행에서 비어 있어야 끝낸다", async () => {
    const job = fake.job();
    await purge();
    fake.add("guest-message-media", `${ORG}/late/a.jpg`);
    vi.setSystemTime(T0 + PURGE_SETTLE_MS + 1);
    expect(await purge()).toEqual({ status: "pending", removed: 1, errorCode: null });
    expect(job.completed_at).toBeNull();
    expect(await purge()).toMatchObject({ status: "completed" });
  });

  it("두 실행이 겹쳐도 모두 지워지고 다른 회사는 그대로다", async () => {
    fake.job();
    fake.add("request-images", `${NEAR}/a.jpg`, ...Array.from({ length: 1500 }, (_, i) => `${ORG}/${i % 7}/${i}.jpg`));
    const results = await Promise.all([purge(), purge()]);
    expect(results.every((result) => result.status === "pending")).toBe(true);
    expect(fake.all("request-images")).toEqual([`${NEAR}/a.jpg`]);
  });

  it("그사이 새로 예약된 작업은 옛 실행이 끝났다고 적지 않는다", async () => {
    const job = fake.job();
    vi.setSystemTime(T0 + PURGE_SETTLE_MS * 2);
    fake.onList = () => (job.requested_at = new Date().toISOString());
    await purge();
    expect(job.completed_at).toBeNull();
  });
});

describe("남은 작업 이어 하기", () => {
  it("되살아난 회사는 blocked 로 따로 세고 로그만 남기며, 다음 회사로 간다", async () => {
    fake.job(ORG).last_attempt_at = new Date(T0).toISOString();
    fake.job(NEAR);
    fake.organizations.add(NEAR);
    fake.add("request-images", `${ORG}/a.jpg`, `${NEAR}/a.jpg`);
    expect(await purgePendingOrganizationFiles(client(), FAR)).toEqual({ blocked: 1, completed: 0, failed: 0, pending: 1, removed: 1 });
    expect(errorLog).toHaveBeenCalledWith("[organization-files] stopped", { code: "organization_exists" });
    expect(fake.all("request-images")).toEqual([`${NEAR}/a.jpg`]);
  });

  it("목록은 DB 함수로만 읽고, 못 읽거나 멈추면 아무것도 지우지 않는다", async () => {
    fake.job();
    fake.add("request-images", `${ORG}/a.jpg`);
    fake.jobReadError = true;
    expect(await purgePendingOrganizationFiles(client(), FAR)).toBeNull();
    fake.jobReadError = false;
    fake.hang = (target) => target.startsWith("rpc:");
    const hung = purgePendingOrganizationFiles(client(), FAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await hung).toBeNull();
    expect(fake.removeCalls).toEqual([]);
    expect(fake.rpcCalls).toEqual(Array(2).fill(["organization_file_purge_pending", { p_limit: 50 }]));
  });

  it("로그에 경로 · 파일 이름 · 회사 id 를 남기지 않는다", async () => {
    fake.job();
    fake.add("request-images", `${ORG}/private-name.jpg`);
    fake.failRemove = () => true;
    await purge();
    expect(errorLog).toHaveBeenCalled();
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/private-name|22222222/);
  });
});

describe("삭제 직후 한 번", () => {
  it("응답 뒤에 돌고 대문자 id 도 받는다", async () => {
    const id = "abcdefab-2222-4222-8222-222222222222";
    fake.job(id);
    fake.add("request-images", `${id}/a.jpg`);
    scheduleOrganizationFilePurge(id.toUpperCase());
    expect(fake.removeCalls).toEqual([]);
    await hoisted.afterTasks[0]();
    expect(fake.all("request-images")).toEqual([]);
  });

  it("예약하지 못하거나 도중에 던져도 부른 쪽은 그대로다", async () => {
    hoisted.afterThrows = true;
    expect(() => scheduleOrganizationFilePurge(ORG)).not.toThrow();
    hoisted.afterThrows = false;
    hoisted.service = null;
    scheduleOrganizationFilePurge(ORG);
    await expect(hoisted.afterTasks[0]()).resolves.toBeUndefined();
  });
});

describe("/api/cron/organization-files", () => {
  const call = (handler: typeof GET, token?: string) =>
    handler(new NextRequest("http://localhost/api/cron/organization-files", { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  beforeEach(() => vi.stubEnv("CRON_SECRET", "test-cron-secret"));

  it("CRON_SECRET 이 없으면 404, 틀리면 403 — 아무것도 지우지 않는다", async () => {
    fake.job();
    fake.add("request-images", `${ORG}/a.jpg`);
    expect((await call(GET)).status).toBe(403);
    expect((await call(POST, "wrong")).status).toBe(403);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(GET, "test-cron-secret")).status).toBe(404);
    expect(fake.removeCalls).toEqual([]);
  });

  it("맞는 값이면 남은 작업을 하고 건수만 돌려준다. 실패가 있으면 500", async () => {
    fake.job();
    fake.add("request-images", `${ORG}/a.jpg`);
    const response = await call(GET, "test-cron-secret");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ blocked: 0, completed: 0, failed: 0, ok: true, pending: 1, removed: 1 });
    fake.organizations.add(ORG);
    const blocked = await call(GET, "test-cron-secret");
    expect(blocked.status).toBe(200);
    expect(await blocked.json()).toMatchObject({ blocked: 1, failed: 0, ok: true });
    fake.organizationError = true;
    expect((await call(POST, "test-cron-secret")).status).toBe(500);
    fake.jobReadError = true;
    expect((await call(POST, "test-cron-secret")).status).toBe(500);
  });

  it("vercel.json 에 하루 한 번 일정이 있다", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(crons.find((cron) => cron.path === "/api/cron/organization-files")?.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
  });
});
