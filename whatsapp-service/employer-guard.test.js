// Tests for the /send-employer guard. No network, no WhatsApp connection: the send is a fake.
// Run with: npm test (node --test employer-guard.test.js)

import { test } from "node:test";
import assert from "node:assert/strict";

import { createEmployerSender, EMPLOYER_DAILY_CAP, MAX_DOCUMENT_BYTES } from "./employer-guard.js";

const TOKEN = "test-token";
const PDF_BASE64 = Buffer.from("%PDF-1.4 test").toString("base64");
const GOOD_BODY = {
  to: "+64 21 555 0101",
  message: "Kia ora, my CV is attached.",
  document: { base64: PDF_BASE64, fileName: "CV.pdf", mimetype: "application/pdf" },
};
const AUTH = `Bearer ${TOKEN}`;

// A clock that starts on an NZ morning and can be moved, to test the day boundary.
function clockAt(iso) {
  let current = new Date(iso);
  return {
    now: () => current,
    set: (next) => {
      current = new Date(next);
    },
  };
}

// A fake WhatsApp connection. Each call is recorded; `failures` lists the calls that throw, in
// order (by call number, counting the text and the CV together).
function fakeConnection({ failures = [] } = {}) {
  const calls = [];
  return {
    calls,
    sendMessage: async (jid, content) => {
      calls.push({ jid, content });
      if (failures.includes(calls.length)) throw new Error("the connection dropped");
    },
  };
}

function sender({ enabled = true, token = TOKEN, connection = fakeConnection(), connected = true,
                  clock = clockAt("2026-11-28T10:00:00+13:00") } = {}) {
  return {
    connection,
    clock,
    send: createEmployerSender({
      enabled,
      token,
      sendMessage: connection.sendMessage,
      isConnected: () => connected,
      now: clock.now,
    }),
  };
}

async function post(send, { authorization = AUTH, body = GOOD_BODY } = {}) {
  return send({ authorization, readBody: async () => body });
}

test("the route answers 404 unless WA_EMPLOYER_SEND is on, and sends nothing", async () => {
  const off = sender({ enabled: false });

  const answer = await post(off.send);

  assert.equal(answer.status, 404);
  assert.equal(off.connection.calls.length, 0);
});

test("the route answers 401 for a wrong or missing token, or when no token is configured", async () => {
  const wrong = sender();
  const missing = sender();
  const unconfigured = sender({ token: "" });

  assert.equal((await post(wrong.send, { authorization: "Bearer nope" })).status, 401);
  assert.equal((await post(missing.send, { authorization: null })).status, 401);
  assert.equal((await post(unconfigured.send, { authorization: "Bearer " })).status, 401);
  assert.equal(wrong.connection.calls.length + missing.connection.calls.length
    + unconfigured.connection.calls.length, 0);
});

test("the route answers 400 when a field is missing", async () => {
  const { send } = sender();

  for (const field of ["to", "message", "fileName", "base64"]) {
    const body = structuredClone(GOOD_BODY);
    if (field === "fileName" || field === "base64") {
      body.document[field] = "";
    } else {
      body[field] = "";
    }
    const answer = await post(send, { body });
    assert.equal(answer.status, 400, field);
  }
});

test("the route answers 400 when the document is not a PDF, or is empty or too large", async () => {
  const { send } = sender();
  const notPdf = structuredClone(GOOD_BODY);
  notPdf.document.mimetype = "image/png";
  const empty = structuredClone(GOOD_BODY);
  empty.document.base64 = "";  // no bytes at all: the same answer as a missing field
  const tooBig = structuredClone(GOOD_BODY);
  tooBig.document.base64 = Buffer.alloc(MAX_DOCUMENT_BYTES + 1).toString("base64");

  assert.equal((await post(send, { body: notPdf })).status, 400);
  assert.equal((await post(send, { body: empty })).status, 400);
  assert.equal((await post(send, { body: tooBig })).status, 400);
});

test("the route answers 400 when the body is not JSON or is too large", async () => {
  const { send } = sender();

  const answer = await send({
    authorization: AUTH,
    readBody: async () => {
      throw new Error("not JSON");
    },
  });

  assert.equal(answer.status, 400);
});

test("the route answers 503 when WhatsApp is not linked, and that does not use a slot", async () => {
  const offline = sender({ connected: false });

  for (let attempt = 0; attempt < EMPLOYER_DAILY_CAP; attempt += 1) {
    assert.equal((await post(offline.send)).status, 503);
  }
  assert.equal(offline.connection.calls.length, 0);
});

test("a successful send sends the text, then the CV, and answers 200", async () => {
  const { send, connection } = sender();

  const answer = await post(send);

  assert.deepEqual(answer, { status: 200, body: { ok: true } });
  assert.equal(connection.calls.length, 2);
  assert.deepEqual(connection.calls[0], {
    jid: "64215550101@s.whatsapp.net",
    content: { text: "Kia ora, my CV is attached." },
  });
  assert.equal(connection.calls[1].content.mimetype, "application/pdf");
  assert.equal(connection.calls[1].content.fileName, "CV.pdf");
});

test("the route answers 429 after 5 sends in one NZ day", async () => {
  const { send, connection } = sender();

  for (let sent = 0; sent < EMPLOYER_DAILY_CAP; sent += 1) {
    assert.equal((await post(send)).status, 200, `send ${sent + 1}`);
  }
  const sixth = await post(send);

  assert.equal(sixth.status, 429);
  assert.equal(connection.calls.length, EMPLOYER_DAILY_CAP * 2);
});

test("the cap starts again on the next NZ day", async () => {
  const clock = clockAt("2026-11-28T23:00:00+13:00");
  const { send } = sender({ clock });
  for (let sent = 0; sent < EMPLOYER_DAILY_CAP; sent += 1) {
    await post(send);
  }
  assert.equal((await post(send)).status, 429);

  clock.set("2026-11-29T00:30:00+13:00");

  assert.equal((await post(send)).status, 200);
});

test("when the text send throws the answer is 502, and its slot is kept", async () => {
  const { send, connection } = sender({ connection: fakeConnection({ failures: [1] }) });

  const answer = await post(send);

  assert.equal(answer.status, 502);
  assert.match(answer.body.error, /did not accept the message/);
  assert.equal(connection.calls.length, 1, "the CV is not sent after a failed text");
});

test("five throwing text sends use five slots, so the sixth is refused with 429", async () => {
  const failures = Array.from({ length: EMPLOYER_DAILY_CAP }, (_, index) => index + 1);
  const { send, connection } = sender({ connection: fakeConnection({ failures }) });

  for (let attempt = 0; attempt < EMPLOYER_DAILY_CAP; attempt += 1) {
    assert.equal((await post(send)).status, 502, `attempt ${attempt + 1}`);
  }
  assert.equal((await post(send)).status, 429);
  assert.equal(connection.calls.length, EMPLOYER_DAILY_CAP);
});

test("when the CV send throws the text was sent, the answer is 502, and the slot is kept", async () => {
  const { send, connection } = sender({ connection: fakeConnection({ failures: [2] }) });

  const answer = await post(send);

  assert.equal(answer.status, 502);
  assert.match(answer.body.error, /sent but WhatsApp did not accept the CV/);
  assert.equal(connection.calls.length, 2);
  for (let attempt = 0; attempt < EMPLOYER_DAILY_CAP - 1; attempt += 1) {
    await post(send);
  }
  assert.equal((await post(send)).status, 429, "the failed CV send still used its slot");
});
