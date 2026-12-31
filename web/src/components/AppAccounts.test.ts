import { expect, test } from "bun:test";
import type { Connector, ConnectorAccess } from "../../../shared/types";
import { accountOf } from "./AppAccounts";

const access = (auth: ConnectorAccess["auth"]) => ({ auth, clientId: "" }) as ConnectorAccess;

test("another account of an app saved with a token before one-click sign-in signs in, while a changed address is kept for the next account", () => {
  const withToken = { name: "Notion", preset: "notion", kind: "stdio", command: "npx", args: ["-y", "@notionhq/notion-mcp-server"], env: { NOTION_TOKEN: "" }, url: "", headers: {} } as unknown as Connector;
  const second = accountOf(withToken, access("none"), "work");
  expect(second).toMatchObject({ typed: false, possible: true, account: { name: "Notion (work)", kind: "http", url: "https://mcp.notion.com/mcp", env: {} } });

  const readOnly = { name: "Linear", preset: "linear", kind: "http", command: "", args: [], env: {}, url: "https://mcp.linear.app/mcp/readonly", headers: {} } as unknown as Connector;
  expect(accountOf(readOnly, access("signed-in"), "work")).toMatchObject({ typed: false, possible: true, account: { url: "https://mcp.linear.app/mcp/readonly" } });
});

test("another account of a Google Drive saved with the old command gets the Google steps, and a Gmail server of your own keeps its form", () => {
  const oldDrive = { name: "Google Drive", preset: "gdrive", kind: "stdio", command: "npx", args: [], env: { GDRIVE_OAUTH_PATH: "" }, url: "", headers: {} } as unknown as Connector;
  const second = accountOf(oldDrive, access("none"), "work");
  expect(second).toMatchObject({ typed: true, possible: true, account: { name: "Google Drive (work)", kind: "http" } });
  expect(second.account.googleScopes).toBeDefined();

  const ownServer = { name: "Gmail", preset: "gmail", kind: "http", command: "", args: [], env: {}, url: "https://mail.example.com/mcp", headers: {} } as unknown as Connector;
  expect(accountOf(ownServer, access("signed-in"), "work").account.googleScopes).toBeUndefined();
});
