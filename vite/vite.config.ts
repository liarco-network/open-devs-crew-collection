import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode, isSsrBuild }) => {
  const env = loadEnv(mode, process.cwd(), ['SITE_', 'CF_PAGES_URL']);
  const base = env.SITE_BASE || '/';
  if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw new Error('Use / or /folder/ for SITE_BASE');
  const origin = env.SITE_ORIGIN || env.CF_PAGES_URL;
  if (origin && (!/^https?:/.test(origin) || new URL(origin).origin !== origin)) {
    throw new Error('SITE_ORIGIN must be an HTTP(S) origin without a trailing slash');
  }
  return {
    base,
    appType: 'mpa',
    ssr: { noExternal: ['react-collapsed'] },
    plugins: [{
      name: 'site-root',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => html.replaceAll('%SITE_ROOT%', (origin || '') + base),
      },
    }],
    build: {
      assetsInlineLimit: 0,
      rollupOptions: isSsrBuild ? {} : {
        input: ['index.html', 'mint.html', 'special-mint-event.html', '404.html'],
      },
    },
  };
});
