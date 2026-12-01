import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import { companies, companyBrain } from "../_shared/fixtures.ts";
import { previewAttio } from "./attio.ts";

serve("crm-import", async (request, path) => {
  if (request.method === "POST" && path === "/attio/preview") {
    // Verify the existing backend token through the server-only RPC before calling Attio.
    await backend(request)("read_file", { path: "company-brain.md" });
    const token = Deno.env.get("ATTIO_API_TOKEN")?.trim();
    if (!token) throw new HttpError(503, "Set ATTIO_API_TOKEN in Supabase Edge Function Secrets.");
    return json(await previewAttio(token));
  }
  if (request.method !== "POST" || path !== "/") throw new HttpError(404, "Route not found");
  const input = await body(request);
  return json(await backend(request)("import", {
    companies, brain: companyBrain, force: input.force === true,
  }));
});
