import type { Source, SourceResolution } from "./types.ts";

// VS Code family: the editor's own CLI downloads the extension (`--install-extension <id>`);
// extensure never contacts the Microsoft Marketplace itself.
export const marketplaceSource: Source = {
  kind: "marketplace",
  isConfigured: () => true,
  async resolve(request): Promise<SourceResolution> {
    if (request.installation.family === "vscode") {
      return {
        found: true,
        artifact: { source: "marketplace", kind: "delegated", ruleId: request.ruleId },
        release: async () => {},
      };
    }
    return {
      found: false,
      error: "not-found",
      detail: "JetBrains marketplace download is not available yet",
    };
  },
};
