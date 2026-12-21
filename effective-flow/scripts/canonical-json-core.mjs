// Canonical JSON: the one deterministic serialization the approval digest
// (`plan-approval-core.mjs`), the capability requirement hash (`capability-specs-core.mjs`) and the
// requirement-delta payload (`requirement-deltas-core.mjs`) are computed over.
//
// A neutral module with no import of its own, so none of those three cores imports another just
// for this function: `plan-lint-core.mjs` reads requirement deltas, those read capability specs, and
// a hash helper inside `plan-approval-core.mjs` would close the cycle back to `plan-lint-core.mjs`.
// A change to the output of `canonicalJson` changes every digest and hash built on it, so it is a
// new serialization version of each, never an edit.

// The error a value JSON cannot represent exactly raises. `code` is `INVALID_INPUT`, the code every
// caller already reports for a malformed payload; a caller with its own error class rethrows it.
export class CanonicalJsonError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CanonicalJsonError';
    this.code = 'INVALID_INPUT';
  }
}

// Object keys in code-unit order at every depth, no insignificant whitespace, and only the values
// JSON represents exactly. `undefined`, functions, symbols, non-finite numbers and objects that are
// not plain are refused rather than dropped, so two values that differ never serialize alike.
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new CanonicalJsonError('payload holds a non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const keys = Object.keys(value).sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  throw new CanonicalJsonError('payload holds a value JSON cannot represent exactly');
}
