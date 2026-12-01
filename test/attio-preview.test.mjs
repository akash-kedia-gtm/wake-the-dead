import assert from "node:assert/strict";
import { test } from "node:test";
import { previewAttio } from "../supabase/functions/crm-import/attio.ts";

const batch = "relaypilot_closed_lost_20261130_v1";
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const record = (n, values = {}) => ({
  id: { record_id: uuid(n) },
  values: { demo_batch: [{ value: batch }], ...values },
});

test("preview counts every linked note and excludes open deals", async () => {
  const deals = Array.from({ length: 20 }, (_, i) => record(i + 1, {
    stage: [{ status: { title: "Lost" } }],
    associated_company: [{ target_record_id: uuid(100 + i) }],
    associated_people: [{ target_record_id: uuid(200 + i) }],
  }));
  const companies = deals.map((_, i) => record(100 + i));
  const contacts = deals.map((_, i) => record(200 + i));
  const seller = record(300, { demo_record_role: [{ value: "Seller context" }] });
  let noteRequests = 0;
  const fetcher = async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer test-only");
    const path = new URL(url);
    if (path.pathname === "/v2/notes") {
      noteRequests++;
      assert.equal(init.method, "GET");
      const parentId = path.searchParams.get("parent_record_id");
      const parent = path.searchParams.get("parent_object");
      const number = Number(parentId.slice(-12));
      const count = parent === "people" ? (number < 209 ? 4 : 3) : 1;
      return Response.json({ data: Array.from({ length: count }, (_, i) => ({
        id: { note_id: uuid(number * 10 + i) },
        parent_record_id: parentId,
        content_plaintext: "Private synthetic note body",
      })) });
    }
    assert.equal(init.method, "POST");
    const { filter } = JSON.parse(init.body);
    if (path.pathname.endsWith("/deals/records/query")) {
      assert.equal(filter.demo_batch, batch);
      return Response.json({ data: [...deals, record(999, { stage: [{ status: { title: "Lead" } }] })] });
    }
    assert.equal(filter.$and[0].demo_batch, batch);
    if (path.pathname.endsWith("/people/records/query")) return Response.json({ data: contacts });
    return Response.json({ data: filter.$and[1].demo_record_role ? [seller] : companies });
  };
  assert.deepEqual(await previewAttio("test-only", fetcher), {
    status: "preview_ok", source: "attio", batch, lostDeals: 20, companies: 20, contacts: 20,
    contactNotes: 69, dealNotes: 20, companyBrainNotes: 1,
  });
  assert.equal(noteRequests, 41);
});

test("CRM cron keeps its fixture route and preview requires a server token", async (t) => {
  let handler;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ status: "ok" });
  });
  const calls = [];
  const env = { SUPABASE_URL: "https://db.example.com", SUPABASE_SECRET_KEY: "sb_secret_fake" };
  globalThis.Deno = { serve: (callback) => { handler = callback; }, env: { get: (key) => env[key] } };
  t.after(() => { delete globalThis.Deno; });
  await import("../supabase/functions/crm-import/index.ts");
  const request = (path, authenticated) => new Request("https://example.com/functions/v1/crm-import" + path, {
    method: "POST", headers: authenticated ? { "x-wtd-token": "test-only" } : {},
  });
  assert.equal((await handler(request("/attio/preview", false))).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await handler(request("/attio/preview", true))).status, 503);
  assert.equal(calls[0].p_action, "read_file");
  assert.equal((await handler(request("", true))).status, 200);
  assert.equal(calls[1].p_action, "import");
  assert.equal(calls[1].p_data.companies.length, 4);
});
