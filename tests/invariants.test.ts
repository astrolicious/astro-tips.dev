import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	checkDeadDeps,
	checkImporterVersions,
	checkLockfilePin,
	checkMiseLock,
	parseConfigs,
} from '../scripts/check-invariants.mjs';

describe('repo invariants', () => {
	it('parses every JSON configuration the toolchain consumes', () => {
		assert.deepEqual(parseConfigs(), []);
	});

	it('keeps the lockfile pnpm pin in sync with packageManager', () => {
		assert.deepEqual(checkLockfilePin(), []);
	});

	it('keeps lockfile importer entries in sync with the manifest', () => {
		assert.deepEqual(checkImporterVersions(), []);
	});

	it('references every dependency in tracked files', () => {
		assert.deepEqual(checkDeadDeps(), []);
	});

	it('keeps mise.lock in sync with mise.toml', () => {
		assert.deepEqual(checkMiseLock(), []);
	});
});
