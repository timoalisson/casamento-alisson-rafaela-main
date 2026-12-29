const $ = id => document.getElementById(id);
const money = cents => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const STATES = { available: "Disponível", reserved: "Sendo escolhido", awaiting: "Em confirmação", gifted: "Já presenteado" };
const MAX_PHOTO_SIDE = 1400;

let editing = null;
let receiving = null;
let photo = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

async function request(path, { method = "GET", body, type = "application/json" } = {}) {
  const response = await fetch(`/api/admin${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": type },
    body: type === "application/json" && body !== undefined ? JSON.stringify(body) : body
  }).catch(() => { throw new Error("Sem conexão. Confira a internet e tente de novo."); });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "/login") showLogin();
  if (!response.ok) throw new Error(data?.error ?? "Algo deu errado. Tente de novo.");
  return data;
}

let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 4000);
}

function showLogin() {
  $("panel").hidden = true;
  $("login").hidden = false;
}

function elapsed(date) {
  const minutes = Math.floor((Date.now() - new Date(date)) / 60000);
  const format = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
  if (minutes < 1) return "agora";
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 1440) return format.format(-Math.floor(minutes / 60), "hour");
  return format.format(-Math.floor(minutes / 1440), "day");
}
const exactTime = date => new Date(date).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const photoBox = url => el("div", { className: "photo" }, url ? el("img", { src: url, alt: "", loading: "lazy" }) : "A&R");

async function act(button, path, message) {
  button.disabled = true;
  try {
    await request(path, { method: "POST" });
    toast(message);
    await refresh();
  } catch (error) {
    toast(error.message);
    button.disabled = false;
  }
}

function requestCard(item) {
  const awaiting = item.status === "awaiting";
  const confirm = el("button", { className: "primary", textContent: "Confirmar" });
  confirm.onclick = () => act(confirm, `/reservations/${item.id}/confirm`, "Presente confirmado!");
  const reject = el("button", {
    className: awaiting ? "secondary" : "link",
    textContent: awaiting ? "Não recebi" : "Desfazer"
  });
  reject.onclick = () => {
    const question = awaiting
      ? `O Pix de ${item.guestName} não caiu? O presente volta para a lista.`
      : `Desfazer a confirmação de ${item.guestName}? O presente volta para a lista.`;
    if (window.confirm(question)) act(reject, `/reservations/${item.id}/reject`, "O presente voltou para a lista.");
  };
  const when = item.claimedAt ?? item.decidedAt ?? item.createdAt;
  const payer = item.payerName && item.payerName !== item.guestName;
  return el("article", { className: "request" },
    photoBox(item.photoUrl),
    el("div", { className: "body" },
      el("h3", { textContent: item.giftName }),
      el("p", { className: "meta" },
        el("b", { textContent: item.guestName }), ` · ${elapsed(when)} (${exactTime(when)})`),
      item.quotas && el("p", { className: "meta", textContent: `${item.quotas} ${item.quotas === 1 ? "cota" : "cotas"}` }),
      payer && el("p", { className: "meta" }, "Pix feito por ", el("b", { textContent: item.payerName })),
      item.message && el("blockquote", { textContent: `“${item.message}”` }),
      item.late && el("p", { className: "late", textContent: "Avisou depois do prazo, e outra pessoa já tinha escolhido este presente." })
    ),
    el("div", { className: "amount", textContent: money(item.amountCents) }),
    el("div", { className: "buttons" }, awaiting && confirm, reject)
  );
}

function giftCard(gift) {
  const edit = el("button", { className: "link", textContent: "Editar" });
  edit.onclick = () => openGift(gift);
  const toggle = el("button", { className: "link", textContent: gift.active ? "Inativar" : "Reativar" });
  toggle.onclick = async () => {
    toggle.disabled = true;
    try {
      await request(`/gifts/${gift.id}`, { method: "PUT", body: { ...gift, active: !gift.active } });
      toast(gift.active ? "O presente saiu do site." : "O presente voltou para o site.");
      await refresh();
    } catch (error) {
      toast(error.message);
      toggle.disabled = false;
    }
  };
  const received = el("button", { className: "link", textContent: "Já recebi" });
  received.onclick = () => openReceived(gift);
  const label = !gift.active ? "Fora do site" : gift.open ? "Valor livre"
    : gift.quotas && gift.state === "available" ? `${gift.quotasTaken} de ${gift.quotas} cotas` : STATES[gift.state];
  return el("article", { className: `gift${gift.active ? "" : " inactive"}` },
    photoBox(gift.photoUrl),
    el("div", { className: "body" },
      el("span", { className: `state ${gift.active ? gift.state : "off"}`, textContent: label }),
      el("h3", { textContent: gift.name }),
      el("p", { className: "price", textContent: gift.open ? `Sugestão: ${money(gift.priceCents)}` : money(gift.priceCents) }),
      gift.quotas && el("p", { className: "price", textContent: `${gift.quotas} cotas de ${money(gift.quotaCents)}` })
    ),
    el("div", { className: "buttons" }, edit, toggle, gift.state === "available" && gift.active && received)
  );
}

function render({ gifts, reservations }) {
  const awaiting = reservations.filter(item => item.status === "awaiting");
  const confirmed = reservations.filter(item => item.status === "confirmed").reverse();
  const total = confirmed.reduce((sum, item) => sum + item.amountCents, 0);
  const stat = (value, label) => el("div", {}, el("strong", { textContent: value }), el("span", { textContent: label }));
  $("stats").replaceChildren(
    stat(awaiting.length, "para confirmar"),
    stat(confirmed.length, confirmed.length === 1 ? "presente recebido" : "presentes recebidos"),
    stat(money(total), "confirmados")
  );
  const fill = (id, items, build, empty) => $(id).replaceChildren(
    ...(items.length ? items.map(build) : [el("p", { className: "empty", textContent: empty })])
  );
  fill("awaiting", awaiting, requestCard, "Tudo em dia. Quando alguém avisar que fez o Pix, aparece aqui.");
  fill("gifts", gifts, giftCard, "Cadastre o primeiro presente.");
  fill("confirmed", confirmed, requestCard, "Os presentes confirmados ficam guardados aqui, com os recados.");
}

async function refresh() {
  const data = await request("/overview");
  $("login").hidden = true;
  $("panel").hidden = false;
  render(data);
}

function updateKind() {
  const fields = $("gift-form").elements;
  const inQuotas = fields.kind.value === "quotas";
  $("quotas-field").hidden = !inQuotas;
  fields.quotas.required = inQuotas;
  fields.quotas.disabled = !inQuotas;
  $("price-label").textContent = { whole: "Valor (R$)", quotas: "Valor total (R$)", open: "Valor sugerido (R$)" }[fields.kind.value];
  const total = Math.round(Number(fields.price.value) * 100);
  const count = Number(fields.quotas.value);
  $("quota-preview").textContent = inQuotas && total > 0 && count >= 2
    ? `Cada cota fica em ${money(Math.ceil(total / count))}.` : "";
}
$("gift-form").addEventListener("input", updateKind);

function openGift(gift = null) {
  const form = $("gift-form");
  editing = gift;
  photo = null;
  form.reset();
  $("gift-error").textContent = "";
  $("gift-dialog-title").textContent = gift ? "Editar presente" : "Novo presente";
  $("photo-preview").replaceChildren(gift?.photoUrl ? el("img", { src: gift.photoUrl, alt: "" }) : "A&R");
  if (gift) {
    form.elements.name.value = gift.name;
    form.elements.description.value = gift.description;
    form.elements.price.value = (gift.priceCents / 100).toFixed(2);
    form.elements.kind.value = gift.open ? "open" : gift.quotas ? "quotas" : "whole";
    form.elements.quotas.value = gift.quotas ?? "";
  }
  updateKind();
  $("gift-dialog").showModal();
}

function openReceived(gift) {
  receiving = gift;
  $("received-form").reset();
  $("received-error").textContent = "";
  $("received-gift").textContent = `${gift.name}: use quando o presente chegou sem aviso pelo site.`;
  const fields = $("received-form").elements;
  fields.price.value = (gift.priceCents / 100).toFixed(2);
  fields.quotas.value = 1;
  fields.quotas.max = gift.quotas ? gift.quotas - gift.quotasTaken : 1;
  $("received-quotas").hidden = !gift.quotas;
  $("received-price").hidden = Boolean(gift.quotas);
  $("received-dialog").showModal();
}

// Reduz a foto no aparelho para o site carregar rápido e o envio funcionar no 4G.
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = el("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("vazio")), "image/jpeg", 0.85);
  });
}

$("photo-input").addEventListener("change", async event => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    photo = await shrink(file);
    const url = URL.createObjectURL(photo);
    $("photo-preview").replaceChildren(el("img", { src: url, alt: "", onload: () => URL.revokeObjectURL(url) }));
    $("gift-error").textContent = "";
  } catch {
    $("gift-error").textContent = "Não conseguimos abrir essa foto. Tente uma imagem JPG ou PNG.";
  }
});

async function submit(form, errorId, work) {
  const button = form.querySelector(".primary");
  button.disabled = true;
  $(errorId).textContent = "";
  try {
    await work(form.elements);
  } catch (error) {
    $(errorId).textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

$("gift-form").addEventListener("submit", event => {
  event.preventDefault();
  submit(event.currentTarget, "gift-error", async fields => {
    const body = {
      name: fields.name.value,
      description: fields.description.value,
      priceCents: Math.round(Number(fields.price.value) * 100),
      open: fields.kind.value === "open",
      quotas: fields.kind.value === "quotas" ? Number(fields.quotas.value) : null,
      active: editing?.active ?? true
    };
    const saved = await request(editing ? `/gifts/${editing.id}` : "/gifts", { method: editing ? "PUT" : "POST", body });
    // Se a foto falhar, a nova tentativa edita o presente já salvo em vez de duplicar.
    editing = { ...body, id: saved.id };
    if (photo) await request(`/gifts/${saved.id}/photo`, { method: "PUT", body: photo, type: photo.type });
    $("gift-dialog").close();
    toast("Presente salvo.");
    await refresh();
  });
});

$("received-form").addEventListener("submit", event => {
  event.preventDefault();
  submit(event.currentTarget, "received-error", async fields => {
    await request(`/gifts/${receiving.id}/received`, {
      method: "POST",
      body: {
        guestName: fields.guestName.value,
        ...(receiving.quotas
          ? { quotas: Number(fields.quotas.value) }
          : { amountCents: Math.round(Number(fields.price.value) * 100) })
      }
    });
    $("received-dialog").close();
    toast("Presente marcado como recebido.");
    await refresh();
  });
});

$("login-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget;
  submit(form, "login-error", async fields => {
    await request("/login", { method: "POST", body: { username: fields.username.value, password: fields.password.value } });
    form.reset();
    await refresh();
  });
});

$("logout").addEventListener("click", async () => {
  try {
    await request("/logout", { method: "POST" });
    showLogin();
  } catch (error) {
    toast(error.message);
  }
});
$("new-gift").addEventListener("click", () => openGift());
document.querySelectorAll("[data-close]").forEach(button => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !$("panel").hidden) refresh().catch(error => toast(error.message));
});

refresh().catch(error => { if ($("login").hidden) toast(error.message); });
