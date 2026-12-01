import { resolve, relative, isAbsolute, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
export const executionFlags = ['--pool=forks', '--maxWorkers=1'];

// The legacy CLI's filters are substring matches. Preserve the actual matching
// files, rather than assuming that a filename is an exact filter.
export function mergeTestFiles(explicit, related) {
  return [...new Set([...explicit, ...related])].sort();
}

export function repositoryTestPath(path, root = process.cwd()) {
  if (typeof path !== 'string' || !path) throw new Error('Invalid Vitest module ID');
  const rel = relative(root, resolve(root, path));
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Vitest module is outside the repository: ' + path);
  }
  return rel.split(sep).join('/');
}

export async function planFocusedTests(filters, sources) {
  if (!filters.length) throw new Error('Explicit smoke/domain test filters are required');
  // Vitest 4's documented Node API uses the same related-module graph as
  // its related command. The CLI has no equivalent related list command.
  const { createVitest } = await import('vitest/node');
  const ctx = await createVitest('test', {
    run: true, watch: false, passWithNoTests: true,
    pool: 'forks', maxWorkers: 1, related: sources,
  });
  try {
    if (ctx.projects.length !== 1) throw new Error('Multiple projects require the original separate CLI runs');
    const paths = specs => specs.map(spec => repositoryTestPath(spec.moduleId));
    const explicit = mergeTestFiles(paths(await ctx.globTestSpecifications(filters)), []);
    if (!explicit.length) throw new Error('Explicit filters selected no tests');
    const related = sources.length
      ? mergeTestFiles(paths(await ctx.getRelevantTestSpecifications()), [])
      : [];
    // An empty graph may be valid, but retain the original command in this
    // case rather than silently treating a potentially unresolved graph as empty.
    if (sources.length && !related.length) throw new Error('Related graph selected no files');
    const files = mergeTestFiles(explicit, related);
    const resolved = mergeTestFiles(paths(await ctx.globTestSpecifications(files)), []);
    if (JSON.stringify(resolved) !== JSON.stringify(files)) {
      throw new Error('Combined CLI filters do not resolve to the exact planned union');
    }
    return { explicit, related, files, duplicates: explicit.length + related.length - files.length };
  } finally {
    await ctx.close();
  }
}

export function runVitest(args) {
  const result = spawnSync(process.execPath, [cli, ...args, ...executionFlags], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Vitest failed: ' + (result.signal || result.status));
}

export async function runFocusedTests(filters, sources) {
  if (!filters.length) throw new Error('No focused tests selected');
  // A test-only or docs change already needs just one CLI invocation.
  if (!sources.length) {
    runVitest(['run', ...filters]);
    return;
  }
  let plan;
  try {
    plan = await planFocusedTests(filters, sources);
  } catch (error) {
    console.warn('Focused plan unavailable; preserving the two original runs:', error);
    runVitest(['run', ...filters]);
    runVitest(['related', ...sources, '--run', '--passWithNoTests']);
    return;
  }
  console.log(JSON.stringify({ focusedPlan: plan }));
  // Never retry through the fallback after a test assertion fails.
  runVitest(['run', ...plan.files]);
}
