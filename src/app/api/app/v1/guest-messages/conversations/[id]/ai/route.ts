import { handleGuestAiToggle, handleGuestAiView } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 이 대화의 AI 상태 — 멈춤 · 근거 칩 · 넘긴 일(R2-4). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestAiView(request, (await context.params).id);
}

/** 이 대화만 AI 멈추기 · 다시 켜기(R2-4). */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestAiToggle(request, (await context.params).id);
}
