const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  console.log('launching...');
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  console.log('launched');
  const page = await browser.newPage();
  console.log('newPage');

  try {
    await page.goto('about:blank', { timeout: 15000 });
    console.log('about:blank OK');
  } catch (e) { console.log('about:blank FAIL', e.message); }

  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    console.log('domcontentloaded OK');
  } catch (e) { console.log('domcontentloaded FAIL', e.message); }

  try {
    const ready = await page.evaluate(() => document.readyState);
    console.log('readyState =', ready);
  } catch (e) { console.log('evaluate FAIL', e.message); }

  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });