import { renderMarkdown } from "./markdown.js";

const searchForm = document.querySelector("#searchForm");
const questionInput = document.querySelector("#questionInput");
const searchButton = document.querySelector("#searchButton");
const luckyButton = document.querySelector("#luckyButton");
const stopButton = document.querySelector("#stopButton");
const newChatButton = document.querySelector("#newChatButton");
const topbar = document.querySelector("#topbar");
const initialSearch = document.querySelector("#initialSearch");
const searchDock = document.querySelector("#searchDock");
const landing = document.querySelector("#landing");
const conversation = document.querySelector("#conversation");
const messages = document.querySelector("#messages");
const answerStatus = document.querySelector("#answerStatus");
const usageCount = document.querySelector("#usageCount");
const brandLink = document.querySelector("#brandLink");
const appNotice = document.querySelector("#appNotice");

const luckyQuestions = [
  "O que é uma closure em JavaScript?",
  "Por que o céu parece azul?",
  "Como funciona a fotossíntese?",
  "Qual é a diferença entre HTTP e HTTPS?",
  "Explique a recursão com um exemplo simples.",
];

let conversationId = crypto.randomUUID();
let activeRequest = null;
let isConversationStarted = false;

function addUserMessage(text) {
  const node = document.createElement("div");
  node.className = "message message--user";
  node.textContent = text;
  messages.append(node);
}

function addAssistantMessage() {
  const node = document.createElement("article");
  node.className = "message message--assistant";
  node.dataset.rawMarkdown = "";
  messages.append(node);
  return node;
}

function setBusy(busy) {
  questionInput.disabled = busy;
  searchButton.hidden = busy;
  luckyButton.hidden = busy;
  stopButton.hidden = !busy;
  if (busy) {
    answerStatus.dataset.state = "loading";
    answerStatus.textContent = "Pensando...";
  }
}

function showConversation() {
  if (isConversationStarted) {
    return;
  }
  isConversationStarted = true;
  landing.hidden = true;
  topbar.hidden = false;
  conversation.hidden = false;
  searchDock.append(searchForm);
  questionInput.placeholder = "Continue a conversa";
}

function setError(message) {
  answerStatus.dataset.state = "error";
  answerStatus.textContent = message;
}

function setNotice(message) {
  appNotice.textContent = message;
  appNotice.hidden = !message;
}

async function readEventStream(response, assistantMessage) {
  if (!response.body) {
    throw new Error("O navegador não conseguiu abrir a resposta em streaming.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith("data:"));
      if (!dataLine) {
        continue;
      }
      const event = JSON.parse(dataLine.slice(5).trim());
      if (event.type === "meta") {
        usageCount.textContent = `${event.usedQuestions}/${event.questionLimit}`;
      } else if (event.type === "delta") {
        assistantMessage.dataset.rawMarkdown += event.content;
        assistantMessage.innerHTML = renderMarkdown(assistantMessage.dataset.rawMarkdown);
      } else if (event.type === "error") {
        throw new Error(event.error.message);
      } else if (event.type === "stopped") {
        return false;
      }
    }
    if (done) {
      break;
    }
  }
  return true;
}

async function askQuestion(question) {
  const text = question.trim();
  if (!text || activeRequest) {
    return;
  }
  if ([...text].length > 1000) {
    setNotice("A pergunta deve ter no máximo 1000 caracteres.");
    questionInput.focus();
    return;
  }

  setNotice("");
  showConversation();
  questionInput.value = "";
  addUserMessage(text);
  const assistantMessage = addAssistantMessage();
  const controller = new AbortController();
  const requestConversationId = conversationId;
  activeRequest = controller;
  setBusy(true);
  answerStatus.scrollIntoView({ block: "nearest" });

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: requestConversationId, message: text }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error?.message ?? "Não foi possível enviar a pergunta.");
    }
    const completed = await readEventStream(response, assistantMessage);
    if (requestConversationId === conversationId) {
      answerStatus.dataset.state = "";
      answerStatus.textContent = completed ? "Resposta concluída." : "Resposta interrompida.";
    }
  } catch (error) {
    if (requestConversationId === conversationId) {
      if (error.name === "AbortError") {
        answerStatus.dataset.state = "";
        answerStatus.textContent = "Resposta interrompida.";
      } else {
        setError(error.message || "Não foi possível concluir a resposta.");
      }
    }
  } finally {
    if (activeRequest === controller) {
      activeRequest = null;
      setBusy(false);
      questionInput.focus({ preventScroll: true });
    }
  }
}

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void askQuestion(questionInput.value);
});

luckyButton.addEventListener("click", () => {
  const question = luckyQuestions[Math.floor(Math.random() * luckyQuestions.length)];
  void askQuestion(question);
});

stopButton.addEventListener("click", () => {
  activeRequest?.abort();
});

newChatButton.addEventListener("click", async () => {
  activeRequest?.abort();
  const previousConversationId = conversationId;
  conversationId = crypto.randomUUID();
  isConversationStarted = false;
  messages.replaceChildren();
  usageCount.textContent = "0/10";
  questionInput.value = "";
  questionInput.placeholder = "Pergunte qualquer coisa";
  initialSearch.append(searchForm);
  topbar.hidden = true;
  conversation.hidden = true;
  landing.hidden = false;
  answerStatus.dataset.state = "";
  answerStatus.textContent = "";
  setNotice("");
  try {
    const response = await fetch(`/api/chat/${encodeURIComponent(previousConversationId)}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error?.message ?? "Falha ao encerrar a sessão anterior.");
    }
  } catch (error) {
    setNotice(`A conversa foi reiniciada, mas a sessão anterior não pôde ser encerrada: ${error.message}`);
  }
  questionInput.focus({ preventScroll: true });
});

brandLink.addEventListener("click", (event) => {
  event.preventDefault();
  newChatButton.click();
});
