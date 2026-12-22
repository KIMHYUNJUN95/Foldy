import { NextResponse, type NextRequest } from "next/server";
import { cleanupTaskUploads } from "@/lib/task-upload-cleanup";
import { cleanupUnconfirmedSignups } from "@/lib/auth/unconfirmed-signup-cleanup";
import { cleanupExpiredIdDocuments, cleanupOrphanIdUploads } from "@/lib/staff-documents/retention";
import { runTaskReminders, type TaskReminderResult } from "@/lib/notifications/task-reminders";
import { runIdDocumentExpiryReminders, type IdDocumentReminderResult } from "@/lib/notifications/id-document-reminders";
import {
  loadScheduledOrgs,
  loadScheduledRunsDone,
  markScheduledRunDone,
  pruneScheduledRuns,
  runScheduledOrgs,
} from "@/lib/notifications/scheduled-orgs";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";

// 시간 기반 알림(할 일 마감 임박 · 기한 초과, 재류카드 만료) + 하루 한 번 정리.
//
// N3(2026-12-13): Vercel Cron 에서 pg_cron + Vault 토큰으로 옮겼다(`202612230101_n3_…`, 알림 보내기와 같은
// `notification_dispatch_cron_token_ok`). 사람 · 외부 크론은 `CRON_SECRET`(Bearer 헤더만 — ?secret= 은 기록에 남는다).
//   - `task-reminders`(매시 정각): 회사마다 **그 회사 시간대의 기준 시각**(`task.due_soon` · `residence_card.expiring`
//     reference_time, 없으면 08:00 — 예전 23:00 UTC 와 같은 도쿄 08:00)부터 6시간 안이면 그 회사를 돈다. 다 돈 (회사, 날짜)는
//     `notification_scheduled_runs` 에 끝남 표시 → 창 안의 다음 틱은 건너뛴다. 두 번 보내기는 dedupe 키가 막는다.
//     창이 자정을 넘으면(기준 시각 18시 이후) 0시 뒤 틱도 **기준 날짜**(`org.today`)로 돈다 — 알림은 기준 시각이 있던 날 몫.
//   - `daily-maintenance`(23:00 UTC, body {"cleanup":true}): **정리만** — 「확인 안 된 오래된 가입 정리」(2026-10-09) ·
//     「신분 서류 보관 기한 정리」(docs/product/41 §6) · 「주인 없는 업로드 정리」. 같은 23:00 UTC 의 매시 틱이 알림을 맡으므로
//     여기서는 알림을 다시 계산하지 않는다(오래된 끝남 표시 지우기는 여기서). 서로 막지 않게 따로 감싼다.
//   - 회사는 id 순 · 틱마다 시작점을 돌리고(`rotateForTick`), 할 일 · 재류카드 반복마다 따로 20초 예산 — 넘으면 새 회사를 시작하지
//     않는다(`deferredOrganizations`). 밀린 회사는 끝남 표시가 없어 창(6시간) 안의 다음 매시 틱이 다시 집는다. 실패한 회사도 같다.
//   - `?organizationId=` 손으로 다시 돌리기: 그 회사만 · 시각 창 · 끝남 표시 무시(다시 돌림) · 정리는 건너뜀.
// 정확한 규칙은 `src/lib/notifications/task-reminders.ts` · `id-document-reminders.ts`.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 회사 설정이 없을 때 할 일 · 재류카드 알림 기준 시각(08:00, 회사 시간대) — 제품 기본값. */
const DEFAULT_REMINDER_MINUTES = 8 * 60;
/** 기준 시각부터 6시간 — 시간이 모자라 밀린 회사 · 실패한 회사 · 서머타임으로 빠진 시간을 다음 매시 틱이 다시 집게. */
const REMINDER_WINDOW_MINUTES = 6 * 60;
/**
 * 반복(할 일 · 재류카드)마다 따로 — 새 회사를 시작할지만 본다(돌고 있는 회사는 끝까지). 20초 × 2 에 마지막 회사 몫을 더해도
 * 라우트 60초 안에 들도록 넉넉히. 넘으면 그 회사는 끝남 표시가 없어 다음 틱이 다시.
 */
const REMINDER_LOOP_BUDGET_MS = 20_000;

function isUuid(value: string | null) {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function wantsCleanup(request: NextRequest): Promise<boolean> {
  if (request.nextUrl.searchParams.get("cleanup") === "1") return true;
  if (request.method !== "POST") return false;
  try {
    const body = (await request.json()) as unknown;
    return Boolean(body && typeof body === "object" && (body as { cleanup?: unknown }).cleanup === true);
  } catch {
    return false;
  }
}

type Failure = { checked: false; error: string };

async function guarded<T>(label: string, run: () => Promise<T>): Promise<T | Failure> {
  try {
    return await run();
  } catch (error) {
    console.error(`[tasks/reminders] ${label} failed`, error instanceof Error ? error.message.slice(0, 200) : "unknown");
    return { checked: false, error: `${label}_failed` };
  }
}

async function handle(request: NextRequest) {
  const auth = await authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "notification_dispatch_cron_token_ok",
    "tasks/reminders",
  );
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.status === 404 ? "not_found" : "forbidden" },
      { status: auth.status },
    );
  }

  const organizationIdParam = request.nextUrl.searchParams.get("organizationId");
  if (organizationIdParam && !isUuid(organizationIdParam)) {
    return NextResponse.json({ ok: false, error: "invalid_organization_id" }, { status: 400 });
  }
  const cleanup = !organizationIdParam && (await wantsCleanup(request));

  try {
    const service = getSupabaseServiceClient();
    const now = new Date();
    const organizationId = organizationIdParam ?? undefined;

    const cleanupOnly: Failure = { checked: false, error: "skipped_cleanup_run" };
    const force = Boolean(organizationId);
    const logOrgError = (label: string) => (error: unknown) =>
      console.error(`[tasks/reminders] org ${label} failed`, error instanceof Error ? error.message.slice(0, 200) : "unknown");

    const tasks = cleanup ? cleanupOnly : await guarded("task_reminders", async () => {
      const orgs = await loadScheduledOrgs(service, {
        eventKey: "task.due_soon",
        defaultMinutes: DEFAULT_REMINDER_MINUTES,
        windowMinutes: REMINDER_WINDOW_MINUTES,
        now,
        organizationId,
      });
      const counts: TaskReminderResult = { scanned: 0, dueSoonTasks: 0, overdueTasks: 0, notificationsAttempted: 0, failed: 0 };
      const loop = await runScheduledOrgs(orgs, {
        now,
        tickMinutes: 60,
        budgetMs: REMINDER_LOOP_BUDGET_MS,
        force,
        done: force ? new Set() : await loadScheduledRunsDone(service, "task_reminders", orgs),
        run: async (org) => {
          const r = await runTaskReminders(service, {
            organizationId: org.organizationId,
            timezone: org.timezone,
            now,
            today: org.today,
          });
          counts.scanned += r.scanned;
          counts.dueSoonTasks += r.dueSoonTasks;
          counts.overdueTasks += r.overdueTasks;
          counts.notificationsAttempted += r.notificationsAttempted;
          counts.failed += r.failed;
          // 읽기 실패 · 넣기 실패가 있으면 끝남 표시 없이 다음 틱이 다시(이미 들어간 것은 dedupe 가 막음 — 이미 보냄은 실패 아님).
          return r.failed === 0;
        },
        markDone: (org) => markScheduledRunDone(service, "task_reminders", org),
        onError: logOrgError("task reminders"),
      });
      return { ...counts, ...loop };
    });

    const idDocumentExpiry = cleanup ? cleanupOnly : await guarded("expiry_reminders", async () => {
      const orgs = await loadScheduledOrgs(service, {
        eventKey: "residence_card.expiring",
        defaultMinutes: DEFAULT_REMINDER_MINUTES,
        windowMinutes: REMINDER_WINDOW_MINUTES,
        now,
        organizationId,
      });
      const counts: IdDocumentReminderResult = { scanned: 0, due: 0, created: 0, failed: 0 };
      const loop = await runScheduledOrgs(orgs, {
        now,
        tickMinutes: 60,
        budgetMs: REMINDER_LOOP_BUDGET_MS,
        force,
        done: force ? new Set() : await loadScheduledRunsDone(service, "id_document_expiry", orgs),
        run: async (org) => {
          const r = await runIdDocumentExpiryReminders(service, { organizationId: org.organizationId, today: org.today });
          counts.scanned += r.scanned;
          counts.due += r.due;
          counts.created += r.created;
          counts.failed += r.failed;
          // 넣기에 실패한 알림이 있으면 끝남 표시 없이 다음 틱이 다시(이미 들어간 것은 dedupe 가 막음).
          return r.failed === 0;
        },
        markDone: (org) => markScheduledRunDone(service, "id_document_expiry", org),
        onError: logOrgError("expiry reminders"),
      });
      return { ...counts, ...loop };
    });

    const skipped: Failure = { checked: false, error: organizationIdParam ? "skipped_for_org_run" : "skipped_not_cleanup_run" };
    const signupCleanup = cleanup ? await guarded("signup_cleanup", () => cleanupUnconfirmedSignups(service)) : skipped;
    const idDocumentCleanup = cleanup ? await guarded("id_document_cleanup", () => cleanupExpiredIdDocuments(service)) : skipped;
    const idUploadCleanup = cleanup ? await guarded("id_upload_cleanup", () => cleanupOrphanIdUploads(service)) : skipped;
    const scheduledRunsCleanup = cleanup ? await guarded("scheduled_runs_cleanup", () => pruneScheduledRuns(service, now)) : skipped;

    const taskUploadCleanup = cleanup ? await guarded("task_upload_cleanup", () => cleanupTaskUploads(service, now)) : skipped;
    return NextResponse.json({ ok: true, tasks, taskUploadCleanup, signupCleanup, idDocumentCleanup, idUploadCleanup, scheduledRunsCleanup, idDocumentExpiry });
  } catch (error) {
    console.error("[tasks/reminders] failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    return NextResponse.json({ ok: false, error: "reminders_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
