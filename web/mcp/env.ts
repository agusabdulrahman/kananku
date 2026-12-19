/**
 * MCP environment, resolved BEFORE any other import (this module is the
 * first in the list in server.ts, so it runs before `../lib/paths` fixes
 * DATA_DIR). The MCP is registered globally and is born with the session's
 * working directory, which can be any repository: without this, each project would get
 * its own `data/` and the review log, the style baseline and the media
 * cache would end up scattered.
 */
import { resolve } from "node:path";

// Launched by Claude Code, not by `npm run dev`: it does not inherit the root .env.
// loadEnvFile does NOT overwrite what already came from the MCP registration.
// In the npm package (`wacrew-mcp`) the configuration only comes from the MCP registration: the
// neighboring variables file would belong to some arbitrary project.
if (!process.env.WACREW_MCP_PACKAGED) {
  try {
    process.loadEnvFile(resolve(__dirname, "../../.env"));
  } catch {
    // No variables file (or Node < 20.12): continues without the cloud.
  }
}

// Data root of this repository, regardless of where the session was opened.
process.env.WAC_DATA_DIR ??= resolve(__dirname, "../../data");
process.env.WAC_GROUPS_CONFIG ??= resolve(__dirname, "../../groups.config.json");

process.stderr.write(`[whatsapp-mcp] dados em ${process.env.WAC_DATA_DIR}\n`);
