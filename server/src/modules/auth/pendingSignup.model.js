import mongoose from "mongoose";

// A sign-up waiting for its email address to be confirmed. Nothing becomes an
// account until someone with that inbox opens the link and gives the password
// chosen with it. Each sign-up has its own record and link, so nobody can
// change what another person's link creates. Gone after a day either way.
const pendingSignupSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true,
        index: true
    },
    tokenHash: {
        type: String,
        required: true,
        unique: true
    },
    fullName: String,
    phone: String,
    // bcrypt hash, as on an account
    password: String,
    accountType: {
        type: String,
        enum: ["client", "professional"],
        default: "client"
    },
    // A professional's application, already checked when it was sent
    application: mongoose.Schema.Types.Mixed,
    consent: {
        type: {
            _id: false,
            version: String,
            at: Date
        }
    },
    // MongoDB removes the record once this time has passed
    expiresAt: {
        type: Date,
        required: true,
        index: { expireAfterSeconds: 0 }
    },
},
{
    timestamps: true,
});

const PendingSignup = mongoose.model("PendingSignup", pendingSignupSchema);
export default PendingSignup;
