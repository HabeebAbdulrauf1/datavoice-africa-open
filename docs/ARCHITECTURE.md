# Custodian gateway architecture

## Authority at the repository boundary

```mermaid
flowchart LR
  R[Fictional researcher] -->|Session token and scoped passport| G[Custodian HTTP gateway]
  G -->|Current request and policy check| P[Deterministic policy engine]
  S[Server-owned session and governance state] --> P
  D[Protected synthetic dataset] --> P
  P -->|Eligible record projection or deny| G
  G -->|Event with no record identifiers| A[Durable session-scoped audit]
```

The server issues a short-lived opaque passport only after evaluating the stored request. On each protected GET it authenticates the researcher session, checks the passport's session, request, dataset, purpose, expiry and charter version, and evaluates the current policy again. Request-level rules run before record filtering. A government or institutional approval is represented separately from a community decision, and unmet required benefit conditions block access. Each returned record requires one unambiguous permit for the same purpose and charter version. Zero eligible records denies the request.

## Phase 1 data model

| Entity | Fields and relationships |
| --- | --- |
| Demo session | UUID, hashed bearer lookup, fixed fictional researcher role, expiry, isolated scenario and audit |
| Contributor | Fictional ID and private consent decisions |
| Dataset and record | Dataset ID, record ID, contributor link and synthetic payload |
| Consent decision | Purpose, charter version, permit or refuse |
| Governance charter | Version and covered purposes |
| Collective decision | Status and consultation flag on the access request |
| Access request | ID, purpose, dataset, collective decision, independent institutional clearance and required obligations |
| Obligation | Fictional agreement ID and pre-access verification flag |
| Authorization | Hashed passport lookup, session, request, dataset, purpose, charter version and expiry |
| Audit event | Server timestamp, issue or retrieve action, and decision code. The session retains its latest 100 events in its SQLite aggregate |

Offline decisions and obligation renewals will need their own event IDs, versions, reconciliation and receipt semantics. The seed generator supplies fictional governance states for the Phase 1 tests. Session creation selects a fresh isolated scenario and returns separate researcher and contributor demo credentials to the facilitator running it. A researcher can request and retrieve data. A contributor can read the version of one fictional academic permission and submit a refusal for it. Neither credential grants access to another session or editing rights over governance decisions.

## HTTP contract

All responses are JSON with `Cache-Control: no-store`. Session-protected endpoints require `Authorization: Bearer <sessionToken>`. All identifiers and payloads are fictional.

| Endpoint | Input | Success |
| --- | --- | --- |
| `POST /api/sessions` | JSON object with only `scenario`. Choose `baseline`, `community-rejected`, `consultation-incomplete`, `clearance-missing`, or `obligation-unmet` | 201 with `sessionToken`, `contributorToken`, `role`, `scenario` |
| `POST /api/requests/{id}/authorization` | ID `academic` or `commercial`. Policy uses only server-owned request fields | 201 with `passport`, `datasetId`, `purpose`, `policyVersion`, ISO-8601 `expiresAt` |
| `GET /api/repository/{datasetId}/records` | Dataset ID from the authorization response and `X-Data-Passport` header | 200 with `records`, each exposing only `id` and `sample` |

Errors have the shape `{"error":"<code>"}`. Invalid session creation returns 400 `invalid_scenario`. Missing, invalid or expired researcher sessions return 401 `authentication_required`. Failed policy, passport or scope checks return 403 `access_denied` without record-level reasons. Unmatched routes return 404 `not_found`. Unexpected errors return 500 `internal_error`. The HTTP server serves an explicit allowlist of contributor shell assets. It exposes no protected fixture files.

## Threat boundary and verification

- Browsers, API clients and all request fields are untrusted. Session credentials and passports are independently generated with 256 bits of randomness and held as SHA-256 digests on the server. Sessions last one hour; passports last up to five minutes.
- The local operator and process control the reference dataset, clock, code and policy. Server state and audit history live in a private SQLite file. A local operator can read that file. TLS termination, edge rate limits, authentication for real actors and administrator recovery remain outside the local runtime.
- Representation and reciprocity are illustrative. A fictional consultation flag does not establish genuine representation. The prototype checks a pre-access agreement. The negotiation scenario below demonstrates fictional verification and renewal. Downstream enforcement remains outside the gateway.
- HTTP integration tests run on a loopback server with real requests. Policy tests cover absent, stale and conflicting decisions. The integration recheck test changes server-owned fixtures via an injected fixture factory to verify the protected route re-evaluates existing passports. No caller API exposes this test mechanism.

## Offline decision and receipt

```mermaid
sequenceDiagram
  participant B as Contributor browser
  participant Q as IndexedDB
  participant G as Custodian gateway
  participant R as Researcher
  B->>G: Fetch scoped decision and charter versions while online
  G-->>B: Opaque queue ID and versions
  R->>G: Retrieve using academic passport
  G-->>R: 200 eligible synthetic record
  Note over B,Q: Network disconnected
  B->>Q: Commit event and base versions
  Note over B: Locally saved and pending
  Note over B,G: Network restored
  B->>G: Submit the same event ID until acknowledged
  G->>G: Validate scope and versions, apply refusal, record receipt
  G-->>B: Matching receipt
  B->>Q: Persist receipt, then display acknowledged
  R->>G: Retrieve using the original passport
  G-->>R: 403 if no eligible records remain
```

| Contributor endpoint | Contract |
| --- | --- |
| `GET /api/contributor/withdrawal` | Contributor bearer credential. Returns opaque `queueId`, current `version`, `policyVersion` and `withdrawn` |
| `POST /api/contributor/withdrawal` | Same credential and exactly `eventId` (UUID v4), `baseVersion`, `policyVersion`, `decision: "refuse"`. Success returns 200 with `eventId`, incremented `version` and `outcome: "applied"` |
| Error outcomes | 400 malformed or unsupported decision, 401 invalid or expired credential, 409 stale/future/mismatched version or reused ID with different payload |

The credential binds the decision to one contributor, dataset and academic purpose on the server. Accepted events synchronously update that contributor's permission and store the receipt in session memory. Exact replays return the original receipt without changing policy or duplicating the audit event. Competing events cannot replace the refusal. The route accepts withdrawals only. Silence, lost connectivity and malformed grants confer no permission. Gates for commercial use, institutional clearance, collective approval, consultation and reciprocity remain independently enforced.

The browser distinguishes a committed local save from pending delivery, syncing, synchronized response and a locally persisted acknowledgment. A failed attempt preserves the event for retry. Failure to confirm delivery can mean that the response was lost after the custodian committed the refusal. Refresh restores a saved event to pending until its receipt is persisted. The contributor tab retries on the browser's reconnect event or when asked to sync. A closed tab does not synchronize in the background.

### Local privacy and durability

- The service worker caches only the contributor HTML, stylesheet and two scripts. API responses, researcher passports and records are excluded from the offline cache. The page produces no push notifications.
- IndexedDB contains the random queue key, event UUID, version numbers, choice and matching receipt. It contains no clinical record or credential. The contributor bearer and bootstrapped scope are in tab-scoped session storage so an offline refresh works. The demo link fragment is stripped on load and is absent from HTTP requests.
- A person with access to the same browser profile or an origin script could inspect local storage. Some browsers can restore tabs and their session storage. This demo has no shared-device account isolation, local encryption or device recovery. Use a private profile. Clear the site's storage after testing only once pending decisions are no longer needed. Closing the tab stops automatic retries. Site-data eviction or clearing can erase a pending event.
- The gateway persists current decisions and deduplication receipts atomically in SQLite. Restart does not expire an otherwise active scenario. Session expiration or lost tab credentials can prevent a pending event from being delivered. The demo has no authenticated contributor recovery workflow.

## Negotiated governance and reciprocity

`POST /api/sessions` with `{"scenario":"negotiation"}` creates an isolated exercise and gives its facilitator two additional independent role credentials, `communityToken` and `custodianToken`. The existing researcher and scoped contributor credentials remain distinct. The server maps credential hashes to roles and sessions. It exposes no fixture authorization shortcut in this scenario. The facilitator view keeps role credentials in page memory and makes no claim of real identity or separation between people operating the same screen.

`GET /api/governance` returns the current request, benefits, server clock and a bounded decision history to the three governance roles in the session. `POST /api/governance/{action}` enforces the following role and input contract. Actions after submission require the current `requestId` and `revision`, plus any fields listed below.

| Role | Actions | Input and effect |
| --- | --- | --- |
| Researcher | `submit` | `datasetId: "fictional-reference"`, `purpose: "academic"`, `onwardSharing: false`, integer `durationMinutes` 1–5. Opens one request with the fixed default benefit terms |
| Community | `counter`, `approve`, `reject` | Counter sets integer `dueInSeconds` 1–1800 from the counterproposal. It clears acceptance, approval, consultation, clearance and prior evidence. Approval requires accepted terms. Rejection invalidates current access |
| Researcher | `accept` | Accepts the current counterproposal |
| Community | `consult` | Attests both fictional `channels`, `open-meeting` and `offline-assisted`. These are illustrative requirements and attestations |
| Custodian | `clear` | Records independent institutional clearance of the current terms |
| Researcher | `evidence` | `phase` is `pre-access` or `renewal`. `artifactId` must match the allowlisted fictional findings plan or community briefing receipt for that phase |
| Community | `verify`, `refuseEvidence` | Reviews a submitted artifact for the selected `phase`. Rejected evidence can be submitted again |
| Researcher | `renew` | Requests renewed access after initial issuance. Continuation requires a fresh custodian decision |
| Custodian | `issue`, `revoke` | Issue rechecks current agreement, consultation, clearance, benefits and eligibility. Revoke ends current passport use |

The findings plan must be verified before issuance. The briefing receipt has a later deadline. An unmet briefing requirement at or after that deadline prevents renewal. Early renewal while the briefing remains unverified is capped at its deadline. Passport issuance invalidates the prior generation. Counterproposals, rejection and revocation also invalidate that generation. Expiry, current charter version, request scope and individual permissions are checked on every protected retrieval. Renewal uses the same underlying contributor decisions as initial issuance, including acknowledged withdrawals.

Successful actions return 200, or 201 for a new request or passport. Invalid inputs return 400, invalid/expired role credentials 401, wrong roles or withheld issuance 403, unknown or out-of-session requests 404 and stale revisions or conflicting states 409. The request view includes obligations, responsibilities, deadlines and evidence state. The latest 100 history entries contain timestamps, role, action and a coarse reason. Eligibility-related withholding appears as `release_unavailable`. No history event exposes contributor or record identifiers, withdrawal events, record counts, narratives or credentials.

The evidence artifacts are fixed synthetic examples. There is no upload, free-text evidence store, real representation check, or independent institutional identity integration. The scope is one request per session. Negotiation, evidence outcomes and decision history persist for the life of the scenario.

## Integrated experience and shared-device handoff

The landing page links to a continuous guided walkthrough. The reviewer page starts `scenario: "guided"`, which uses the same negotiated fixture and authorization logic. It retains researcher, community and custodian demo credentials in memory. Guided steps call the same HTTP routes the policy tests exercise. The live status shows HTTP outcomes and synthetic records. A step cannot authorize or change the fictional scenario without a successful backend operation.

1. The facilitator acting with the fictional custodian credential calls `POST /api/governance/handoff`. The response contains an opaque bearer code, valid for two minutes, for that scenario only. Preparing a replacement invalidates an unclaimed code. The guided session setup supplies no contributor token.
2. The facilitator opens the contributor link and hands the device over. The contributor page strips the URL fragment and exchanges the code via `POST /api/contributor/handoff`. The server consumes it once before returning the contributor bearer. The tab has no governance credential and the facilitator screen does not receive the contributor bearer or decision status.
3. The participant can use English or illustrative Pidgin, leave without deciding, or save a refusal. The cached shell includes translation strings, never protected responses. Session storage holds the current scoped role credential and local language selection. A new incoming link in the same tab leaves an existing context untouched.
4. Cleanup checks and replaces the queue entry atomically. If there is an event and no receipt, it refuses to clear. Otherwise it deletes the local event and receipt, leaves an opaque closed marker to block a stale tab from saving, and calls `DELETE /api/contributor/session` to revoke that contributor bearer. If the request fails, the page remains locked for cleanup retry. Local context is cleared on the revocation response. The guide's researcher passport does not change during cleanup or withdrawal.

This is an attended handoff with separated screens and credentials. It cannot prevent the person holding the device from acting, intercepting an unclaimed link, or viewing data as a browser-profile operator. A browser can clear storage or drop a tab; the prototype has no recovery for a lost handoff response or a pending event whose tab credential is lost. Real facilitated participation needs stronger identity, privacy and recovery measures.

## Durable transaction boundary

```mermaid
flowchart LR
  H[HTTP request] --> V[Route and input checks]
  V --> T[SQLite immediate transaction]
  T --> K[Resolve hashed credential and current session]
  K --> P[Evaluate or apply current policy]
  P --> D[Commit state and receipt together]
  D --> R[Send response after commit]
  T -->|Lock or storage error| F[503 and no records]
```

The production executable opens a local SQLite file and never falls back to memory. An injected memory adapter remains for focused fixture tests. The schema stores an indexed session expiry and one JSON aggregate per session. A separate credential index points to the session and cascades on deletion. The aggregate holds individual decisions, accepted withdrawal event and receipt, governance agreement and evidence, history, scoped role and handoff digests, and passport digests and claims. Raw bearer values are returned only when issued. A transaction reads current state and commits all updates before the server sends a receipt, credential or protected record. Retrying the same valid event returns its original receipt. Stale, changed or grant events never restore permission.

WAL mode and full SQLite synchronous writes are enabled. A 750ms busy timeout bounds ordinary lock contention. Serialized writes are appropriate for the small single-host demonstration. Reads that append an authorization audit participate in the same transaction and fail closed if storage fails. Session expiry is one hour and purged via startup, route transactions and a timer. Histories are capped at 100 entries each, passports at 32 per session and active sessions at 2,000. The app bounds request headers/body buffering and uses request/header timeouts. The per-socket API limit uses bounded process memory and ignores forwarded address claims. A real deployment needs verified TLS and edge abuse controls. `PUBLIC_DEMO=1` allows only the guided scenario and the static shell stays on a path allowlist.

Run one application instance with a persistent, writable SQLite directory. Terminate HTTPS at the hosting boundary and keep environment secrets outside the repository. Treat the hosted configuration as a synthetic demonstration.
