import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { createCopilotSessionConfig } from "../src/copilot.js";

function createFakeClient({ responseError, startError } = {}) {
  const state = {
    startCalls: 0,
    createCalls: 0,
    deletedSessions: [],
    sessions: [],
    startError,
    responseError,
  };

  const client = {
    async start() {
      state.startCalls += 1;
      if (state.startError) {
        throw state.startError;
      }
    },
    async createSession(config) {
      state.createCalls += 1;
      const listeners = new Map();
      const session = {
        config,
        prompts: [],
        on(eventName, handler) {
          listeners.set(eventName, handler);
          return () => listeners.delete(eventName);
        },
        async sendAndWait({ prompt }) {
          session.prompts.push(prompt);
          if (state.responseError) {
            throw state.responseError;
          }
          const content = `Resposta: ${prompt}`;
          listeners.get("assistant.message_delta")?.({
            data: { deltaContent: content },
          });
          return { data: { content } };
        },
        async abort() {},
        async disconnect() {
          session.disconnected = true;
        },
      };
      state.sessions.push(session);
      return session;
    },
    async deleteSession(sessionId) {
      state.deletedSessions.push(sessionId);
    },
  };

  return { client, state };
}

async function startApp(t, fakeClient) {
  const app = createApp({
    client: fakeClient.client,
    createSessionConfig: (conversationId) => ({ sessionId: conversationId }),
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await app.locals.chatService.close();
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function postChat(baseUrl, conversationId, message) {
  return fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, message }),
  });
}

function parseEvents(body) {
  return body
    .trim()
    .split(/\r?\n\r?\n/)
    .map((frame) => frame.split(/\r?\n/).find((line) => line.startsWith("data:")))
    .filter(Boolean)
    .map((line) => JSON.parse(line.slice(5).trim()));
}

test("streams incremental answers and preserves the same session for follow-ups", async (t) => {
  const fake = createFakeClient();
  const baseUrl = await startApp(t, fake);

  const first = await postChat(baseUrl, "conversation-1", "O que é uma closure?");
  const firstEvents = parseEvents(await first.text());
  const second = await postChat(baseUrl, "conversation-1", "Me dê um exemplo");
  const secondEvents = parseEvents(await second.text());

  assert.deepEqual(firstEvents.map((event) => event.type), ["meta", "delta", "done"]);
  assert.deepEqual(secondEvents[0], {
    type: "meta",
    usedQuestions: 2,
    questionLimit: 10,
  });
  assert.equal(fake.state.startCalls, 1);
  assert.equal(fake.state.createCalls, 1);
  assert.deepEqual(fake.state.sessions[0].prompts, [
    "O que é uma closure?",
    "Me dê um exemplo",
  ]);
});

test("rejects questions longer than 1000 Unicode characters before contacting Copilot", async (t) => {
  const fake = createFakeClient();
  const baseUrl = await startApp(t, fake);
  const response = await postChat(baseUrl, "conversation-long", "🙂".repeat(1001));
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error.code, "message_too_long");
  assert.equal(fake.state.startCalls, 0);
  assert.equal(fake.state.createCalls, 0);
});

test("accepts a question of exactly 1000 Unicode characters", async (t) => {
  const fake = createFakeClient();
  const baseUrl = await startApp(t, fake);
  const message = "🙂".repeat(1000);
  const response = await postChat(baseUrl, "conversation-boundary", message);

  assert.equal(response.status, 200);
  await response.text();
  assert.equal(fake.state.sessions[0].prompts[0], message);
});

test("configures Copilot with Auto and no computer-access tools", async () => {
  const config = createCopilotSessionConfig("conversation-safe");

  assert.equal(config.model, "auto");
  assert.deepEqual(config.tools, []);
  assert.deepEqual(config.availableTools, []);
  assert.deepEqual(config.mcpServers, {});
  assert.deepEqual(await config.onPermissionRequest(), {
    kind: "reject",
    feedback: "O acesso a ferramentas está desabilitado neste aplicativo.",
  });
});

test("allows at most ten questions per conversation", async (t) => {
  const fake = createFakeClient();
  const baseUrl = await startApp(t, fake);

  for (let index = 1; index <= 10; index += 1) {
    const response = await postChat(baseUrl, "conversation-limit", `Pergunta ${index}`);
    assert.equal(response.status, 200);
    await response.text();
  }

  const blocked = await postChat(baseUrl, "conversation-limit", "Pergunta 11");
  const body = await blocked.json();
  assert.equal(blocked.status, 429);
  assert.equal(body.error.code, "conversation_limit");
  assert.equal(fake.state.sessions[0].prompts.length, 10);
});

test("rejects a second concurrent response in the same conversation", async (t) => {
  let releaseResponse;
  const fake = createFakeClient();
  const originalCreateSession = fake.client.createSession;
  fake.client.createSession = async (...args) => {
    const session = await originalCreateSession(...args);
    session.sendAndWait = () =>
      new Promise((resolve) => {
        releaseResponse = () => resolve({ data: { content: "Concluído" } });
      });
    return session;
  };
  const baseUrl = await startApp(t, fake);

  const firstResponsePromise = postChat(baseUrl, "conversation-busy", "Primeira");
  while (!releaseResponse) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const secondResponse = await postChat(baseUrl, "conversation-busy", "Segunda");
  const secondBody = await secondResponse.json();
  assert.equal(secondResponse.status, 409);
  assert.equal(secondBody.error.code, "conversation_busy");

  releaseResponse();
  const firstResponse = await firstResponsePromise;
  assert.equal(firstResponse.status, 200);
  await firstResponse.text();
});

test("reports authentication, plan, quota, and network failures clearly", async (t) => {
  const cases = [
    ["Not logged in: run /login", "authentication_required"],
    ["No active Copilot plan", "plan_required"],
    ["Copilot usage quota exceeded", "quota_exceeded"],
    ["Network connection timed out", "network_error"],
  ];

  for (const [message, expectedCode] of cases) {
    const fake = createFakeClient({ responseError: new Error(message) });
    const baseUrl = await startApp(t, fake);
    const response = await postChat(baseUrl, `conversation-${expectedCode}`, "Pergunta");
    const events = parseEvents(await response.text());
    const errorEvent = events.find((event) => event.type === "error");

    assert.equal(response.status, 200);
    assert.equal(errorEvent.error.code, expectedCode);
    assert.ok(errorEvent.error.message.length > 0);
  }
});

test("deletes and disconnects the SDK session when a conversation ends", async (t) => {
  const fake = createFakeClient();
  const baseUrl = await startApp(t, fake);
  const conversationId = "conversation-delete";

  const chat = await postChat(baseUrl, conversationId, "Pergunta");
  await chat.text();
  const deleted = await fetch(`${baseUrl}/api/chat/${conversationId}`, {
    method: "DELETE",
  });

  assert.equal(deleted.status, 204);
  assert.equal(fake.state.sessions[0].disconnected, true);
  assert.deepEqual(fake.state.deletedSessions, [conversationId]);
});

test("maps a missing CLI login during startup to a clear error", async (t) => {
  const fake = createFakeClient({ startError: new Error("Authentication required") });
  const baseUrl = await startApp(t, fake);
  const response = await postChat(baseUrl, "conversation-login", "Pergunta");
  const events = parseEvents(await response.text());

  assert.equal(events.find((event) => event.type === "error").error.code, "authentication_required");
  assert.equal(fake.state.createCalls, 0);
});
