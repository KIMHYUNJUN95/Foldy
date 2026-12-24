import { handleGuestPhotoUploads } from "@/lib/app-api/guest-write";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleGuestPhotoUploads(request, (await params).id);
}
