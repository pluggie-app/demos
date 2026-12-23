import { readFileSync, writeFileSync } from "node:fs";

const js = readFileSync("src/ui.js.txt", "utf8");
const css = readFileSync("src/page.css.txt", "utf8");
if (/<\/script/i.test(js)) throw new Error("ui.js.txt must not contain a closing script tag");
const esc = (s) => s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hearth CRM</title>' +
  `<style>${esc(css)}</style></head><body><div id="app"></div>` +
  `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><script>${esc(js)}</script></body></html>`;
writeFileSync(
  "src/page.ts",
  `// Generated from ui.js.txt and page.css.txt by \`npm run build:page\`; do not edit.\nexport const PAGE = \`${html}\`;\n`,
);
