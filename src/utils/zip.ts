import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

export const MAX_EXTRACTED_BYTES = 512 * 1024 * 1024;

export type ZipErrorCode = "zip_invalid" | "zip_unsupported" | "zip_unsafe_path" | "zip_too_large";

export class ZipError extends Error {
  readonly code: ZipErrorCode;

  constructor(code: ZipErrorCode, message: string) {
    super(message);
    this.name = "ZipError";
    this.code = code;
  }
}

export type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
};

const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const END_RECORD_LENGTH = 22;
const MAX_COMMENT_LENGTH = 65_535;
const CENTRAL_HEADER_LENGTH = 46;
const LOCAL_HEADER_LENGTH = 30;
const ZIP64_MARKER = 0xffffffff;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

function findEndOfCentralDirectory(archive: Buffer): number {
  const lastCandidate = archive.length - END_RECORD_LENGTH;
  const firstCandidate = Math.max(0, lastCandidate - MAX_COMMENT_LENGTH);
  for (let candidateOffset = lastCandidate; candidateOffset >= firstCandidate; candidateOffset--) {
    if (archive.readUInt32LE(candidateOffset) === END_OF_CENTRAL_DIRECTORY_SIGNATURE) {
      return candidateOffset;
    }
  }
  throw new ZipError("zip_invalid", "end of central directory record not found");
}

export function listZipEntries(archive: Buffer): ZipEntry[] {
  if (archive.length < END_RECORD_LENGTH) {
    throw new ZipError("zip_invalid", "archive is too short to be a zip");
  }
  const endOffset = findEndOfCentralDirectory(archive);
  const entryCount = archive.readUInt16LE(endOffset + 10);
  const directorySize = archive.readUInt32LE(endOffset + 12);
  const directoryOffset = archive.readUInt32LE(endOffset + 16);
  if (directorySize === ZIP64_MARKER || directoryOffset === ZIP64_MARKER) {
    throw new ZipError("zip_unsupported", "ZIP64 archives are not supported");
  }

  const entries: ZipEntry[] = [];
  let headerOffset = directoryOffset;
  for (let entryIndex = 0; entryIndex < entryCount; entryIndex++) {
    if (headerOffset + CENTRAL_HEADER_LENGTH > archive.length) {
      throw new ZipError("zip_invalid", "central directory header runs past the archive");
    }
    if (archive.readUInt32LE(headerOffset) !== CENTRAL_HEADER_SIGNATURE) {
      throw new ZipError("zip_invalid", "bad central directory header signature");
    }
    const flags = archive.readUInt16LE(headerOffset + 8);
    const method = archive.readUInt16LE(headerOffset + 10);
    const compressedSize = archive.readUInt32LE(headerOffset + 20);
    const uncompressedSize = archive.readUInt32LE(headerOffset + 24);
    const nameLength = archive.readUInt16LE(headerOffset + 28);
    const extraLength = archive.readUInt16LE(headerOffset + 30);
    const commentLength = archive.readUInt16LE(headerOffset + 32);
    const localHeaderOffset = archive.readUInt32LE(headerOffset + 42);
    const nameStart = headerOffset + CENTRAL_HEADER_LENGTH;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > archive.length) {
      throw new ZipError("zip_invalid", "central directory entry name runs past the archive");
    }
    const name = archive.toString("utf8", nameStart, nameEnd);
    if ((flags & 1) !== 0) {
      throw new ZipError("zip_unsupported", `encrypted entry: ${name}`);
    }
    if (
      compressedSize === ZIP64_MARKER ||
      uncompressedSize === ZIP64_MARKER ||
      localHeaderOffset === ZIP64_MARKER
    ) {
      throw new ZipError("zip_unsupported", `ZIP64 entry: ${name}`);
    }
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory: name.endsWith("/"),
    });
    headerOffset = nameEnd + extraLength + commentLength;
  }
  return entries;
}

function readEntryData(archive: Buffer, entry: ZipEntry, maxBytes: number): Buffer {
  const headerOffset = entry.localHeaderOffset;
  if (
    headerOffset + LOCAL_HEADER_LENGTH > archive.length ||
    archive.readUInt32LE(headerOffset) !== LOCAL_HEADER_SIGNATURE
  ) {
    throw new ZipError("zip_invalid", `bad local header for ${entry.name}`);
  }
  const nameLength = archive.readUInt16LE(headerOffset + 26);
  const extraLength = archive.readUInt16LE(headerOffset + 28);
  const dataStart = headerOffset + LOCAL_HEADER_LENGTH + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > archive.length) {
    throw new ZipError("zip_invalid", `data for ${entry.name} runs past the archive`);
  }
  const data = archive.subarray(dataStart, dataEnd);

  if (entry.method === METHOD_STORED) {
    if (data.length > maxBytes) {
      throw new ZipError("zip_too_large", `${entry.name} exceeds the extraction limit`);
    }
    return Buffer.from(data);
  }
  if (entry.method === METHOD_DEFLATE) {
    try {
      return inflateRawSync(data, { maxOutputLength: Math.max(1, maxBytes) });
    } catch (inflateError) {
      if ((inflateError as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") {
        throw new ZipError("zip_too_large", `${entry.name} exceeds the extraction limit`);
      }
      throw new ZipError("zip_invalid", `${entry.name} could not be inflated`);
    }
  }
  throw new ZipError("zip_unsupported", `${entry.name} uses compression method ${entry.method}`);
}

export function readZipEntry(
  archive: Buffer,
  entryName: string,
  maxBytes = MAX_EXTRACTED_BYTES,
): Buffer | undefined {
  const entry = listZipEntries(archive).find((candidate) => candidate.name === entryName);
  if (entry === undefined) {
    return undefined;
  }
  return readEntryData(archive, entry, maxBytes);
}

function isUnsafeName(normalizedName: string, destinationDir: string): boolean {
  if (normalizedName.startsWith("/") || /^[A-Za-z]:/.test(normalizedName)) {
    return true;
  }
  if (normalizedName.split("/").includes("..")) {
    return true;
  }
  const resolvedPath = path.resolve(destinationDir, normalizedName);
  return resolvedPath !== destinationDir && !resolvedPath.startsWith(destinationDir + path.sep);
}

export async function extractZip(
  archive: Buffer,
  destinationDir: string,
  options: { maxTotalBytes?: number } = {},
): Promise<string[]> {
  const maxTotalBytes = options.maxTotalBytes ?? MAX_EXTRACTED_BYTES;
  const resolvedDestination = path.resolve(destinationDir);
  const entries = listZipEntries(archive);

  let declaredTotal = 0;
  for (const entry of entries) {
    const normalizedName = entry.name.replaceAll("\\", "/");
    if (isUnsafeName(normalizedName, resolvedDestination)) {
      throw new ZipError("zip_unsafe_path", `unsafe entry name: ${entry.name}`);
    }
    declaredTotal += entry.uncompressedSize;
    if (declaredTotal > maxTotalBytes) {
      throw new ZipError("zip_too_large", "archive exceeds the extraction limit");
    }
  }

  const writtenPaths: string[] = [];
  let remainingBytes = maxTotalBytes;
  await mkdir(resolvedDestination, { recursive: true });
  for (const entry of entries) {
    const targetPath = path.resolve(resolvedDestination, entry.name.replaceAll("\\", "/"));
    if (entry.isDirectory) {
      await mkdir(targetPath, { recursive: true });
      continue;
    }
    const content = readEntryData(archive, entry, remainingBytes);
    remainingBytes -= content.length;
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, content);
    writtenPaths.push(targetPath);
  }
  return writtenPaths;
}
