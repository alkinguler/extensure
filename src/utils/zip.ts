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

type Decompressor = (data: Buffer, entry: ZipEntry, maxBytes: number) => Buffer;

type CentralHeader = { entry: ZipEntry; nextHeaderOffset: number };

function assertZip(condition: boolean, code: ZipErrorCode, message: string): asserts condition {
  if (!condition) throw new ZipError(code, message);
}

function normalizeEntryName(entryName: string): string {
  return entryName.replaceAll("\\", "/");
}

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

// Where the central directory starts and how many entries it lists.
function readEndRecord(archive: Buffer): { entryCount: number; directoryOffset: number } {
  assertZip(archive.length >= END_RECORD_LENGTH, "zip_invalid", "archive is too short to be a zip");
  const endOffset = findEndOfCentralDirectory(archive);
  const directorySize = archive.readUInt32LE(endOffset + 12);
  const directoryOffset = archive.readUInt32LE(endOffset + 16);
  assertZip(
    directorySize !== ZIP64_MARKER && directoryOffset !== ZIP64_MARKER,
    "zip_unsupported",
    "ZIP64 archives are not supported",
  );
  return { entryCount: archive.readUInt16LE(endOffset + 10), directoryOffset };
}

function readCentralHeader(archive: Buffer, headerOffset: number): CentralHeader {
  assertZip(
    headerOffset + CENTRAL_HEADER_LENGTH <= archive.length,
    "zip_invalid",
    "central directory header runs past the archive",
  );
  assertZip(
    archive.readUInt32LE(headerOffset) === CENTRAL_HEADER_SIGNATURE,
    "zip_invalid",
    "bad central directory header signature",
  );
  const nameLength = archive.readUInt16LE(headerOffset + 28);
  const extraLength = archive.readUInt16LE(headerOffset + 30);
  const commentLength = archive.readUInt16LE(headerOffset + 32);
  const nameStart = headerOffset + CENTRAL_HEADER_LENGTH;
  const nameEnd = nameStart + nameLength;
  assertZip(
    nameEnd <= archive.length,
    "zip_invalid",
    "central directory entry name runs past the archive",
  );
  const name = archive.toString("utf8", nameStart, nameEnd);
  const flags = archive.readUInt16LE(headerOffset + 8);
  assertZip((flags & 1) === 0, "zip_unsupported", `encrypted entry: ${name}`);
  const entry: ZipEntry = {
    name,
    method: archive.readUInt16LE(headerOffset + 10),
    compressedSize: archive.readUInt32LE(headerOffset + 20),
    uncompressedSize: archive.readUInt32LE(headerOffset + 24),
    localHeaderOffset: archive.readUInt32LE(headerOffset + 42),
    isDirectory: name.endsWith("/"),
  };
  const usesZip64 = [
    entry.compressedSize,
    entry.uncompressedSize,
    entry.localHeaderOffset,
  ].includes(ZIP64_MARKER);
  assertZip(!usesZip64, "zip_unsupported", `ZIP64 entry: ${name}`);
  return { entry, nextHeaderOffset: nameEnd + extraLength + commentLength };
}

export function listZipEntries(archive: Buffer): ZipEntry[] {
  const { entryCount, directoryOffset } = readEndRecord(archive);
  const entries: ZipEntry[] = [];
  let headerOffset = directoryOffset;
  for (let entryIndex = 0; entryIndex < entryCount; entryIndex++) {
    const { entry, nextHeaderOffset } = readCentralHeader(archive, headerOffset);
    entries.push(entry);
    headerOffset = nextHeaderOffset;
  }
  return entries;
}

// The still-compressed bytes of an entry, located through its local header.
function compressedData(archive: Buffer, entry: ZipEntry): Buffer {
  const headerOffset = entry.localHeaderOffset;
  assertZip(
    headerOffset + LOCAL_HEADER_LENGTH <= archive.length &&
      archive.readUInt32LE(headerOffset) === LOCAL_HEADER_SIGNATURE,
    "zip_invalid",
    `bad local header for ${entry.name}`,
  );
  const nameLength = archive.readUInt16LE(headerOffset + 26);
  const extraLength = archive.readUInt16LE(headerOffset + 28);
  const dataStart = headerOffset + LOCAL_HEADER_LENGTH + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  assertZip(
    dataEnd <= archive.length,
    "zip_invalid",
    `data for ${entry.name} runs past the archive`,
  );
  return archive.subarray(dataStart, dataEnd);
}

function copyStored(data: Buffer, entry: ZipEntry, maxBytes: number): Buffer {
  assertZip(data.length <= maxBytes, "zip_too_large", `${entry.name} exceeds the extraction limit`);
  return Buffer.from(data);
}

function inflateDeflated(data: Buffer, entry: ZipEntry, maxBytes: number): Buffer {
  try {
    return inflateRawSync(data, { maxOutputLength: Math.max(1, maxBytes) });
  } catch (inflateError) {
    if ((inflateError as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") {
      throw new ZipError("zip_too_large", `${entry.name} exceeds the extraction limit`);
    }
    throw new ZipError("zip_invalid", `${entry.name} could not be inflated`);
  }
}

// The supported compression methods; any other method is rejected as unsupported.
const DECOMPRESSORS: ReadonlyMap<number, Decompressor> = new Map([
  [METHOD_STORED, copyStored],
  [METHOD_DEFLATE, inflateDeflated],
]);

function readEntryData(archive: Buffer, entry: ZipEntry, maxBytes: number): Buffer {
  const data = compressedData(archive, entry);
  const decompress = DECOMPRESSORS.get(entry.method);
  if (decompress === undefined) {
    throw new ZipError("zip_unsupported", `${entry.name} uses compression method ${entry.method}`);
  }
  return decompress(data, entry, maxBytes);
}

export function readZipEntry(
  archive: Buffer,
  entryName: string,
  maxBytes = MAX_EXTRACTED_BYTES,
): Buffer | undefined {
  const entry = listZipEntries(archive).find((candidate) => candidate.name === entryName);
  return entry === undefined ? undefined : readEntryData(archive, entry, maxBytes);
}

// An entry name is unsafe when it is absolute, climbs with "..", or resolves outside destinationDir.
function isUnsafeName(normalizedName: string, destinationDir: string): boolean {
  const isAbsolute = normalizedName.startsWith("/") || /^[A-Za-z]:/.test(normalizedName);
  const climbsUp = normalizedName.split("/").includes("..");
  const resolvedPath = path.resolve(destinationDir, normalizedName);
  const escapes =
    resolvedPath !== destinationDir && !resolvedPath.startsWith(destinationDir + path.sep);
  return isAbsolute || climbsUp || escapes;
}

// Rejects the whole archive before anything is written: unsafe names or too many declared bytes.
function assertExtractable(
  entries: ZipEntry[],
  resolvedDestination: string,
  maxTotalBytes: number,
): void {
  let declaredTotal = 0;
  for (const entry of entries) {
    const isSafe = !isUnsafeName(normalizeEntryName(entry.name), resolvedDestination);
    assertZip(isSafe, "zip_unsafe_path", `unsafe entry name: ${entry.name}`);
    declaredTotal += entry.uncompressedSize;
    assertZip(
      declaredTotal <= maxTotalBytes,
      "zip_too_large",
      "archive exceeds the extraction limit",
    );
  }
}

async function writeEntryFile(targetPath: string, content: Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  await writeFile(targetPath, content);
}

export async function extractZip(
  archive: Buffer,
  destinationDir: string,
  options: { maxTotalBytes?: number } = {},
): Promise<string[]> {
  const maxTotalBytes = options.maxTotalBytes ?? MAX_EXTRACTED_BYTES;
  const resolvedDestination = path.resolve(destinationDir);
  const entries = listZipEntries(archive);
  assertExtractable(entries, resolvedDestination, maxTotalBytes);

  const writtenPaths: string[] = [];
  let remainingBytes = maxTotalBytes;
  await mkdir(resolvedDestination, { recursive: true });
  for (const entry of entries) {
    const targetPath = path.resolve(resolvedDestination, normalizeEntryName(entry.name));
    if (entry.isDirectory) {
      await mkdir(targetPath, { recursive: true });
      continue;
    }
    // The real size is enforced while inflating, against what the earlier entries left over.
    const content = readEntryData(archive, entry, remainingBytes);
    remainingBytes -= content.length;
    await writeEntryFile(targetPath, content);
    writtenPaths.push(targetPath);
  }
  return writtenPaths;
}
