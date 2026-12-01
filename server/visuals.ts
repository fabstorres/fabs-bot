import { copyFileSync, existsSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import type { MessagePart } from "../shared/types";
import { FILES_DIR } from "./config";
import * as db from "./db";
import { clip } from "./providers/spawn";

export const VISUAL_MAX_BYTES = 1024 * 1024;

export type HtmlPart = Extract<MessagePart, { type: "html" }>;

export class VisualError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function isHtmlFilename(name: string): boolean {
  const ext = extname(name).toLowerCase();
  return ext === ".html" || ext === ".htm";
}

export function defaultVisualTitle(filename: string): string {
  const stem = basename(filename, extname(filename)).replace(/[-_]+/g, " ").trim();
  if (!stem) return "Visual";
  return clip(stem.replace(/^[a-z]/, (c) => c.toUpperCase()), 120);
}

export function storeVisualFile(botId: string, threadId: string, rawPath: string, title?: string, wide?: boolean): HtmlPart {
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!trimmed) throw new VisualError("bad_path", "Pass path: the HTML file to show.");
  const bot = db.getBot(botId);
  if (!bot) throw new VisualError("unknown_bot", "Bot no longer exists.");
  const full = isAbsolute(trimmed) ? trimmed : resolve(bot.cwd, trimmed);
  let stat;
  try {
    if (!existsSync(full)) throw new VisualError("no_file", `No file at ${full}`);
    stat = statSync(full);
  } catch (e) {
    if (e instanceof VisualError) throw e;
    throw new VisualError("no_file", `No file at ${full}`);
  }
  if (!stat.isFile()) throw new VisualError("no_file", `No file at ${full}`);
  if (!isHtmlFilename(full)) {
    throw new VisualError("not_html", "Only .html and .htm files can be shown as visuals. Use share_file for other files.");
  }
  if (stat.size > VISUAL_MAX_BYTES) {
    throw new VisualError("file_too_large", "HTML visual is over 1 MB. Make it smaller, or share it with share_file.");
  }
  const name = basename(full);
  const f = db.addFile({ thread_id: threadId, bot_id: botId, path: "", name, size: stat.size });
  const stored = join(FILES_DIR, f.id);
  try {
    copyFileSync(full, stored);
    db.db.query("UPDATE files SET path = ? WHERE id = ?").run(stored, f.id);
  } catch (e) {
    db.db.query("DELETE FROM files WHERE id = ?").run(f.id);
    throw e;
  }
  const cleanTitle = typeof title === "string" && title.trim() ? clip(title.trim(), 120) : defaultVisualTitle(name);
  return wide ? { type: "html", fileId: f.id, title: cleanTitle, wide: true } : { type: "html", fileId: f.id, title: cleanTitle };
}

export function resolveVisualizeMarker(payload: string, botId: string, threadId: string): HtmlPart | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.path !== "string") return null;
  const title = typeof obj.title === "string" ? obj.title : undefined;
  const wide = obj.mode === "wide" || obj.wide === true;
  try {
    return storeVisualFile(botId, threadId, obj.path, title, wide);
  } catch {
    return null;
  }
}

const CDN_SCRIPTS =
  "https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://persistent.oaistatic.com/plugins/visualize/";
const CDN_STYLES = `${CDN_SCRIPTS} https://fonts.googleapis.com https://fonts.bunny.net`;
const CDN_FONTS = `${CDN_SCRIPTS} https://fonts.gstatic.com https://fonts.bunny.net`;

export const VISUAL_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${CDN_SCRIPTS}`,
  `style-src 'unsafe-inline' ${CDN_STYLES}`,
  `font-src data: ${CDN_FONTS}`,
  `img-src data: blob: ${CDN_SCRIPTS}`,
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-scripts",
].join("; ");

export function visualHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": VISUAL_CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  };
}

export function isFullHtmlDocument(html: string): boolean {
  const head = html.replace(/^\uFEFF/, "").replace(/^(?:\s|<!--[\s\S]*?-->)*/, "");
  return /^(?:<!doctype\s+html\b|<html(?:\s|>)|<head(?:\s|>)|<body(?:\s|>))/i.test(head);
}

const THEME_TOKENS_CSS = `
:root {
  --radius: 0.75rem;
  --background: #ffffff;
  --foreground: #111111;
  --card: #ffffff;
  --card-foreground: #111111;
  --popover: #ffffff;
  --popover-foreground: #111111;
  --primary: #111111;
  --primary-foreground: #ffffff;
  --secondary: #f1f1f1;
  --secondary-foreground: #111111;
  --muted: #f3f3f3;
  --muted-foreground: #666666;
  --accent: #ececec;
  --accent-foreground: #111111;
  --destructive: #e5372b;
  --destructive-foreground: #ffffff;
  --border: #e5e5e5;
  --input: #dcdcdc;
  --ring: #a3a3a3;
  --blue: #2563eb;
  --orange: #ea580c;
  --green: #16a34a;
  --red: #dc2626;
  --purple: #7c3aed;
  --yellow: #ca8a04;
  --viz-series-1: #2563eb;
  --viz-series-2: #ea580c;
  --viz-series-3: #16a34a;
  --viz-series-4: #7c3aed;
  --viz-series-5: #db2777;
  --viz-series-6: #0891b2;
  --font-size-base: 14px;
  --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color-scheme: light;
}
:root.dark {
  --background: #131313;
  --foreground: #ececec;
  --card: #1a1a1a;
  --card-foreground: #ececec;
  --popover: #1c1c1c;
  --popover-foreground: #ececec;
  --primary: #f0f0f0;
  --primary-foreground: #131313;
  --secondary: #222222;
  --secondary-foreground: #ececec;
  --muted: #262626;
  --muted-foreground: #9a9a9a;
  --accent: #262626;
  --accent-foreground: #ececec;
  --destructive: #ff5c50;
  --destructive-foreground: #131313;
  --border: #2c2c2c;
  --input: #343434;
  --ring: #6b6b6b;
  --blue: #60a5fa;
  --orange: #fb923c;
  --green: #4ade80;
  --red: #f87171;
  --purple: #a78bfa;
  --yellow: #facc15;
  --viz-series-1: #60a5fa;
  --viz-series-2: #fb923c;
  --viz-series-3: #4ade80;
  --viz-series-4: #a78bfa;
  --viz-series-5: #f472b6;
  --viz-series-6: #22d3ee;
  color-scheme: dark;
}
`;

const FRAGMENT_BASE_CSS = `${THEME_TOKENS_CSS}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--foreground);
  font-family: var(--font-sans);
  font-size: var(--font-size-base);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
body { padding: 16px; overflow-x: hidden; }
#__fabs_root { display: flow-root; width: 100%; }
h1, h2, h3, p { margin: 0; }
h1 { font-size: calc(var(--font-size-base) * 1.25); font-weight: 500; line-height: 1.3; }
h2 { font-size: calc(var(--font-size-base) * 1.1); font-weight: 500; line-height: 1.35; }
h3 { font-size: var(--font-size-base); font-weight: 500; line-height: 1.4; }
hr { border: 0; border-top: 1px solid var(--border); margin: calc(var(--font-size-base) * 0.75) 0; }
a { color: var(--blue); text-decoration: none; }
a:hover { text-decoration: underline; }
code {
  font-family: var(--font-mono);
  font-size: 0.9em;
  background: var(--muted);
  padding: 0.1em 0.35em;
  border-radius: 0.35rem;
}
pre {
  margin: 0;
  overflow-x: auto;
  background: var(--muted);
  padding: 0.75rem 1rem;
  border-radius: 0.6rem;
  font-family: var(--font-mono);
  font-size: 0.88em;
}
pre code { background: transparent; padding: 0; }
svg, img, canvas { max-width: 100%; }
.card {
  background: var(--card);
  color: var(--card-foreground);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 12px 14px;
}
.viz-stat { display: flex; flex-direction: column; gap: 4px; }
.viz-stat-value { font-size: calc(var(--font-size-base) * 1.5); font-weight: 500; line-height: 1.2; font-variant-numeric: tabular-nums; }
.viz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.viz-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.viz-controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.viz-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--secondary);
  color: var(--secondary-foreground);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}
.cursor-interaction { cursor: pointer; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 0.55rem;
  background: var(--secondary);
  color: var(--secondary-foreground);
  font: inherit;
  font-weight: 500;
  line-height: 1.25;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.btn:hover:not(:disabled) { background: var(--accent); text-decoration: none; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-primary,
.btn[aria-pressed="true"],
.btn[aria-selected="true"],
.btn.is-selected {
  background: var(--primary);
  color: var(--primary-foreground);
  border-color: var(--primary);
}
.btn-primary:hover:not(:disabled),
.btn[aria-pressed="true"]:hover:not(:disabled),
.btn[aria-selected="true"]:hover:not(:disabled),
.btn.is-selected:hover:not(:disabled) { opacity: 0.9; background: var(--primary); }
.btn-ghost { background: transparent; border-color: transparent; }
.btn-ghost:hover:not(:disabled) { background: var(--accent); }
.btn-block { display: flex; width: 100%; }
.btn.viz-tile {
  width: 100%;
  height: 100%;
  background: var(--muted);
  color: var(--foreground);
  border-color: transparent;
}
.btn.viz-tile[aria-pressed="true"],
.btn.viz-tile[aria-selected="true"],
.btn.viz-tile.is-selected {
  background: var(--muted);
  color: var(--foreground);
  border-color: transparent;
  box-shadow: 0 0 0 2px var(--primary);
}
.nav { display: flex; flex-wrap: wrap; gap: 4px; }
.nav-pills { background: var(--muted); padding: 3px; border-radius: 0.6rem; width: fit-content; max-width: 100%; }
.nav-justified { width: 100%; }
.nav-justified .nav-link { flex: 1 1 0; text-align: center; }
.nav-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 5px 11px;
  border: 0;
  border-radius: 0.45rem;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.nav-link:hover:not(:disabled) { color: var(--foreground); }
.nav-link.active,
.nav-link[aria-selected="true"] {
  background: var(--background);
  color: var(--foreground);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.nav-link:disabled,
.nav-link[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
.progress {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--muted);
  overflow: hidden;
}
.progress-bar {
  height: 100%;
  background: var(--viz-series-1);
  border-radius: 999px;
  transition: width 0.2s ease;
}
.form-label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--foreground); }
.form-control,
.form-select {
  min-height: 34px;
  padding: 5px 10px;
  border: 1px solid var(--input);
  border-radius: 0.5rem;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
}
.form-control-color { width: 42px; padding: 2px; cursor: pointer; }
.form-range { width: 100%; accent-color: var(--primary); cursor: pointer; }
.form-check { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.form-check-input { accent-color: var(--primary); width: 16px; height: 16px; margin: 0; cursor: pointer; }
.form-switch .form-check-input { width: 32px; height: 18px; }
.table-responsive { width: 100%; overflow-x: auto; }
.table { width: 100%; border-collapse: collapse; font-size: var(--font-size-base); }
.table th,
.table td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
.table th { font-weight: 500; color: var(--muted-foreground); }
.table-sm th,
.table-sm td { padding: 5px 8px; }
.text-end { text-align: right; font-variant-numeric: tabular-nums; }
.text-center { text-align: center; }
.text-nowrap { white-space: nowrap; }
.text-small { font-size: 12px; line-height: 1.4; }
.text-muted { color: var(--muted-foreground); }
.text-destructive { color: var(--destructive); }
.tabular-nums { font-variant-numeric: tabular-nums; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.tooltip {
  position: fixed;
  z-index: 9999;
  max-width: 260px;
  padding: 5px 8px;
  border-radius: 0.45rem;
  background: var(--popover);
  color: var(--popover-foreground);
  border: 1px solid var(--border);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.14);
  font-size: 12px;
  line-height: 1.35;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.1s ease;
}
.tooltip[data-open="true"] { opacity: 1; }
@media (pointer: coarse) {
  .btn, .nav-link, .form-control, .form-select { min-height: 44px; font-size: 16px; }
}
`;

function runtimeScript(dark: boolean): string {
  const initial = dark ? "dark" : "light";
  return `(function(){
  var theme=${JSON.stringify(initial)};
  var widgetState=null;
  var openai={
    get theme(){return theme;},
    get widgetState(){return widgetState;},
    setWidgetState:function(next){
      try{
        if(next===null||next===undefined){widgetState=null;}
        else{
          var raw=JSON.stringify(next);
          if(raw&&raw.length<=16384)widgetState=JSON.parse(raw);
        }
      }catch(e){}
      return Promise.resolve();
    },
    sendFollowUpMessage:function(){return Promise.resolve();},
    openExternal:function(){return Promise.resolve();},
    callTool:function(){return Promise.resolve(null);},
    requestDisplayMode:function(){return Promise.resolve();}
  };
  try{Object.defineProperty(window,"openai",{value:openai,configurable:true,writable:true});}catch(e){window.openai=openai;}
  if(!window.lucide)window.lucide={createIcons:function(){}};

  function applyTheme(next){
    var resolved=next==="dark"?"dark":"light";
    theme=resolved;
    var root=document.documentElement;
    if(root){
      root.classList.toggle("dark",resolved==="dark");
      root.dataset.theme=resolved;
      root.style.colorScheme=resolved;
    }
    window.dispatchEvent(new CustomEvent("openai:set_globals",{detail:{globals:{theme:resolved,widgetState:widgetState}}}));
    window.dispatchEvent(new CustomEvent("fabs:theme",{detail:{theme:resolved}}));
  }
  applyTheme(theme);

  window.addEventListener("message",function(ev){
    if(ev.source!==window.parent||!ev.data||typeof ev.data!=="object")return;
    if(ev.data.type==="fabs-visual-theme")applyTheme(ev.data.theme);
  });

  var lastSent=0;
  var raf=0;
  function measure(){
    var root=document.getElementById("__fabs_root");
    if(root){
      var cs=getComputedStyle(document.body);
      var pad=(parseFloat(cs.paddingTop)||0)+(parseFloat(cs.paddingBottom)||0);
      return Math.ceil(Math.max(root.getBoundingClientRect().height,root.scrollHeight)+pad);
    }
    var body=document.body;
    if(!body)return 0;
    var bRect=body.getBoundingClientRect();
    var bStyle=getComputedStyle(body);
    var padB=parseFloat(bStyle.paddingBottom)||0;
    var maxB=0;
    for(var i=0;i<body.children.length;i++){
      var el=body.children[i];
      if(el.id==="__fabs_tip")continue;
      var s=getComputedStyle(el);
      if(s.display==="none"||s.position==="fixed")continue;
      var r=el.getBoundingClientRect();
      var mb=parseFloat(s.marginBottom)||0;
      var b=r.bottom-bRect.top+mb;
      if(b>maxB)maxB=b;
    }
    return maxB>0?Math.ceil(maxB+padB):Math.ceil(body.scrollHeight);
  }
  function sendHeight(){
    raf=0;
    var h=measure();
    if(!Number.isFinite(h)||h<=0||h===lastSent)return;
    lastSent=h;
    try{window.parent.postMessage({type:"fabs-visual-height",height:h},"*");}catch(e){}
  }
  function schedule(){
    if(!raf)raf=requestAnimationFrame(sendHeight);
  }

  function activateTab(tab){
    var list=tab.closest('[role="tablist"]');
    if(!list)return;
    var tabs=Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
    tabs.forEach(function(t){
      t.classList.remove("active");
      t.setAttribute("aria-selected","false");
      var cid=t.getAttribute("aria-controls");
      var panel=cid?document.getElementById(cid):null;
      if(panel)panel.hidden=true;
    });
    tab.classList.add("active");
    tab.setAttribute("aria-selected","true");
    var activeId=tab.getAttribute("aria-controls");
    var activePanel=activeId?document.getElementById(activeId):null;
    if(activePanel)activePanel.hidden=false;
    schedule();
  }

  function initInteractive(){
    document.addEventListener("click",function(e){
      var tab=e.target&&e.target.closest?e.target.closest('[role="tab"]'):null;
      if(tab&&!tab.disabled&&tab.getAttribute("aria-disabled")!=="true")activateTab(tab);
    });
    document.addEventListener("keydown",function(e){
      var tab=e.target&&e.target.closest?e.target.closest('[role="tab"]'):null;
      if(!tab)return;
      var list=tab.closest('[role="tablist"]');
      if(!list)return;
      var tabs=Array.prototype.slice.call(list.querySelectorAll('[role="tab"]')).filter(function(t){
        return !t.disabled&&t.getAttribute("aria-disabled")!=="true";
      });
      var idx=tabs.indexOf(tab);
      if(idx<0)return;
      var next=-1;
      if(e.key==="ArrowRight")next=(idx+1)%tabs.length;
      else if(e.key==="ArrowLeft")next=(idx-1+tabs.length)%tabs.length;
      else if(e.key==="Home")next=0;
      else if(e.key==="End")next=tabs.length-1;
      if(next>=0){e.preventDefault();tabs[next].focus();activateTab(tabs[next]);}
    });

    var tip=null;
    var tipTarget=null;
    function hideTip(){if(tip){tip.dataset.open="false";}tipTarget=null;}
    function showTip(el){
      var text=el.getAttribute("data-tooltip");
      if(!text)return hideTip();
      if(!tip){
        tip=document.createElement("div");
        tip.id="__fabs_tip";
        tip.className="tooltip";
        tip.setAttribute("role","tooltip");
        document.body.appendChild(tip);
      }
      tipTarget=el;
      tip.textContent=text;
      tip.dataset.open="true";
      var rect=el.getBoundingClientRect();
      var tRect=tip.getBoundingClientRect();
      var place=el.getAttribute("data-tooltip-placement")||"top";
      var left=rect.left+(rect.width-tRect.width)/2;
      var top=place==="bottom"?rect.bottom+6:rect.top-tRect.height-6;
      if(place==="left"){left=rect.left-tRect.width-6;top=rect.top+(rect.height-tRect.height)/2;}
      else if(place==="right"){left=rect.right+6;top=rect.top+(rect.height-tRect.height)/2;}
      if(top<4)top=rect.bottom+6;
      if(top+tRect.height>window.innerHeight-4)top=Math.max(4,rect.top-tRect.height-6);
      left=Math.max(4,Math.min(window.innerWidth-tRect.width-4,left));
      tip.style.left=Math.round(left)+"px";
      tip.style.top=Math.round(top)+"px";
    }
    document.addEventListener("pointerenter",function(e){
      var el=e.target&&e.target.closest?e.target.closest("[data-tooltip]"):null;
      if(el)showTip(el);
    },true);
    document.addEventListener("pointerleave",function(e){
      if(tipTarget&&e.target===tipTarget)hideTip();
    },true);
    document.addEventListener("focusin",function(e){
      var el=e.target&&e.target.closest?e.target.closest("[data-tooltip]"):null;
      if(el)showTip(el);
    });
    document.addEventListener("focusout",function(){hideTip();});
    document.addEventListener("keydown",function(e){if(e.key==="Escape")hideTip();});
    window.addEventListener("scroll",hideTip,true);
  }

  function startObserving(){
    initInteractive();
    var target=document.getElementById("__fabs_root")||document.body;
    if(target&&typeof ResizeObserver!=="undefined"){
      new ResizeObserver(schedule).observe(target);
    }
    if(document.body&&typeof MutationObserver!=="undefined"){
      new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true});
    }
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(schedule);
    window.addEventListener("load",schedule);
    try{window.parent.postMessage({type:"fabs-visual-ready"},"*");}catch(e){}
    schedule();
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",startObserving,{once:true});
  else startObserving();
})();`;
}

export function wrapVisualHtml(html: string, dark: boolean): string {
  const themeClass = dark ? ' class="dark" data-theme="dark"' : ' data-theme="light"';
  const scriptTag = `<script>${runtimeScript(dark)}</script>`;
  if (!isFullHtmlDocument(html)) {
    return `<!doctype html><html lang="en"${themeClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${FRAGMENT_BASE_CSS}</style>${scriptTag}</head><body><div id="__fabs_root">${html}</div></body></html>`;
  }
  const inject = `<style>${THEME_TOKENS_CSS}</style>${scriptTag}`;
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const at = headMatch.index + headMatch[0].length;
    return html.slice(0, at) + inject + html.slice(at);
  }
  const htmlMatch = /<html(?:\s[^>]*)?>/i.exec(html);
  if (htmlMatch) {
    const at = htmlMatch.index + htmlMatch[0].length;
    return `${html.slice(0, at)}<head>${inject}</head>${html.slice(at)}`;
  }
  const doctypeMatch = /<!doctype\s+html[^>]*>/i.exec(html);
  if (doctypeMatch) {
    const at = doctypeMatch.index + doctypeMatch[0].length;
    return `${html.slice(0, at)}${inject}${html.slice(at)}`;
  }
  return inject + html;
}
