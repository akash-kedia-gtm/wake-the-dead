import type { Company } from "./fixtures.ts";
import { signalKinds, type Check, type Evidence, type SignalKind } from "./signals.ts";
import {
  brainPath, companyPath, historyPath, indexPath, link, noteBelongsToDeal, noteLabel,
  runAccountRef, type WikiNote,
} from "./references.ts";

type Deal = Company["deal"] & {
  id?: string;
  name?: string | null;
  details?: string | null;
  firstContact?: string | null;
  lastContact?: string | null;
  revisitCondition?: string | null;
  sdr?: string | null;
  contactIds?: string[];
  url?: string | null;
};

export type Account = {
  crmPath: string;
  crm: Company & {
    deals?: Deal[];
    notes: WikiNote[];
    contacts?: (Company["contact"] & { id: string })[];
    source?: { url?: string | null };
  };
  signalPath: string | null;
  signals: Evidence | null;
};

export interface RenderInput {
  brain: { name: string; product: string; limits: string; markdown: string };
  accounts: Account[];
  run: { id: string; mode: "signals" | "crm_only"; startedAt: string };
  previous: IndexFile | null;
  gaps: GapReport[];
}

type Verdict = "Review" | "Blocker remains" | "Insufficient evidence" | "Follow-up suppressed";

export interface DealSummary {
  id: string;
  label: string;
  lostOn: string;
  lossReason: string;
  blocker: string;
  verdict: Verdict;
  reason: string;
  evidence?: NonNullable<Check["event"]> & { kind: SignalKind };
  sources: string[];
  references?: {
    section: string;
    crmDeal: string;
    notes: { label: string; wiki: string; raw: string }[];
    signal?: string;
    signalIndex?: string;
    runAccount: string;
  };
}

interface Summary {
  id: string;
  name: string;
  domain: string;
  path: string;
  crmPath: string;
  decisions: { id: string; verdict: Verdict; reason: string; eventId?: string }[];
  signalState: string;
  linked?: true;
}

interface DirectoryEntry {
  title: string;
  path: string;
  summary: string;
}

export interface IndexFile {
  mode: "deterministic";
  markdown: string;
  companies: Summary[];
  directory: DirectoryEntry[];
  priorities: { companyId: string; company: string; path: string; deal: DealSummary }[];
  runId: string;
}

export interface CompanyPage {
  mode: "deterministic";
  markdown: string;
  summary: Summary;
  deals: DealSummary[];
  runId: string;
}

export type Intent = "recommendation" | "loss_reason" | "blocker_status";

export interface RouteHint {
  companyId: string;
  dealId?: string;
  intent: Intent;
}

export interface GapReport {
  id: string;
  question: string;
  answer: string;
  expectedAnswer?: string;
  route?: RouteHint;
  status: "open" | "resolved";
  verification?: { answer: string; sources: string[]; runId: string };
}

const links = (path: string) => link(path, path);
const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const blockerSignal: Record<string, SignalKind> = { budget: "funding", owner: "hiring", expansion: "news" };

export const signalPaths = Object.fromEntries(signalKinds.map((kind) => [kind, "wiki/signals/" + kind + ".md"])) as Record<SignalKind, string>;

const signalDescriptions: Record<SignalKind, string> = {
  funding: "Financing events, with source evidence and links to the affected accounts and deals.",
  news: "Company announcements and operational changes, with sources and links to relevant deals.",
  hiring: "Job postings and hiring activity, with source evidence and links to related ownership blockers.",
};

function summarizeCompany(deals: DealSummary[], noteCount: number) {
  const lossReasons = [...new Set(deals.map((deal) => deal.lossReason.replace(/[.!?]+$/, "")))];
  const reasons = lossReasons.slice(0, 2).map((reason) => reason.length > 100 ? reason.slice(0, 97) + "…" : reason);
  if (lossReasons.length > reasons.length) reasons.push("+" + (lossReasons.length - reasons.length) + " more loss reasons");
  const verdicts = [...new Set(deals.map((deal) => deal.verdict))];
  return "Closed-lost " + (deals.length === 1 ? "deal" : "deals") + " · " +
    reasons.join(" / ") + " · " + verdicts.join(", ") + " · " + noteCount + " CRM " +
    (noteCount === 1 ? "note" : "notes") + " and signal checks.";
}

function checksFor(account: Account) {
  const seen = new Set<string>();
  return signalKinds.map((kind) => {
    const check: Check = account.signals?.checks.find((item) => item.kind === kind) ??
      { kind, status: "not_configured" as const };
    const key = check.event && (check.event.url || check.event.id);
    if (check.status !== "checked" || !key) return { ...check, event: undefined };
    if (seen.has(key)) return { ...check, event: undefined };
    seen.add(key);
    return check;
  });
}

function decide(deal: Deal, suppressed: boolean, checks: Check[]) {
  if (suppressed) {
    return { verdict: "Follow-up suppressed", reason: "The CRM records a request for no further sales follow-up." } as const;
  }
  const related = checks.find((check) => check.kind === blockerSignal[deal.blocker]);
  if (related?.status !== "checked") {
    return { verdict: "Insufficient evidence", reason: related?.status === "failed"
      ? "The relevant signal check failed." : "The recorded blocker has no completed signal check." } as const;
  }
  const event = related.event;
  if (event && event.date > deal.date && (related.kind !== "news" || event.category !== "other")) {
    const kind = related.kind;
    const reason = {
      funding: "Verify whether the budget freeze has lifted.",
      hiring: "Verify whether the support operations role has been filled and owns implementation.",
      news: "Verify whether the market rollout has restarted the support tooling evaluation.",
    }[kind];
    return { verdict: "Review", reason, evidence: { ...event, kind } } as const;
  }
  return { verdict: "Blocker remains", reason: "The relevant check found no qualifying change after the loss." } as const;
}

const decisionKey = (deal: Summary["decisions"][number]) => [deal.id, deal.verdict, deal.reason, deal.eventId];

export function renderWiki(input: RenderInput) {
  const { run } = input;
  const files: Record<string, IndexFile | CompanyPage | { markdown: string; runId: string }> = {};
  const pages: Record<string, CompanyPage> = {};
  const companies: Summary[] = [];
  const companyEntries: DirectoryEntry[] = [];
  const priorities: IndexFile["priorities"] = [];
  const operationLog: string[] = [];
  const observations = Object.fromEntries(signalKinds.map((kind) => [kind, []])) as unknown as
    Record<SignalKind, { key: string; date: string; text: string }[]>;
  const changed: string[] = [];
  const prior = new Map((input.previous?.companies ?? []).map((company) => [company.id, company]));
  for (const account of input.accounts) {
    const { crm, crmPath, signals, signalPath } = account;
    const path = companyPath(crm.id);
    const runAccount = runAccountRef(run.id, crm.id);
    const checks = checksFor(account);
    const rawCheckRef = (kind: SignalKind) => signalPath && signals?.checks.some((check) => check.kind === kind)
      ? signalPath + "#check-" + kind : undefined;
    const deals = crm.deals?.length ? crm.deals : [crm.deal];
    const suppressionSources = deals.filter((deal) => deal.doNotContact)
      .map((deal: Deal) => crmPath + "#deal-" + (deal.id ?? crm.id));
    const suppressed = crm.deal.doNotContact || suppressionSources.length > 0;
    const decisions = deals.map((deal: Deal): DealSummary => {
      const id = deal.id ?? crm.id;
      const crmDeal = crmPath + "#deal-" + id;
      const verdict = decide(deal, suppressed, checks);
      const kind = blockerSignal[deal.blocker];
      const signal = kind && verdict.verdict !== "Follow-up suppressed" ?
        rawCheckRef(kind) ?? path + "#check-" + kind : undefined;
      const notes = crm.notes.filter((note) => noteBelongsToDeal(note, deal, deals.length)).map((note) => ({
        label: noteLabel(note), wiki: path + "#note-" + note.id, raw: crmPath + "#note-" + note.id,
      }));
      const sources = [...new Set([crmDeal, ...suppressionSources, ...(signal ? [signal] : []),
        ...(!suppressed && !rawCheckRef(kind) ? [runAccount] : [])])];
      return {
        id, label: deal.name || "Closed-lost deal", lostOn: deal.date, lossReason: clean(deal.reason),
        blocker: deal.blocker, ...verdict, sources,
        references: {
          section: path + "#deal-" + id, crmDeal, notes, signal, runAccount,
          signalIndex: "evidence" in verdict ? signalPaths[verdict.evidence.kind] + "#signal-" + crm.id : undefined,
        },
      };
    });
    const summary: Summary = {
      id: crm.id, name: crm.name, domain: crm.domain, path, crmPath, linked: true,
      decisions: decisions.map((deal) => ({
        id: deal.id, verdict: deal.verdict, reason: deal.reason, eventId: deal.evidence?.id,
      })),
      signalState: JSON.stringify(checks.map((check) => [check.kind, check.status, check.event])),
    };
    const previous = prior.get(crm.id);
    const causes = [
      !previous ? "first wiki page" : previous.crmPath !== crmPath ? "CRM snapshot changed" : "",
      previous && !previous.linked ? "source links and backlinks added" : "",
      previous && previous.signalState !== summary.signalState ? "signal evidence or coverage changed" : "",
      previous && JSON.stringify(previous.decisions?.map(decisionKey)) !== JSON.stringify(summary.decisions.map(decisionKey)) ? "deal decisions changed" : "",
    ].filter(Boolean);
    if (causes.length) changed.push("- " + links(path) + " — " + causes.join(", ") +
      ". " + decisions.map((deal) => link(deal.label, path + "#deal-" + deal.id) + " — " +
        deal.verdict + ". " + deal.reason + " " + link("CRM deal", crmPath + "#deal-" + deal.id)).join(" "));
    prior.delete(crm.id);
    companies.push(summary);
    companyEntries.push({ title: crm.name, path, summary: summarizeCompany(decisions, crm.notes.length) });
    priorities.push(...decisions.filter((deal) => deal.verdict === "Review")
      .map((deal) => ({ companyId: crm.id, company: crm.name, path, deal })));
    const checkStatus = (check: Check) => check.detail ?? (
      check.status === "not_configured" ? "Check pending provider connection" : check.status === "failed" ?
        "Check failed" : check.event ? (check.event.dateBasis === "source" ? "Source date " : "") + check.event.date + " — " + clean(check.event.summary) : "No event found");
    operationLog.push("#### Account " + run.id + "-" + crm.id, link(crm.name, path), ...checks.map((check) =>
      "- " + link(check.kind, path + "#check-" + check.kind) + " — " + checkStatus(check) +
      " · provider " + (check.provider ?? (signals?.mode === "fixture" ? "fixture" : "unconnected")) +
      (check.endpoint ? " · endpoint `" + check.endpoint + "`" : "") +
      (check.parameters ? " · parameters `" + JSON.stringify(check.parameters) + "`" : "") +
      (check.attempts !== undefined ? " · attempts " + check.attempts : "") +
      (signals ? " · checked " + signals.checkedAt : "") +
      (rawCheckRef(check.kind) ? " · " + link("Raw check", rawCheckRef(check.kind)!) : "") +
      (run.mode === "crm_only" && signals ? " · reused recorded evidence" : "")));
    for (const check of checks) {
      const event = check.event;
      if (!event) continue;
      const affected = decisions.filter((deal) => deal.evidence?.id === event.id)
        .map((deal) => link(deal.label, path + "#deal-" + deal.id));
      observations[check.kind].push({
        key: crm.id + ":" + (event.url ?? event.id), date: event.date,
        text: "### Signal " + crm.id + "\n\n" +
          (event.dateBasis === "source" ? "Source date " : "") + event.date + " — " + link(crm.name, path + "#check-" + check.kind) + " · " + clean(event.summary) +
          (affected.length ? " · Related deals: " + affected.join(", ") : "") +
          (signals?.mode === "fixture" ? " · Fixture evidence" : "") +
          (event.url ? " · [Published source](<" + event.url + ">)" : "") +
          (rawCheckRef(check.kind) ? " · " + link("Raw check", rawCheckRef(check.kind)!) : "") +
          " · " + link("Run history", runAccount),
      });
    }
    const noteBacklinks = new Map<string, string[]>();
    const dealSections = deals.flatMap((deal: Deal, index) => {
      const decision = decisions[index];
      const refs = decision.references!;
      const crmDeal = link("CRM deal record", refs.crmDeal);
      const lastCall = deal.lastContact && crm.notes.findLast((note) =>
        note.parent === "contact" && note.date === deal.lastContact && noteBelongsToDeal(note, deal, deals.length));
      for (const note of refs.notes) {
        const linkedDeals = noteBacklinks.get(note.wiki) ?? [];
        linkedDeals.push(link(decision.label, refs.section));
        noteBacklinks.set(note.wiki, linkedDeals);
      }
      return [
        "### Deal " + decision.id, decision.label + " · Lost on " + deal.date,
        "Loss reason — " + decision.lossReason + " · " + crmDeal,
        ...(deal.details ? ["Loss details — " + clean(deal.details) + " · " + crmDeal] : []),
        ...(deal.firstContact ? ["First contact — " + deal.firstContact + " · " + crmDeal] : []),
        ...(deal.lastContact ? ["Last contact — " + deal.lastContact + " · " +
          (lastCall ? link("Call note", path + "#note-" + lastCall.id) : crmDeal)] : []),
        ...(deal.sdr ? ["SDR — " + deal.sdr + " · " + crmDeal] : []),
        ...(deal.revisitCondition ? ["Revisit condition — " + clean(deal.revisitCondition) + " · " + crmDeal] : []),
        ...(deal.url ? ["[Open deal in Attio](" + deal.url + ")"] : []),
        decision.verdict + ". " + decision.reason + " · " + crmDeal +
          suppressionSources.filter((source) => source !== refs.crmDeal)
            .map((source) => " · " + link("No-follow-up record", source)).join("") +
          (refs.signal ? " · " + link("Signal check", refs.signal) : "") + " · " + link("Run history", runAccount),
        ...(refs.notes.length ? ["#### Related call and deal notes", ...refs.notes.map((note) => "- " +
          link(note.label, note.wiki) + " · " + link("Original Attio note", note.raw))] : []),
      ];
    });
    const contacts = crm.contacts?.length ? crm.contacts : [crm.contact];
    const brainHeadings = input.brain.markdown.split(/\r?\n/);
    const markdown = [
      "# " + crm.name,
      link("Wiki index", indexPath) + " · " + link("Run history", runAccount),
      "Domain — " + crm.domain + " · " + link("CRM snapshot", crmPath),
      ...(crm.source?.url ? ["[Attio company](" + crm.source.url + ")"] : []),
      "## Contacts",
      ...contacts.map((contact) => "- " + contact.name + " — " + contact.title + " · " +
        link("CRM contact", "id" in contact && typeof contact.id === "string" ? crmPath + "#contact-" + contact.id : crmPath)),
      "## Closed-lost deals", ...dealSections,
      "## Call and deal notes",
      ...crm.notes.flatMap((note) => {
        const backlinks = noteBacklinks.get(path + "#note-" + note.id) ?? [];
        return [
          "### Note " + note.id, noteLabel(note) + " · " + note.date,
          link("Original Attio note", crmPath + "#note-" + note.id) +
            (backlinks.length ? " · Related deals: " + backlinks.join(", ") : ""),
          clean(note.summary),
        ];
      }),
      "## Signals",
      ...checks.flatMap((check) => [
        "### Check " + check.kind,
        checkStatus(check) + " · " + link("Run history", runAccount) +
          (rawCheckRef(check.kind) ? " · " + link("Raw check", rawCheckRef(check.kind)!) : "") +
          " · " + link(check.event ? "Signal entry" : "Signal index",
            signalPaths[check.kind] + (check.event ? "#signal-" + crm.id : "")),
      ]),
      "## Seller context",
      input.brain.product + " · " + link("Offering", brainPath + (brainHeadings.includes("## Offering") ? "#offering" : "")),
      input.brain.limits + " · " + link("Limitations", brainPath + (brainHeadings.includes("## Limitations") ? "#limitations" : "")),
    ].join("\n\n");
    pages[crm.id] = { mode: "deterministic", markdown, summary, deals: decisions, runId: run.id };
    files[path] = pages[crm.id];
  }

  for (const company of prior.values()) changed.push("- " + company.name + " — removed from the monitored set.");
  for (const kind of signalKinds) {
    const entries = [...new Map(observations[kind].map((entry) => [entry.key, entry])).values()]
      .sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
    files[signalPaths[kind]] = {
      runId: run.id,
      markdown: ["# " + kind[0].toUpperCase() + kind.slice(1) + " signals",
        link("Wiki index", indexPath) + " · " + link("Run history", historyPath + "#run-" + run.id),
        ...(entries.length ? entries.map((entry) => entry.text) :
          ["No " + kind + " evidence is available in this build. See the run history for coverage."])].join("\n\n"),
    };
  }
  priorities.sort((a, b) => b.deal.evidence!.date.localeCompare(a.deal.evidence!.date) || a.company.localeCompare(b.company));
  const directory: DirectoryEntry[] = [
    ...signalKinds.map((kind) => ({
      title: kind[0].toUpperCase() + kind.slice(1) + " signals",
      path: signalPaths[kind],
      summary: signalDescriptions[kind],
    })),
    { title: "Run history", path: historyPath, summary: "What changed on each run and why, with per-account synthesis, API check status, and evidence links." },
    { title: "Wiki gaps", path: "wiki/gaps.md", summary: "Reported wrong answers, expected corrections, and verification results." },
    { title: "Company brain", path: brainPath, summary: input.brain.name + "’s offering, customer fit, limitations, and rules for interpreting CRM evidence." },
    ...companyEntries.sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path)),
  ];
  const shortlistStatus = priorities.length === 0 ? "No deals have qualifying evidence in this build." :
    priorities.length + (priorities.length === 1 ? " deal has" : " deals have") +
    " qualifying evidence. See the company entries marked Review.";
  const index: IndexFile = {
    mode: "deterministic", companies, directory, priorities, runId: run.id,
    markdown: ["# Wake the Dead", "## Deals to revisit", shortlistStatus, "## Retrieval pages",
      directory.map(({ title, path, summary }) =>
        "- " + link(title, path) + " — " + clean(summary).replace(/[\\\[\]<>]/g, "\\$&")).join("\n"),
    ].join("\n\n"),
  };
  files[indexPath] = index;
  const history = [
    "## Run " + run.id, link("Wiki index", indexPath), run.startedAt + " · " + (run.mode === "crm_only" ? "Build from stored sources" : "Weekly signal run") +
      " · " + companies.length + " companies",
    "### Company changes and synthesis", ...(changed.length ? changed : ["No changes to the published company decisions or evidence."]),
    "### Signal checks", ...operationLog,
  ].join("\n\n");
  return { files, pages, index, history };
}
