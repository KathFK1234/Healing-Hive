// Search text matched literally inside a RegExp: its special characters escaped
export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
