import { CONNECTOR_PRESETS } from "../../../../shared/templates";

const base = process.env.FABS_APP_STAND_IN!;
const standIns = new Map<string, string>();
for (const p of CONNECTOR_PRESETS) {
  if (!p.oneClick && !p.googleScopes) continue;
  const url = p.googleScopes ? new URL(`/google/${p.preset}/mcp`, base).href : base;
  standIns.set(p.url, url);
  p.url = url;
}

const readJson = Request.prototype.json;
Request.prototype.json = async function (this: Request) {
  const body = await readJson.call(this);
  return standIns.has(body?.url) ? { ...body, url: standIns.get(body.url) } : body;
};
