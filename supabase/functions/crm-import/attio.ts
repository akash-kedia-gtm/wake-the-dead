import { HttpError } from "../_shared/http.ts";

const demoBatch = "relaypilot_closed_lost_20261130_v1";
const pageSize = 50;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ObjectSlug = "companies" | "people" | "deals";
type Filter = Record<string, unknown>;
type Value = { value?: unknown; target_record_id?: string; status?: { title: string } };
type AttioRecord = { id: { record_id: string }; values: Record<string, Value[]> };
type Note = {
  id: { note_id: string };
  parent_record_id: string;
  content_plaintext: string;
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
        throw new HttpError(502, "The server could not reach Attio. Retry the preview.");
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
        if (delay > 5000) throw new HttpError(503, "Attio is rate limiting the preview. Retry shortly.");
        await wait(Math.max(250, delay));
        continue;
      }
      throw new HttpError(502, "Attio returned HTTP " + response.status + " while reading the demo batch.");
    }
    throw new HttpError(503, "Attio is rate limiting the preview. Retry shortly.");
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
    throw new HttpError(422, "The selected demo data exceeds the preview limit.");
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

export async function previewAttio(token: string, fetcher: typeof fetch = fetch) {
  const client = attioClient(token, fetcher);
  const batch = { demo_batch: demoBatch };
  const deals = (await client.records("deals", batch)).filter((deal) =>
    deal.values.demo_batch?.[0]?.value === demoBatch && deal.values.stage?.[0]?.status?.title === "Lost"
  );
  if (!deals.length) {
    throw new HttpError(422, "Attio responded, but this workspace has no Lost deals in the selected demo batch.");
  }
  const companyIds = linkedIds(deals, "associated_company");
  const contactIds = linkedIds(deals, "associated_people");
  const fetchLinked = (object: "companies" | "people", ids: string[]) =>
    ids.length ? client.records(object, { $and: [batch, { record_id: { $in: ids } }] }) : Promise.resolve([]);

  const [companies, contacts, sellers] = await Promise.all([
    fetchLinked("companies", companyIds),
    fetchLinked("people", contactIds),
    client.records("companies", { $and: [batch, { demo_record_role: "Seller context" }] }),
  ]);
  const foundContacts = new Set(contacts.filter((c) => c.values.demo_batch?.[0]?.value === demoBatch)
    .map((c) => c.id.record_id));
  const foundCompanies = new Set(companies.filter((c) => c.values.demo_batch?.[0]?.value === demoBatch)
    .map((c) => c.id.record_id));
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
  // Bound concurrent requests and return counts, not note bodies or contact details.
  for (let i = 0; i < parents.length; i += 6) {
    await Promise.all(parents.slice(i, i + 6).map(async ({ id, object }) => {
      if (!uuid.test(id)) throw new HttpError(502, "Attio returned an invalid note parent ID.");
      const notes = await client.notes(object, id);
      counts[object] += notes.length;
    }));
  }
  return {
    status: "preview_ok", source: "attio", batch: demoBatch,
    lostDeals: deals.length, companies: companyIds.length, contacts: contactIds.length,
    contactNotes: counts.people, dealNotes: counts.deals, companyBrainNotes: counts.companies,
  };
}
