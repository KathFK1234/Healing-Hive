import express from "express";
import { z } from "zod";
import env from "../../config/env.js";
import ApiError from "../../utils/ApiError.js";
import Professional from "../professionals/professional.model.js";
import { authenticate, requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { connectUrl, readState, exchangeCode, encrypt, decrypt, revoke, forget } from "./google.service.js";

const router = express.Router();

const mine = (req) => Professional.findOne({ user: req.user._id }).select("+google calendarConnected");

router.get("/status", authenticate, requireRole("therapist", "peer"), async (req, res) => {
    const professional = await mine(req);
    res.json({
        available: env.googleEnabled,
        connected: Boolean(professional?.calendarConnected),
        email: professional?.calendarConnected ? professional.google?.email : undefined,
    });
});

// Step 1: the web app asks for the address to send the professional to.
router.get("/connect", authenticate, requireRole("therapist", "peer"), async (req, res) => {
    if (!env.googleEnabled) throw new ApiError(503, "GOOGLE_NOT_CONFIGURED", "Google Calendar is not set up on this server yet");
    res.json({ url: connectUrl(req.user._id) });
});

// Step 2: Google sends the browser back here. Nothing is connected yet: this
// is a page navigation, which can't show who is signed in, and a connect link
// can be opened by someone other than the professional it was made for. The
// code goes on to the web app, after a # so it stays out of servers' logs.
router.get("/callback", (req, res) => {
    const back = (result, fragment = "") => res.redirect(`${env.clientUrl}/practice?calendar=${result}${fragment}`);
    if (!env.googleEnabled) return back("unavailable");
    if (req.query.error || !req.query.code || !req.query.state) return back("cancelled");
    back("finish", `#${new URLSearchParams({ code: String(req.query.code), state: String(req.query.state) })}`);
});

const finishSchema = z.object({
    code: z.string().min(1).max(2000),
    state: z.string().min(1).max(2000),
});

// Step 3: the web app finishes, signed in. Only the account that started can,
// so nobody can attach another person's calendar to their own profile by
// sending them a connect link.
router.post("/connect", authenticate, requireRole("therapist", "peer"), validate({ body: finishSchema }), async (req, res) => {
    if (!env.googleEnabled) throw new ApiError(503, "GOOGLE_NOT_CONFIGURED", "Google Calendar is not set up on this server yet");
    let startedBy;
    try {
        startedBy = readState(req.body.state);
    } catch {
        throw ApiError.badRequest("The Google sign-in took more than 10 minutes. Please connect again");
    }
    if (startedBy !== req.user._id.toString()) {
        throw ApiError.badRequest("This Google sign-in was started from another Healing Hive account, so nothing was connected. If you want to connect your calendar, start from this page");
    }
    const professional = await Professional.findOne({ user: req.user._id, status: "approved" });
    if (!professional) throw ApiError.badRequest("Only an approved professional can connect a calendar");
    let tokens;
    try {
        tokens = await exchangeCode(req.body.code);
    } catch (err) {
        console.error("Google connect failed:", err.message);
        throw ApiError.badRequest("Google did not accept the connection. Please connect again, and allow calendar access when Google asks");
    }
    professional.google = { refreshToken: encrypt(tokens.refreshToken), email: tokens.email };
    professional.calendarConnected = true;
    await professional.save();
    forget(professional._id);
    res.json({ connected: true });
});

router.delete("/connect", authenticate, requireRole("therapist", "peer"), async (req, res) => {
    const professional = await mine(req);
    if (professional?.google?.refreshToken) {
        try {
            await revoke(decrypt(professional.google.refreshToken));
        } catch {
            // Already unusable: still remove our copy below.
        }
    }
    if (professional) {
        professional.google = undefined;
        professional.calendarConnected = false;
        await professional.save();
        forget(professional._id);
    }
    res.json({ connected: false });
});

export default router;
