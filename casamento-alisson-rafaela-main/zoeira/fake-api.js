// Responde às chamadas /api no próprio navegador, com os dados de exemplo da demonstração.
// O que a pessoa faz fica só no aparelho dela, para o painel mostrar o que foi feito no site.
import { gifts, reservations, handle } from "./demo/api.js";

const KEY = "zoeira-dados";
try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved) {
    gifts.splice(0, gifts.length, ...saved.gifts);
    reservations.splice(0, reservations.length, ...saved.reservations);
  }
} catch {
  // Sem armazenamento ou com dado inválido, começa dos exemplos.
}

const toDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

const realFetch = window.fetch.bind(window);
window.fetch = async (url, options = {}) => {
  if (typeof url !== "string" || !url.startsWith("/api/")) return realFetch(url, options);
  const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body ?? {};
  const { status, data } = await handle({ method: options.method ?? "GET", path: url, body }, toDataUrl);
  try {
    localStorage.setItem(KEY, JSON.stringify({ gifts, reservations }));
  } catch {
    // Sem espaço para guardar: continua valendo até a página fechar.
  }
  return new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
};
