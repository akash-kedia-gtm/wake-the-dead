import assert from "node:assert/strict";
import { test } from "node:test";
import { tavilyProvider } from "../supabase/functions/signals-and-wiki/tavily.ts";

const company = { name: "Acme Cloud", domain: "acme-cloud.testcorp" };
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
const source = (title, path, extra = {}) => ({
  title, url: "https://acme-cloud.testcorp/" + path, content: title, published_date: daysAgo(2), ...extra,
});

test("Tavily queries keep a bounded, inspectable response separate from evidence", async () => {
  const calls = [];
  const provider = tavilyProvider("test-key", async (url, init) => {
    assert.equal(url, "https://api.tavily.com/search");
    assert.equal(init.headers.Authorization, "Bearer test-key");
    const request = JSON.parse(init.body);
    calls.push(request);
    if (request.query.includes("official careers")) return Response.json({ results: [
      source("Support Operations Manager", "jobs/old", { raw_content: "Apply for this job. This position is closed." }),
      source("Support Operations Manager", "jobs/current", { raw_content: "Apply for this job" }),
    ] });
    if (request.query.includes("new funding round")) return Response.json({ results: [
      source("OtherCo raises seed funding", "seed", { url: "https://publisher.testcorp/other-seed" }),
      source("Acme Cloud raised Series B funding", "series-b", { published_date: daysAgo(40) }),
      source("Acme Cloud closes Series C funding", "series-c"),
    ], request_id: "funding-response", usage: { credits: 1 } });
    return Response.json({ error: "Provider unavailable" }, { status: 503 });
  });
  const now = new Date();
  const [hiring, funding, news] = await Promise.all(["hiring", "funding", "news"].map((kind) =>
    provider.check(company, kind, now)));
  assert.equal(hiring.event.url, "https://acme-cloud.testcorp/jobs/current");
  assert.equal(funding.event.url, "https://acme-cloud.testcorp/series-c");
  assert.equal(funding.event.dateBasis, "source");
  assert.equal(funding.response.results.length, 3);
  assert.equal(funding.response.request_id, "funding-response");
  assert.deepEqual(funding.response.usage, { credits: 1 });
  assert.equal(news.status, "failed");
  assert.match(news.detail, /HTTP 503/);
  assert.ok(calls.every((request) => request.search_depth === "basic" && request.max_results === 5 &&
    request.auto_parameters === false && request.include_answer === false));
  assert.equal(calls[0].start_date, undefined);
  assert.ok(calls[1].start_date);
  assert.doesNotMatch(JSON.stringify([hiring, funding, news]), /test-key/);
});

test("the worker posts collection evidence before publishing linked wiki pages and index", async (t) => {
  const runId = "synthetic-run";
  const chain = [];
  const storage = new Map();
  const evidencePath = "raw/signals/real-company/" + runId + ".json";
  const realPath = "raw/crm/real-company/snapshot.json";
  const demoPath = "raw/crm/demo-company/snapshot.json";
  const base = {
    contact: { name: "Synthetic Contact", title: "Support lead" },
    deal: { id: "deal-1", status: "Lost", date: daysAgo(40).slice(0, 10),
      reason: "Budget freeze pending financing", blocker: "budget", doNotContact: false },
    notes: [],
  };
  storage.set(realPath, { ...base, ...company, id: "real-company" });
  storage.set(demoPath, { ...base, id: "demo-company", name: "Demo Company", domain: "demo.example.com" });
  let handler;
  let stage = "collection";
  let searches = 0;
  const env = { SUPABASE_URL: "https://db.testcorp", SUPABASE_SECRET_KEY: "sb_secret_example", TAVILY_API_KEY: "mock-tavily-key" };
  globalThis.Deno = { serve: (callback) => { handler = callback; }, env: { get: (key) => env[key] } };
  t.after(() => { delete globalThis.Deno; });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const input = JSON.parse(init.body);
    if (url === "https://api.tavily.com/search") {
      searches++;
      const result = input.query.includes("official careers")
        ? source("Customer Experience Manager", "jobs/manager", { raw_content: "Apply now" })
        : input.query.includes("new funding round")
        ? source("Acme Cloud raises Series A funding", "funding")
        : source("Acme Cloud expands into Europe", "expansion");
      return Response.json({ results: [result] });
    }
    const { p_action: action, p_data: data, p_token: token } = input;
    if (token !== "owner-token") {
      return Response.json({ code: "42501", message: "Invalid backend token" }, { status: 403 });
    }
    chain.push(action);
    if (action === "read_jobs") return Response.json(stage === "collection" ? [
      { msg_id: 1, read_ct: 1, message: { kind: "collect", runId, companyId: "real-company", crmPath: realPath } },
      { msg_id: 2, read_ct: 1, message: { kind: "collect", runId, companyId: "demo-company", crmPath: demoPath } },
    ] : [{ msg_id: 3, read_ct: 1, message: { kind: "publish", runId } }]);
    if (action === "read_file") return Response.json(storage.get(data.path) ?? null);
    if (action === "finish_check") {
      storage.set("raw/signals/" + data.companyId + "/" + runId + ".json", data.evidence);
    } else if (action === "render_input") {
      const accounts = [realPath, demoPath].map((crmPath) => {
        const crm = storage.get(crmPath);
        const signalPath = "raw/signals/" + crm.id + "/" + runId + ".json";
        const signals = storage.get(signalPath);
        assert.ok(signals);
        return { crmPath, crm, signalPath, signals };
      });
      return Response.json({ accounts, previous: null, gaps: [],
        brain: { name: "RelayPilot AI", product: "Support software", limits: "Verify source findings", markdown: "# Brain" },
        run: { id: runId, mode: "signals", startedAt: new Date().toISOString() } });
    } else if (action === "publish") {
      for (const [path, file] of Object.entries(data.files)) storage.set(path, file);
      assert.match(data.history, /provider tavily/);
    } else {
      assert.fail("Unexpected action " + action);
    }
    return Response.json({ status: "ok" });
  });
  await import("../supabase/functions/signals-and-wiki/index.ts");
  const post = (path, payload, token = "owner-token") => handler(new Request(
    "https://db.testcorp/functions/v1/signals-and-wiki/" + path,
    { method: "POST", headers: { "x-wtd-token": token }, body: payload && JSON.stringify(payload) },
  ));

  assert.equal((await post("preview", company, "wrong")).status, 401);
  assert.equal((await post("preview", { name: "Demo", domain: "demo.example.com" })).status, 400);
  assert.equal(searches, 0);
  assert.deepEqual((await (await post("process")).json()).results, ["saved", "saved"]);
  assert.equal(searches, 3);
  assert.deepEqual(storage.get(evidencePath).company, { ...company, id: "real-company" });
  assert.equal(storage.get("raw/signals/demo-company/" + runId + ".json").checks[0].status, "not_configured");

  stage = "publish";
  assert.deepEqual((await (await post("process")).json()).results, ["published"]);
  assert.equal(chain.filter((action) => action === "finish_check").length, 2);
  assert.ok(chain.lastIndexOf("finish_check") < chain.indexOf("publish"));
  assert.match(storage.get("wiki/signals/funding.md").markdown, /Published source/);
  assert.match(storage.get("wiki/signals/hiring.md").markdown, /Customer Experience Manager/);
  assert.match(storage.get("wiki/signals/news.md").markdown, /expands into Europe/);
  assert.match(storage.get("wiki/companies/real-company.md").markdown, /raw\/signals\/real-company/);
  assert.equal(storage.get("wiki/index.md").priorities[0].company, company.name);

  assert.equal((await post("preview", company)).status, 200);
  assert.equal(searches, 6);
  assert.equal(chain.filter((action) => action === "finish_check").length, 2);
  delete env.TAVILY_API_KEY;
  const withoutKey = await post("preview", company);
  assert.equal(withoutKey.status, 503);
  assert.match((await withoutKey.json()).error, /TAVILY_API_KEY/);
  assert.equal(searches, 6);
});
