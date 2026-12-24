import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { start, stop, reset, signUp, makeAdmin, makeProfessional, uploadCertificate } from "./setup.js";

const { outbox } = await import("../src/utils/mailer.js");

let api;
before(async () => { api = await start(); });
after(stop);
beforeEach(reset);

test("a professional is only listed after an admin approves them", async () => {
    const admin = await makeAdmin(api);
    const applicant = await signUp(api);

    const application = await api.post("/api/v1/professionals/apply").set(applicant.auth)
        .send({ type: "peer", bio: "Trained peer counsellor" });
    assert.equal(application.status, 201);
    assert.equal(application.body.status, "pending");

    let directory = await api.get("/api/v1/professionals");
    assert.equal(directory.body.total, 0);
    assert.equal((await api.get(`/api/v1/professionals/${application.body._id}`)).status, 404);

    // applicants cannot approve themselves
    const selfApprove = await api.patch(`/api/v1/admin/applications/${application.body._id}`).set(applicant.auth).send({ status: "approved" });
    assert.equal(selfApprove.status, 403);

    // not without a certificate to check
    const early = await api.patch(`/api/v1/admin/applications/${application.body._id}`).set(admin.auth).send({ status: "approved" });
    assert.equal(early.status, 400);
    assert.match(early.body.error.message, /no certificate/);

    await uploadCertificate(api, applicant);
    assert.equal((await api.patch(`/api/v1/admin/applications/${application.body._id}`).set(admin.auth).send({ status: "approved" })).status, 200);
    directory = await api.get("/api/v1/professionals");
    assert.equal(directory.body.total, 1);
    assert.equal(directory.body.items[0].licenseNumber, undefined);

    const me = await api.get("/api/v1/auth/me").set(applicant.auth);
    assert.equal(me.body.role, "peer");
});

test("therapists must give a licence number to apply", async () => {
    const applicant = await signUp(api);
    const res = await api.post("/api/v1/professionals/apply").set(applicant.auth).send({ type: "therapist" });
    assert.equal(res.status, 400);
});

test("booking takes the slot, and nobody else can book it", async () => {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);
    const other = await signUp(api);

    const profile = await api.get(`/api/v1/professionals/${therapist.profileId}`);
    assert.ok(profile.body.slots.length > 0);
    const slot = profile.body.slots[0];

    const booked = await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot });
    assert.equal(booked.status, 201);
    assert.equal(booked.body.status, "pending");
    assert.equal(booked.body.price.amount, 3000);

    const clash = await api.post("/api/v1/sessions").set(other.auth).send({ professionalId: therapist.profileId, scheduledAt: slot });
    assert.equal(clash.status, 409);

    const after = await api.get(`/api/v1/professionals/${therapist.profileId}`);
    assert.ok(!after.body.slots.includes(slot));

    // cancelling frees the slot again
    const cancelled = await api.patch(`/api/v1/sessions/${booked.body._id}/status`).set(client.auth).send({ status: "cancelled" });
    assert.equal(cancelled.status, 200);
    const rebook = await api.post("/api/v1/sessions").set(other.auth).send({ professionalId: therapist.profileId, scheduledAt: slot });
    assert.equal(rebook.status, 201);
});

test("two people booking the same slot at the same moment: exactly one succeeds", async () => {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const people = await Promise.all([signUp(api), signUp(api), signUp(api)]);
    const slot = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots[0];

    const results = await Promise.all(people.map((person) =>
        api.post("/api/v1/sessions").set(person.auth).send({ professionalId: therapist.profileId, scheduledAt: slot })
    ));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409, 409]);
});

test("one person can only have a few requests waiting at once", async () => {
    const admin = await makeAdmin(api);
    const therapists = [];
    for (let i = 0; i < 4; i++) therapists.push(await makeProfessional(api, admin));
    const client = await signUp(api);
    const book = async (therapist, index) => {
        const slot = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots[index];
        return api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot });
    };

    // three with one professional, then a fourth is refused
    const first = [];
    for (let i = 0; i < 3; i++) first.push((await book(therapists[0], i)).body);
    let refused = await book(therapists[0], 3);
    assert.equal(refused.status, 400);
    assert.match(refused.body.error.message, /3 requests waiting/);

    // an answered request no longer counts, and cancelling one frees a place
    await api.patch(`/api/v1/sessions/${first[0]._id}/status`).set(therapists[0].auth).send({ status: "confirmed" });
    assert.equal((await book(therapists[0], 4)).status, 201);
    await api.patch(`/api/v1/sessions/${first[1]._id}/status`).set(client.auth).send({ status: "cancelled" });
    assert.equal((await book(therapists[0], 5)).status, 201);

    // ten waiting in all: 3 above, then 3 + 3 + 1 more
    for (const therapist of therapists.slice(1, 3)) {
        for (let i = 0; i < 3; i++) assert.equal((await book(therapist, i)).status, 201);
    }
    assert.equal((await book(therapists[3], 0)).status, 201);
    refused = await book(therapists[3], 1);
    assert.equal(refused.status, 400);
    assert.match(refused.body.error.message, /10 session requests waiting/);
});

test("requests sent together cannot pass the waiting limit", async () => {
    const professional = await makeProfessional(api, await makeAdmin(api));
    const { slots } = (await api.get(`/api/v1/professionals/${professional.profileId}`)).body;
    const client = await signUp(api);
    const answers = await Promise.all(slots.slice(0, 8).map((scheduledAt) =>
        api.post("/api/v1/sessions").set(client.auth).send({ professionalId: professional.profileId, scheduledAt })));
    assert.ok(answers.filter((answer) => answer.status === 201).length <= 3);
});

test("a session cancelled twice at once is cancelled, and announced, once", async () => {
    const professional = await makeProfessional(api, await makeAdmin(api));
    const { slots } = (await api.get(`/api/v1/professionals/${professional.profileId}`)).body;
    const client = await signUp(api);
    const session = await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: professional.profileId, scheduledAt: slots[0] });
    outbox.length = 0;
    const answers = await Promise.all([1, 2, 3].map(() =>
        api.patch(`/api/v1/sessions/${session.body._id}/status`).set(client.auth).send({ status: "cancelled" })));
    assert.equal(answers.filter((answer) => answer.status === 200).length, 1);
    assert.equal(outbox.length, 1);
});

test("cancelling does not show the client the professional's private meeting room", async () => {
    const admin = await makeAdmin(api);
    const professional = await makeProfessional(api, admin, { meetingLink: "https://meet.example.com/private" });
    const client = await signUp(api);
    const { body: profile } = await api.get(`/api/v1/professionals/${professional.profileId}`);
    const { body: session } = await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: professional.profileId, scheduledAt: profile.slots[0] });

    const cancelled = await api.patch(`/api/v1/sessions/${session._id}/status`).set(client.auth).send({ status: "cancelled" });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.professional, professional.profileId);
    assert.doesNotMatch(JSON.stringify(cancelled.body), /private/);
});

test("a cancel that lands while the meeting is being arranged is not undone", async (t) => {
    const Session = (await import("../src/modules/sessions/session.model.js")).default;
    const admin = await makeAdmin(api);
    const professional = await makeProfessional(api, admin);
    const client = await signUp(api);
    const { body: profile } = await api.get(`/api/v1/professionals/${professional.profileId}`);
    const { body: session } = await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: professional.profileId, scheduledAt: profile.slots[0] });

    // The client's cancel arrives straight after the confirm has claimed the session
    const updateOne = Session.updateOne.bind(Session);
    let cancelled = false;
    t.mock.method(Session, "updateOne", async (...args) => {
        const answer = await updateOne(...args);
        if (!cancelled) {
            cancelled = true;
            await Session.collection.updateOne({ _id: new mongoose.Types.ObjectId(session._id) }, { $set: { status: "cancelled", active: false } });
        }
        return answer;
    });

    const confirm = await api.patch(`/api/v1/sessions/${session._id}/status`).set(professional.auth).send({ status: "confirmed" });
    assert.equal(confirm.status, 409);
    const saved = await Session.findById(session._id);
    assert.equal(saved.status, "cancelled");
    assert.equal(saved.meetingUrl, undefined);
});

test("times outside the professional's hours cannot be booked", async () => {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);

    const res = await api.post("/api/v1/sessions").set(client.auth)
        .send({ professionalId: therapist.profileId, scheduledAt: new Date(Date.now() + 60 * 1000).toISOString() });
    assert.equal(res.status, 409);
});

test("only the people in a session can see or change it", async () => {
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const otherTherapist = await makeProfessional(api, admin, { licenseNumber: "KCPA-0002" });
    const client = await signUp(api);
    const stranger = await signUp(api);
    const slot = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots[0];
    const session = (await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot })).body;

    // a different therapist cannot touch it (the old API let any therapist do this)
    const hijack = await api.patch(`/api/v1/sessions/${session._id}/status`).set(otherTherapist.auth).send({ status: "confirmed" });
    assert.equal(hijack.status, 404);
    assert.equal((await api.patch(`/api/v1/sessions/${session._id}/status`).set(stranger.auth).send({ status: "cancelled" })).status, 404);

    // clients cannot confirm their own booking, and are told who can
    const selfConfirm = await api.patch(`/api/v1/sessions/${session._id}/status`).set(client.auth).send({ status: "confirmed" });
    assert.equal(selfConfirm.status, 403);
    assert.equal(selfConfirm.body.error.message, "Only the professional can mark a session confirmed");

    const confirmed = await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "confirmed" });
    assert.equal(confirmed.status, 200);
    const selfComplete = await api.patch(`/api/v1/sessions/${session._id}/status`).set(client.auth).send({ status: "completed" });
    assert.equal(selfComplete.status, 403);
    assert.equal(selfComplete.body.error.message, "Only the professional can mark a session completed");

    // private notes are for the professional only
    await api.put(`/api/v1/sessions/${session._id}/notes`).set(therapist.auth).send({ privateNotes: "Follow up on sleep" });
    const assigned = await api.get("/api/v1/sessions/assigned").set(therapist.auth);
    assert.equal(assigned.body[0].privateNotes, "Follow up on sleep");
    const mine = await api.get("/api/v1/sessions/mine").set(client.auth);
    assert.equal(mine.body.length, 1);
    assert.equal(mine.body[0].privateNotes, undefined);
    assert.equal((await api.get("/api/v1/sessions/mine").set(stranger.auth)).body.length, 0);
});

test("a professional can page back through every completed session and its notes", async () => {
    const Session = (await import("../src/modules/sessions/session.model.js")).default;
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);
    const hour = 60 * 60 * 1000;
    const base = { client: client.user._id, professional: therapist.profileId, durationMinutes: 50 };
    // 45 completed sessions, the newest 25 at the same time, each with notes
    await Session.insertMany(Array.from({ length: 45 }, (_, i) => ({
        ...base, status: "completed", privateNotes: `Notes ${i}`,
        scheduledAt: new Date(Date.now() - (i < 25 ? 1 : i) * 24 * hour),
    })));
    await Session.insertMany([
        { ...base, status: "pending", scheduledAt: new Date(Date.now() + 48 * hour) },
        { ...base, status: "pending", scheduledAt: new Date(Date.now() - 48 * hour) },
        { ...base, status: "confirmed", scheduledAt: new Date(Date.now() - 3 * hour) },
        { ...base, status: "cancelled", scheduledAt: new Date(Date.now() + 72 * hour) },
    ]);

    // open work only: the request still to answer and the session to wrap up
    const open = (await api.get("/api/v1/sessions/assigned").set(therapist.auth)).body;
    assert.deepEqual(open.map((session) => session.status).sort(), ["confirmed", "pending"]);

    const seen = [];
    let page = (await api.get("/api/v1/sessions/assigned").query({ status: "completed" }).set(therapist.auth)).body;
    while (page.length) {
        assert.ok(page.length <= 20);
        seen.push(...page);
        const last = page.at(-1);
        page = (await api.get("/api/v1/sessions/assigned").query({ status: "completed", before: last.scheduledAt, beforeId: last._id }).set(therapist.auth)).body;
    }
    assert.equal(seen.length, 45);
    assert.equal(new Set(seen.map((session) => session.privateNotes)).size, 45);
    assert.ok(seen.every((session, i) => i === 0 || session.scheduledAt <= seen[i - 1].scheduledAt));

    assert.equal((await api.get("/api/v1/sessions/assigned").query({ status: "cancelled" }).set(therapist.auth)).status, 400);
});

test("a client cannot cancel a session once it has started, but the professional can", async () => {
    const mongoose = (await import("mongoose")).default;
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);
    const slot = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots[0];
    const session = (await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot })).body;
    await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "confirmed" });

    // It started ten minutes ago
    await mongoose.model("Session").updateOne({ _id: session._id }, { scheduledAt: new Date(Date.now() - 10 * 60 * 1000) });

    const byClient = await api.patch(`/api/v1/sessions/${session._id}/status`).set(client.auth).send({ status: "cancelled" });
    assert.equal(byClient.status, 400);
    const byProfessional = await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "cancelled" });
    assert.equal(byProfessional.status, 200);
});

test("a request whose time has passed cannot be confirmed, only declined", async () => {
    const mongoose = (await import("mongoose")).default;
    const admin = await makeAdmin(api);
    const therapist = await makeProfessional(api, admin);
    const client = await signUp(api);
    const [slot] = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots;
    const session = (await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot })).body;
    await mongoose.model("Session").updateOne({ _id: session._id }, { scheduledAt: new Date(Date.now() - 10 * 60 * 1000) });

    const late = await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "confirmed" });
    assert.equal(late.status, 400);
    assert.match(late.body.error.message, /time has passed/);

    const declined = await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "cancelled" });
    assert.equal(declined.status, 200);

    // a change nobody can make is still refused as impossible
    for (const who of [therapist, client]) {
        const reopen = await api.patch(`/api/v1/sessions/${session._id}/status`).set(who.auth).send({ status: "confirmed" });
        assert.equal(reopen.status, 400);
        assert.equal(reopen.body.error.message, "A cancelled session cannot be marked confirmed");
    }
});

test("a request from someone who has deleted their account cannot be confirmed, only declined", async () => {
    const mongoose = (await import("mongoose")).default;
    const therapist = await makeProfessional(api, await makeAdmin(api));
    const client = await signUp(api);
    const [slot] = (await api.get(`/api/v1/professionals/${therapist.profileId}`)).body.slots;
    const session = (await api.post("/api/v1/sessions").set(client.auth).send({ professionalId: therapist.profileId, scheduledAt: slot })).body;
    // As it is when the request was saved while the account was being deleted
    await mongoose.model("User").deleteOne({ _id: client.user._id });

    const confirm = await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "confirmed" });
    assert.equal(confirm.status, 409);
    assert.match(confirm.body.error.message, /deleted their Healing Hive account/);
    assert.equal((await mongoose.model("Session").findById(session._id)).status, "pending");
    const decline = await api.patch(`/api/v1/sessions/${session._id}/status`).set(therapist.auth).send({ status: "cancelled" });
    assert.equal(decline.status, 200);
});

test("directory filters only offer what the directory lists", async () => {
    const admin = await makeAdmin(api);
    await makeProfessional(api, admin, { specialties: ["Anxiety"], languages: ["English"] });
    await makeProfessional(api, admin, { type: "institution", licenseNumber: undefined, organisationName: "A Clinic", specialties: ["Family Therapy"], languages: ["Kikuyu"] });

    const filters = (await api.get("/api/v1/professionals/filters")).body;
    assert.deepEqual(filters, { specialties: ["Anxiety"], languages: ["English"] });
    const listed = (await api.get("/api/v1/professionals").query({ specialty: "Family Therapy" })).body;
    assert.equal(listed.total, 0, "the directory never lists institutions");
});
