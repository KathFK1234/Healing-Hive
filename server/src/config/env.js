import "dotenv/config";
import { z } from "zod";

// Every setting the server reads lives here, so a missing or weak value stops
// the server at startup instead of failing on some later request.
const schema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(7002),
    MONGO_URI: z
        .string({ error: "MONGO_URI is required" })
        .min(1, "MONGO_URI is required")
        .regex(/^mongodb(\+srv)?:\/\//, "MONGO_URI must start with mongodb:// or mongodb+srv://"),
    // How long the server and the seed keep trying to reach the database when
    // they start. With one last 10 second attempt it must stay under Railway's
    // healthcheckTimeout (60).
    DB_WAIT_SECONDS: z.coerce.number().min(0).max(300).default(45),
    JWT_SECRET: z
        .string({ error: "JWT_SECRET is required" })
        .min(32, "JWT_SECRET must be at least 32 characters"),
    JWT_EXPIRES_IN: z.string().default("7d"),
    CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
    // Public addresses, used in links inside emails and in the Google sign-in flow
    CLIENT_URL: z.string().url().optional(),
    API_URL: z.string().url().optional(),

    // AI companion (Claude). Empty key = companion switched off.
    ANTHROPIC_API_KEY: z.string().optional(),
    AI_MODEL: z.string().default("claude-opus-5-5"),

    // Outgoing email: Brevo when the key is set, otherwise SMTP. Neither = emails
    // are printed to the server log instead. MAIL_FROM must be a sender verified
    // in Brevo.
    BREVO_API_KEY: z.string().optional(),
    BREVO_API_URL: z.string().url().default("https://api.brevo.com/v3"),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().default(465),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().default("Healing Hive <no-reply@healinghive.local>"),

    // Google Calendar and Meet for professionals. Empty = that option is hidden
    // and video sessions use a Jitsi room instead.
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    ADMIN_EMAIL: z.string().optional(),
    ADMIN_PASSWORD: z.string().optional(),

    // Intake notes over MCP (README "Intake notes over MCP"). Off unless
    // exactly "true": it stays off until the legal and clinical checks there are
    // done. Empty (as in .env.example) is off too; anything else is a mistake.
    INTAKE_NOTES_ENABLED: z.enum(["true", "false", ""], { error: 'INTAKE_NOTES_ENABLED must be "true", "false" or empty' }).default(""),

    // Set by Railway on each deployment: the git commit it built
    RAILWAY_GIT_COMMIT_SHA: z.string().optional(),
});

// Railway's MongoDB names its address MONGO_URL
const parsed = schema.safeParse({ ...process.env, MONGO_URI: process.env.MONGO_URI || process.env.MONGO_URL });

if (!parsed.success) {
    console.error("Invalid environment configuration:");
    for (const issue of parsed.error.issues) {
        console.error(`  ${issue.path.join(".")}: ${issue.message}`);
    }
    process.exit(1);
}

const env = {
    ...parsed.data,
    clientOrigins: parsed.data.CLIENT_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean),
    clientUrl: (parsed.data.CLIENT_URL || parsed.data.CLIENT_ORIGIN.split(",")[0]).trim().replace(/\/$/, ""),
    apiUrl: (parsed.data.API_URL || `http://localhost:${parsed.data.PORT}`).replace(/\/$/, ""),
    googleEnabled: Boolean(parsed.data.GOOGLE_CLIENT_ID && parsed.data.GOOGLE_CLIENT_SECRET),
    isProduction: parsed.data.NODE_ENV === "production",
    isTest: parsed.data.NODE_ENV === "test",
    // Sign-up confirms the email address first (and answers the same for an
    // address that already has an account) only when email can be sent.
    // Tests switch it on and off.
    confirmSignups: Boolean(parsed.data.BREVO_API_KEY || parsed.data.SMTP_HOST),
    // Read on every request, so tests can switch it on and off
    intakeNotesEnabled: parsed.data.INTAKE_NOTES_ENABLED === "true",
};

export default env;
