import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import { companies, fixtureChecks } from "../_shared/fixtures.ts";
import { verifyGaps } from "../_shared/questions.ts";
import { signalKinds, type Evidence, type SignalCompany, type SignalProvider } from "../_shared/signals.ts";
import { renderWiki, type RenderInput } from "../_shared/wiki.ts";
import { tavilyProvider } from "./tavily.ts";

type Job = {
  msg_id: number;
  read_ct: number;
  message: { kind: "collect"; runId: string; companyId: string; crmPath: string } | { kind: "publish"; runId: string };
};

function account(input: { name?: unknown; domain?: unknown }): SignalCompany | undefined {
  if (typeof input.name !== "string" || typeof input.domain !== "string") return;
  const name = input.name.replace(/\s+/g, " ").trim();
  const domain = input.domain.trim().toLowerCase().replace(/\.$/, "");
  if (!name || name.length > 160 || domain.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return;
  return { name, domain };
}

function isExampleDomain(domain: string) {
  return /(?:^|\.)example\.(?:com|net|org)$|\.(?:test|example|localhost|invalid|local|internal)$/.test(domain);
}

function configuredProvider(): SignalProvider | undefined {
  const preferred = Deno.env.get("SIGNALS_PROVIDER")?.trim() || "tavily";
  const apiKey = Deno.env.get("TAVILY_API_KEY")?.trim();
  if (preferred === "tavily" && apiKey) return tavilyProvider(apiKey);
}

async function runChecks(company: SignalCompany & { id?: string }, provider: SignalProvider): Promise<Evidence> {
  const checkedAt = new Date();
  const checks = await Promise.all(signalKinds.map((kind) => provider.check(company, kind, checkedAt)));
  return { mode: "live", company, checkedAt: checkedAt.toISOString(), checks };
}

serve("signals-and-wiki", async (request, path) => {
  if (request.method !== "POST" || !["/start", "/build", "/preview", "/process"].includes(path)) {
    throw new HttpError(404, "Route not found");
  }
  const rpc = backend(request);
  if (path === "/preview") {
    await rpc("read_file", { path: "wiki/index.md" });
    const company = account(await body(request));
    if (!company || isExampleDomain(company.domain)) throw new HttpError(400, "Enter a company name and public domain.");
    const provider = configuredProvider();
    if (!provider) throw new HttpError(503, "The signal provider is unavailable. Check TAVILY_API_KEY and SIGNALS_PROVIDER in Edge Function Secrets.");
    const evidence = await runChecks(company, provider);
    const successful = evidence.checks.filter((check) => check.status === "checked").length;
    return json({ status: successful === 3 ? "preview_ok" : successful ? "partial" : "provider_failed", ...evidence },
      successful ? 200 : 502);
  }
  if (path === "/start" || path === "/build") {
    const input = await body(request);
    return json(await rpc("start", { force: input.force === true, crmOnly: path === "/build" }));
  }

  const jobs = await rpc<Job[]>("read_jobs");
  const provider = configuredProvider();
  const results = await Promise.all(jobs.map(async (job) => {
    const message = job.message;
    const data = { ...message, messageId: job.msg_id };
    try {
      if (message.kind === "publish") {
        const input = await rpc<RenderInput>("render_input", { runId: message.runId });
        const wiki = renderWiki(input);
        const verified = await verifyGaps(input.gaps, wiki.index, (path) =>
          Promise.resolve(wiki.pages[path.slice("wiki/companies/".length, -3)] ?? null));
        await rpc("publish", { ...data, files: wiki.files, history: wiki.history, verified });
        return "published";
      }
      const crm = await rpc<SignalCompany | null>("read_file", { path: message.crmPath });
      const company = crm && account(crm);
      if (!company) throw new Error("Company name or domain is missing from the queued CRM snapshot");
      const subject = { ...company, id: message.companyId };
      let evidence: Evidence;
      const checkedAt = new Date().toISOString();
      if (companies.some(({ id }) => id === message.companyId)) {
        evidence = { mode: "fixture", checkedAt, company: subject, checks: fixtureChecks(message.companyId) };
      } else if (isExampleDomain(subject.domain) || !provider) {
        const detail = isExampleDomain(subject.domain)
          ? "Live check skipped for a fictional or reserved company domain."
          : "Signal provider configuration is missing.";
        evidence = { mode: "unconfigured", checkedAt, company: subject,
          checks: signalKinds.map((kind) => ({ kind, status: "not_configured", attempts: 0, detail })) };
      } else {
        evidence = await runChecks(subject, provider);
      }
      const status = evidence.checks.every((check) => check.status === "failed") ? "failed" : "saved";
      await rpc("finish_check", { ...data, status, evidence });
      return status;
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
            mode: "unconfigured", checkedAt: new Date().toISOString(),
            checks: signalKinds.map((kind) => ({ kind, status: "failed", attempts: job.read_ct })),
          },
        });
      }
      return "failed";
    }
  }));
  return json({ status: "processed", count: jobs.length, results });
}, "deterministic");
