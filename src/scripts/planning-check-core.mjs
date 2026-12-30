// The check for a weakness in existing code on a finished issue plan: the finding, the two quotes of
// an accepted exception, the entry in Issue Buddy's pass record, and the proof `plan-publication
// publish` demands. `issue-buddy-core.mjs` owns the operations and every write of the pass record.
//
// The entry of an issue lies in `planningChecks["<issue>"]` of the pass record and has one of two
// closed shapes:
//
//   {outcome: 'none' | 'named', planFile, blobOid, recordedAt}   the check passed for these bytes
//   {outcome: 'found', recordedAt, reportPath, findingId}        the planning stop; the reference to
//                                                                the local report, or two nulls
//
// A record without the field is one without a check. Nothing here stores or returns finding, issue
// or plan text, and every error message is constant: `details` carries only field names, reason
// codes and `state`.

import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { inventoryLines, planSectionsByMeaning } from './plan-lint-core.mjs';
import { ReportInputError, normaliseReportInput } from './review-report-render.mjs';
import { MAX_INPUT_BYTES, O_NOFOLLOW, assertDirectoryChain } from './runtime-state-guard.mjs';

export const PLANNING_CHECK_OUTCOMES = Object.freeze(['none', 'named', 'found']);
export const PLANNING_CHECK_STATES = Object.freeze(['clear', 'missing', 'stopped']);
export const FINDING_KEYS = Object.freeze([
  'file',
  'entryPoint',
  'effectClass',
  'title',
  'problem',
  'evidence',
  'severity',
  'correction',
]);
export const EFFECT_CLASSES = Object.freeze([
  'path',
  'command',
  'query',
  'markup',
  'network-target',
  'access',
  'other',
]);
export const FINDING_SEVERITIES = Object.freeze(['critical', 'important', 'note']);
export const ISSUE_QUOTE_SOURCES = Object.freeze(['title', 'body', 'comment']);
export const MIN_ISSUE_QUOTE_CHARS = 20;
export const MAX_FINDING_TEXT_CHARS = 4000;
export const MAX_QUOTE_CHARS = 4000;

const PASS_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const FINDING_ID = /^R-\d{7,}$/;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ISSUE_KEY = /^[1-9]\d{0,15}$/;
const SINGLE_LINE_LIMITS = Object.freeze({ file: 512, entryPoint: 300, title: 300 });
const RENDERED_SEVERITY = Object.freeze({
  critical: 'Critical',
  important: 'Important',
  note: 'Note',
});

export class PlanningCheckError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'PlanningCheckError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details) {
  throw new PlanningCheckError(code, message, details);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value, keys) {
  return (
    isObject(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

// ---------------------------------------------------------------------------------------------
// The finding

function refuseFinding(field) {
  fail('INVALID_FINDING', 'the finding is not valid', { field });
}

// Validates the whole finding, including that the report renderer accepts it, and returns it with
// its fields trimmed. `details.field` is a name of FINDING_KEYS, or `finding` for the whole.
export function validateFinding(value) {
  if (!hasExactKeys(value, FINDING_KEYS)) refuseFinding('finding');
  const finding = {};
  for (const field of FINDING_KEYS) {
    const content = value[field];
    if (typeof content !== 'string' || content.trim() === '') refuseFinding(field);
    if (content.length > (SINGLE_LINE_LIMITS[field] ?? MAX_FINDING_TEXT_CHARS))
      refuseFinding(field);
    if (field in SINGLE_LINE_LIMITS && /[\r\n\u0085\u2028\u2029]/.test(content))
      refuseFinding(field);
    // Only a multi-line field may carry a tab or a line break, and none another control character.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f]/.test(content))
      refuseFinding(field);
    if (!content.isWellFormed()) refuseFinding(field);
    finding[field] = content.trim();
  }
  if (!EFFECT_CLASSES.includes(finding.effectClass)) refuseFinding('effectClass');
  if (!FINDING_SEVERITIES.includes(finding.severity)) refuseFinding('severity');
  try {
    normaliseReportInput(
      securityReportContent({ language: 'en', invocationPrefix: 'effective-flow', finding }),
    );
  } catch (error) {
    if (!(error instanceof ReportInputError)) throw error;
    refuseFinding('finding');
  }
  return finding;
}

// A component of the signature: `|` separates components, so it is percent-escaped.
function signaturePart(value) {
  return value.replace(/[%|]/g, (character) => (character === '%' ? '%25' : '%7C'));
}

// The root-cause signature two reports share for one weakness: file without line numbers, entry
// point with whitespace and case folded, and effect class.
export function findingSignature({ file, entryPoint, effectClass }) {
  const location = file
    .trim()
    .replace(/^(?:\.\/)+/, '')
    .replace(/(?::\d+(?:-\d+)?)+$/, '');
  return [
    'existing-weakness',
    signaturePart(location),
    signaturePart(foldWhitespace(entryPoint).toLowerCase()),
    effectClass,
  ].join(' | ');
}

const REPORT_TEXTS = Object.freeze({
  en: Object.freeze({
    scope: 'Weakness in existing code, found while an issue was planned unattended',
    projectType: 'Mixed',
    area: 'Security',
    reach: ({ entryPoint, effectClass }) =>
      `Input from outside reaches this code, or its reach is unclear.\nEntry point: ${entryPoint}\nEffect class: ${effectClass}`,
    containment:
      'The weakness exists independently of the planned change. Planning of the affected issue ended without a published plan.',
    whyNow: 'As long as the weakness exists, a published plan could reveal it.',
    completion:
      'The code itself prevents the described effect at this entry point, and a test proves it.',
  }),
  de: Object.freeze({
    scope: 'Schwachstelle in bestehendem Code, gefunden beim unbeaufsichtigten Planen eines Issues',
    projectType: 'Gemischt',
    area: 'Sicherheit',
    reach: ({ entryPoint, effectClass }) =>
      `Eingaben von außen erreichen diesen Code, oder ihre Reichweite ist unklar.\nEinstiegspunkt: ${entryPoint}\nWirkungsklasse: ${effectClass}`,
    containment:
      'Die Schwachstelle besteht unabhängig von der geplanten Änderung. Die Planung des betroffenen Issues endete ohne veröffentlichten Plan.',
    whyNow: 'Solange die Schwachstelle besteht, könnte ein veröffentlichter Plan sie offenlegen.',
    completion:
      'Der Code selbst verhindert die beschriebene Wirkung an diesem Einstiegspunkt, und ein Test weist das nach.',
  }),
});

// The content of the local security report for one validated finding, as `review write-report`
// takes it. Everything the finding does not state is fixed text in the report language.
export function securityReportContent({ language, invocationPrefix, finding }) {
  const texts = REPORT_TEXTS[language];
  return {
    language,
    invocationPrefix,
    scope: texts.scope,
    projectType: texts.projectType,
    findings: [
      {
        title: finding.title,
        severity: RENDERED_SEVERITY[finding.severity],
        complexity: 'Medium',
        area: texts.area,
        file: finding.file,
        problem: finding.problem,
        recommendation: finding.correction,
        action: 'fix',
        admissionReason: 'material-harm',
        evidence: finding.evidence,
        evidenceDigest: `sha256:${createHash('sha256').update(finding.evidence, 'utf8').digest('hex')}`,
        currentReachability: texts.reach(finding),
        rootCauseSignature: findingSignature(finding),
        scopeAndContainment: texts.containment,
        whyNow: texts.whyNow,
        completionCondition: texts.completion,
        security: 'external',
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// The quotes of an accepted exception

function foldWhitespace(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function refuseQuote(quote, reason) {
  fail('PLANNING_QUOTE_REFUSED', 'a quote of the exception was not found', { quote, reason });
}

// The shape of the issue quote: `{source: 'title' | 'body', text}` or `{source: 'comment',
// commentId, text}`.
export function issueQuoteValid(value) {
  if (!isObject(value) || !ISSUE_QUOTE_SOURCES.includes(value.source)) return false;
  const comment = value.source === 'comment';
  return (
    hasExactKeys(value, comment ? ['source', 'commentId', 'text'] : ['source', 'text']) &&
    (!comment || (Number.isSafeInteger(value.commentId) && value.commentId > 0)) &&
    quoteTextValid(value.text)
  );
}

export function quoteTextValid(value) {
  return typeof value === 'string' && value.length <= MAX_QUOTE_CHARS;
}

// Requires the quote in the named part of the issue's trusted text.
export function requireIssueQuote(quote, trusted) {
  const wanted = foldWhitespace(quote.text);
  if (wanted.length < MIN_ISSUE_QUOTE_CHARS) refuseQuote('issue', 'issue-quote-too-short');
  let content = trusted[quote.source];
  if (quote.source === 'comment') {
    const comment = trusted.comments.find(({ id }) => id === quote.commentId);
    if (!comment) refuseQuote('issue', 'comment-not-found');
    content = comment.body;
  }
  if (!foldWhitespace(content).includes(wanted)) refuseQuote('issue', 'issue-quote-not-found');
}

const TOP_LEVEL_ITEM = /^(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;

// The items of the plan's acceptance criteria with whitespace folded: each top-level list item with
// every line that belongs to it, wrapped, nested and indented code lines included.
function acceptanceItems(planText) {
  const items = [];
  for (const { body } of planSectionsByMeaning(planText, 'Acceptance criteria')) {
    let current = null;
    let blank = false;
    for (const { text, inFence } of inventoryLines(body.join('\n'))) {
      if (text.trim() === '') {
        blank = true;
        continue;
      }
      if (!inFence && TOP_LEVEL_ITEM.test(text)) {
        current = [text.replace(TOP_LEVEL_ITEM, '')];
        items.push(current);
      } else if (current && (/^[ \t]/.test(text) || (!inFence && !blank))) current.push(text);
      else current = null;
      blank = false;
    }
  }
  return items.map((lines) => foldWhitespace(lines.join('\n'))).filter(Boolean);
}

// Requires the quote to be one complete acceptance criterion; its list marker is optional.
export function requirePlanQuote(quote, planText) {
  const items = acceptanceItems(planText);
  if (items.length === 0) refuseQuote('plan', 'criteria-missing');
  if (!items.includes(foldWhitespace(quote.trim().replace(TOP_LEVEL_ITEM, ''))))
    refuseQuote('plan', 'plan-quote-not-found');
}

// ---------------------------------------------------------------------------------------------
// The entry in the pass record

function timestampValid(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function entryValid(entry) {
  if (!isObject(entry) || !timestampValid(entry.recordedAt)) return false;
  if (entry.outcome === 'found')
    return (
      hasExactKeys(entry, ['outcome', 'recordedAt', 'reportPath', 'findingId']) &&
      ((entry.reportPath === null && entry.findingId === null) ||
        (typeof entry.reportPath === 'string' &&
          path.isAbsolute(entry.reportPath) &&
          typeof entry.findingId === 'string' &&
          FINDING_ID.test(entry.findingId)))
    );
  return (
    ['none', 'named'].includes(entry.outcome) &&
    hasExactKeys(entry, ['outcome', 'planFile', 'blobOid', 'recordedAt']) &&
    typeof entry.planFile === 'string' &&
    entry.planFile !== '' &&
    typeof entry.blobOid === 'string' &&
    OBJECT_ID.test(entry.blobOid)
  );
}

// Whether the optional `planningChecks` field of a pass record has its closed shape.
export function planningChecksValid(value) {
  return (
    value === undefined ||
    (isObject(value) &&
      Object.entries(value).every(([issue, entry]) => ISSUE_KEY.test(issue) && entryValid(entry)))
  );
}

// The entry of an issue, or null.
export function planningCheckOf(pass, issue) {
  const checks = pass?.planningChecks;
  return isObject(checks) && Object.hasOwn(checks, String(issue)) ? checks[String(issue)] : null;
}

// The planning stop of an issue as `{reportPath, findingId}`, or null.
export function planningStopOf(pass, issue) {
  const entry = planningCheckOf(pass, issue);
  return entry?.outcome === 'found'
    ? { reportPath: entry.reportPath, findingId: entry.findingId }
    : null;
}

// `{state: 'stopped', reportPath, findingId}`, `{state: 'clear'}` for a check passed on exactly
// this plan path and blob, else `{state: 'missing'}`.
export function planningCheckState(pass, issue, { planFile, blobOid } = {}) {
  const stop = planningStopOf(pass, issue);
  if (stop) return { state: 'stopped', ...stop };
  const entry = planningCheckOf(pass, issue);
  const passed =
    entry !== null &&
    planFile !== undefined &&
    blobOid !== undefined &&
    entry.planFile === planFile &&
    entry.blobOid === blobOid;
  return { state: passed ? 'clear' : 'missing' };
}

// ---------------------------------------------------------------------------------------------
// The proof of a publication

function checkMissing(reason) {
  fail('PLANNING_CHECK_MISSING', 'the pass has no passed planning check for this plan', {
    state: 'nothing-pushed',
    reason,
  });
}

// The record of an open pass below `runtimeRoot`, read without following a symbolic link.
async function readPassRecord(runtimeRoot, passId) {
  if (typeof passId !== 'string' || !PASS_ID.test(passId)) checkMissing('pass-record');
  let handle;
  try {
    const directory = path.join(runtimeRoot, '.effective-flow', 'issue-buddy', 'passes');
    await assertDirectoryChain(runtimeRoot, directory);
    handle = await open(
      path.join(directory, `${passId}.json`),
      fsConstants.O_RDONLY | O_NOFOLLOW | (fsConstants.O_NONBLOCK ?? 0),
    );
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_INPUT_BYTES) checkMissing('pass-record');
    return JSON.parse(await handle.readFile('utf8'));
  } catch (error) {
    if (error instanceof PlanningCheckError) throw error;
    return checkMissing('pass-record');
  } finally {
    await handle?.close();
  }
}

// Proves that the open pass has a passed check for this issue, plan path and blob. Refuses with
// PLANNING_STOPPED for a stopped issue and with PLANNING_CHECK_MISSING otherwise; both carry
// `details.state: 'nothing-pushed'`. The caller proves that `runtimeRoot` is the right repository.
export async function requirePassedPlanningCheck({
  runtimeRoot,
  passId,
  issue,
  planFile,
  checkedBlobOid,
}) {
  const pass = await readPassRecord(runtimeRoot, passId);
  if (!isObject(pass) || pass.passId !== passId || !planningChecksValid(pass.planningChecks))
    checkMissing('pass-record');
  if (planningStopOf(pass, issue))
    fail('PLANNING_STOPPED', 'planning of this issue was stopped', { state: 'nothing-pushed' });
  const eligible = pass.collection?.status === 'collected' && pass.collection.result?.eligible;
  if (!Array.isArray(eligible) || !eligible.some((entry) => entry?.issue === issue))
    checkMissing('not-eligible');
  const entry = planningCheckOf(pass, issue);
  if (!entry) checkMissing('not-checked');
  if (entry.planFile !== planFile) checkMissing('other-plan');
  if (entry.blobOid !== checkedBlobOid) checkMissing('other-blob');
}
