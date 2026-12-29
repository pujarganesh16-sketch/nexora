import "@supabase/functions-js/edge-runtime.d.ts"
import { withSupabase } from "@supabase/server"
import { processWorkflowBatch, type WorkflowAdminClient } from "./worker.ts"

export default {
  fetch: withSupabase({ auth: "secret" }, async (request, context) => {
    if (request.method !== "POST") {
      return Response.json({ ok: false, error: "Method not allowed." }, { status: 405 })
    }

    try {
      const admin = context.supabaseAdmin as unknown as WorkflowAdminClient
      const result = await processWorkflowBatch(admin, 10)
      return Response.json({ ok: true, ...result })
    } catch (cause) {
      console.error("Workflow worker batch failed:", cause)
      return Response.json(
        { ok: false, error: "Workflow worker batch could not be processed." },
        { status: 500 },
      )
    }
  }),
}
