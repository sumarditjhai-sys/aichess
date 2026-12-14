# ♟️ AI Chess: LLM Powered Chess via REST API

![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white)
![REST API](https://img.shields.io/badge/REST_API-005571?style=for-the-badge&logo=postman&logoColor=white)

## 📖 Overview

AI Chess lets you play White against Gemini, OpenAI, or Claude. Each player can run an independent game at the same time. **[🎮 Play the Game Here](https://chess.ardy.codes)**

## 🛠️ Tech Stack

* Node.js and Express serve the game API and board assets.
* chess.js enforces the rules, and SQLite saves each game.
* The server requests Black's moves through Gemini, OpenAI Responses, or Claude Messages.
* The browser renders the board with JavaScript, HTML, and CSS.

## 💻 Local Installation

Use Node.js 22.13+ on the 22.x line, or Node.js 23.4 or later. From the project directory, install the dependencies and create a local configuration if you need one.

```bash
cd backend
npm ci
cp -n .env.example .env
```

Set `AI_PROVIDER` in `backend/.env` and fill in the matching key. Restart the server after changing providers.

| `AI_PROVIDER` | Key |
| --- | --- |
| `openai` | `OPENAI_API_KEY` |
| `gemini` | `GEMINI_API_KEY` (existing `API_KEY` configurations also work) |
| `claude` | `ANTHROPIC_API_KEY` |

Run `npm start` from `backend/`, then open [localhost on port 5000](http://localhost:5000).

## Games and sessions

Open the app in a fresh tab to start a separate game. The tab keeps its game ID in its browser history entry. SQLite stores the full move history in `backend/data/games.sqlite`. Refreshing the tab or restarting the server resumes the saved position. Reset Game starts over for that session. Set `DATABASE_PATH` to choose another database file.

API clients can use a separate cookie jar per player with the existing `/api/status`, `/api/validate`, `/api/movePiece`, and `/api/reset` routes. To manage games explicitly, send `POST /api/sessions` and use the returned `sessionId` as the `X-Game-Id` header on subsequent requests.

Run `npm test` from `backend/`. The integration tests use independent HTTP clients, temporary SQLite databases, and mocked AI responses.

---

<div align="center">
  <img src="./backend/docs/gameplay.png" alt="LLM Chess Gameplay Demo" width="600" />
</div>
<div align="center">
  <img src="./backend/docs/checkmate.png" alt="LLM Chess Gameplay Demo" width="600" />
</div>

---
