import { crc32, deflateRawSync } from "node:zlib";

export type ZipWriterEntry = {
  name: string;
  content: string | Buffer;
  method?: "store" | "deflate";
  declaredUncompressedSize?: number;
};

export function createZip(entries: ZipWriterEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const contentBytes =
      typeof entry.content === "string" ? Buffer.from(entry.content, "utf8") : entry.content;
    const methodCode = entry.method === "deflate" ? 8 : 0;
    const storedBytes = methodCode === 8 ? deflateRawSync(contentBytes) : contentBytes;
    const checksum = crc32(contentBytes);
    const uncompressedSize = entry.declaredUncompressedSize ?? contentBytes.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(methodCode, 8);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(storedBytes.length, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localParts.push(localHeader, nameBytes, storedBytes);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(methodCode, 10);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(storedBytes.length, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(centralHeader, nameBytes);

    localOffset += localHeader.length + nameBytes.length + storedBytes.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, endRecord]);
}
