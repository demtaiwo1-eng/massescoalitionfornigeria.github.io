const assert = require('node:assert/strict');
const { Builder, Browser, By } = require('selenium-webdriver');
const chrome = require('selenium-webdriver/chrome');

const targetUrl = process.env.EXTERNAL_TEST_URL || 'https://massescoalitionfornigeria.com/';

async function main() {
  const parsed = new URL(targetUrl);
  assert.ok(['http:', 'https:'].includes(parsed.protocol), 'EXTERNAL_TEST_URL must be HTTP(S)');
  assert.equal(parsed.protocol, 'https:', 'The official MCN site must be served over HTTPS');

  const options = new chrome.Options()
    .addArguments('--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,1100');
  if (process.env.CHROME_BINARY) options.setChromeBinaryPath(process.env.CHROME_BINARY);

  let driver;
  try {
    const builder = new Builder().forBrowser(Browser.CHROME).setChromeOptions(options);
    if (process.env.CHROMEDRIVER_PATH) builder.setChromeService(new chrome.ServiceBuilder(process.env.CHROMEDRIVER_PATH));
    driver = await builder.build();
    await driver.manage().setTimeouts({ pageLoad: 60000, script: 30000, implicit: 0 });

    const base = new URL(targetUrl);
    const page = path => new URL(path.replace(/^\//, ''), base).href;
    const report = {};

    await driver.get(targetUrl);
    report.finalUrl = await driver.getCurrentUrl();
    assert.equal(new URL(report.finalUrl).protocol, 'https:', 'The canonical MCN domain must not downgrade HTTPS to HTTP');
    report.homeTitle = await driver.getTitle();
    report.homeHeading = await driver.findElement(By.css('h1')).getText();
    assert.ok(report.homeTitle.includes('Masses Coalition of Nigeria'), 'Homepage title must identify MCN');
    assert.match(report.homeHeading, /Explore\s+News/i, 'Homepage must render the Explore News heading');

    report.stylesheetUrls = await driver.findElements(By.css('link[rel="stylesheet"]')).then(async links =>
      Promise.all(links.map(link => link.getAttribute('href'))));
    assert.ok(report.stylesheetUrls.length > 0, 'The homepage must include compiled CSS stylesheets');
    assert.ok(report.stylesheetUrls.every(url => new URL(url).origin === base.origin), 'Stylesheets must load from the official site origin');
    assert.ok(report.stylesheetUrls.every(url => new URL(url).pathname.startsWith('/_next/static/')), 'Stylesheets must use root-relative Next.js asset paths');

    report.visualStyleCheck = await driver.executeScript(() => ({
      headerDisplay: getComputedStyle(document.querySelector('.header')).display,
      newsGridDisplay: getComputedStyle(document.querySelector('.explore-news-grid')).display,
      leadGridDisplay: getComputedStyle(document.querySelector('.mcn-frontpage-lead-grid')).display,
      bodyFont: getComputedStyle(document.body).fontFamily
    }));
    assert.equal(report.visualStyleCheck.headerDisplay, 'flex', 'Header layout CSS must be active');
    assert.equal(report.visualStyleCheck.newsGridDisplay, 'grid', 'News card grid CSS must be active');
    assert.equal(report.visualStyleCheck.leadGridDisplay, 'grid', 'Lead story layout CSS must be active');

    report.homepageNewsCardCount = await driver.findElements(By.css('.explore-news-card')).then(x => x.length);
    assert.ok(report.homepageNewsCardCount >= 35, 'Homepage must show the collected news cards');
    assert.equal(await driver.findElement(By.css('.home-source-disclaimer')).isDisplayed(), true, 'Homepage must explain external-source verification status');
    report.homepageLocalStoryLinks = await driver.findElements(By.css('.explore-news-card a[href*="/news/"]')).then(x => x.length);
    assert.ok(report.homepageLocalStoryLinks >= 35, 'Homepage cards must open MCN-hosted story pages');
    report.advertisementCards = await driver.findElements(By.css('.mcn-advert-card')).then(x => x.length);

    report.homepageImages = await driver.executeAsyncScript(async function(done) {
      const images = Array.from(document.querySelectorAll('.explore-news-card img'));
      for (const img of images) {
        img.scrollIntoView({ block: 'center' });
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      await Promise.all(images.map(img => img.complete ? Promise.resolve() : new Promise(resolve => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 10000);
      })));
      done({
        count: images.length,
        loaded: images.filter(img => img.complete && img.naturalWidth > 0).length,
        broken: images.filter(img => img.complete && img.naturalWidth === 0).map(img => img.currentSrc || img.src)
      });
    });
    assert.ok(report.homepageImages.count >= 30, 'Homepage news cards must include story images');
    assert.ok(report.homepageImages.loaded >= 25, 'Most homepage story images must load in Chromium');

    const internalLinks = await driver.executeScript("return Array.from(document.querySelectorAll('a[href]')).map(a=>a.href).filter(h=>new URL(h).origin===location.origin)");
    report.checkedInternalLinks = internalLinks.length;
    report.invalidProjectPrefixLinks = internalLinks.filter(h => new URL(h).pathname.startsWith('/massescoalitionfornigeria.github.io/'));
    assert.deepEqual(report.invalidProjectPrefixLinks, [], 'Internal links must resolve from the custom-domain root');

    await driver.get(page('/source-desk/'));
    report.exploreNewsHeading = await driver.findElement(By.css('h1')).getText();
    report.exploreNewsStoryCount = await driver.findElements(By.css('.source-brief-card')).then(x => x.length);
    assert.match(report.exploreNewsHeading, /Explore\s+News/i);
    assert.ok(report.exploreNewsStoryCount >= 35, 'Explore News must render all 35 collected reports');
    report.exploreNewsLocalLinks = await driver.findElements(By.css('.source-brief-card a[href*="/news/"]')).then(x => x.length);
    assert.ok(report.exploreNewsLocalLinks >= 35, 'Explore News cards must link to MCN-hosted stories');
    const firstStoryUrl = await driver.findElement(By.css('.source-brief-card a[href*="/news/"]')).getAttribute('href');
    assert.equal(new URL(firstStoryUrl).origin, base.origin, 'Story click must remain on the MCN domain');
    await driver.get(firstStoryUrl);
    report.storyHeading = await driver.findElement(By.css('.mcn-article-main h1')).getText();
    assert.ok(report.storyHeading.length > 10, 'MCN story page must show the selected headline');
    assert.equal(await driver.findElement(By.css('.mcn-article-back a')).isDisplayed(), true, 'Story page must have a back-to-news link');
    assert.ok(await driver.findElements(By.css('.mcn-article-aside article')).then(x => x.length) > 0, 'Story page must offer more news');
    assert.ok(await driver.findElements(By.css('.mcn-article-pagination a')).then(x => x.length) > 0, 'Story page must provide continuous previous/next navigation');
    await driver.get(page('/source-desk/'));

    report.exploreNewsImages = await driver.executeAsyncScript(async function(done) {
      const images = Array.from(document.querySelectorAll('.source-brief-card img'));
      for (const img of images) {
        img.scrollIntoView({ block: 'center' });
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      await Promise.all(images.map(img => img.complete ? Promise.resolve() : new Promise(resolve => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 10000);
      })));
      done({
        count: images.length,
        loaded: images.filter(img => img.complete && img.naturalWidth > 0).length,
        broken: images.filter(img => img.complete && img.naturalWidth === 0).map(img => img.currentSrc || img.src)
      });
    });
    assert.ok(report.exploreNewsImages.loaded >= 25, 'Most Explore News images must load');

    await driver.get(page('/contact/'));
    report.contactFormVisible = await driver.findElement(By.css('form.contact-form')).isDisplayed();
    assert.equal(report.contactFormVisible, true, 'Contact form must render');

    await driver.get(page('/newsroom/sign-in/'));
    assert.match(await driver.findElement(By.css('h1')).getText(), /Newsroom access/i);
    await driver.findElement(By.xpath("//button[contains(., 'Register for a newsroom role')]")).click();
    report.registrationHeading = await driver.findElement(By.css('h1')).getText();
    assert.match(report.registrationHeading, /Create newsroom account/i);
    const roleOptions = await driver.findElements(By.css('select option')).then(async options => Promise.all(options.map(x => x.getText())));
    report.registrationRoles = roleOptions;
    assert.deepEqual(roleOptions, ['Reporter', 'Contributor', 'News Editor', 'Managing Editor']);
    report.minimumPasswordLength = Number(await driver.findElement(By.css('input[type="password"]')).getAttribute('minlength'));
    assert.ok(report.minimumPasswordLength >= 14, 'Registration password must require at least 14 characters');
    report.administratorRoleNotPublic = !roleOptions.some(x => /administrator|publisher/i.test(x));

    console.log(JSON.stringify({ status: 'passed', targetUrl, ...report }, null, 2));
  } finally {
    if (driver) await driver.quit();
  }
}

main().catch(error => {
  console.error('Selenium external URL smoke test failed:', error);
  process.exitCode = 1;
});
