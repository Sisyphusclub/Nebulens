import { expect, test } from '@playwright/test';

import { batches, expectLatestImage, openNewSession, submitPrompt } from './support';

test('checks quoted text after generation, fixes it, and shows the work to everyone', async ({
  page,
}) => {
  const prompt = '端到端：海报标题写“错字检查”';
  await openNewSession(page);
  await submitPrompt(page, prompt);
  await expectLatestImage(page);

  // The mock vision model reports “错字” as “措字”; analysis runs in the background.
  const notice = batches(page).last().getByRole('status').filter({ hasText: '疑似错字' });
  await expect(notice).toContainText('“错字检查”被写成了“措字检查”', { timeout: 30_000 });

  await notice.getByRole('button', { name: '修正文字' }).click();
  await expect(batches(page)).toHaveCount(2);
  await expectLatestImage(page);

  // The work is in its maker's assets, filed under its usage and visible to everyone.
  await page.goto('/history');
  await page.getByRole('button', { name: '用途筛选' }).click();
  await page.getByRole('menuitemradio', { name: '海报' }).click();
  await page
    .getByRole('button', { name: `查看图片：${prompt}` })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: '图片详情' });
  await expect(dialog).toContainText('模拟分析：一张测试海报');
  await expect(dialog).toContainText('所有人可见');
  await page.keyboard.press('Escape');

  // Describing a similar need on the homepage recommends that work, behind the AI strip's chip.
  await page.goto('/');
  await page.getByRole('textbox', { name: '首页创作提示词' }).click();
  await page.keyboard.type('海报标题写错字检查');
  await page.getByRole('button', { name: /^有 \d+ 个相似作品$/ }).click();
  const recommendations = page.getByRole('region', { name: '大家做过的相似作品' });
  await expect(recommendations).toContainText('同为海报');
  await recommendations.getByRole('button', { name: '用这个提示词' }).first().click();
  await expect(page.getByRole('textbox', { name: '首页创作提示词' })).toContainText('错字检查');
});
