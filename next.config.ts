import type { NextConfig } from "next";

const config: NextConfig = {
  // 這幾個套件只在 server 端用，交給 Node 直接載入，不經過打包。
  serverExternalPackages: ["chat", "@atlassian/jira-chat-sdk-adapter", "@chat-adapter/slack", "@chat-adapter/state-redis", "redis"],
};

export default config;
