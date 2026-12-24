// Work done just after an answer has gone, so that how long it takes cannot
// be read from the answer: a write that happens only for an email that has an
// account would otherwise make that answer a few milliseconds slower and tell
// the two apart. In memory, like the rate limits: the API runs as one instance.
const inFlight = new Set();

// `label` starts the log line if the work fails (the error's text is for the log only)
export function afterAnswer(label, work) {
    untilDone(Promise.resolve()
        .then(work)
        .catch((err) => console.error(`${label}: ${err.message}`)));
}

// Counts a job that never fails as under way until it ends, and returns it.
// Emails use it, since many are sent without the request waiting for them.
export function untilDone(job) {
    const counted = job.finally(() => inFlight.delete(counted));
    inFlight.add(counted);
    return counted;
}

// For the tests, and for a clean stop when the host restarts the process.
// Again until nothing is left: a job can start another (a link, then its email).
export async function afterAnswerSettled() {
    while (inFlight.size) await Promise.all(inFlight);
}
