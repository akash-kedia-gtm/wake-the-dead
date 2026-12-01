import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import { companies, companyBrain } from "../_shared/fixtures.ts";

serve("crm-import", async (request, path) => {
  if (request.method !== "POST" || path !== "/") throw new HttpError(404, "Route not found");
  const input = await body(request);
  // Attio will replace this fixture source. Import affects only raw CRM and monitoring.
  return json(await backend(request)("import", {
    companies, brain: companyBrain, force: input.force === true,
  }));
});
