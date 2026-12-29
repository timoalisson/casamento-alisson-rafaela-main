// Zoeira do padrinho. Só existe na pasta zoeira/, nunca no site de verdade.
const START_SECONDS = 0; // em que segundo da música começa
const VOLUME = 0.25; // de 0 (mudo) a 1 (máximo); 0.25 = música de fundo

const audio = new Audio("musica.mp3");
audio.preload = "auto";
audio.loop = true;

const gate = document.createElement("div");
gate.className = "prank-gate";
gate.setAttribute("role", "dialog");
gate.setAttribute("aria-modal", "true");
gate.setAttribute("aria-labelledby", "prank-title");
gate.innerHTML = `
  <div>
    <p class="eyebrow light">28.08.2027</p>
    <h2 id="prank-title">Você recebeu um convite</h2>
    <p>Alisson & Rafaela prepararam algo muito especial.</p>
    <button class="button button-light" type="button">Abrir o convite</button>
  </div>`;
document.body.append(gate);
document.documentElement.classList.add("prank-locked");
const open = gate.querySelector("button");
open.focus();

// O navegador só libera som depois de um toque, e abrir o convite é esse toque.
open.addEventListener("click", () => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "prank-music";
  button.innerHTML = '<i aria-hidden="true"></i>';
  const update = () => {
    button.classList.toggle("playing", !audio.paused);
    button.setAttribute("aria-label", audio.paused ? "Tocar a música" : "Pausar a música");
  };
  // O iPhone ignora audio.volume, então o volume é controlado pelo Web Audio.
  const context = new AudioContext();
  const gain = new GainNode(context, { gain: VOLUME });
  context.createMediaElementSource(audio).connect(gain).connect(context.destination);
  const play = () => Promise.all([context.resume(), audio.play()])
    .catch(error => console.error("A música não tocou:", error));
  audio.addEventListener("play", update);
  audio.addEventListener("pause", update);
  button.addEventListener("click", () => audio.paused ? play() : audio.pause());
  update();
  document.body.append(button);
  if (START_SECONDS) audio.currentTime = START_SECONDS;
  play();
  gate.remove();
  document.documentElement.classList.remove("prank-locked");
});
