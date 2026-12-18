import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import authController from "./auth.controller.js";
import { authenticateBeforeConsent } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import env from "../../config/env.js";
import { applySchema } from "../professionals/professional.schemas.js";

const router = express.Router();

// Slows down password guessing. Counted per IP address, and only failed
// attempts count: mobile networks and campuses put many people behind one
// address, and they must not be locked out by each other's normal sign-ins.
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => env.isTest,
    message: { error: { code: "TOO_MANY_REQUESTS", message: "Too many attempts. Please wait a few minutes and try again" } },
});

// Reset requests always "succeed", so they need their own limit that counts
// every request. Otherwise the form could be used to flood someone's inbox.
const resetLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => env.isTest,
    message: { error: { code: "TOO_MANY_REQUESTS", message: "Too many reset requests. Please wait an hour and try again" } },
});

// New accounts, counted whether or not they succeed: the limit above skips
// successful requests, which left sign-ups unlimited (and each professional
// sign-up sends an email). Generous enough for a campus behind one address.
const signupLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => env.isTest,
    message: { error: { code: "TOO_MANY_REQUESTS", message: "Too many new accounts from this connection. Please try again in an hour" } },
});

const email = z.string().trim().toLowerCase().email("Enter a valid email address");
// bcrypt only reads the first 72 bytes, so anything past that would be
// silently ignored. Counted in bytes: letters outside English take more than one.
const password = z.string()
    .min(8, "Use at least 8 characters for your password")
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Use a password of at most 72 characters");
const phone = z.string().trim().regex(/^\+?[\d\s-]{9,15}$/, "Enter a valid phone number");

// Sign-up needs an explicit yes to the privacy notice: what people share here
// includes health information, which Kenya's Data Protection Act 2019 only
// lets us hold with consent.
const consent = z.literal(true, { error: "Please read the privacy notice and tick the box to agree to it" });

const registerSchema = z.object({
    fullName: z.string().trim().min(2, "Enter your name").max(80),
    email,
    password,
    phone: phone.optional(),
    consent,
});

// A professional's account details plus their application, sent together.
// A phone number is required: we may need to call to verify credentials.
const registerProfessionalSchema = registerSchema.extend({
    phone,
    application: applySchema,
});

const forgotSchema = z.object({ email });

const confirmSchema = z.object({
    token: z.string().min(20, "This link is incomplete. Open the link from your email again").max(200, "This link is not valid. Please sign up again"),
    password: z.string().min(1, "Enter the password you chose when signing up"),
});

const resetSchema = z.object({
    // Same answer as an expired link: a broken or cut-off link cannot be used either
    token: z.string().min(20, "This reset link is incomplete. Open the link from your email again, or ask for a new one").max(200, "This reset link is not valid. Please ask for a new one"),
    newPassword: password,
});

const loginSchema = z.object({
    email,
    password: z.string().min(1, "Enter your password"),
});

const profileSchema = z.object({
    fullName: z.string().trim().min(2, "Enter your name").max(80).optional(),
    phone: phone.or(z.literal("")).optional(),
    preferredLanguage: z.string().trim().max(40).optional(),
});

// Downloads are whole copies of someone's records: a few an hour is plenty
const exportLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => req.user._id.toString(),
    skip: () => env.isTest,
    message: { error: { code: "TOO_MANY_REQUESTS", message: "You have downloaded your data several times this hour. Please try again later" } },
});

const deleteSchema = z.object({
    password: z.string().min(1, "Enter your password to confirm"),
});

const passwordSchema = z.object({
    currentPassword: z.string().min(1),
    newPassword: password,
});

router.post("/register", signupLimiter, authLimiter, validate({ body: registerSchema }), authController.register);
router.post("/register-professional", signupLimiter, authLimiter, validate({ body: registerProfessionalSchema }), authController.registerProfessional);
router.post("/confirm-email", authLimiter, validate({ body: confirmSchema }), authController.confirmEmail);
router.post("/forgot-password", resetLimiter, validate({ body: forgotSchema }), authController.forgotPassword);
router.post("/reset-password", authLimiter, validate({ body: resetSchema }), authController.resetPassword);
router.post("/login", authLimiter, validate({ body: loginSchema }), authController.login);
// Someone's own account stays open before they agree to the privacy notice:
// they can agree, or download their data or delete it instead.
router.get("/me", authenticateBeforeConsent, authController.getProfile);
router.patch("/me", authenticateBeforeConsent, validate({ body: profileSchema }), authController.updateProfile);
router.get("/me/data", authenticateBeforeConsent, exportLimiter, authController.exportMyData);
// POST, not DELETE: it carries the password, and some proxies drop DELETE bodies
router.post("/me/delete", authenticateBeforeConsent, authLimiter, validate({ body: deleteSchema }), authController.deleteMe);
router.post("/me/consent", authenticateBeforeConsent, validate({ body: z.object({ consent }) }), authController.giveConsent);
router.post("/change-password", authenticateBeforeConsent, authLimiter, validate({ body: passwordSchema }), authController.changePassword);

export default router;
