import crypto from "node:crypto";

// What is stored for an emailed link or an intake key: its SHA-256, never the
// token itself. The tokens are 32 random bytes, so a slow hash would add nothing.
export const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
