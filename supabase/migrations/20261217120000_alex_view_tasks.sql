-- Tasks added for the Alex view on the launch board:
-- job backfill, career tools setup, and gating member features.
-- Admin accounts, pricing page, and job categories already exist
-- (smartway_admins, update_pricing, job_categories).

INSERT INTO app_implementation_center_v1.launch_task_templates
  (task_key, phase_key, group_key, title, description, party, default_status, sort_order)
VALUES
  ('backfill_jobs', 'prelaunch', 'data', 'Job backfill', 'Confirm and add jobs from titles provided by client.', 'webscribble', 'not_started', 55),
  ('setup_career_tools', 'prelaunch', 'site', 'Career tools setup', 'Set up career center tools as desired by client.', 'webscribble', 'not_started', 225),
  ('gate_member_features', 'prelaunch', 'site', 'Gate member features', 'Determine and set which tools should be gatekept to paying members.', 'webscribble', 'not_started', 227)
ON CONFLICT (task_key) DO UPDATE SET
  phase_key = EXCLUDED.phase_key,
  group_key = EXCLUDED.group_key,
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  party = EXCLUDED.party,
  default_status = EXCLUDED.default_status,
  sort_order = EXCLUDED.sort_order;

INSERT INTO app_implementation_center_v1.implementation_tasks
  (user_id, implementation_id, task_key, status, phase_key, group_key, title, description, party, sort_order)
SELECT
  i.user_id, i.id, t.task_key, t.default_status,
  t.phase_key, t.group_key, t.title, t.description, t.party, t.sort_order
FROM app_implementation_center_v1.implementations i
CROSS JOIN app_implementation_center_v1.launch_task_templates t
WHERE t.task_key IN ('backfill_jobs', 'setup_career_tools', 'gate_member_features')
ON CONFLICT (implementation_id, task_key) DO NOTHING;

-- Carry progress from the older "Enable Job Backfill" step onto the new task.
UPDATE app_implementation_center_v1.implementation_tasks dest
SET status = app_implementation_center_v1.map_legacy_task_status(src.status)
FROM app_implementation_center_v1.implementation_tasks src
WHERE dest.implementation_id = src.implementation_id
  AND dest.task_key = 'backfill_jobs'
  AND dest.status = 'not_started'
  AND src.task_key = 'job_backfill'
  AND src.status IN ('done', 'not_needed', 'blocked');
