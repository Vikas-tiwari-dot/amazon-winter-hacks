# Deploying SARATHI to AWS

**Status: the template, the worker Lambda and these steps have NOT been deployed.** The template passes a structural validator (`python3 infra/validate_template.py`, 32 resources, 0 errors, with mutation tests) but has not been checked by CloudFormation. Treat the first deploy as a rehearsal in a throw-away account/region, and read the "unverified assumptions" list at the end.

## Architecture (what gets created)
`Browser → CloudFront (HTTPS) → EC2 (nginx web + Express API in Docker) → RDS PostgreSQL (source of truth)`. The instance calls **Bedrock, Transcribe and Polly with its role** (no keys). **EventBridge Scheduler → SQS (+DLQ) → Lambda worker → POST /internal/jobs/run** (HMAC-signed) runs the hourly alert tick; the worker never touches the database. KMS + Secrets Manager hold secrets; CloudWatch has a log group and 5 alarms. Express remains the only service that writes financial data.
Why not Lambda for the API: Prisma needs pooled DB connections and a Lambda in a VPC needs NAT/VPC endpoints to reach Bedrock/Transcribe/Polly (extra cost and moving parts). Why no API Gateway/Cognito/S3/DynamoDB: nothing in the app needs them; adding them would only increase surface area.

## Prerequisites
AWS CLI v2, AWS SAM CLI, Docker (optional locally), an AWS account with a budget alarm set, and a region where Transcribe streaming, Polly neural (Kajal) and a Bedrock model are available.

## Steps
```bash
export AWS_REGION=<region>            # e.g. the Mumbai region; check service availability first
export AWS_PROFILE=<sso-profile>      # or run on a machine with a role; do not export keys

# 1. Choose the model the app will call, and the exact ARNs it may invoke
aws bedrock list-inference-profiles --region $AWS_REGION --query 'inferenceProfileSummaries[].[inferenceProfileId,inferenceProfileArn]' --output table
#   BedrockModelId = the profile id; BedrockResourceArns = that profile ARN + the foundation-model ARNs it routes to

# 2. Network inputs (default VPC is fine for a rehearsal)
VPC=$(aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)
aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC --query 'Subnets[].[SubnetId,AvailabilityZone,MapPublicIpOnLaunch]' --output table   # pick two in different AZs
PL=$(aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query 'PrefixLists[0].PrefixListId' --output text)

# 3. Validate locally, build, deploy
python3 infra/validate_template.py
cd infra && sam build --template-file template.yaml
sam deploy --template-file .aws-sam/build/template.yaml --stack-name sarathi --region $AWS_REGION --capabilities CAPABILITY_IAM --resolve-s3 \
  --parameter-overrides VpcId=$VPC SubnetIds="<subnet-a>,<subnet-b>" CloudFrontPrefixListId=$PL \
  BedrockModelId=<profile-id> BedrockResourceArns="<profile-arn>,<model-arn-1>" \
  RepoUrl=<https git url of YOUR app repo> RepoRef=<branch> AlarmEmail=<you@example.com>
#   RepoUrl is optional: leave it empty to create the infrastructure only and deploy the app by hand.
aws cloudformation describe-stacks --stack-name sarathi --query 'Stacks[0].Outputs' --output table
```
**4. First boot.** The instance installs Docker, writes `/opt/sarathi/.env` from Secrets Manager (never to git or logs) and starts the stack. Watch it: `aws ssm start-session --target <InstanceId>` then `sudo tail -f /var/log/sarathi-bootstrap.log` and `sudo docker compose -f /opt/sarathi/app/infra/docker-compose.aws.yml ps`. The API container runs `prisma migrate deploy` on start (additive migrations only).
**5. Audit chain + rollout modes.** In the session: `cd /opt/sarathi/app && sudo docker compose -f infra/docker-compose.aws.yml --env-file /opt/sarathi/compose.env exec api npm run audit:genesis`, then `sudo docker compose ... exec api npm run audit:verify` (exit 0). Then edit `/opt/sarathi/.env` (`AUDIT_CHAIN_MODE=enforce`) and `docker compose ... up -d`. Keep `IDEMPOTENCY_MODE`/`APPROVAL_HASH_MODE` at `log` until old clients are gone (docs/COMPATIBILITY.md).
**6. Verify** (open the `PublicUrl` output):
- `GET /api/health` returns 200; register an owner; record a sale; the dashboard shows it.
- **Integrations** page: services show `CONFIGURED_UNVERIFIED`; press **Test** for each (owner). Expect `VERIFIED` only for services whose real call succeeded. A failure shows the reason kind (auth / throttled / bad_request / sdk_missing...).
- AWS speech needs the SDK packages once: on the instance `sudo docker compose ... exec api npm i @aws-sdk/client-transcribe-streaming @aws-sdk/client-bedrock-runtime @aws-sdk/client-polly @aws-sdk/client-sqs` and commit the updated lockfile in your repo (they are not in `package.json` so that local mock mode stays dependency-free).
**7. Scheduled alerts end-to-end.** `aws sqs send-message --queue-url <JobsQueueUrl> --message-body '{"type":"tick","scheduledFor":"<current ISO time>"}'`. Within ~a minute: the Lambda logs a 200 in CloudWatch, `JobRun` has a `tick:<hour>` row, and (with data) alerts appear under **Alerts**. Send the same message again: no new `JobRun`, no duplicate alerts. `aws sqs get-queue-attributes --queue-url <DeadLetterQueueUrl> --attribute-names ApproximateNumberOfMessages` must stay `0`.
**8. Failure drills before relying on it:** stop the API container and send a tick (message returns to the queue, then DLQ after 5 tries, alarm email arrives); restart; confirm recovery. Set `STT_PROVIDER=mock` and confirm the browser voice still works.

## Rollback and cleanup
- App bug: redeploy the previous commit (`git checkout` + `docker compose up -d --build`); migrations are backward compatible.
- Pause scheduled jobs: `aws scheduler update-schedule ... --state DISABLED` (or set the schedule `State` and redeploy).
- Delete everything: first `aws rds modify-db-instance --db-instance-identifier <id> --no-deletion-protection --apply-immediately`, then `aws cloudformation delete-stack --stack-name sarathi`. **Retained on purpose:** the database final snapshot and the `DbSecret` / `AuditHmacSecret` secrets. Delete them only when you are certain you do not need the data or the ability to verify its audit chain: `aws rds delete-db-snapshot ...`, `aws secretsmanager delete-secret --secret-id <arn> [--force-delete-without-recovery]`. Also remove the SAM artifact bucket if you do not reuse it.
- Cost control: `AI_DAILY_CALL_LIMIT` caps speech/AI calls per business per day; set a monthly AWS Budget alarm; stop the EC2 instance and RDS when idle.

## Unverified assumptions in the template (confirm on first deploy)
RDS `EngineVersion: '16'` accepted · pinned Docker Compose download URL/version exists · `<aws.scheduler.scheduled-time>` input placeholder syntax · Lambda runtime `nodejs22.x` and `ReservedConcurrentExecutions` through SAM · `HttpPutResponseHopLimit: 2` is enough for containers to reach the instance role · Transcribe/Polly actions accept resource `*` only · Bedrock needs permissions on both the inference profile and destination model ARNs · the latest-AMI SSM parameter name for your architecture.
