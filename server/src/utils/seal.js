import crypto from "node:crypto";
import env from "../config/env.js";

// Field-level encryption for text that must not sit readable in the database
// (or in a copy of it). AES-256-GCM with a key derived from JWT_SECRET for one
// purpose only, so a key for one kind of data never opens another. `bind` ties
// a sealed value to its owner: copied onto someone else's record it no longer
// opens. Changing JWT_SECRET makes everything sealed with the old one
// unreadable, which for short-lived data such as intake notes is acceptable.
const keyFor = (purpose) => crypto.createHash("sha256").update(`${purpose}:${env.JWT_SECRET}`).digest();

export function seal(purpose, text, bind) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", keyFor(purpose), iv);
    cipher.setAAD(Buffer.from(String(bind)));
    const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

export function unseal(purpose, stored, bind) {
    const [iv, tag, data] = stored.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyFor(purpose), iv);
    decipher.setAAD(Buffer.from(String(bind)));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
