# Express ⇄ AI service contract (contract + Express-side validation implemented; the Python service is a later phase)

Express is the **only** caller. The AI service has no database credentials and **no write endpoint**; it returns a structured *proposal* or *answer*. Express then validates it (`server/src/agent/contract.js`, tested in `tests/unit/agent.node-test.js`), resolves names against the tenant's own data itself, and a proposal can only become a PendingAction that still needs the user's hash-bound confirmation.

Request (`buildInterpretRequest`): actor `{userId, role}`, locale/language, the utterance (<= 500 chars) with ASR confidence, <= 5 recent turns, **only the candidate customers/products the utterance mentions (max 5 each; never the full list)**, and the operations the actor's role may perform (`capabilities`, never `UNDO`).

Response (`agentResponseSchema`, every object strict): `outcome` ∈ `PROPOSAL | CLARIFICATION | ANSWER | REFUSAL`. A proposal has one `operation`, decimal-**string** params, `confidence`, `rationale`; numeric claims in an `ANSWER` must cite evidence.

Express rejects (`AgentContractError`): schema violations or extra fields (`SCHEMA_VIOLATION`), another request's id (`REQUEST_MISMATCH`), an operation outside the actor's capabilities (`CAPABILITY_DENIED`), out-of-range numbers (`OUT_OF_BOUNDS`), an amount/quantity the user never said (`UNSPOKEN_NUMBER`), a missing amount (`MISSING_AMOUNT`), control characters in text. On any failure, timeout or outage Express falls back to the existing rule parser and says so; an agent failure is never reported as success.

Tool callbacks (read-only, Express-hosted, same RBAC and tenant scoping) and the service-to-service token are specified in `agent-contract.openapi.yaml`; they are part of the next phase and are **not** implemented.
