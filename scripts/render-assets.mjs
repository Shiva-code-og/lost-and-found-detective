import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const objects = JSON.parse(await readFile('demo/objects.json', 'utf8'));
const reports = JSON.parse(await readFile('demo/reports.json', 'utf8'));
const names = [...new Set(['amber-0', ...[...reports.lost, ...reports.found].map((row) => row[7]).filter(Boolean)])];
const html = `<!doctype html><meta charset="utf-8"><script type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/addons/"}}</script><script type="module" src="/scene.mjs"></script>`;
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
    const path = req.url === '/scene.mjs' ? 'scripts/render-scene.mjs'
      : /^\/three\/three\.[\w.]+\.js$/.test(req.url) ? join('node_modules/three/build', req.url.slice(7))
      : /^\/addons\/[\w/]+\.js$/.test(req.url) ? join('node_modules/three/examples/jsm', req.url.slice(8)) : null;
    if (!path) return res.writeHead(404).end();
    const source = await readFile(path);
    res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const defaultChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const executablePath = process.env.CHROME_PATH || (existsSync(defaultChrome) ? defaultChrome : undefined);
let browser;
try {
  browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  page.on('pageerror', console.error);
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() => Boolean(window.renderPhoto));
  await Promise.all([mkdir('demo/assets', { recursive: true }), mkdir('public', { recursive: true })]);
  const hero = await page.evaluate((specs) => window.renderHero(specs), objects);
  await sharp(Buffer.from(hero, 'base64')).trim({ background: '#00000000', threshold: 3 }).webp({ quality: 91 }).toFile('public/campus-kit.webp');
  for (const name of names) {
    const [id, view] = name.split('-');
    const data = await page.evaluate(([spec, variant]) => window.renderPhoto(spec, variant), [objects[id], Number(view)]);
    await sharp(Buffer.from(data, 'base64')).webp({ quality: 87 }).toFile(`demo/assets/${name}.webp`);
  }
  console.log(`Rendered ${names.length} demo photos and the dashboard illustration.`);
} finally {
  await browser?.close();
  server.close();
}
