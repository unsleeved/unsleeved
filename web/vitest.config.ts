import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
        test: {
          name: "worker",
          include: ["test/{verdicts,oauth,session,collection,config}.test.ts"],
        },
      },
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["test/{detector,notes,marks,csv,live,liverun,store,crate,api,app,fresh,a11y,signedout,boot,release}.test.ts"],
        },
      },
    ],
  },
});
