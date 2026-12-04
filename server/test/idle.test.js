import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import request from "supertest";
import { start, stop, databaseUri } from "./setup.js";

const { createApp } = await import("../src/app.js");
const { closeWhenIdle, connectDb } = await import("../src/config/db.js");

// The running server closes the database connection when idle, so Railway can
// let the API and the database sleep, and opens it again for the next request. #218
let idle;
let api;
before(async () => {
    await start();
    idle = closeWhenIdle({ idleMs: 300, checkEveryMs: 50, connect: () => connectDb(databaseUri()), log: () => {} });
    api = request(createApp({ database: idle.middleware }));
});
after(async () => {
    idle.stop();
    await stop();
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { connected, disconnected } = mongoose.ConnectionStates;

test("the database connection closes when idle and opens again for the next request", async () => {
    assert.equal((await api.get("/api/v1/health")).status, 200);
    await wait(700);
    assert.equal(mongoose.connection.readyState, disconnected, "closed after the idle time");

    // Health opens it again and says so
    const health = await api.get("/api/v1/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.status, "ok");
    assert.equal(mongoose.connection.readyState, connected);
    // and a real read works
    const nuggets = await api.get("/api/v1/nuggets");
    assert.equal(nuggets.status, 200);
    assert.ok(Array.isArray(nuggets.body.items));
});

test("the connection stays open while requests keep coming", async () => {
    for (let i = 0; i < 8; i++) {
        assert.equal((await api.get("/api/v1/health")).status, 200);
        await wait(100);
    }
    assert.equal(mongoose.connection.readyState, connected, "never idle for 300 ms");
});

test("requests arriving together after an idle close all get the database", async () => {
    await wait(700);
    assert.equal(mongoose.connection.readyState, disconnected);
    const answers = await Promise.all(Array.from({ length: 5 }, () => api.get("/api/v1/nuggets")));
    assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200, 200, 200]);
    assert.equal(mongoose.connection.readyState, connected);
});
