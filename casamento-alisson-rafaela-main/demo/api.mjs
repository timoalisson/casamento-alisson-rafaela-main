// Regras da demonstração, com dados de exemplo em memória. Rodam no Node e no navegador.
import { buildPixCode } from "../server/src/pix.js";
import { demoGifts } from "./gifts.mjs";

const PIX_KEY = "7b615f02-f23c-47f0-9fa6-64ed099ee3c1";
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
export const gifts = demoGifts.map((g, i) => ({ id: i + 1, name: g.name, description: g.description, priceCents: g.price * 100, open: Boolean(g.open), quotas: g.quotas ?? null, active: true, photo: g.photo }));
const quotaCents = g => Math.ceil(g.priceCents / g.quotas);
const make = (giftId, guestName, status, minutes, extra = {}) => ({
  id: crypto.randomUUID(), giftId, guestName, payerName: guestName, message: "", amountCents: gifts[giftId - 1].priceCents, status,
  quotas: gifts[giftId - 1].quotas ? 1 : null, late: false, createdAt: ago(minutes + 5), claimedAt: ago(minutes), decidedAt: null, expiresAt: ago(minutes - 25), ...extra
});
export const reservations = [
  make(2, "Convidada Exemplo 1", "awaiting", 4400, { message: "Que Deus abençoe essa união. Muitas felicidades!", payerName: "Marido da Convidada 1" }),
  make(4, "Convidado Exemplo 2", "awaiting", 95, { amountCents: 40000, message: "Aproveitem muito a viagem!" }),
  make(7, "Convidada Exemplo 3", "confirmed", 9000, { message: "Para muitos cafés juntos." }),
  make(13, "Família Exemplo 4", "confirmed", 7000, { quotas: 10, amountCents: 100000, message: "Que nunca falte nada nessa casa." }),
  make(13, "Convidado Exemplo 5", "awaiting", 40, { quotas: 2, amountCents: 20000 }),
  make(9, "Convidada Exemplo 6", "confirmed", 3000, { quotas: 4, amountCents: 40000 })
];
const isActive = r => ["awaiting", "confirmed"].includes(r.status) || (r.status === "reserved" && new Date(r.expiresAt) > new Date());
const view = g => {
  const mine = reservations.filter(x => x.giftId === g.id && isActive(x));
  const sum = list => list.reduce((total, x) => total + (x.quotas ?? 1), 0);
  const capacity = g.quotas ?? 1;
  const state = g.open || sum(mine) < capacity ? "available"
    : sum(mine.filter(x => x.status === "confirmed")) >= capacity ? "gifted"
    : mine.some(x => x.status === "reserved") ? "reserved" : "awaiting";
  const { photo, ...rest } = g;
  return { ...rest, photoUrl: photo, state, quotaCents: g.quotas ? quotaCents(g) : null, quotasTaken: g.quotas ? sum(mine) : null };
};
const withGift = r => ({ ...r, giftName: gifts[r.giftId - 1].name, photoUrl: gifts[r.giftId - 1].photo });
const withPix = r => ({ ...withGift(r), qrImage: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 190 190"><rect width="190" height="190" fill="#e6e1d5"/><text x="95" y="90" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#5f6750">QR Code</text><text x="95" y="112" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#5f6750">aparece aqui</text></svg>'), pixCode: buildPixCode({ key: PIX_KEY, holder: "ALISSON T O DELPORTO", city: "TERRA BOA", amountCents: r.amountCents, reference: r.id.replaceAll("-", "").slice(0, 20) }) });

// savePhoto guarda a foto enviada e devolve o endereço dela.
export async function handle({ method, path, body }, savePhoto) {
  const send = (status, data) => ({ status, data });
  const [, , a, b, c, d] = path.split("/");
  if (a === "site") return send(200, { pixKey: PIX_KEY });
  if (a === "gifts" && !b) return send(200, gifts.filter(g => g.active).map(view));
  if (a === "gifts") {
    const g = gifts[b - 1];
    if (!g.open && view(g).state !== "available") return send(409, { error: "Outra pessoa acabou de escolher este presente." });
    const quotas = g.quotas ? body.quotas ?? 1 : null;
    const free = g.quotas - view(g).quotasTaken;
    if (quotas > free) return send(409, { error: `Restam só ${free} ${free === 1 ? "cota" : "cotas"} deste presente.` });
    const r = make(g.id, body.guestName, "reserved", 0, { quotas, message: body.message ?? "", amountCents: g.open ? body.amountCents ?? g.priceCents : quotas ? quotas * quotaCents(g) : g.priceCents, claimedAt: null, payerName: null, expiresAt: ago(-30) });
    reservations.push(r); return send(201, withPix(r));
  }
  if (a === "reservations") {
    const r = reservations.find(x => x.id === b);
    if (!r) return send(404, { error: "Não encontramos esse item." });
    if (c === "paid") Object.assign(r, { status: "awaiting", payerName: body.payerName, claimedAt: ago(0) });
    if (method === "DELETE") { r.status = "cancelled"; return send(204); }
    return send(200, withPix(r));
  }
  if (b === "overview") return send(200, { gifts: gifts.map(view), reservations: reservations.filter(isActive).map(withGift) });
  if (b === "login") return send(200, { ok: true });
  if (b === "logout") return send(204);
  if (b === "reservations") { reservations.find(x => x.id === c).status = d === "confirm" ? "confirmed" : "rejected"; return send(204); }
  if (b === "gifts") {
    if (d === "photo") { const url = await savePhoto(body); gifts[c - 1].photo = url; return send(200, { photoUrl: url }); }
    if (d === "received") { reservations.push(make(Number(c), body.guestName, "confirmed", 0, gifts[c - 1].quotas ? { quotas: body.quotas, amountCents: body.quotas * quotaCents(gifts[c - 1]) } : { amountCents: body.amountCents })); return send(204); }
    const { name, description, priceCents, open, active } = body;
    const quotas = body.quotas ?? null;
    const old = c && gifts[c - 1];
    if (old && (old.open !== open || old.quotas !== quotas || (quotas && old.priceCents !== priceCents)) && reservations.some(r => r.giftId === old.id && isActive(r))) {
      return send(409, { error: "Este presente já tem reservas; não dá para mudar a divisão dele." });
    }
    const id = c ? Number(c) : gifts.push({ id: gifts.length + 1, photo: null });
    Object.assign(gifts[id - 1], { name, description, priceCents, open, quotas, active });
    return send(200, { id });
  }
  return send(404, { error: "Endereço não encontrado." });
}
