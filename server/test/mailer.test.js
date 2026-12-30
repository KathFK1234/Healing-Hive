import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import "./setup.js";
import env from "../src/config/env.js";
import { afterAnswerSettled } from "../src/utils/afterAnswer.js";
import { failureLog, parseSender, sendMail, sendWithBrevo } from "../src/utils/mailer.js";

const message = { from: "Healing Hive <hello@example.com>", to: "person@example.com", subject: "Hello", text: "Body" };

// A stand-in for Brevo that records the request and gives a set answer
async function fakeBrevo(status, answer) {
    const requests = [];
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
            requests.push({ path: req.url, key: req.headers["api-key"], body: JSON.parse(body) });
            res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { requests, server, config: { apiKey: "test-key", apiUrl: `http://127.0.0.1:${server.address().port}/v3` } };
}

// A stand-in for an SMTP server that records who each email is from and to, and its text
async function fakeSmtp() {
    const received = [];
    const server = net.createServer((socket) => {
        let input = "";
        let readingMessage = false;
        socket.write("220 fake\r\n");
        socket.on("data", (chunk) => {
            input += chunk;
            for (;;) {
                const end = input.indexOf(readingMessage ? "\r\n.\r\n" : "\r\n");
                if (end < 0) return;
                const part = input.slice(0, end);
                input = input.slice(end + (readingMessage ? 5 : 2));
                if (readingMessage) {
                    received.at(-1).message = part;
                    readingMessage = false;
                } else if (part.startsWith("MAIL FROM:")) {
                    received.push({ from: part.slice(10), to: [] });
                } else if (part.startsWith("RCPT TO:")) {
                    received.at(-1).to.push(part.slice(8));
                } else if (part === "DATA") {
                    readingMessage = true;
                    socket.write("354 go on\r\n");
                    continue;
                } else if (part === "QUIT") {
                    socket.end("221 bye\r\n");
                    return;
                }
                socket.write("250 ok\r\n");
            }
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { received, server, port: server.address().port };
}

test("a refused address stays out of the log", () => {
    const refused = Object.assign(new Error("all recipients were rejected: 550 5.1.1 <person@example.org>: rejected"), { code: "EENVELOPE", responseCode: 550 });
    assert.equal(failureLog("Hello", refused), 'Could not send "Hello" email: EENVELOPE 550');
    assert.equal(failureLog("Hello", new Error("Brevo answered 401 (unauthorized)")), 'Could not send "Hello" email: Brevo answered 401 (unauthorized)');
});

test("the sender is read with or without a name", () => {
    assert.deepEqual(parseSender("Healing Hive <hello@example.com>"), { name: "Healing Hive", email: "hello@example.com" });
    assert.deepEqual(parseSender('"Healing Hive" <hello@example.com>'), { name: "Healing Hive", email: "hello@example.com" });
    assert.deepEqual(parseSender("<hello@example.com>"), { email: "hello@example.com" });
    assert.deepEqual(parseSender(" hello@example.com "), { email: "hello@example.com" });
});

test("an email goes to Brevo as plain text with the key in its header", async (t) => {
    const brevo = await fakeBrevo(201, { messageId: "<1@example.com>" });
    t.after(() => brevo.server.close());
    await sendWithBrevo(message, brevo.config);
    assert.deepEqual(brevo.requests, [{
        path: "/v3/smtp/email",
        key: "test-key",
        body: { sender: { name: "Healing Hive", email: "hello@example.com" }, to: [{ email: "person@example.com" }], subject: "Hello", textContent: "Body" },
    }]);
});

test("a refused email fails with Brevo's code, not its message", async (t) => {
    const brevo = await fakeBrevo(400, { code: "invalid_parameter", message: "person@example.com is not valid" });
    t.after(() => brevo.server.close());
    await assert.rejects(sendWithBrevo(message, brevo.config), (err) => {
        assert.equal(err.message, "Brevo answered 400 (invalid_parameter)");
        return true;
    });
});

test("stopping the server waits for an email nobody is waiting for", async (t) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let answered = false;
    const server = http.createServer(async (req, res) => {
        await held;
        answered = true;
        res.writeHead(201, { "content-type": "application/json" }).end("{}");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const before = { isTest: env.isTest, BREVO_API_KEY: env.BREVO_API_KEY, BREVO_API_URL: env.BREVO_API_URL };
    Object.assign(env, { isTest: false, BREVO_API_KEY: "test-key", BREVO_API_URL: `http://127.0.0.1:${server.address().port}/v3` });
    t.after(() => {
        Object.assign(env, before);
        server.close();
    });

    sendMail({ to: message.to, subject: message.subject, text: message.text });
    setTimeout(release, 50);
    await afterAnswerSettled();
    assert.equal(answered, true);
});

test("without Brevo an email goes out over SMTP, and a bad address stops it without being logged", async (t) => {
    const smtp = await fakeSmtp();
    const before = { isTest: env.isTest, BREVO_API_KEY: env.BREVO_API_KEY, SMTP_HOST: env.SMTP_HOST, SMTP_PORT: env.SMTP_PORT, SMTP_USER: env.SMTP_USER, MAIL_FROM: env.MAIL_FROM };
    Object.assign(env, { isTest: false, BREVO_API_KEY: undefined, SMTP_HOST: "127.0.0.1", SMTP_PORT: smtp.port, SMTP_USER: undefined, MAIL_FROM: message.from });
    const logged = t.mock.method(console, "error", () => {});
    t.after(() => {
        Object.assign(env, before);
        smtp.server.close();
    });

    await sendMail({ to: message.to, subject: message.subject, text: message.text });
    assert.equal(smtp.received.length, 1);
    const [email] = smtp.received;
    assert.deepEqual([email.from, email.to], ["<hello@example.com>", ["<person@example.com>"]]);
    assert.match(email.message, /^From: Healing Hive <hello@example\.com>\r$/m);
    assert.match(email.message, /^To: person@example\.com\r$/m);
    assert.match(email.message, /^Subject: Hello\r$/m);
    assert.match(email.message, /\r\n\r\nBody\r\n/);
    assert.equal(logged.mock.callCount(), 0);

    await sendMail({ to: "person@example.com <other@example.net>", subject: "Hello", text: "Body" });
    env.MAIL_FROM = "Healing Hive";
    await sendMail({ to: message.to, subject: "Hello", text: "Body" });
    assert.equal(smtp.received.length, 1);
    assert.deepEqual(logged.mock.calls.map((call) => call.arguments), Array(2).fill(['Could not send "Hello" email: EENVELOPE']));
});
