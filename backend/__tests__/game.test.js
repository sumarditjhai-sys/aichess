const { mkdtempSync, rmSync } = require("node:fs");
const { once } = require("node:events");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { Chess } = require("chess.js");
const request = require("supertest");
const nock = require("nock");
const { createApp } = require("../app");

const geminiHost = "https://generativelanguage.googleapis.com";
const geminiPath = "/v1beta/models/gemini-3.1-flash-lite:generateContent";
const keys = {
    GEMINI_API_KEY: "test-gemini",
    OPENAI_API_KEY: "test-openai",
    ANTHROPIC_API_KEY: "test-claude"
};
const initialFen = new Chess().fen();
let app;
let server;
let directory;

function start(provider = "gemini", databasePath = ":memory:") {
    app = createApp({ env: { ...keys, AI_PROVIDER: provider }, databasePath });
    return app;
}

beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/);
});

async function listen() {
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server;
}

async function stop() {
    if (server) {
        const closed = once(server, "close");
        server.close();
        await closed;
        server = undefined;
    }
    app?.locals.games.close();
    app = undefined;
}

afterEach(async () => {
    await stop();
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = undefined;
    nock.cleanAll();
    jest.restoreAllMocks();
});

afterAll(() => nock.enableNetConnect());

function geminiResponse(move) {
    return { candidates: [{ content: { parts: [{ text: move }] } }] };
}

function mockGemini(move, position = "") {
    return nock(geminiHost)
        .matchHeader("x-goog-api-key", keys.GEMINI_API_KEY)
        .post(geminiPath, body => body.contents[0].parts[0].text.includes(position))
        .reply(200, geminiResponse(move));
}

function play(client, move, revision) {
    return client.post("/api/movePiece").send({ move, revision });
}

function boardAfter(...moves) {
    const chess = new Chess();
    for (const move of moves) chess.move(move);
    return { fen: chess.fen(), pgn: chess.pgn(), turn: chess.turn() };
}

async function openTab(target = app) {
    const client = request.agent(target);
    const { body } = await client.post("/api/sessions").expect(201);
    client.set("X-Game-Id", body.sessionId);
    return { client, sessionId: body.sessionId };
}

describe("gameplay", () => {
    it.each([
        ["one turn", [["e4", "e5"]]],
        ["two turns", [["e4", "e5"], ["Nf3", "Nf6"]]],
        ["three turns", [["e4", "e5"], ["Nf3", "Nf6"], ["d4", "d5"]]]
    ])("plays %s through the game API", async (_, turns) => {
        const client = request.agent(start());
        let response;
        for (const [white, black] of turns) {
            const mock = mockGemini(black);
            response = await play(client, white).expect(200);
            expect(mock.isDone()).toBe(true);
        }
        expect(response.body).toMatchObject(boardAfter(...turns.flat()));
    });

    it("saves Scholar's Mate and skips the AI turn after checkmate", async () => {
        const client = request.agent(start());
        for (const [white, black] of [["e4", "e5"], ["Bc4", "Nc6"], ["Qh5", "Nf6"]]) {
            const mock = mockGemini(black);
            await play(client, white).expect(200);
            expect(mock.isDone()).toBe(true);
        }
        const { body } = await play(client, "Qxf7").expect(200);
        expect(body).toMatchObject({ gameOver: true, isCheckmate: true, turn: "b" });
        expect((await client.get("/api/status")).body).toEqual(body);
        await play(client, "a6").expect(409);
    });

    it("retains the history needed for a threefold repetition draw", async () => {
        const client = request.agent(start());
        for (const [white, black] of [["Nf3", "Nf6"], ["Ng1", "Ng8"], ["Nf3", "Nf6"], ["Ng1", "Ng8"]]) {
            const mock = mockGemini(black);
            await play(client, white).expect(200);
            expect(mock.isDone()).toBe(true);
        }
        const { body } = await client.get("/api/status").expect(200);
        expect(body).toMatchObject({ isDraw: true, gameOver: true });
    });
});

describe("independent SQLite sessions", () => {
    it("plays two openings concurrently, resumes both after reopening SQLite, and resets only one", async () => {
        directory = mkdtempSync(path.join(tmpdir(), "aichess-"));
        const databasePath = path.join(directory, "games.sqlite");
        start("gemini", databasePath);
        const firstServer = await listen();
        const [alice, bob] = await Promise.all([openTab(firstServer), openTab(firstServer)]);
        expect(alice.sessionId).not.toBe(bob.sessionId);

        const sicilian = mockGemini("c5", "1. e4");
        const queensPawn = mockGemini("d5", "1. d4");
        const [first, second] = await Promise.all([
            play(alice.client, "e2e4", 0).expect(200),
            play(bob.client, "d2d4", 0).expect(200)
        ]);
        expect(sicilian.isDone() && queensPawn.isDone()).toBe(true);
        expect(first.body).toMatchObject(boardAfter("e4", "c5"));
        expect(second.body).toMatchObject(boardAfter("d4", "d5"));

        await stop();
        start("gemini", databasePath);
        const restartedServer = await listen();
        const resumedAlice = request.agent(restartedServer).set("X-Game-Id", alice.sessionId);
        const resumedBob = request.agent(restartedServer).set("X-Game-Id", bob.sessionId);
        expect((await resumedAlice.get("/api/status").expect(200)).body).toEqual(first.body);
        expect((await resumedBob.get("/api/status").expect(200)).body).toEqual(second.body);
        await resumedAlice.post("/api/validate").send({ move: "e5" }).expect(200, { valid: true });
        await resumedBob.post("/api/validate").send({ move: "e5" }).expect(200, { valid: false });

        expect((await resumedAlice.post("/api/reset").expect(200)).body.fen).toBe(initialFen);
        expect((await resumedBob.get("/api/status").expect(200)).body).toEqual(second.body);
        const continued = mockGemini("e6", "2. c4");
        const { body } = await play(resumedBob, "c4", second.body.revision).expect(200);
        expect(continued.isDone()).toBe(true);
        expect(body).toMatchObject(boardAfter("d4", "d5", "c4", "e6"));
        expect((await resumedAlice.get("/api/status")).body.fen).toBe(initialFen);
    });

    it("isolates two cookie jars using the original API routes", async () => {
        start();
        const first = request.agent(app);
        const second = request.agent(app);
        const mock = mockGemini("e5");
        const played = await play(first, "e4").expect(200);
        const fresh = await second.get("/api/status").expect(200);
        expect(mock.isDone()).toBe(true);
        expect(played.headers["set-cookie"][0]).not.toBe(fresh.headers["set-cookie"][0]);
        expect(fresh.body.fen).toBe(initialFen);
        await second.get("/api/reset").expect(200);
        expect((await first.get("/api/status")).body).toEqual(played.body);
    });

    it("keeps a reset when an earlier AI request finishes late", async () => {
        start();
        const { client } = await openTab();
        const started = Promise.withResolvers();
        const finish = Promise.withResolvers();
        nock(geminiHost).post(geminiPath).reply(200, async () => {
            started.resolve();
            await finish.promise;
            return geminiResponse("e5");
        });
        const pendingMove = play(client, "e4", 0).then(response => response);
        await started.promise;
        let reset;
        try {
            reset = await client.post("/api/reset").expect(200);
        } finally {
            finish.resolve();
        }
        expect((await pendingMove).status).toBe(409);
        expect((await client.get("/api/status")).body).toEqual(reset.body);
        await play(client, "e4", 0).expect(409);
    });
});

describe("AI_PROVIDER", () => {
    it("uses OPENAI_API_KEY for a Responses API move", async () => {
        const client = request.agent(start("openai"));
        const mock = nock("https://api.openai.com")
            .matchHeader("authorization", "Bearer test-openai")
            .post("/v1/responses", body => body.model === "gpt-5.4-mini" && body.input.includes("1. e4"))
            .reply(200, { output: [
                { type: "reasoning" },
                { type: "message", role: "assistant", content: [{ type: "output_text", text: " c5\n" }] }
            ] });
        const { body } = await play(client, "e4").expect(200);
        expect(mock.isDone()).toBe(true);
        expect(body).toMatchObject(boardAfter("e4", "c5"));
    });

    it("uses ANTHROPIC_API_KEY for a Claude Messages move", async () => {
        const client = request.agent(start("claude"));
        const mock = nock("https://api.anthropic.com")
            .matchHeader("x-api-key", keys.ANTHROPIC_API_KEY)
            .matchHeader("anthropic-version", "2023-06-01")
            .post("/v1/messages", body => body.model === "claude-haiku-4-5" &&
                body.max_tokens > 0 && body.messages[0].content.includes("1. e4"))
            .reply(200, { content: [{ type: "text", text: " e5 " }] });
        const { body } = await play(client, "e4").expect(200);
        expect(mock.isDone()).toBe(true);
        expect(body).toMatchObject(boardAfter("e4", "e5"));
    });

    it("supports the original Gemini API_KEY configuration", async () => {
        app = createApp({ env: { API_KEY: keys.GEMINI_API_KEY }, databasePath: ":memory:" });
        const mock = mockGemini("e5");
        const { body } = await play(request.agent(app), "e4").expect(200);
        expect(mock.isDone()).toBe(true);
        expect(body).toMatchObject(boardAfter("e4", "e5"));
    });

    it("uses a legal fallback after three illegal replies", async () => {
        const client = request.agent(start());
        jest.spyOn(console, "warn").mockImplementation(() => {});
        const mock = nock(geminiHost).post(geminiPath).times(3).reply(200, geminiResponse("Ke7"));
        const chess = new Chess();
        chess.move("e4");
        chess.move(chess.moves()[0]);
        const { body } = await play(client, "e4").expect(200);
        expect(mock.isDone()).toBe(true);
        expect(body.fen).toBe(chess.fen());
    });

    it("reports an unknown provider or a missing selected key at startup", () => {
        expect(() => start("unknown")).toThrow("AI_PROVIDER");
        expect(() => createApp({ env: { AI_PROVIDER: "openai", API_KEY: "gemini-only" } }))
            .toThrow("OPENAI_API_KEY");
    });
});
