import mongoose from "mongoose";

// An intake note: what a person wants a therapist to know before a first
// session, drafted by their own AI assistant over MCP and then checked by them.
// The words themselves are sealed (utils/seal.js) in `sealed`; only what the
// app needs to find, share and expire a note is stored readable. Nothing about
// a note is ever worked out and stored (no labels, scores or flags): crisis
// language is checked again each time the note is opened.
const intakeNoteSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    sealed: {
        type: String,
        required: true
    },
    // The name the person gave the key their assistant used, so they can tell
    // where a draft came from
    from: String,
    status: {
        type: String,
        enum: ["draft", "shared"],
        default: "draft"
    },
    // One therapist, for one booking. Taking it back removes this.
    share: {
        type: {
            _id: false,
            session: { type: mongoose.Schema.Types.ObjectId, ref: "Session" },
            professional: { type: mongoose.Schema.Types.ObjectId, ref: "Professional" },
            sharedAt: Date
        }
    },
    // Every time a therapist opened it, shown to the person
    views: [{
        _id: false,
        viewer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: Date
    }],
    // A draft goes 30 days after its last change; a shared note 24 hours after
    // its session ends. The database deletes it then (TTL index), and the app
    // treats it as gone from that moment, before the database gets to it.
    expiresAt: {
        type: Date,
        required: true
    },
},
{
    timestamps: true,
});

intakeNoteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// One note per booking
intakeNoteSchema.index({ "share.session": 1 }, { unique: true, partialFilterExpression: { status: "shared" } });
// A therapist's shared notes (Practice page, and when their account is deleted)
intakeNoteSchema.index({ "share.professional": 1 }, { partialFilterExpression: { status: "shared" } });

const IntakeNote = mongoose.model("IntakeNote", intakeNoteSchema);
export default IntakeNote;
