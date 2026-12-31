import { CONNECTOR_PRESETS } from "../../../../shared/templates";

for (const p of CONNECTOR_PRESETS) if (p.oneClick) p.url = process.env.FABS_APP_STAND_IN!;
