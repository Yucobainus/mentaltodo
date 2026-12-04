export const appSchema = `
CREATE TABLE IF NOT EXISTS app_data (
  owner_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
`;
