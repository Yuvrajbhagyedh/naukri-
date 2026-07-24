/**
 * Naukri profile refresher.
 *
 * Logs in, re-saves the same first/last name, and re-uploads the same resume file.
 * Naukri bumps a profile's "last updated" timestamp on both actions, which is what
 * pushes it back up in recruiter search results — the same trick as manually
 * clicking "Save" on your profile every day, just automated.
 *
 * Naukri's exact DOM (edit icons, modal field names) isn't verifiable without an
 * authenticated session, so every step here is written defensively (regex/text based,
 * multiple fallback selectors) and takes a screenshot at each stage. Check the
 * screenshots/ folder (uploaded as a workflow artifact in CI) after the first run
 * to confirm each step actually did what it says.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SCREENSHOT_DIR = path.join(__dirname, 'screenshots');
const RESUME_PATH = path.join(__dirname, 'resume.pdf');

const EMAIL = process.env.NAUKRI_EMAIL;
const PASSWORD = process.env.NAUKRI_PASSWORD;
const FIRST_NAME = process.env.NAUKRI_FIRST_NAME || 'Yuvraj';
const LAST_NAME = process.env.NAUKRI_LAST_NAME || 'K';
const HEADLESS = process.env.HEADLESS !== 'false';

function log(msg) {
  console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

async function shot(page, name) {
  try {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const file = path.join(SCREENSHOT_DIR, `${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    log(`  Screenshot saved: ${file}`);
  } catch (e) {
    log(`  Couldn't save screenshot "${name}": ${e.message}`);
  }
}

async function login(page, email, password) {
  log('Navigating to Naukri login...');
  // Land on the homepage first rather than deep-linking straight to the login page —
  // a direct hit on a sensitive endpoint with no referrer looks more bot-like to Akamai.
  await page.goto('https://www.naukri.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.goto('https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  try {
    await page.click('[class*="close-btn"], [class*="closeModal"], .modal-close', { timeout: 2000 });
  } catch {}

  log('Filling credentials...');
  await page.fill('#usernameField', email);
  await page.fill('#passwordField', password);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3000);

  await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  log('Logged in. Current URL: ' + page.url());

  if (page.url().includes('/nlogin/login')) {
    throw new Error('Still on login page after submit — credentials likely rejected or a CAPTCHA/OTP appeared.');
  }
}

async function refreshResume(page) {
  log('Re-uploading resume...');
  const fileInput = page.locator('input[type="file"]').first();
  if ((await fileInput.count()) === 0) {
    throw new Error('No file input found on profile page for resume upload.');
  }
  await fileInput.setInputFiles(RESUME_PATH);
  await page.waitForTimeout(6000);
  await shot(page, 'after-resume-upload');
  log('Resume re-upload triggered.');
}

async function refreshName(page, firstName, lastName) {
  log('Refreshing profile name...');

  // The profile page has many pencil/edit icons (Education, Languages, Projects, etc.),
  // so a plain "first edit icon on the page" match is unreliable. Instead: find the element
  // whose own text is exactly the full name, then pick whichever "edit"-ish icon sits
  // closest to it (same row, just to the right) — mirrors the geometric-proximity pattern
  // already used successfully in apply.js for finding Apply buttons.
  const fullName = `${firstName} ${lastName}`.trim();
  const found = await page.evaluate((fullName) => {
    const all = Array.from(document.querySelectorAll('body *'));
    const matches = [];
    for (const el of all) {
      const directText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent.trim())
        .join('');
      if (directText !== fullName) continue;
      const r0 = el.getBoundingClientRect();
      const visible = el.offsetParent !== null
        && r0.width > 0 && r0.height > 0
        && r0.left >= 0 && r0.top >= 0
        && r0.left <= window.innerWidth && r0.top <= window.innerHeight;
      matches.push({ el, visible, rect: { top: Math.round(r0.top), left: Math.round(r0.left), w: Math.round(r0.width), h: Math.round(r0.height) } });
    }
    // Pages often render hidden/duplicate copies of the same text — either fully hidden
    // (offsetParent null) or "visually hidden" a11y-only text positioned off-screen, which
    // still has a non-null offsetParent. Take the first one that's actually on-screen.
    const nameMatch = matches.find((m) => m.visible);
    if (!nameMatch) {
      return { ok: false, reason: 'name-text-not-found', allMatches: matches.map((m) => ({ visible: m.visible, rect: m.rect })) };
    }
    const nameEl = nameMatch.el;
    const nameRect = nameEl.getBoundingClientRect();

    // Don't guess by tag/class (icon markup varies wildly — <img>, <svg>, <i>, custom
    // classes like "ic-pencil"). Instead scan for the smallest icon-sized element
    // (8-60px square-ish) — icons are reliably smaller than any surrounding text/container.
    // The icon may be INSIDE the matched name element (a wide flex/row container whose
    // only text node is the name, with the icon as a sibling child) rather than a
    // neighboring element, so search nameEl's own subtree first, then fall back to
    // nearby elements in the wider document (in case it's a true sibling instead).
    function smallestIconIn(elements) {
      let best = null;
      let bestArea = Infinity;
      for (const el of elements) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.width > 60 || r.height > 60) continue;
        const area = r.width * r.height;
        if (area < bestArea) { bestArea = area; best = el; }
      }
      return best;
    }

    let best = smallestIconIn(nameEl.querySelectorAll('*'));
    if (!best && nameEl.parentElement) {
      best = smallestIconIn(nameEl.parentElement.querySelectorAll('*'));
    }
    const nearby = [];
    if (!best) {
      for (const c of document.querySelectorAll('*')) {
        const r = c.getBoundingClientRect();
        const dy = Math.abs((r.top + r.height / 2) - (nameRect.top + nameRect.height / 2));
        const dx = r.left - nameRect.right;
        if (dy > 40 || dx < -10 || dx > 150) continue;
        nearby.push({ el: c, r });
      }
      best = smallestIconIn(nearby.map(({ el }) => el));
    }
    if (!best) {
      const dump = nearby.slice(0, 25).map(({ el, r }) => ({
        tag: el.tagName, cls: String(el.className).slice(0, 40),
        top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height),
      }));
      return {
        ok: false, reason: 'edit-icon-not-found',
        nameRect: { top: Math.round(nameRect.top), left: Math.round(nameRect.left), right: Math.round(nameRect.right), bottom: Math.round(nameRect.bottom) },
        nearbyElements: dump,
      };
    }
    best.setAttribute('data-name-edit-icon', '1');
    return { ok: true };
  }, fullName);

  if (!found.ok) {
    throw new Error(`Could not find the name edit icon (${found.reason}). Looked for full name "${fullName}". nameRect: ${JSON.stringify(found.nameRect)}. allMatches: ${JSON.stringify(found.allMatches || [])}. Nearby elements: ${JSON.stringify(found.nearbyElements || [])}`);
  }

  await page.locator('[data-name-edit-icon="1"]').click();
  await page.waitForTimeout(1500);
  await shot(page, 'name-edit-modal-opened');

  // Look for inputs whose placeholder/aria-label/name mentions "first" or "last" name.
  const firstInput = page.locator(
    'input[placeholder*="First" i], input[name*="first" i], input[aria-label*="First" i]'
  ).first();
  const lastInput = page.locator(
    'input[placeholder*="Last" i], input[name*="last" i], input[aria-label*="Last" i]'
  ).first();

  if ((await firstInput.count()) === 0 || (await lastInput.count()) === 0) {
    // Dump every visible input's identifying attributes so a follow-up fix doesn't need
    // another blind screenshot round-trip.
    const inputsDump = await page.evaluate(() => Array.from(document.querySelectorAll('input'))
      .filter((i) => i.offsetParent !== null)
      .map((i) => ({ type: i.type, name: i.name, placeholder: i.placeholder, ariaLabel: i.getAttribute('aria-label'), value: i.value })));
    log('  Visible inputs on page: ' + JSON.stringify(inputsDump));
    throw new Error('Could not find First/Last name inputs in the edit modal.');
  }

  await firstInput.fill('');
  await firstInput.fill(firstName);
  await lastInput.fill('');
  await lastInput.fill(lastName);
  await shot(page, 'name-refilled');

  const saveBtn = page.locator('button, [role="button"]').filter({ hasText: /^(Save|Update)$/i }).first();
  if ((await saveBtn.count()) === 0) {
    throw new Error('Could not find a Save/Update button in the edit modal.');
  }
  await saveBtn.click();
  await page.waitForTimeout(3000);
  await shot(page, 'after-name-save');
  log('Profile name re-saved.');
}

async function run() {
  if (!EMAIL || !PASSWORD) {
    console.error('Missing NAUKRI_EMAIL / NAUKRI_PASSWORD environment variables.');
    process.exit(1);
  }

  // Drive the real installed Chrome (channel: 'chrome'), not Playwright's bundled Chromium —
  // Naukri's Akamai bot-protection was fingerprinting and blocking the bundled browser outright
  // (an "Access Denied" edge block on the login page, reproduced even from a residential IP,
  // so it wasn't IP reputation — it was the automation fingerprint itself).
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: HEADLESS,
    slowMo: HEADLESS ? 0 : 30,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  const page = await context.newPage();

  let nameOk = false;
  let resumeOk = false;

  try {
    await login(page, EMAIL, PASSWORD);
    await shot(page, 'profile-loaded');

    try {
      await refreshName(page, FIRST_NAME, LAST_NAME);
      nameOk = true;
    } catch (e) {
      log('Name refresh failed: ' + e.message);
      await shot(page, 'name-refresh-error');
    }

    try {
      await refreshResume(page);
      resumeOk = true;
    } catch (e) {
      log('Resume refresh failed: ' + e.message);
      await shot(page, 'resume-refresh-error');
    }
  } catch (err) {
    console.error('Fatal error:', err.message);
    await shot(page, 'fatal-error');
    process.exitCode = 1;
  } finally {
    await browser.close();
  }

  log(`\n=== Done. Name refreshed: ${nameOk} | Resume refreshed: ${resumeOk} ===`);
  if (!nameOk && !resumeOk) process.exitCode = 1;
}

run();
