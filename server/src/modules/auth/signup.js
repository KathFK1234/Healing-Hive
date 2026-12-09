import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import User from "../users/user.model.js";
import Professional from "../professionals/professional.model.js";
import PendingSignup from "./pendingSignup.model.js";
import env from "../../config/env.js";
import { sendMail } from "../../utils/mailer.js";
import ApiError from "../../utils/ApiError.js";

// Signing up with email confirmation (#122). The answer is the same whether
// or not the address already has an account, so the form can't be used to
// find out who uses Healing Hive:
// - a new address gets a link to finish creating the account;
// - an address that has an account gets an email saying so, with links to
//   sign in or reset the password.
// Both need email to work, so this is used only when an email provider is set
// up (env.confirmSignups); without one, signing up creates the account at once.

export const CONFIRM_HOURS = 24;
// Emails to one address, of either kind, per hour: enough to sign up again
// after a typo, too few to fill someone's inbox.
const EMAILS_PER_HOUR = 3;
// Sign-ups waiting for one address
const PENDING_PER_EMAIL = 3;

export const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

// In memory, like the rate limits: the API runs as one instance
const sentTo = new Map();
function mayEmail(email) {
    const now = Date.now();
    const recent = (sentTo.get(email) || []).filter((time) => time > now - 60 * 60 * 1000);
    if (recent.length >= EMAILS_PER_HOUR) return false;
    recent.push(now);
    sentTo.set(email, recent);
    // Old addresses drop out, so the map can't grow without end
    if (sentTo.size > 10000) {
        for (const [key, times] of sentTo) if (!times.some((time) => time > now - 60 * 60 * 1000)) sentTo.delete(key);
    }
    return true;
}
export const forgetEmailsSent = () => sentTo.clear();

export const CHECK_EMAIL = "Check your email. If this address can be used, we have sent it a link to finish creating your account. The link works for 24 hours";

// Answers every sign-up the same way. `details` is what was sent, already checked.
export async function startSignup({ email, password, ...details }) {
    // Hashed either way, so both answers take as long
    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await User.exists({ email });

    if (existing) {
        if (mayEmail(email)) {
            // Not waited for: an answer as slow as sending email would tell the two apart
            sendMail({
                to: email,
                subject: "You already have a Healing Hive account",
                text: `Hello,\n\nSomeone, probably you, tried to create a Healing Hive account with this email address. It already has an account, so nothing new was made.\n\nSign in here:\n${env.clientUrl}/login\n\nForgotten your password? Choose a new one here:\n${env.clientUrl}/forgot-password\n\nIf this wasn't you, you can ignore this email: nothing has changed.`,
            });
        }
        return;
    }

    if (!mayEmail(email)) return;
    // After the answer, like the email above: waiting for these writes would
    // make a new address's answer a few milliseconds slower than a taken one's
    const work = sendLink(email, passwordHash, details)
        .catch((err) => console.error(`Sign-up link not sent: ${err.message}`))
        .finally(() => inFlight.delete(work));
    inFlight.add(work);
}

// Sign-ups still being written after their answer (for the tests and a clean stop)
const inFlight = new Set();
export const signupsSettled = () => Promise.all([...inFlight]);

async function sendLink(email, passwordHash, details) {
    const token = crypto.randomBytes(32).toString("base64url");
    await PendingSignup.create({
        ...details,
        email,
        password: passwordHash,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + CONFIRM_HOURS * 60 * 60 * 1000),
    });
    // Only the newest few links for one address stay usable
    const older = await PendingSignup.find({ email }).sort({ createdAt: -1 }).skip(PENDING_PER_EMAIL).select("_id");
    if (older.length) await PendingSignup.deleteMany({ _id: { $in: older.map((pending) => pending._id) } });

    sendMail({
        to: email,
        subject: "Finish creating your Healing Hive account",
        text: `Hello ${details.fullName},\n\nOpen this link to finish creating your Healing Hive account. You will be asked for the password you chose:\n\n${env.clientUrl}/confirm-email?token=${token}\n\nThe link works for ${CONFIRM_HOURS} hours. If you did not sign up, you can ignore this email and no account will be made.`,
    });
}

// The link from the email, with the password chosen with it. Returns the new account.
export async function finishSignup({ token, password }) {
    const pending = await PendingSignup.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } });
    const expired = "This link has expired or was already used. Please sign up again";
    if (!pending) throw ApiError.badRequest(expired);
    if (!(await bcrypt.compare(password, pending.password))) {
        throw ApiError.badRequest("That isn't the password you chose when signing up", [{ field: "password", message: "That isn't the password you chose when signing up" }]);
    }
    // Only whoever reads this inbox gets here, so saying so reveals nothing new
    if (await User.exists({ email: pending.email })) {
        await PendingSignup.deleteMany({ email: pending.email });
        throw ApiError.conflict("This email already has an account. Sign in instead");
    }

    const user = await User.create({
        fullName: pending.fullName,
        email: pending.email,
        phone: pending.phone,
        password: pending.password,
        accountType: pending.accountType,
        consent: pending.consent,
    });
    if (pending.application) {
        try {
            await Professional.create({ ...pending.application, user: user._id, status: "pending" });
        } catch (err) {
            await User.deleteOne({ _id: user._id });
            throw err;
        }
    }
    await PendingSignup.deleteMany({ email: pending.email });
    return { user, application: pending.application };
}
