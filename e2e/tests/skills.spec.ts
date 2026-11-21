import { expect, test } from '@playwright/test';

import { SKILLS_STATE } from '../playwright.config';

test.use({ storageState: SKILLS_STATE });

test('hands a skill picked on the home page to the Agent canvas, which plans it, asks first, then redraws wrong text by itself', async ({
  page,
}) => {
  await page.goto('/');
  // Every skill is in the composer's own library; the chips under it show only what fits.
  await page.getByRole('button', { name: '技能库' }).click();
  await page.getByRole('menuitem', { name: /^信息图/ }).click();
  await expect(
    page.getByRole('group', { name: '技能：信息图' }).getByLabel('将生成'),
  ).toContainText('竖版');
  const editor = page.getByRole('textbox', { name: '首页创作提示词' });
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type('端到端错字流程，下载应用、填写手机号');
  await page.keyboard.press('Enter');

  // The skill carries on in a new project on the Agent canvas. The server plans a vertical
  // and a horizontal image, each with the title quoted exactly, and nothing is made before
  // the plan is confirmed.
  await expect(page).toHaveURL(/\/agent\?session=/);
  await expect(page.getByText('使用技能「信息图」')).toBeVisible();
  const plan = page.getByRole('region', { name: '待确认的方案' });
  await expect(plan).toContainText('端到端错字流程');
  await plan.getByRole('button', { name: '开始生成' }).click();

  await expect(
    page.getByRole('button', { name: /^画布图片：(?!请只修改).*“端到端错字流程”/ }),
  ).toHaveCount(2, { timeout: 30_000 });

  // The mock vision model misreads text containing 错字, so each image is redrawn once, and
  // the conversation says so under the request.
  await expect(page.getByRole('button', { name: /^画布图片：请只修改图中的文字/ })).toHaveCount(2, {
    timeout: 60_000,
  });
  await expect(page.getByText(/的文字有误，正在自动重画。/)).toHaveCount(2);
});
