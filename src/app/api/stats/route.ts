import { computeStats } from "@/lib/stats";
import { ensureSeeded } from "@/db/seed";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  await ensureSeeded();
  return Response.json(await computeStats(session.id));
}
