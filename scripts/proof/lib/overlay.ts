import type { BrowserContext, Page } from '@playwright/test';

/**
 * Headless video has no OS cursor, so viewers could not see what is being clicked. This injects a
 * cursor dot, a click ripple and a caption bar in the (otherwise empty) top header band into the recorded page ONLY. It is purely
 * cosmetic: it never dispatches or intercepts events (pointer-events: none), so the app under
 * test receives exactly the same real mouse/keyboard input it would from a person.
 *
 * It is shipped as plain JavaScript text, NOT a TypeScript function: transpilers such as tsx
 * inject helpers (e.g. `__name`) into serialized functions that do not exist in the page.
 */
const OVERLAY_JS = String.raw`
(() => {
  const KEY_POS = '__proof_pos';
  const KEY_CAP = '__proof_caption';
  // Opaque-origin frames (about:blank while a window is being created) deny storage access.
  const store = {
    get: (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* not available here */ } },
  };
  const mount = () => {
    if (document.getElementById('__proof_overlay')) return;
    const root = document.createElement('div');
    root.id = '__proof_overlay';
    root.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:system-ui,sans-serif';

    const cursor = document.createElement('div');
    cursor.style.cssText =
      'position:absolute;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;' +
      'background:rgba(255,255,255,.92);border:2px solid #0b0f14;box-shadow:0 0 0 1px #3b82f6;' +
      'transform:translate(-100px,-100px)';
    root.appendChild(cursor);

    const caption = document.createElement('div');
    caption.style.cssText =
      'position:absolute;left:50%;top:8px;transform:translateX(-50%);max-width:62%;' +
      'padding:7px 14px;border-radius:6px;background:#0b0f14;border:1px solid #3b82f6;' +
      'color:#e2e8f0;font-size:15px;line-height:1.3;display:none;text-align:center';
    root.appendChild(caption);
    document.documentElement.appendChild(root);

    const place = (x, y) => { cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)'; };
    const saved = store.get(KEY_POS);
    if (saved) { const p = saved.split(',').map(Number); place(p[0], p[1]); }
    const savedCap = store.get(KEY_CAP);
    if (savedCap) { caption.textContent = savedCap; caption.style.display = 'block'; }

    window.addEventListener('mousemove', (e) => {
      place(e.clientX, e.clientY);
      store.set(KEY_POS, e.clientX + ',' + e.clientY);
    }, true);
    window.addEventListener('mousedown', (e) => {
      const ring = document.createElement('div');
      ring.style.cssText =
        'position:absolute;left:' + e.clientX + 'px;top:' + e.clientY + 'px;width:10px;height:10px;' +
        'margin:-5px 0 0 -5px;border-radius:50%;border:2px solid #3b82f6;opacity:.9;' +
        'transition:transform .45s ease-out,opacity .45s ease-out';
      root.appendChild(ring);
      requestAnimationFrame(() => { ring.style.transform = 'scale(4)'; ring.style.opacity = '0'; });
      setTimeout(() => ring.remove(), 600);
    }, true);

    window.__proofCaption = (t) => {
      store.set(KEY_CAP, t);
      caption.textContent = t;
      caption.style.display = t ? 'block' : 'none';
    };
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
`;

export async function installOverlay(context: BrowserContext): Promise<void> {
  await context.addInitScript({ content: OVERLAY_JS });
}

export async function setCaption(page: Page, text: string): Promise<void> {
  // A string expression (not a function) for the same transpiler-helper reason as above.
  await page.evaluate(`window.__proofCaption && window.__proofCaption(${JSON.stringify(text)})`);
}
