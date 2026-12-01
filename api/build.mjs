// Arma dist/ para la Lambda (arm64): el código en un solo archivo y sharp con
// sus binarios de Linux arm64 aparte, porque es nativo y no se puede empaquetar.
// El SDK de AWS ya viene en el runtime de Lambda.
import { build } from "esbuild";
import { execSync } from "node:child_process";
import { rmSync, writeFileSync, readFileSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: "dist/index.js",
  external: ["@aws-sdk/*", "sharp"],
});

const { version } = JSON.parse(readFileSync("node_modules/sharp/package.json", "utf8"));
writeFileSync("dist/package.json", JSON.stringify({ private: true, dependencies: { sharp: version } }));
execSync("npm install --omit=dev --os=linux --cpu=arm64 --libc=glibc --no-package-lock", { cwd: "dist", stdio: "inherit" });
