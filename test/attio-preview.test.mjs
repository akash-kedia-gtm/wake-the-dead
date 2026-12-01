import assert from "node:assert/strict";
import { test } from "node:test";
import { attioImportSnapshot } from "../supabase/functions/crm-import/attio.ts";

const batch = "relaypilot_closed_lost_20261130_v1";
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const record = (n, values = {}) => ({
  id: { record_id: uuid(n) },
  values: { demo_batch: [{ value: batch }], ...values },
});

test("Attio import groups and preserves the complete closed-lost batch", async () => {
  const deals = Array.from({ length: 20 }, (_, i) => record(i + 1, {
    stage: [{ status: { title: "Lost" } }],
    demo_lost_date: [{ value: "2026-09-21" }],
    demo_loss_reason: [{ value: "Budget freeze pending financing" }],
    demo_do_not_contact: [{ value: i === 0 }],
    associated_company: [{ target_record_id: uuid(100 + i) }],
    associated_people: [{ target_record_id: uuid(200 + i) }],
  }));
  const companies = deals.map((_, i) => record(100 + i, {
    name: [{ value: "[DEMO] Sample " + i }],
    domains: [{ domain: "sample-" + i + ".example.com" }],
  }));
  const contacts = deals.map((_, i) => record(200 + i, {
    name: [{ full_name: "Synthetic Contact " + i }],
    job_title: [{ value: "Head of Support" }],
  }));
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
        title: parent === "companies" ? "Company brain and wiki rules" : "Demo call | 2026-08-21 | Follow-up",
        created_at: "2026-11-30T10:00:00Z",
        content_plaintext: "Private synthetic note body",
        content_markdown: parent === "companies" ? "## Offering\n\nSynthetic seller profile." : "Private synthetic note body",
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
  const snapshot = await attioImportSnapshot("test-only", fetcher);
  assert.deepEqual(snapshot.totals, {
    source: "attio", batch, lostDeals: 20, companies: 20, contacts: 20,
    contactNotes: 69, dealNotes: 20, companyBrainNotes: 1,
  });
  assert.equal(snapshot.companies.length, 20);
  assert.equal(snapshot.companies.flatMap((company) => company.notes).length, 89);
  const first = snapshot.companies[0];
  assert.equal(first.name, "Sample 0");
  assert.equal(first.deal.date, "2026-09-21");
  assert.equal(first.deal.blocker, "budget");
  assert.equal(first.deal.doNotContact, true);
  assert.equal(first.notes[0].date, "2026-08-21");
  assert.equal(first.notes[0].summary, "Private synthetic note body");
  assert.equal(snapshot.brain.product, "Synthetic seller profile.");
  assert.equal(noteRequests, 41);
});

test("both CRM routes require a server token and an Attio credential", async (t) => {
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
  assert.equal((await handler(request("", true))).status, 503);
  assert.equal(calls[1].p_action, "read_file");
});
