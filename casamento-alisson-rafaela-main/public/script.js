/*
  PERSONALIZE AQUI:
  1) whatsappNumber: DDI + DDD + número, somente números. Ex.: 5544999999999
  2) venue: nome e endereço do local, link da rota (mapUrl) e o endereço "src" do
     código de incorporação do mapa (mapEmbedUrl). Vazio = mantém o conteúdo provisório.
  Os presentes são editados em /painel; a chave Pix fica na configuração do servidor.
*/
const CONFIG = {
  whatsappNumber: "5544998067895",
  venue: {
    name: "Comunidade Nossa Senhora Aparecida",
    address: "Vila da Fraternidade, Terra Boa - PR, 87240-000",
    mapUrl: "https://maps.app.goo.gl/M1yDtonN5hY5DtnE8",
    mapEmbedUrl: ""
  }
};

const $ = id => document.getElementById(id);
const money = cents => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const normalize = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const LABELS = { reserved: "Sendo escolhido", awaiting: "Em confirmação", gifted: "Já presenteado" };
const STORAGE_KEY = "minhas-reservas";
const music = $("background-music");
const musicButton = $("music-toggle");
const musicStatus = $("music-status");
const giftPhoto = id => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=800&h=600&q=75`;
const DEFAULT_GIFT_PHOTOS = {
  "Café da manhã especial": giftPhoto("1641924676578-ed2792eb24de"),
  "Jantar a dois": giftPhoto("1767547909570-c96777094294"),
  "Noite de cinema": giftPhoto("1707063017149-a3cd268776c4"),
  "Ajuda para a lua de mel": giftPhoto("1603477849227-705c424d1d80"),
  "Passeio especial": giftPhoto("1542402972-2d8a2c7df5a6"),
  "Um brinde aos noivos": giftPhoto("1580657274234-7339717f4541"),
  "Cantinho do café": giftPhoto("1707241358597-bafcc8a8e73d"),
  "Dia de descanso": giftPhoto("1689729738817-fb1f4256769d"),
  "Decoração do nosso lar": giftPhoto("1674475760738-8c7af859f821"),
  "Jantar da primeira semana": giftPhoto("1534308983496-4fabb1a015ee"),
  "Aventura a dois": giftPhoto("1593182440709-4b7b56482c55"),
  "Presente livre": giftPhoto("1513201099705-a9746e1e201f")
};
const PRICE_RANGES = [
  { label: "Todos", above: 0, upTo: Infinity },
  { label: "Até R$ 100", above: 0, upTo: 10000 },
  { label: "R$ 100 a R$ 250", short: "R$ 100–250", above: 10000, upTo: 25000 },
  { label: "R$ 250 a R$ 500", short: "R$ 250–500", above: 25000, upTo: 50000 },
  { label: "Acima de R$ 500", short: "+ de R$ 500", above: 50000, upTo: Infinity }
];

function updateMusicButton() {
  const playing = !music.paused;
  $("music-icon").textContent = playing ? "Ⅱ" : "♫";
  $("music-label").textContent = playing ? "Pausar música" : "Tocar música";
  musicButton.setAttribute("aria-label", playing ? "Pausar música" : "Tocar música");
}

music.addEventListener("play", updateMusicButton);
music.addEventListener("pause", updateMusicButton);
music.addEventListener("error", () => {
  musicStatus.textContent = "Não foi possível carregar a música.";
});
musicButton.addEventListener("click", async () => {
  if (!music.paused) {
    music.pause();
    return;
  }
  musicStatus.textContent = "";
  try {
    await music.play();
  } catch (error) {
    console.error("Não foi possível tocar a música:", error);
    musicStatus.textContent = "Não foi possível iniciar a música. Tente novamente.";
  }
});

let gifts = [];
let priceRange = PRICE_RANGES[0];
let currentGift = null;
let currentReservation = null;
let countdown = null;
let quotaCount = 1;

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body)
  }).catch(() => { throw new Error("Sem conexão. Confira a internet e tente de novo."); });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error ?? "Algo deu errado. Tente de novo.");
  return data;
}

async function copy(value, feedback, message) {
  try {
    await navigator.clipboard.writeText(value);
    feedback.textContent = message;
  } catch {
    feedback.textContent = "Não foi possível copiar. Selecione o texto e copie.";
  }
}

// Guarda no aparelho a reserva do convidado, para ele retomar se fechar a página.
function savedReservations() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}
function rememberReservation(giftId, reservationId) {
  const saved = savedReservations();
  if (reservationId) saved[giftId] = reservationId;
  else delete saved[giftId];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Navegação privada pode bloquear o armazenamento; a reserva funciona igual, só não dá para retomar.
  }
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

// O que cada convidado paga: uma cota, nos presentes divididos, ou o valor inteiro.
const guestPrice = gift => gift.quotaCents ?? gift.priceCents;
const plural = (total, one, many) => `${total} ${total === 1 ? one : many}`;

function quotaProgress(gift) {
  const bar = el("div", { className: "quota-bar" }, el("i"));
  bar.firstChild.style.width = `${Math.min(100, gift.quotasTaken / gift.quotas * 100)}%`;
  const left = gift.quotas - gift.quotasTaken;
  return el("div", { className: "gift-quotas" }, bar,
    el("span", { textContent: left ? `${left === 1 ? "Falta" : "Faltam"} ${left} de ${plural(gift.quotas, "cota", "cotas")}` : `${gift.quotas} cotas completas` }));
}

function giftCard(gift) {
  const mine = Boolean(savedReservations()[gift.id]);
  const available = gift.open || gift.state === "available" || (gift.state === "reserved" && mine);
  const photoUrl = gift.photoUrl || DEFAULT_GIFT_PHOTOS[gift.name];
  const button = available && el("button", {
    className: "gift-select",
    type: "button",
    textContent: mine ? "Continuar" : gift.open || gift.quotas ? "Contribuir" : "Presentear",
    onclick: () => openGift(gift)
  });
  if (button) button.setAttribute("aria-label", `${button.textContent}: ${gift.name}`);
  return el("article", { className: `gift-card${available ? "" : " taken"}` },
    el("div", { className: "gift-photo" },
      el("span", { textContent: "A&R" }),
      photoUrl && el("img", {
        src: photoUrl,
        alt: "",
        loading: "lazy",
        onerror: event => { event.currentTarget.hidden = true; }
      }),
      !available && el("strong", { className: "gift-badge", textContent: LABELS[gift.state] })
    ),
    el("div", { className: "gift-body" },
      el("h3", { textContent: gift.name }),
      el("p", { textContent: gift.description }),
      gift.quotas && quotaProgress(gift),
      el("div", { className: "gift-bottom" },
        el("span", { className: "gift-price", textContent: gift.open ? "Valor livre" : money(guestPrice(gift)) },
          gift.quotas && el("small", { textContent: " por cota" })),
        button
      )
    )
  );
}

function renderGifts() {
  const term = normalize($("gift-search").value.trim());
  const isAvailable = gift => gift.open || gift.state === "available";
  // Presente de valor livre aceita qualquer quantia, então aparece em todas as faixas.
  const inRange = gift => gift.open || (guestPrice(gift) > priceRange.above && guestPrice(gift) <= priceRange.upTo);
  const items = gifts.filter(gift => normalize(`${gift.name} ${gift.description}`).includes(term)
    && inRange(gift)
    && (!$("only-available").checked || isAvailable(gift)));
  const direction = { asc: 1, desc: -1 }[$("gift-sort").value];
  if (direction) items.sort((a, b) => a.open - b.open || direction * (guestPrice(a) - guestPrice(b)));
  const free = items.filter(isAvailable).length;
  $("gift-count").textContent = `${free} ${free === 1 ? "presente disponível" : "presentes disponíveis"}`;
  $("gift-grid").replaceChildren(...(items.length
    ? items.map(giftCard)
    : [el("p", { className: "gift-empty", textContent: "Nenhum presente encontrado. Tente outro nome ou outra faixa de preço." })]));
}

async function loadGifts() {
  try {
    gifts = await api("/gifts");
    renderGifts();
  } catch {
    $("gift-count").textContent = "";
    $("gift-grid").replaceChildren(el("p", {
      className: "gift-empty",
      textContent: "Não conseguimos carregar os presentes. Atualize a página em instantes."
    }));
  }
}

function showStep(step) {
  for (const name of ["form", "pix", "done"]) $(`step-${name}`).hidden = name !== step;
  clearInterval(countdown);
}

function setQuotas(total) {
  const left = currentGift.quotas - currentGift.quotasTaken;
  quotaCount = Math.max(1, Math.min(left, total));
  $("quota-count").textContent = quotaCount;
  $("quota-total").textContent = money(quotaCount * currentGift.quotaCents);
  $("quota-less").disabled = quotaCount <= 1;
  $("quota-more").disabled = quotaCount >= left;
}

async function openGift(gift) {
  currentGift = gift;
  currentReservation = null;
  $("reserve-form").reset();
  $("reserve-error").textContent = "";
  $("dialog-title").textContent = gift.name;
  $("dialog-description").textContent = gift.description;
  $("dialog-value").textContent = gift.open ? ""
    : gift.quotas ? `${money(gift.quotaCents)} por cota` : money(gift.priceCents);
  $("quota-field").hidden = !gift.quotas;
  if (gift.quotas) setQuotas(1);
  $("amount-field").hidden = !gift.open;
  $("reserve-amount").required = gift.open;
  $("reserve-amount").value = gift.open ? (gift.priceCents / 100).toFixed(2) : "";
  $("reserve-hint").textContent = gift.open
    ? "No próximo passo você recebe o QR Code do Pix."
    : gift.quotas
      ? `Presente de ${money(gift.priceCents)}, dividido entre os convidados. Suas cotas ficam reservadas por 30 minutos enquanto você faz o Pix.`
      : "O presente fica reservado para você por 30 minutos enquanto faz o Pix.";

  const savedId = savedReservations()[gift.id];
  if (savedId) {
    try {
      const reservation = await api(`/reservations/${savedId}`);
      if (reservation.status === "reserved") {
        showPix(reservation);
        $("gift-dialog").showModal();
        return;
      }
      rememberReservation(gift.id, null);
    } catch {
      rememberReservation(gift.id, null);
    }
  }
  showStep("form");
  $("gift-dialog").showModal();
}

function showPix(reservation) {
  currentReservation = reservation;
  showStep("pix");
  $("pix-title").textContent = reservation.quotas
    ? `${reservation.giftName}: ${plural(reservation.quotas, "cota", "cotas")}` : reservation.giftName;
  $("pix-value").textContent = money(reservation.amountCents);
  $("pix-qr").hidden = !reservation.qrImage;
  if (reservation.qrImage) $("pix-qr").src = reservation.qrImage;
  $("pix-code").textContent = reservation.pixCode;
  $("dialog-feedback").textContent = "";
  $("paid-error").textContent = "";
  $("payer-name").value = reservation.guestName;

  const deadline = new Date(reservation.expiresAt);
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    $("pix-timer").textContent = seconds
      ? `Reservado para você por mais ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
      : "O prazo da reserva acabou. Se você já fez o Pix, avise abaixo.";
    if (!seconds) clearInterval(countdown);
  };
  tick();
  countdown = setInterval(tick, 1000);
}

async function submit(form, errorId, work) {
  const button = form.querySelector("[type=submit]");
  button.disabled = true;
  $(errorId).textContent = "";
  try {
    await work();
  } catch (error) {
    $(errorId).textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

$("reserve-form").addEventListener("submit", event => {
  event.preventDefault();
  submit(event.currentTarget, "reserve-error", async () => {
    const reservation = await api(`/gifts/${currentGift.id}/reservations`, {
      method: "POST",
      body: {
        guestName: $("guest-name").value,
        message: $("guest-message").value,
        ...(currentGift.quotas && { quotas: quotaCount }),
        ...(currentGift.open && { amountCents: Math.round(Number($("reserve-amount").value) * 100) })
      }
    });
    rememberReservation(currentGift.id, reservation.id);
    showPix(reservation);
  });
});

$("paid-form").addEventListener("submit", event => {
  event.preventDefault();
  submit(event.currentTarget, "paid-error", async () => {
    await api(`/reservations/${currentReservation.id}/paid`, {
      method: "POST",
      body: { payerName: $("payer-name").value }
    });
    rememberReservation(currentReservation.giftId, null);
    showStep("done");
  });
});

$("quota-less").addEventListener("click", () => setQuotas(quotaCount - 1));
$("quota-more").addEventListener("click", () => setQuotas(quotaCount + 1));
$("cancel-reservation").addEventListener("click", async () => {
  try {
    await api(`/reservations/${currentReservation.id}`, { method: "DELETE" });
    rememberReservation(currentReservation.giftId, null);
    $("gift-dialog").close();
  } catch (error) {
    $("paid-error").textContent = error.message;
  }
});

$("dialog-copy").addEventListener("click", () => {
  copy(currentReservation.pixCode, $("dialog-feedback"), "Código copiado! Cole no aplicativo do seu banco.");
});
$("dialog-close").addEventListener("click", () => $("gift-dialog").close());
$("dialog-done").addEventListener("click", () => $("gift-dialog").close());
$("gift-dialog").addEventListener("close", () => {
  clearInterval(countdown);
  loadGifts();
});
$("gift-search").addEventListener("input", renderGifts);
$("gift-sort").addEventListener("change", renderGifts);
$("only-available").addEventListener("change", renderGifts);
// O mesmo filtro em dois formatos: botões no computador e lista do aparelho no celular.
function setPriceRange(index) {
  priceRange = PRICE_RANGES[index];
  [...$("price-filter").children].forEach((button, i) => { button.ariaPressed = String(i === index); });
  $("price-select").selectedIndex = index;
  renderGifts();
}
PRICE_RANGES.forEach((range, index) => {
  $("price-filter").append(el("button", {
    type: "button",
    textContent: range.label,
    ariaPressed: String(range === priceRange),
    onclick: () => setPriceRange(index)
  }));
  $("price-select").append(el("option", { textContent: range.short ?? range.label }));
});
$("price-select").addEventListener("change", event => setPriceRange(event.target.selectedIndex));

let pixKey = null;
api("/site").then(site => {
  pixKey = site.pixKey;
  $("pix-key-display").textContent = pixKey;
}).catch(() => {
  $("pix-feedback").textContent = "Não conseguimos carregar a chave Pix. Atualize a página em instantes.";
});
$("copy-pix").addEventListener("click", () => {
  if (pixKey) copy(pixKey, $("pix-feedback"), "Chave Pix copiada!");
});

const { venue } = CONFIG;
$("venue-name").textContent = venue.name;
$("venue-link").href = venue.mapUrl;
if (venue.mapEmbedUrl) {
  $("venue-map").replaceChildren(el("iframe", {
    src: venue.mapEmbedUrl,
    title: "Mapa do local do casamento",
    loading: "lazy",
    referrerPolicy: "no-referrer-when-downgrade"
  }));
}
if (venue.address) {
  $("venue-address").textContent = venue.address;
  $("venue-note").hidden = true;
  $("venue-copy").hidden = false;
  $("venue-copy").addEventListener("click", () => copy(venue.address, $("venue-feedback"), "Endereço copiado!"));
}

const rsvpMessage = "Olá, Alisson e Rafaela! Gostaria de confirmar minha presença no casamento de vocês. 💛";
$("rsvp-link").href = `https://wa.me/${CONFIG.whatsappNumber}?text=${encodeURIComponent(rsvpMessage)}`;

loadGifts();
