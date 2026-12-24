import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { start, stop, reset, signUp, makeAdmin, makeProfessional } from "./setup.js";
import { outbox } from "../src/utils/mailer.js";
import Journal from "../src/modules/journal/journal.model.js";

let api;
before(async () => { api = await start(); });
after(stop);
beforeEach(reset);

test("journal entries are private to their owner", async () => {
    const owner = await signUp(api);
    const other = await signUp(api);
    const admin = await makeAdmin(api);

    const entry = await api.post("/api/v1/journal").set(owner.auth).send({ title: "Today", content: "A hard day.", mood: 2 });
    assert.equal(entry.status, 201);

    assert.equal((await api.get("/api/v1/journal").set(other.auth)).body.length, 0);
    assert.equal((await api.get("/api/v1/journal").set(admin.auth)).body.length, 0);
    assert.equal((await api.put(`/api/v1/journal/${entry.body._id}`).set(other.auth).send({ content: "hijacked" })).status, 404);
    assert.equal((await api.delete(`/api/v1/journal/${entry.body._id}`).set(other.auth)).status, 404);

    // and the owner field cannot be reassigned through the body
    const sneaky = await api.post("/api/v1/journal").set(other.auth).send({ content: "mine", user: owner.user._id });
    assert.equal(sneaky.status, 201);
    assert.equal((await api.get("/api/v1/journal").set(owner.auth)).body.length, 1);

    // saving an edit without the title takes the title away
    const edited = await api.put(`/api/v1/journal/${entry.body._id}`).set(owner.auth).send({ content: "A hard day.", mood: 2 });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.title, undefined);
    const blank = await api.put(`/api/v1/journal/${entry.body._id}`).set(owner.auth).send({ title: "  ", content: "A hard day." });
    assert.equal(blank.status, 200);
    assert.equal(blank.body.title, undefined);
    assert.equal(blank.body.mood, 2);
});

test("a long journal can be read back in full, a page at a time", async () => {
    const owner = await signUp(api);
    const other = await signUp(api);
    // 120 entries, the newest 60 all written at the same moment
    const now = Date.now();
    await Journal.insertMany(Array.from({ length: 120 }, (_, i) => ({
        user: owner.user._id,
        content: `Entry ${i}`,
        createdAt: new Date(i < 60 ? now : now - (i - 59) * 60 * 1000),
    })));
    await api.post("/api/v1/journal").set(other.auth).send({ content: "Not yours" });

    const seen = [];
    let page = (await api.get("/api/v1/journal").set(owner.auth)).body;
    while (page.length) {
        assert.ok(page.length <= 50);
        seen.push(...page);
        const last = page.at(-1);
        page = (await api.get("/api/v1/journal").query({ before: last.createdAt, beforeId: last._id }).set(owner.auth)).body;
    }
    assert.equal(seen.length, 120);
    assert.equal(new Set(seen.map((entry) => entry._id)).size, 120);
    assert.ok(seen.every((entry, i) => i === 0 || entry.createdAt <= seen[i - 1].createdAt));
    assert.ok(seen.every((entry) => entry.content !== "Not yours"));

    assert.equal((await api.get("/api/v1/journal").query({ before: "not a date" }).set(owner.auth)).status, 400);
});

test("mood check-ins are saved and scoped to the person", async () => {
    const person = await signUp(api);
    const other = await signUp(api);

    assert.equal((await api.post("/api/v1/moods").set(person.auth).send({ score: 9 })).status, 400);
    assert.equal((await api.post("/api/v1/moods").set(person.auth).send({ score: 4, note: "Good walk" })).status, 201);

    assert.equal((await api.get("/api/v1/moods").set(person.auth)).body.length, 1);
    assert.equal((await api.get("/api/v1/moods").set(other.auth)).body.length, 0);
});

test("reminders are served from the reminders route and can be switched off", async () => {
    const person = await signUp(api);
    const created = await api.post("/api/v1/reminders").set(person.auth)
        .send({ message: "Drink water", time: 480, days: [1, 2, 3], channels: ["app", "sms"] });
    assert.equal(created.status, 201);

    const off = await api.patch(`/api/v1/reminders/${created.body._id}`).set(person.auth).send({ enabled: false });
    assert.equal(off.body.enabled, false);
    // a partial update leaves the other fields alone
    assert.deepEqual(off.body.channels, ["app", "sms"]);
    assert.equal(off.body.message, "Drink water");

    const list = await api.get("/api/v1/reminders").set(person.auth);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].message, "Drink water");
});

test("nuggets from professionals wait for an admin before going public", async () => {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const reader = await signUp(api);
    const draft = { title: "Sleep and mood", content: "Sleep and mood affect each other in both directions.", topic: "Mental Health Basics" };

    assert.equal((await api.post("/api/v1/nuggets").set(reader.auth).send(draft)).status, 403);

    // a professional asking for "published" still lands in review
    const submitted = await api.post("/api/v1/nuggets").set(therapist.auth).send({ ...draft, status: "published" });
    assert.equal(submitted.status, 201);
    assert.equal(submitted.body.status, "review");
    assert.equal((await api.get("/api/v1/nuggets")).body.total, 0);
    assert.equal((await api.get(`/api/v1/nuggets/${submitted.body._id}`)).status, 404);
    assert.equal((await api.get("/api/v1/nuggets?status=review").set(reader.auth)).body.total, 0);
    assert.equal((await api.get("/api/v1/nuggets?status=review").set(admin.auth)).body.total, 1);

    await api.patch(`/api/v1/nuggets/${submitted.body._id}`).set(admin.auth).send({ status: "published" });
    assert.equal((await api.get("/api/v1/nuggets")).body.total, 1);
    assert.equal((await api.get("/api/v1/nuggets/today")).body.title, "Sleep and mood");

    await api.put(`/api/v1/nuggets/${submitted.body._id}/save`).set(reader.auth);
    assert.equal((await api.get("/api/v1/nuggets/saved").set(reader.auth)).body.length, 1);
    assert.deepEqual((await api.get("/api/v1/auth/me").set(reader.auth)).body.savedNuggets, [submitted.body._id]);
});

test("events respect capacity and hide who else is going", async () => {
    const admin = await makeAdmin(api);
    const first = await signUp(api);
    const second = await signUp(api);

    const event = await api.post("/api/v1/events").set(admin.auth).send({
        title: "Group breathing session",
        eventDate: new Date(Date.now() + 86400000).toISOString(),
        capacity: 1,
        joinLink: "https://meet.example.com/abc",
    });
    assert.equal(event.status, 201);
    const inThePast = await api.post("/api/v1/events").set(admin.auth).send({ title: "Last week", eventDate: new Date(Date.now() - 7 * 86400000).toISOString() });
    assert.equal(inThePast.status, 400);
    const scriptLink = await api.post("/api/v1/events").set(admin.auth).send({ title: "Bad link", eventDate: new Date(Date.now() + 86400000).toISOString(), joinLink: "javascript:alert(1)" });
    assert.equal(scriptLink.status, 400);
    assert.equal((await api.post("/api/v1/events").set(first.auth).send({ title: "Not allowed", eventDate: new Date().toISOString() })).status, 403);

    const publicView = await api.get(`/api/v1/events/${event.body._id}`);
    assert.equal(publicView.body.participants, undefined);
    assert.equal(publicView.body.joinLink, undefined);
    // Whose account made it is not shown; only whether you may manage it
    assert.equal(publicView.body.host, undefined);
    assert.equal(publicView.body.canManage, false);
    assert.equal((await api.get(`/api/v1/events/${event.body._id}`).set(admin.auth)).body.canManage, true);

    const joined = await api.post(`/api/v1/events/${event.body._id}/join`).set(first.auth);
    assert.equal(joined.body.joined, true);
    assert.equal(joined.body.joinLink, "https://meet.example.com/abc");
    // joining twice is harmless
    assert.equal((await api.post(`/api/v1/events/${event.body._id}/join`).set(first.auth)).body.participantCount, 1);

    assert.equal((await api.post(`/api/v1/events/${event.body._id}/join`).set(second.auth)).status, 409);
    assert.equal((await api.post("/api/v1/events/000000000000000000000000/join").set(second.auth)).status, 404);
});

test("the AI companion always answers a crisis message with help contacts", async () => {
    const person = await signUp(api);

    // no API key in tests, so ordinary messages report that the companion is off...
    const ordinary = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I had a long day" });
    assert.equal(ordinary.status, 503);
    assert.equal(ordinary.body.error.code, "AI_NOT_CONFIGURED");

    // ...but a crisis message still gets a safe reply and the contacts
    const crisis = await api.post("/api/v1/ai/messages").set(person.auth).send({ message: "I want to kill myself" });
    assert.equal(crisis.status, 201);
    assert.equal(crisis.body.crisis, true);
    assert.match(crisis.body.reply.message, /999/);
    assert.ok(crisis.body.contacts.length > 0);

    const history = await api.get("/api/v1/ai/messages").set(person.auth);
    assert.equal(history.body.available, false);
    assert.deepEqual(history.body.messages.map((m) => m.role), ["user", "assistant"]);

    await api.delete("/api/v1/ai/messages").set(person.auth);
    assert.equal((await api.get("/api/v1/ai/messages").set(person.auth)).body.messages.length, 0);
});

test("unknown routes and malformed ids return clean errors", async () => {
    assert.equal((await api.get("/api/v1/nope")).status, 404);
    assert.equal((await api.get("/api/v1/nuggets/not-an-id")).status, 404);
    const res = await api.post("/api/v1/auth/login").set("Content-Type", "application/json").send("{bad json");
    assert.equal(res.status, 400);
});

test("editing a nugget or event leaves the fields you did not send alone", async () => {
    const admin = await makeAdmin(api);

    const nugget = await api.post("/api/v1/nuggets").set(admin.auth)
        .send({ title: "Rest matters", content: "Rest is part of the work, not a break from it.", topic: "Daily Affirmations", type: "affirmation", readMinutes: 4 });
    const renamed = await api.patch(`/api/v1/nuggets/${nugget.body._id}`).set(admin.auth).send({ title: "Rest really matters" });
    assert.equal(renamed.body.type, "affirmation");
    assert.equal(renamed.body.readMinutes, 4);

    const event = await api.post("/api/v1/events").set(admin.auth)
        .send({ title: "Paid workshop", eventDate: new Date(Date.now() + 86400000).toISOString(), price: 500, durationMinutes: 90 });
    const toThePast = await api.patch(`/api/v1/events/${event.body._id}`).set(admin.auth).send({ eventDate: new Date(Date.now() - 86400000).toISOString() });
    assert.equal(toThePast.status, 400);
    assert.equal(toThePast.body.error.message, "Pick a date and time that hasn't passed yet");
    const moved = await api.patch(`/api/v1/events/${event.body._id}`).set(admin.auth).send({ speaker: "A. Speaker" });
    assert.equal(moved.body.price, 500);
    assert.equal(moved.body.durationMinutes, 90);
});

test("emails that cannot be sent never put their content in production logs", async () => {
    const { unsentLog } = await import("../src/utils/mailer.js");
    const mail = { to: "someone@example.com", subject: "Reset your Healing Hive password", text: "https://app.example/reset-password?token=secret-token" };
    const production = unsentLog(mail, true);
    assert.match(production, /Reset your Healing Hive password/);
    assert.doesNotMatch(production, /secret-token|someone@example\.com/);
    // Locally the whole email is shown, so the link can be followed
    assert.match(unsentLog(mail, false), /secret-token/);
});

test("an event stays upcoming, and open to join, until it has ended", async () => {
    const admin = await makeAdmin(api);
    const person = await signUp(api);
    const Event = (await import("../src/modules/events/event.model.js")).default;
    const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60 * 1000);
    const running = await Event.create({ title: "Under way", eventDate: minutesAgo(10), durationMinutes: 60 });
    await Event.create({ title: "Finished", eventDate: minutesAgo(90), durationMinutes: 60 });

    const titles = async (when) => (await api.get("/api/v1/events").query({ when }).set(admin.auth)).body.map((event) => event.title);
    assert.deepEqual(await titles("upcoming"), ["Under way"]);
    assert.deepEqual(await titles("past"), ["Finished"]);
    assert.equal((await api.post(`/api/v1/events/${running._id}/join`).set(person.auth)).body.joined, true);
});

test("today's nugget turns over at midnight in Kenya", async () => {
    const { eatDayNumber } = await import("../src/modules/nuggets/nugget.controller.js");
    // 23:59 and 00:01 East Africa Time are different days...
    assert.equal(eatDayNumber(new Date("2026-10-14T00:01:00+03:00")) - eatDayNumber(new Date("2026-10-13T23:59:00+03:00")), 1);
    // ...while 00:01 and 02:59 are the same one (in UTC they straddle midnight)
    assert.equal(eatDayNumber(new Date("2026-10-14T00:01:00+03:00")), eatDayNumber(new Date("2026-10-14T02:59:00+03:00")));
});

test("an event under way can be edited, but not moved into the past", async () => {
    const Event = (await import("../src/modules/events/event.model.js")).default;
    const admin = await makeAdmin(api);
    const eventDate = new Date(Date.now() - 10 * 60 * 1000);
    const event = await Event.create({ title: "Under way", eventDate, host: admin.user._id });

    const fixed = await api.patch(`/api/v1/events/${event._id}`).set(admin.auth).send({ title: "Under way", eventDate, joinLink: "https://meet.example.com/new" });
    assert.equal(fixed.status, 200);
    assert.equal(fixed.body.joinLink, "https://meet.example.com/new");

    const moved = await api.patch(`/api/v1/events/${event._id}`).set(admin.auth).send({ eventDate: new Date(Date.now() - 60 * 60 * 1000) });
    assert.equal(moved.status, 400);
});

test("moving an event emails each person going, and emptied fields are cleared", async () => {
    const Event = (await import("../src/modules/events/event.model.js")).default;
    const admin = await makeAdmin(api);
    const person = await signUp(api);
    const eventDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const event = await Event.create({ title: "Talk", eventDate, capacity: 5, joinLink: "https://meet.example.com/a", host: admin.user._id, participants: [person.user._id] });
    outbox.length = 0;

    const same = await api.patch(`/api/v1/events/${event._id}`).set(admin.auth).send({ eventDate, capacity: null, joinLink: "" });
    assert.equal(same.status, 200);
    assert.equal(same.body.capacity, undefined);
    assert.equal(same.body.joinLink, undefined);
    assert.equal(outbox.length, 0);

    const later = new Date(eventDate.getTime() + 60 * 60 * 1000);
    assert.equal((await api.patch(`/api/v1/events/${event._id}`).set(admin.auth).send({ eventDate: later })).status, 200);
    assert.deepEqual(outbox.map((mail) => mail.to), [person.user.email]);
    assert.match(outbox[0].subject, /moved/);
});

test("deleting an event emails each person who registered, but not for a past event", async () => {
    const admin = await makeAdmin(api);
    const host = await makeProfessional(api, admin);
    const first = await signUp(api);
    const second = await signUp(api);
    const event = await api.post("/api/v1/events").set(host.auth).send({ title: "Evening check-in", eventDate: new Date(Date.now() + 86400000).toISOString() });
    for (const person of [first, second, host]) await api.post(`/api/v1/events/${event.body._id}/join`).set(person.auth);

    outbox.length = 0;
    assert.equal((await api.delete(`/api/v1/events/${event.body._id}`).set(host.auth)).status, 200);
    const sent = outbox.filter((mail) => mail.subject === "A Healing Hive event was cancelled");
    assert.deepEqual(sent.map((mail) => mail.to).sort(), [first.user.email, second.user.email].sort(), "one each, not the host");
    assert.match(sent[0].text, /"Evening check-in" on .* \(East Africa Time\) has been cancelled/);

    const Event = (await import("../src/modules/events/event.model.js")).default;
    const past = await Event.create({ title: "Last month", eventDate: new Date(Date.now() - 30 * 86400000), participants: [first.user._id] });
    outbox.length = 0;
    assert.equal((await api.delete(`/api/v1/events/${past._id}`).set(admin.auth)).status, 200);
    assert.equal(outbox.length, 0);
});

test("someone who registers while an event is being moved or deleted is told too, once", async (t) => {
    const admin = await makeAdmin(api);
    const early = await signUp(api);
    const late = await signUp(api);
    const Event = (await import("../src/modules/events/event.model.js")).default;
    const event = await Event.create({ title: "Study break", eventDate: new Date(Date.now() + 86400000), participants: [early.user._id] });
    const everyone = [early.user.email, late.user.email].sort();

    // What happens between the request reading the event and changing it
    let meanwhile = () => Event.updateOne({ _id: event._id }, { $addToSet: { participants: late.user._id } });
    const findById = Event.findById.bind(Event);
    t.mock.method(Event, "findById", async (id) => {
        const found = await findById(id);
        await meanwhile();
        return found;
    });

    outbox.length = 0;
    const moved = await api.patch(`/api/v1/events/${event._id}`).set(admin.auth).send({ eventDate: new Date(Date.now() + 2 * 86400000).toISOString() });
    assert.equal(moved.status, 200);
    assert.deepEqual(outbox.map((mail) => mail.to).sort(), everyone);

    await Event.updateOne({ _id: event._id }, { participants: [early.user._id] });
    outbox.length = 0;
    assert.equal((await api.delete(`/api/v1/events/${event._id}`).set(admin.auth)).status, 200);
    assert.deepEqual(outbox.map((mail) => mail.to).sort(), everyone);

    // Two deletes together: one deletes it and tells people, the other finds it gone
    const again = await Event.create({ title: "Study break", eventDate: new Date(Date.now() + 86400000), participants: [early.user._id] });
    let reading = 0;
    let bothRead;
    const both = new Promise((resolve) => { bothRead = resolve; });
    meanwhile = () => { if (++reading === 2) bothRead(); return both; };
    outbox.length = 0;
    const answers = await Promise.all([1, 2].map(() => api.delete(`/api/v1/events/${again._id}`).set(admin.auth)));
    assert.deepEqual(answers.map((res) => res.status).sort(), [200, 404]);
    assert.deepEqual(outbox.map((mail) => mail.to), [early.user.email]);
});

test("an admin deleting someone's event tells the host, and an event under way says it ended early", async () => {
    const admin = await makeAdmin(api);
    const host = await makeProfessional(api, admin);
    const guest = await signUp(api);
    const Event = (await import("../src/modules/events/event.model.js")).default;
    const running = await Event.create({
        title: "Morning stretch", eventDate: new Date(Date.now() - 10 * 60000), durationMinutes: 60,
        host: host.user._id, participants: [guest.user._id, host.user._id],
    });

    outbox.length = 0;
    assert.equal((await api.delete(`/api/v1/events/${running._id}`).set(admin.auth)).status, 200);
    const toGuest = outbox.filter((mail) => mail.to === guest.user.email);
    const toHost = outbox.filter((mail) => mail.to === host.user.email);
    assert.equal(toGuest.length, 1);
    assert.match(toGuest[0].text, /"Morning stretch" on .* has been ended early\./);
    assert.equal(toHost.length, 1, "the host gets one email, not also the guests' one");
    assert.equal(toHost[0].subject, "Your Healing Hive event was removed");
    assert.match(toHost[0].text, /removed by the Healing Hive team\. The people who registered have been told\./);
});
