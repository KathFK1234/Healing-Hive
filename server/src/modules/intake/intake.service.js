import crypto from "node:crypto";
import { z } from "zod";
import IntakeNote from "./intakeNote.model.js";
import IntakeToken from "./intakeToken.model.js";
import env from "../../config/env.js";
import ApiError from "../../utils/ApiError.js";
import { seal, unseal } from "../../utils/seal.js";
import { safetyReplyFor, CRISIS_CONTACTS } from "../../utils/crisis.js";

// Intake notes are switched off unless INTAKE_NOTES_ENABLED is "true". While
// off, every route that belongs to them answers like a route that does not
// exist. The legal and clinical checks listed in the README come first.
export function requireIntake(req, res, next) {
    if (!env.intakeNotesEnabled) throw ApiError.notFound("Route");
    next();
}

// What a note can hold: only what the person says about themselves. The web
// app's copy is client/src/lib/intake.js (tests keep the two in step). There is
// deliberately no field for a diagnosis, a trait, a risk level or anything
// else someone (or something) has concluded about them.
export const FIELDS = {
    whatBringsYou: { label: "What brings me", max: 1000 },
    hopes: { label: "What I hope for", max: 1000 },
    avoid: { label: "Things to avoid", max: 1000 },
    language: { label: "Preferred language", max: 60 },
    pronouns: { label: "Pronouns", max: 40 },
    freeText: { label: "Anything else", max: 2000 },
};

// Text arrives from someone's assistant, so control characters other than line
// breaks and tabs are taken out (they can hide text when it is shown).
// eslint-disable-next-line no-control-regex
const clean = (value) => value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim();

const fieldSchema = (max) => z.string().max(max * 2).transform(clean).pipe(z.string().max(max, `Keep this under ${max} characters`));

export const noteFieldsSchema = z.object(Object.fromEntries(
    Object.entries(FIELDS).map(([key, { max }]) => [key, fieldSchema(max).optional()]),
)).strict().transform((fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value)))
    .refine((fields) => Object.keys(fields).length > 0, "Write at least one part of the note");

const PURPOSE = "intake-notes";
export const DRAFT_DAYS = 30;
export const AFTER_SESSION_HOURS = 24;
export const MAX_DRAFTS = 5;
export const MAX_TOKENS = 5;
export const TOKEN_DAYS = [7, 30, 90];

const days = (count) => new Date(Date.now() + count * 24 * 3600 * 1000);
export const draftExpiry = () => days(DRAFT_DAYS);
export const sessionEnd = (session) => new Date(session.scheduledAt.getTime() + session.durationMinutes * 60 * 1000);
export const shareExpiry = (session) => new Date(sessionEnd(session).getTime() + AFTER_SESSION_HOURS * 3600 * 1000);

export const sealFields = (userId, fields) => seal(PURPOSE, JSON.stringify(fields), userId);
export const openFields = (note) => JSON.parse(unseal(PURPOSE, note.sealed, note.user._id ?? note.user));
// null when the note can no longer be opened (JWT_SECRET changed, or a
// damaged record): one such note must not break the list or the download
export function tryOpenFields(note) {
    try {
        return openFields(note);
    } catch {
        return null;
    }
}

// The safety reply the companion gives, when anything in the note needs it
export function safetyFor(fields) {
    const reply = safetyReplyFor(Object.values(fields).join("\n"));
    return reply ? { reply, contacts: CRISIS_CONTACTS } : null;
}

// Gone from the moment it expires, whether or not the database has deleted it yet
export const live = () => ({ expiresAt: { $gt: new Date() } });

export const nameOf = (user) => user?.fullName || "Someone who has left Healing Hive";

// What the person sees of their own note
export async function ownerView(note) {
    await note.populate([
        { path: "share.professional", select: "user", populate: { path: "user", select: "fullName" } },
        { path: "share.session", select: "scheduledAt durationMinutes status" },
        { path: "views.viewer", select: "fullName" },
    ]);
    const fields = tryOpenFields(note);
    return {
        _id: note._id,
        status: note.status,
        from: note.from,
        fields,
        unreadable: fields === null,
        safety: fields && safetyFor(fields),
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        expiresAt: note.expiresAt,
        share: note.status === "shared" ? {
            therapist: nameOf(note.share.professional?.user),
            session: note.share.session ? { _id: note.share.session._id, scheduledAt: note.share.session.scheduledAt } : null,
            sharedAt: note.share.sharedAt,
            // The booking was cancelled: the therapist can no longer open it
            ended: note.share.session?.status !== "pending" && note.share.session?.status !== "confirmed" && note.share.session?.status !== "completed",
        } : null,
        views: note.views.map((view) => ({ by: nameOf(view.viewer), at: view.at })),
    };
}

export async function createDraft(user, fields, from) {
    const drafts = await IntakeNote.countDocuments({ user: user._id, status: "draft", ...live() });
    if (drafts >= MAX_DRAFTS) {
        throw ApiError.conflict(`There are already ${MAX_DRAFTS} drafts waiting. Review or delete them in Healing Hive first`);
    }
    const note = await IntakeNote.create({ user: user._id, sealed: sealFields(user._id, fields), from, expiresAt: draftExpiry() });
    // Calls that arrived together all counted fewer than the limit: the ones
    // past it take themselves back out
    const newer = await IntakeNote.countDocuments({ user: user._id, status: "draft", ...live(), _id: { $lte: note._id } });
    if (newer > MAX_DRAFTS) {
        await IntakeNote.deleteOne({ _id: note._id });
        throw ApiError.conflict(`There are already ${MAX_DRAFTS} drafts waiting. Review or delete them in Healing Hive first`);
    }
    return note;
}

// Keys: "hhi_" and 32 random bytes. Only the SHA-256 is stored; with that much
// randomness a slow hash would add nothing.
export const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
export const newToken = () => `hhi_${crypto.randomBytes(32).toString("base64url")}`;

export async function userForToken(token) {
    if (typeof token !== "string" || !/^hhi_[\w-]{43}$/.test(token)) return null;
    const record = await IntakeToken.findOneAndUpdate(
        { tokenHash: hashToken(token), scope: "intake:draft", ...live() },
        { lastUsedAt: new Date() },
        { returnDocument: "after" },
    ).populate("user");
    return record?.user ? { user: record.user, token: record } : null;
}
