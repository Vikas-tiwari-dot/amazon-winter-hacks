-- Drops ONLY the three tables added by 20261209120000_notifications_agent_jobs (and the data in them: notifications,
-- job history, AI usage log). Existing business data is untouched. Take a backup first.
DROP TABLE IF EXISTS "AgentInteraction";
DROP TABLE IF EXISTS "JobRun";
DROP TABLE IF EXISTS "Notification";
