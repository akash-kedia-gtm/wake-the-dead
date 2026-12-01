import { HttpError } from "../_shared/http.ts";
import { companyPath, markdownSection, noteLabel, parseReference } from "../_shared/references.ts";
import type { Account, CompanyPage } from "../_shared/wiki.ts";
import type { Evidence } from "../_shared/signals.ts";

function crmSource(crm: Account["crm"], path: string, anchor: string | undefined) {
  const deals = crm.deals?.length ? crm.deals : [crm.deal];
  const dealId = (deal: (typeof deals)[number]) =>
    "id" in deal && typeof deal.id === "string" ? deal.id : crm.id;
  if (!anchor) {
    return {
      id: crm.id, name: crm.name, domain: crm.domain, source: crm.source,
      deals: deals.map((deal) => ({ id: dealId(deal), ref: path + "#deal-" + dealId(deal) })),
      notes: crm.notes.map((note) => ({ label: noteLabel(note), ref: path + "#note-" + note.id })),
    };
  }
  if (anchor.startsWith("deal-")) return deals.find((deal) => "deal-" + dealId(deal) === anchor);
  if (anchor.startsWith("note-")) return crm.notes.find((note) => "note-" + note.id === anchor);
  if (anchor.startsWith("contact-")) {
    const contact = crm.contacts?.find(({ id }) => "contact-" + id === anchor);
    return contact && { id: contact.id, name: contact.name, title: contact.title };
  }
}

export async function resolveReference(value: string, readFile: (path: string) => Promise<unknown>) {
  const target = parseReference(value);
  if (!target) throw new HttpError(400, "Enter an internal wiki or source reference");
  const { path, anchor, raw } = target;
  const data = await readFile(path);
  if (!data) throw new HttpError(404, "Reference was not found");
  const ref = path + (anchor ? "#" + anchor : "");

  if (!raw) {
    const { markdown } = data as { markdown?: string };
    const content = markdown && (anchor ? markdownSection(markdown, anchor) : markdown);
    if (!content) throw new HttpError(404, "Wiki section was not found");
    return { ref, format: "markdown", content };
  }

  const evidence = raw.kind === "signals" ? data as Evidence : undefined;
  const content = evidence ?
    (anchor ? evidence.checks.find(({ kind }) => "check-" + kind === anchor)
      : { mode: evidence.mode, company: evidence.company, checkedAt: evidence.checkedAt, checks: evidence.checks }) :
    crmSource(data as Account["crm"], path, anchor);
  if (!content) throw new HttpError(404, "Source section was not found");

  const backlinkPath = companyPath(raw.companyId);
  const page = await readFile(backlinkPath) as CompanyPage | null;
  const backlinks: string[] = [];
  if (page?.markdown) {
    const sameSection = anchor && markdownSection(page.markdown, anchor);
    backlinks.push(backlinkPath + (sameSection ? "#" + anchor : ""));
    for (const deal of page.deals ?? []) {
      const refs = deal.references;
      if (refs && (deal.sources.includes(ref) || refs.notes.some(({ raw }) => raw === ref))) {
        backlinks.push(refs.section);
      }
    }
  }
  return { ref, format: "json", content, backlinks: [...new Set(backlinks)] };
}
