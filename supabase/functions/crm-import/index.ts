import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import { attioImportSnapshot } from "./attio.ts";

serve("crm-import", async (request, path) => {
  if (request.method !== "POST" || !["/", "/attio/preview"].includes(path)) {
    throw new HttpError(404, "Route not found");
  }
  // Authorize the caller before making any third-party requests.
  const rpc = backend(request);
  await rpc("read_file", { path: "company-brain.md" });
  const token = Deno.env.get("ATTIO_API_TOKEN")?.trim();
  if (!token) throw new HttpError(503, "Set ATTIO_API_TOKEN in Supabase Edge Function Secrets.");
  const input = path === "/" ? await body(request) : {};
  const { companies, brain, totals } = await attioImportSnapshot(token);
  if (path === "/attio/preview") return json({ status: "preview_ok", ...totals });
  // Only send the complete, validated batch to the transaction that switches monitoring.
  const result = await rpc<Record<string, unknown>>("import", { companies, brain, force: input.force === true });
  return json({ ...result, recordsRead: totals });
}, "attio");
