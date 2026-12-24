// =========================================================
// データ格納・設定・状態
// =========================================================
let characterMap = {};     // { "作者1": ["キャラ1", ...], ... }
let percentMap = {};         // { "作者1": 16, ... }
let cdataMap = {};             // { "キャラ1": { pronun: "...", image: "c1.png" }, ... }
let authorList = [];
let charToAuthor = {};     // { "キャラ1": "作者1", ... }
let allCharacters = [];

const MODE_INFO = {
    "name-to-author": { label: "名前 ⇒ 作者", prompt: "この子の作者はだれ？" },
    "name-to-image":    { label: "名前 ⇒ 画像", prompt: "この子の顔は？" },
    "image-to-name":    { label: "画像 ⇒ 名前", prompt: "この子の名前は？" },
};

const TIME_LIMIT_SEC = 15;
const BONUS_THRESHOLD_SEC = 12; // 残り12秒まで +2pt

const state = {
    mode: "name-to-author",
    timeMode: "normal", // "normal" | "none"
    totalQuestions: 10,
    currentIndex: 0,
    score: 0,
    questions: [],
    history: [],
    timerId: null,
    remainingSec: TIME_LIMIT_SEC,
    answered: false,
};

// =========================================================
// 初期化（JSON読み込み）
// =========================================================
async function loadGameData() {
    const [charRes, randRes, cdataRes] = await Promise.all([
        fetch("character.json"),
        fetch("randomize.json"),
        fetch("cdata.json"),
    ]);

    const charJson = await charRes.json();
    const randJson = await randRes.json();
    cdataMap = await cdataRes.json();

    characterMap = charJson.character || {};
    percentMap = randJson.parsent || {};
    authorList = Object.keys(characterMap);

    charToAuthor = {};
    allCharacters = [];
    for (const author of authorList) {
        for (const ch of characterMap[author]) {
            charToAuthor[ch] = author;
            allCharacters.push(ch);
        }
    }
}

function getImagePath(charName) {
    const info = cdataMap[charName];
    const fileName = info && info.image ? info.image : `${charName}.png`;
    return `image/${fileName}`;
}

function getPronun(charName) {
    const info = cdataMap[charName];
    return info && info.pronun ? info.pronun.trim() : "";
}

// =========================================================
// 画面遷移・フェード演出ヘルパー
// =========================================================
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function showScreen(screenId, showHeader = true) {
    const header = document.getElementById("global-header");
    header.classList.toggle("hidden", !showHeader);

    const screens = document.querySelectorAll(".screen");
    const current = document.querySelector(".screen.active");
    if (current) {
        current.classList.remove("visible");
        await sleep(250);
        current.classList.remove("active");
    }

    const next = document.getElementById(screenId);
    next.classList.add("active");
    // 次フレームで visible を付けて確実にフェードインさせる
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            next.classList.add("visible");
        });
    });
}

// 枠からはみ出すテキストのフォントサイズを自動縮小
function autoFitText(el, maxPx = 36, minPx = 14) {
    if (!el) return;
    let size = maxPx;
    el.style.fontSize = `${size}px`;
    const parent = el.closest(".question-text-box, .choice-btn");
    if (!parent) return;

    const limitWidth = parent.clientWidth - 32;
    while (el.scrollWidth > limitWidth && size > minPx) {
        size -= 1;
        el.style.fontSize = `${size}px`;
    }
}

function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

// =========================================================
// 問題と選択肢の生成ロジック
// =========================================================
function pickWeightedAuthor(availableAuthors) {
    const totalWeight = availableAuthors.reduce(
        (sum, a) => sum + (Number(percentMap[a]) || 0),
        0
    );
    if (totalWeight <= 0) return pickRandom(availableAuthors);

    let r = Math.random() * totalWeight;
    for (const author of availableAuthors) {
        r -= Number(percentMap[author]) || 0;
        if (r <= 0) return author;
    }
    return availableAuthors[availableAuthors.length - 1];
}

function generateQuestions(count) {
    const usedChars = new Set();
    const questions = [];

    for (let i = 0; i < count; i++) {
        // まだ未使用のキャラが残っている作者のみ対象
        const availableAuthors = authorList.filter((a) =>
            characterMap[a].some((c) => !usedChars.has(c))
        );
        if (availableAuthors.length === 0) break;

        const chosenAuthor = pickWeightedAuthor(availableAuthors);
        const candidates = characterMap[chosenAuthor].filter((c) => !usedChars.has(c));
        const chosenChar = pickRandom(candidates);
        usedChars.add(chosenChar);

        const choices = buildChoices(chosenAuthor, chosenChar);
        questions.push({
            char: chosenChar,
            author: chosenAuthor,
            choices,
        });
    }
    return questions;
}

function buildChoices(correctAuthor, correctChar) {
    if (state.mode === "name-to-author") {
       // 正解の作者1 + 残りの作者から重複なしでランダム3
        const others = shuffle(authorList.filter((a) => a !== correctAuthor));
        const selected = [correctAuthor, ...others.slice(0, 3)];
        return shuffle(selected);
    }

    // 名前⇒画像 / 画像⇒名前 の場合
    // ・正解のキャラ1
    // ・残り3つは「randomize.json の確率表で作者を決定 → その作者のキャラからランダムに1人」を繰り返す
    // （同じ作者が複数回選ばれてもOK、ただし同じキャラの重複はNG）
    const chosenSet = new Set([correctChar]);

    let guard = 0; // 万が一の無限ループ防止
    while (chosenSet.size < 4 && guard < 100) {
        guard += 1;

        // まだ選ばれていないキャラが1人以上いる作者だけを対象に確率抽選
        const availableAuthors = authorList.filter((a) =>
            (characterMap[a] || []).some((c) => !chosenSet.has(c))
        );
        if (availableAuthors.length === 0) break;

        const pickedAuthor = pickWeightedAuthor(availableAuthors);
        const candidates = (characterMap[pickedAuthor] || []).filter(
            (c) => !chosenSet.has(c)
        );
        if (candidates.length > 0) {
            chosenSet.add(pickRandom(candidates));
        }
    }

    // もし念のため4つ未満だった場合の保険（全キャラから補充）
    while (chosenSet.size < 4) {
        const remaining = allCharacters.filter((c) => !chosenSet.has(c));
        if (remaining.length === 0) break;
        chosenSet.add(pickRandom(remaining));
    }

    return shuffle([...chosenSet]);
}

// =========================================================
// カウントダウン → クイズ進行
// =========================================================
async function startCountdown() {
    await showScreen("screen-countdown", false);
    const el = document.getElementById("countdown-number");
    const steps = [
        { text: "3", color: "#ff7eb6" },
        { text: "2", color: "#ffbe4f" },
        { text: "1", color: "#52c46a" },
    ];

    for (const step of steps) {
        el.textContent = step.text;
        el.style.color = step.color;
        el.style.animation = "none";
        void el.offsetWidth; // アニメーション再再生
        el.style.animation = "popCount 0.9s ease forwards";
        await sleep(920);
    }

    state.currentIndex = 0;
    state.score = 0;
    state.history = [];
    state.questions = generateQuestions(state.totalQuestions);

    await showScreen("screen-quiz", false);
    renderQuestion();
}

function stopTimer() {
    if (state.timerId) {
        clearInterval(state.timerId);
        state.timerId = null;
    }
}

function updateTimerUI() {
    const bar = document.getElementById("timer-bar");
    const text = document.getElementById("timer-text");
    const clock = text.parentElement;

    const ratio = Math.max(0, state.remainingSec / TIME_LIMIT_SEC);
    bar.style.width = `${ratio * 100}%`;
    text.textContent = Math.ceil(state.remainingSec);

    if (state.remainingSec >= BONUS_THRESHOLD_SEC) {
        bar.style.backgroundColor = "#4fa8ff";
        clock.style.color = "#2f8be6";
    } else if (state.remainingSec > 5) {
        bar.style.backgroundColor = "#ffbe4f";
        clock.style.color = "#d68d00";
    } else {
        bar.style.backgroundColor = "#ef5b6c";
        clock.style.color = "#d94153";
    }
}

function startTimer() {
    stopTimer();
    const timerArea = document.getElementById("timer-area");
    if (state.timeMode === "none") {
        timerArea.classList.add("hidden");
        return;
    }

    timerArea.classList.remove("hidden");
    state.remainingSec = TIME_LIMIT_SEC;
    updateTimerUI();

    const startTime = Date.now();
    state.timerId = setInterval(() => {
        const elapsed = (Date.now() - startTime) / 1000;
        state.remainingSec = Math.max(0, TIME_LIMIT_SEC - elapsed);
        updateTimerUI();

        if (state.remainingSec <= 0) {
            stopTimer();
            handleAnswer(null); // 時間切れ
        }
    }, 50);
}

async function renderQuestion() {
    const qContent = document.getElementById("question-content");
    const choicesEl = document.getElementById("choices-container");

    qContent.classList.add("is-fading");
    choicesEl.classList.add("is-fading");
    await sleep(220);

    state.answered = false;
    const q = state.questions[state.currentIndex];
    const info = MODE_INFO[state.mode];

    document.getElementById("q-number").textContent = `Q${state.currentIndex + 1}`;
    document.getElementById("q-prompt").textContent = info.prompt;

    const scoreEl = document.getElementById("score-display");
    scoreEl.textContent = state.timeMode === "none" ? "練習モード" : `${state.score}pt`;

    // 正解表示を隠す
    document.getElementById("answer-reveal").classList.add("hidden");

    // 問題エリア描画
    const qTextBox = document.getElementById("question-text-box");
    const qImageBox = document.getElementById("question-image-box");

    if (state.mode === "image-to-name") {
        qTextBox.classList.add("hidden");
        qImageBox.classList.remove("hidden");
        const img = document.getElementById("question-image");
        img.src = getImagePath(q.char);
        img.alt = "キャラクター画像";
    } else {
        qImageBox.classList.add("hidden");
        qTextBox.classList.remove("hidden");
        const qName = document.getElementById("question-name");
        const qRt = document.getElementById("question-rt");
        qName.textContent = q.char;
        qRt.textContent = getPronun(q.char);
        autoFitText(qName, 38, 16);
    }

    // 選択肢描画
    choicesEl.innerHTML = "";
    const isImageChoices = state.mode === "name-to-image";
    choicesEl.classList.toggle("grid-mode", isImageChoices);

    q.choices.forEach((choiceValue) => {
        const btn = document.createElement("button");
        btn.className = "choice-btn";
        btn.dataset.value = choiceValue;

        if (isImageChoices) {
            btn.classList.add("image-choice");
            const img = document.createElement("img");
            img.src = getImagePath(choiceValue);
            img.alt = "選択肢画像";
            btn.appendChild(img);
        } else {
            const span = document.createElement("span");
            span.className = "autofit-text";
            span.textContent = choiceValue;
            btn.appendChild(span);
        }

        btn.addEventListener("click", () => handleAnswer(choiceValue));
        choicesEl.appendChild(btn);

        if (!isImageChoices) {
            requestAnimationFrame(() => autoFitText(btn.querySelector(".autofit-text"), 22, 12));
        }
    });

    qContent.classList.remove("is-fading");
    choicesEl.classList.remove("is-fading");

    startTimer();
}

function showFeedback(isCorrect) {
    const overlay = document.getElementById("feedback-overlay");
    const text = document.getElementById("feedback-text");

    overlay.classList.remove("hidden", "is-correct", "is-wrong");
    text.textContent = isCorrect ? "正解！" : "不正解…";
    overlay.classList.add(isCorrect ? "is-correct" : "is-wrong");

    overlay.style.animation = "none";
    void overlay.offsetWidth;
    overlay.style.animation = "feedbackPop 0.9s ease forwards";

    setTimeout(() => overlay.classList.add("hidden"), 950);
}

async function handleAnswer(selectedValue) {
    if (state.answered) return;
    state.answered = true;
    stopTimer();

    const q = state.questions[state.currentIndex];
    const correctValue = state.mode === "name-to-author" ? q.author : q.char;
    const isCorrect = selectedValue === correctValue;

    // スコア計算
    let earned = 0;
    if (isCorrect && state.timeMode === "normal") {
        earned = state.remainingSec >= BONUS_THRESHOLD_SEC ? 2 : 1;
        state.score += earned;
        document.getElementById("score-display").textContent = `${state.score}pt`;
    }

    // ボタンの色付け & 無効化
    document.querySelectorAll(".choice-btn").forEach((btn) => {
        btn.disabled = true;
        const val = btn.dataset.value;
        if (val === correctValue) {
            btn.classList.add("correct");
        } else if (selectedValue !== null && val === selectedValue) {
            btn.classList.add("wrong");
        }
    });

    // A.○○ 表示（キャラ名の場合は読み仮名も表示）
    const reveal = document.getElementById("answer-reveal");
    document.getElementById("answer-name").textContent = correctValue;
    document.getElementById("answer-rt").textContent =
        state.mode === "name-to-author" ? "" : getPronun(correctValue);
    reveal.classList.remove("hidden");

    showFeedback(isCorrect);

    // 履歴記録
    state.history.push({
        number: state.currentIndex + 1,
        char: q.char,
        author: q.author,
        selectedValue: selectedValue,
        correctValue,
        isCorrect,
        earned,
    });

    await sleep(2200);

    state.currentIndex += 1;
    if (state.currentIndex < state.questions.length) {
        renderQuestion();
    } else {
        showResult();
    }
}

// =========================================================
// リザルト画面
// =========================================================
async function showResult() {
    document.getElementById("result-mode").textContent = MODE_INFO[state.mode].label;
    document.getElementById("result-count").textContent = `${state.questions.length}問`;

    const scoreLabel = document.getElementById("result-score-label");
    const scoreEl = document.getElementById("result-score");

    if (state.timeMode === "none") {
        const correctCount = state.history.filter((h) => h.isCorrect).length;
        scoreLabel.textContent = "正解数（制限時間なし）";
        scoreEl.innerHTML = `${correctCount}<span> / ${state.questions.length}</span>`;
    } else {
        scoreLabel.textContent = "獲得スコア";
        scoreEl.innerHTML = `${state.score}<span>pt</span>`;
    }

    const list = document.getElementById("result-list");
    list.innerHTML = "";
    for (const item of state.history) {
        const row = document.createElement("div");
        row.className = `result-item ${item.isCorrect ? "ok" : "ng"}`;
    
        const userAnswerText =
            item.selectedValue === null ? "時間切れ" : item.selectedValue;
        const ptText =
            state.timeMode === "normal" ? ` (+${item.earned}pt)` : "";

        row.innerHTML = `
            <div class="result-item-left">
                <img class="result-thumb" src="${getImagePath(item.char)}" alt="${item.char}">
                <div class="result-info">
                    <div><strong>Q${item.number}. ${item.char}</strong> 回答：${userAnswerText}</div>
                    <div>A.${item.correctValue}${ptText}</div>
                </div>
            </div>
            <div class="result-mark">${item.isCorrect ? "◯" : "✕"}</div>
        `;
        list.appendChild(row);
    }

    await showScreen("screen-result", true);
}

// =========================================================
// イベントリスナー登録
// =========================================================
function bindEvents() {
    // ホーム：モード選択
    document.querySelectorAll(".mode-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            state.mode = btn.dataset.mode;
            document.getElementById("selected-mode-label").textContent = MODE_INFO[state.mode].label;
            showScreen("screen-settings", true);
        });
    });

    // セッティング：制限時間
    document.querySelectorAll("#time-mode-group .chip-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("#time-mode-group .chip-btn").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            state.timeMode = btn.dataset.time;
            document.getElementById("time-note").textContent =
                state.timeMode === "normal"
                    ? "残り12秒までに正解で +2pt、0秒までで +1pt！"
                    : "じっくり考えられるモードです（スコアは計算しません）";
        });
    });

    // セッティング：出題数
    document.querySelectorAll("#count-group .chip-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("#count-group .chip-btn").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            state.totalQuestions = Number(btn.dataset.count);
        });
    });

    document.getElementById("btn-back-home").addEventListener("click", () => showScreen("screen-home", true));
    document.getElementById("btn-start-quiz").addEventListener("click", startCountdown);
    document.getElementById("btn-retry").addEventListener("click", startCountdown);
    document.getElementById("btn-result-home").addEventListener("click", () => showScreen("screen-home", true));
}

// 起動処理
window.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    try {
        await loadGameData();
    } catch (err) {
        console.error("JSONの読み込みに失敗しました:", err);
        alert("character.json / randomize.json / cdata.json の読み込みに失敗しました。GitHub Pages またはローカルサーバー経由で開いてください。");
    }
    showScreen("screen-home", true);
});