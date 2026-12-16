CREATE TABLE IF NOT EXISTS releases (
  release TEXT PRIMARY KEY,
  manifest TEXT NOT NULL,
  digest TEXT NOT NULL,
  envelope TEXT
);
