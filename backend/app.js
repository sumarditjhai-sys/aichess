const path = require("node:path");
const express = require("express");
const { Chess } = require("chess.js");
const { createOpponent } = require("./ai");
const { openGames } = require("./games");

function restoreGame(game) {
    const chess = new Chess();
    if (game.pgn) chess.loadPgn(game.pgn);
    return chess;
}

function gameState(chess, revision) {
    return {
        revision,
        pgn: chess.pgn(),
        fen: chess.fen(),
        turn: chess.turn(),
        inCheck: chess.inCheck(),
        isCheckmate: chess.isCheckmate(),
        isDraw: chess.isDraw(),
        gameOver: chess.isGameOver()
    };
}

function applyMove(chess, move) {
    try {
        return chess.move(move).san !== "--";
    } catch {
        return false;
    }
}

function createApp({
    env = process.env,
    databasePath = env.DATABASE_PATH || path.join(__dirname, "data", "games.sqlite")
} = {}) {
    const playBlack = createOpponent(env);
    const games = openGames(databasePath);
    const app = express();
    app.locals.games = games;
    app.use(express.static(path.join(__dirname, "public")));
    const api = express.Router();
    app.use("/api", express.json(), api);
    api.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    // Each newly opened browser tab explicitly starts its own game.
    api.post("/sessions", (req, res) => {
        const game = games.create();
        res.status(201).json({ sessionId: game.id, ...gameState(new Chess(), game.revision) });
    });

    api.use(["/status", "/movePiece", "/reset", "/validate"], (req, res, next) => {
        const tabId = req.get("X-Game-Id");
        const cookieId = req.get("Cookie")?.match(/(?:^|;\s*)chess_session=([a-f0-9-]+)(?:;|$)/)?.[1];
        const id = tabId || cookieId;
        let game = id && games.get(id);
        if (!game && tabId) {
            return res.status(404).json({ error: "Game session not found." });
        }
        // API clients can also keep a cookie jar and use the original routes directly.
        if (!game) {
            game = games.create();
            res.cookie("chess_session", game.id, {
                path: "/api", httpOnly: true, sameSite: "strict", secure: req.secure,
                maxAge: 365 * 24 * 60 * 60 * 1000
            });
        }
        req.game = game;
        next();
    });

    function saveGame(res, game, chess) {
        const state = gameState(chess, game.revision + 1);
        if (!games.save(game, state.pgn)) {
            return res.status(409).json({ error: "The game changed while the move was in progress." });
        }
        res.json(state);
    }

    api.get("/status", (req, res) => {
        res.json(gameState(restoreGame(req.game), req.game.revision));
    });

    api.post("/validate", (req, res) => {
        const { fen, move } = req.body || {};
        if (!move) return res.status(400).json({ error: "Please provide a move." });
        // A supplied FEN can still be used for a standalone position check.
        let chess;
        if (fen) {
            try {
                chess = new Chess(fen);
            } catch {
                return res.status(400).json({ error: "Invalid FEN." });
            }
        } else {
            chess = restoreGame(req.game);
        }
        res.json({ valid: !chess.isGameOver() && applyMove(chess, move) });
    });

    api.post("/movePiece", async (req, res) => {
        const { move, revision } = req.body || {};
        if (!move) return res.status(400).json({ error: "Please provide a move." });
        if (revision !== undefined && revision !== req.game.revision) {
            return res.status(409).json({ error: "The board changed. Please choose a move again." });
        }
        const chess = restoreGame(req.game);
        if (chess.isGameOver()) return res.status(409).json({ error: "This game has ended." });
        if (!applyMove(chess, move)) return res.status(400).json({ error: "Illegal move." });
        if (!chess.isGameOver()) await playBlack(chess);
        saveGame(res, req.game, chess);
    });

    function resetGame(req, res) {
        saveGame(res, req.game, new Chess());
    }
    api.route("/reset").post(resetGame).get(resetGame);
    return app;
}

module.exports = { createApp };
