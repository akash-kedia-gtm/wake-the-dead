import { backend, body, HttpError, json, serve } from "../_shared/http.ts";
import type { CompanyPage, IndexFile } from "../_shared/wiki.ts";

serve("wiki-and-questions", async (request, path) => {
  const isIndex = request.method === "GET" && path === "/index";
  const isAsk = request.method === "POST" && path === "/ask";
  const directCompany = request.method === "GET" ? path.match(/^\/companies\/([a-z0-9-]{1,80})$/)?.[1] : undefined;
  if (!isIndex && !isAsk && !directCompany) throw new HttpError(404, "Route not found");

  const rpc = backend(request);
  const index = await rpc<IndexFile | null>("read_file", { path: "wiki/index.md" });
  if (!index) throw new HttpError(404, "The wiki has not been published yet");
  if (isIndex) return json(index);

  const input = isAsk ? await body(request) : {};
  const question = typeof input.question === "string" ? input.question.trim().toLowerCase() : "";
  if (isAsk && !question) throw new HttpError(400, "Enter a question");
  const account = index.companies.find((company) =>
    company.id === directCompany ||
    (isAsk && question.includes(company.name.toLowerCase())));
  if (directCompany || account) {
    if (!account) throw new HttpError(404, "Company is not in the published wiki");
    const page = await rpc<CompanyPage | null>("read_file", { path: account.path });
    if (!page || page.runId !== index.runId) throw new HttpError(409, "Wiki was just updated. Retry the request.");
    if (!isAsk) return json(page);
    return json({
      mode: "fixture", company: account.name,
      answer: account.verdict + ". " + account.reason,
      sources: [account.path, ...account.sources],
    });
  }
  if (/\b(review|revisit|reactivat\w*|target)\b/.test(question)) {
    const matches = index.companies.filter((company) => company.verdict === "Review");
    return json({ mode: "fixture", matches, sources: ["wiki/index.md"] });
  }
  return json({ mode: "fixture", answer: "Ask which accounts to revisit or include a company name.", sources: [] });
});
