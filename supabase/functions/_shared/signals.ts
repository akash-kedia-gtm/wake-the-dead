export type SignalKind = "hiring" | "funding" | "news";
export const signalKinds: SignalKind[] = ["funding", "news", "hiring"];

interface SignalEvent {
  id: string;
  date: string;
  summary: string;
  url?: string;
  dateBasis?: "source";
  category?: "market_expansion" | "other";
}

export interface Check {
  kind: SignalKind;
  status: "checked" | "failed" | "not_configured";
  provider?: string;
  endpoint?: string;
  parameters?: Record<string, string>;
  attempts?: number;
  detail?: string;
  event?: SignalEvent;
  response?: unknown;
}

export interface SignalCompany {
  name: string;
  domain: string;
}

export interface Evidence {
  mode: "fixture" | "live" | "unconfigured";
  checkedAt: string;
  company?: SignalCompany & { id?: string };
  checks: Check[];
}

export interface SignalProvider {
  check(company: SignalCompany, kind: SignalKind, checkedAt: Date): Promise<Check>;
}
