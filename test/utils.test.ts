import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { buildSpawnPlan, runCommand } from "../src/utils/exec.ts";
import { pathApiFor, pathListSeparator } from "../src/utils/platform.ts";
import { createRuntimeContext } from "../src/utils/runtime-context.ts";
import {
  extractZip,
  listZipEntries,
  MAX_EXTRACTED_BYTES,
  readZipEntry,
  ZipError,
} from "../src/utils/zip.ts";
import type { ZipErrorCode } from "../src/utils/zip.ts";
import { createZip } from "./helpers/zip-writer.ts";

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-utils-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

async function listFilesRecursively(directory: string): Promise<string[]> {
  try {
    const dirents = await readdir(directory, { recursive: true, withFileTypes: true });
    return dirents.filter((dirent) => dirent.isFile()).map((dirent) => dirent.name);
  } catch {
    return [];
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function expectZipError(promise: Promise<unknown>, code: ZipErrorCode): Promise<void> {
  const outcome = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(outcome).toBeInstanceOf(ZipError);
  expect((outcome as ZipError).code).toBe(code);
}

describe("exec", () => {
  it("wraps a win32 .cmd target in cmd.exe with verbatim arguments", () => {
    expect(
      buildSpawnPlan(
        "C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd",
        ["--install-extension", "oxc.oxc-vscode", "--force"],
        "win32",
      ),
    ).toEqual({
      file: "cmd.exe",
      args: [
        "/d",
        "/s",
        "/c",
        '""C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd" --install-extension oxc.oxc-vscode --force"',
      ],
      windowsVerbatimArguments: true,
    });
  });

  it("matches .BAT case-insensitively and quotes arguments with spaces", () => {
    expect(buildSpawnPlan("C:\\tools\\RUN.BAT", ["a b"], "win32").args[3]).toBe(
      '"C:\\tools\\RUN.BAT "a b""',
    );
  });

  it("passes every other target through unchanged", () => {
    expect(buildSpawnPlan("C:\\tools\\code.exe", ["--version"], "win32")).toEqual({
      file: "C:\\tools\\code.exe",
      args: ["--version"],
      windowsVerbatimArguments: false,
    });
    expect(buildSpawnPlan("/usr/bin/code.cmd", ["--version"], "linux")).toEqual({
      file: "/usr/bin/code.cmd",
      args: ["--version"],
      windowsVerbatimArguments: false,
    });
  });

  it("runs a fake editor CLI and collects its exit code and output", async () => {
    const scriptPath = path.join(temp, "fake-editor.mjs");
    await writeFile(
      scriptPath,
      [
        'process.stdout.write(`args:${process.argv.slice(2).join("|")}\\n`);',
        'process.stderr.write("warn\\n");',
        "process.exit(3);",
        "",
      ].join("\n"),
      "utf8",
    );
    const result = await runCommand(process.execPath, [scriptPath, "--list-extensions", "a b"]);
    expect(result).toEqual({
      exitCode: 3,
      stdout: "args:--list-extensions|a b\n",
      stderr: "warn\n",
    });
  });

  it("resolves with exit code -1 when the binary does not exist", async () => {
    const result = await runCommand(path.join(temp, "no-such-binary"), []);
    expect(result.exitCode).toBe(-1);
    expect(result.stderr.startsWith("spawn-error: ")).toBe(true);
  });
});

describe("zip", () => {
  it("lists, reads and extracts stored and deflated entries", async () => {
    const archive = createZip([
      { name: "a.txt", content: "alpha" },
      { name: "dir/b.txt", content: "beta".repeat(100), method: "deflate" },
    ]);
    expect(listZipEntries(archive).map((entry) => entry.name)).toEqual(["a.txt", "dir/b.txt"]);
    expect(readZipEntry(archive, "a.txt")?.toString("utf8")).toBe("alpha");
    expect(readZipEntry(archive, "dir/b.txt")?.toString("utf8")).toBe("beta".repeat(100));
    expect(readZipEntry(archive, "nope")).toBeUndefined();

    const destination = path.join(temp, "out");
    const writtenPaths = await extractZip(archive, destination);
    expect(writtenPaths).toHaveLength(2);
    expect(await readFile(writtenPaths[0] ?? "", "utf8")).toBe("alpha");
    expect(await readFile(writtenPaths[1] ?? "", "utf8")).toBe("beta".repeat(100));
  });

  it("reads a jar nested inside a zip from memory", () => {
    const pluginXml = "<idea-plugin><id>x.y</id></idea-plugin>";
    const innerJar = createZip([{ name: "META-INF/plugin.xml", content: pluginXml }]);
    const outer = createZip([
      { name: "plugin/lib/plugin.jar", content: innerJar, method: "deflate" },
    ]);
    const jarBuffer = readZipEntry(outer, "plugin/lib/plugin.jar");
    expect(jarBuffer).toBeDefined();
    const nestedArchive = jarBuffer ?? Buffer.alloc(0);
    expect(listZipEntries(nestedArchive).map((entry) => entry.name)).toEqual([
      "META-INF/plugin.xml",
    ]);
    expect(readZipEntry(nestedArchive, "META-INF/plugin.xml")?.toString("utf8")).toBe(pluginXml);
  });

  it("rejects unsafe entry names before writing anything", async () => {
    const unsafeNames = ["../evil.txt", "/abs.txt", "C:/drive.txt", "a/../../b.txt", "..\\win.txt"];
    const destination = path.join(temp, "out");
    for (const unsafeName of unsafeNames) {
      const archive = createZip([{ name: unsafeName, content: "bad" }]);
      await expectZipError(extractZip(archive, destination), "zip_unsafe_path");
    }
    expect(await exists(path.join(temp, "evil.txt"))).toBe(false);
    expect(await listFilesRecursively(destination)).toEqual([]);
  });

  it("enforces the extraction cap", async () => {
    expect(MAX_EXTRACTED_BYTES).toBe(512 * 1024 * 1024);
    const destination = path.join(temp, "out");

    const declaredHuge = createZip([
      { name: "huge.bin", content: "x", declaredUncompressedSize: 600 * 1024 * 1024 },
    ]);
    await expectZipError(extractZip(declaredHuge, destination), "zip_too_large");
    expect(await listFilesRecursively(destination)).toEqual([]);

    const honest = createZip([{ name: "eleven.txt", content: "x".repeat(11) }]);
    await expectZipError(extractZip(honest, destination, { maxTotalBytes: 10 }), "zip_too_large");

    const lyingBomb = createZip([
      {
        name: "bomb.bin",
        content: Buffer.alloc(2048, 0x61),
        method: "deflate",
        declaredUncompressedSize: 10,
      },
    ]);
    await expectZipError(
      extractZip(lyingBomb, destination, { maxTotalBytes: 1024 }),
      "zip_too_large",
    );
  });

  it("rejects a buffer that is not a zip", () => {
    let thrown: unknown;
    try {
      listZipEntries(Buffer.from("not a zip"));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ZipError);
    expect((thrown as ZipError).code).toBe("zip_invalid");
  });
});

describe("platform", () => {
  it("builds a runtime context and per-OS path helpers", () => {
    const context = createRuntimeContext({ platform: "win32", cwd: "C:\\work", env: {} });
    expect(context.platform).toBe("win32");
    expect(context.cwd).toBe("C:\\work");
    expect(context.env).toEqual({});
    expect(context.homeDir).toBeDefined();
    expect(context.runCommand).toBeDefined();
    expect(context.fetch).toBeDefined();
    expect("jetbrainsSearchRoots" in context).toBe(false);

    const withRoots = createRuntimeContext({ jetbrainsSearchRoots: ["/tmp/ides"] });
    expect(withRoots.jetbrainsSearchRoots).toEqual(["/tmp/ides"]);

    expect(pathApiFor("win32")).toBe(path.win32);
    expect(pathApiFor("linux")).toBe(path.posix);
    expect(pathListSeparator("win32")).toBe(";");
    expect(pathListSeparator("darwin")).toBe(":");
  });
});
