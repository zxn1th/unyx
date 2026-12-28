import { countUsers, getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  const hasUsers = (await countUsers()) > 0;
  return Response.json({ user, hasUsers });
}
