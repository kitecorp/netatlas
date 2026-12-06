import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The container image runs `node server.js` from this folder, with no node_modules install.
  output: 'standalone',
  // client-node loads files and native sockets at run time; bundling it breaks those paths.
  serverExternalPackages: ['@kubernetes/client-node'],
  // netatlas serves no optimized images, so the image optimizer never loads sharp.
  images: { unoptimized: true },
  // next build still copies sharp and its native libraries (@img, about 18 MB) into .next/standalone,
  // through the trace of next-server itself. Next.js applies an exclude to that trace when its key
  // matches `next-server` (build/collect-build-traces.js), and the image is cross-built, so a native
  // library built for the build machine would be wrong in it anyway.
  outputFileTracingExcludes: { 'next-server': ['**/node_modules/sharp/**/*', '**/node_modules/@img/**/*'] },
  // The server reads Krane's rule file at run time from its working folder, and nothing imports it, so no trace finds
  // it: naming it here makes next build copy it to the same path under .next/standalone, the folder the standalone
  // server works from (node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/output.md).
  // The file's note points to the LICENSE at the root of this repository, so the image carries it at the same root.
  outputFileTracingIncludes: { '/*': ['third-party/krane/rules.yaml', 'LICENSE'] },
  poweredByHeader: false,
  // Every page's title is worked out per request. Next streams such metadata into the body for most browsers and waits
  // for it only for the user agents this pattern names; matching every one puts the title in <head> at the first byte
  // for every request that names a user agent, so a screen reader and a page loaded without scripts have it from the
  // start. A request with no User-Agent header is still streamed (node_modules/next/dist/build/templates/
  // app-page-runtime.js, `serveStreamingMetadata`; node_modules/next/dist/docs/01-app/03-api-reference/05-config/
  // 01-next-config-js/htmlLimitedBots.md, "To fully disable streaming metadata").
  htmlLimitedBots: /.*/,
  // The editor takes a token that may write, so no other site may frame the page, the browser never
  // guesses a type, and no address leaves in a Referer. React escapes all text and nothing sets HTML, so
  // these are defence in depth; a script policy would need nonces. The headers and the `/:path*` form,
  // which matches `/` too, are from Next's headers page (node_modules/next/dist/docs/01-app/
  // 03-api-reference/05-config/01-next-config-js/headers.md, "X-Content-Type-Options" and "Referrer-Policy").
  headers: () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    },
  ],
};

export default nextConfig;
