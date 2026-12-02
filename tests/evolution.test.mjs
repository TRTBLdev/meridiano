import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCompoundSessionBlock } from '../js/components/sessionsUi.js';
import { visibleRecords, duplicateVersion, strengthEntriesForLog, hasExecution } from '../js/utils/evolution.js';

for (const key of ['exercises', 'steps', 'items', 'blocks']) {
  test('versiones independientes de ' + key, () => {
    const original = { id: 'original', name: 'A', [key]: [{ id: 'p', familyId: 'f' }] };
    assert.deepEqual(visibleRecords([original]), [original]);
    original.status = 'archived';
    assert.deepEqual(visibleRecords([original]), []);
    assert.deepEqual(visibleRecords([original], true), [original]);
    const copy = duplicateVersion(original);
    assert.equal(copy.status, 'active');
    assert.equal(copy.name, 'A (copia)');
    assert.notEqual(copy.id, original.id);
    assert.notEqual(copy.id, duplicateVersion(original).id);
    assert.deepEqual(copy[key], original[key]);
    copy[key][0].id = 'nuevo';
    assert.equal(original[key][0].id, 'p');
    assert.equal(original.status, 'archived');
  });
}
test('protección de resultados directos, compuestos y heredados', () => {
  const entry = { exerciseId: 'x', familyId: 'f' };
  const direct = { type: 'strength', strengthResult: { entries: [entry] } };
  const compound = { type: 'compound', blocks: [{ module: 'strength', result: { entries: [entry] } }] };
  for (const log of [direct, compound]) {
    assert.deepEqual(strengthEntriesForLog(log), [entry]);
    assert.equal(hasExecution(log, 'x'), true);
    assert.equal(hasExecution(log, 'otro'), false);
  }
  entry.status = 'skipped';
  assert.equal(hasExecution(compound, 'x'), false);
  entry.status = 'completed';
  assert.equal(hasExecution(direct, 'x'), true);
});

test('un bloque conserva su preset archivado sin ofrecerlo como nueva selección', () => {
  const presets = { mobility: [
    { id: 'active', name: 'Activa' },
    { id: 'archived', name: 'Anterior', status: 'archived' }
  ] };
  const block = { module: 'mobility', nameOverride: 'Versión anterior', duration: 30 };
  const existing = renderCompoundSessionBlock({ ...block, presetId: 'archived' }, 0, 1, presets);
  assert.match(existing, /value="archived" selected disabled/);
  const replacement = renderCompoundSessionBlock({ ...block, presetId: 'active' }, 0, 1, presets);
  assert.doesNotMatch(replacement, /value="archived"/);
  assert.match(replacement, /value="active" selected/);
});
