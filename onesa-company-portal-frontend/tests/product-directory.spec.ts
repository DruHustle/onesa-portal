import {test, expect} from '@playwright/test';
import {industryProducts, productDirectory} from '../src/config/portfolio';

for (const locale of ['en', 'de'] as const) {
  const de = locale === 'de';
  test(`${locale}: the product directory reaches every product on the page`, async ({page}) => {
    await page.goto(`/${locale}/products`);
    const directory = page.getByRole('navigation', {name: de ? 'Alle Produkte' : 'All products'});
    await expect(directory.getByRole('link')).toHaveCount(productDirectory.length);
    for (const product of productDirectory) {
      await expect(directory.getByRole('link', {name: product.name})).toHaveAttribute('href', product.target);
      await expect(page.locator(product.target)).toHaveCount(1);
    }
    for (const product of industryProducts) {
      await expect(page.locator(`#product-${product.id}`).getByRole('link')).toHaveAttribute('href', product.href);
    }
    // Headings and the text before them stay visibly separate on small and large screens.
    for (const width of [390, 1440]) {
      await page.setViewportSize({width, height: 900});
      for (const section of ['careers', 'privacy', 'partnerships', 'accessibility']) {
        await page.goto(`/${locale}/${section}`);
        const tight = await page.locator('main .page-content').evaluate(root => [...root.querySelectorAll('h2, h3')].flatMap(heading => {
          const before = heading.previousElementSibling;
          if (!before || before.classList.contains('eyebrow')) return [];
          const gap = heading.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
          return gap < 16 ? [`${heading.textContent}: ${gap}px`] : [];
        }));
        expect(tight, `${section} at ${width}px`).toEqual([]);
      }
    }
  });

  test(`${locale}: legal pages speak to visitors, not to the team that maintains them`, async ({page}) => {
    for (const section of ['privacy', 'cookies', 'accessibility']) {
      await page.goto(`/${locale}/${section}`);
      await expect(page.locator('main')).not.toContainText(de
        ? /Entwurf|Diese Implementierung|Prüfung erforderlich|stehen aus/
        : /Draft|This implementation|review required|remains pending/);
      await expect(page.locator('main .prose h2').first()).toBeVisible();
    }
  });
}

test('published product pages link to the product’s own website',async()=>{
  const {productWebsite}=await import('../src/config/portfolio');
  expect(productWebsite('onesa-factory')?.href).toBe('https://factory.onesa.eu/');
  expect(productWebsite('pasofi')?.href).toBe('https://pasofi.mobile.onesa.eu/');
  expect(productWebsite('onesa-ai-robot')?.href).toBe('https://robot.onesa.eu');
  expect(productWebsite('unknown-product')).toBeNull();
});
