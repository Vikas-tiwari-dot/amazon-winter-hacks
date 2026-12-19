# Known limitations (honest list)

## Verification status
- Nothing was run against real AWS, PostgreSQL, Docker or a browser. See `docs/BUILD_STATUS.md` for exactly what was executed.
- Hand-written SQL migrations were compared with `schema.prisma` by `server/scripts/check_schema_migrations.py` (column/type/nullability/unique/enum drift, one direction for indexes) but never applied and never diffed by Prisma.
- The CloudFormation/SAM template passes a structural validator, not CloudFormation. Assumptions are listed at the end of `docs/AWS_DEPLOYMENT.md`.
- The AWS adapters were tested with fake SDK clients: they prove our request building, validation, retry and error mapping, **not** that AWS accepts the requests or that Hindi/Hinglish recognition is accurate.

## Speech and AI
- **Transcribe is fed one utterance at a time** (browser energy-based end-of-speech detection, then upload). Partial transcripts stream back while Transcribe processes it; they do not appear while the user is still speaking. True live streaming needs a WebSocket/HTTP2 audio relay.
- Audio capture uses `ScriptProcessorNode`: widely supported but deprecated; an AudioWorklet is the planned replacement.
- Per-word confidence in streaming results is assumed to be present; if absent the confidence is `null` (unknown) and the safe paths apply (clarify / tap). Hindi number formatting in streaming output and Hinglish code-switching accuracy are **unmeasured**.
- Bedrock Hindi quality and the exact inference-profile ids depend on your region and account and must be evaluated with a Hinglish test set before relying on them. The rule parser stays the first line of understanding.
- The advisor is a router + templates over fixed read-only queries. It does not do free-form analysis, multi-step reasoning, forecasting, or questions spanning several tools. Optional LLM narration is off by default and accepted only if every number is grounded.
- There is no separate Python/Strands agent service. The advisor runs in Express because it is read-only and tool-limited; a separate agent service would add a deployment and a trust boundary without adding safety here.
- Usage logs store a SHA-256 of questions, not the text, unless `AGENT_LOG_QUESTIONS=true`. Raw voice transcripts are still stored in the existing `VoiceInteraction` table (retention policy is undecided).

## Alerts and jobs
- Alerts are in-app only (no SMS/WhatsApp/email/SNS). Read/unread state is shared across the business, not per user. All schedules use IST.
- The local queue/scheduler is a development stand-in (not durable). In AWS the hourly tick comes from EventBridge Scheduler → SQS → Lambda.
- "Unusual expense" is a transparent heuristic (today vs the per-category daily average of the last 14 days), not statistical anomaly detection; "overdue" uses the promised date, else inactivity days.

## Security carried over from the safety layer (see docs/SECURITY.md)
Audit chain is tamper-evident, not tamper-proof; DB guard triggers ship in shadow mode and stop accidental bypass only; account deletion is a soft delete with no purge job (legal review needed); cookie tokens are deferred; Team and Safety pages are Hinglish-only (the new Advisor, Alerts and Integrations pages are Hindi/Hinglish/English); password reset still has no mail provider.

## Infrastructure
Single EC2 instance and single-AZ RDS (no high availability); SSH is closed (use Session Manager); the AWS SDK packages are installed on demand (not in `package.json`) so local mock mode needs no AWS dependencies; the app image is built on the instance (slow on small instances).

## Hackathon eligibility
This is pre-event work: see `PRE_EVENT_NOTICE.md`. It must not be submitted as hackathon work.
