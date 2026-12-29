import "@supabase/functions-js/edge-runtime.d.ts"
import { withSupabase } from "@supabase/server"
import { processCleanupBatch, type CleanupAdminClient } from "./worker.ts"

export default {
  fetch: withSupabase({ auth: "secret" }, async (request, context) => {
    if (request.method !== "POST") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { allow: "POST" },
      })
    }

    try {
      // The service client is used only for the lease-checked worker RPCs and
      // Storage API removal of paths returned by the database.
      const admin = context.supabaseAdmin as unknown as CleanupAdminClient
      const result = await processCleanupBatch(admin, 10)
      const ok = result.retrySchedulingFailed === 0
      return Response.json({ ok, ...result }, { status: ok ? 200 : 500 })
    } catch (cause) {
      console.error("Document cleanup batch could not be claimed:", cause)
      return Response.json(
        { ok: false, error: "Cleanup batch could not be processed." },
        { status: 500 },
      )
    }
  }),
}
