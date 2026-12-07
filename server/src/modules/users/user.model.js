import mongoose from "mongoose";

export const ROLES = ["user", "therapist", "peer", "institution", "admin"];

// The privacy notice's version (its date). Change it whenever the notice in
// client/src/pages/Privacy.jsx changes in a way people must agree to again:
// everyone whose consent is for an older version is asked once more.
export const PRIVACY_VERSION = "2026-12-07";

const userSchema = new mongoose.Schema({
    fullName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 80
    },
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },
    phone: String,
    // Never returned by default. Queries that need it must ask with .select("+password")
    password: {
        type: String,
        required: true,
        select: false
    },
    // Only an admin approving a professional application changes this.
    role: {
        type: String,
        enum: ROLES,
        default: "user"
    },
    // Which experience the account gets: a person looking for support, or a
    // professional (therapist, peer counsellor, institution) offering it.
    accountType: {
        type: String,
        enum: ["client", "professional"],
        default: "client"
    },
    // When the password last changed. Sign-in tokens issued before this are
    // refused, so changing or resetting a password signs out other devices.
    passwordChangedAt: Date,
    // Password reset: only a hash of the emailed token is stored.
    passwordReset: {
        type: {
            _id: false,
            tokenHash: String,
            expiresAt: Date
        },
        select: false
    },
    preferredLanguage: {
        type: String,
        default: "English"
    },
    // Agreement to the privacy notice: which version, and when. Required at
    // sign-up; accounts from before the notice are asked when they next sign in.
    consent: {
        type: {
            _id: false,
            version: String,
            at: Date
        }
    },
    savedNuggets: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "Nugget"
    }],
},
{
    timestamps: true,
});

userSchema.set("toJSON", {
    transform(doc, ret) {
        delete ret.password;
        delete ret.passwordReset;
        delete ret.passwordChangedAt;
        delete ret.__v;
        ret.needsConsent = ret.consent?.version !== PRIVACY_VERSION;
        return ret;
    },
});

const User = mongoose.model("User", userSchema);
export default User;
