import { HttpError } from "../_shared/http.ts";
import type { Company } from "../_shared/fixtures.ts";

const demoBatch = "relaypilot_closed_lost_20261130_v1";
const pageSize = 50;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ObjectSlug = "companies" | "people" | "deals";
type Filter = Record<string, unknown>;
type Value = {
  value?: unknown;
  target_record_id?: string;
  status?: { title: string };
  active_from?: string;
  full_name?: string;
  email_address?: string;
  domain?: string;
  currency_value?: number;
  currency_code?: string;
};
type AttioRecord = {
  id: { record_id: string };
  web_url?: string;
  values: Record<string, Value[]>;
};
type Note = {
  id: { note_id: string };
  parent_record_id: string;
  title?: string;
  created_at?: string;
  content_plaintext: string;
  content_markdown?: string;
};

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function attioClient(token: string, fetcher: typeof fetch) {
  const deadline = AbortSignal.timeout(55_000);
  let nextNoteRequest = 0;

  async function fetchPage<T>(path: string, payload?: object): Promise<T[]> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (path.startsWith("/notes?")) {
        // Pace all Notes requests from this invocation, including retries.
        const slot = Math.max(nextNoteRequest, Date.now());
        nextNoteRequest = slot + 130;
        await wait(Math.max(0, slot - Date.now()));
      }
      const response = await fetcher("https://api.attio.com/v2" + path, {
        method: payload ? "POST" : "GET",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: "error",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]),
      }).catch(() => {
        throw new HttpError(502, "The server could not reach Attio. Retry the request.");
      });
      if (response.ok) {
        const result = await response.json().catch(() => null);
        if (!Array.isArray(result?.data)) throw new HttpError(502, "Attio returned an unexpected response.");
        return result.data as T[];
      }
      if (response.status === 401 || response.status === 403) {
        throw new HttpError(502, "Attio rejected the token or it lacks one of the required read scopes.");
      }
      if (response.status === 429 && attempt < 2) {
        const header = response.headers.get("Retry-After");
        const seconds = header === null ? NaN : Number(header);
        const delay = Number.isFinite(seconds) ? seconds * 1000 :
          header && Number.isFinite(Date.parse(header)) ? Date.parse(header) - Date.now() : 1000;
        if (delay > 5000) throw new HttpError(503, "Attio is rate limiting this request. Retry shortly.");
        await wait(Math.max(250, delay));
        continue;
      }
      throw new HttpError(502, "Attio returned HTTP " + response.status + " while reading the demo batch.");
    }
    throw new HttpError(503, "Attio is rate limiting this request. Retry shortly.");
  }

  async function pages<T>(read: (offset: number) => Promise<T[]>, id: (item: T) => string): Promise<T[]> {
    const results = new Map<string, T>();
    for (let offset = 0; offset < 500; offset += pageSize) {
      const page = await read(offset);
      for (const item of page) {
        const key = id(item);
        if (!key || results.has(key)) throw new HttpError(502, "Attio returned an incomplete or repeated page.");
        results.set(key, item);
      }
      if (page.length < pageSize) return [...results.values()];
    }
    throw new HttpError(422, "The selected demo batch exceeds the record limit.");
  }

  function records(object: ObjectSlug, filter: Filter) {
    return pages(
      (offset) => fetchPage<AttioRecord>("/objects/" + object + "/records/query", { filter, limit: pageSize, offset }),
      (record) => record.id?.record_id,
    );
  }

  function notes(object: ObjectSlug, recordId: string) {
    return pages((offset) => {
      const params = new URLSearchParams({
        parent_object: object, parent_record_id: recordId,
        limit: String(pageSize), offset: String(offset),
      });
      return fetchPage<Note>("/notes?" + params);
    }, (note) => note.id?.note_id).then((results) => {
      if (results.some((note) => note.parent_record_id !== recordId ||
        typeof note.content_plaintext !== "string")) {
        throw new HttpError(502, "Attio returned notes without their expected parent or content.");
      }
      return results;
    });
  }

  return { records, notes };
}

function linkedIds(deals: AttioRecord[], field: string): string[] {
  const ids = new Set<string>();
  for (const deal of deals) {
    for (const value of deal.values[field] ?? []) {
      if (!value.target_record_id || !uuid.test(value.target_record_id)) {
        throw new HttpError(502, "Attio returned an invalid record link.");
      }
      ids.add(value.target_record_id);
    }
  }
  return [...ids];
}

async function readDemoBatch(token: string, fetcher: typeof fetch) {
  const client = attioClient(token, fetcher);
  const batch = { demo_batch: demoBatch };
  const batchDeals = (await client.records("deals", batch)).filter((deal) =>
    deal.values.demo_batch?.[0]?.value === demoBatch
  );
  if (!batchDeals.length || batchDeals.some((deal) => !deal.values.stage?.[0]?.status?.title)) {
    throw new HttpError(422, "The token could not read the selected demo deals and their stages.");
  }
  const deals = batchDeals.filter((deal) => deal.values.stage[0].status?.title === "Lost");
  const companyIds = linkedIds(deals, "associated_company");
  const contactIds = linkedIds(deals, "associated_people");
  const fetchLinked = (object: "companies" | "people", ids: string[]) =>
    ids.length ? client.records(object, { $and: [batch, { record_id: { $in: ids } }] }) : Promise.resolve([]);

  const [companies, contacts, sellers] = await Promise.all([
    fetchLinked("companies", companyIds),
    fetchLinked("people", contactIds),
    client.records("companies", { $and: [batch, { demo_record_role: "Seller context" }] }),
  ]);
  const foundContacts = new Map(contacts.filter((c) => c.values.demo_batch?.[0]?.value === demoBatch)
    .map((c) => [c.id.record_id, c]));
  const foundCompanies = new Map(companies.filter((c) => c.values.demo_batch?.[0]?.value === demoBatch)
    .map((c) => [c.id.record_id, c]));
  if (companyIds.some((id) => !foundCompanies.has(id)) || contactIds.some((id) => !foundContacts.has(id))) {
    throw new HttpError(422, "Some linked records are outside the demo batch or inaccessible to this token.");
  }
  if (deals.some((deal) => !deal.values.associated_company?.length || !deal.values.associated_people?.length)) {
    throw new HttpError(422, "Some demo deals are missing a linked company or contact.");
  }
  const matchingSellers = sellers.filter((seller) =>
    seller.values.demo_batch?.[0]?.value === demoBatch &&
    seller.values.demo_record_role?.[0]?.value === "Seller context");
  if (matchingSellers.length !== 1) throw new HttpError(422, "Expected one company brain record in the demo batch.");

  const parents = [
    ...contactIds.map((id) => ({ id, object: "people" as const })),
    ...deals.map((deal) => ({ id: deal.id.record_id, object: "deals" as const })),
    { id: matchingSellers[0].id.record_id, object: "companies" as const },
  ];
  const counts = { people: 0, deals: 0, companies: 0 };
  const notesByParent = new Map<string, Note[]>();
  for (let i = 0; i < parents.length; i += 6) {
    await Promise.all(parents.slice(i, i + 6).map(async ({ id, object }) => {
      if (!uuid.test(id)) throw new HttpError(502, "Attio returned an invalid note parent ID.");
      const notes = await client.notes(object, id);
      notesByParent.set(id, notes);
      counts[object] += notes.length;
    }));
  }
  return {
    deals, companyIds, foundCompanies, foundContacts, seller: matchingSellers[0], notesByParent,
    totals: {
      source: "attio", batch: demoBatch,
      lostDeals: deals.length, companies: companyIds.length, contacts: contactIds.length,
      contactNotes: counts.people, dealNotes: counts.deals, companyBrainNotes: counts.companies,
    },
  };
}

function textValue(record: AttioRecord, key: string): string | null {
  const value = record.values[key]?.[0]?.value;
  return typeof value === "string" && value.trim() ? value : null;
}

function dateValue(value: string | null | undefined): string | null {
  return value?.match(/^\d{4}-\d{2}-\d{2}(?=$|T)/)?.[0] ?? null;
}

function normalizeNote(note: Note, parent: "contact" | "deal" | "seller") {
  const recordedDate = note.title?.match(/\|\s*(\d{4}-\d{2}-\d{2})\s*\|/)?.[1];
  return {
    id: note.id.note_id, title: note.title ?? "", parent, parentId: note.parent_record_id,
    date: recordedDate ?? dateValue(note.created_at) ?? "Date unknown",
    createdAt: note.created_at ?? null,
    summary: note.content_markdown ?? note.content_plaintext,
  };
}

function blocker(reason: string): string {
  // These exact reasons are the known deterministic cases from the existing demo.
  if (reason === "Budget freeze pending financing") return "budget";
  if (reason === "No implementation owner") return "owner";
  if (reason === "International expansion postponed") return "expansion";
  return "unknown";
}

function section(markdown: string, heading: string): string | null {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === "## " + heading);
  if (start < 0) return null;
  const next = lines.findIndex((line, index) => index > start && /^#{1,2} /.test(line));
  return lines.slice(start + 1, next < 0 ? undefined : next).join("\n").trim() || null;
}

export async function attioImportSnapshot(token: string, fetcher: typeof fetch = fetch) {
  const batch = await readDemoBatch(token, fetcher);
  const companies = batch.companyIds.sort().map((companyId) => {
    const record = batch.foundCompanies.get(companyId)!;
    const name = textValue(record, "name");
    const domain = record.values.domains?.[0]?.domain?.trim().toLowerCase();
    if (!name || !domain) throw new HttpError(422, "A demo company is missing its name or domain.");

    const linkedDeals = batch.deals.filter((deal) =>
      (deal.values.associated_company ?? []).some((value) => value.target_record_id === companyId)
    );
    const contacts = linkedIds(linkedDeals, "associated_people").sort().map((contactId) => {
      const source = batch.foundContacts.get(contactId)!;
      return {
        id: contactId,
        name: source.values.name?.[0]?.full_name ?? "Name unavailable",
        title: textValue(source, "job_title") ?? "Role unavailable",
        emails: (source.values.email_addresses ?? []).flatMap((value) => value.email_address ? [value.email_address] : []).sort(),
        url: source.web_url ?? null,
      };
    });
    const deals = linkedDeals.map((deal) => {
      const id = deal.id.record_id;
      const reason = textValue(deal, "demo_loss_reason") ?? "Loss reason unavailable";
      const recordedDate = dateValue(textValue(deal, "demo_lost_date"));
      const stageDate = dateValue(deal.values.stage[0].active_from);
      if (!recordedDate && !stageDate) throw new HttpError(422, "A demo deal is missing its loss date.");
      return {
        id,
        name: textValue(deal, "name"),
        status: "Lost" as const,
        date: (recordedDate ?? stageDate)!,
        dateSource: recordedDate ? "recorded_loss_date" : "stage_entry",
        reason, blocker: blocker(reason),
        details: textValue(deal, "demo_loss_detail"),
        firstContact: textValue(deal, "demo_first_contact"),
        lastContact: textValue(deal, "demo_last_contact"),
        sdr: textValue(deal, "demo_sdr"),
        revisitCondition: textValue(deal, "demo_revisit_condition"),
        value: deal.values.value?.[0]?.currency_value ?? null,
        currency: deal.values.value?.[0]?.currency_code ?? null,
        doNotContact: deal.values.demo_do_not_contact?.[0]?.value === true,
        contactIds: linkedIds([deal], "associated_people").sort(),
        url: deal.web_url ?? null,
      };
    }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const primaryDeal = deals[0];
    const contact = contacts.find((item) => item.id === primaryDeal.contactIds[0])!;
    const notes = [
      ...deals.flatMap(({ id }) => (batch.notesByParent.get(id) ?? []).map((note) => normalizeNote(note, "deal"))),
      ...contacts.flatMap(({ id }) => (batch.notesByParent.get(id) ?? []).map((note) => normalizeNote(note, "contact"))),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return {
      id: companyId, name: name.replace(/^\[DEMO\]\s*/, ""), domain, contact, contacts,
      deal: { ...primaryDeal, doNotContact: deals.some((deal) => deal.doNotContact) },
      deals, notes,
      profile: {
        description: textValue(record, "description"),
        employees: record.values.demo_employee_count?.[0]?.value ?? null,
        supportAgents: record.values.demo_support_agents?.[0]?.value ?? null,
        monthlySupportVolume: record.values.demo_monthly_tickets?.[0]?.value ?? null,
        helpdesk: textValue(record, "demo_helpdesk"),
      },
      source: { system: "attio", batch: demoBatch, companyId, url: record.web_url ?? null },
    } satisfies Company & Record<string, unknown>;
  });
  const sellerId = batch.seller.id.record_id;
  const sellerNotes = (batch.notesByParent.get(sellerId) ?? [])
    .map((note) => normalizeNote(note, "seller"))
    .sort((a, b) => a.id.localeCompare(b.id));
  const brainNote = sellerNotes.find((note) => /company brain/i.test(note.title)) ??
    (sellerNotes.length === 1 ? sellerNotes[0] : undefined);
  if (!brainNote?.summary.trim()) throw new HttpError(422, "Attio did not return the seller company brain note.");
  const markdown = brainNote.summary;
  const brain = {
    name: "RelayPilot AI",
    product: section(markdown, "Offering") ?? "Refer to the company brain for the offering.",
    limits: section(markdown, "Limitations") ?? "Refer to the company brain for product limits.",
    markdown,
    notes: sellerNotes,
    source: { system: "attio", batch: demoBatch, companyId: sellerId, noteId: brainNote.id },
  };
  return { companies, brain, totals: batch.totals };
}
