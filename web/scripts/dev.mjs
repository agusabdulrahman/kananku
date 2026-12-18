// Starts `next dev` with the repo-root .env loaded into its environment (the collector reads the
// same file). Done here, not with `node --env-file`: Next copies node flags into NODE_OPTIONS for
// its workers, and Node rejects --env-file there. Variables already set in the environment win.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(webDir, "..", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const next = join(webDir, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [next, "dev", ...process.argv.slice(2)], { cwd: webDir, stdio: "inherit" });
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
