INSERT INTO rooms (name, capacity) VALUES
  ('Study Room 1', 4),
  ('Study Room 2', 4),
  ('Discussion Room', 10),
  ('Seminar Hall', 60)
ON CONFLICT (name) DO NOTHING;
