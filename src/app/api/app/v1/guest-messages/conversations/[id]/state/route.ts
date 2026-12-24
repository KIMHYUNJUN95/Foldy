import { handleGuestState } from "@/lib/app-api/guest-write";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleGuestState(request, (await params).id);
}
