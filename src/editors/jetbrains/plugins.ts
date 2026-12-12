import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { listZipEntries, readZipEntry } from "../../utils/zip.ts";

export type PluginDescriptor = { id: string; version: string };

export type ListedPlugin = PluginDescriptor & { location: string };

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

async function readJarDescriptor(jarPath: string): Promise<PluginDescriptor | null> {
  try {
    return readPluginDescriptor(await readFile(jarPath));
  } catch {
    // An unreadable file or a jar that is not a readable zip carries no descriptor.
    return null;
  }
}

async function sortedEntries(directory: string) {
  try {
    const dirents = await readdir(directory, { withFileTypes: true });
    return dirents.toSorted((left, right) => left.name.localeCompare(right.name));
  } catch {
    return [];
  }
}

function isJarName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".jar");
}

export async function listPluginsDirectory(pluginsDir: string): Promise<ListedPlugin[]> {
  const listedPlugins: ListedPlugin[] = [];
  for (const dirent of await sortedEntries(pluginsDir)) {
    const location = path.join(pluginsDir, dirent.name);
    if (dirent.isDirectory()) {
      const libDirectory = path.join(location, "lib");
      for (const libEntry of await sortedEntries(libDirectory)) {
        if (!libEntry.isFile() || !isJarName(libEntry.name)) continue;
        const descriptor = await readJarDescriptor(path.join(libDirectory, libEntry.name));
        if (descriptor !== null) {
          listedPlugins.push({ ...descriptor, location });
          break;
        }
      }
    } else if (dirent.isFile() && isJarName(dirent.name)) {
      const descriptor = await readJarDescriptor(location);
      if (descriptor !== null) listedPlugins.push({ ...descriptor, location });
    }
  }
  return listedPlugins;
}
