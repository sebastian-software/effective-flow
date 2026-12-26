// Shared test support for the pilot measurement helper: qualification files for portable Fast, and
// stored evidence of the removed native installations. The shipped helper refuses a new native run
// or gate observation, so a test reserves a portable one through the helper and rewrites its stored
// record into the bytes a native installation persisted. This module declares no test.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { canonicalizeJson } from '../../src/scripts/pilot-measurement-protocol.mjs';

export function writeQualification(t, records) {
  const directory = mkdtempSync(join(tmpdir(), 'effective-flow-pilot-qualification-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, 'fast-harness-qualification.json');
  writeFileSync(target, `${JSON.stringify({ schemaVersion: 1, records })}\n`);
  return target;
}

export function qualificationRecord(harnessFamily, outcome, identity) {
  return {
    installKind: 'portable',
    harnessFamily,
    outcome,
    hostVersion: outcome === 'qualified' ? '2.1' : null,
    probedOn: '2026-11-21',
    fastMappingIdentity: identity,
  };
}

// An installed qualification that admits portable Fast on Codex, the harness the fixtures report.
// Set it as `deps.harnessQualificationPath` before `begin-baseline`, which snapshots it.
export function writeQualifiedCodex(t) {
  return writeQualification(t, [qualificationRecord('codex', 'qualified', 'a'.repeat(64))]);
}

function rewrite(target, kind, change) {
  const stored = JSON.parse(readFileSync(target, 'utf8'));
  assert.equal(stored.kind, kind, 'only an open reservation can become a stored native record');
  writeFileSync(target, `${canonicalizeJson(change(stored))}\n`);
}

// Turns the open run at `target` into a stored native run. A packet of it stays reserved, or open
// once `start-packet` ran. A Fast packet, reserved in an `active` generation with a qualified
// harness, becomes a native Fast packet.
export function storeNativeRun(target) {
  rewrite(target, 'workflow-reservation', (stored) => ({ ...stored, installKind: 'native' }));
}

// Turns the open gate observation at `target` into a stored native one. The rewrite updates the
// file's modification time, from which the helper derives the observation's age.
export function storeNativeObservation(target) {
  rewrite(target, 'gate-observation-reservation', (stored) => ({
    ...stored,
    installKind: 'native',
  }));
}
