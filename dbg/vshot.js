// Captures a first-person view with the axe viewmodel equipped.
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 540 });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.inventory', { timeout: 30000 });
  // Let the equip animation finish and a few frames render.
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: OUT + '\\vm_firstperson.png' });
  console.log('saved vm_firstperson.png');
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });