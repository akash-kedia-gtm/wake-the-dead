import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import { answerQuestion } from "../_shared/questions.ts";
import { parseReference } from "../_shared/references.ts";
import { resolveReference } from "./resolve.ts";
import { signalPaths, type CompanyPage, type IndexFile, type RouteHint } from "../_shared/wiki.ts";

const idPattern = /^[a-z0-9-]{1,80}$/;
const pages: Record<string, string> = {
  "/index": "wiki/index.md",
  "/gaps": "wiki/gaps.md",
  "/threads/run-history": "wiki/threads/run-history.md",
  ...Object.fromEntries(Object.entries(signalPaths).map(([kind, file]) => ["/signals/" + kind, file])),
};

function routeHint(value: unknown): RouteHint | undefined {
  if (value === undefined) return;
  const route = value as Partial<RouteHint> | null;
  if (!route || typeof route.companyId !== "string" || !idPattern.test(route.companyId) ||
    (route.dealId !== undefined && (typeof route.dealId !== "string" || !idPattern.test(route.dealId))) ||
    !route.intent || !["recommendation", "loss_reason", "blocker_status"].includes(route.intent)) {
    throw new HttpError(400, "A routing correction requires a valid companyId, intent and optional dealId");
  }
  return { companyId: route.companyId, dealId: route.dealId, intent: route.intent };
}

serve("wiki-and-questions", async (request, path) => {
  const pagePath = request.method === "GET" && Object.hasOwn(pages, path) ? pages[path] : undefined;
  const directCompany = request.method === "GET" ? path.match(/^\/companies\/([a-z0-9-]{1,80})$/)?.[1] : undefined;
  const isAsk = request.method === "POST" && path === "/ask";
  const isFeedback = request.method === "POST" && path === "/feedback";
  const isResolve = request.method === "GET" && path === "/resolve";
  if (!pagePath && !directCompany && !isAsk && !isFeedback && !isResolve) throw new HttpError(404, "Route not found");

  const rpc = backend(request);
  if (isResolve) {
    const ref = new URL(request.url).searchParams.get("ref") ?? "";
    return json(await resolveReference(ref, (path) => rpc("read_file", { path })));
  }
  if (pagePath) {
    const page = await rpc("read_file", { path: pagePath });
    if (!page) throw new HttpError(404, "This wiki page has not been published yet");
    return json(page);
  }
  const input = directCompany ? {} : await body(request);
  const question = typeof input.question === "string" ? input.question.trim() : "";
  if (!directCompany && (!question || question.length > 1000)) {
    throw new HttpError(400, "Enter a question of up to 1000 characters");
  }

  if (isFeedback) {
    const answer = typeof input.answer === "string" ? input.answer.trim() : "";
    const expectedAnswer = typeof input.expectedAnswer === "string" ? input.expectedAnswer.trim() : "";
    const note = typeof input.note === "string" ? input.note.trim() : "";
    if (!answer) throw new HttpError(400, "Include the original answer");
    const route = routeHint(input.route);
    return json(await rpc("record_gap", {
      question, answer, expectedAnswer: expectedAnswer || undefined, note: note || undefined, route,
      sources: Array.isArray(input.sources) ? input.sources.filter((value) => typeof value === "string" && parseReference(value))
        .map((value) => (value as string).replace(/^\//, "")) : [],
    }), 201);
  }

  const index = await rpc<IndexFile | null>("read_file", { path: "wiki/index.md" });
  if (!index || index.mode !== "deterministic") throw new HttpError(404, "The new wiki has not been published yet");
  const readCompany = (file: string) => rpc<CompanyPage | null>("read_file", { path: file });
  if (directCompany) {
    const account = index.companies.find((company) => company.id === directCompany);
    if (!account) throw new HttpError(404, "Company is not in the published wiki");
    const page = await readCompany(account.path);
    if (!page || page.runId !== index.runId) throw new HttpError(409, "The wiki was updated. Retry the request.");
    return json(page);
  }
  const route = await rpc<RouteHint | null>("read_verified_route", { question, runId: index.runId });
  const answer = await answerQuestion(question, index, readCompany, route ?? undefined);
  if (!answer) throw new HttpError(409, "The wiki was updated. Retry the request.");
  return json({ mode: "deterministic", runId: index.runId, ...answer });
}, "deterministic");
