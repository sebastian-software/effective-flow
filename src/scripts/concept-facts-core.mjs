// Concept facts: the pure parse of a concept text's title, status marker and roadmap work
// packages (`shared/concept-contract.md`). A dependency-free leaf, so `overview` and `foundation`
// read the same status without either importing the other.

export const CONCEPT_STATUS = Object.freeze({
  '**Concept status:** Draft': 'draft',
  '**Concept status:** Elaborated': 'elaborated',
  '**Konzeptstatus:** Entwurf': 'draft',
  '**Konzeptstatus:** Ausgearbeitet': 'elaborated',
});
const CONCEPT_ROADMAP_HEADINGS = new Set([
  '## Roadmap and work packages',
  '## Roadmap und Arbeitspakete',
]);

// Title, status and work packages of a concept text. A work package is a top-level numbered item
// of the roadmap section; its handoff is the first inline code span on its `Handoff:` line.
export function conceptFacts(text) {
  const lines = String(text)
    .replace(/^﻿/, '')
    .split(/\r\n|\n|\r/);
  let title = null;
  const statuses = [];
  const packages = [];
  let inRoadmap = false;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (title === null && /^#\s+\S/.test(line)) title = line.replace(/^#\s+/, '').trim();
    if (line.startsWith('**Concept status:**') || line.startsWith('**Konzeptstatus:**')) {
      statuses.push(CONCEPT_STATUS[line.trimEnd()] ?? 'unclear');
    }
    if (/^##\s/.test(line)) {
      inRoadmap = CONCEPT_ROADMAP_HEADINGS.has(line.trimEnd());
      continue;
    }
    if (!inRoadmap) continue;
    const item = /^(\d+)\.\s+\S/.exec(line);
    if (item) {
      packages.push({ number: Number(item[1]), handoff: null });
      continue;
    }
    const handoff =
      /^\s+[-*]\s+(?:\*\*(?:Handoff|Übergabe):\*\*|(?:Handoff|Übergabe):)\s+`([^`]+)`/.exec(line);
    if (handoff && packages.length > 0 && packages.at(-1).handoff === null) {
      packages.at(-1).handoff = handoff[1];
    }
  }
  const status = statuses.length === 1 ? statuses[0] : 'unclear';
  return { title, status, packages };
}
