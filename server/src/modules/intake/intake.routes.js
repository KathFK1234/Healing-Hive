import express from "express";
import { z } from "zod";
import IntakeNote from "./intakeNote.model.js";
import IntakeToken from "./intakeToken.model.js";
import Session from "../sessions/session.model.js";
import Professional from "../professionals/professional.model.js";
import ApiError from "../../utils/ApiError.js";
import { authenticate, requireRole } from "../../middleware/auth.js";
import { validate, validateId, objectId } from "../../middleware/validate.js";
import {
    requireIntake, noteFieldsSchema, sealFields, tryOpenFields, safetyFor, live, draftExpiry, sessionEnd, shareExpiry,
    newToken, ownerView, nameOf, MAX_TOKENS, TOKEN_DAYS,
} from "./intake.service.js";
import { hashToken } from "../../utils/hashToken.js";

const router = express.Router();

// Switched off: every route below answers 404, as if it did not exist
router.use(requireIntake);

router.use(authenticate);

// Only verified therapists can receive a note: an approved therapist profile
// (licence and certificate checked by an admin). Peer counsellors,
// institutions and admins never can.
const therapistProfile = (filter) => Professional.findOne({ ...filter, type: "therapist", status: "approved" });

// ---- The person's own notes (clients only)
const client = requireRole("user");

async function ownNote(req) {
    const note = await IntakeNote.findOne({ _id: req.params.id, user: req.user._id, ...live() });
    if (!note) throw ApiError.notFound("Note");
    return note;
}

router.get("/notes", client, async (req, res) => {
    const notes = await IntakeNote.find({ user: req.user._id, ...live() }).sort({ createdAt: -1 }).limit(20);
    res.json(await Promise.all(notes.map(ownerView)));
});

router.patch("/notes/:id", client, validateId, validate({ body: noteFieldsSchema }), async (req, res) => {
    const note = await ownNote(req);
    if (note.status !== "draft") throw ApiError.conflict("Take this note back from the therapist before changing it");
    note.sealed = sealFields(req.user._id, req.body);
    note.expiresAt = draftExpiry();
    await note.save();
    res.json(await ownerView(note));
});

router.delete("/notes/:id", client, validateId, async (req, res) => {
    const deleted = await IntakeNote.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!deleted) throw ApiError.notFound("Note");
    res.json({ message: "Deleted" });
});

// Bookings a note can go to: the person's own, still to come or under way,
// with a verified therapist
async function shareableSessions(userId) {
    const sessions = await Session.find({ client: userId, active: true })
        .populate({ path: "professional", select: "user type status", populate: { path: "user", select: "fullName" } })
        .sort({ scheduledAt: 1 });
    const now = new Date();
    return sessions.filter((session) => sessionEnd(session) > now
        && session.professional?.type === "therapist" && session.professional.status === "approved");
}

router.get("/bookings", client, async (req, res) => {
    const sessions = await shareableSessions(req.user._id);
    res.json(sessions.map((session) => ({ _id: session._id, scheduledAt: session.scheduledAt, therapist: nameOf(session.professional.user) })));
});

const shareSchema = z.object({
    sessionId: objectId,
    // Set once the person has seen the safety reply for a note that needs it
    confirmSafety: z.boolean().optional(),
});

router.post("/notes/:id/share", client, validateId, validate({ body: shareSchema }), async (req, res) => {
    const note = await ownNote(req);
    if (note.status !== "draft") throw ApiError.conflict("This note is already shared. Take it back first to share it with someone else");
    const session = (await shareableSessions(req.user._id)).find((candidate) => candidate._id.equals(req.body.sessionId));
    if (!session) throw ApiError.badRequest("Choose one of your upcoming sessions with a verified therapist", [{ field: "sessionId", message: "Not a session this note can go to" }]);

    // Words that need the safety reply are never passed on without the person
    // seeing it first and choosing to share anyway
    const fields = tryOpenFields(note);
    if (!fields) throw ApiError.conflict("This note can no longer be opened, so it can't be shared. Please delete it");
    const safety = safetyFor(fields);
    if (safety && !req.body.confirmSafety) {
        return res.status(409).json({ error: { code: "SAFETY_CHECK", message: "Before you share this, please read this message", details: [] }, safety });
    }

    const shared = await IntakeNote.findOneAndUpdate(
        { _id: note._id, status: "draft" },
        {
            status: "shared",
            share: { session: session._id, professional: session.professional._id, sharedAt: new Date() },
            expiresAt: shareExpiry(session),
        },
        { returnDocument: "after" },
    );
    if (!shared) throw ApiError.conflict("This note changed while you were sharing it. Please try again");
    res.json(await ownerView(shared));
});

// Taken back: the therapist can no longer open it, and it is a draft again
router.post("/notes/:id/unshare", client, validateId, async (req, res) => {
    const note = await ownNote(req);
    if (note.status !== "shared") throw ApiError.conflict("This note is not shared");
    note.status = "draft";
    note.share = undefined;
    note.expiresAt = draftExpiry();
    await note.save();
    res.json(await ownerView(note));
});

// ---- Keys for the person's own assistant
router.get("/tokens", client, async (req, res) => {
    const tokens = await IntakeToken.find({ user: req.user._id, ...live() }).sort({ createdAt: -1 });
    res.json(tokens.map(({ _id, name, scope, createdAt, lastUsedAt, expiresAt }) => ({ _id, name, scope, createdAt, lastUsedAt, expiresAt })));
});

const tokenSchema = z.object({
    name: z.string().trim().min(1, "Give the key a name, such as the assistant's").max(40),
    days: z.union(TOKEN_DAYS.map((count) => z.literal(count))).default(30),
});

router.post("/tokens", client, validate({ body: tokenSchema }), async (req, res) => {
    if (await IntakeToken.countDocuments({ user: req.user._id, ...live() }) >= MAX_TOKENS) {
        throw ApiError.conflict(`You can have up to ${MAX_TOKENS} keys. Remove one you no longer use first`);
    }
    const token = newToken();
    const record = await IntakeToken.create({
        user: req.user._id,
        name: req.body.name,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + req.body.days * 24 * 3600 * 1000),
    });
    // The only time the key itself is ever sent
    res.status(201).json({ _id: record._id, name: record.name, scope: record.scope, createdAt: record.createdAt, expiresAt: record.expiresAt, token });
});

router.delete("/tokens/:id", client, validateId, async (req, res) => {
    const deleted = await IntakeToken.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!deleted) throw ApiError.notFound("Key");
    res.json({ message: "Deleted" });
});

// ---- Therapists: only notes shared with them, for that booking
const therapist = requireRole("therapist");

// A note is readable while it is shared to a booking with this therapist that
// was not cancelled, until 24 hours after the session ends
async function readableFor(req, filter) {
    const profile = await therapistProfile({ user: req.user._id });
    if (!profile) return { profile: null, notes: [] };
    const notes = await IntakeNote.find({ status: "shared", "share.professional": profile._id, ...live(), ...filter })
        .populate("share.session", "status scheduledAt durationMinutes client professional");
    return {
        profile,
        notes: notes.filter((note) => note.share.session && note.share.session.status !== "cancelled"
            && note.share.session.professional.equals(profile._id) && note.share.session.client?.equals(note.user)),
    };
}

// Which of their bookings have a note waiting: the ids only, never the words
router.get("/shared", therapist, async (req, res) => {
    const { notes } = await readableFor(req, {});
    res.json(notes.map((note) => ({ session: note.share.session._id, sharedAt: note.share.sharedAt })));
});

// Opening a note is logged, and the person sees who opened it and when
router.get("/sessions/:id", therapist, validateId, async (req, res) => {
    const { notes } = await readableFor(req, { "share.session": req.params.id });
    const note = notes[0];
    if (!note) throw ApiError.notFound("Note");
    await IntakeNote.updateOne({ _id: note._id }, { $push: { views: { $each: [{ viewer: req.user._id, at: new Date() }], $slice: -100 } } });
    const fields = tryOpenFields(note);
    if (!fields) throw ApiError.notFound("Note");
    res.set("Cache-Control", "no-store");
    // Plain text only: the web app shows it as text, never as HTML or links
    res.json({
        session: note.share.session._id,
        sharedAt: note.share.sharedAt,
        fields,
    });
});

export default router;
