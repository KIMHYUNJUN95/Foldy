/** 서비스 점검(service-pause) 공용 모양 — 서버 · 화면 · 상태 API 가 같이 쓴다. 표 이름은 platform_service_pause(단일 행, 공개 칸만). */

export type ServicePauseMessages = { ko: string | null; ja: string | null; en: string | null };
export type ServicePauseState = {
  active: boolean;
  messages: ServicePauseMessages;
  endsAt: string | null;
  startedAt: string | null;
  updatedAt: string | null;
};
export type ServicePauseOperatorMeta = { startedByName: string | null };
export const SERVICE_PAUSE_PATH = "/service-pause";
export const SERVICE_PAUSE_STATUS_API = "/api/service-pause/status";
export const SERVICE_PAUSE_TABLE = "platform_service_pause";
export const SERVICE_PAUSE_ERROR = "service_paused";
