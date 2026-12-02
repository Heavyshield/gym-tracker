// Browser test runner. Open /tests/; results also in window.testResults.
// Reference values come from tests/expected.json, produced by an independent Python
// implementation (tests/compute_expected.py).

import { metricsTests } from './metrics.test.js';
import { modelTests } from './model.test.js';
import { progressTests } from './progress.test.js';
import { benchTests } from './bench.test.js';
import { reviewTests } from './review.test.js';
import { photosTests } from './photos.test.js';

const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, error: e.message }); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, msg) => assert(a === b, `${msg} : attendu ${JSON.stringify(b)}, reçu ${JSON.stringify(a)}`);

await metricsTests({ test, assert, eq });
await modelTests({ test, assert, eq });
await progressTests({ test, assert, eq });
await benchTests({ test, assert, eq });
await reviewTests({ test, assert, eq });
await photosTests({ test, assert, eq });

const failed = results.filter((r) => !r.ok);
window.testResults = { total: results.length, failed: failed.length, results };
document.title = failed.length ? `✗ ${failed.length} échec(s)` : `✓ ${results.length} tests`;
document.getElementById('out').innerHTML =
  `<p><strong>${results.length - failed.length} / ${results.length} réussis</strong></p><ul>` +
  results.map((r) => `<li>${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : ` — <code>${r.error}</code>`}</li>`).join('') + '</ul>';
