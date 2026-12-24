import { handleGuestNote } from "@/lib/app-api/guest-write";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleGuestNote(request, (await params).id);
}
