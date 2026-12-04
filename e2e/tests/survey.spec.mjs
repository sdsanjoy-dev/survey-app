import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = (name) => path.join(here, '..', 'screenshots', name);
const template = path.join(here, '..', '..', 'examples', 'import-template.csv');
const serverLog = path.join(here, '..', '.logs', 'server.log');
const backupFile = path.join(here, '..', '.logs', 'backup.json');

const OWNER = { email: 'owner@example.com', password: 'password123', newPassword: 'ResetPassword1' };
const CONSENT = 'Your answers are anonymous and will be used to improve our service. We delete them after the retention period.';
const TITLE = 'E2E Customer Feedback';

// One owner tab stays in the builder for the whole run, so the builder's saved-survey state is kept.
let browser;
let ownerCtx;
let owner;
let reportPage;
let surveyLink;
let surveyId;

// The innermost element on the public form that contains a question's text.
// The respondent form wraps each question's label and inputs in one div; select that container.
const block = (page, text) =>
  page.locator(`xpath=//div[./div[contains(., "${text}")]]`).last();

// In the builder, question text lives in an input's value, so match by value.
const builderBlock = (page, text) =>
  page.locator('fieldset', { has: page.locator(`input[value="${text}"]`) });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser: b }) => {
  browser = b;
  ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  owner = await ownerCtx.newPage();
});

test.afterAll(async () => {
  await ownerCtx?.close();
});

test('1. the first owner account is created from the login screen', async () => {
  await owner.goto('/');
  await expect(owner.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  // Before any account exists, registration is open, so the link is shown.
  await owner.getByRole('button', { name: 'Create account' }).click();
  await owner.getByPlaceholder('Email').fill(OWNER.email);
  await owner.getByPlaceholder(/Password/).fill(OWNER.password);
  await owner.screenshot({ path: shots('01-register.png'), fullPage: true });
  await owner.locator('form button[type=submit]').click();
  await expect(owner.getByRole('heading', { name: 'Survey builder' })).toBeVisible();
  await expect(owner.getByText(OWNER.email)).toBeVisible();
});

test('2. a survey is imported from a template, configured, and published', async () => {
  await owner.setInputFiles('input[accept*=".csv"]', template);
  await expect(owner.getByText(/Imported 6 questions/)).toBeVisible();
  await expect(owner.locator('input[value="How satisfied are you with the service?"]')).toBeVisible();

  await owner.getByLabel('Survey title').fill(TITLE);
  await owner.getByPlaceholder(/Example: Your answers/).fill(CONSENT);
  await builderBlock(owner, 'Which team did you contact?').getByLabel('Use as report filter').check();
  await owner.screenshot({ path: shots('02-builder-imported.png'), fullPage: true });

  await owner.getByRole('button', { name: 'Publish', exact: true }).click();
  const status = owner.getByText(/Published\. Share this link/);
  await expect(status).toBeVisible();
  const text = await status.textContent();
  surveyLink = text.match(/https?:\/\/[^\s]+\/surveys\/[0-9a-f-]+\/respond/)[0].replace(/^https?:\/\/[^/]+/, '');
  surveyId = surveyLink.match(/surveys\/([0-9a-f-]+)\//)[1];
  expect(surveyId).toMatch(/^[0-9a-f-]{36}$/);
  await owner.screenshot({ path: shots('03-published.png'), fullPage: true });
});

test('3. respondents answer anonymously; consent and the human check behave correctly', async () => {
  // Desktop respondent: a logged-out browser context, like a real visitor.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(surveyLink);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(page.getByText(CONSENT)).toBeVisible();
  await page.screenshot({ path: shots('04-respondent-desktop.png'), fullPage: true });

  // Submitting without consent is refused.
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('Please confirm the consent statement before submitting.')).toBeVisible();
  await page.screenshot({ path: shots('05-consent-required.png'), fullPage: true });

  // The server ignores submissions sent too quickly after the page loads, so wait before answering.
  await page.waitForTimeout(3500);
  await block(page, 'How satisfied are you').getByRole('radio', { name: '4', exact: true }).check();
  await block(page, 'Which channels did you use?').getByLabel('Website').check();
  await block(page, 'Which channels did you use?').getByLabel('Email').check();
  await block(page, 'How likely are you to recommend us?').getByRole('radio', { name: '9', exact: true }).check();
  await block(page, 'Which team did you contact?').getByLabel('Support').check();
  await block(page, 'How many times did you contact us').getByRole('spinbutton').fill('3');
  await block(page, 'Any other comments?').getByRole('textbox').fill('Staff were quick and friendly.');
  await page.getByRole('checkbox', { name: /anonymous/ }).check();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('Thank you. Your response has been recorded.')).toBeVisible();
  await page.screenshot({ path: shots('06-thank-you.png') });
  await ctx.close();

  // Second respondent on a phone-sized screen.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phone = await mobile.newPage();
  await phone.goto(surveyLink);
  await expect(phone.getByRole('heading', { name: TITLE })).toBeVisible();
  await phone.screenshot({ path: shots('07a-respondent-mobile-form.png'), fullPage: true });
  await phone.waitForTimeout(3500);
  await block(phone, 'How satisfied are you').getByRole('radio', { name: '2', exact: true }).check();
  await block(phone, 'Which channels did you use?').getByLabel('Phone').check();
  await block(phone, 'How likely are you to recommend us?').getByRole('radio', { name: '5', exact: true }).check();
  await block(phone, 'Which team did you contact?').getByLabel('Billing').check();
  await block(phone, 'How many times did you contact us').getByRole('spinbutton').fill('1');
  await phone.getByRole('checkbox', { name: /anonymous/ }).check();
  await phone.getByRole('button', { name: 'Submit' }).click();
  await expect(phone.getByText('Thank you. Your response has been recorded.')).toBeVisible();
  await phone.screenshot({ path: shots('07-respondent-mobile.png'), fullPage: true });
  await mobile.close();
});

test('4. the owner reads the report and filters it by an attribute', async () => {
  reportPage = await ownerCtx.newPage();
  await reportPage.setViewportSize({ width: 1280, height: 900 });
  await reportPage.goto(`/surveys/${surveyId}/report`);
  await expect(reportPage.getByText(/2 responses/)).toBeVisible();
  await expect(reportPage.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(reportPage.getByText('Mean', { exact: false }).first()).toBeVisible();
  await reportPage.screenshot({ path: shots('08-report.png'), fullPage: true });

  await reportPage.locator('select', { has: reportPage.locator('option', { hasText: 'Everyone' }) }).selectOption('Billing');
  await expect(reportPage.getByText(/1 responses/)).toBeVisible();
  await reportPage.screenshot({ path: shots('09-report-filtered.png'), fullPage: true });
  await reportPage.locator('select', { has: reportPage.locator('option', { hasText: 'Everyone' }) }).selectOption('');
  await expect(reportPage.getByText(/2 responses/)).toBeVisible();
  await reportPage.close();
});

test('5. the builder downloads a backup with responses, then deletes the survey after typed confirmation', async () => {
  // Back in the builder tab, which still holds the saved survey.
  const [download] = await Promise.all([
    owner.waitForEvent('download'),
    owner.getByRole('button', { name: 'Download backup' }).click(),
  ]);
  await download.saveAs(backupFile);
  const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  expect(backup.format).toBe('survey-app-backup');
  expect(backup.responses).toHaveLength(2);
  expect(backup.survey.title).toBe(TITLE);

  await owner.getByRole('button', { name: 'Delete survey…' }).click();
  const confirm = owner.getByRole('button', { name: 'Permanently delete' });
  await expect(confirm).toBeDisabled();
  await owner.getByRole('textbox').last().fill('not the title');
  await expect(confirm).toBeDisabled();
  await owner.screenshot({ path: shots('10-delete-blocked.png'), fullPage: true });

  await owner.getByRole('textbox').last().fill(TITLE);
  await expect(confirm).toBeEnabled();
  await owner.screenshot({ path: shots('11-delete-ready.png'), fullPage: true });
  await confirm.click();
  await expect(owner.getByText('Survey and all its responses were deleted.')).toBeVisible();

  // The public link no longer works.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(surveyLink);
  await expect(page.getByText('This survey is not available.')).toBeVisible();
  await page.screenshot({ path: shots('12-survey-unavailable.png') });
  await ctx.close();
});

test('6. the backup restores as a new draft with its responses intact', async () => {
  await owner.setInputFiles('input[accept=".json"]', backupFile);
  await expect(owner.getByText(/Restored as a new draft with 2 responses/)).toBeVisible();
  await owner.screenshot({ path: shots('13-restored.png'), fullPage: true });

  await owner.getByRole('link', { name: /View report/ }).click();
  await expect(owner.getByText(/2 responses/)).toBeVisible();
  await owner.screenshot({ path: shots('14-restored-report.png'), fullPage: true });
});

test('7. a forgotten password is reset through the emailed link', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByPlaceholder('Email').fill(OWNER.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/If an account exists for that email/)).toBeVisible();
  await page.screenshot({ path: shots('15-forgot-sent.png'), fullPage: true });

  // In development mode the server writes the link to its log instead of sending email.
  const log = fs.readFileSync(serverLog, 'utf8');
  const link = log.match(/Password reset link for owner@example\.com: (\S+)/)?.[1];
  expect(link).toBeTruthy();

  await page.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await page.getByPlaceholder('New password (8+ characters)').fill(OWNER.newPassword);
  await page.getByPlaceholder('Confirm new password').fill(OWNER.newPassword);
  await page.screenshot({ path: shots('16-reset-form.png'), fullPage: true });
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByText('Your password has been reset.')).toBeVisible();

  await page.goto('/');
  await page.getByPlaceholder('Email').fill(OWNER.email);
  await page.getByPlaceholder(/Password/).fill(OWNER.newPassword);
  await page.locator('form button[type=submit]').click();
  await expect(page.getByRole('heading', { name: 'Survey builder' })).toBeVisible();
  await ctx.close();
});

test('8. registration is closed once the owner exists', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const config = page.waitForResponse((r) => r.url().endsWith('/api/config'));
  await page.goto('/');
  await config;
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create account' })).toHaveCount(0);
  await page.screenshot({ path: shots('17-registration-closed.png'), fullPage: true });
  await ctx.close();
});

test('9. the light/dark switch changes the theme, persists across reloads, and works on public pages', async () => {
  // Owner area: the password reset in step 7 signed out every session, so log in again with the new password.
  await owner.goto('/');
  await owner.getByPlaceholder('Email').fill(OWNER.email);
  await owner.getByPlaceholder(/Password/).fill(OWNER.newPassword);
  await owner.locator('form button[type=submit]').click();
  await expect(owner.getByRole('heading', { name: 'Survey builder' })).toBeVisible();
  await owner.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(owner.locator('html')).toHaveAttribute('data-theme', 'dark');
  await owner.reload();
  await expect(owner.getByRole('heading', { name: 'Survey builder' })).toBeVisible();
  await expect(owner.locator('html')).toHaveAttribute('data-theme', 'dark');
  await owner.screenshot({ path: shots('18-builder-dark.png') });
  await owner.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(owner.locator('html')).toHaveAttribute('data-theme', 'light');

  // Earlier steps deleted the survey, so publish a fresh one from the template to get a live link.
  await owner.setInputFiles('input[accept*=".csv"]', template);
  await expect(owner.getByText(/Imported 6 questions/)).toBeVisible();
  await owner.getByLabel('Survey title').fill('Theme check survey');
  await owner.getByRole('button', { name: 'Publish', exact: true }).click();
  const themeStatus = await owner.getByText(/Published\. Share this link/).textContent();
  const themeLink = themeStatus.match(/\/surveys\/[0-9a-f-]+\/respond/)[0];

  // Public survey page: the floating switch works without a header.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(themeLink);
  await expect(page.getByRole('heading', { name: 'Theme check survey' })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: shots('19-respondent-dark.png'), fullPage: true });
  await ctx.close();

  // Phone: the 0 to 10 scale stays on one row.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p2 = await phone.newPage();
  await p2.goto(themeLink);
  await expect(p2.getByRole('heading', { name: 'Theme check survey' })).toBeVisible();
  const scale = p2.locator('.choices--scale').filter({ has: p2.getByRole('radio', { name: '10', exact: true }) });
  const tops = await scale.locator('.choice--scale').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await p2.screenshot({ path: shots('20-respondent-phone-scale.png'), fullPage: true });
  await phone.close();
});
