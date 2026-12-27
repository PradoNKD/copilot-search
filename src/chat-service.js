export const MAX_MESSAGE_CHARACTERS = 1000;
export const MAX_QUESTIONS_PER_CONVERSATION = 10;

const ERROR_DETAILS = {
  invalid_request: {
    status: 400,
    message: "Informe uma pergunta válida.",
  },
  invalid_conversation: {
    status: 400,
    message: "O identificador da conversa é inválido.",
  },
  message_too_long: {
    status: 400,
    message: `A pergunta deve ter no máximo ${MAX_MESSAGE_CHARACTERS} caracteres.`,
  },
  conversation_busy: {
    status: 409,
    message: "Aguarde a resposta atual ou pare-a antes de enviar outra pergunta.",
  },
  conversation_limit: {
    status: 429,
    message: `Esta conversa atingiu o limite de ${MAX_QUESTIONS_PER_CONVERSATION} perguntas. Inicie uma nova conversa.`,
  },
  authentication_required: {
    status: 401,
    message: "Entre no Copilot CLI com /login e tente novamente.",
  },
  plan_required: {
    status: 403,
    message: "Sua conta precisa de um plano Copilot ativo para responder.",
  },
  quota_exceeded: {
    status: 429,
    message: "A cota do Copilot foi atingida. Tente novamente mais tarde.",
  },
  network_error: {
    status: 502,
    message: "Não foi possível conectar ao Copilot. Verifique sua conexão e tente novamente.",
  },
  copilot_error: {
    status: 502,
    message: "O Copilot não conseguiu responder. Tente novamente.",
  },
};

export class ChatServiceError extends Error {
  constructor(code) {
    const details = ERROR_DETAILS[code];
    super(details.message);
    this.name = "ChatServiceError";
    this.code = code;
    this.status = details.status;
  }
}

export function getPublicError(error) {
  if (error instanceof ChatServiceError) {
    return { code: error.code, message: error.message };
  }
  return {
    code: "copilot_error",
    message: ERROR_DETAILS.copilot_error.message,
  };
}

export function classifyCopilotError(error) {
  const text = [
    error?.message,
    error?.code,
    error?.status,
    error?.statusCode,
    error?.cause?.message,
  ]
    .filter((value) => value !== undefined && value !== null)
    .join(" ")
    .toLowerCase();

  if (/quota|rate.?limit|usage.?limit|too many requests|\b429\b/.test(text)) {
    return new ChatServiceError("quota_exceeded");
  }
  if (/no active plan|plan required|subscription|entitlement|copilot plan|\b403\b/.test(text)) {
    return new ChatServiceError("plan_required");
  }
  if (/not logged|not authenticated|unauthori[sz]ed|authentication required|sign.?in|login|\b401\b/.test(text)) {
    return new ChatServiceError("authentication_required");
  }
  if (/network|fetch failed|econn|socket|connection|timed? ?out|timeout|eai_again|enotfound/.test(text)) {
    return new ChatServiceError("network_error");
  }
  return new ChatServiceError("copilot_error");
}

function validateConversationId(conversationId) {
  if (
    typeof conversationId !== "string" ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(conversationId)
  ) {
    throw new ChatServiceError("invalid_conversation");
  }
}

function validateMessage(message) {
  if (typeof message !== "string" || message.trim().length === 0) {
    throw new ChatServiceError("invalid_request");
  }
  if ([...message].length > MAX_MESSAGE_CHARACTERS) {
    throw new ChatServiceError("message_too_long");
  }
}

export function createChatService({ client, createSessionConfig }) {
  const conversations = new Map();
  let startPromise;

  function getOrCreateConversation(conversationId) {
    let conversation = conversations.get(conversationId);
    if (!conversation) {
      conversation = {
        id: conversationId,
        session: null,
        sessionPromise: null,
        questionCount: 0,
        busy: false,
        deleted: false,
        controller: null,
        activeRequest: null,
      };
      conversations.set(conversationId, conversation);
    }
    return conversation;
  }

  function reserve(conversationId, message) {
    validateConversationId(conversationId);
    validateMessage(message);

    const conversation = conversations.get(conversationId);
    if (conversation?.busy) {
      throw new ChatServiceError("conversation_busy");
    }
    if (
      conversation &&
      conversation.questionCount >= MAX_QUESTIONS_PER_CONVERSATION
    ) {
      throw new ChatServiceError("conversation_limit");
    }

    const reservedConversation =
      conversation ?? getOrCreateConversation(conversationId);
    reservedConversation.busy = true;
    reservedConversation.deleted = false;
    reservedConversation.controller = new AbortController();
    let finishRequest;
    reservedConversation.activeRequest = new Promise((resolve) => {
      finishRequest = resolve;
    });

    return {
      conversation: reservedConversation,
      message,
      finishRequest,
    };
  }

  async function ensureClientStarted() {
    if (!startPromise) {
      startPromise = client.start().catch((error) => {
        startPromise = null;
        throw classifyCopilotError(error);
      });
    }
    await startPromise;
  }

  async function ensureSession(conversation) {
    if (conversation.session) {
      return conversation.session;
    }
    if (!conversation.sessionPromise) {
      conversation.sessionPromise = (async () => {
        await ensureClientStarted();
        const session = await client.createSession(
          createSessionConfig(conversation.id),
        );
        conversation.session = session;
        return session;
      })().catch((error) => {
        conversation.sessionPromise = null;
        throw error instanceof ChatServiceError
          ? error
          : classifyCopilotError(error);
      });
    }
    return conversation.sessionPromise;
  }

  async function respond(reservation, emit, requestSignal) {
    const { conversation, message, finishRequest } = reservation;
    const controller = conversation.controller;
    const signal = controller.signal;
    let unsubscribe;
    let onRequestAbort;

    const abort = () => {
      if (!signal.aborted) {
        controller.abort();
      }
    };

    if (requestSignal) {
      onRequestAbort = abort;
      if (requestSignal.aborted) {
        abort();
      } else {
        requestSignal.addEventListener("abort", onRequestAbort, { once: true });
      }
    }

    signal.addEventListener(
      "abort",
      () => {
        if (conversation.session) {
          void conversation.session.abort().catch((error) => {
            console.error("Não foi possível parar a sessão do Copilot:", error);
          });
        }
      },
      { once: true },
    );

    try {
      const session = await ensureSession(conversation);
      signal.throwIfAborted();

      conversation.questionCount += 1;
      emit({
        type: "meta",
        usedQuestions: conversation.questionCount,
        questionLimit: MAX_QUESTIONS_PER_CONVERSATION,
      });

      let streamedText = "";
      unsubscribe = session.on("assistant.message_delta", (event) => {
        const delta = event?.data?.deltaContent;
        if (typeof delta === "string" && delta.length > 0 && !signal.aborted) {
          streamedText += delta;
          emit({ type: "delta", content: delta });
        }
      });

      const result = await session.sendAndWait({ prompt: message }, 120_000);
      signal.throwIfAborted();
      const completeText = result?.data?.content;
      if (typeof completeText === "string" && streamedText.length === 0) {
        emit({ type: "delta", content: completeText });
      }
      emit({ type: "done" });
    } catch (error) {
      if (signal.aborted) {
        emit({ type: "stopped" });
      } else {
        throw error instanceof ChatServiceError
          ? error
          : classifyCopilotError(error);
      }
    } finally {
      unsubscribe?.();
      if (requestSignal && onRequestAbort) {
        requestSignal.removeEventListener("abort", onRequestAbort);
      }
      conversation.busy = false;
      conversation.controller = null;
      conversation.activeRequest = null;
      finishRequest();
    }
  }

  async function removeConversation(conversationId) {
    validateConversationId(conversationId);
    const conversation = conversations.get(conversationId);
    if (!conversation) {
      return;
    }

    conversation.deleted = true;
    conversations.delete(conversationId);
    conversation.controller?.abort();
    if (conversation.activeRequest) {
      await conversation.activeRequest;
    }
    let session = conversation.session;
    if (!session && conversation.sessionPromise) {
      try {
        session = await conversation.sessionPromise;
      } catch {
        return;
      }
    }
    if (session) {
      await session.disconnect();
      await client.deleteSession(conversationId);
    }
  }

  async function close() {
    await Promise.all(
      [...conversations.keys()].map((id) => removeConversation(id)),
    );
  }

  return {
    reserve,
    respond,
    removeConversation,
    close,
    getQuestionCount(conversationId) {
      return conversations.get(conversationId)?.questionCount ?? 0;
    },
  };
}
