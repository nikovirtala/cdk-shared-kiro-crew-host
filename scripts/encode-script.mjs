// Writes src/assets/bootstrap.sh.gz.b64: the bootstrap script gzipped (level 9, header time 0, OS byte 3)
// and base64-encoded in lines of 76 characters. The construct puts the file's text in the user data as it
// is, so the user data never depends on the zlib of the machine that synthesizes it. Run it with
// `pnpm exec projen encode-script` after every change to src/assets/bootstrap.sh.
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const gzipped = gzipSync(readFileSync("src/assets/bootstrap.sh"), { level: 9 });
gzipped.writeUInt32LE(0, 4); // modification time
gzipped[9] = 3; // operating system: Unix
writeFileSync("src/assets/bootstrap.sh.gz.b64", `${(gzipped.toString("base64").match(/.{1,76}/g) ?? []).join("\n")}\n`);
