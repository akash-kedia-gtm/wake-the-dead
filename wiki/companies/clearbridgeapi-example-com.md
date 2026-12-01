# ClearBridge API

> Demo account. The deal history, contacts and call notes are fictional. Signal links lead to public evidence.

[Wiki index](../../index.md) · [Run history](../threads/run-history.md#account-demo-2026-12-01-clearbridgeapi-example-com)

Domain — clearbridgeapi.example.com · [CRM snapshot](../../raw/crm/clearbridgeapi-example-com/snapshot.json)

## Contacts

- Demo contact 1 — Director of Support · [CRM contact](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L7)

## Closed-lost deals

### Deal deal-1

[DEMO] C09 | ClearBridge API — RelayPilot AI · Lost on 2026-08-14

Loss reason — Freshdesk integration unsupported · [CRM deal record](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L19)

Loss details — Buyer will not migrate helpdesks or use manual ticket uploads. $36000 was plausible but never approved. · [CRM deal record](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L19)

First contact — 2026-06-30 · [CRM deal record](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L19)

Last contact — 2026-08-12 · [Call note](#note-note-4)

Revisit condition — Verify a compatible helpdesk migration or availability of an approved Freshdesk integration. · [CRM deal record](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L19)

Insufficient evidence. The recorded blocker has no completed signal check. · [CRM deal record](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L19) · [Run history](../threads/run-history.md#account-demo-2026-12-01-clearbridgeapi-example-com)

#### Related call and deal notes

- [\[DEMO\] C09-CALL-01 | 2026-06-30 | Support discovery](#note-note-1) · [Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L54)

- [\[DEMO\] C09-CALL-02 | 2026-07-14 | Integration requirements](#note-note-2) · [Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L62)

- [\[DEMO\] C09-CALL-03 | 2026-07-30 | Commercial fit check](#note-note-3) · [Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L70)

- [\[DEMO\] C09-CALL-04 | 2026-08-12 | Integration blocker disposition](#note-note-4) · [Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L78)

- [\[DEMO\] C09 | 2026-08-14 | Closed-lost disposition and source index](#note-note-5) · [Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L86)

## Call and deal notes

### Note note-1

[DEMO] C09-CALL-01 | 2026-06-30 | Support discovery · 2026-06-30

[Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L54) · Related deals: [\[DEMO\] C09 | ClearBridge API — RelayPilot AI](#deal-deal-1)

SYNTHETIC DEMO DATA — invented sales history, not a recording or transcript. ## Call record - Source ID: C09-CALL-01 - Account: ClearBridge API (C09) - Historical date: 2026-06-30, 11:00 (Asia/Kolkata) - Duration: 24 minutes - Channel: Google Meet - Participants: Demo contact 1; Demo SDR 1 (fictional SDR) - Outcome: Completed - Related opportunity: \[DEMO\] C09 | ClearBridge API — RelayPilot AI ## Call notes Demo contact 1 described repetitive API authentication and rate-limit questions across 16 support agents. Roughly 14k tickets/month. Uses Freshdesk and has invested in custom routing there. Asked which helpdesks we support. Explained Zendesk and Intercom; no production Freshdesk integration is available. ## SDR notes — Demo SDR 1 Strong use case but integration gap surfaced early. Need to establish whether any acceptable scope exists before forecasting. ## Agreed next step at the time Short architecture review of requirements. The note creation timestamp is the seed import date. The historical call date above is fictional. No external hiring, funding or news event is asserted by this note.

### Note note-2

[DEMO] C09-CALL-02 | 2026-07-14 | Integration requirements · 2026-07-14

[Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L62) · Related deals: [\[DEMO\] C09 | ClearBridge API — RelayPilot AI](#deal-deal-1)

SYNTHETIC DEMO DATA — invented sales history, not a recording or transcript. ## Call record - Source ID: C09-CALL-02 - Account: ClearBridge API (C09) - Historical date: 2026-07-14, 14:00 (Asia/Kolkata) - Duration: 33 minutes - Channel: Google Meet - Participants: Demo contact 1; Demo SDR 1 (fictional SDR) - Outcome: Completed - Related opportunity: \[DEMO\] C09 | ClearBridge API — RelayPilot AI ## Call notes Demo contact 1 needs drafts and references inside the existing Freshdesk workflow. A separate upload process would require agents to switch tools and copy customer context. She asked if our API could replace a supported connector. Explained that a reliable write-back, permissions and sync approach would need separate engineering; no delivery date promised. ## SDR notes — Demo SDR 1 An API existing is not the same as a supported end-to-end integration. Do not commit roadmap dates. ## Agreed next step at the time Demo contact 1 to check whether a helpdesk migration is already planned. The note creation timestamp is the seed import date. The historical call date above is fictional. No external hiring, funding or news event is asserted by this note.

### Note note-3

[DEMO] C09-CALL-03 | 2026-07-30 | Commercial fit check · 2026-07-30

[Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L70) · Related deals: [\[DEMO\] C09 | ClearBridge API — RelayPilot AI](#deal-deal-1)

SYNTHETIC DEMO DATA — invented sales history, not a recording or transcript. ## Call record - Source ID: C09-CALL-03 - Account: ClearBridge API (C09) - Historical date: 2026-07-30, 10:00 (Asia/Kolkata) - Duration: 17 minutes - Channel: Phone - Participants: Demo contact 1; Demo SDR 1 (fictional SDR) - Outcome: Completed - Related opportunity: \[DEMO\] C09 | ClearBridge API — RelayPilot AI ## Call notes No helpdesk migration is planned, according to Demo contact 1. Annual $36k would be within a plausible discussion range if integration existed, but procurement has not reviewed it. She declined a manual-data pilot because it would not test her real operating process. Requested confirmation that no connector was due immediately. ## SDR notes — Demo SDR 1 Budget plausibility is not approval. Manual pilot would not validate workflow fit. ## Agreed next step at the time Confirm supported scope and close if unchanged. The note creation timestamp is the seed import date. The historical call date above is fictional. No external hiring, funding or news event is asserted by this note.

### Note note-4

[DEMO] C09-CALL-04 | 2026-08-12 | Integration blocker disposition · 2026-08-12

[Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L78) · Related deals: [\[DEMO\] C09 | ClearBridge API — RelayPilot AI](#deal-deal-1)

SYNTHETIC DEMO DATA — invented sales history, not a recording or transcript. ## Call record - Source ID: C09-CALL-04 - Account: ClearBridge API (C09) - Historical date: 2026-08-12, 16:00 (Asia/Kolkata) - Duration: 10 minutes - Channel: Phone - Participants: Demo contact 1; Demo SDR 1 (fictional SDR) - Outcome: Completed - Related opportunity: \[DEMO\] C09 | ClearBridge API — RelayPilot AI ## Call notes Confirmed Freshdesk remains unsupported with no committed release date. Demo contact 1 will not move helpdesks to use RelayPilot. She agreed the opportunity should close and asked to hear only if integration compatibility changes. No other product evaluation result was obtained. ## SDR notes — Demo SDR 1 Close Lost: integration mismatch. Future helpdesk migration news needs exact product verification, not an inferred logo match. ## Agreed next step at the time No active evaluation. The note creation timestamp is the seed import date. The historical call date above is fictional. No external hiring, funding or news event is asserted by this note.

### Note note-5

[DEMO] C09 | 2026-08-14 | Closed-lost disposition and source index · 2026-08-14

[Demo CRM note](../../raw/crm/clearbridgeapi-example-com/snapshot.json#L86) · Related deals: [\[DEMO\] C09 | ClearBridge API — RelayPilot AI](#deal-deal-1)

SYNTHETIC DEMO DATA — fictional closed-lost sales history. ## Account and contact - Company: ClearBridge API - Domain: clearbridgeapi.example.com - Business: API infrastructure SaaS - Location: Hyderabad, IN - Historical snapshot: 170 employees; 16 support agents; approximately 14000 monthly support interactions (contact-reported estimates) - Helpdesk: Freshdesk - Contact: Demo contact 1, Director of Support - Email: [email removed] (reserved demo address) ## Final SDR disposition — 2026-08-14 - Status: Lost - Annual proposed contract: USD 36000 - Primary loss reason: Freshdesk integration unsupported - SDR: Demo SDR 1 (fictional label) - First contact: 2026-06-30 - Last contact: 2026-08-12 - Completed calls: 4 - Do not contact request: No explicit blanket request recorded; respect any cadence limits in the call notes Buyer will not migrate helpdesks or use manual ticket uploads. $36000 was plausible but never approved. ## Recorded conditions for any future review Verify a compatible helpdesk migration or availability of an approved Freshdesk integration. These are historical buyer statements and SDR interpretations, not evidence that the conditions have been met. ## Call source index The separate dated call notes are attached to the associated contact's Notes tab. - C09-CALL-01 — 2026-06-30: Support discovery (24 minutes) - C09-CALL-02 — 2026-07-14: Integration requirements (33 minutes) - C09-CALL-03 — 2026-07-30: Commercial fit check (17 minutes) - C09-CALL-04 — 2026-08-12: Integration blocker disposition (10 minutes) ## Source boundaries Customer statements, estimates and SDR hypotheses remain distinguishable in the original notes. External hiring, funding and news evidence must be collected separately and added only to the per-company wiki. A wiki recommendation must not overwrite Lost status, this history or the raw CRM export. Batch: relaypilot*closed*lost*20261130*v1. Attio record creation dates reflect this import, not the fictional interaction dates.

## Signals

### Check funding

Fictional demo domain. The search was skipped. · [Run history](../threads/run-history.md#account-demo-2026-12-01-clearbridgeapi-example-com) · [Raw check](../../raw/signals/clearbridgeapi-example-com/demo-run.json#L11) · [Signal index](../signals/funding.md)

### Check news

Fictional demo domain. The search was skipped. · [Run history](../threads/run-history.md#account-demo-2026-12-01-clearbridgeapi-example-com) · [Raw check](../../raw/signals/clearbridgeapi-example-com/demo-run.json#L17) · [Signal index](../signals/news.md)

### Check hiring

Fictional demo domain. The search was skipped. · [Run history](../threads/run-history.md#account-demo-2026-12-01-clearbridgeapi-example-com) · [Raw check](../../raw/signals/clearbridgeapi-example-com/demo-run.json#L23) · [Signal index](../signals/hiring.md)

## Seller context

AI assistant that drafts text-based support replies from approved help content for agent review. · [Offering](../company-brain.md#offering)

Confirm budget, ownership and rollout plans with the buyer before reopening a deal. · [Limitations](../company-brain.md#limitations)
