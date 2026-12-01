import type { Check, SignalCompany, SignalKind, SignalProvider } from "../_shared/signals.ts";

const endpoint = "https://api.tavily.com/search";
const maxResults = 5;
const lookbackDays = 30;

const prompts: Record<SignalKind, string> = {
  hiring: "official careers job opening customer support operations or customer experience leader apply",
  funding: "announced raised closed new funding round or financing from investors",
  news: "company announcement expansion market launch new office partnership acquisition product launch",
};

interface SearchResult {
  url: string;
  title: string;
  content: string;
  raw_content?: string;
  published_date?: string;
  score?: number;
}

const text = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const contains = (haystack: string, needle: string) => (" " + haystack + " ").includes(" " + needle + " ");
const onDomain = (host: string, domain: string) => host === domain || host.endsWith("." + domain);

const supportRole = /\b(customer (support|experience|service)|support (operations|ops|lead|manager|enablement)|head of support)\b/i;
const application = /\b(apply for (?:this|the) (?:job|role|position)|apply now|submit (?:your )?application)\b/i;
const closed = /\b(no longer (?:accepting applications|available)|(?:role|job|position) (?:has been |is )?(?:filled|closed)|applications (?:are )?closed|this posting has expired)\b/i;
const ats = ["greenhouse.io", "lever.co", "ashbyhq.com", "myworkdayjobs.com"];
const funding = /\b(?:raises?|raised|announc(?:es|ed)|secur(?:es|ed)|clos(?:es|ed)|complet(?:es|ed))\b.{0,90}\b(?:funding|financing|investment|series [a-z]|seed round|funding round)\b/i;
const expansion = /\b(?:expands?|expanded|expansion)\s+(?:into|to|across|in)\b|\b(?:enters?|entered)\s+(?:the\s+)?[^.]{0,35}\bmarket\b|\b(?:new (?:office|market)|market (?:entry|launch|rollout))\b/i;
const news = /\b(?:launch(?:es|ed)?|partnership|partners with|acquir(?:es|ed)|acquisition|merger)\b/i;

function mapResult(value: unknown): SearchResult | undefined {
  if (!value || typeof value !== "object") return;
  const fields = value as Record<string, unknown>;
  try {
    const url = new URL(text(fields.url, 2048));
    if (url.protocol !== "https:" || url.username || url.password || /[<>\s]/.test(url.href)) return;
    url.hash = "";
    return {
      url: url.href, title: text(fields.title, 260), content: text(fields.content, 2200),
      raw_content: text(fields.raw_content, 7000) || undefined,
      published_date: text(fields.published_date, 110) || undefined,
      score: typeof fields.score === "number" && Number.isFinite(fields.score) ? fields.score : undefined,
    };
  } catch {
    return;
  }
}

function eventFor(result: SearchResult, company: SignalCompany, kind: SignalKind, checkedAt: Date) {
  const day = result.published_date ? Date.parse(result.published_date) : NaN;
  if (!Number.isFinite(day) || day > checkedAt.getTime()) return;
  const host = new URL(result.url).hostname;
  const firstParty = onDomain(host, company.domain);
  const titleMatch = fold(company.name).length >= 3 && contains(fold(result.title), fold(company.name));
  const context = result.title + " " + result.content;
  const jobText = context + " " + (result.raw_content ?? "");
  const matchingBoard = ats.some((domain) => onDomain(host, domain)) &&
    (titleMatch || contains(fold(jobText), fold(company.name)) || jobText.toLowerCase().includes(company.domain));
  if (kind === "hiring") {
    if ((!firstParty && !matchingBoard) || !supportRole.test(result.title) ||
      !application.test(jobText) || closed.test(jobText)) return;
  } else {
    if ((!firstParty && !titleMatch) || day < checkedAt.getTime() - lookbackDays * 86_400_000) return;
    if (kind === "funding" && !funding.test(context)) return;
    if (kind === "news" && (funding.test(result.title) || (!expansion.test(context) && !news.test(result.title)))) return;
  }
  return {
    id: result.url,
    date: new Date(day).toISOString().slice(0, 10),
    dateBasis: "source" as const,
    summary: result.title.replace(/[\[\]<>]/g, ""),
    url: result.url,
    ...(kind === "news" ? { category: expansion.test(context) ? "market_expansion" as const : "other" as const } : {}),
  };
}

export function tavilyProvider(apiKey: string, fetcher: typeof fetch = fetch): SignalProvider {
  return {
    async check(company, kind, checkedAt): Promise<Check> {
      const query = company.name + " (" + company.domain + ") " + prompts[kind];
      const startDate = new Date(checkedAt.getTime() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
      const request = {
        query,
        search_depth: "basic",
        max_results: maxResults,
        topic: kind === "news" ? "news" : "general",
        auto_parameters: false,
        include_answer: false,
        include_raw_content: kind === "hiring" ? "text" : false,
        include_published_date: true,
        include_usage: true,
        ...(kind === "hiring" ? {} : { start_date: startDate }),
      };
      const base = {
        kind, provider: "tavily", endpoint, attempts: 1,
        parameters: Object.fromEntries(Object.entries(request).map(([key, value]) => [key, String(value)])),
      };
      try {
        const response = await fetcher(endpoint, {
          method: "POST", redirect: "error",
          headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
          body: JSON.stringify(request), signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) return { ...base, status: "failed", detail: "Tavily returned HTTP " + response.status + "." };
        const data = await response.json();
        if (!Array.isArray(data?.results)) {
          return { ...base, status: "failed", detail: "Tavily returned an unexpected response." };
        }
        const results = data.results.slice(0, maxResults).map(mapResult).filter((result): result is SearchResult => Boolean(result));
        const events = results.map((result) => eventFor(result, company, kind, checkedAt))
          .filter((event): event is NonNullable<Check["event"]> => Boolean(event));
        events.sort((a, b) => Number(b.category === "market_expansion") - Number(a.category === "market_expansion") ||
          b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
        return {
          ...base, status: "checked", event: events[0],
          detail: !events.length && results.length ? "Search completed. No candidate met the evidence rules." : undefined,
          response: {
            request_id: text(data.request_id, 120) || undefined,
            usage: typeof data.usage?.credits === "number" ? { credits: data.usage.credits } : undefined,
            returned_results: data.results.length,
            results,
          },
        };
      } catch {
        return { ...base, status: "failed", detail: "Tavily search timed out or could not be read." };
      }
    },
  };
}
