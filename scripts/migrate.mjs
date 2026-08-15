import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPostgres } from "../src/adapters/postgres.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(__dirname, "../netlify/database/migrations");

const sql = createPostgres();
if (!sql) {
  console.log("DATABASE_URL is not set. Skipping Postgres migration (in-memory store is used).");
  process.exit(0);
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
for (const file of files) {
  const text = fs.readFileSync(path.join(dir, file), "utf8");
  console.log(`Applying ${file}`);
  await sql.unsafe(text);
}
await sql.end();
console.log("Migrations complete.");
