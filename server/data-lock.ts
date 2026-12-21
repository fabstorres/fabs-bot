import { Database, type SQLiteError } from "bun:sqlite";
import { join } from "node:path";
import { EXIT_ALREADY_RUNNING } from "../shared/types";
import { DATA_DIR, PORT } from "./config";

export const dataLock = new Database(join(DATA_DIR, "server.lock"), { create: true });

try {
  dataLock.exec("BEGIN IMMEDIATE");
} catch (error) {
  if ((error as SQLiteError).code !== "SQLITE_BUSY") throw error;
  console.error(`Fabs Bot is already running with the data in ${DATA_DIR}.`);
  process.exit(EXIT_ALREADY_RUNNING);
}

Bun.serve({ hostname: process.env.FABS_HOST || "127.0.0.1", port: PORT, fetch: () => new Response() }).stop(true);
