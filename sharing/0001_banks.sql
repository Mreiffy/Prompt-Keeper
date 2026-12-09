CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pair_hash TEXT UNIQUE,
  pair_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE devices (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE friends (
  a TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  b TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (a, b),
  CHECK (a < b)
);
CREATE INDEX friends_by_b ON friends(b);
CREATE TABLE banks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner TEXT NOT NULL REFERENCES profiles(id)
);
CREATE TABLE members (
  bank TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (bank, user_id)
);
CREATE INDEX banks_for_user ON members(user_id);
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  secret TEXT UNIQUE,
  issuer TEXT NOT NULL REFERENCES profiles(id),
  target TEXT REFERENCES profiles(id),
  bank TEXT REFERENCES banks(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  CHECK ((secret IS NULL) <> (target IS NULL))
);
CREATE UNIQUE INDEX open_bank_invite ON invites(bank, target) WHERE target IS NOT NULL;
CREATE INDEX invites_for_target ON invites(target);
CREATE INDEX invites_by_issuer ON invites(issuer);
CREATE TABLE prompts (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('prompt','command')),
  revision INTEGER NOT NULL DEFAULT 1,
  edited_by TEXT NOT NULL REFERENCES profiles(id),
  updated INTEGER NOT NULL
);
CREATE INDEX prompts_by_bank ON prompts(bank, updated);
