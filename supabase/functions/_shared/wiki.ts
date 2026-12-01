import type { Check, Company } from "./fixtures.ts";

export interface Evidence {
  mode: "fixture";
  checkedAt: string;
  checks: Check[];
}

export interface RenderInput {
  brain: { name: string; product: string; limits: string; markdown: string };
  accounts: { crmPath: string; crm: Company; signalPath: string; signals: Evidence }[];
}

export interface Summary {
  id: string;
  name: string;
  path: string;
  verdict: "Review" | "Blocker remains" | "Insufficient evidence" | "Follow-up suppressed";
  reason: string;
  sources: string[];
}

export interface IndexFile {
  mode: "fixture";
  markdown: string;
  companies: Summary[];
  runId: string;
}

export interface CompanyPage {
  mode: "fixture";
  markdown: string;
  summary: Summary;
  runId: string;
}

export function decide(company: Company, checks: Check[]): Pick<Summary, "verdict" | "reason"> {
  if (company.deal.doNotContact) {
    return { verdict: "Follow-up suppressed", reason: "The contact asked to receive no further sales follow-up." };
  }
  const matching = checks.find((check) => check.status === "checked" &&
    check.event && check.event.date > company.deal.date &&
    ((company.deal.blocker === "budget" && check.kind === "funding") ||
      (company.deal.blocker === "owner" && check.kind === "hiring") ||
      (company.deal.blocker === "expansion" && check.kind === "news")));
  if (matching) {
    const reason = {
      funding: "Verify whether the budget freeze has lifted.",
      hiring: "Verify whether the support operations role has been filled and owns implementation.",
      news: "Verify whether the market rollout has restarted the support tooling evaluation.",
    }[matching.kind];
    return { verdict: "Review", reason };
  }
  if (company.deal.blocker === "unknown" || checks.some((check) => check.status === "failed")) {
    return { verdict: "Insufficient evidence", reason: "The recorded blocker or signal coverage is incomplete." };
  }
  return { verdict: "Blocker remains", reason: "The available checks do not address the recorded loss reason." };
}

export function renderWiki(input: RenderInput, runId: string): Record<string, IndexFile | CompanyPage> {
  const files: Record<string, IndexFile | CompanyPage> = {};
  const summaries: Summary[] = [];
  for (const { crm, crmPath, signals, signalPath } of input.accounts) {
    const path = "wiki/companies/" + crm.id + ".md";
    const summary = {
      id: crm.id, name: crm.name, path,
      ...decide(crm, signals.checks), sources: [crmPath, signalPath, "company-brain.md"],
    };
    summaries.push(summary);
    const markdown = [
      "# " + crm.name,
      "Synthetic demo. Checked on " + signals.checkedAt + ".",
      "## CRM history",
      "Domain: " + crm.domain,
      "Contact: " + crm.contact.name + ", " + crm.contact.title,
      "CRM status: " + crm.deal.status + " on " + crm.deal.date,
      "Loss reason: " + crm.deal.reason,
      ...crm.notes.map((note) => "- " + note.date + " (" + note.id + "): " + note.summary),
      "## Signals",
      ...signals.checks.map((check) =>
        "- " + check.kind + ": " + (check.status === "failed" ? "Check failed" :
          check.event ? check.event.date + " — " + check.event.summary : "No fixture event")),
      "## Decision",
      summary.verdict + ". " + summary.reason,
      "Seller context: " + input.brain.product + " " + input.brain.limits,
      "## Sources",
      ...summary.sources.map((source) => "- " + source),
    ].join("\n\n");
    files[path] = { mode: "fixture", markdown, summary, runId };
  }
  files["wiki/index.md"] = {
    mode: "fixture", runId, companies: summaries,
    markdown: ["# Wake the Dead", "Synthetic demo.", ...summaries.map((summary) =>
      "- [" + summary.name + "](companies/" + summary.id + ".md) — " + summary.verdict + ". " + summary.reason
    )].join("\n\n"),
  };
  return files;
}
