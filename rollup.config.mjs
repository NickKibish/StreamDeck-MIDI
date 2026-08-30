import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const isWatching = !!process.env.ROLLUP_WATCH;
const sdPlugin = "com.nick-kibysh.midi.sdPlugin";

/**
 * `@julusian/midi` is a native N-API addon. Rollup must not inline it: the addon is
 * resolved at runtime by `pkg-prebuilds`, which reads the *real* package directory off
 * disk (`load-native.js` calls `pkgPrebuilds(__dirname, ...)`). So it, and its runtime
 * deps, get copied into `bin/node_modules/` instead — the same shape Elgato's own
 * plugins ship (see `com.elgato.slack.sdPlugin/bin/node_modules`).
 *
 * Only the darwin prebuilds are copied; this plugin is macOS-only by design.
 */
const NATIVE_EXTERNALS = ["@julusian/midi", "pkg-prebuilds", "tslib"];

/** Files/dirs to copy per package, relative to the package root. */
const VENDOR = {
	"@julusian/midi": [
		"package.json",
		"dist",
		"load-native.js",
		"binding-options.js",
		"prebuilds/midi-darwin-arm64",
		"prebuilds/midi-darwin-x64"
	],
	"pkg-prebuilds": ["package.json", "bindings.js", "lib"],
	tslib: ["package.json", "tslib.js", "tslib.es6.js", "modules"]
};

function vendorNativeDeps() {
	return {
		name: "vendor-native-deps",
		generateBundle() {
			const dest = path.resolve(sdPlugin, "bin", "node_modules");
			fs.rmSync(dest, { recursive: true, force: true });

			for (const [pkg, entries] of Object.entries(VENDOR)) {
				const from = path.resolve("node_modules", pkg);
				if (!fs.existsSync(from)) {
					this.error(`vendor-native-deps: ${pkg} not installed — run npm install`);
				}
				for (const entry of entries) {
					const src = path.join(from, entry);
					if (!fs.existsSync(src)) continue; // optional entries (e.g. tslib/modules)
					fs.cpSync(src, path.join(dest, pkg, entry), { recursive: true });
				}
			}

			// Fail loudly at build time rather than silently at runtime on the deck.
			// The out-of-process port scanner runs via process.execPath and resolves
			// relative to bin/plugin.js, so it must sit next to it.
			fs.copyFileSync("src/midi/port-scan.cjs", path.resolve(sdPlugin, "bin", "port-scan.cjs"));

			const addon = path.join(dest, "@julusian/midi/prebuilds/midi-darwin-arm64/node-napi-v7.node");
			if (!fs.existsSync(addon)) {
				this.error(`vendor-native-deps: darwin-arm64 prebuild missing at ${addon}`);
			}
		}
	};
}

/** @type {import('rollup').RollupOptions} */
const config = {
	input: "src/plugin.ts",
	external: NATIVE_EXTERNALS,
	output: {
		file: `${sdPlugin}/bin/plugin.js`,
		sourcemap: isWatching,
		sourcemapPathTransform: (relativeSourcePath, sourcemapPath) =>
			url.pathToFileURL(path.resolve(path.dirname(sourcemapPath), relativeSourcePath)).href
	},
	plugins: [
		{
			name: "watch-externals",
			buildStart() {
				this.addWatchFile(`${sdPlugin}/manifest.json`);
			}
		},
		typescript({ mapRoot: isWatching ? "./" : undefined }),
		nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
		commonjs(),
		!isWatching && terser(),
		vendorNativeDeps(),
		{
			name: "emit-module-package-file",
			generateBundle() {
				this.emitFile({ fileName: "package.json", source: `{ "type": "module" }`, type: "asset" });
			}
		}
	]
};

export default config;
