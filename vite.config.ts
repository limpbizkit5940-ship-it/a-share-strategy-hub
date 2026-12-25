import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 构建时将 CSS 直接内联进 index.html，并移除 script 上的 crossorigin 属性。
 * 彻底杜绝国内旧版安卓系统 WebView / Capacitor 本地资源拦截下 CSS 加载失败的问题。
 */
function inlineCssForWebView(): Plugin {
  return {
    name: 'inline-css-for-webview',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlAsset = bundle['index.html'];
      if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') {
        return;
      }

      let html = htmlAsset.source;
      const cssKeys: string[] = [];

      for (const [key, item] of Object.entries(bundle)) {
        if (item.type === 'asset' && key.endsWith('.css')) {
          const css = typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8');
          const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const linkRe = new RegExp(`<link[^>]*href=["']\\.?/?${escapedKey}["'][^>]*>`, 'i');
          if (linkRe.test(html)) {
            html = html.replace(linkRe, () => `<style>${css}</style>`);
            cssKeys.push(key);
          }
        }
      }

      // 去掉可能影响老版本安卓 WebView 的 crossorigin 属性
      html = html.replace(/\s+crossorigin(?:=["'][^"']*["'])?/gi, '');

      htmlAsset.source = html;
      for (const key of cssKeys) {
        delete bundle[key];
      }
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), inlineCssForWebView()],
  root: '.',
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    target: 'es2018',
    cssTarget: 'chrome61'
  },
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:3899',
      '/ws': {
        target: 'ws://localhost:3899',
        ws: true
      }
    }
  }
});
