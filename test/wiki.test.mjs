import assert from "node:assert/strict";
import { test } from "node:test";
import { companies, companyBrain, fixtureChecks } from "../supabase/functions/_shared/fixtures.ts";
import { answerQuestion, verifyGaps } from "../supabase/functions/_shared/questions.ts";
import { resolveReference } from "../supabase/functions/wiki-and-questions/resolve.ts";
import { renderWiki } from "../supabase/functions/_shared/wiki.ts";

const run = { id: "run-1", mode: "signals", startedAt: "2026-12-01T03:00:00Z" };
const accounts = companies.map((crm) => ({
  crm,
  crmPath: "raw/crm/" + crm.id + "/snapshot.json",
  signalPath: "raw/signals/" + crm.id + "/" + run.id + ".json",
  signals: { mode: "fixture", checkedAt: run.startedAt, checks: fixtureChecks(crm.id) },
}));
const input = { run, brain: companyBrain, accounts, previous: null, gaps: [] };

test("a CRM-only build publishes one page per company without treating missing checks as clear", async () => {
  const wiki = renderWiki({
    ...input, run: { ...run, mode: "crm_only" },
    accounts: accounts.map((account) => ({ ...account, signalPath: null, signals: null })),
  });
  assert.equal(Object.keys(wiki.files).length, 8);
  assert.equal(wiki.index.priorities.length, 0);
  assert.equal(wiki.pages.astercloud.deals[0].verdict, "Insufficient evidence");
  assert.equal(wiki.pages.mosaicgrid.deals[0].verdict, "Follow-up suppressed");
  assert.match(wiki.history, /Check pending provider connection/);
  assert.match(wiki.files["wiki/signals/funding.md"].markdown, /No funding evidence is available/);
  const answer = await answerQuestion("Which deals should we reopen?", wiki.index,
    () => assert.fail("cross-company questions should use the published shortlist"));
  assert.equal(answer.matches.length, 0);
});

test("every deal gets an independent synthesis, with event deduplication and account suppression", () => {
  const aster = accounts[0];
  const base = aster.crm.deal;
  const checks = fixtureChecks(aster.crm.id);
  const funding = checks.find(({ kind }) => kind === "funding");
  checks.find(({ kind }) => kind === "news").event = funding.event;
  const wiki = renderWiki({
    ...input,
    accounts: [
      { ...aster, crm: { ...aster.crm, deals: [
        { ...base, id: "one" },
        { ...base, id: "two", blocker: "expansion" },
      ] }, signals: { ...aster.signals, checks } },
      accounts[3],
    ],
  });
  assert.deepEqual(wiki.pages.astercloud.deals.map(({ verdict }) => verdict), ["Review", "Blocker remains"]);
  assert.equal(wiki.pages.mosaicgrid.deals[0].verdict, "Follow-up suppressed");
  assert.equal(wiki.index.priorities.length, 1);
  assert.match(wiki.files["wiki/signals/funding.md"].markdown, /AsterCloud announces a financing round/);
  assert.doesNotMatch(wiki.files["wiki/signals/news.md"].markdown, /AsterCloud announces a financing round/);
});

test("history reports changed source, coverage, and decisions while ignoring JSON key order", () => {
  const first = renderWiki(input);
  const previous = JSON.parse(JSON.stringify(first.index, (key, value) => key === "decisions"
    ? value.map((deal) => Object.fromEntries(Object.entries(deal).reverse())) : value));
  const second = renderWiki({ ...input, previous, run: { ...run, id: "run-2" } });
  assert.match(second.history, /No changes to the published company decisions or evidence/);
  const changed = renderWiki({
    ...input, previous,
    accounts: [{ ...accounts[0], crmPath: "raw/crm/astercloud/new.json", signals: null }, ...accounts.slice(1)],
  });
  assert.match(changed.history, /CRM snapshot changed, signal evidence or coverage changed, deal decisions changed/);
});

test("replays sourced feedback and leaves unsupported claims open", async () => {
  const wiki = renderWiki(input);
  const read = (path) => Promise.resolve(wiki.files[path] ?? null);
  const question = "Did AsterCloud's budget freeze lift after funding?";
  const reply = await answerQuestion(question, wiki.index, read, { companyId: "astercloud", intent: "blocker_status" });
  const base = { question, answer: "Budget approved", status: "open" };
  const verified = await verifyGaps([
    { ...base, id: "grounded", expectedAnswer: reply.answer,
      route: { companyId: "astercloud", intent: "blocker_status" } },
    { ...base, id: "unsupported", expectedAnswer: "Budget is available" },
    { ...base, id: "missing", expectedAnswer: reply.answer,
      route: { companyId: "missing-id", intent: "blocker_status" } },
    { ...base, id: "feedback-only" },
  ], wiki.index, read);
  assert.deepEqual(verified.map(({ id }) => id), ["grounded"]);
  assert.ok(verified[0].sources.includes(accounts[0].crmPath + "#deal-astercloud"));
  assert.equal((await answerQuestion("Why did we lose AsterCloud?", wiki.index, read)).answer,
    "Budget freeze pending financing.");
});

test("claim links, matching notes, backlinks and scoped run sections resolve", async () => {
  const original = accounts[0];
  const crm = {
    ...original.crm,
    notes: [
      { id: "buyer-call", date: "2026-09-18", title: "Call | Budget pause", summary: "Buyer requested a pause.\nFinance must approve.",
        parent: "contact", parentId: "buyer" },
      { id: "deal-recap", date: "2026-09-21", summary: "Pilot cancelled.", parent: "deal", parentId: "first" },
      { id: "other-call", date: "2026-09-19", summary: "Other buyer.", parent: "contact", parentId: "different" },
    ],
    contacts: [{ id: "buyer", name: "Buyer", title: "VP", emails: ["buyer@example.com"] }],
    deals: [
      { ...original.crm.deal, id: "first", contactIds: ["buyer"], lastContact: "2026-09-18" },
      { ...original.crm.deal, id: "second", contactIds: ["different"] },
    ],
  };
  const account = { ...original, crm };
  const wiki = renderWiki({ ...input, accounts: [account, ...accounts.slice(1)] });
  const files = { ...wiki.files, [account.crmPath]: crm, [account.signalPath]: account.signals,
    "company-brain.md": companyBrain, "wiki/gaps.md": { markdown: "# Wiki gaps" },
    "wiki/threads/run-history.md": { markdown: wiki.history } };
  for (const other of accounts.slice(1)) {
    files[other.crmPath] = other.crm;
    files[other.signalPath] = other.signals;
  }
  const read = (path) => Promise.resolve(files[path] ?? null);
  const refs = wiki.pages.astercloud.deals[0].references;
  assert.deepEqual(refs.notes.map(({ raw }) => raw.split("#")[1]), ["note-buyer-call", "note-deal-recap"]);
  const deal = await resolveReference(refs.section, read);
  assert.match(deal.content, /Last contact — 2026-09-18 · \[Call note\]/);
  assert.doesNotMatch(deal.content, /other-call/);
  const note = await resolveReference(refs.notes[0].raw, read);
  assert.match(note.content.summary, /pause\.\nFinance/);
  assert.ok(note.backlinks.includes(refs.section));
  assert.ok(note.backlinks.includes(refs.notes[0].wiki));
  const history = await resolveReference(refs.runAccount, read);
  assert.match(history.content, /AsterCloud/);
  assert.doesNotMatch(history.content, /LedgerLane/);
  const contact = await resolveReference(account.crmPath + "#contact-buyer", read);
  assert.deepEqual(contact.content, { id: "buyer", name: "Buyer", title: "VP" });
  const answer = await answerQuestion("Why did we lose AsterCloud?", wiki.index, read,
    { companyId: "astercloud", dealId: "first", intent: "loss_reason" });
  assert.deepEqual(answer.sources, [refs.section, refs.crmDeal, ...refs.notes.map(({ raw }) => raw)]);
  for (const { markdown } of Object.values(wiki.files).concat({ markdown: wiki.history })) {
    for (const [, ref] of markdown.matchAll(/\]\(\/([^\s)]+)\)/g)) {
      await resolveReference(ref, read);
    }
  }
  await assert.rejects(resolveReference("https://example.com/source", read), { status: 400 });
  await assert.rejects(resolveReference(account.crmPath + "#note-missing", read), { status: 404 });
});

test("the index gives a unique, single-line description for every retrieval page", () => {
  const { index } = renderWiki(input);
  const expectedPaths = [
    ...accounts.map(({ crm }) => "wiki/companies/" + crm.id + ".md"),
    "wiki/signals/funding.md", "wiki/signals/news.md", "wiki/signals/hiring.md",
    "wiki/threads/run-history.md", "wiki/gaps.md", "company-brain.md",
  ].sort();
  assert.deepEqual(index.directory.map(({ path }) => path).sort(), expectedPaths);
  const lines = index.markdown.split("\n").filter((line) => line.startsWith("- "));
  assert.equal(lines.length, index.directory.length);
  for (const { path, summary } of index.directory) {
    const matching = lines.filter((line) => line.includes("](/" + path + ") — "));
    assert.equal(matching.length, 1);
    assert.ok(matching[0].endsWith(summary));
  }
  assert.match(index.directory.find(({ title }) => title === "AsterCloud").summary,
    /Budget freeze pending financing · Review · 1 CRM note/);
  assert.match(index.directory.find(({ title }) => title === "MosaicGrid").summary, /Follow-up suppressed/);
  assert.equal(index.priorities.length, 3);
});
