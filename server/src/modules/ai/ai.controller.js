import mongoose from "mongoose";
import User from "../users/user.model.js";
import ApiError from "../../utils/ApiError.js";
import AiMessage from "./aiMessage.model.js";
import { hasConsented, consentRequired } from "../../middleware/auth.js";
import { generateReply, isAiConfigured } from "./ai.service.js";
import { safetyReplyFor, CRISIS_CONTACTS } from "../../utils/crisis.js";

// How many earlier messages are sent along for context
const HISTORY_LIMIT = 20;

async function sendAiMessage(req, res) {
    const { message } = req.body;
    const user = req.user._id;
    // Thoughts of dying or being in danger from someone: either way there is a
    // reply ready that never depends on the AI provider.
    const safetyReply = safetyReplyFor(message);
    const crisis = safetyReply !== null;

    // Not agreed to the privacy notice (it changed while the page was open):
    // nothing is kept and nothing goes to the AI provider. Someone in crisis
    // still gets the help contacts; anything else waits for their agreement.
    if (!hasConsented(req.user)) {
        if (!crisis) throw consentRequired();
        const now = Date.now();
        const unsaved = (role, text, createdAt) => ({ _id: new mongoose.Types.ObjectId(), role, message: text, crisis: role === "assistant", createdAt: new Date(createdAt) });
        return res.status(201).json({
            userMessage: unsaved("user", message, now),
            reply: unsaved("assistant", safetyReply, now + 1),
            crisis,
            contacts: CRISIS_CONTACTS,
        });
    }

    let replyText;
    if (crisis && (req.overChatLimit || !isAiConfigured())) {
        replyText = safetyReply;
    } else {
        const recent = await AiMessage.find({ user }).sort({ createdAt: -1 }).limit(HISTORY_LIMIT);
        const history = recent.reverse().map((m) => ({ role: m.role, content: m.message }));
        try {
            replyText = await generateReply([...history, { role: "user", content: message }], { safetyReply });
        } catch (err) {
            if (!crisis) throw err;
            replyText = safetyReply;
        }
    }

    //save both sides only once there is a reply, so a failed request can be retried cleanly
    const now = Date.now();
    const [userMessage, reply] = await AiMessage.create([
        { user, role: "user", message, createdAt: new Date(now) },
        { user, role: "assistant", message: replyText, crisis, createdAt: new Date(now + 1) },
    ], { ordered: true });

    // A reply can take a minute, and the account may have been deleted in it:
    // then nothing of the conversation may stay behind. Checked after saving;
    // deleteAccount clears once more after the account is gone, so whichever
    // comes last removes it.
    if (!(await User.exists({ _id: user }))) {
        await AiMessage.deleteMany({ user });
        throw ApiError.unauthorized("This account has been deleted, so nothing was saved");
    }

    res.status(201).json({
        userMessage,
        reply,
        crisis,
        contacts: crisis ? CRISIS_CONTACTS : undefined,
    });
}

async function getAiMessages(req, res) {
    const messages = await AiMessage.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(200);
    res.json({ available: isAiConfigured(), messages: messages.reverse() });
}

// People can wipe their conversation whenever they want.
async function clearAiMessages(req, res) {
    await AiMessage.deleteMany({ user: req.user._id });
    res.json({ message: "Conversation cleared" });
}

export default {
    sendAiMessage,
    getAiMessages,
    clearAiMessages
}
