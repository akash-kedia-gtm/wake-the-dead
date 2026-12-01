export type SignalKind = "hiring" | "funding" | "news";

export interface Company {
  id: string;
  name: string;
  domain: string;
  contact: { name: string; title: string };
  deal: { status: "Lost"; date: string; blocker: string; reason: string; doNotContact: boolean };
  notes: { id: string; date: string; summary: string }[];
}

export interface Check {
  kind: SignalKind;
  status: "checked" | "failed";
  event?: { id: string; date: string; summary: string };
}

export const companyBrain = {
  name: "RelayPilot AI",
  product: "AI assistant for text-based support teams using Zendesk or Intercom.",
  limits: "Funding does not establish budget. A job posting does not establish a hire. An announcement does not establish a purchase.",
  markdown: "# RelayPilot AI\n\nSynthetic demo seller. AI assistant for text-based support in Zendesk and Intercom. Review budget, ownership and operating changes against the recorded loss reason.",
};

export const companies: Company[] = [
  {
    id: "astercloud",
    name: "AsterCloud",
    domain: "astercloud.example.com",
    contact: { name: "Maya Rao", title: "VP of Customer Experience" },
    deal: { status: "Lost", date: "2026-09-21", blocker: "budget", reason: "Budget freeze pending financing.", doNotContact: false },
    notes: [{ id: "demo-astercloud-call", date: "2026-09-18", summary: "Buyer can reconsider after financing. Finance approval remains a separate step." }],
  },
  {
    id: "ledgerlane",
    name: "LedgerLane",
    domain: "ledgerlane.example.com",
    contact: { name: "Daniel Kim", title: "Head of Support" },
    deal: { status: "Lost", date: "2026-10-08", blocker: "owner", reason: "No available owner for implementation.", doNotContact: false },
    notes: [{ id: "demo-ledgerlane-call", date: "2026-10-06", summary: "No one can own knowledge base preparation and rollout." }],
  },
  {
    id: "parcelnest",
    name: "ParcelNest",
    domain: "parcelnest.example.com",
    contact: { name: "Anika Sethi", title: "COO" },
    deal: { status: "Lost", date: "2026-08-26", blocker: "expansion", reason: "European rollout was postponed.", doNotContact: false },
    notes: [{ id: "demo-parcelnest-call", date: "2026-08-24", summary: "Buyer tied evaluation to an approved European rollout." }],
  },
  {
    id: "mosaicgrid",
    name: "MosaicGrid",
    domain: "mosaicgrid.example.com",
    contact: { name: "Tara Desai", title: "Head of Customer Experience" },
    deal: { status: "Lost", date: "2026-11-06", blocker: "suppressed", reason: "Requested no further sales follow-up.", doNotContact: true },
    notes: [{ id: "demo-mosaicgrid-call", date: "2026-11-06", summary: "Buyer explicitly asked to be removed from sales follow-up." }],
  },
];

const events: Record<string, { kind: SignalKind; date: string; summary: string }> = {
  astercloud: { kind: "funding", date: "2026-11-18", summary: "AsterCloud announces a financing round. Support tooling spend is unspecified." },
  ledgerlane: { kind: "hiring", date: "2026-11-19", summary: "LedgerLane posts a Support Operations role responsible for knowledge workflows." },
  parcelnest: { kind: "news", date: "2026-11-20", summary: "ParcelNest announces its first European market launch." },
  mosaicgrid: { kind: "news", date: "2026-11-24", summary: "MosaicGrid announces a product launch." },
};

export function fixtureChecks(companyId: string): Check[] {
  const event = events[companyId];
  return (["hiring", "funding", "news"] as const).map((kind) => ({
    kind,
    status: "checked",
    event: event?.kind === kind ? { id: "demo-" + companyId + "-" + kind, ...event } : undefined,
  }));
}
