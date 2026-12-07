// @ts-check
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {string} command
 * @param {string[]} args
 * @returns {void}
 */
function run(command, args) {
	execFileSync(command, args, { cwd: ROOT, stdio: 'inherit' });
}

/**
 * @param {string[]} args
 * @returns {string}
 */
function git(args) {
	return execFileSync('git', args, { cwd: ROOT, encoding: 'utf-8' }).trim();
}

/**
 * @returns {any}
 */
function readManifest() {
	return JSON.parse(readFileSync(`${ROOT}/package.json`, 'utf-8'));
}

/**
 * @param {any} manifest
 * @returns {void}
 */
function writeManifest(manifest) {
	writeFileSync(`${ROOT}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * A2: stage exactly the concern's files, commit, and assert the result.
 * @param {string} message
 * @param {string[]} paths
 * @returns {void}
 */
function commit(message, paths) {
	run('git', ['add', '--', ...paths]);
	const staged = git(['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
	const expected = [...paths].sort();
	if (JSON.stringify(staged.sort()) !== JSON.stringify(expected)) {
		throw new Error(`staged set mismatch: [${staged}] != [${expected}]`);
	}
	run('git', ['commit', '-m', message]);
	const subject = git(['log', '-1', '--pretty=%s']);
	if (subject !== message) {
		throw new Error(`commit subject mismatch: ${subject}`);
	}
	const dirty = git(['status', '--porcelain', '--', ...paths]);
	if (dirty !== '') {
		throw new Error(`paths still dirty after commit: ${dirty}`);
	}
}

/**
 * @param {string} name
 * @param {string} version
 * @param {boolean} dev
 * @returns {void}
 */
function bump(name, version, dev) {
	const manifest = readManifest();
	const section =
		manifest.dependencies?.[name] !== undefined
			? 'dependencies'
			: dev
				? 'devDependencies'
				: 'dependencies';
	manifest[section] ??= {};
	manifest[section][name] = version;
	writeManifest(manifest);
	run('pnpm', ['install']);
	commit(`chore(deps): update ${name} to ${version}`, ['package.json', 'pnpm-lock.yaml']);
}

/**
 * @param {string[]} names
 * @returns {void}
 */
function remove(names) {
	const manifest = readManifest();
	for (const name of names) {
		delete manifest.dependencies?.[name];
		delete manifest.devDependencies?.[name];
	}
	writeManifest(manifest);
	run('pnpm', ['install']);
	commit(`chore(deps): remove ${names.join(', ')}`, ['package.json', 'pnpm-lock.yaml']);
}

/**
 * @param {string} version
 * @returns {void}
 */
function pinPnpm(version) {
	const manifest = readManifest();
	manifest.packageManager = `pnpm@${version}`;
	writeManifest(manifest);
	const mise = readFileSync(`${ROOT}/mise.toml`, 'utf-8');
	writeFileSync(`${ROOT}/mise.toml`, mise.replace(/pnpm = "[^"]+"/, `pnpm = "${version}"`));
	run('mise', ['install']);
	run('pnpm', ['install']);
	commit(`chore(deps): update pnpm to ${version}`, [
		'package.json',
		'mise.toml',
		'mise.lock',
		'pnpm-lock.yaml',
	]);
}

const [command, ...args] = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith('--'));
const positional = args.filter((arg) => !arg.startsWith('--'));
const spec = positional[0];

if (command === 'bump' && spec !== undefined && spec.includes('@')) {
	const name = spec.slice(0, spec.lastIndexOf('@'));
	const version = spec.slice(spec.lastIndexOf('@') + 1);
	bump(name, version, flags.includes('--dev'));
} else if (command === 'remove' && positional.length > 0) {
	remove(positional);
} else if (command === 'pm' && spec !== undefined) {
	pinPnpm(spec);
} else {
	console.error(
		'usage: node scripts/deps.mjs <bump pkg@version [--dev] | remove pkg... | pm version>'
	);
	process.exitCode = 1;
}
