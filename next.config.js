const path = require('path');

// Enables local `next dev` to access Cloudflare bindings (the SSO service
// binding, KV, queues, R2) via getCloudflareContext(), simulating them
// locally instead of requiring `wrangler pages dev`/`opennextjs-cloudflare preview`.
// Use the existing wrangler.toml bindings with local emulation only.
// Must be called here, not inside an async function, per @opennextjs/cloudflare docs.
const { initOpenNextCloudflareForDev } = require('@opennextjs/cloudflare');
// Production builds must not start the local Cloudflare runtime.
if (process.env.NODE_ENV !== 'production') {
  initOpenNextCloudflareForDev({
    remoteBindings: false,
    ...(process.env.CLOUDFLARE_LOCAL_CONFIG_PATH
      ? { configPath: process.env.CLOUDFLARE_LOCAL_CONFIG_PATH }
      : {}),
  });
}

const nextConfig = {
  // OAuth callback query strings contain short-lived authorization codes.
  logging: { incomingRequests: { ignore: [/^\/api\/integrations\/zoho-recruit\/oauth\/callback(?:\?|$)/] } },
  ...(process.env.CLOUDFLARE_LOCAL_CONFIG_PATH ? { distDir: '.next.zoho-local' } : {}),
  outputFileTracingRoot: path.join(__dirname),
  typescript: {
    // Ignore external node_modules type check errors during build
    ignoreBuildErrors: true,
  },
  // Configured for Cloudflare Pages deployment with Edge Runtime
  images: {
    unoptimized: false,
    formats: ['image/webp', 'image/avif'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },
  serverExternalPackages: ['jose', 'bcryptjs'],
  experimental: {
    // Enable service bindings for Cloudflare Workers
    serverActions: {
      allowedOrigins: ['localhost:3000', 'localhost:8789', '*.pages.dev', '*.rareminds.in'],
    },
  },
  webpack(config, { dev, isServer, nextRuntime }) {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        crypto: false,
        fs: false,
        path: false,
        stream: false,
        buffer: false,
      };
    }
    if (nextRuntime === 'edge') {
      config.resolve.alias = {
        ...config.resolve.alias,
        'async_hooks': 'node:async_hooks',
      };
    }
    if (dev) {
      // Reduce inotify pressure (ENOSPC on big NTFS checkouts): don't watch
      // build output/caches — source changes still trigger rebuilds.
      config.watchOptions = {
        ...config.watchOptions,
        ignored: [
          '**/node_modules/**',
          '**/.git/**',
          '**/.next/**',
          '**/.next.*/**',
          '**/.open-next/**',
          '**/.wrangler/**',
          '**/graphify-out/**',
        ],
      };
    }
    return config;
  },
  onDemandEntries: {
    maxInactiveAge: 10000,
    pagesBufferLength: 2,
  },
  async headers() {
    const isDev = process.env.NODE_ENV === 'development';
    // Derive Supabase and SkillPassport Connect room origins from environment variables
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const connectUiUrl = process.env.NEXT_PUBLIC_SKILLPASSPORT_API_URL || 'https://skillpassport.rareminds.in';
    let supabaseOrigin = '';
    let connectUiOrigin = '';

    try {
      if (supabaseUrl) {
        supabaseOrigin = new URL(supabaseUrl).origin;
      }
    } catch (e) {
      console.warn('Invalid NEXT_PUBLIC_SUPABASE_URL:', supabaseUrl);
    }

    try {
      if (connectUiUrl) {
        connectUiOrigin = new URL(connectUiUrl).origin;
      }
    } catch (e) {
      console.warn('Invalid NEXT_PUBLIC_SKILLPASSPORT_API_URL:', connectUiUrl);
    }

    // Build CSP connect-src and frame-src based on environment
    const connectSrc = supabaseOrigin ? `'self' ${supabaseOrigin}` : `'self'`;
    const frameSrc = connectUiOrigin ? `'self' ${connectUiOrigin}` : `'self'`;
    const mediaAllow = connectUiOrigin ? `self "${connectUiOrigin}"` : 'self';
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value: `default-src 'self'; img-src 'self' data: blob: https://storage-sp.rareminds.in https://skillpassport.rareminds.in${supabaseOrigin ? ` ${supabaseOrigin}` : ''}; connect-src ${connectSrc}; frame-src ${frameSrc}; frame-ancestors 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com;`
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: `camera=(${mediaAllow}), microphone=(${mediaAllow}), display-capture=(${mediaAllow}), geolocation=()` },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
