import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import User, { PRIVACY_VERSION } from "../users/user.model.js";
import Professional from "../professionals/professional.model.js";
import env from "../../config/env.js";
import { sendMail } from "../../utils/mailer.js";
import ApiError from "../../utils/ApiError.js";
import { signToken } from "../../middleware/auth.js";
import { afterAnswer } from "../../utils/afterAnswer.js";
import { exportAccount, deleteAccount } from "../account/account.service.js";
import { startSignup, finishSignup, CHECK_EMAIL } from "./signup.js";

const consentNow = () => ({ version: PRIVACY_VERSION, at: new Date() });

// With email confirmation (env.confirmSignups), both sign-ups answer 202 and
// the same words whether or not the address has an account (#122); see signup.js.
async function confirmFirst(req, res, extra = {}) {
    const { fullName, email, password, phone, application } = req.body;
    await startSignup({ fullName, email, password, phone, application, consent: consentNow(), ...extra });
    res.status(202).json({ status: "check-email", message: CHECK_EMAIL });
}

// What a new professional is told once their account exists
function applicationReceived(user, application) {
    return sendMail({
        to: user.email,
        subject: "We received your Healing Hive application",
        text: application.type === "institution"
            ? `Hello ${user.fullName},\n\nThank you for applying to join Healing Hive. We review every application before listing anyone, and we will email you as soon as there is a decision.\n\nYou can check or update your application any time:\n${env.clientUrl}/apply`
            : `Hello ${user.fullName},\n\nThank you for applying to join Healing Hive. One step is left before we can review your application: upload your certificate (a PDF or a clear photo, up to 5 MB) from your practice page. We start the review as soon as it is in, and email you when there is a decision.\n\nUpload it, and set up your profile and hours, here:\n${env.clientUrl}/practice`,
    });
}

async function register(req, res) {
    if (env.confirmSignups) return confirmFirst(req, res);
    const { fullName, email, password, phone } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) throw ApiError.conflict("An account with that email already exists");

    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({ fullName, email, phone, password: hashedPassword, consent: consentNow() });

    // Signing up also signs you in, so there is no second form to fill.
    res.status(201).json({ token: signToken(user), user });
}

// Professionals sign up and apply in one step, so nobody ends up with a
// half-made account: either both the account and the application exist, or neither.
async function registerProfessional(req, res) {
    if (env.confirmSignups) return confirmFirst(req, res, { accountType: "professional" });
    const { fullName, email, password, phone, application } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) throw ApiError.conflict("An account with that email already exists. Sign in and apply from Settings instead");

    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({ fullName, email, phone, password: hashedPassword, accountType: "professional", consent: consentNow() });
    try {
        await Professional.create({ ...application, user: user._id, status: "pending" });
    } catch (err) {
        await User.deleteOne({ _id: user._id });
        throw err;
    }

    // Therapists and peer counsellors are reviewed once their certificate is in
    await applicationReceived(user, application);
    res.status(201).json({ token: signToken(user), user });
}

// Checked against when the email has no account, so that answer takes as
// long as a wrong password does. Made once, when the server starts.
const unknownUserHash = bcrypt.hash(crypto.randomBytes(16).toString("hex"), 12);

async function login(req, res) {
    const { email, password } = req.body;

    const user = await User.findOne({ email }).select("+password");
    // Same answer, after the same bcrypt work, whether the email or the
    // password is wrong, so the form cannot be used to find out who has an
    // account.
    const isMatch = await bcrypt.compare(password, user ? user.password : await unknownUserHash) && !!user;
    if (!isMatch) throw ApiError.unauthorized("Incorrect email or password");

    res.json({ token: signToken(user), user });
}

async function getProfile(req, res) {
    res.json(req.user);
}

async function updateProfile(req, res) {
    Object.assign(req.user, req.body);
    await req.user.save();
    res.json(req.user);
}

// Everything kept about the signed-in person, as a file to save
async function exportMyData(req, res) {
    const data = await exportAccount(req.user);
    const day = new Date().toISOString().slice(0, 10);
    res.set("Content-Disposition", `attachment; filename="healing-hive-data-${day}.json"`);
    res.set("Cache-Control", "no-store");
    res.type("application/json").send(JSON.stringify(data, null, 2));
}

// Asks for the password again: a device left signed in must not be enough
// to wipe someone's records.
async function deleteMe(req, res) {
    const user = await User.findById(req.user._id).select("+password");
    if (!(await bcrypt.compare(req.body.password, user.password))) {
        throw ApiError.badRequest("That password is incorrect", [{ field: "password", message: "That password is incorrect" }]);
    }
    // Nobody could approve professionals or check nuggets any more
    if (user.role === "admin" && (await User.countDocuments({ role: "admin" })) === 1) {
        throw ApiError.badRequest("You are the only administrator. Make someone else an administrator before deleting this account");
    }
    await deleteAccount(user);
    res.json({ message: "Your account has been deleted" });
}

// The link from the sign-up email, with the password chosen at sign-up
async function confirmEmail(req, res) {
    const { user, application } = await finishSignup(req.body);
    if (application) await applicationReceived(user, application);
    res.status(201).json({ token: signToken(user), user });
}

// For accounts made before the privacy notice, or before its latest version
async function giveConsent(req, res) {
    req.user.consent = consentNow();
    await req.user.save();
    res.json(req.user);
}

async function changePassword(req, res) {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findById(req.user._id).select("+password");

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) throw ApiError.badRequest("Your current password is incorrect");

    user.password = await bcrypt.hash(newPassword, 12);
    user.passwordChangedAt = new Date();
    // A reset link already sent is for the password that was just replaced
    user.passwordReset = undefined;
    await user.save();
    // Every other device is now signed out; this one gets a fresh session.
    res.json({ message: "Password updated", token: signToken(user), user });
}

const RESET_MINUTES = 60;
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

async function sendResetLink(user) {
    const token = crypto.randomBytes(32).toString("base64url");
    await User.updateOne(
        { _id: user._id },
        { passwordReset: { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60 * 1000) } },
    );
    await sendMail({
        to: user.email,
        subject: "Reset your Healing Hive password",
        text: `Hello ${user.fullName},\n\nSomeone asked to reset the password for this Healing Hive account. If that was you, choose a new password here:\n\n${env.clientUrl}/reset-password?token=${token}\n\nThe link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, you can ignore this email and your password stays the same.`,
    });
}

// Always answers the same way, and as fast, so this cannot be used to find out
// who has an account: the link is saved and sent after the answer, since
// waiting for that would make an email with an account answer more slowly.
async function forgotPassword(req, res) {
    const user = await User.findOne({ email: req.body.email });
    if (user) afterAnswer("Reset link not sent", () => sendResetLink(user));
    res.json({ message: "If an account uses that email, we have sent it a link to reset the password" });
}

async function resetPassword(req, res) {
    const user = await User.findOne({
        "passwordReset.tokenHash": hashToken(req.body.token),
        "passwordReset.expiresAt": { $gt: new Date() },
    });
    if (!user) throw ApiError.badRequest("This reset link has expired or was already used. Please ask for a new one");

    user.password = await bcrypt.hash(req.body.newPassword, 12);
    user.passwordChangedAt = new Date();
    user.passwordReset = undefined;
    await user.save();

    // Resetting also signs you in, the same as signing up does.
    res.json({ token: signToken(user), user });
}

export default {
    register, registerProfessional, confirmEmail, login, getProfile, updateProfile, giveConsent, exportMyData, deleteMe, changePassword, forgotPassword, resetPassword
}
