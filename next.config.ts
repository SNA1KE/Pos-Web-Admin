import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next dev`/`next build` append a managed "nextjs-agent-rules" block to
  // AGENTS.md by default. That file is tracked and hand-maintained in this repo, so
  // automatic edits would silently rewrite it. Disable the feature.
  agentRules: false,
};

export default nextConfig;
