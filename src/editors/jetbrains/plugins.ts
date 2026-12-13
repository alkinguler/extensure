import type { Dirent } from "node:fs";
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

function readNestedJarDescriptor(zipBuffer: Buffer, jarName: string): PluginDescriptor | null {
  try {
    const jarBuffer = readZipEntry(zipBuffer, jarName);
    return jarBuffer === undefined ? null : readPluginDescriptor(jarBuffer);
  } catch {
    // A library jar that is not a readable zip carries no descriptor.
    return null;
  }
}

// A plugin zip is described by the first <plugin>/lib/*.jar inside it that has a plugin.xml.
export function readPluginArchiveDescriptor(zipBuffer: Buffer): PluginDescriptor | null {
  const nestedJars = listZipEntries(zipBuffer).filter(
    (entry) => !entry.isDirectory && nestedJarPattern.test(entry.name),
  );
  for (const nestedJar of nestedJars) {
    const descriptor = readNestedJarDescriptor(zipBuffer, nestedJar.name);
    if (descriptor !== null) return descriptor;
  }
  return null;
}

export function isJarName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".jar");
}

// A plugin file is either a single jar or a zip holding one plugin directory.
export function readPluginFileDescriptor(fileName: string, bytes: Buffer): PluginDescriptor | null {
  return isJarName(fileName) ? readPluginDescriptor(bytes) : readPluginArchiveDescriptor(bytes);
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

// An unpacked plugin is described by the first jar in its lib/ directory that has a plugin.xml.
async function readUnpackedPluginDescriptor(
  pluginDirectory: string,
): Promise<PluginDescriptor | null> {
  const libDirectory = path.join(pluginDirectory, "lib");
  for (const libEntry of await sortedEntries(libDirectory)) {
    if (!libEntry.isFile() || !isJarName(libEntry.name)) continue;
    const descriptor = await readJarDescriptor(path.join(libDirectory, libEntry.name));
    if (descriptor !== null) return descriptor;
  }
  return null;
}

async function readEntryDescriptor(
  dirent: Dirent,
  location: string,
): Promise<PluginDescriptor | null> {
  if (dirent.isDirectory()) return readUnpackedPluginDescriptor(location);
  if (dirent.isFile() && isJarName(dirent.name)) return readJarDescriptor(location);
  return null;
}

export async function listPluginsDirectory(pluginsDir: string): Promise<ListedPlugin[]> {
  const listedPlugins: ListedPlugin[] = [];
  for (const dirent of await sortedEntries(pluginsDir)) {
    const location = path.join(pluginsDir, dirent.name);
    const descriptor = await readEntryDescriptor(dirent, location);
    if (descriptor !== null) listedPlugins.push({ ...descriptor, location });
  }
  return listedPlugins;
}
