const { app } = require("electron");
const { join } = require("node:path");

app.setDesktopName("fabs-bot.desktop");
app.commandLine.appendSwitch("class", "fabs-bot");
app.on("browser-window-created", (_event, window) => window.setIcon(join(app.getAppPath(), "icon.png")));
require("../../dist/desktop/main.cjs");
