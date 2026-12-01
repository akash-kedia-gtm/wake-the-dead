export const indexPath = "wiki/index.md";
export const historyPath = "wiki/threads/run-history.md";
export const brainPath = "company-brain.md";
export const companyPath = (id: string) => "wiki/companies/" + id + ".md";
export const runAccountRef = (runId: string, companyId: string) =>
  historyPath + "#account-" + runId + "-" + companyId;

export const link = (label: string, ref: string) =>
  "[" + label.replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ").trim() + "](/" + ref + ")";

export type WikiNote = {
  id: string;
  date: string;
  summary: string;
  title?: string;
  parent?: "contact" | "deal" | "seller";
  parentId?: string;
};

export function noteLabel(note: WikiNote) {
  return note.title || "CRM note · " + note.date;
}

export function noteBelongsToDeal(
  note: WikiNote,
  deal: { id?: string; contactIds?: string[] },
  dealCount: number,
) {
  if (note.parent === "deal") return Boolean(deal.id && note.parentId === deal.id);
  if (note.parent === "contact") return Boolean(note.parentId && deal.contactIds?.includes(note.parentId));
  return dealCount === 1 && !note.parent;
}

const safeId = "[a-z0-9-]{1,80}";
const wikiFile = new RegExp("^wiki/(?:index\\.md|gaps\\.md|threads/run-history\\.md|signals/(?:funding|hiring|news)\\.md|companies/" + safeId + "\\.md)$");
const rawFile = new RegExp("^raw/(crm|signals)/(" + safeId + ")/(" + safeId + ")\\.json$");

export function parseReference(value: string) {
  const reference = value.startsWith("/") ? value.slice(1) : value;
  const [path, anchor, extra] = reference.split("#");
  if (extra !== undefined || (anchor !== undefined && !/^[a-z0-9-]{1,180}$/.test(anchor))) return null;
  const raw = path.match(rawFile);
  if (raw) return { path, anchor, raw: { kind: raw[1], companyId: raw[2] } };
  if (path === brainPath || wikiFile.test(path)) return { path, anchor, raw: undefined };
  return null;
}

export function markdownSection(markdown: string, anchor: string) {
  let start = -1;
  let level = 0;
  for (const heading of markdown.matchAll(/^(#{1,6}) ([^\r\n]+)$/gm)) {
    const depth = heading[1].length;
    const offset = heading.index;
    if (start >= 0) {
      if (depth <= level) return markdown.slice(start, offset).trim();
      continue;
    }
    const slug = heading[2].trim().toLowerCase().replace(/[^a-z0-9\s-]/g, "").replace(/\s+/g, "-");
    if (slug === anchor) {
      start = offset;
      level = depth;
    }
  }
  return start < 0 ? null : markdown.slice(start).trim();
}
