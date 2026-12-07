import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { start, stop, reset, signUp } from "./setup.js";
import env from "../src/config/env.js";
import { forgetEmailsSent } from "../src/modules/auth/signup.js";

const { outbox } = await import("../src/utils/mailer.js");

let api;
before(async () => { api = await start(); env.confirmSignups = true; });
after(async () => { env.confirmSignups = false; await stop(); });
beforeEach(() => { outbox.length = 0; forgetEmailsSent(); return reset(); });

const details = (overrides = {}) => ({ fullName: "Amina Otieno", email: "amina@example.com", password: "a-good-password-1", consent: true, ...overrides });
const linkIn = (mail) => new URL(mail.text.match(/https?:\/\/\S+\/confirm-email\?token=\S+/)[0]).searchParams.get("token");
const mailsTo = (email) => outbox.filter((mail) => mail.to === email);

test("signing up answers the same whether or not the email has an account", async () => {
    // an existing account, made before confirmation was switched on
    env.confirmSignups = false;
    await signUp(api, { email: "taken@example.com" });
    env.confirmSignups = true;
    outbox.length = 0;

    const fresh = await api.post("/api/v1/auth/register").send(details());
    const taken = await api.post("/api/v1/auth/register").send(details({ email: "taken@example.com", fullName: "Someone Else" }));
    for (const answer of [fresh, taken]) {
        assert.equal(answer.status, 202);
        assert.equal(answer.body.token, undefined);
        assert.equal(answer.body.user, undefined);
    }
    assert.deepEqual(fresh.body, taken.body);
    // no account yet for the new address
    assert.equal(await mongoose.model("User").countDocuments({ email: "amina@example.com" }), 0);

    // the new address gets a link; the owner of the taken one is told, and nothing changes for them
    assert.match(mailsTo("amina@example.com")[0].subject, /Finish creating/);
    const notice = mailsTo("taken@example.com")[0];
    assert.match(notice.subject, /already have/);
    assert.match(notice.text, /\/login/);
    assert.match(notice.text, /\/forgot-password/);
    assert.doesNotMatch(notice.text, /Someone Else/);
    assert.equal((await api.post("/api/v1/auth/login").send({ email: "taken@example.com", password: "correct-horse-1" })).status, 200);

    // the professional form answers the same way too
    const professional = await api.post("/api/v1/auth/register-professional").send(details({
        email: "taken@example.com", phone: "0712 345 678", application: { type: "peer", specialties: ["Grief"] },
    }));
    assert.equal(professional.status, 202);
    assert.deepEqual(professional.body, fresh.body);
});

test("the link makes the account, but only with the password chosen with it", async () => {
    await api.post("/api/v1/auth/register").send(details());
    const token = linkIn(mailsTo("amina@example.com")[0]);

    const wrong = await api.post("/api/v1/auth/confirm-email").send({ token, password: "someone-elses-pass" });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.details[0].field, "password");
    assert.equal(await mongoose.model("User").countDocuments({ email: "amina@example.com" }), 0);

    const made = await api.post("/api/v1/auth/confirm-email").send({ token, password: "a-good-password-1" });
    assert.equal(made.status, 201);
    assert.equal(made.body.user.email, "amina@example.com");
    assert.equal(made.body.user.fullName, "Amina Otieno");
    assert.equal(made.body.user.needsConsent, false);
    assert.equal((await api.get("/api/v1/auth/me").set({ Authorization: `Bearer ${made.body.token}` })).status, 200);

    // used once
    const again = await api.post("/api/v1/auth/confirm-email").send({ token, password: "a-good-password-1" });
    assert.equal(again.status, 400);
    assert.match(again.body.error.message, /expired or was already used/);
    assert.equal(await mongoose.model("PendingSignup").countDocuments(), 0);
});

test("someone else signing up with your address can't choose your password", async () => {
    // the attacker signs up first with the victim's address, then the victim does
    await api.post("/api/v1/auth/register").send(details({ password: "attackers-pass-1", fullName: "Not Amina" }));
    await api.post("/api/v1/auth/register").send(details());
    const [attackersLink, ownLink] = mailsTo("amina@example.com").map(linkIn);

    // the victim opens the attacker's link by mistake: their own password doesn't fit it
    assert.equal((await api.post("/api/v1/auth/confirm-email").send({ token: attackersLink, password: "a-good-password-1" })).status, 400);
    const made = await api.post("/api/v1/auth/confirm-email").send({ token: ownLink, password: "a-good-password-1" });
    assert.equal(made.status, 201);
    assert.equal(made.body.user.fullName, "Amina Otieno");
    // and the attacker's link is gone with it
    assert.equal((await api.post("/api/v1/auth/confirm-email").send({ token: attackersLink, password: "attackers-pass-1" })).status, 400);
});

test("a professional's application is made with the account", async () => {
    const sent = await api.post("/api/v1/auth/register-professional").send(details({
        phone: "0712 345 678", application: { type: "therapist", licenseNumber: "KCPA-777", specialties: ["Grief"] },
    }));
    assert.equal(sent.status, 202);
    assert.equal(await mongoose.model("Professional").countDocuments(), 0);
    const made = await api.post("/api/v1/auth/confirm-email").send({ token: linkIn(mailsTo("amina@example.com")[0]), password: "a-good-password-1" });
    assert.equal(made.status, 201);
    assert.equal(made.body.user.accountType, "professional");
    const profile = await api.get("/api/v1/professionals/me").set({ Authorization: `Bearer ${made.body.token}` });
    assert.equal(profile.body.status, "pending");
    assert.deepEqual(profile.body.specialties, ["Grief"]);
    assert.match(mailsTo("amina@example.com").at(-1).subject, /received your/);
});

test("sign-ups can't fill someone's inbox, and links run out", async () => {
    for (let i = 0; i < 6; i++) assert.equal((await api.post("/api/v1/auth/register").send(details())).status, 202);
    assert.equal(mailsTo("amina@example.com").length, 3);
    assert.ok(await mongoose.model("PendingSignup").countDocuments({ email: "amina@example.com" }) <= 3);

    const token = linkIn(mailsTo("amina@example.com")[0]);
    await mongoose.model("PendingSignup").updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await api.post("/api/v1/auth/confirm-email").send({ token, password: "a-good-password-1" })).status, 400);
    // a broken link is refused before anything is looked up
    assert.equal((await api.post("/api/v1/auth/confirm-email").send({ token: "short", password: "x" })).status, 400);
});

test("without an email provider, signing up still makes the account at once", async () => {
    env.confirmSignups = false;
    try {
        const made = await api.post("/api/v1/auth/register").send(details());
        assert.equal(made.status, 201);
        assert.ok(made.body.token);
        assert.equal((await api.post("/api/v1/auth/register").send(details())).status, 409);
    } finally {
        env.confirmSignups = true;
    }
});
