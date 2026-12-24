import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "./setup.js";

// The seed runs before every deploy (preDeploy in .railway/railway.ts), so what
// it prints when it cannot start is what the host's Deploy Logs show.
const serverDir = fileURLToPath(new URL("..", import.meta.url));

function runSeed(env) {
    return spawnSync(process.execPath, ["scripts/seed.js"], {
        cwd: serverDir,
        encoding: "utf8",
        timeout: 20000,
        // DOTENV_CONFIG_PATH: never read a local server/.env. No waiting for a
        // database that will never be there.
        env: { PATH: process.env.PATH, DOTENV_CONFIG_PATH: "/nonexistent", NODE_ENV: "production", JWT_SECRET: "x".repeat(32), DB_WAIT_SECONDS: "0", ...env },
    });
}

test("the seed says in one line why it could not reach the database", () => {
    // Port 1: nothing listens there; the short timeout keeps the test quick
    const result = runSeed({ MONGO_URI: "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=500" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^Could not connect to the database: .*ECONNREFUSED.*\(nothing answered at the address in MONGO_URI/m);
    assert.doesNotMatch(result.stderr, /node_modules/, "no stack trace");
});

test("starting up waits for a database that is slow to wake, but not for a wrong password", async () => {
    const { connectPatiently } = await import("../src/config/db.js");
    const refused = new Error("connect ECONNREFUSED 10.0.0.1:27017");
    const lines = [];
    let tries = 0;
    const waking = async () => { if (++tries < 4) throw refused; return "connected"; };
    assert.equal(await connectPatiently({ waitMs: 5000, pauseMs: 5, connect: waking, log: (line) => lines.push(line) }), "connected");
    assert.equal(tries, 4);
    assert.equal(lines.length, 1, "says so once");

    // Still nothing when the time is up: the real reason comes through
    await assert.rejects(connectPatiently({ waitMs: 60, pauseMs: 5, connect: async () => { throw refused; }, log: () => {} }), refused);

    tries = 0;
    const denied = async () => { tries += 1; throw new Error("Authentication failed."); };
    await assert.rejects(connectPatiently({ waitMs: 5000, pauseMs: 5, connect: denied, log: () => {} }), /Authentication failed/);
    assert.equal(tries, 1);
});

test("missing or wrong settings are named before anything starts", () => {
    const missing = runSeed({ JWT_SECRET: undefined });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /MONGO_URI: MONGO_URI is required/);
    assert.match(missing.stderr, /JWT_SECRET: JWT_SECRET is required/);

    const notMongo = runSeed({ MONGO_URI: "https://example.com" });
    assert.equal(notMongo.status, 1);
    assert.match(notMongo.stderr, /MONGO_URI must start with mongodb:\/\/ or mongodb\+srv:\/\//);
});

// Reads the settings the way the server does at startup, and prints the flag
function intakeFlag(value) {
    return spawnSync(process.execPath, ["--input-type=module", "-e", 'const { default: env } = await import("./src/config/env.js"); console.log(env.intakeNotesEnabled);'], {
        cwd: serverDir,
        encoding: "utf8",
        timeout: 20000,
        env: { PATH: process.env.PATH, DOTENV_CONFIG_PATH: "/nonexistent", MONGO_URI: "mongodb://127.0.0.1:1/x", JWT_SECRET: "x".repeat(32), ...(value !== undefined && { INTAKE_NOTES_ENABLED: value }) },
    });
}

test("intake notes are off unless INTAKE_NOTES_ENABLED is exactly true", () => {
    assert.equal(intakeFlag(undefined).stdout.trim(), "false");
    assert.equal(intakeFlag("").stdout.trim(), "false");
    assert.equal(intakeFlag("false").stdout.trim(), "false");
    assert.equal(intakeFlag("true").stdout.trim(), "true");
    const typo = intakeFlag("yes");
    assert.equal(typo.status, 1);
    assert.match(typo.stderr, /INTAKE_NOTES_ENABLED must be "true", "false" or empty/);
});

test("Railway's MONGO_URL is used when MONGO_URI is not set", () => {
    const result = runSeed({ MONGO_URL: "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=500" });
    assert.equal(result.status, 1);
    // Got past the settings check and tried that address
    assert.doesNotMatch(result.stderr, /Invalid environment configuration/);
    assert.match(result.stderr, /Could not connect to the database: .*127\.0\.0\.1:1/);
});

// Railway, the root `npm start` and the server's own `npm start` must start the
// API the same way: node itself (an npm parent stays resident, about 85 MB),
// with a heap limit sized for the API (V8's default follows the machine's
// memory, so the heap grows far past the ~35 MB the API keeps live). #197
test("every start command runs node directly with the same memory limits", () => {
    const text = (path) => readFileSync(new URL(path, new URL("../", import.meta.url)), "utf8");
    const read = (path) => JSON.parse(text(path));
    // Railway's start command lives in .railway/railway.ts (#155), written as
    // `start: "<command>",` on the API service.
    const railway = text("../.railway/railway.ts").match(/^\s*start: "([^"]+)",$/m);
    assert.ok(railway, ".railway/railway.ts sets the API's start command");
    // Railway and the root script run from the repository root, the server's
    // own script from server/: each must name the entry file from where it runs.
    const commands = [
        [railway[1], "server/src/server.js"],
        [read("../package.json").scripts.start, "server/src/server.js"],
        [read("package.json").scripts.start, "src/server.js"],
    ];
    const flags = commands.map(([command, entry]) => {
        const match = command.match(/^node((?: --[a-z-]+=\d+)+) (\S+)$/);
        assert.ok(match, `starts node directly: ${command}`);
        assert.equal(match[2], entry, command);
        assert.match(match[1], /--max-old-space-size=\d+/);
        assert.match(match[1], /--max-semi-space-size=\d+/);
        return match[1];
    });
    assert.equal(flags[1], flags[0]);
    assert.equal(flags[2], flags[0]);
});

// Railway reads .railway/railway.ts only when someone runs `railway config
// apply`, so a typo there shows up at the next apply, as failed deploys.
// Hold every setting to what it must be, and to what the server has. #202
test("the Railway settings file keeps the API's deploy settings", () => {
    const root = new URL("../../", import.meta.url);
    const read = (path) => readFileSync(new URL(path, root), "utf8");
    const file = read(".railway/railway.ts");
    const setting = (pattern) => file.match(pattern)?.[1];

    // The health check calls a real route (routes are mounted under /api/v1),
    // and only the API is built
    assert.equal(setting(/^\s*healthcheck: "([^"]+)",$/m), "/api/v1/health");
    assert.match(read("server/src/app.js"), /app\.use\("\/api\/v1", routes\)/);
    assert.match(read("server/src/routes.js"), /router\.get\("\/health",/);
    assert.equal(setting(/^\s*healthcheckTimeout: (\d+),$/m), "60");
    // Starting may wait this long for the database, plus one last 10 s attempt
    assert.ok(Number(read("server/src/config/env.js").match(/DB_WAIT_SECONDS: .*default\((\d+)\)/)[1]) + 10 < 60);
    assert.match(setting(/buildCommand: "([^"]+)"/), /^echo 'API only/);

    // The pre-deploy seed names a real script of the server workspace
    assert.equal(setting(/^\s*preDeploy: "([^"]+)",$/m), "npm run seed -w server");
    const serverScripts = JSON.parse(read("server/package.json")).scripts;
    assert.ok(serverScripts.seed, "server/package.json has a seed script");

    // Restarts, draining, no variables, and only this service
    assert.equal(setting(/restartPolicyType: "([A-Z_]+)"/), "ON_FAILURE");
    assert.equal(setting(/restartPolicyMaxRetries: (\d+)/), "10");
    assert.equal(setting(/drainingSeconds: (\d+)/), "75");
    // Both services sleep when idle; the API lets go of the database (#218, #219)
    assert.equal(file.match(/sleepApplication: true/g)?.length, 2, "the API and MongoDB sleep when idle");
    assert.match(read("server/src/server.js"), /closeWhenIdle\(\)/);
    assert.match(file, /variables: \{ managed: false \}/);
    assert.match(file, /^export const partial = "[a-zA-Z0-9._-]{1,64}";$/m);
    assert.equal(file.match(/\bservice\(/g)?.length, 1, "manages one service");

    // The database and its volume stay in the file: once this partial owns
    // them, leaving one out makes the next plan destroy it. #213
    assert.match(file, /^\s*resources: \[MongoDB, HealingHiveRepo, mongodbVolume\],$/m);
    assert.match(file, /= mongo\("MongoDB", /);
    assert.match(file, /= volume\("mongodb-volume", \{.*sizeMB: 5000 \}\);/);
    // Its start command keeps the image's entrypoint, listens on the private
    // network, and keeps every memory setting
    const mongod = setting(/startCommand: "(docker-entrypoint\.sh mongod [^"]+)"/);
    assert.ok(mongod, "the MongoDB start command runs mongod through the image's entrypoint");
    for (const flag of [
        "--ipv6 --bind_ip ::,0.0.0.0",
        "--setParameter diagnosticDataCollectionEnabled=false",
        "--wiredTigerCacheSizeGB 0.25",
        "--wiredTigerEngineConfigString session_max=1000",
        "--maxConns 500",
    ]) assert.ok(mongod.includes(flag), `MongoDB starts with ${flag}`);
});
