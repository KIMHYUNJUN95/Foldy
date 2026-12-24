import { handleGuestMessageTranslation } from "@/lib/app-api/guest-write";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleGuestMessageTranslation(request, (await params).id);
}
