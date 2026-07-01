#!/usr/bin/env node

import { readFile } from 'node:fs/promises';

function printUsage() {
  console.error(
    'Usage: node scripts/semantic-memory-eval.mjs --cases <cases.json> --results <results.json> [--k <number>]',
  );
  console.error('  cases.json: [{ "id": "case-1", "query": "...", "expectedIds": ["doc-1"] }]');
  console.error('  results.json: { "case-1": [{ "id": "doc-1" }], "query text": [{ "id": "doc-1" }] }');
}

function parseArgs(argv) {
  const options = { k: 5 };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];

    if (arg === '--cases' && value) {
      options.casesPath = value;
      index += 1;
      continue;
    }

    if (arg === '--results' && value) {
      options.resultsPath = value;
      index += 1;
      continue;
    }

    if (arg === '--k' && value) {
      options.k = Number(value);
      index += 1;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    throw new Error(`Unknown or incomplete argument: ${arg}`);
  }

  return options;
}

function normalizeCases(rawCases) {
  if (!Array.isArray(rawCases)) {
    throw new Error('Cases JSON must be an array.');
  }

  return rawCases.map((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Case at index ${index} must be an object.`);
    }

    const { id, query, expectedIds } = entry;
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error(`Case at index ${index} must have a non-empty string id.`);
    }
    if (typeof query !== 'string') {
      throw new Error(`Case ${id} must have a string query.`);
    }
    if (!Array.isArray(expectedIds) || expectedIds.some((value) => typeof value !== 'string')) {
      throw new Error(`Case ${id} must have expectedIds: string[].`);
    }

    return { id, query, expectedIds };
  });
}

function normalizeResults(rawResults) {
  if (!rawResults || typeof rawResults !== 'object' || Array.isArray(rawResults)) {
    throw new Error('Results JSON must be an object keyed by case id or query.');
  }

  return rawResults;
}

function evaluateSemanticMemoryRecall({ cases, k, lookupResults }) {
  const normalizedK = Math.max(1, Math.floor(k));
  let hits = 0;
  let possibleHits = 0;

  for (const evaluationCase of cases) {
    const expected = new Set(evaluationCase.expectedIds);
    if (expected.size === 0) continue;

    possibleHits += Math.min(expected.size, normalizedK);
    const results = lookupResults(evaluationCase).slice(0, normalizedK);
    for (const result of results) {
      if (result && typeof result.id === 'string' && expected.has(result.id)) {
        hits += 1;
      }
    }
  }

  return {
    k: normalizedK,
    cases: cases.length,
    hits,
    possibleHits,
    recallAtK: possibleHits === 0 ? 0 : hits / possibleHits,
  };
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.casesPath || !options.resultsPath) {
    printUsage();
    process.exitCode = options.help ? 0 : 1;
    return;
  }

  if (!Number.isFinite(options.k)) {
    throw new Error('--k must be a finite number.');
  }

  const cases = normalizeCases(await readJson(options.casesPath));
  const resultsByKey = normalizeResults(await readJson(options.resultsPath));

  const summary = evaluateSemanticMemoryRecall({
    cases,
    k: options.k,
    lookupResults: (evaluationCase) => {
      const results = resultsByKey[evaluationCase.id] ?? resultsByKey[evaluationCase.query] ?? [];
      if (!Array.isArray(results)) {
        throw new Error(`Results for case ${evaluationCase.id} must be an array.`);
      }
      return results;
    },
  });

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
