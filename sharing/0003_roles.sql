ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('editor','viewer'));
--> statement-breakpoint
ALTER TABLE invites ADD COLUMN role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('editor','viewer'));
