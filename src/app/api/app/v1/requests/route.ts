import { handleRequestsList } from "@/lib/app-api/requests-read";

export const dynamic = "force-dynamic";

// 앱 「업무 요청」 목록 — 몸통은 `src/lib/app-api/requests-read.ts`(docs/planning/23a §7-31).
export function GET(request: Request) {
  return handleRequestsList(request);
}
