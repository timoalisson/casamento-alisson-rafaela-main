import { pool, transaction } from "./db.js";

export const RESERVATION_MINUTES = 30;
const ACTIVE = "('reserved','awaiting','confirmed')";

export class RuleError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

const notFound = () => new RuleError("Não encontramos esse item.", 404);

// Toda mudança de estado trava primeiro o presente, para as reservas dele ocorrerem uma por vez.
async function lockGift(client, giftId) {
  const { rows } = await client.query("SELECT * FROM gifts WHERE id = $1 FOR UPDATE", [giftId]);
  if (!rows[0]) throw notFound();
  await client.query(
    "UPDATE reservations SET status = 'expired' WHERE gift_id = $1 AND status = 'reserved' AND expires_at <= now()",
    [giftId]
  );
  return rows[0];
}

async function lockReservation(client, reservationId) {
  const found = await client.query("SELECT gift_id FROM reservations WHERE id = $1", [reservationId]);
  if (!found.rows[0]) throw notFound();
  const gift = await lockGift(client, found.rows[0].gift_id);
  const { rows } = await client.query("SELECT * FROM reservations WHERE id = $1", [reservationId]);
  return { gift, reservation: rows[0] };
}

const quotaCents = gift => Math.ceil(gift.price_cents / (gift.quotas ?? 1));
const isExclusive = gift => !gift.open && !gift.quotas;

// Quantas partes ainda podem ser escolhidas: 1 para presente inteiro, N para cotas.
async function freeUnits(client, gift, exceptId = null) {
  if (gift.open) return Infinity;
  const { rows } = await client.query(
    `SELECT coalesce(sum(quotas), 0)::int AS used FROM reservations
     WHERE gift_id = $1 AND NOT late AND status IN ${ACTIVE} AND id IS DISTINCT FROM $2`,
    [gift.id, exceptId]
  );
  return (gift.quotas ?? 1) - rows[0].used;
}

function amountFor(gift, quotas, amountCents) {
  if (gift.open) return amountCents ?? gift.price_cents;
  return gift.quotas ? quotas * quotaCents(gift) : gift.price_cents;
}

export async function listGifts({ includeInactive = false } = {}) {
  const { rows } = await pool.query(
    `SELECT g.*, u.taken, CASE
       WHEN g.open OR u.taken < coalesce(g.quotas, 1) THEN 'available'
       WHEN u.confirmed >= coalesce(g.quotas, 1) THEN 'gifted'
       WHEN u.reserved > 0 THEN 'reserved'
       ELSE 'awaiting' END AS state
     FROM gifts g
     CROSS JOIN LATERAL (
       SELECT coalesce(sum(r.quotas), 0)::int AS taken,
         coalesce(sum(r.quotas) FILTER (WHERE r.status = 'confirmed'), 0)::int AS confirmed,
         coalesce(sum(r.quotas) FILTER (WHERE r.status = 'reserved'), 0)::int AS reserved
       FROM reservations r
       WHERE r.gift_id = g.id AND NOT r.late AND r.status IN ${ACTIVE}
         AND (r.status <> 'reserved' OR r.expires_at > now())
     ) u
     WHERE g.active OR $1
     ORDER BY g.id`,
    [includeInactive]
  );
  return rows.map(gift => ({
    id: gift.id,
    name: gift.name,
    description: gift.description,
    priceCents: gift.price_cents,
    open: gift.open,
    quotas: gift.quotas,
    quotaCents: gift.quotas ? quotaCents(gift) : null,
    quotasTaken: gift.quotas ? gift.taken : null,
    photoUrl: gift.photo ? `/fotos/${gift.photo}` : null,
    state: gift.state,
    ...(includeInactive && { active: gift.active })
  }));
}

export const reserve = (giftId, { guestName, message, amountCents, quotas = 1 }) => transaction(async client => {
  const gift = await lockGift(client, giftId);
  if (!gift.active) throw new RuleError("Este presente não está mais disponível.");
  const units = gift.quotas ? quotas : 1;
  const free = await freeUnits(client, gift);
  if (units > free) {
    throw new RuleError(gift.quotas && free > 0
      ? `Restam só ${free} ${free === 1 ? "cota" : "cotas"} deste presente.`
      : "Outra pessoa acabou de escolher este presente.");
  }
  const { rows } = await client.query(
    `INSERT INTO reservations (gift_id, guest_name, message, amount_cents, quotas, status, exclusive, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'reserved', $6, now() + make_interval(mins => $7)) RETURNING id`,
    [giftId, guestName, message, amountFor(gift, units, amountCents), units, isExclusive(gift), RESERVATION_MINUTES]
  );
  return rows[0].id;
});

export async function findReservation(id) {
  const { rows } = await pool.query(
    `SELECT r.*, g.name AS gift_name, g.quotas AS gift_quotas FROM reservations r JOIN gifts g ON g.id = r.gift_id WHERE r.id = $1`,
    [id]
  );
  if (!rows[0]) throw notFound();
  const row = rows[0];
  const expired = row.status === "reserved" && row.expires_at <= new Date();
  return {
    id: row.id,
    giftId: row.gift_id,
    giftName: row.gift_name,
    guestName: row.guest_name,
    amountCents: row.amount_cents,
    quotas: row.gift_quotas ? row.quotas : null,
    status: expired ? "expired" : row.status,
    expiresAt: row.expires_at
  };
}

export const claimPaid = (id, payerName) => transaction(async client => {
  const { gift, reservation } = await lockReservation(client, id);
  if (["awaiting", "confirmed"].includes(reservation.status)) return;
  if (!["reserved", "expired"].includes(reservation.status)) {
    throw new RuleError("Esta reserva foi encerrada. Fale com os noivos pelo WhatsApp.");
  }
  // Quem pagou depois do prazo não some: o aviso chega aos noivos mesmo com o presente já escolhido.
  const late = reservation.quotas > await freeUnits(client, gift, id);
  await client.query(
    `UPDATE reservations SET status = 'awaiting', payer_name = $2, claimed_at = now(),
       late = $3, exclusive = exclusive AND NOT $3 WHERE id = $1`,
    [id, payerName, late]
  );
});

export const cancel = id => transaction(async client => {
  const { reservation } = await lockReservation(client, id);
  if (reservation.status !== "reserved") return;
  await client.query("UPDATE reservations SET status = 'cancelled' WHERE id = $1", [id]);
});

export const decide = (id, confirmed) => transaction(async client => {
  const { reservation } = await lockReservation(client, id);
  const allowed = confirmed ? ["reserved", "awaiting"] : ["awaiting", "confirmed"];
  if (!allowed.includes(reservation.status)) {
    throw new RuleError("Esta reserva já mudou de situação. Atualize a página.");
  }
  await client.query(
    "UPDATE reservations SET status = $2, decided_at = now() WHERE id = $1",
    [id, confirmed ? "confirmed" : "rejected"]
  );
});

// Para quem pagou sem avisar no site ou entregou o presente em mãos.
export const recordReceived = (giftId, { guestName, amountCents, quotas = 1 }) => transaction(async client => {
  const gift = await lockGift(client, giftId);
  const units = gift.quotas ? quotas : 1;
  if (units > await freeUnits(client, gift)) {
    throw new RuleError(gift.quotas
      ? "Não há tantas cotas livres neste presente."
      : "Este presente já tem uma reserva. Confirme ou recuse a reserva dele.");
  }
  await client.query(
    `INSERT INTO reservations (gift_id, guest_name, amount_cents, quotas, status, exclusive, decided_at)
     VALUES ($1, $2, $3, $4, 'confirmed', $5, now())`,
    [giftId, guestName, gift.quotas ? units * quotaCents(gift) : amountCents ?? gift.price_cents, units, isExclusive(gift)]
  );
});

export async function listReservations() {
  const { rows } = await pool.query(
    `SELECT r.*, g.name AS gift_name, g.photo, g.quotas AS gift_quotas FROM reservations r JOIN gifts g ON g.id = r.gift_id
     WHERE r.status IN ('awaiting','confirmed') OR (r.status = 'reserved' AND r.expires_at > now())
     ORDER BY coalesce(r.claimed_at, r.created_at)`
  );
  return rows.map(row => ({
    id: row.id,
    giftName: row.gift_name,
    photoUrl: row.photo ? `/fotos/${row.photo}` : null,
    guestName: row.guest_name,
    payerName: row.payer_name,
    message: row.message,
    amountCents: row.amount_cents,
    quotas: row.gift_quotas ? row.quotas : null,
    status: row.status,
    late: row.late,
    createdAt: row.created_at,
    claimedAt: row.claimed_at,
    decidedAt: row.decided_at
  }));
}

export async function saveGift(id, { name, description, priceCents, open, quotas, active }) {
  const values = [name, description, priceCents, open, quotas, active];
  if (!id) {
    const { rows } = await pool.query(
      "INSERT INTO gifts (name, description, price_cents, open, quotas, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      values
    );
    return rows[0].id;
  }
  return transaction(async client => {
    const gift = await lockGift(client, id);
    const divisionChanged = gift.open !== open || gift.quotas !== quotas
      || (quotas && gift.price_cents !== priceCents);
    if (divisionChanged) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM reservations WHERE gift_id = $1 AND status IN ${ACTIVE}`, [id]
      );
      if (rowCount) throw new RuleError("Este presente já tem reservas; não dá para mudar a divisão dele.");
    }
    await client.query(
      "UPDATE gifts SET name=$1, description=$2, price_cents=$3, open=$4, quotas=$5, active=$6 WHERE id=$7",
      [...values, id]
    );
    return id;
  });
}

export async function setPhoto(id, fileName) {
  return transaction(async client => {
    const gift = await lockGift(client, id);
    await client.query("UPDATE gifts SET photo = $2 WHERE id = $1", [id, fileName]);
    return gift.photo;
  });
}
