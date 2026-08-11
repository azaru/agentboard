#!/usr/bin/env node

import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const jsonPath = resolve(root, 'architecture.json');
const htmlPath = resolve(root, 'architecture.html');
const checkOnly = process.argv.includes('--check');

const forbiddenPatterns = [
  /\bcli\b/i,
  /packages\/server\/public/i,
  /\bapp\.js\b/i,
  /\bsse\b/i,
  /\btasks?\b/i,
  /\bruns?\b/i,
  /\bworkflow\b/i,
  /\bmemory\b/i,
  /\bevents?\b/i,
  /\bwebhooks?\b/i,
  /\bpr automation\b/i,
  /\bmanaged agent fleet\b/i,
  /\bpgvector\b/i,
  /\bsingle repo(?:sitory)?\b/i,
];

function fail(message) {
  throw new Error(`[architecture] ${message}`);
}

function requireString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) fail(`${label} must be a non-empty string`);
  return value;
}

function requireArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function assertUnique(values, label) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) fail(`${label} contains duplicate '${value}'`);
    seen.add(value);
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function assertPath(relativePath, label) {
  requireString(relativePath, label);
  try {
    await stat(resolve(root, relativePath));
  } catch {
    fail(`${label} points to missing path '${relativePath}'`);
  }
}

function assertNoForbiddenText(value, label) {
  const text = JSON.stringify(value);
  const match = forbiddenPatterns.find((pattern) => pattern.test(text));
  if (match) fail(`${label} contains a removed surface matching ${match}`);
}

async function readCanonicalData() {
  let data;
  try {
    data = JSON.parse(await readFile(jsonPath, 'utf8'));
  } catch (error) {
    fail(`cannot parse architecture.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  await validateData(data);
  assertNoForbiddenText(data, 'architecture.json');
  return data;
}

async function validateData(data) {
  if (data?.schemaVersion !== '2.0.0') fail('schemaVersion must be 2.0.0');
  if (data?.document?.canonicalFile !== 'architecture.json') fail('document.canonicalFile must be architecture.json');
  if (data?.document?.htmlProjection !== 'architecture.html') fail('document.htmlProjection must be architecture.html');
  if (data?.document?.sourceRevision !== 'product-reset architecture baseline') fail('sourceRevision must use the stable baseline label');
  if (data?.system?.apiPrefix !== '/v1' || data?.system?.controlPlaneUi !== '/ui/') fail('system prefixes do not match the public contract');

  const layers = requireArray(data.layers, 'layers');
  const layerIds = layers.map((layer) => requireString(layer.id, 'layer.id'));
  assertUnique(layerIds, 'layer ids');

  const components = requireArray(data.components, 'components');
  const componentIds = components.map((component) => requireString(component.id, 'component.id'));
  assertUnique(componentIds, 'component ids');
  const componentSet = new Set(componentIds);
  for (const component of components) {
    if (!layerIds.includes(component.layer)) fail(`component '${component.id}' references unknown layer '${component.layer}'`);
    requireString(component.name, `component '${component.id}' name`);
    requireArray(component.responsibilities, `component '${component.id}' responsibilities`);
    if (component.path !== null) await assertPath(component.path, `component '${component.id}' path`);
  }

  const routes = requireArray(data.routes, 'routes');
  const routeIds = routes.map((route) => requireString(route.id, 'route.id'));
  assertUnique(routeIds, 'route ids');
  for (const route of routes) {
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(route.method)) fail(`route '${route.id}' has unsupported method '${route.method}'`);
    requireString(route.path, `route '${route.id}' path`);
    if (!route.path.startsWith('/') || route.path.includes(' ')) fail(`route '${route.id}' path is not normalized`);
    if (!componentSet.has(route.owner)) fail(`route '${route.id}' references unknown owner '${route.owner}'`);
    if (!componentSet.has(route.consumer)) fail(`route '${route.id}' references unknown consumer '${route.consumer}'`);
    await assertPath(route.source, `route '${route.id}' source`);
    const source = await readFile(resolve(root, route.source), 'utf8');
    if (!source.includes(route.path)) fail(`route '${route.id}' path is absent from ${route.source}`);
  }

  const boundaries = requireArray(data.providerBoundaries, 'providerBoundaries');
  assertUnique(boundaries.map((boundary) => requireString(boundary.id, 'provider boundary id')), 'provider boundary ids');
  for (const boundary of boundaries) {
    if (!componentSet.has(boundary.component)) fail(`provider boundary '${boundary.id}' references unknown component`);
    requireArray(boundary.reads, `provider boundary '${boundary.id}' reads`);
    requireArray(boundary.writes, `provider boundary '${boundary.id}' writes`);
  }

  const persistence = data.persistence;
  if (!persistence || persistence.database !== 'postgres') fail('persistence.database must be postgres');
  if (persistence.tableCount !== 13) fail('persistence.tableCount must be 13');
  await assertPath(persistence.migration, 'persistence.migration');
  const tables = requireArray(persistence.tables, 'persistence.tables');
  if (tables.length !== 13) fail(`persistence.tables must contain 13 tables, got ${tables.length}`);
  assertUnique(tables.map((table) => requireString(table.name, 'table.name')), 'table names');
  const migrationContents = new Map();
  for (const table of tables) {
    requireString(table.purpose, `table '${table.name}' purpose`);
    await assertPath(table.migration, `table '${table.name}' migration`);
    if (!migrationContents.has(table.migration)) {
      migrationContents.set(table.migration, await readFile(resolve(root, table.migration), 'utf8'));
    }
    const migration = migrationContents.get(table.migration);
    const tablePattern = new RegExp(`\\bcreate\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${escapeRegExp(table.name)}\\b`, 'i');
    if (!tablePattern.test(migration)) fail(`table '${table.name}' is absent from ${table.migration}`);
  }

  const relationships = requireArray(data.relationships, 'relationships');
  assertUnique(relationships.map((relationship) => requireString(relationship.id, 'relationship.id')), 'relationship ids');
  for (const relationship of relationships) {
    if (!componentSet.has(relationship.from)) fail(`relationship '${relationship.id}' has unknown from component`);
    if (!componentSet.has(relationship.to)) fail(`relationship '${relationship.id}' has unknown to component`);
  }

  const flows = requireArray(data.flows, 'flows');
  assertUnique(flows.map((flow) => requireString(flow.id, 'flow.id')), 'flow ids');
  for (const flow of flows) {
    for (const participant of requireArray(flow.participants, `flow '${flow.id}' participants`)) {
      if (!componentSet.has(participant)) fail(`flow '${flow.id}' references unknown participant '${participant}'`);
    }
    requireArray(flow.steps, `flow '${flow.id}' steps`);
  }

  const verification = data.verification;
  requireString(verification.renderer, 'verification.renderer');
  await assertPath(verification.renderer, 'verification.renderer');
  for (const sourcePath of requireArray(verification.sourcePaths, 'verification.sourcePaths')) {
    await assertPath(sourcePath, 'verification.sourcePath');
  }
}

function embeddedPayload(html) {
  const marker = '<script id="architecture-data" type="application/json">';
  const start = html.indexOf(marker);
  if (start < 0) fail('architecture.html is missing #architecture-data');
  const payloadStart = start + marker.length;
  const end = html.indexOf('</script>', payloadStart);
  if (end < 0) fail('architecture.html has an unterminated #architecture-data script');
  return {
    start,
    payloadStart,
    end,
    payload: html.slice(payloadStart, end),
    marker,
  };
}

async function main() {
  const data = await readCanonicalData();
  const html = await readFile(htmlPath, 'utf8');
  assertNoForbiddenText(html, 'architecture.html');
  const embedded = embeddedPayload(html);
  let current;
  try {
    current = JSON.parse(embedded.payload);
  } catch (error) {
    fail(`embedded architecture data is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const canonicalPayload = JSON.stringify(data);
  if (JSON.stringify(current) !== canonicalPayload) {
    if (checkOnly) fail('architecture.html does not project architecture.json; run node scripts/render-architecture.mjs');
    const nextHtml = html.slice(0, embedded.payloadStart) + canonicalPayload + html.slice(embedded.end);
    await writeFile(htmlPath, nextHtml);
    console.log('Rendered architecture.html from architecture.json');
    return;
  }
  if (checkOnly) {
    console.log('Architecture JSON and HTML projection are in sync');
    return;
  }
  console.log('Architecture JSON and HTML projection are already in sync');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
