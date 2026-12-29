// Gera zoeira/site: cópia estática do site com a música, para abrir em qualquer hospedagem.
// Uso: node zoeira/build.mjs
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = `${root}zoeira/site`;

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Trecho não encontrado uma única vez: ${from}`);
  return text.replace(from, () => to);
}

await rm(out, { recursive: true, force: true });
await mkdir(`${out}/demo`, { recursive: true });
for (const file of ["style.css", "script.js", "painel.css", "painel.js"]) await cp(`${root}public/${file}`, `${out}/${file}`);
for (const file of ["prank.js", "prank.css", "fake-api.js"]) await cp(`${root}zoeira/${file}`, `${out}/${file}`);

// A música não vem com o projeto: coloque o arquivo em zoeira/musica.mp3.
await cp(`${root}zoeira/musica.mp3`, `${out}/musica.mp3`).catch(error => {
  if (error.code !== "ENOENT") throw error;
  console.warn("Aviso: falta zoeira/musica.mp3, então a zoeira vai ficar muda.");
});

// Hospedagem estática nem sempre serve .mjs como JavaScript, então tudo vira .js na mesma pasta.
const api = replaceOnce(await readFile(`${root}demo/api.mjs`, "utf8"), "../server/src/pix.js", "./pix.js");
await writeFile(`${out}/demo/api.js`, replaceOnce(api, "./gifts.mjs", "./gifts.js"));
await cp(`${root}demo/gifts.mjs`, `${out}/demo/gifts.js`);
await cp(`${root}server/src/pix.js`, `${out}/demo/pix.js`);

const noIndex = '<meta name="robots" content="noindex, nofollow">\n</head>';
let site = await readFile(`${root}public/index.html`, "utf8");
site = replaceOnce(site, "</head>", `<link rel="stylesheet" href="prank.css">\n${noIndex}`);
site = replaceOnce(site, '<script src="script.js"></script>',
  '<script type="module" src="prank.js"></script>\n  <script type="module" src="fake-api.js"></script>\n  <script type="module" src="script.js"></script>');
await writeFile(`${out}/index.html`, site);

let panel = await readFile(`${root}public/painel.html`, "utf8");
panel = replaceOnce(panel, "</head>", noIndex);
panel = replaceOnce(panel, "/painel.css", "painel.css");
panel = replaceOnce(panel, 'href="/"', 'href="index.html"');
panel = replaceOnce(panel, '<script type="module" src="/painel.js"></script>',
  '<script type="module" src="fake-api.js"></script>\n  <script type="module" src="painel.js"></script>');
await writeFile(`${out}/painel.html`, panel);
console.log("Pronto: zoeira/site");
