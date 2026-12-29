// Uso: docker compose exec app node src/create-admin.js
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { hashPassword } from "./auth.js";
import { pool, prepareDatabase } from "./db.js";

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  }
});
const input = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
const lines = input[Symbol.asyncIterator]();

async function ask(question, hide = false) {
  process.stdout.write(question);
  hidden = hide;
  const { value = "" } = await lines.next();
  hidden = false;
  if (hide) process.stdout.write("\n");
  return value;
}

const username = (await ask("Usuário: ")).trim().toLowerCase();
const typed = await ask("Senha (mínimo 10 caracteres, não aparece na tela): ", true);
input.close();

if (!username || typed.length < 10) {
  console.error("Informe um usuário e uma senha com pelo menos 10 caracteres.");
  process.exitCode = 1;
} else {
  await prepareDatabase();
  await pool.query(
    `INSERT INTO admins (username, password_hash) VALUES ($1, $2)
     ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash`,
    [username, await hashPassword(typed)]
  );
  await pool.query("DELETE FROM sessions WHERE username = $1", [username]);
  console.log(`Acesso de "${username}" salvo.`);
}
await pool.end();
