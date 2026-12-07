-- Local test data. Not a migration. Safe to run more than once.
-- npx wrangler d1 execute ocean-outrigger --local --file=seed.sql

INSERT OR IGNORE INTO forums (id, slug, name, description, type, race_date, archived, sort_order) VALUES
  (1, 'general-discussion', 'General discussion', 'Chat about paddling, training, kit and anything else outrigger related.', 'general', NULL, 0, 10),
  (2, 'boat-hire-and-seats', 'Boat hire and seats', 'Find a seat in a crew, or offer and look for boats to hire.', 'hire', NULL, 0, 20),
  (3, 'hayling-island-ocean-race', 'Hayling Island Ocean Race', 'Crews, logistics and questions for the Hayling Island Ocean Race.', 'race', '2027-06-12', 0, 30);

-- Placeholder admin. Replace with your real email once you have signed up (see FORUM.md).
INSERT OR IGNORE INTO users (id, email, display_name, club, role, status) VALUES
  (1, 'admin@example.com', 'Forum admin', NULL, 'admin', 'approved');

INSERT OR IGNORE INTO threads (id, forum_id, user_id, title, status, pinned) VALUES
  (1, 1, 1, 'Welcome to the Ocean Outrigger forum', 'visible', 1);

INSERT OR IGNORE INTO posts (id, thread_id, user_id, body, status) VALUES
  (1, 1, 1, 'Welcome, and thanks for joining.

This is the place to chat about outrigger paddling, find crews and seats, and plan for races. Please be kind and keep things on topic.

New members'' first posts are checked before they appear, so there may be a short wait.', 'visible');
