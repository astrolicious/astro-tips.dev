// @ts-check
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { satisfies } from 'semver';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Dependencies that are valid without a literal reference in tracked files. */
const DEP_ALLOWLIST = new Set(['typescript', '@cloudflare/vite-plugin']);

function readJson(file) {
	return JSON.parse(readFileSync(file, 'utf-8'));
}

function readLockfile() {
	return readFileSync(`${ROOT}/pnpm-lock.yaml`, 'utf-8');
}

function readManifest() {
	return readJson(`${ROOT}/package.json`);
}

/** S1: every JSON config the toolchain consumes must parse. */
export function parseConfigs() {
	const failures = [];
	for (const file of ['biome.json', 'tsconfig.json', 'package.json']) {
		try {
			readJson(`${ROOT}/${file}`);
		} catch (error) {
			failures.push(`${file}: ${error.message}`);
		}
	}
	return failures;
}

/** S2: the lockfile's pnpm pin must match the packageManager field. */
export function checkLockfilePin() {
	const manifest = readManifest();
	const [, pinned] = manifest.packageManager?.split('@') ?? [];
	const match = readLockfile().match(
		/packageManagerDependencies:\s*\n\s+pnpm:\s*\n\s+specifier:\s*(\S+)\s*\n\s+version:\s*(\S+)/
	);
	if (!match || match[2] !== pinned) {
		return [`lockfile pnpm pin ${match?.[2] ?? 'missing'} != package.json ${pinned}`];
	}
	return [];
}

/** S2: lockfile importer entries must exist, match specs, and satisfy versions. */
export function checkImporterVersions() {
	const manifest = readManifest();
	const lock = readLockfile();
	const declared = { ...manifest.dependencies, ...manifest.devDependencies };
	const failures = [];
	const found = new Map();
	// Only the dependencies/devDependencies sections: packageManagerDependencies
	// and configDependencies end in a capital-D "Dependencies" and never match.
	for (const block of lock.matchAll(/(?:dependencies|devDependencies):\n((?: {6}.*\n)*)/g)) {
		for (const entry of block[1].matchAll(
			/ {6}(')?([\w@./-]+)\1:\n {8}specifier: (.+)\n {8}version: (.+)/g
		)) {
			// Drop peer-dependency suffixes: "7.4.14(@types/node@26.6.11)" -> "7.4.14".
			found.set(entry[2], { specifier: entry[3], version: entry[4].split('(')[0] });
		}
	}
	for (const [name, spec] of Object.entries(declared)) {
		const entry = found.get(name);
		if (!entry) {
			failures.push(`${name}: missing from lockfile importers`);
			continue;
		}
		if (entry.specifier !== spec) {
			failures.push(`${name}: specifier ${entry.specifier} != manifest ${spec}`);
		}
		if (!satisfies(entry.version, spec)) {
			failures.push(`${name}: lockfile version ${entry.version} does not satisfy ${spec}`);
		}
	}
	for (const name of found.keys()) {
		if (!(name in declared)) {
			failures.push(`${name}: in lockfile importers but not in package.json`);
		}
	}
	return failures;
}

/** H3: every dependency must be referenced somewhere in tracked files. */
export function checkDeadDeps() {
	const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf-8' })
		.split('\n')
		.filter(Boolean)
		.filter((file) => file !== 'pnpm-lock.yaml');
	let text = '';
	for (const file of files) {
		text += readFileSync(`${ROOT}/${file}`, 'utf-8');
	}
	const manifest = readManifest();
	const failures = [];
	for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
		if (DEP_ALLOWLIST.has(name) || name.startsWith('@types/')) {
			continue;
		}
		if (!text.includes(name)) {
			failures.push(`${name}: no reference in tracked files`);
		}
	}
	return failures;
}

/** S1: mise.lock must match mise.toml so CI's locked install succeeds. */
export function checkMiseLock() {
	try {
		execFileSync('mise', ['install', '--locked'], { cwd: ROOT, stdio: 'pipe' });
		return [];
	} catch (error) {
		const stderr = error.stderr?.toString() ?? error.message;
		return [`mise.lock out of sync with mise.toml: ${stderr.trim()}`];
	}
}

/** S1: pnpm must accept pnpm-workspace.yaml and the frozen lockfile. */
export function checkWorkspaceConfig() {
	try {
		execFileSync('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], {
			cwd: ROOT,
			stdio: 'pipe',
		});
		return [];
	} catch (error) {
		const stderr = error.stderr?.toString() ?? error.message;
		return [`pnpm rejected workspace config or lockfile: ${stderr.trim()}`];
	}
}

const CHECKS = {
	'json configs parse': parseConfigs,
	'lockfile pnpm pin': checkLockfilePin,
	'lockfile importer versions': checkImporterVersions,
	'dependency liveness': checkDeadDeps,
	'pnpm workspace config': checkWorkspaceConfig,
	'mise lockfile sync': checkMiseLock,
};

function main() {
	let failed = false;
	for (const [label, check] of Object.entries(CHECKS)) {
		const failures = check();
		if (failures.length > 0) {
			failed = true;
			console.error(`✗ ${label}`);
			for (const failure of failures) {
				console.error(`  - ${failure}`);
			}
		} else {
			console.log(`✓ ${label}`);
		}
	}
	if (failed) {
		process.exitCode = 1;
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main();
}
