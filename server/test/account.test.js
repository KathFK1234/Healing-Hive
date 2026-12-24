import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { start, stop, reset, signUp, makeAdmin, makeProfessional } from "./setup.js";

const { outbox } = await import("../src/utils/mailer.js");
const model = (name) => mongoose.model(name);
const HOUR = 60 * 60 * 1000;

let api;
before(async () => { api = await start(); });
after(stop);
beforeEach(() => { outbox.length = 0; return reset(); });

const mailsTo = (email) => outbox.filter((mail) => mail.to === email);

// A client with something in every part of the app, and a therapist they have
// seen once, rated, and are booked with again.
async function busyClient() {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);
    await api.post("/api/v1/moods").set(client.auth).send({ score: 2, note: "Low day" });
    await api.post("/api/v1/journal").set(client.auth).send({ title: "Today", content: "A hard day." });
    await api.post("/api/v1/reminders").set(client.auth).send({ message: "Drink water", time: 480, days: [1], channels: ["app"] });
    const base = { client: client.user._id, professional: therapist.profileId, durationMinutes: 50 };
    const [past] = await model("Session").insertMany([
        { ...base, status: "completed", scheduledAt: new Date(Date.now() - 48 * HOUR), clientNote: "About my exams", privateNotes: "Therapist's own notes" },
        { ...base, status: "cancelled", scheduledAt: new Date(Date.now() - 24 * HOUR) },
    ]);
    const rated = await api.put("/api/v1/reviews").set(client.auth).send({ sessionId: past._id, rating: 2, comment: "Not for me" });
    assert.equal(rated.status, 200);
    const slot = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots[0];
    const upcoming = await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot, clientNote: "Next time" });
    assert.equal(upcoming.status, 201);
    return { admin, therapist, client, past, upcoming: upcoming.body };
}

test("people can download everything kept about them, and nobody else's", async () => {
    const { client, therapist } = await busyClient();
    const stranger = await signUp(api);
    await api.post("/api/v1/journal").set(stranger.auth).send({ content: "Not theirs" });

    const file = await api.get("/api/v1/auth/me/data").set(client.auth);
    assert.equal(file.status, 200);
    assert.match(file.headers["content-disposition"], /attachment; filename="healing-hive-data-\d{4}-\d{2}-\d{2}\.json"/);
    assert.equal(file.headers["cache-control"], "no-store");
    const data = JSON.parse(file.text);
    assert.equal(data.account.email, client.user.email);
    assert.equal(data.account.password, undefined);
    assert.deepEqual(data.journal.map((entry) => entry.content), ["A hard day."]);
    assert.equal(data.moods[0].note, "Low day");
    assert.equal(data.reminders[0].message, "Drink water");
    assert.equal(data.sessions.length, 3);
    assert.ok(data.sessions.every((session) => session.professional === therapist.user.fullName));
    // a professional's private notes are theirs, never the client's
    assert.doesNotMatch(file.text, /Therapist's own notes/);
    assert.equal(data.ratingsYouGave[0].comment, "Not for me");
    assert.equal(data.professional, undefined);

    // the professional's own copy has their profile, notes and the ratings they received
    const theirs = JSON.parse((await api.get("/api/v1/auth/me/data").set(therapist.auth)).text);
    assert.equal(theirs.professional.profile.licenseNumber, "KCPA-0001");
    assert.equal(theirs.professional.certificate.filename, "certificate.pdf");
    assert.equal(theirs.professional.sessionsYouHeld.find((session) => session.status === "completed").privateNotes, "Therapist's own notes");
    assert.equal(theirs.professional.ratingsYouReceived[0].rating, 2);
    assert.doesNotMatch(JSON.stringify(theirs), /A hard day|Low day/);

    assert.equal((await api.get("/api/v1/auth/me/data")).status, 401);
});

test("deleting an account needs the password and removes everything of the person's", async () => {
    const { client, therapist, past, upcoming } = await busyClient();
    const ai = model("AiMessage");
    await ai.create({ user: client.user._id, role: "user", message: "hello" });
    const event = await api.post("/api/v1/events").set(therapist.auth).send({ title: "Group breathing", eventDate: new Date(Date.now() + 72 * HOUR).toISOString() });
    await api.post(`/api/v1/events/${event.body._id}/join`).set(client.auth);

    const wrong = await api.post("/api/v1/auth/me/delete").set(client.auth).send({ password: "not-the-password" });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.details[0].field, "password");
    assert.equal(await model("User").countDocuments({ _id: client.user._id }), 1);
    assert.equal((await api.post("/api/v1/auth/me/delete").set(client.auth).send({})).status, 400);

    const deleted = await api.post("/api/v1/auth/me/delete").set(client.auth).send({ password: client.password });
    assert.equal(deleted.status, 200);

    const id = client.user._id;
    assert.equal(await model("User").countDocuments({ _id: id }), 0);
    for (const name of ["Mood", "Journal", "Reminder", "AiMessage"]) {
        assert.equal(await model(name).countDocuments({ user: id }), 0, name);
    }
    assert.equal(await model("Review").countDocuments({ client: id }), 0);
    assert.equal(await model("Session").countDocuments({ client: id }), 0);
    assert.equal(await model("Event").countDocuments({ participants: id }), 0);
    // the session that took place stays in the therapist's records, without the client
    const kept = await model("Session").find({ professional: therapist.profileId }).select("+privateNotes").lean();
    assert.equal(kept.length, 1);
    assert.equal(String(kept[0]._id), String(past._id));
    assert.equal(kept[0].client, undefined);
    assert.equal(kept[0].clientNote, undefined);
    assert.equal(kept[0].privateNotes, "Therapist's own notes");
    // the rating no longer counts
    const profile = await api.get(`/api/v1/professionals/${therapist.profileId}`);
    assert.equal(profile.body.ratingCount, 0);
    assert.ok(profile.body.slots.includes(upcoming.scheduledAt));
    // the therapist hears about the cancelled request, the client gets a goodbye
    assert.ok(mailsTo(therapist.user.email).some((mail) => /cancelled/.test(mail.subject) && /deleted their Healing Hive account/.test(mail.text)));
    assert.match(mailsTo(client.user.email).at(-1).subject, /account was deleted/);

    // the therapist's practice page still works with the client gone
    const held = await api.get("/api/v1/sessions/assigned?status=completed").set(therapist.auth);
    assert.equal(held.status, 200);
    assert.equal(held.body[0].client, undefined);
    assert.equal((await api.patch(`/api/v1/sessions/${past._id}/status`).set(therapist.auth).send({ status: "cancelled" })).status, 400);

    // the old sign-in no longer works, and the email can be used again
    assert.equal((await api.get("/api/v1/auth/me").set(client.auth)).status, 401);
    assert.equal((await api.post("/api/v1/auth/login").send({ email: client.user.email, password: client.password })).status, 401);
    await signUp(api, { email: client.user.email });
});

test("someone who registers while the host's account is being deleted is told the event is cancelled", async (t) => {
    const admin = await makeAdmin(api);
    const host = await makeProfessional(api, admin);
    const early = await signUp(api);
    const late = await signUp(api);
    const Event = model("Event");
    await Event.create({ title: "Group breathing", eventDate: new Date(Date.now() + 72 * HOUR), host: host.user._id, participants: [early.user._id] });
    const remove = Event.findOneAndDelete.bind(Event);
    t.mock.method(Event, "findOneAndDelete", async (filter) => {
        await Event.updateOne(filter, { $addToSet: { participants: late.user._id } });
        return remove(filter);
    });
    assert.equal((await api.post("/api/v1/auth/me/delete").set(host.auth).send({ password: host.password })).status, 200);
    for (const person of [early, late]) {
        assert.equal(mailsTo(person.user.email).filter((mail) => /event was cancelled/.test(mail.subject)).length, 1);
    }
    assert.equal(await Event.countDocuments(), 0);
});

test("a session the professional completes while the client deletes their account stays completed", async () => {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);
    const Session = model("Session");
    const underWay = await Session.create({
        client: client.user._id, professional: therapist.profileId, durationMinutes: 50,
        status: "confirmed", scheduledAt: new Date(Date.now() - 45 * 60 * 1000),
    });

    // The professional marks it completed just after the deletion has read it
    const exec = mongoose.Query.prototype.exec;
    let raced = false;
    mongoose.Query.prototype.exec = async function (...args) {
        const result = await exec.apply(this, args);
        if (!raced && this.model?.modelName === "Session" && this.op === "find" && String(this.getFilter().client) === String(client.user._id)) {
            raced = true;
            await Session.collection.updateOne({ _id: underWay._id }, { $set: { status: "completed", active: false } });
        }
        return result;
    };
    try {
        assert.equal((await api.post("/api/v1/auth/me/delete").set(client.auth).send({ password: client.password })).status, 200);
    } finally {
        mongoose.Query.prototype.exec = exec;
    }
    assert.ok(raced);

    // It took place, so it stays in the professional's records, and nobody says it was cancelled
    const stored = await Session.findById(underWay._id).lean();
    assert.equal(stored?.status, "completed");
    assert.equal(stored.client, undefined);
    assert.ok(!mailsTo(therapist.user.email).some((mail) => /cancelled/.test(mail.subject)));
});

test("a professional who deletes their account leaves their clients' history and cancels what is coming", async () => {
    const { client, therapist, admin, past, upcoming } = await busyClient();
    const nugget = await api.post("/api/v1/nuggets").set(therapist.auth).send({ title: "Breathing", topic: "Anxiety Management", content: "Breathe out slowly, longer than you breathe in." });
    await api.patch(`/api/v1/nuggets/${nugget.body._id}`).set(admin.auth).send({ status: "published" });

    const deleted = await api.post("/api/v1/auth/me/delete").set(therapist.auth).send({ password: therapist.password });
    assert.equal(deleted.status, 200);

    assert.equal(await model("Professional").countDocuments({ _id: therapist.profileId }), 0);
    assert.equal(await model("Certificate").countDocuments({ professional: therapist.profileId }), 0);
    assert.equal(await model("Review").countDocuments({ professional: therapist.profileId }), 0);
    assert.equal((await api.get(`/api/v1/professionals/${therapist.profileId}`)).status, 404);
    // the client's upcoming request is cancelled, and they are told why
    const mine = await api.get("/api/v1/sessions/mine").set(client.auth);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.find((session) => session._id === upcoming._id).status, "cancelled");
    assert.ok(mailsTo(client.user.email).some((mail) => /they have left Healing Hive/.test(mail.text)));
    // the session that took place stays in the client's history, without the professional's notes
    const stored = await model("Session").findById(past._id).select("+privateNotes").lean();
    assert.equal(stored.privateNotes, undefined);
    assert.equal(mine.body.find((session) => session._id === String(past._id)).professional, null);
    // rating a session with someone who has left is refused, not saved against nobody
    assert.equal((await api.put("/api/v1/reviews").set(client.auth).send({ sessionId: past._id, rating: 5 })).status, 400);
    // what they wrote stays, without their name
    const published = await api.get(`/api/v1/nuggets/${nugget.body._id}`);
    assert.equal(published.status, 200);
    assert.equal(published.body.author ?? null, null);
});

test("the only administrator can't delete their own account", async () => {
    const admin = await makeAdmin(api);
    const refused = await api.post("/api/v1/auth/me/delete").set(admin.auth).send({ password: admin.password });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error.message, /only administrator/);

    await makeAdmin(api);
    assert.equal((await api.post("/api/v1/auth/me/delete").set(admin.auth).send({ password: admin.password })).status, 200);
});
