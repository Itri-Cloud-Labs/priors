import { readFile, writeFile, rename } from "node:fs/promises";
import { brotliCompressSync } from "node:zlib";
import { parseSnapshot } from "../../src/data/load";
import { packedJSON } from "../../src/data/packed-core";

async function build() {
  const snapshot = parseSnapshot(await readFile("data/snapshots/latest.json.gz"));
  const file = "data/snapshots/core.br", temp = file + "." + process.pid + ".tmp";
  const bytes = brotliCompressSync(packedJSON(snapshot));
  await writeFile(temp, Buffer.concat([Buffer.from(snapshot.generatedAt + "\n"), bytes]));
  await rename(temp, file);
  console.log("Packed snapshot", snapshot.generatedAt, bytes.length, "bytes");
}
void build();
