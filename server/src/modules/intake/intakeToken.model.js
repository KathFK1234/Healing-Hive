import mongoose from "mongoose";

// A key a person gives their own AI assistant so it can write intake note
// drafts for them, and do nothing else. Only a hash of the key is kept: the
// key itself is shown once, when it is made.
const intakeTokenSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 40
    },
    tokenHash: {
        type: String,
        required: true,
        unique: true,
        select: false
    },
    // The one thing a key can do. Kept on the record so a wider key could
    // never be mistaken for this kind.
    scope: {
        type: String,
        enum: ["intake:draft"],
        default: "intake:draft"
    },
    lastUsedAt: Date,
    expiresAt: {
        type: Date,
        required: true
    },
},
{
    timestamps: true,
});

intakeTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const IntakeToken = mongoose.model("IntakeToken", intakeTokenSchema);
export default IntakeToken;
