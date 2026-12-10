ALTER TABLE banks ADD COLUMN paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1));
ALTER TABLE devices ADD COLUMN expires INTEGER NOT NULL DEFAULT 0;
CREATE INDEX devices_by_expiry ON devices(expires);
