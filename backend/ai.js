const axios = require("axios");

const http = axios.create({ timeout: 15000, maxRedirects: 0 });

const providers = {
    gemini: {
        keyName: "GEMINI_API_KEY",
        async requestMove(prompt, key) {
            const { data } = await http.post(
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent",
                { contents: [{ parts: [{ text: prompt }] }] },
                { headers: { "x-goog-api-key": key } }
            );
            return data.candidates?.[0]?.content?.parts?.find(part => !part.thought && part.text)?.text;
        }
    },
    openai: {
        keyName: "OPENAI_API_KEY",
        async requestMove(prompt, key) {
            const { data } = await http.post(
                "https://api.openai.com/v1/responses",
                { model: "gpt-5.4-mini", input: prompt, max_output_tokens: 128, store: false },
                { headers: { Authorization: `Bearer ${key}` } }
            );
            const message = data.output?.find(item => item.type === "message" && item.role === "assistant");
            return message?.content?.find(part => part.type === "output_text")?.text;
        }
    },
    claude: {
        keyName: "ANTHROPIC_API_KEY",
        async requestMove(prompt, key) {
            const { data } = await http.post(
                "https://api.anthropic.com/v1/messages",
                { model: "claude-haiku-4-5", max_tokens: 64, messages: [{ role: "user", content: prompt }] },
                { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } }
            );
            return data.content?.find(part => part.type === "text")?.text;
        }
    }
};

function createOpponent(env) {
    const name = (env.AI_PROVIDER || "gemini").trim().toLowerCase();
    if (!Object.hasOwn(providers, name)) {
        throw new Error("AI_PROVIDER must be gemini, openai, or claude.");
    }
    const provider = providers[name];
    const key = env[provider.keyName] || (name === "gemini" && env.API_KEY);
    if (!key) {
        throw new Error(`Set ${provider.keyName} to use ${name}.`);
    }

    return async function playBlack(chess) {
        const legalMoves = chess.moves();
        const prompt = [
            "You play Black. Choose the best legal move and reply only with its algebraic notation.",
            `Game so far: ${chess.pgn()}`,
            `Legal moves: ${legalMoves.join(" ")}`
        ].join("\n");

        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const move = (await provider.requestMove(prompt, key))?.trim();
                if (legalMoves.includes(move)) {
                    chess.move(move);
                    return;
                }
            } catch (error) {
                const status = error.response?.status;
                if (status >= 400 && status < 500 && status !== 429) {
                    console.warn(`${name} rejected the request (HTTP ${status}).`);
                    break;
                }
            }
        }
        console.warn(`${name} did not return a legal move. Playing ${legalMoves[0]}.`);
        chess.move(legalMoves[0]);
    };
}

module.exports = { createOpponent };
