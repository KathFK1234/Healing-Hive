import { defineRailway, github, mongo, project, service, volume } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "Healing-Hive";
export default defineRailway(() => {
  // The database and its volume belong to this partial too (#213), so its
  // memory settings live here. Never take either out of this file: the next
  // plan would then destroy them (apply refuses without --confirm-destructive).
  // Memory is most of what the database costs. WiredTiger otherwise sets aside
  // memory for ~33,000 sessions at start (about 50 MB); 1,000 is far more than
  // the API's 10 pooled connections need, and maxConns 500 keeps even a flood of
  // busy connections under it. The cache cap (0.25 GB, the smallest allowed)
  // stops the cache growing toward half the container as data grows.
  // Both services sleep after 10 minutes without traffic and wake on the next
  // request (#219): the API closes its database connection when idle (#218).
  const MongoDB = mongo("MongoDB", { region: "europe-west4-drams3a" });
  MongoDB.deploy = { sleepApplication: true, startCommand: "docker-entrypoint.sh mongod --ipv6 --bind_ip ::,0.0.0.0 --setParameter diagnosticDataCollectionEnabled=false --wiredTigerCacheSizeGB 0.25 --wiredTigerEngineConfigString session_max=1000 --maxConns 500" };
  MongoDB.networking = { privateNetworkEndpoint: "mongodb" };
  const mongodbVolume = volume("mongodb-volume", { alerts: { usage: { "100": {}, "80": {}, "95": {} } }, allowOnlineResize: true, region: "europe-west4-drams3a", sizeMB: 5000 });

  const HealingHiveRepo = service("Healing Hive repo", {
    source: github("KathFK1234/Healing-Hive", { branch: "main", checkSuites: false, rootDirectory: "/" }),
    build: { buildCommand: "echo 'API only: the web app is published to GitHub Pages'", buildEnvironment: "V3", builder: "RAILPACK" },
    start: "node --max-old-space-size=512 --max-semi-space-size=4 server/src/server.js",
    healthcheck: "/api/v1/health",
    healthcheckTimeout: 60,
    preDeploy: "npm run seed -w server",
    // railway.json set these too; the migration left them out. ON_FAILURE with
    // 10 retries is Railway's default, which it stores as null, so
    // `railway config plan` always lists those two as a change: that is expected.
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 10, drainingSeconds: 75, sleepApplication: true },
    replicas: { "europe-west4-drams3a": 1 },
    networking: { privateNetworkEndpoint: "independent-freedom" },
  });

  return project("Healing Hive", {
    variables: { managed: false },
    resources: [MongoDB, HealingHiveRepo, mongodbVolume],
  });
});
