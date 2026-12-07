-- Initial forum schema. Timestamps are Unix epoch seconds (INTEGER).

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  -- Stored lowercase. Set to NULL when an account is deleted.
  email TEXT UNIQUE,
  -- NULL until the member completes account setup, and after deletion
  display_name TEXT,
  club TEXT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'banned')),
  email_frequency TEXT NOT NULL DEFAULT 'instant' CHECK (email_frequency IN ('instant', 'daily', 'off')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER,
  deleted_at INTEGER
);

-- Display names are unique regardless of case
CREATE UNIQUE INDEX users_display_name_nocase ON users (display_name COLLATE NOCASE);
CREATE INDEX users_status ON users (status);

CREATE TABLE login_tokens (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  -- SHA-256 hex digest of the raw token. The raw token is never stored.
  token_hash TEXT NOT NULL UNIQUE,
  -- Where to send the member after signing in
  redirect_to TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Used for rate limiting login emails
CREATE INDEX login_tokens_email_created ON login_tokens (email, created_at);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- SHA-256 hex digest of the session cookie value
  session_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE forums (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'general' CHECK (type IN ('general', 'race', 'hire')),
  -- ISO date (YYYY-MM-DD) for race forums
  race_date TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE threads (
  id INTEGER PRIMARY KEY,
  forum_id INTEGER NOT NULL REFERENCES forums (id),
  user_id INTEGER NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'pending', 'hidden')),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_post_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX threads_forum_pinned_last_post ON threads (forum_id, pinned, last_post_at);
CREATE INDEX threads_user ON threads (user_id);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES threads (id),
  user_id INTEGER NOT NULL REFERENCES users (id),
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'pending', 'hidden')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  edited_at INTEGER
);

CREATE INDEX posts_thread_created ON posts (thread_id, created_at);
-- Used for post rate limiting and the approval queue
CREATE INDEX posts_user_created ON posts (user_id, created_at);
CREATE INDEX posts_status ON posts (status);

CREATE TABLE forum_follows (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  forum_id INTEGER NOT NULL REFERENCES forums (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, forum_id)
);

CREATE INDEX forum_follows_forum ON forum_follows (forum_id);

CREATE TABLE thread_follows (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, thread_id)
);

CREATE INDEX thread_follows_thread ON thread_follows (thread_id);

CREATE TABLE notification_queue (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  sent_at INTEGER
);

CREATE INDEX notification_queue_unsent ON notification_queue (sent_at, user_id);
