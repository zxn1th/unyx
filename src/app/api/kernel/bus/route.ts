import { NextRequest } from "next/server";
import { KernelBus, type KernelEvent } from "@/lib/kernel";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Server-sent event stream. Cookies are sent by EventSource, so auth is enforced here. */
export async function GET(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let active = true;
      const send = (event: KernelEvent) => {
        if (!active) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          active = false;
        }
      };

      // Flush headers immediately so EventSource/fetch connects without waiting
      // for the first kernel event or heartbeat.
      try {
        controller.enqueue(encoder.encode(": connected\n\n"));
      } catch {
        active = false;
      }

      // Heartbeat every 15s to keep proxies and the browser connection alive.
      const heartbeat = setInterval(() => {
        if (!active) return;
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          active = false;
        }
      }, 15000);

      const unsubscribe = KernelBus.subscribe(send);
      cleanup = () => {
        if (!active) return;
        active = false;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
