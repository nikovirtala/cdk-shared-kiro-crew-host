import { execFileSync } from "node:child_process";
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
];

test("the package holds only the library, its jsii assembly and its docs", () => {
    const [pack] = JSON.parse(
        execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" }),
    ) as [{ files: { path: string }[] }];
    const unexpected = pack.files.map((file) => file.path).filter((path) => !allowed.some((re) => re.test(path)));
    expect(unexpected).toEqual([]);
});
