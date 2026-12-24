import mongoose from "mongoose";
import env from "./env.js";

export async function connectDb(uri = env.MONGO_URI) {
    // Reject queries on fields that are not in the schema instead of silently
    // dropping the filter and matching every document.
    mongoose.set("strictQuery", true);
    // Fail in seconds rather than hang: a person is waiting on every query.
    // Few connections, closed when idle: each one holds memory in this process
    // and in the database, and the driver's default (up to 100, kept forever)
    // left a burst's connections open for good. Queries here take
    // milliseconds, so ten is plenty and a busy moment queues briefly.
    const connect = await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 10 * 1000,
        socketTimeoutMS: 20 * 1000,
        maxPoolSize: 10,
        maxIdleTimeMS: 60 * 1000,
    });
    if (!env.isTest) {
        console.log(`Database connected: ${connect.connection.host}, ${connect.connection.name}`);
    }
    return connect;
}

// What to check when the database cannot be reached. Printed in the host's
// logs (Railway's Deploy Logs), so it names settings, never their values.
function hint(error) {
    const message = error.message || "";
    if (/ENOTFOUND|EAI_AGAIN/.test(message)) return "the host in MONGO_URI was not found: check it points at the database service";
    if (/ECONNREFUSED|ETIMEDOUT|timed out/i.test(message)) return "nothing answered at the address in MONGO_URI: check the database is running and reachable";
    if (/Authentication failed|bad auth/i.test(message)) return "the database refused the user name or password in MONGO_URI";
    return "check MONGO_URI";
}

// Out of reach for now, as opposed to a wrong password or host name, which
// trying again can't mend
const mayStillWake = (error) => /ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ETIMEDOUT|EAI_AGAIN|timed out/i.test(error.message || "");

// Connects, trying again for up to `waitMs` while the database is out of reach.
// The database sleeps when idle (#219), and once took longer to wake than one
// attempt lasts, which failed the deploy (#294). Only for starting up, when
// nobody is waiting: a person's request keeps connectDb's short limit.
export async function connectPatiently({ waitMs = env.DB_WAIT_SECONDS * 1000, pauseMs = 1000, connect = () => connectDb(), log = console.log } = {}) {
    const giveUpAt = Date.now() + waitMs;
    for (let attempt = 1; ; attempt++) {
        try {
            return await connect();
        } catch (error) {
            if (!mayStillWake(error) || Date.now() + pauseMs >= giveUpAt) throw error;
            if (attempt === 1) log("The database isn't answering yet (it may be waking up), trying again");
            await new Promise((resolve) => setTimeout(resolve, pauseMs));
        }
    }
}

// For the server and the seed script: connect, or say why not and stop.
export async function connectDbOrExit() {
    try {
        return await connectPatiently();
    } catch (error) {
        console.error(`Could not connect to the database: ${error.message} (${hint(error)})`);
        process.exit(1);
    }
}

// Mongoose builds each schema's indexes in the background and drops any
// failure silently. A unique index that can't be built (because stored data
// already breaks it) stops guarding anything: one account per email, no double
// booking. So say which one failed. The code only: the message repeats the
// duplicate value, such as an email address.
export async function reportIndexFailures(models = mongoose.models, log = console.error) {
    const failed = [];
    await Promise.all(Object.entries(models).map(async ([name, model]) => {
        try {
            await model.init();
        } catch (err) {
            failed.push(name);
            const advice = err.code === 11000 ? " Check that collection for duplicate data" : "";
            log(`Database indexes for ${name} could not be built (${err.codeName || err.code || err.name}): its rules, such as unique fields, are not enforced.${advice}`);
        }
    }));
    return failed;
}

export async function disconnectDb() {
    await mongoose.disconnect();
}

// Railway puts a service to sleep after 10 minutes without outbound traffic
// and wakes it on the next request, which costs nothing while it sleeps. The
// driver checks the database every 10 seconds, so neither the API nor the
// database would ever be quiet. So after `idleMs` with no request in flight,
// close the connection; the next request opens it again before it is handled.
// Returns the middleware, and `stop` to end the timer. #218
export function closeWhenIdle({ idleMs = 10 * 60 * 1000, checkEveryMs = 60 * 1000, connect = () => connectDb(), log = console.log } = {}) {
    let lastUse = Date.now();
    let inFlight = 0;
    let closing = null;
    let opening = null;

    const timer = setInterval(() => {
        if (closing || inFlight > 0 || Date.now() - lastUse < idleMs) return;
        if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
        closing = mongoose.disconnect()
            .then(() => log("Database connection closed while idle"))
            .catch((err) => log(`Database connection could not be closed: ${err.message}`))
            .finally(() => { closing = null; });
    }, checkEveryMs);
    timer.unref();

    const middleware = async (req, res, next) => {
        inFlight++;
        lastUse = Date.now();
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            inFlight--;
            lastUse = Date.now();
        };
        res.on("finish", finish);
        res.on("close", finish);
        try {
            if (closing) await closing;
            // Requests that arrive together all wait for the same opening
            if (!opening && mongoose.connection.readyState === mongoose.ConnectionStates.disconnected) {
                opening = connect().finally(() => { opening = null; });
            }
            if (opening) await opening;
        } catch (err) {
            // Carry on: the route answers as it does when the database is
            // down (health says so, the rest give the usual error)
            log(`Database could not be reached again: ${err.message}`);
        }
        next();
    };

    return { middleware, stop: () => clearInterval(timer) };
}
