-- ---------------------------------------------------------------------------
-- Soft deactivation for user accounts.
--
-- Admin and PNC Admin need a way to take a user off the platform without
-- destroying their travel history. A hard delete would cascade from
-- auth.users and orphan every travel_request, advance and SLA row that
-- references the person, so accounts are deactivated instead.
--
-- An inactive user keeps all their records, cannot sign in, and stops
-- appearing in manager / approver pickers.
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deactivated_by TEXT;

CREATE INDEX IF NOT EXISTS idx_profiles_is_active ON public.profiles(is_active);

-- ---------------------------------------------------------------------------
-- Guard: who may flip is_active, and on whom.
--
-- Enforced in the database as well as the UI, so a crafted request cannot
-- deactivate an account the caller is not allowed to touch.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_deactivation()
RETURNS TRIGGER AS $guard_profile_deactivation$
DECLARE
  caller_role TEXT;
BEGIN
  -- Nothing to police unless is_active actually changed.
  IF NEW.is_active IS NOT DISTINCT FROM OLD.is_active THEN
    RETURN NEW;
  END IF;

  caller_role := COALESCE(public.get_user_role(), '');

  IF caller_role NOT IN ('Admin', 'PNC Admin') THEN
    RAISE EXCEPTION 'Only Admin or PNC Admin can activate or deactivate an account';
  END IF;

  -- No self-deactivation: it would lock the caller out of their own console.
  IF auth.uid() = OLD.id THEN
    RAISE EXCEPTION 'You cannot deactivate your own account';
  END IF;

  -- The protected super-admin account always stays reachable.
  IF LOWER(COALESCE(OLD.email, '')) = 'nitin@navgurukul.org' THEN
    RAISE EXCEPTION 'The protected admin account cannot be deactivated';
  END IF;

  -- PNC Admin may not deactivate an Admin or Finance account.
  IF caller_role = 'PNC Admin' AND COALESCE(OLD.role, '') IN ('Admin', 'Finance') THEN
    RAISE EXCEPTION 'PNC Admin cannot deactivate % accounts', OLD.role;
  END IF;

  IF NEW.is_active = FALSE THEN
    NEW.deactivated_at := NOW();
    NEW.deactivated_by := (SELECT email FROM public.profiles WHERE id = auth.uid());
  ELSE
    NEW.deactivated_at := NULL;
    NEW.deactivated_by := NULL;
  END IF;

  RETURN NEW;
END;
$guard_profile_deactivation$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_guard_profile_deactivation ON public.profiles;
CREATE TRIGGER trg_guard_profile_deactivation
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_deactivation();
