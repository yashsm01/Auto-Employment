// The guard for /send-employer: the only route to numbers other than the linked account's own.
// It answers 404 unless the service was started with WA_EMPLOYER_SEND=on, needs the bearer token,
// checks the message and the PDF, and allows a few sends per NZ day.
//
// This module has no Baileys, no sockets and no process.env reads. server.js passes in the config
// and the live WhatsApp connection, so the module can be tested on its own (see
// employer-guard.test.js).

export const EMPLOYER_DAILY_CAP = 5;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
// A 5 MB PDF is about 6.7 MB as base64, so the employer route allows a larger body.
export const MAX_EMPLOYER_BODY_BYTES = 8 * 1024 * 1024;

const nzDayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" });

// Today's date in NZ time, the key the daily cap is counted under.
export function nzDay(date) {
  return nzDayFormatter.format(date);
}

// Counts the employer sends made today (NZ time). A slot is taken before the text is sent and is
// never given back: once the text may have gone, the slot stays used.
export function createDailyCap({ cap = EMPLOYER_DAILY_CAP, now = () => new Date() } = {}) {
  let day = "";
  let used = 0;
  return {
    // Takes one of today's slots. False when the cap is reached.
    reserve() {
      const today = nzDay(now());
      if (today !== day) {
        day = today;
        used = 0;
      }
      if (used >= cap) return false;
      used += 1;
      return true;
    },
  };
}

// Creates the employer sender. `sendMessage(jid, content)` and `isConnected()` are the live
// WhatsApp connection, passed in by server.js.
export function createEmployerSender({
  enabled,
  token,
  sendMessage,
  isConnected,
  cap = EMPLOYER_DAILY_CAP,
  now = () => new Date(),
}) {
  const daily = createDailyCap({ cap, now });

  // The answer for one request: { status, body }. readBody() returns the parsed JSON body, or
  // throws when it is not JSON or too large.
  return async function send({ authorization, readBody }) {
    if (!enabled) return { status: 404, body: { error: "Not found." } };
    if (!token || authorization !== `Bearer ${token}`) {
      return { status: 401, body: { error: "Wrong or missing token." } };
    }
    let body;
    try {
      body = await readBody();
    } catch (error) {
      return { status: 400, body: { error: `Bad request: ${error.message}` } };
    }
    const to = String(body.to || "").replace(/\D/g, "");
    const text = String(body.message || "").trim();
    const document = body.document && typeof body.document === "object" ? body.document : {};
    const fileName = String(document.fileName || "").trim();
    const mimetype = String(document.mimetype || "");
    const pdf = Buffer.from(String(document.base64 || ""), "base64");
    if (!to || !text || !fileName || !document.base64) {
      return {
        status: 400,
        body: { error: "Send JSON with 'to', 'message' and 'document' (base64, fileName, mimetype)." },
      };
    }
    if (mimetype !== "application/pdf") {
      return { status: 400, body: { error: "The document must be a PDF (application/pdf)." } };
    }
    if (pdf.length === 0 || pdf.length > MAX_DOCUMENT_BYTES) {
      return { status: 400, body: { error: "The PDF must be between 1 byte and 5 MB." } };
    }
    if (!isConnected()) {
      return {
        status: 503,
        body: { error: "WhatsApp is not linked. Scan the QR code on the app's Settings page." },
      };
    }
    if (!daily.reserve()) {
      return {
        status: 429,
        body: { error: `The employer WhatsApp limit of ${cap} a day has been reached.` },
      };
    }
    const jid = `${to}@s.whatsapp.net`;
    try {
      await sendMessage(jid, { text });
    } catch (error) {
      // The text may have gone, so its slot stays used.
      return {
        status: 502,
        body: { error: `WhatsApp did not accept the message: ${error.message}` },
      };
    }
    try {
      await sendMessage(jid, { document: pdf, mimetype, fileName });
      return { status: 200, body: { ok: true } };
    } catch (error) {
      return {
        status: 502,
        body: { error: `The message was sent but WhatsApp did not accept the CV: ${error.message}` },
      };
    }
  };
}
