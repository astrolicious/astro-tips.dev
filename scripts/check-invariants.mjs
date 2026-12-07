// @ts-check
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { satisfies } from 'semver';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Dependencies that are valid without a literal reference in tracked files. */
const DEP_ALLOWLIST = new Set(['typescript', '@cloudflare/vite-plugin']);

/**
 * @param {string} file
 * @returns {any}
 */
function readJson(file) {
	return JSON.parse(readFileSync(file, 'utf-8'));
}

/**
 * @returns {string}
 */
function readLockfile() {
	return readFileSync(`${ROOT}/pnpm-lock.yaml`, 'utf-8');
}

/**
 * @returns {any}
 */
function readManifest() {
	return readJson(`${ROOT}/package.json`);
}

/**
 * @returns {string[]}
 */
function trackedFiles() {
	return execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf-8' })
		.split('\n')
		.filter(Boolean)
		.filter((file) => file !== 'pnpm-lock.yaml');
}

/**
 * @returns {any}
 */
function declaredDependencies() {
	const manifest = readManifest();
	return { ...manifest.dependencies, ...manifest.devDependencies };
}

/** S1: every JSON config the toolchain consumes must parse. */
export function parseConfigs() {
	/** @type {string[]} */
	const failures = [];
	for (const file of ['biome.json', 'tsconfig.json', 'package.json']) {
		try {
			readJson(`${ROOT}/${file}`);
		} catch (error) {
			failures.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return failures;
}

/** S2: the lockfile's pnpm pin must match the packageManager field. */
export function checkLockfilePin() {
	const manifest = readManifest();
	const pinned = manifest.packageManager?.split('@')[1] ?? '';
	const match = readLockfile().match(
		/packageManagerDependencies:\s*\n\s+pnpm:\s*\n\s+specifier:\s*(\S+)\s*\n\s+version:\s*(\S+)/
	);
	const locked = match?.[2] ?? 'missing';
	if (locked !== pinned) {
		return [`lockfile pnpm pin ${locked} != package.json ${pinned}`];
	}
	return [];
}

/** S2: lockfile importer entries must exist, match specs, and satisfy versions. */
export function checkImporterVersions() {
	const declared = declaredDependencies();
	const lock = readLockfile();
	/** @type {string[]} */
	const failures = [];
	/** @type {Map<string, { specifier: string, version: string }>} */
	const found = new Map();
	// Only the dependencies/devDependencies sections: packageManagerDependencies
	// and configDependencies end in a capital-D "Dependencies" and never match.
	for (const block of lock.matchAll(/(?:dependencies|devDependencies):\n((?: {6}.*\n)*)/g)) {
		const lines = block[1] ?? '';
		for (const entry of lines.matchAll(
			/ {6}(')?([\w@./-]+)\1:\n {8}specifier: (.+)\n {8}version: (.+)/g
		)) {
			// Drop peer-dependency suffixes: "7.4.14(@types/node@26.6.11)" -> "7.4.14".
			const name = entry[2] ?? '';
			found.set(name, {
				specifier: entry[3] ?? '',
				version: (entry[4] ?? '').split('(')[0] ?? '',
			});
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
	let text = '';
	for (const file of trackedFiles()) {
		text += readFileSync(`${ROOT}/${file}`, 'utf-8');
	}
	const failures = [];
	for (const name of Object.keys(declaredDependencies())) {
		if (DEP_ALLOWLIST.has(name) || name.startsWith('@types/')) {
			continue;
		}
		if (!text.includes(name)) {
			failures.push(`${name}: no reference in tracked files`);
		}
	}
	return failures;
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
		const stderr = error instanceof Error ? error.message : String(error);
		return [`pnpm rejected workspace config or lockfile: ${stderr.trim()}`];
	}
}

/** S1: mise.lock must match mise.toml so CI's locked install succeeds. */
export function checkMiseLock() {
	try {
		execFileSync('mise', ['install', '--locked'], { cwd: ROOT, stdio: 'pipe' });
		return [];
	} catch (error) {
		const stderr = error instanceof Error ? error.message : String(error);
		return [`mise.lock out of sync with mise.toml: ${stderr.trim()}`];
	}
}

/** @type {Record<string, () => string[]>} */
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
