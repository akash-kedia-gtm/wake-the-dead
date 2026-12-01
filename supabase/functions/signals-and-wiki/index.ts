import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import { fixtureChecks, type SignalKind } from "../_shared/fixtures.ts";
import { renderWiki, type RenderInput } from "../_shared/wiki.ts";

type Job = {
  msg_id: number;
  read_ct: number;
  message: { kind: "collect"; runId: string; companyId: string } | { kind: "publish"; runId: string };
};

const signalKinds: SignalKind[] = ["hiring", "funding", "news"];

serve("signals-and-wiki", async (request, path) => {
  if (request.method !== "POST" || !["/start", "/process"].includes(path)) {
    throw new HttpError(404, "Route not found");
  }
  const rpc = backend(request);
  if (path === "/start") {
    const input = await body(request);
    return json(await rpc("start", { force: input.force === true }));
  }

  const jobs = await rpc<Job[]>("read_jobs");
  const results = await Promise.all(jobs.map(async (job) => {
    const message = job.message;
    const data = { ...message, messageId: job.msg_id };
    try {
      if (message.kind === "publish") {
        const input = await rpc<RenderInput>("render_input", { runId: message.runId });
        await rpc("publish", { ...data, files: renderWiki(input, message.runId) });
        return "published";
      }
      await rpc("finish_check", {
        ...data, status: "saved",
        evidence: { mode: "fixture", checkedAt: new Date().toISOString(), checks: fixtureChecks(message.companyId) },
      });
      return "saved";
    } catch (error) {
      console.error("Signal job failed", job.msg_id, "attempt", job.read_ct,
        error instanceof Error ? error.message : "unknown error");
      if (job.read_ct < 3) return "retry_pending";
      if (message.kind === "publish") {
        await rpc("fail_publish", data);
      } else {
        await rpc("finish_check", {
          ...data, status: "failed",
          evidence: {
            mode: "fixture", checkedAt: new Date().toISOString(),
            checks: signalKinds.map((kind) => ({ kind, status: "failed" })),
          },
        });
      }
      return "failed";
    }
  }));
  return json({ status: "processed", count: jobs.length, results });
});
