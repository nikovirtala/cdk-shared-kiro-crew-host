import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { expect, test } from "vitest";

// npm always packs package.json, README and LICENSE; everything else must be on the allowlist.
const allowed = [
    /^package\.json$/,
    /^README\.md$/,
    /^LICENSE$/,
    /^API\.md$/,
    /^\.jsii$/,
    /^lib\/.+\.(js|d\.ts)$/,
    /^lib\/assets\/bootstrap\.sh$/,
    /^lib\/assets\/bootstrap\.sh\.gz\.b64$/,
];

test("the package holds only the library, its jsii assembly and its docs", () => {
    const [pack] = JSON.parse(
        execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" }),
    ) as [{ files: { path: string }[] }];
    const unexpected = pack.files.map((file) => file.path).filter((path) => !allowed.some((re) => re.test(path)));
    expect(unexpected).toEqual([]);
});

// After a build (`projen build` compiles before it tests) the script the user data inlines ships beside the code.
test.runIf(existsSync("lib/assets/bootstrap.sh.gz.b64"))("npm pack lists the bootstrap script and its encoding", () => {
    const [pack] = JSON.parse(
        execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" }),
    ) as [{ files: { path: string }[] }];
    expect(pack.files.map((file) => file.path)).toContain("lib/assets/bootstrap.sh");
    expect(pack.files.map((file) => file.path)).toContain("lib/assets/bootstrap.sh.gz.b64");
});
