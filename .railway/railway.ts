import { defineRailway, github, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "Healing-Hive";
export default defineRailway(() => {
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
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 10, drainingSeconds: 75 },
    replicas: { "europe-west4-drams3a": 1 },
    networking: { privateNetworkEndpoint: "independent-freedom" },
  });

  return project("Healing Hive", {
    variables: { managed: false },
    resources: [HealingHiveRepo],
  });
});
