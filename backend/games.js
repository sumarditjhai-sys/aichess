const { randomUUID } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const { dirname } = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function openGames(filename) {
    if (filename !== ":memory:") {
        mkdirSync(dirname(filename), { recursive: true });
    }
    const db = new DatabaseSync(filename);
    db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS games (
            id TEXT PRIMARY KEY NOT NULL,
            pgn TEXT NOT NULL DEFAULT '',
            revision INTEGER NOT NULL DEFAULT 0
        );
    `);
    const insert = db.prepare("INSERT INTO games (id) VALUES (?)");
    const find = db.prepare("SELECT id, pgn, revision FROM games WHERE id = ?");
    const update = db.prepare(`
        UPDATE games SET pgn = ?, revision = revision + 1
        WHERE id = ? AND revision = ?
    `);

    return {
        create() {
            const id = randomUUID();
            insert.run(id);
            return find.get(id);
        },
        get(id) {
            return find.get(id);
        },
        save(game, pgn) {
            // A reset or another turn may have committed while the AI was thinking.
            return update.run(pgn, game.id, game.revision).changes === 1;
        },
        close() {
            db.close();
        }
    };
}

module.exports = { openGames };
