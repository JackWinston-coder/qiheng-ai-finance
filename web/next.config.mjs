/** @type {import('next').NextConfig} */
const nextConfig = {
  // bcrypt 是原生模块，不让 webpack 打包，运行时从 node_modules 直接 require
  experimental: {
    serverComponentsExternalPackages: ["bcrypt"],
    serverActions: {
      bodySizeLimit: "10mb", // CSV 上传
    },
  },
};

export default nextConfig;
