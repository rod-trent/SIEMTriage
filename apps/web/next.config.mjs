/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["postgres", "ioredis", "bullmq"],
  transpilePackages: ["@triage/db", "@triage/queue", "@triage/shared"],
  webpack: (config) => {
    // Workspaces use NodeNext-style ".js" imports of sibling ".ts" files.
    // Webpack doesn't do that remap by default.
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};
export default nextConfig;
