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
    let cancelled = 0;
    for (const session of sessions) {
        // Only while it is as we found it: the professional may have just
        // completed it, or the client cancelled it, and then it stays as it is
        const claimed = await Session.updateOne(
            { _id: session._id, status: session.status, active: true },
            { status: "cancelled", active: false, $unset: { meetingUrl: 1, googleEventId: 1 } },
        );
        if (!claimed.modifiedCount) continue;
        cancelled += 1;
        await cancelMeeting(session);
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
    return cancelled;
}
