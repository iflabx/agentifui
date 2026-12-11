SET search_path = public;

ALTER TABLE agent_submissions
  ADD COLUMN first_accepted_at TIMESTAMPTZ,
  ADD COLUMN quota_permission_id_at_admission UUID,
  ADD COLUMN quota_group_id_at_admission UUID,
  ADD COLUMN quota_limit_at_admission INTEGER;

CREATE INDEX agent_submissions_quota_permission_history
  ON agent_submissions (quota_permission_id)
  WHERE quota_permission_id IS NOT NULL;

CREATE FUNCTION retain_used_group_app_permission() RETURNS trigger LANGUAGE plpgsql
  SET search_path = public, pg_temp
  SET app.rls_system_actor = 'true'
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM groups WHERE id = OLD.group_id)
    AND EXISTS (SELECT 1 FROM service_instances WHERE id = OLD.service_instance_id)
    AND EXISTS (SELECT 1 FROM agent_submissions WHERE quota_permission_id = OLD.id)
  THEN
    UPDATE group_app_permissions SET is_enabled = FALSE
      WHERE id = OLD.id AND is_enabled = TRUE;
    RETURN NULL;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER zz_group_app_permissions_retain_history
  BEFORE DELETE ON group_app_permissions
  FOR EACH ROW EXECUTE FUNCTION retain_used_group_app_permission();
