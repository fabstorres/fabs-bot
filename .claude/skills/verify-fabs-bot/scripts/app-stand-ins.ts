import { CONNECTOR_PRESETS } from "../../../../shared/templates";

const standIns = new Map<string, string>();
for (const p of CONNECTOR_PRESETS)
  if (p.oneClick) {
    standIns.set(p.url, process.env.FABS_APP_STAND_IN!);
    p.url = process.env.FABS_APP_STAND_IN!;
  }

const readJson = Request.prototype.json;
Request.prototype.json = async function (this: Request) {
  const body = await readJson.call(this);
  return standIns.has(body?.url) ? { ...body, url: standIns.get(body.url) } : body;
};
