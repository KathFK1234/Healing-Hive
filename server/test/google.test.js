import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

// Google switched on for this file only (each test file runs in its own process).
process.env.GOOGLE_CLIENT_ID = "test-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
const { start, stop, reset, signUp, makeAdmin, makeProfessional } = await import("./setup.js");
const { busyTimes, connectUrl, encrypt } = await import("../src/modules/google/google.service.js");
const { default: mongoose } = await import("mongoose");

let api;
before(async () => { api = await start(); });
after(stop);
beforeEach(reset);

const stateFor = (userId) => new URL(connectUrl(userId)).searchParams.get("state");
const result = (res) => new URL(res.headers.location).searchParams.get("calendar");

test("the Google callback connects nothing itself: it passes the code on to the web app", async () => {
    assert.equal(result(await api.get("/api/v1/google/callback?error=access_denied")), "cancelled");

    const professional = await makeProfessional(api, await makeAdmin(api));
    const state = stateFor(professional.user._id);
    const res = await api.get(`/api/v1/google/callback?code=${encodeURIComponent("4/a+b&c")}&state=${state}`);
    assert.equal(res.status, 302);
    const back = new URL(res.headers.location);
    assert.equal(back.pathname.endsWith("/practice"), true);
    assert.equal(back.search, "?calendar=finish", "the code is only in the part no server is sent");
    assert.deepEqual(Object.fromEntries(new URLSearchParams(back.hash.slice(1))), { code: "4/a+b&c", state });
    assert.equal((await mongoose.model("Professional").findById(professional.profileId)).calendarConnected, false);
});

test("only the signed-in professional who started can finish connecting a calendar", async () => {
    const admin = await makeAdmin(api);
    const professional = await makeProfessional(api, admin);
    const other = await makeProfessional(api, admin);
    const client = await signUp(api);
    const finish = (person, body) => {
        const req = api.post("/api/v1/google/connect").send(body);
        return person ? req.set("Authorization", `Bearer ${person.token}`) : req;
    };
    const state = stateFor(professional.user._id);
    const connected = async (person) => (await mongoose.model("Professional").findById(person.profileId)).calendarConnected;

    let googleAnswer = [{ error: "invalid_grant" }, 400];
    let googleCalls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { googleCalls++; return new Response(JSON.stringify(googleAnswer[0]), { status: googleAnswer[1] }); };
    try {
        assert.equal((await finish(null, { code: "abc", state })).status, 401);
        assert.equal((await finish(client, { code: "abc", state })).status, 403);
        assert.equal((await finish(professional, { code: "abc" })).status, 400);
        assert.match((await finish(professional, { code: "abc", state: "not-a-token" })).body.error.message, /more than 10 minutes/);
        // Someone else opened the link: neither profile gets the calendar
        assert.match((await finish(other, { code: "abc", state })).body.error.message, /another Healing Hive account/);
        assert.equal(googleCalls, 0, "Google is not asked until all of that is settled");

        const refused = await finish(professional, { code: "abc", state });
        assert.equal(refused.status, 400);
        assert.match(refused.body.error.message, /Google did not accept/);
        assert.deepEqual([await connected(professional), await connected(other)], [false, false]);

        googleAnswer = [{ refresh_token: "refresh", id_token: `x.${Buffer.from(JSON.stringify({ email: "me@example.com" })).toString("base64url")}.x` }, 200];
        assert.deepEqual((await finish(professional, { code: "abc", state })).body, { connected: true });
        assert.deepEqual([await connected(professional), await connected(other)], [true, false]);
        const status = await api.get("/api/v1/google/status").set("Authorization", `Bearer ${professional.token}`);
        assert.equal(status.body.email, "me@example.com");
    } finally {
        globalThis.fetch = realFetch;
    }
});

test("a stored token that can't be read disconnects the calendar", async () => {
    const professional = await makeProfessional(api, await makeAdmin(api));
    const Professional = mongoose.model("Professional");
    await Professional.updateOne({ user: professional.user._id }, { calendarConnected: true, google: { refreshToken: "made.under.another-secret" } });
    const stored = await Professional.findOne({ user: professional.user._id });
    assert.deepEqual(await busyTimes(stored), []);
    assert.equal((await Professional.findById(stored._id)).calendarConnected, false);
});

test("the directory's next free time leaves out calendar busy times, like the profile page", async () => {
    const professional = await makeProfessional(api, await makeAdmin(api));
    await mongoose.model("Professional").updateOne(
        { _id: professional.profileId },
        { calendarConnected: true, google: { refreshToken: encrypt("refresh-token") } },
    );
    // Busy in Google for the next three days
    const busyUntil = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    let freeBusyCalls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
            return new Response(JSON.stringify({ access_token: "access", expires_in: 3600 }));
        }
        freeBusyCalls++;
        return new Response(JSON.stringify({ calendars: { primary: { busy: [{ start: new Date().toISOString(), end: busyUntil.toISOString() }] } } }));
    };
    try {
        const listed = (await api.get("/api/v1/professionals")).body.items.find((p) => p._id === professional.profileId);
        const profile = (await api.get(`/api/v1/professionals/${professional.profileId}`)).body;
        assert.equal(freeBusyCalls, 1, "the directory asked Google, and the profile page reused it");
        assert.ok(new Date(listed.nextAvailable) >= busyUntil);
        assert.equal(listed.nextAvailable, profile.nextAvailable);
        assert.equal(listed.calendarConnected, undefined);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test("a slow Google reply does not hold up the directory", async () => {
    const professional = await makeProfessional(api, await makeAdmin(api));
    await mongoose.model("Professional").updateOne(
        { _id: professional.profileId },
        { calendarConnected: true, google: { refreshToken: encrypt("refresh-token") } },
    );
    const busyUntil = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
            return new Response(JSON.stringify({ access_token: "access", expires_in: 3600 }));
        }
        await new Promise((resolve) => setTimeout(resolve, 4500));
        return new Response(JSON.stringify({ calendars: { primary: { busy: [{ start: new Date().toISOString(), end: busyUntil.toISOString() }] } } }));
    };
    try {
        const started = Date.now();
        const listed = (await api.get("/api/v1/professionals")).body.items.find((p) => p._id === professional.profileId);
        assert.ok(Date.now() - started < 4000, "answered without waiting for Google");
        assert.ok(listed.nextAvailable, "still shows a time from the hours set in Healing Hive");

        // The lookup carried on; once it is in, both pages leave the busy time out
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const again = (await api.get("/api/v1/professionals")).body.items.find((p) => p._id === professional.profileId);
        assert.ok(new Date(again.nextAvailable) >= busyUntil);
    } finally {
        globalThis.fetch = realFetch;
    }
});
