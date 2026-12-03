// test/manual/lg-repro.mjs — H1 复现探针：用仓库 Playwright 缓存 Chromium 跑 liquidGlass.css，
// 取玻璃元素的计算样式。结构与真实应用一致：--bg-color / --text-primary 只写在
// .lg-root（AppShell 根 div）的内联 style 上。
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const cssPath = process.argv[2] ?? '/home/hatch/workspace/folia-features-clone/src/components/app/liquidGlass/liquidGlass.css';
const css = readFileSync(cssPath, 'utf8');

const html = `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><style>${css}</style></head>
<body style="margin:0">
<div class="lg-root" style="--bg-color:#070707; --text-primary:#f5f5f5; --text-accent:#0a84ff; width:400px; height:400px; padding:20px">
  <div class="lg-glass-strong" id="strong" style="width:200px; height:80px">strong</div>
  <div class="lg-chip" id="chip" style="width:120px; height:32px">chip</div>
  <div class="lg-row lg-press" id="rowpress" style="width:200px; height:40px">row+press</div>
  <button class="lg-icon-btn" id="iconbtn" style="width:28px; height:28px">x</button>
</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);

const probe = async (label) => {
    const out = await page.evaluate(() => {
        const pick = (id) => {
            const el = document.getElementById(id);
            const cs = getComputedStyle(el);
            return {
                backgroundColor: cs.backgroundColor,
                borderTopWidth: cs.borderTopWidth,
                borderTopStyle: cs.borderTopStyle,
                borderTopColor: cs.borderTopColor,
                boxShadow: cs.boxShadow,
                transition: cs.transition,
            };
        };
        return {
            strong: pick('strong'),
            chip: pick('chip'),
            rowpress: pick('rowpress'),
            iconbtn: pick('iconbtn'),
            rootVars: (() => {
                const cs = getComputedStyle(document.querySelector('.lg-root'));
                return { lgBg: cs.getPropertyValue('--lg-bg').trim(), lgBorder: cs.getPropertyValue('--lg-border').trim(), lgBorderStrong: cs.getPropertyValue('--lg-border-strong').trim() };
            })(),
        };
    });
    console.log(`=== ${label} ===`);
    console.log(JSON.stringify(out, null, 2));
    return out;
};

await probe('dark (data-theme=dark)');

// 高对比偏好（仍为深色模式）
await page.emulateMedia({ contrast: 'more' });
await probe('dark + prefers-contrast: more');
await page.emulateMedia({ contrast: 'no-preference' });

// 日光模式
await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
await probe('light (data-theme=light)');

await browser.close();
