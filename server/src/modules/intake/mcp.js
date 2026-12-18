import crypto from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import env from "../../config/env.js";
import ApiError from "../../utils/ApiError.js";
import { hasConsented, consentRequired } from "../../middleware/auth.js";
import { requireIntake, userForToken, createDraft, noteFieldsSchema, safetyFor, FIELDS } from "./intake.service.js";

// Healing Hive's MCP server (Streamable HTTP, stateless, at /mcp). A person's
// own AI assistant, holding a key the person made in Settings, can do one
// thing: write a draft intake note. It cannot read anything back, and nothing
// here ever calls out to the assistant. The draft waits in the person's
// account until they check it, and only they can share it.

// Loaded on the first request, so while intake notes are off (and until then)
// the SDK takes no memory
let sdk;
const loadSdk = () => (sdk ??= Promise.all([
    import("@modelcontextprotocol/sdk/server/mcp.js"),
    import("@modelcontextprotocol/sdk/server/streamableHttp.js"),
]).then(([{ McpServer }, { StreamableHTTPServerTransport }]) => ({ McpServer, StreamableHTTPServerTransport })));

const INSTRUCTIONS =
    "Healing Hive is a mental health support platform in Kenya. With this server you can write a draft intake note " +
    "for the person you are helping, to prepare for a session with a therapist. Write only what the person has told you " +
    "and agreed to put in the note, in their own words where you can. Never add a diagnosis, a label, a guess about " +
    "their personality or a risk judgement. The person reviews the draft in Healing Hive and decides whether any " +
    "therapist sees it; this server never shares it and cannot read anything back.";

const TOOL_DESCRIPTION =
    "Save a draft intake note for the person, in their Healing Hive account. Only what they told you about themselves, " +
    "with their agreement: no diagnoses, labels, traits or risk judgements. Nothing is sent to anyone: the person " +
    "checks the draft and chooses whether to share it with one therapist for one booking. Fill in only the parts they gave.";

const inputSchema = Object.fromEntries(Object.entries(FIELDS).map(([key, { label, max }]) =>
    [key, z.string().max(max * 2).optional().describe(`${label} (up to ${max} characters)`)]));

function buildServer(McpServer, user, token) {
    const server = new McpServer({ name: "healing-hive-intake", version: "1.0.0" }, { instructions: INSTRUCTIONS });
    server.registerTool("draft_intake_note", {
        title: "Draft an intake note",
        description: TOOL_DESCRIPTION,
        inputSchema,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (args) => {
        const parsed = noteFieldsSchema.safeParse(args);
        if (!parsed.success) return { isError: true, content: [{ type: "text", text: parsed.error.issues[0]?.message || "The note could not be read" }] };
        try {
            await createDraft(user, parsed.data, token.name);
        } catch (error) {
            if (error instanceof ApiError) return { isError: true, content: [{ type: "text", text: error.message }] };
            // Never the error's own text, which is for the log only (as in middleware/error.js)
            const reference = crypto.randomBytes(4).toString("hex");
            if (!env.isTest) console.error(`Error ${reference}:`, error);
            return { isError: true, content: [{ type: "text", text: `The draft could not be saved because of a problem on Healing Hive's side. Please try again later. Reference: ${reference}` }] };
        }
        const lines = ["The draft is saved in the person's Healing Hive account. Nobody else can see it: they can check it, change it or delete it under Settings, and share it with one therapist for one booking if they choose."];
        // Crisis language: the same safety reply and contacts as the companion,
        // for the assistant to pass on now, rather than it waiting in a draft
        const safety = safetyFor(parsed.data);
        if (safety) {
            lines.push("", "Please show the person this message from Healing Hive now:", safety.reply, "",
                "Help in Kenya:", ...safety.contacts.map((contact) => `${contact.name}: ${contact.phone} (${contact.hours})`));
        }
        return { content: [{ type: "text", text: lines.join("\n") }] };
    });
    return server;
}

const tooMany = { error: { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please wait and try again" } };

// Per address first, before any database work (off in tests, like the API's
// other per-address limits); then per key, once the key is known
const perAddress = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, skip: () => env.isTest, message: tooMany });
const perKey = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => req.intakeToken._id.toString(),
    message: tooMany,
});

async function authenticateKey(req, res, next) {
    const [scheme, token] = (req.header("Authorization") || "").split(" ");
    const found = scheme === "Bearer" ? await userForToken(token) : null;
    if (!found) {
        res.set("WWW-Authenticate", 'Bearer realm="healing-hive-intake", error="invalid_token"');
        throw ApiError.unauthorized("This key is not valid. Make a new one in Healing Hive under Settings");
    }
    if (found.user.role !== "user") throw ApiError.forbidden();
    if (!hasConsented(found.user)) throw consentRequired();
    req.intakeUser = found.user;
    req.intakeToken = found.token;
    next();
}

const router = express.Router();
router.use(requireIntake);
router.use(perAddress);

// One message per request: a JSON-RPC batch would let one request (one count
// against the per-key limit) carry any number of calls. Current MCP versions
// do not batch.
function oneMessage(req, res, next) {
    if (Array.isArray(req.body)) {
        return res.status(400).json({ jsonrpc: "2.0", error: { code: -32600, message: "Send one message per request" }, id: null });
    }
    next();
}

router.post("/", authenticateKey, perKey, oneMessage, async (req, res) => {
    const { McpServer, StreamableHTTPServerTransport } = await loadSdk();
    const server = buildServer(McpServer, req.intakeUser, req.intakeToken);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
        transport.close();
        server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
});

// Stateless: no stream to open and no session to end
router.all("/", (req, res) => {
    res.set("Allow", "POST").status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
});

export default router;
export const mcpLoaded = () => Boolean(sdk);
