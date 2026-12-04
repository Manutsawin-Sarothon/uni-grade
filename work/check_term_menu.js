const { chromium } = require('playwright-core');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--allow-file-access-from-files'] });
  const errors = [];
  for (const [name, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('pageerror', error => errors.push(`${name}: ${error.message}`));
    await page.goto('file:///' + path.resolve(__dirname, '../uni-grade/index.html').replace(/\\/g, '/'));
    if (await page.locator('#btn-onboard-skip').isVisible()) await page.locator('#btn-onboard-skip').click();
    await page.locator('#btn-login-guest').click();
    await page.evaluate(() => {
      localStorage.setItem('guest_mode', 'true');
      localStorage.setItem('onboarding_done_v2', 'true');
      localStorage.setItem('st_data', JSON.stringify({ currentTermId: 1, gpaTarget: 3.5, terms: [
        { id: 1, name: 'ภาคต้น 2569', subjects: [{ id: 10, name: 'แคลคูลัส', credits: 3, quickMode: true, quickGrade: 'B+', categories: [] }] },
        { id: 2, name: 'ภาคปลาย 2569', subjects: [] },
        { id: 3, name: 'ภาคฤดูร้อน 2569', subjects: [] }
      ] }));
    });
    await page.reload();
    await page.locator('#btn-login-guest').click();
    const selector = page.locator('#term-select');
    console.log(name, 'native selector', await selector.evaluate(el => ({
      tag: el.tagName,
      options: [...el.options].map(option => ({ value: option.value, label: option.textContent })),
      bounds: el.getBoundingClientRect().toJSON()
    })));
    await selector.selectOption('2');
    console.log(name, 'selected', await selector.inputValue(), 'description', await page.locator('#page-description').innerText(), 'overflow', await page.evaluate(() => document.documentElement.scrollWidth - innerWidth));
    await page.screenshot({ path: path.resolve(__dirname, `term-select-${name}.png`), fullPage: false });
    await page.close();
  }
  console.log('errors', errors);
  await browser.close();
})();
