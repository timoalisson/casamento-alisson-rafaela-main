const field = (id, value) => id + String(value.length).padStart(2, "0") + value;

const plain = (text, max) => text
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^A-Za-z0-9 ]/g, "")
  .slice(0, max)
  .trim();

export function crc16(text) {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// Pix estático (BR Code) com valor: o dinheiro vai direto para a chave, sem intermediário.
export function buildPixCode({ key, holder, city, amountCents, reference }) {
  const payload = [
    field("00", "01"),
    field("26", field("00", "br.gov.bcb.pix") + field("01", key)),
    field("52", "0000"),
    field("53", "986"),
    field("54", (amountCents / 100).toFixed(2)),
    field("58", "BR"),
    field("59", plain(holder, 25)),
    field("60", plain(city, 15)),
    field("62", field("05", reference)),
    "6304"
  ].join("");
  return payload + crc16(payload);
}
