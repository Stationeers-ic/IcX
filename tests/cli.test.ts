import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

describe("IcX CLI", () => {
  test("compile создаёт IC10 и manifest", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "icx-test-"));
    try {
      const input = path.join(directory, "program.icx");
      await writeFile(input, "var a = 0\nif true\n var a = 1\nendif\n");
      const process = Bun.spawnSync({
        cmd: [
          processExecPath(),
          path.resolve("src/cli.ts"),
          "compile",
          input,
          "--out-dir",
          path.join(directory, "out"),
        ],
        cwd: path.resolve("."),
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(process.exitCode).toBe(0);
      expect((await readFile(path.join(directory, "out", "program.ic10"), "utf8")).trim()).toBe("move r0 0\nmove r0 1");
      const manifest = JSON.parse(await readFile(path.join(directory, "out", "manifest.json"), "utf8"));
      expect(manifest.outputs[0].file).toBe("program.ic10");
      expect(manifest.outputs[0].sourceMap.length).toBe(2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

function processExecPath(): string {
  return process.execPath;
}
