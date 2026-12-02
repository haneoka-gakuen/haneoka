CREATE TRIGGER IF NOT EXISTS auth_invalidate_reset_links_after_email_change
AFTER UPDATE OF email ON "user"
WHEN OLD.email <> NEW.email
BEGIN
  DELETE FROM verification
  WHERE value = NEW.id AND identifier LIKE 'reset-password:%';
END;
