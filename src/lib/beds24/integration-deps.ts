import "server-only";

import type { Beds24AdapterDeps } from "@/lib/beds24/integration-adapter";
import { beds24ApiBaseUrl } from "@/lib/beds24/integration-rules";
import { createSupabaseBeds24IntegrationStore } from "@/lib/beds24/integration-store";
import { scheduleIntegrationDisconnectedNotification } from "@/lib/notifications/sources/integrations";

/** 서버 액션이 쓰는 Beds24 연결 어댑터 기본 의존성 — 실제 저장소 · 전역 fetch · env API 주소(beds24-connection · beds24-integration 공용). */
export function beds24IntegrationAdapterDeps(): Beds24AdapterDeps {
  return {
    store: createSupabaseBeds24IntegrationStore(),
    fetchImpl: (url, init) => fetch(url, init),
    now: Date.now,
    baseUrl: beds24ApiBaseUrl(process.env.BEDS24_API_BASE_URL),
    onNeedsReconnect: (event) => scheduleIntegrationDisconnectedNotification({ ...event, provider: "beds24" }),
  };
}
