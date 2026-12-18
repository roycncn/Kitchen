import { test, expect } from '@playwright/test';
test('分支和跨层数据连线绕开节点，检查详情不遮挡画布', async ({ page }) => {
  const dependencies: Record<string, string[]> = {
    us: [],
    hk: [],
    other: [],
    merge: ['us', 'hk', 'other'],
    dedup: ['merge'],
    select: ['dedup'],
    check: ['select'],
    shortage: ['check'],
    sentiment: ['select', 'check'],
    positive: ['sentiment'],
    negative: ['sentiment'],
    actionA: ['positive'],
    actionB: ['negative'],
  };
  const nodes = Object.entries(dependencies).map(([id, dependsOn]) => ({
    id,
    title: id,
    dependsOn,
    inputs: {},
    kind: 'transform',
    capability: 'code',
  }));
  await page.route('**/api/dialog/workflow/layout', (r) =>
    r.fulfill({
      json: {
        workflowId: 'layout',
        dish: { id: 'layout', version: 1, title: '布局', nodes, bindings: { connections: {} } },
        messages: [],
      },
    }),
  );
  await page.goto('/?flow=layout');
  await expect(page.locator('.fk-node')).toHaveCount(nodes.length);
  await expect(page.locator('.fk-edges path[data-from]')).toHaveCount(13);
  await page.locator('[data-node=select]').click();
  await expect(page.locator('.fk-inspector')).toContainText('sentiment');
  await expect(page.locator('.fk-inspector')).toContainText('check');
  for (const expanded of [false, true]) {
    if (expanded) await page.getByText('展开画布').click();
    const failures = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-node]')).map((el) => ({
        id: el.dataset.node,
        x: el.offsetLeft,
        y: el.offsetTop,
        w: el.offsetWidth,
        h: el.offsetHeight,
      }));
      const errors: string[] = [];
      for (const n of nodes)
        for (const other of nodes)
          if (
            other !== n &&
            n.x < other.x + other.w &&
            n.x + n.w > other.x &&
            n.y < other.y + other.h &&
            n.y + n.h > other.y
          )
            errors.push('node ' + n.id);
      for (const path of document.querySelectorAll<SVGPathElement>('path[data-from]')) {
        const length = path.getTotalLength();
        for (let i = 0; i <= length; i += 1) {
          const { x, y } = path.getPointAtLength(i);
          for (const n of nodes)
            if (
              n.id !== path.dataset.from &&
              n.id !== path.dataset.to &&
              x > n.x - 2 &&
              x < n.x + n.w + 2 &&
              y > n.y - 2 &&
              y < n.y + n.h + 2
            )
              errors.push('edge ' + n.id);
        }
      }
      if (
        document.querySelector('.fk-surface')!.getBoundingClientRect().bottom >
        document.querySelector('.fk-inspector')!.getBoundingClientRect().top
      )
        errors.push('inspector');
      return errors;
    });
    expect(failures).toEqual([]);
  }
});
