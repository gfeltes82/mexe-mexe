# Mexe-Mexe online

Jogo de cartas multijogador (2 a 8 pessoas) que roda em Cloudflare Workers.
Cada sala é um Durable Object: ele embaralha, valida as jogadas e avisa todos por WebSocket.

- `public/`: telas do jogo. `public/rules.js` tem as regras das cartas, usadas também pelo servidor.
- `src/game.js`: partida (vez, compra, tempo, vitória), sem rede.
- `src/bot.js`: jogador do computador (fácil, médio e difícil).
- `src/solver.js`: acha a melhor remontagem da mesa, para o robô difícil.
- `src/worker.js`: salas e conexões.

## Rodar e testar

```bash
npm install
npm run dev
npm test
```

## Publicar

Pelo painel da Cloudflare: Workers & Pages → Create → importar este repositório.
Ou pelo terminal, com login na Cloudflare:

```bash
npm run deploy
```

Salas paradas por 24 horas são apagadas.
