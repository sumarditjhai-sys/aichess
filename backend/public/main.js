const board = document.getElementById("board");
const turnDisplay = document.getElementById("turn");
const statusDisplay = document.getElementById("status");
const aiThinkingDisplay = document.getElementById("ai-thinking");
const resetButton = document.getElementById("resetButton");
const modal = document.getElementById("modal");
const modalMessage = document.getElementById("modal-message");
const playAgainButton = document.getElementById("playAgainButton");

resetButton.addEventListener("click", resetGame);
playAgainButton.addEventListener("click", resetGame);

let selectedPiece = null;
let startPosition = null;
let currentGame = null;
let sessionId = null;
let busy = false;

function createBoard(fen) {
    selectedPiece = null;
    startPosition = null;
    board.innerHTML = "";
    const rows = fen.split(" ")[0].split("/");
    for (let i = 0; i < 8; i++) {
        const row = rows[i];
        let col = 0;
        for (const char of row) {
            if (isNaN(char)) {
                const cell = createCell(i, col);
                const piece = getPieceName(char);
                const pieceElement = createPiece(piece);
                cell.appendChild(pieceElement);
                board.appendChild(cell);
                col++;
            } else {
                for (let j = 0; j < parseInt(char); j++) {
                    const cell = createCell(i, col);
                    board.appendChild(cell);
                    col++;
                }
            }
        }
    }
}

function createCell(row, col) {
    const cell = document.createElement("div");
    cell.classList.add("cell");
    cell.dataset.row = row;
    cell.dataset.col = col;
    if ((row + col) % 2 === 0) {
        cell.classList.add("white");
    } else {
        cell.classList.add("black");
    }
    return cell;
}

function getPieceName(fenChar) {
    const pieceMap = {
        "r": "bR", "n": "bN", "b": "bB", "q": "bQ", "k": "bK", "p": "bP",
        "R": "wR", "N": "wN", "B": "wB", "Q": "wQ", "K": "wK", "P": "wP"
    };
    return pieceMap[fenChar];
}

function createPiece(piece) {
    const pieceElement = document.createElement("img");
    pieceElement.src = `img/chesspieces/wikipedia/${piece}.png`;
    pieceElement.classList.add("piece");
    pieceElement.dataset.piece = piece;
    return pieceElement;
}


async function gameRequest(endpoint, method = "GET", body) {
    const headers = {};
    if (sessionId) headers["X-Game-Id"] = sessionId;
    const options = { method, headers };
    if (body) {
        headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(body);
    }
    const response = await fetch(`/api/${endpoint}`, options);
    if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        const error = new Error(details.error || `Game request failed (HTTP ${response.status}).`);
        error.status = response.status;
        throw error;
    }
    return response.json();
}

function setBusy(value) {
    busy = value;
    resetButton.disabled = busy || !currentGame;
    playAgainButton.disabled = busy;
}

async function movePiece(start, end) {
    const move = `${getSquare(start.row, start.col)}${getSquare(end.row, end.col)}`;
    setBusy(true);
    try {
        const { valid } = await gameRequest("validate", "POST", { move });
        if (!valid) throw new Error("Illegal move.");

        const target = board.querySelector(`[data-row='${end.row}'][data-col='${end.col}']`);
        target.replaceChildren(selectedPiece.querySelector(".piece"));
        selectedPiece.classList.remove("selected");
        aiThinkingDisplay.classList.remove("hidden");
        turnDisplay.textContent = "Turn: Black";

        updateBoard(await gameRequest("movePiece", "POST", { move, revision: currentGame.revision }));
    } catch (error) {
        // A lost response can still mean the turn was saved. Reload that position.
        let savedGame = currentGame;
        try {
            savedGame = await gameRequest("status");
        } catch (reloadError) {
            console.error("Error reloading game:", reloadError);
        }
        updateBoard(savedGame);
        statusDisplay.textContent = error.message;
    } finally {
        aiThinkingDisplay.classList.add("hidden");
        setBusy(false);
    }
}

function getSquare(row, col) {
    const files = "abcdefgh";
    const ranks = "87654321";
    return `${files[col]}${ranks[row]}`;
}


function updateBoard(data) {
    currentGame = data;
    createBoard(data.fen);
    turnDisplay.textContent = data.turn === "w" ? "Turn: White" : "Turn: Black";
    statusDisplay.textContent = data.inCheck ? "Check!" : "";
    if (data.isCheckmate) {
        modalMessage.textContent = data.turn === "b" ? "You Win!" : "Checkmate. You Lose!";
    } else if (data.isDraw) {
        modalMessage.textContent = "Game Draw!";
    }
    modal.classList.toggle("hidden", !data.gameOver);
}

async function loadGame() {
    setBusy(true);
    try {
        sessionId = history.state?.aichessGameId;
        if (sessionId) {
            try {
                updateBoard(await gameRequest("status"));
                return;
            } catch (error) {
                if (error.status !== 404) throw error;
            }
        }
        const game = await gameRequest("sessions", "POST");
        sessionId = game.sessionId;
        history.replaceState({ ...history.state, aichessGameId: sessionId }, "");
        updateBoard(game);
    } catch (error) {
        statusDisplay.textContent = error.message;
    } finally {
        setBusy(false);
    }
}

async function resetGame() {
    if (busy || !currentGame) return;
    setBusy(true);
    try {
        updateBoard(await gameRequest("reset", "POST"));
    } catch (error) {
        statusDisplay.textContent = error.message;
    } finally {
        setBusy(false);
    }
}


board.addEventListener("click", (event) => {
    if (busy || !currentGame || currentGame.gameOver) return;
    let target = event.target;
    if (target.classList.contains("piece")) {
        const pieceColor = target.dataset.piece.charAt(0);

        // If clicking on own piece (White), select it
        if (pieceColor === "w") {
            if (selectedPiece) {
                selectedPiece.classList.remove("selected");
            }
            selectedPiece = target.parentElement;
            selectedPiece.classList.add("selected");
            startPosition = {
                row: parseInt(selectedPiece.dataset.row),
                col: parseInt(selectedPiece.dataset.col),
            };
        }
        // If clicking on opponent piece (Black) AND we have a piece selected, try to capture
        else if (selectedPiece && pieceColor === "b") {
            const endPosition = {
                row: parseInt(target.parentElement.dataset.row),
                col: parseInt(target.parentElement.dataset.col),
            };
            movePiece(startPosition, endPosition);
        }
    } else if (target.classList.contains("cell") && selectedPiece) {
        const endPosition = {
            row: parseInt(target.dataset.row),
            col: parseInt(target.dataset.col),
        };
        movePiece(startPosition, endPosition);
    }
});

loadGame();
