import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { FACTORY_CRCI_GLB_URI } from "./crciQuad.site";
import { readFactoryCrciGlb } from "../../../server";
import { FACTORY_CRCI_GLB_SHA256 } from "./vaultResolve";

describe("Factory CRCI GLB route reader", () => {
  test("returns 200 with Factory bytes and the Gate 1 hash", async () => {
    const result = readFactoryCrciGlb();
    assert.equal(result.status, 200);
    if (result.status !== 200) return;
    assert.equal(result.sha256, FACTORY_CRCI_GLB_SHA256);
    assert.equal(result.bytes.byteLength, 788936);
    const digest = createHash("sha256").update(result.bytes).digest("hex");
    assert.equal(digest, FACTORY_CRCI_GLB_SHA256);
    const source = await readFile(FACTORY_CRCI_GLB_URI);
    assert.equal(Buffer.compare(result.bytes, source), 0);
  });

  test("returns 404 when the Factory file is missing", () => {
    const result = readFactoryCrciGlb({
      existsSync: () => false,
      readFileSync: () => {
        throw new Error("should not read a missing file");
      },
    });
    assert.equal(result.status, 404);
    if (result.status !== 404) return;
    assert.match(result.error, /missing/i);
  });

  test("returns 409 when the Factory bytes fail the hash check", () => {
    const result = readFactoryCrciGlb({
      existsSync: () => true,
      readFileSync: () => Buffer.from("not-the-factory-glb"),
    });
    assert.equal(result.status, 409);
    if (result.status !== 409) return;
    assert.match(result.error, /hash mismatch/i);
  });

  test("returns 500 when the Factory file cannot be read", () => {
    const result = readFactoryCrciGlb({
      existsSync: () => true,
      readFileSync: () => {
        throw new Error("EACCES");
      },
    });
    assert.equal(result.status, 500);
    if (result.status !== 500) return;
    assert.match(result.error, /could not be read/i);
    assert.equal(result.error.includes("EACCES"), false);
  });
});
