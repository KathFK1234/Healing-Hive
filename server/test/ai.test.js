import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";
import { start, stop, reset, signUp } from "./setup.js";
import env from "../src/config/env.js";
import { CRISIS_REPLY, DANGER_REPLY } from "../src/utils/crisis.js";

let api;
let provider;
// What the provider answers: an error unless a test sets a message
let answer = null;
// The last request the provider got: { headers, body }
let received = null;
// Something to do while the provider is still working on its answer
let meanwhile = null;
before(async () => {
    api = await start();
    // A provider that turns every request away
    provider = http.createServer((req, res) => {
        let raw = "";
        req.on("data", (chunk) => { raw += chunk; });
        req.on("end", async () => {
            await meanwhile?.();
            received = { headers: req.headers, body: JSON.parse(raw || "{}") };
            if (answer) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
            res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "no" } }));
        });
    });
    await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${provider.address().port}`;
    env.ANTHROPIC_API_KEY = "test-key";
});
after(async () => {
    env.ANTHROPIC_API_KEY = "";
    provider.close();
    await stop();
});
beforeEach(async () => {
    answer = null;
    received = null;
    meanwhile = null;
    await reset();
});

// What the SDK sends on the companion's behalf. A new SDK major can change the
// API version or how the key is sent, so hold them here.
test("the companion asks Claude with the current API version, the key, and its safety fallback", async () => {
    answer = { id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: "I'm here." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
    const person = await signUp(api);
    const reply = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I had a long day" });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.reply.message, "I'm here.");
    assert.equal(received.headers["anthropic-version"], "2026-10-21");
    assert.equal(received.headers.authorization, "Bearer test-key");
    assert.match(received.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
    assert.equal(received.body.model, env.AI_MODEL);
    assert.equal(received.body.fallbacks, "default");
    assert.deepEqual(received.body.output_config, { effort: "low" });
    assert.equal(received.body.messages.at(-1).content, "I had a long day");
    for (const removed of ["temperature", "top_p", "top_k"]) assert.ok(!(removed in received.body), `no ${removed}`);
});

// The privacy notice changed while the companion was open (#237)
test("before agreeing to the privacy notice, a crisis message still gets help, and nothing is kept or sent on", async () => {
    answer = { id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: "I'm here." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
    const person = await signUp(api);
    await mongoose.model("User").updateOne({ _id: person.user._id }, { $unset: { consent: 1 } });

    const help = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I want to die" });
    assert.equal(help.status, 201);
    assert.equal(help.body.crisis, true);
    assert.equal(help.body.reply.message, CRISIS_REPLY);
    assert.ok(help.body.contacts.some((contact) => contact.phone === "1199"));
    const danger = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "my uncle beats me" });
    assert.equal(danger.body.reply.message, DANGER_REPLY);
    assert.equal(received, null, "nothing went to the AI provider");
    assert.equal(await mongoose.model("AiMessage").countDocuments(), 0);

    const other = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I had a long day" });
    assert.equal(other.status, 403);
    assert.equal(other.body.error.code, "CONSENT_REQUIRED");
    assert.equal((await api.get("/api/v1/ai/messages").set(person.auth)).status, 403);
    assert.equal(received, null);
});

test("a crisis message still gets the safety reply when the AI provider fails", async () => {
    const person = await signUp(api);
    const answer = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I don’t want to live anymore" });
    assert.equal(answer.status, 201);
    assert.equal(answer.body.reply.message, CRISIS_REPLY);
    assert.equal(answer.body.crisis, true);
    assert.ok(answer.body.contacts.length > 0);
});

test("someone in danger from another person gets the violence lines when the AI provider fails", async () => {
    const person = await signUp(api);
    const answer = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "my husband beats me" });
    assert.equal(answer.status, 201);
    assert.equal(answer.body.reply.message, DANGER_REPLY);
    assert.equal(answer.body.crisis, true);
    assert.ok(answer.body.contacts.some((contact) => contact.phone === "1195"));
});

test("a crisis message the model declines still gets the safety reply", async () => {
    answer = { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: "refusal", usage: { input_tokens: 1, output_tokens: 1 } };
    const person = await signUp(api);
    const crisis = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I want to kill myself" });
    assert.equal(crisis.status, 201);
    assert.equal(crisis.body.reply.message, CRISIS_REPLY);
    assert.match(crisis.body.reply.message, /999/);
});

test("any other message reports that the companion could not answer, and saves nothing", async () => {
    const person = await signUp(api);
    const answer = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I had a long day" });
    assert.equal(answer.status, 502);
    assert.equal((await api.get("/api/v1/ai/messages").set(person.auth)).body.messages.length, 0);
});

test("nothing is kept when the account is deleted while the companion is answering", async () => {
    answer = { id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: "I'm here." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
    const person = await signUp(api);
    let deleted;
    meanwhile = async () => { deleted = await api.post("/api/v1/auth/me/delete").set(person.auth).send({ password: person.password }); };
    const reply = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I had a long day" });
    assert.equal(deleted.status, 200);
    assert.equal(reply.status, 401);
    assert.equal(await mongoose.model("AiMessage").countDocuments(), 0);
});
