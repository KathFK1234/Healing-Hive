import env from "./config/env.js";
import { closeWhenIdle, connectDbOrExit, disconnectDb, reportIndexFailures } from "./config/db.js";
import { createApp } from "./app.js";
import { afterAnswerSettled } from "./utils/afterAnswer.js";

await connectDbOrExit();

if (env.isProduction && !env.BREVO_API_KEY && !env.SMTP_HOST) {
    console.warn("Email is not configured (BREVO_API_KEY and SMTP_HOST are empty): password resets, booking and application emails will not be sent.");
}

if (env.isProduction && env.BREVO_API_KEY && env.MAIL_FROM.endsWith(".local>")) {
    console.warn("MAIL_FROM is still the default address: Brevo refuses it, so set it to a sender verified in Brevo.");
}

// Start the server. The database connection closes after 10 quiet minutes so
// Railway can let the API and the database sleep; the next request opens it.
const idle = closeWhenIdle();
const server = createApp({ database: idle.middleware }).listen(env.PORT, () => {
    console.log(`Server is running at port ${env.PORT}`);
});

reportIndexFailures();

// Finish in-flight requests before exiting when the host restarts the process.
for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
        server.close(async () => {
            // Sign-up and reset links are written just after their answer, and
            // some emails are still on their way
            await afterAnswerSettled();
            await disconnectDb();
            process.exit(0);
        });
    });
}
