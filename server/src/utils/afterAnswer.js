// Work done just after an answer has gone, so that how long it takes cannot
// be read from the answer: a write that happens only for an email that has an
// account would otherwise make that answer a few milliseconds slower and tell
// the two apart. In memory, like the rate limits: the API runs as one instance.
const inFlight = new Set();

// `label` starts the log line if the work fails (the error's text is for the log only)
export function afterAnswer(label, work) {
    const job = Promise.resolve()
        .then(work)
        .catch((err) => console.error(`${label}: ${err.message}`))
        .finally(() => inFlight.delete(job));
    inFlight.add(job);
}

// For the tests, and for a clean stop when the host restarts the process
export const afterAnswerSettled = () => Promise.all([...inFlight]);
