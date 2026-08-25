-- Adds a kiosk PIN to each school so a tablet can be set up as a
-- self-service check-in station without a staff login.

ALTER TABLE schools ADD COLUMN IF NOT EXISTS kiosk_pin VARCHAR(6);
