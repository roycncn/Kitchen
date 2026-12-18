import { test, expect } from '@playwright/test';
test('同一对话驱动代码和流程，追问保留版本', async ({ page }) => {
  const dish = {
    kind: 'dish',
    version: 1,
    id: 'check',
    title: '摘要',
    nodes: [
      {
        id: 'brief',
        title: '摘要',
        kind: 'llm',
        inputs: { prompt: { kind: 'literal', value: '写一段话' } },
        capability: 'analyze',
        dependsOn: [],
        retry: 0,
        timeoutMs: 100000,
      },
    ],
    bindings: { connections: {}, values: {} },
    explanation: '生成文字',
  };
  const requests: any[] = [];
  const messages: unknown[] = [];
  await page.route('**/api/dialog/chat', (route) => {
    const data = route.request().postDataJSON();
    requests.push(data);
    messages.push(
      {
        role: 'user',
        text: data.text,
        calls: [{ status: 200, model: 'test', durationMs: 16, inputTokens: 2, outputTokens: 3 }],
      },
      { role: 'assistant', text: '收到' },
    );
    return route.fulfill({ status: 202, json: { workflowId: 'check' } });
  });
  await page.route('**/api/dialog/workflow/check', (route) =>
    route.fulfill({ json: { workflowId: 'check', messages, dish, plan: { title: '摘要' } } }),
  );
  await page.goto('/');
  const chat = page.getByLabel('对话', { exact: true });
  await chat.fill('写一段话');
  await chat.press('Enter');
  await expect(page.locator('.fk-node')).toHaveCount(1);
  await expect(page.locator('.code')).toContainText('literal("写一段话")');
  await expect(page).toHaveURL(/flow=check/);
  await page.reload();
  await expect(page.locator('article.assistant')).toHaveCount(1);
  await chat.fill('解释一下');
  await chat.press('Enter');
  await expect(page.locator('article.assistant')).toHaveCount(2);
  expect(requests[1]).toEqual({ workflowId: 'check', offset: 2, text: '解释一下' });
  await expect(page.locator('.fk-node')).toHaveCount(1);
  await expect(page.locator('.trace')).toContainText('校验通过');
  await page.getByText('LLM 通信', { exact: true }).click();
  await expect(page.locator('.logs')).toContainText('HTTP 200');
  await expect(page.locator('.logs')).toContainText('解释一下');
  await page.getByText('新对话', { exact: true }).click();
  await expect(page).toHaveURL('http://127.0.0.1:5180/');
  await expect(page.locator('article')).toHaveCount(0);
  await expect(page.locator('.fk-node')).toHaveCount(0);
  await page.getByText('历史', { exact: true }).click();
  await page.locator('.recent a').first().click();
  await expect(page.locator('article')).toHaveCount(4);
});
test('拒绝未注册能力', async ({ request }) => {
  const response = await request.post('/api/dialog/run', {
    data: {
      dish: {
        kind: 'dish',
        schemaVersion: 1,
        id: 'check',
        title: 'check',
        version: 1,
        compiledAt: new Date().toISOString(),
        compiledWith: { provider: 'test', mode: 'llm' },
        explanation: 'test',
        recipe: {
          kind: 'recipe',
          id: 'check',
          version: 1,
          title: 'check',
          method: 'test',
          parameters: [],
          slots: [],
        },
        bindings: { values: {}, connections: {} },
        nodes: [
          {
            id: 'test',
            kind: 'transform',
            title: 'test',
            capability: 'missing',
            dependsOn: [],
            inputs: {},
          },
        ],
      },
    },
  });
  expect(response.status()).toBe(400);
  expect((await response.json()).error).toContain('Unknown capability');
});

test('连续拖动画布后立即松手或取消，画布和对话仍可用', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/dialog/workflow/drag', (route) =>
    route.fulfill({
      json: {
        workflowId: 'drag',
        messages: [{ role: 'user', text: '保留对话' }],
        dish: {
          id: 'drag',
          version: 1,
          title: '拖动测试',
          bindings: { connections: {} },
          nodes: [
            {
              id: 'start',
              kind: 'transform',
              title: '入口',
              capability: 'code',
              dependsOn: [],
              inputs: {},
              timeoutMs: 1000,
              retry: 0,
            },
          ],
        },
      },
    }),
  );
  await page.goto('/?flow=drag');
  const surface = page.locator('.fk-surface');
  await expect(page.locator('.fk-node')).toBeVisible();
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    const rect = (await surface.boundingBox())!;
    await page.mouse.move(rect.x + 12, rect.y + 12);
    await page.mouse.down();
    await surface.evaluate((el, type) => {
      // Dispatch the end event before React flushes the pending move updates.
      for (let i = 0; i < 30; i++)
        el.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerId: 1,
            clientX: 40 + i,
            clientY: 70 + i,
            buttons: 1,
            bubbles: true,
          }),
        );
      el.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true }));
    }, type);
    await page.mouse.up();
    await page.getByLabel('放大画板').click();
    await page.getByText('适应画板', { exact: true }).click();
    await expect(page.locator('.fk-node')).toBeVisible();
  }
  await page.locator('.fk-node').click();
  await expect(page.locator('.fk-inspector')).toBeVisible();
  await expect(page.getByText('保留对话', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
