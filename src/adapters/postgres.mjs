import postgres from "postgres";

export function createPostgres(url = process.env.DATABASE_URL) {
  if (!url) return null;
  return postgres(url, { max: 4, idle_timeout: 20 });
}
