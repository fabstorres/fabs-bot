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
