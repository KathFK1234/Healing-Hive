import User from "../users/user.model.js";
import Professional from "../professionals/professional.model.js";
import Certificate from "../professionals/certificate.model.js";
import { certificateSummary } from "../professionals/certificate.js";
import Session from "../sessions/session.model.js";
import Review from "../reviews/review.model.js";
import { refreshRating } from "../reviews/review.routes.js";
import Mood from "../moods/mood.model.js";
import Journal from "../journal/journal.model.js";
import Reminder from "../reminders/reminder.model.js";
import AiMessage from "../ai/aiMessage.model.js";
import Event from "../events/event.model.js";
import Nugget from "../nuggets/nugget.model.js";
import IntakeNote from "../intake/intakeNote.model.js";
import IntakeToken from "../intake/intakeToken.model.js";
import { ownerView, live, draftExpiry } from "../intake/intake.service.js";
import { cancelUpcomingSessions } from "../sessions/cancel.js";
import { cancelMeeting } from "../sessions/meeting.js";
import { when } from "../sessions/session.controller.js";
import { decrypt, revoke, forget } from "../google/google.service.js";
import { sendMail } from "../../utils/mailer.js";
import env from "../../config/env.js";

// What a person can download about themselves (Kenya's Data Protection Act
// 2019, right of access), and what deleting an account removes (right to
// erasure). The privacy notice (client/src/pages/Privacy.jsx) describes both:
// keep it in step with what happens here.

// Fields that are only the database's own bookkeeping
const plain = (doc) => {
    if (!doc) return doc;
    const { __v, user, ...rest } = doc;
    return rest;
};

export async function exportAccount(user) {
    const id = user._id;
    const professional = await Professional.findOne({ user: id }).select("+licenseNumber +google").lean();
    const [moods, journal, companion, reminders, savedNuggets, sessions, reviews, events, hostedEvents, nuggetsWritten] = await Promise.all([
        Mood.find({ user: id }).sort({ createdAt: 1 }).lean(),
        Journal.find({ user: id }).sort({ createdAt: 1 }).lean(),
        AiMessage.find({ user: id }).sort({ createdAt: 1 }).lean(),
        Reminder.find({ user: id }).sort({ createdAt: 1 }).lean(),
        Nugget.find({ _id: { $in: user.savedNuggets } }).select("title topic").lean(),
        Session.find({ client: id }).sort({ scheduledAt: 1 })
            .populate({ path: "professional", select: "title user", populate: { path: "user", select: "fullName" } }).lean(),
        Review.find({ client: id }).populate({ path: "professional", select: "user", populate: { path: "user", select: "fullName" } }).lean(),
        Event.find({ participants: id }).select("title eventDate durationMinutes").lean(),
        Event.find({ host: id }).select("-participants").lean(),
        Nugget.find({ author: id }).lean(),
    ]);
    const nameOf = (professionalDoc) => professionalDoc?.user?.fullName || "A professional who has left Healing Hive";

    const data = {
        about: "Everything Healing Hive keeps about you, as of exportedAt. Dates are in UTC.",
        exportedAt: new Date(),
        account: {
            fullName: user.fullName,
            email: user.email,
            phone: user.phone,
            preferredLanguage: user.preferredLanguage,
            role: user.role,
            accountType: user.accountType,
            createdAt: user.createdAt,
            privacyConsent: user.consent,
        },
        moods: moods.map(plain),
        journal: journal.map(plain),
        companionMessages: companion.map(plain),
        reminders: reminders.map(plain),
        savedNuggets: savedNuggets.map(plain),
        sessions: sessions.map(({ __v, client, active, professional, ...session }) => ({ ...session, professional: nameOf(professional) })),
        ratingsYouGave: reviews.map(({ __v, client, professional, ...review }) => ({ ...review, professional: nameOf(professional) })),
        eventsYouRegisteredFor: events.map(plain),
        eventsYouHost: hostedEvents.map(({ __v, host, ...event }) => event),
        nuggetsYouWrote: nuggetsWritten.map(({ __v, author, ...nugget }) => nugget),
    };

    // Intake notes (in the clear, as the person sees them) and the keys their
    // assistants use: names and dates only, never the key or its hash
    const [intakeNotes, intakeKeys] = await Promise.all([
        IntakeNote.find({ user: id, ...live() }).sort({ createdAt: 1 }),
        IntakeToken.find({ user: id, ...live() }).sort({ createdAt: 1 }).lean(),
    ]);
    if (intakeNotes.length || intakeKeys.length) {
        data.intakeNotes = await Promise.all(intakeNotes.map(async (note) => {
            const { _id, safety, ...rest } = await ownerView(note);
            return rest;
        }));
        data.intakeKeys = intakeKeys.map(({ name, scope, createdAt, lastUsedAt, expiresAt }) => ({ name, scope, createdAt, lastUsedAt, expiresAt }));
    }

    if (professional) {
        const { google, ...profile } = plain(professional);
        const [certificate, held, ratings] = await Promise.all([
            Certificate.findOne({ professional: professional._id }),
            Session.find({ professional: professional._id }).select("+privateNotes").sort({ scheduledAt: 1 }).populate("client", "fullName").lean(),
            Review.find({ professional: professional._id }).select("rating comment createdAt").lean(),
        ]);
        data.professional = {
            profile: { ...profile, googleCalendar: google?.email || (profile.calendarConnected ? "connected" : null) },
            certificate: certificateSummary(certificate) || null,
            sessionsYouHeld: held.map(({ __v, active, professional: _, client, googleEventId, ...session }) => ({ ...session, client: client?.fullName || "A client who has left Healing Hive" })),
            ratingsYouReceived: ratings.map(plain),
        };
    }
    return data;
}

// Everything is removed at once, except:
// - sessions that took place stay in the other person's records, without the
//   deleted person (a client's name and note, or a professional's private notes);
// - nuggets they wrote stay published, without their name.
// Upcoming sessions and events are cancelled and the other people told. Each
// step can safely run again, so if one fails the person can simply try again;
// the account itself goes last.
export async function deleteAccount(user) {
    const id = user._id;
    const now = new Date();

    const professional = await Professional.findOne({ user: id }).select("+google");
    if (professional) {
        // Before the Google connection goes: cancelling removes calendar events
        await cancelUpcomingSessions(professional, user.fullName, "they have left Healing Hive");
        if (professional.google?.refreshToken) {
            try {
                await revoke(decrypt(professional.google.refreshToken));
            } catch {
                // Already unusable: our copy goes with the profile below
            }
        }
        forget(professional._id);
        // Notes clients shared with them go back to being the clients' drafts
        await IntakeNote.updateMany({ status: "shared", "share.professional": professional._id }, { status: "draft", $unset: { share: 1 }, expiresAt: draftExpiry() });
        await Certificate.deleteMany({ professional: professional._id });
        await Review.deleteMany({ professional: professional._id });
        await Professional.updateMany({ institution: professional._id }, { $unset: { institution: 1, institutionStatus: 1 } });
        // Sessions whose client has already gone too have nobody left to keep them for
        await Session.deleteMany({ professional: professional._id, client: { $exists: false } });
        await Session.updateMany({ professional: professional._id }, { $unset: { privateNotes: 1, googleEventId: 1 } });
        await Professional.deleteOne({ _id: professional._id });
    }

    // Their own upcoming sessions (and one under way): cancelled, and the professional told
    const endsAt = { $add: ["$scheduledAt", { $multiply: ["$durationMinutes", 60 * 1000] }] };
    const upcoming = await Session.find({
        client: id,
        active: true,
        $or: [{ scheduledAt: { $gte: now } }, { status: "confirmed", $expr: { $gt: [endsAt, now] } }],
    })
        .select("+googleEventId")
        .populate({ path: "professional", select: "user", populate: { path: "user", select: "fullName email" } });
    for (const session of upcoming) {
        // Only while it is as we found it: the professional may have just
        // completed or declined it, and then it is not ours to cancel
        const claimed = await Session.updateOne(
            { _id: session._id, status: session.status, active: true },
            { status: "cancelled", active: false, $unset: { meetingUrl: 1, googleEventId: 1 } },
        );
        if (!claimed.modifiedCount) continue;
        await cancelMeeting(session);
        const professionalUser = session.professional?.user;
        // Emails here are not waited for (sendMail never throws): one slow
        // send per session or event could outlast the web app's 30 s wait
        if (professionalUser) {
            sendMail({
                to: professionalUser.email,
                subject: "A Healing Hive session was cancelled",
                text: `Hello ${professionalUser.fullName},\n\nThe session on ${when(session.scheduledAt)} has been cancelled, because the client has deleted their Healing Hive account.`,
            });
        }
    }
    // Requests and cancelled sessions are nobody's record. Sessions that took
    // place stay with the professional, unless the professional has gone too.
    const kept = { $or: [{ status: "completed" }, { status: "confirmed", scheduledAt: { $lte: now } }] };
    const professionalsLeft = await Professional.find({ _id: { $in: await Session.distinct("professional", { client: id, ...kept }) } }).distinct("_id");
    await Session.deleteMany({ client: id, $nor: [{ ...kept, professional: { $in: professionalsLeft } }] });
    const rated = await Review.distinct("professional", { client: id });
    await Review.deleteMany({ client: id });
    for (const professionalId of rated) await refreshRating(professionalId);
    await Session.updateMany({ client: id }, { $unset: { client: 1, clientNote: 1 } });

    await Promise.all([
        Mood.deleteMany({ user: id }),
        Journal.deleteMany({ user: id }),
        Reminder.deleteMany({ user: id }),
        AiMessage.deleteMany({ user: id }),
        IntakeNote.deleteMany({ user: id }),
        IntakeToken.deleteMany({ user: id }),
        Event.updateMany({ participants: id }, { $pull: { participants: id } }),
        Nugget.updateMany({ author: id }, { $unset: { author: 1 } }),
    ]);

    // Events they host: upcoming ones are cancelled and everyone registered told
    const hosted = await Event.find({ host: id });
    for (const { _id, eventDate, durationMinutes } of hosted) {
        const ends = new Date(eventDate.getTime() + (durationMinutes || 60) * 60 * 1000);
        if (ends <= now) continue;
        // As it was when it went, with anyone who has joined since it was read
        const event = await Event.findOneAndDelete({ _id });
        if (!event) continue;
        const people = await User.find({ _id: { $in: event.participants } }).select("fullName email");
        people.forEach((person) => sendMail({
            to: person.email,
            subject: "A Healing Hive event was cancelled",
            text: `Hello ${person.fullName},\n\n"${event.title}" on ${when(event.eventDate)} has been cancelled, because its host has left Healing Hive.\n\nOther events are listed here:\n${env.clientUrl}/events`,
        }));
    }
    await Event.updateMany({ host: id }, { $unset: { host: 1 } });

    await User.deleteOne({ _id: id });
    // A companion reply that was still on its way (see ai.controller.js)
    await AiMessage.deleteMany({ user: id });
    sendMail({
        to: user.email,
        subject: "Your Healing Hive account was deleted",
        text: `Hello ${user.fullName},\n\nYour Healing Hive account and everything in it have been deleted, as you asked.\n\nYou are welcome back any time:\n${env.clientUrl}/signup`,
    });
}
