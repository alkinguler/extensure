import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type TempFile = { filePath: string; release: () => Promise<void> };

export type TempFileResult =
  | { ok: true; file: TempFile }
  | { ok: false; failedStep: "create-directory" | "write-file" };

const TEMP_DIRECTORY_PREFIX = "extensure-";

// Writes bytes into a fresh temp directory; release() removes the directory and its contents.
export async function writeTempFile(fileName: string, bytes: Buffer): Promise<TempFileResult> {
  let directory: string;
  try {
    directory = await mkdtemp(path.join(os.tmpdir(), TEMP_DIRECTORY_PREFIX));
  } catch {
    return { ok: false, failedStep: "create-directory" };
  }
  const release = async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  };
  const filePath = path.join(directory, fileName);
  try {
    await writeFile(filePath, bytes);
  } catch {
    await release();
    return { ok: false, failedStep: "write-file" };
  }
  return { ok: true, file: { filePath, release } };
}
