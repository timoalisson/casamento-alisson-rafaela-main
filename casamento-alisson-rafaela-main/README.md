# Site de casamento — Alisson & Rafaela

Site com lista de presentes, Pix direto na conta dos noivos e painel para eles confirmarem cada presente.

## Ver funcionando (demonstração)
Precisa só do Node 20 ou mais novo, sem instalar pacotes:

```bash
node demo/server.mjs
```

- Site: http://localhost:8125
- Painel: http://localhost:8125/painel

A demonstração usa dados de exemplo em memória e **não tem senha**; não publique. O código Pix gerado usa a chave real.

## Estrutura
- `public/` — site (`index.html`, `style.css`, `script.js`) e painel (`painel.*`).
- `demo/` — servidor de demonstração e a lista de exemplo com fotos.
- `server/` — API e banco. **Escrito, mas ainda não executado nem testado.**
- `Dockerfile` e `compose.yaml` — subida do servidor com PostgreSQL e backup diário.

## O que personalizar
- WhatsApp e local da cerimônia: objeto `CONFIG`, no início de `public/script.js`.
- Chave Pix, titular e cidade: variáveis `PIX_*` em `compose.yaml`.
- Música de fundo: arquivo `public/musica.mp3`; o visitante toca pelo botão no site.
- Presentes e fotos: pelo painel. A lista inicial fica em `server/src/seed.js`.

## Tipos de presente

No cadastro do painel, os noivos escolhem como cada presente funciona:

- **Presente inteiro:** uma pessoa dá o valor todo e o presente trava.
- **Em cotas:** o valor é dividido em cotas e o presente trava quando todas forem escolhidas.
- **Valor livre:** cada convidado escolhe quanto dar e o presente nunca trava.

## Como o presente funciona
1. O convidado escolhe o presente, que fica reservado por 30 minutos.
2. Ele paga pelo Pix, direto para a conta dos noivos, e clica em "Já fiz o Pix".
3. O presente fica "Em confirmação", sem prazo, até os noivos conferirem o extrato.
4. No painel, "Confirmar" marca como "Já presenteado" e "Não recebi" devolve para a lista.

## Pendente para o back-end
- Instalar as dependências (`express`, `pg`, `qrcode`) e gerar o `package-lock.json`.
- Rodar e testar a API, a reserva simultânea e o backup.
- Criar o acesso dos noivos: `docker compose exec app node src/create-admin.js`.
- Colocar atrás de um proxy com HTTPS na VPS.
