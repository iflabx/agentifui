SET search_path = public;

ALTER TABLE service_instances
  ADD COLUMN personal_quota_limit INTEGER CHECK (personal_quota_limit >= 0);

CREATE TABLE agent_personal_quota_overrides (
  service_instance_id UUID NOT NULL REFERENCES service_instances(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  quota_limit INTEGER CHECK (quota_limit >= 0),
  PRIMARY KEY (service_instance_id, user_id)
);

CREATE TABLE agent_personal_quota_activation (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  started_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE agent_personal_quota_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_personal_quota_overrides FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_personal_quota_overrides_system
  ON agent_personal_quota_overrides
  USING (app_rls_system_actor()) WITH CHECK (app_rls_system_actor());

ALTER TABLE agent_personal_quota_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_personal_quota_activation FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_personal_quota_activation_system
  ON agent_personal_quota_activation FOR SELECT
  USING (app_rls_system_actor());

ALTER TABLE agent_submissions
  ADD COLUMN personal_quota_state TEXT CHECK (personal_quota_state IN ('reserved','counted','released')),
  ADD COLUMN personal_quota_source TEXT CHECK (personal_quota_source IN ('default','override')),
  ADD COLUMN personal_quota_limit_at_admission INTEGER CHECK (personal_quota_limit_at_admission >= 0),
  ADD CHECK ((personal_quota_state IS NULL) = (personal_quota_source IS NULL));

CREATE INDEX agent_submissions_personal_quota_usage
  ON agent_submissions (user_id, service_instance_id, personal_quota_state)
  WHERE personal_quota_state IN ('reserved', 'counted');

CREATE FUNCTION protect_personal_quota_transitions() RETURNS trigger LANGUAGE plpgsql
  SET search_path = public, pg_temp
  SET app.rls_system_actor = 'true'
AS $$
BEGIN
  IF (NEW.state = 'admitted' AND OLD.state = 'registered'
        AND NEW.personal_quota_state IS DISTINCT FROM 'reserved'
        AND EXISTS (SELECT 1 FROM agent_personal_quota_activation WHERE started_at <= NEW.created_at))
    OR (OLD.personal_quota_state = 'reserved'
        AND ((NEW.state IN ('accepted','finished') AND NEW.personal_quota_state IS DISTINCT FROM 'counted')
          OR (NEW.state = 'rejected' AND NEW.personal_quota_state IS DISTINCT FROM 'released')))
  THEN
    RAISE EXCEPTION 'PERSONAL_QUOTA_WRITER_INCOMPATIBLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_submissions_protect_personal_quota
  BEFORE UPDATE OF state ON agent_submissions
  FOR EACH ROW EXECUTE FUNCTION protect_personal_quota_transitions();
