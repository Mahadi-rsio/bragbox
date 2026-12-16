CREATE TABLE IF NOT EXISTS marketplace_install (
  release TEXT PRIMARY KEY,
  manifest TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS marketplace_chunk (
  release TEXT NOT NULL REFERENCES marketplace_install(release) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (release, position)
);
