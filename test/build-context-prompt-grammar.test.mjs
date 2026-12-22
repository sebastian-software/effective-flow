import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCENARIOS } from '../evals/build-context/scenario-registry.mjs';
import { promptTemplate, renderPrompt } from '../evals/_scaffold/prompt.mjs';

// Invariant: every registered scenario renders with the shared grammar and retains the review assignment.
for (const scenario of SCENARIOS) {
  test(`build-context prompt renders: ${scenario}`, () => {
    const template = promptTemplate(
      new URL(`../evals/build-context/scenarios/${scenario}.md`, import.meta.url),
    );
    const prompt = renderPrompt(template, { skillRoot: '/skill', projectRoot: '/fixture' });
    assert.match(
      prompt,
      /resolve `\.\.\/review-input\/assignment\.txt` against the initial fixture root/,
    );
    assert.match(prompt, /read the host assignment and the complete reviewed files/);
  });
}
