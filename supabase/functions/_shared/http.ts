type JsonObject = Record<string, unknown>;

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function serve(name: string, handler: (request: Request, path: string) => Promise<Response>, mode = "fixture") {
  Deno.serve(async (request) => {
    const pathname = new URL(request.url).pathname;
    const functionPath = "/" + name;
    const index = pathname.indexOf(functionPath);
    const path = (index < 0 ? pathname : pathname.slice(index + functionPath.length)) || "/";
    try {
      if (path === "/health" && request.method === "GET") {
        return json({ function: name, mode, status: "ok" });
      }
      if (!request.headers.get("x-wtd-token")) throw new HttpError(401, "Missing backend token");
      return await handler(request, path);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(name, "request failed", error instanceof Error ? error.message : "unknown error");
      return json({ error: "Backend operation failed" }, 500);
    }
  });
}

export async function body(request: Request): Promise<JsonObject> {
  const raw = await request.text();
  if (!raw) return {};
  if (raw.length > 8192) throw new HttpError(413, "Request body is too large");
  try {
    const result = JSON.parse(raw);
    if (result && typeof result === "object" && !Array.isArray(result)) return result;
  } catch {
    // Return the same response for malformed JSON and invalid body shapes.
  }
  throw new HttpError(400, "Expected a JSON object");
}

export function backend(request: Request) {
  const token = request.headers.get("x-wtd-token");
  const projectUrl = Deno.env.get("SUPABASE_URL");
  const namedSecrets = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  const key = namedSecrets.default || Deno.env.get("SUPABASE_SECRET_KEY") ||
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!projectUrl || !key) throw new Error("Missing built-in Supabase backend configuration");

  return async function rpc<T>(action: string, data: JsonObject = {}): Promise<T> {
    const headers = new Headers({ apikey: key, "Content-Type": "application/json" });
    if (!key.startsWith("sb_secret_")) headers.set("Authorization", "Bearer " + key);
    const response = await fetch(projectUrl + "/rest/v1/rpc/wtd_backend", {
      method: "POST",
      headers,
      body: JSON.stringify({ p_token: token, p_action: action, p_data: data }),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      if (error.code === "42501" && error.message === "Invalid backend token") {
        throw new HttpError(401, "Invalid backend token");
      }
      throw new Error("Storage action " + action + " failed (" + response.status + ", " + (error.code || "unknown") + ")");
    }
    return await response.json() as T;
  };
}
