import { listZipEntries, readZipEntry } from "../../utils/zip.ts";

export type PluginDescriptor = { id: string; version: string };

const PLUGIN_XML_ENTRY = "META-INF/plugin.xml";
const nestedJarPattern = /^[^/]+\/lib\/[^/]+\.jar$/i;

function firstTagText(xmlText: string, tagName: string): string | undefined {
  const tagMatch = new RegExp(`<${tagName}>([^<]+)</${tagName}>`).exec(xmlText);
  const tagText = tagMatch?.[1]?.trim();
  return tagText === undefined || tagText === "" ? undefined : tagText;
}

export function readPluginDescriptor(jarBuffer: Buffer): PluginDescriptor | null {
  const pluginXml = readZipEntry(jarBuffer, PLUGIN_XML_ENTRY);
  if (pluginXml === undefined) return null;
  const xmlText = pluginXml.toString("utf8");
  const id = firstTagText(xmlText, "id") ?? firstTagText(xmlText, "name");
  if (id === undefined) return null;
  return { id, version: firstTagText(xmlText, "version") ?? "" };
}

export function readPluginArchiveDescriptor(zipBuffer: Buffer): PluginDescriptor | null {
  const nestedJars = listZipEntries(zipBuffer).filter(
    (entry) => !entry.isDirectory && nestedJarPattern.test(entry.name),
  );
  for (const nestedJar of nestedJars) {
    try {
      const jarBuffer = readZipEntry(zipBuffer, nestedJar.name);
      if (jarBuffer === undefined) continue;
      const descriptor = readPluginDescriptor(jarBuffer);
      if (descriptor !== null) return descriptor;
    } catch {
      // A library jar that is not a readable zip carries no descriptor; try the next one.
    }
  }
  return null;
}
