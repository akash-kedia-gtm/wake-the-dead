import type { CompanyPage, GapReport, IndexFile, RouteHint } from "./wiki.ts";
import { signalPaths } from "./wiki.ts";
import { historyPath, indexPath } from "./references.ts";

const unknown = "The wiki does not have enough evidence to answer that question.";
const noPriorities = "No closed-lost deals have qualifying evidence in this wiki build.";
const normalized = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const recommendation = /\b(reopen|open|prioriti[sz]e|review|revisit|reactivat\w*|target|reach out|follow.up)\b/;
const exact = (text: string, value: string) =>
  new RegExp("(?:^|[^a-z0-9])" + normalized(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
    "(?:$|[^a-z0-9])").test(text);

export async function answerQuestion(
  question: string,
  index: IndexFile,
  readCompany: (path: string) => Promise<CompanyPage | null>,
  route?: RouteHint,
) {
  const query = normalized(question);
  const accounts = index.companies.filter((item) => route ? item.id === route.companyId :
    exact(query, item.name) || (item.domain && exact(query, item.domain)));
  if (accounts.length === 1) {
    const account = accounts[0];
    const page = await readCompany(account.path);
    if (!page || page.runId !== index.runId) return null;
    const deals = route?.dealId ? page.deals.filter((deal) => deal.id === route.dealId) : page.deals;
    const intent = route?.intent ??
      (/\b(lose|lost|closed.lost|loss reason|reason for (?:the )?loss)\b/.test(query) && /\b(why|reason)\b/.test(query) ? "loss_reason" :
        /\b(lift|lifted|resolved|filled|unblocked|approved|restarted|hired|cleared)\b/.test(query) ? "blocker_status" :
        recommendation.test(query) ? "recommendation" : undefined);
    if (!intent) return { answer: unknown, sources: [] };
    const lines = deals.map((deal) => {
      if (intent === "loss_reason") return deal.lossReason;
      if (intent === "blocker_status") return "The available sources do not establish that the recorded blocker has cleared.";
      return deal.verdict + ". " + deal.reason;
    });
    return {
      answer: lines.length === 1 ? lines[0] : lines.length ?
        deals.map((deal, i) => deal.label + " — " + lines[i]).join("\n") : unknown,
      company: account.name,
      sources: [...new Set(deals.flatMap((deal) => {
        const ref = deal.references;
        if (!ref) return [account.path, ...deal.sources];
        const relevant = intent === "loss_reason" ?
          [ref.crmDeal, ...ref.notes.map(({ raw }) => raw)] : deal.sources;
        return [ref.section, ...relevant];
      }))],
    };
  }
  if (!route && accounts.length === 0 && recommendation.test(query)) {
    const matches = index.priorities;
    return {
      answer: matches.length ? matches.map(({ company, deal }) => company + " — " + deal.reason).join("\n") : noPriorities,
      matches,
      sources: matches.length ? [indexPath + "#deals-to-revisit", ...new Set(matches.flatMap(({ deal, path }) =>
        [deal.references?.section ?? path, ...(deal.references?.signalIndex ? [deal.references.signalIndex] : [])]))] :
        [indexPath + "#deals-to-revisit", historyPath + "#run-" + index.runId, ...Object.values(signalPaths)],
    };
  }
  return { answer: unknown, sources: [] };
}

export async function verifyGaps(
  gaps: GapReport[],
  index: IndexFile,
  readCompany: (path: string) => Promise<CompanyPage | null>,
) {
  const verified = [];
  for (const gap of gaps) {
    if (!gap.expectedAnswer) continue;
    const expected = normalized(gap.expectedAnswer);
    if (expected === normalized(gap.answer)) continue;
    const replay = await answerQuestion(gap.question, index, readCompany, gap.route);
    if (replay?.sources.length && normalized(replay.answer) === expected) {
      verified.push({ id: gap.id, answer: replay.answer, sources: replay.sources, runId: index.runId });
    }
  }
  return verified;
}
