import { handleGuestReplyPreview } from "@/lib/app-api/guest-write";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleGuestReplyPreview(request, (await params).id);
}
