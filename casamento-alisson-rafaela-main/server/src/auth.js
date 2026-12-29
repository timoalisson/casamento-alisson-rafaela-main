import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool } from "./db.js";

const derive = promisify(scrypt);
const SESSION_DAYS = 30;
const COOKIE = "session";
const digest = value => createHash("sha256").update(value).digest("hex");

export async function hashPassword(plainText) {
  const salt = randomBytes(16);
  const key = await derive(plainText, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

async function matches(plainText, stored) {
  const [salt, key] = stored.split(":");
  const expected = Buffer.from(key, "hex");
  const actual = await derive(plainText, Buffer.from(salt, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

const dummyHash = await hashPassword(randomBytes(16).toString("hex"));

export async function login(req, res, username, plainText) {
  const { rows } = await pool.query("SELECT password_hash FROM admins WHERE username = $1", [username]);
  // Compara mesmo sem usuário para não revelar, pelo tempo de resposta, quais existem.
  const valid = await matches(plainText, rows[0]?.password_hash ?? dummyHash);
  if (!rows[0] || !valid) return false;
  const sessionId = randomBytes(32).toString("hex");
  await pool.query("DELETE FROM sessions WHERE expires_at < now()");
  await pool.query(
    "INSERT INTO sessions (token_hash, username, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
    [digest(sessionId), username, SESSION_DAYS]
  );
  res.cookie(COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "strict",
    secure: req.secure,
    path: "/",
    maxAge: SESSION_DAYS * 86400000
  });
  return true;
}

const readSession = req => /(?:^|;\s*)session=([0-9a-f]{64})/.exec(req.headers.cookie ?? "")?.[1];

export async function logout(req, res) {
  const sessionId = readSession(req);
  if (sessionId) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [digest(sessionId)]);
  res.clearCookie(COOKIE, { path: "/" });
}

export async function requireAdmin(req, res, next) {
  const sessionId = readSession(req);
  if (sessionId) {
    const { rowCount } = await pool.query(
      "SELECT 1 FROM sessions WHERE token_hash = $1 AND expires_at > now()",
      [digest(sessionId)]
    );
    if (rowCount) return next();
  }
  res.status(401).json({ error: "Entre com seu usuário e senha." });
}
