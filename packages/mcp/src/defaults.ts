/**
 * Defaults of the npm package, applied before the server loads.
 * The package runs outside the repository: working data (media cache,
 * review log) lives in ~/.wacrew, and with WAC_CLOUD_URL set the
 * MCP reads and sends through the WACrew panel (remote mode), which is the expected use.
 */
import { homedir } from "node:os";
import { join } from "node:path";

process.env.WACREW_MCP_PACKAGED = "1";
process.env.WAC_DATA_DIR ??= join(homedir(), ".wacrew", "data");
process.env.WAC_GROUPS_CONFIG ??= join(homedir(), ".wacrew", "groups.config.json");
if ((process.env.WAC_CLOUD_URL || process.env.WAC_CONTAS) && process.env.WAC_MCP_REMOTE === undefined) {
  process.env.WAC_MCP_REMOTE = "1";
}
