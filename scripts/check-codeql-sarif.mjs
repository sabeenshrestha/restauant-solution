import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

class GateError extends Error {}

function fail(message) {
  throw new GateError(message);
}

function selectRule(run, result) {
  const { driver, extensions = [] } = run.tool ?? {};
  if (!driver || !Array.isArray(extensions)) fail('Invalid SARIF tool components');
  const components = [driver, ...extensions];
  const reference = result.rule ?? {};
  const id = result.ruleId ?? reference.id;
  if (result.ruleId && reference.id && result.ruleId !== reference.id) fail('Conflicting SARIF rule identifiers');
  let selected = components;
  const component = reference.toolComponent;
  if (component) {
    if (Number.isInteger(component.index) && component.index >= 0) {
      if (!extensions[component.index]) fail('Unknown SARIF tool extension');
      selected = [extensions[component.index]];
    }
    if (component.name) selected = selected.filter(value => value.name === component.name);
    if (component.guid) selected = selected.filter(value => value.guid === component.guid);
    if (selected.length !== 1) fail('Ambiguous SARIF tool component');
  }
  const index = reference.index ?? result.ruleIndex;
  // CodeQL may provide rules in extensions instead of the driver. Resolve by
  // explicit component, GUID or unique ID, and cross-check any supplied index.
  let candidates = selected.flatMap(value => (value.rules ?? []).map((rule, i) => ({ rule, i })));
  if (id) candidates = candidates.filter(value => value.rule.id === id);
  if (reference.guid) candidates = candidates.filter(value => value.rule.guid === reference.guid);
  if (Number.isInteger(index) && index >= 0) candidates = candidates.filter(value => value.i === index);
  if (!id && !reference.guid && !(component && Number.isInteger(index) && index >= 0)) fail('Missing SARIF rule identity');
  if (candidates.length !== 1) fail('Missing or ambiguous SARIF rule metadata');
  return candidates[0].rule;
}

export function assessSarif(documents) {
  let runs = 0;
  let findings = 0;
  let blocked = 0;
  if (!documents.length) fail('CodeQL produced no SARIF results');
  for (const document of documents) {
    if (document.version !== '2.1.0' || !Array.isArray(document.runs)) fail('Invalid SARIF document');
    for (const run of document.runs) {
      if (!Array.isArray(run.results) || !run.tool?.driver) fail('Incomplete CodeQL analysis run');
      runs++;
      for (const result of run.results) {
        findings++;
        const rule = selectRule(run, result);
        const severity = rule.properties?.['security-severity'];
        const level = result.level ?? rule.defaultConfiguration?.level;
        if (severity !== undefined && severity !== null) {
          const score = typeof severity === 'string' && severity.trim() === '' ? NaN : Number(severity);
          if (!['number', 'string'].includes(typeof severity) || !Number.isFinite(score) || score < 0 || score > 10) fail('Invalid SARIF security severity');
          if (score >= 7) blocked++;
        } else {
          // SARIF result/defaultConfiguration level defaults to warning.
          if (level !== undefined && !['error', 'warning', 'note', 'none'].includes(level)) fail('Invalid SARIF result level');
          if (level === 'error') blocked++;
        }
      }
    }
  }
  if (!runs) fail('CodeQL produced no analysis runs');
  return { runs, findings, blocked };
}

function readSarif(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return readSarif(path);
    return entry.isFile() && entry.name.endsWith('.sarif') ? [JSON.parse(readFileSync(path, 'utf8'))] : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) fail('Missing CodeQL SARIF directory');
    const { runs, findings, blocked } = assessSarif(readSarif(process.argv[2]));
    console.log(`CodeQL: ${runs} run(s); ${findings} finding(s); ${blocked} high/critical or error finding(s)`);
    process.exitCode = blocked ? 1 : 0;
  } catch (error) {
    // No raw SARIF result content is logged.
    console.error(error instanceof GateError ? error.message : 'Unable to read or interpret CodeQL SARIF');
    process.exitCode = 1;
  }
}
