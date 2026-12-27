import express from "express";
import { fileURLToPath } from "node:url";
import { createChatService, ChatServiceError, getPublicError } from "./chat-service.js";

const publicDirectory = fileURLToPath(new URL("../public/", import.meta.url));

function sendError(response, error) {
  const details =
    error instanceof ChatServiceError
      ? error
      : new ChatServiceError("invalid_request");
  response.status(details.status).json({
    error: { code: details.code, message: details.message },
  });
}

export function createApp({ client, createSessionConfig }) {
  const app = express();
  const chatService = createChatService({ client, createSessionConfig });

  app.disable("x-powered-by");
  app.use(express.json({ limit: "12kb" }));
  app.use(express.static(publicDirectory));

  app.post("/api/chat", async (request, response) => {
    let reservation;
    try {
      reservation = chatService.reserve(
        request.body?.conversationId,
        request.body?.message,
      );
    } catch (error) {
      sendError(response, error);
      return;
    }

    const controller = new AbortController();
    const cancelIfDisconnected = () => {
      if (!response.writableEnded) {
        controller.abort();
      }
    };
    request.once("aborted", cancelIfDisconnected);
    response.once("close", cancelIfDisconnected);

    response.status(200);
    response.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();

    const emit = (event) => {
      if (!response.destroyed && !response.writableEnded) {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    try {
      await chatService.respond(reservation, emit, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        emit({ type: "error", error: getPublicError(error) });
      }
    } finally {
      request.removeListener("aborted", cancelIfDisconnected);
      response.removeListener("close", cancelIfDisconnected);
      if (!response.writableEnded) {
        response.end();
      }
    }
  });

  app.delete("/api/chat/:id", async (request, response) => {
    try {
      await chatService.removeConversation(request.params.id);
      response.status(204).end();
    } catch (error) {
      sendError(response, error);
    }
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error?.type === "entity.too.large") {
      response.status(413).json({
        error: { code: "request_too_large", message: "A solicitação é muito grande." },
      });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      response.status(400).json({
        error: { code: "invalid_json", message: "O corpo da solicitação não é JSON válido." },
      });
      return;
    }
    response.status(500).json({
      error: { code: "internal_error", message: "Ocorreu um erro interno." },
    });
  });

  app.locals.chatService = chatService;
  return app;
}
