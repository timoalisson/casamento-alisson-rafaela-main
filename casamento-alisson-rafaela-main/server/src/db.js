import { readFileSync } from "node:fs";
import pg from "pg";
import { seedGifts } from "./seed.js";

export const pool = new pg.Pool({
  host: process.env.DB_HOST,
  user: "casamento",
  database: "casamento",
  password: readFileSync(process.env.DB_PASSWORD_FILE, "utf8").trim()
});
pool.on("error", error => console.error("Conexão ociosa com o banco falhou:", error.message));

export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function prepareDatabase() {
  await pool.query(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const { rows } = await pool.query("SELECT count(*)::int AS total FROM gifts");
  if (rows[0].total > 0) return;
  for (const gift of seedGifts) {
    await pool.query(
      "INSERT INTO gifts (name, description, price_cents, open) VALUES ($1, $2, $3, $4)",
      [gift.name, gift.description, gift.price * 100, Boolean(gift.open)]
    );
  }
}
