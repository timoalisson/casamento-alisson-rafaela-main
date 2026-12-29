import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import QRCode from "qrcode";
import { login, logout, requireAdmin } from "./auth.js";
import { pool, prepareDatabase } from "./db.js";
import * as gifts from "./gifts.js";
import { buildPixCode } from "./pix.js";

const { RuleError } = gifts;
const UPLOADS = "/data/uploads";
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const MAX_CENTS = 5_000_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const app = express();
app.disable("x-powered-by");
// Na VPS a API fica atrás de um proxy reverso; a porta só escuta em 127.0.0.1.
app.set("trust proxy", 1);
app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy": [
      "default-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://images.unsplash.com",
      "frame-src https:",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'self'"
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  });
  next();
});

function limit(max, minutes) {
  const hits = new Map();
  setInterval(() => hits.clear(), minutes * 60_000).unref();
  return (req, res, next) => {
    const total = (hits.get(req.ip) ?? 0) + 1;
    hits.set(req.ip, total);
    if (total > max) return res.status(429).json({ error: "Muitas tentativas. Aguarde alguns minutos." });
    next();
  };
}

function text(value, label, max, required = true) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (required && !clean) throw new RuleError(`Preencha: ${label}.`, 400);
  if (clean.length > max) throw new RuleError(`${label}: use até ${max} caracteres.`, 400);
  return clean;
}

function cents(value, required = true) {
  if (value === undefined && !required) return undefined;
  if (!Number.isInteger(value) || value < 100 || value > MAX_CENTS) {
    throw new RuleError("Informe um valor entre R$ 1 e R$ 50.000.", 400);
  }
  return value;
}

function quotaCount(value, min, label) {
  if (value === undefined || value === null) return undefined;
  if (!Number.isInteger(value) || value < min || value > 500) {
    throw new RuleError(`${label}: informe um número entre ${min} e 500.`, 400);
  }
  return value;
}

app.param("giftId", (req, _res, next, value) => {
  next(/^\d{1,9}$/.test(value) ? undefined : new RuleError("Presente inválido.", 400));
});
app.param("reservationId", (req, _res, next, value) => {
  next(UUID.test(value) ? undefined : new RuleError("Reserva inválida.", 400));
});

async function withPix(reservation) {
  if (!["reserved", "expired"].includes(reservation.status)) return reservation;
  const pixCode = buildPixCode({
    key: process.env.PIX_KEY,
    holder: process.env.PIX_HOLDER,
    city: process.env.PIX_CITY,
    amountCents: reservation.amountCents,
    reference: reservation.id.replaceAll("-", "").slice(0, 20)
  });
  const qrSvg = await QRCode.toString(pixCode, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { ...reservation, pixCode, qrImage: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString("base64")}` };
}

const api = express.Router();
api.use(express.json({ limit: "20kb" }));
api.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

api.get("/health", async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
});
api.get("/site", (_req, res) => res.json({ pixKey: process.env.PIX_KEY }));
api.get("/gifts", async (_req, res) => res.json(await gifts.listGifts()));

api.post("/gifts/:giftId/reservations", limit(20, 60), async (req, res) => {
  const id = await gifts.reserve(Number(req.params.giftId), {
    guestName: text(req.body?.guestName, "Seu nome", 80),
    message: text(req.body?.message, "Recado", 500, false),
    amountCents: cents(req.body?.amountCents, false),
    quotas: quotaCount(req.body?.quotas, 1, "Cotas")
  });
  res.status(201).json(await withPix(await gifts.findReservation(id)));
});
api.get("/reservations/:reservationId", async (req, res) => {
  res.json(await withPix(await gifts.findReservation(req.params.reservationId)));
});
api.post("/reservations/:reservationId/paid", async (req, res) => {
  await gifts.claimPaid(req.params.reservationId, text(req.body?.payerName, "Nome de quem fez o Pix", 80));
  res.json(await gifts.findReservation(req.params.reservationId));
});
api.delete("/reservations/:reservationId", async (req, res) => {
  await gifts.cancel(req.params.reservationId);
  res.status(204).end();
});

api.post("/admin/login", limit(10, 15), async (req, res) => {
  const username = text(req.body?.username, "Usuário", 60).toLowerCase();
  const typed = typeof req.body?.password === "string" ? req.body.password.slice(0, 200) : "";
  if (!await login(req, res, username, typed)) throw new RuleError("Usuário ou senha incorretos.", 401);
  res.json({ ok: true });
});
api.post("/admin/logout", async (req, res) => {
  await logout(req, res);
  res.status(204).end();
});

const admin = express.Router();
admin.use(requireAdmin);
admin.get("/overview", async (_req, res) => {
  const [giftList, reservations] = await Promise.all([
    gifts.listGifts({ includeInactive: true }),
    gifts.listReservations()
  ]);
  res.json({ gifts: giftList, reservations });
});
admin.post("/reservations/:reservationId/confirm", async (req, res) => {
  await gifts.decide(req.params.reservationId, true);
  res.status(204).end();
});
admin.post("/reservations/:reservationId/reject", async (req, res) => {
  await gifts.decide(req.params.reservationId, false);
  res.status(204).end();
});

function readGift(body) {
  const open = body?.open === true;
  const priceCents = cents(body?.priceCents);
  const quotas = open ? null : quotaCount(body?.quotas, 2, "Quantidade de cotas") ?? null;
  if (quotas && priceCents / quotas < 100) throw new RuleError("Cada cota precisa ter pelo menos R$ 1.", 400);
  return {
    name: text(body?.name, "Nome", 80),
    description: text(body?.description, "Descrição", 300, false),
    priceCents,
    open,
    quotas,
    active: body?.active !== false
  };
}
admin.post("/gifts", async (req, res) => {
  res.status(201).json({ id: await gifts.saveGift(null, readGift(req.body)) });
});
admin.put("/gifts/:giftId", async (req, res) => {
  res.json({ id: await gifts.saveGift(Number(req.params.giftId), readGift(req.body)) });
});
admin.post("/gifts/:giftId/received", async (req, res) => {
  await gifts.recordReceived(Number(req.params.giftId), {
    guestName: text(req.body?.guestName, "Quem presenteou", 80),
    amountCents: cents(req.body?.amountCents, false),
    quotas: quotaCount(req.body?.quotas, 1, "Cotas")
  });
  res.status(204).end();
});

// Confere a assinatura do arquivo em vez de confiar no tipo informado.
function imageExtension(data) {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpg";
  if (data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "png";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}
admin.put("/gifts/:giftId/photo", express.raw({ type: "image/*", limit: "8mb" }), async (req, res) => {
  const extension = Buffer.isBuffer(req.body) ? imageExtension(req.body) : null;
  if (!extension) throw new RuleError("Envie uma foto JPG, PNG ou WebP.", 400);
  const fileName = `${randomUUID()}.${extension}`;
  await writeFile(join(UPLOADS, fileName), req.body);
  let previous;
  try {
    previous = await gifts.setPhoto(Number(req.params.giftId), fileName);
  } catch (error) {
    await unlink(join(UPLOADS, fileName));
    throw error;
  }
  if (previous) {
    await unlink(join(UPLOADS, previous)).catch(error => console.error("Foto antiga não removida:", error.message));
  }
  res.json({ photoUrl: `/fotos/${fileName}` });
});

api.use("/admin", admin);
api.use((_req, _res, next) => next(new RuleError("Endereço não encontrado.", 404)));

app.use("/api", api);
app.use("/fotos", express.static(UPLOADS, { immutable: true, maxAge: "365d", index: false }));
app.get("/painel", (_req, res) => res.sendFile(join(PUBLIC, "painel.html")));
app.use(express.static(PUBLIC));
app.use((_req, res) => res.status(404).send("Página não encontrada."));

app.use((error, _req, res, _next) => {
  const status = error.status ?? 500;
  if (status >= 500) console.error(error);
  const known = error instanceof RuleError;
  const message = known ? error.message
    : status === 413 ? "O arquivo é grande demais."
    : status < 500 ? "Não entendemos esse pedido."
    : "Algo deu errado. Tente de novo em instantes.";
  res.status(status).json({ error: message });
});

await prepareDatabase();
const server = app.listen(3000, () => console.log("Site no ar na porta 3000"));
process.on("SIGTERM", () => server.close(() => pool.end()));
