-- The manager's WhatsApp number, so players can tap "Ask for my code" on the
-- rating page and message the manager directly. Public on purpose: the
-- button needs it, and it's the same number the players' WhatsApp group shows.
ALTER TABLE public.leagues
  ADD COLUMN IF NOT EXISTS manager_whatsapp TEXT
    CHECK (manager_whatsapp IS NULL OR char_length(manager_whatsapp) <= 30);
