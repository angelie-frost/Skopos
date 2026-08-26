/** @type {import('next').NextConfig} */
const nextConfig = {
  // Playwright must stay out of the server bundle. Webpack can't trace the
  // native browser binaries it shells out to, so bundling it either fails the
  // build or produces a server that can't launch Chromium at runtime.
  // This is the Next 15 top-level key; on Next 14 it lived under
  // `experimental.serverComponentsExternalPackages`.
  serverExternalPackages: ["playwright-core", "playwright"],
};

export default nextConfig;
