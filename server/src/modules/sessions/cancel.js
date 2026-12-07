import Session from "./session.model.js";
import env from "../../config/env.js";
import { sendMail } from "../../utils/mailer.js";
import { cancelMeeting } from "./meeting.js";
import { when } from "./session.controller.js";

// A professional who leaves (taken out of the directory, or who deleted their
// account) loses their practice page, so nobody would be left to confirm or
// hold their upcoming sessions, or one that is under way. Cancel them and tell
// each client, as a cancellation by the professional would, saying `because`.
// Sessions that have ended are left as they are.
export async function cancelUpcomingSessions(professional, professionalName, because) {
    const now = new Date();
    const endsAt = { $add: ["$scheduledAt", { $multiply: ["$durationMinutes", 60 * 1000] }] };
    const sessions = await Session.find({
        professional: professional._id,
        active: true,
        $or: [{ scheduledAt: { $gte: now } }, { status: "confirmed", $expr: { $gt: [endsAt, now] } }],
    })
        .select("+googleEventId")
        .populate("client", "fullName email");
    for (const session of sessions) {
        await cancelMeeting(session);
        session.status = "cancelled";
        session.meetingUrl = undefined;
        session.googleEventId = undefined;
        await session.save();
        // Not waited for (sendMail never throws): one slow send per session
        // would hold up whoever is removing or deleting the professional
        if (session.client) {
            sendMail({
                to: session.client.email,
                subject: "A Healing Hive session was cancelled",
                text: `Hello ${session.client.fullName},\n\nYour session with ${professionalName} on ${when(session.scheduledAt)} has been cancelled, because ${because}.\n\nYou can book someone else here:\n${env.clientUrl}/therapists`,
            });
        }
    }
    return sessions.length;
}
