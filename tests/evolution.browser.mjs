// Ejecutar en un origen local de pruebas con un contexto de navegador vacío.
import { openDB, getAllData, putData, importDatabase, removeStrengthExercise, cleanupDuplicate5kgExercises } from '../js/db.js';
import { renderStrengthManager } from '../js/components/strengthManager.js';
import { renderMobilityScreen } from '../js/components/mobility.js';
import { renderYogaScreen } from '../js/components/yoga.js';
import { renderSessionsScreen } from '../js/components/sessions.js';
import { renderProgressScreen } from '../js/components/progress.js';

export async function verifyEvolution() {
  if ((await indexedDB.databases()).some(database => database.name === 'meridiano_db')) {
    throw new Error('La prueba requiere un contexto vacío.');
  }
  const db = await openDB();
  const host = document.body.appendChild(document.createElement('main'));
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const strengthId = 'str-sentadilla-pelota-5kg';
  const logs = [
    { id: 1, type: 'strength', date: '2025-01-01', strengthResult: { entries: [{ exerciseId: strengthId, actualValue: 7, status: 'completed' }] } },
    { id: 2, type: 'compound', date: '2025-01-02', blocks: [{ module: 'strength', result: { entries: [{ exerciseId: strengthId, actualValue: 9, familyId: 'family-test' }] } }] }
  ];
  for (const log of logs) await putData(db, 'sessions_log', log);
  const packs = [
    { movement_families: [{ id: 'family-test', category: 'strength', name: 'Test', metric: 'reps' }],
      strength_exercises: [{ id: strengthId, name: 'Ejercicio', mode: 'reps', familyId: 'family-test', focus: 'Prueba', preparation: 'Prueba', execution: 'Prueba' }],
      strength_circuits: [{ id: 'str', name: 'Fuerza', description: 'Circuito de prueba', trackingMode: 'duration', rounds: 1, restBetweenRounds: 0, restBetweenExercises: 0,
        exercises: [{ exerciseId: strengthId, durationOverride: 30 }] }] },
    { mobility_exercises: [{ id: 'ex', name: 'Movimiento', defaultMode: 'hold', defaultTarget: 5, side: 'none', category: 'motor_control' }],
      mobility_routines: [{ id: 'mob', name: 'Movilidad', steps: [{ exerciseId: 'ex', mode: 'hold', side: 'none', targetValue: 5, transitionAfter: 0 }] }] },
    { yoga_postures: [{ id: 'pose', name: 'Postura' }], yoga_sequences: [{ id: 'yoga', name: 'Yoga', description: 'Test',
      items: [{ type: 'posture', id: 'pose', customHoldTime: 10, isAsymmetric: false, variantId: 'original', familyId: 'familia' }] }] },
    { breathwork_patterns: [{ id: 'breath', name: 'Respirar', inhale: 3, holdIn: 0, exhale: 3, holdOut: 0 }] },
    { compound_sessions: [{ id: 'session', name: 'Sesión', description: 'Test', blocks: ['strength', 'mobility', 'yoga', 'breathwork'].map((module, index) =>
      ({ module, presetId: ['str', 'mob', 'yoga', 'breath'][index], nameOverride: module, duration: 30 })) }] }
  ];
  for (let pass = 0; pass < 2; pass++) {
    for (const stores of packs) {
      const report = await importDatabase(db, { version: 14, mode: 'content', stores });
      for (const [store, stats] of Object.entries(report)) {
        check(stats.overwritten === 0 && stats[pass ? 'skipped' : 'imported'] === stores[store].length, 'Importación ' + store);
      }
    }
  }
  let series;
  window.Chart = class {
    constructor(canvas, config) {
      if (canvas.id.includes('strength')) series = config.data.datasets.map(dataset => dataset.data);
    }
    destroy() {}
  };
  const nav = () => {};
  async function chart() {
    host.replaceChildren();
    await renderProgressScreen(host, db, nav);
    check(series?.flat().length, 'Gráfico de fuerza sin datos');
    return JSON.stringify(series);
  }
  const beforeChart = await chart();
  await cleanupDuplicate5kgExercises(db);
  check((await getAllData(db, 'strength_exercises')).some(ex => ex.id === strengthId && ex.familyId === 'family-test'), 'El arranque debe conservar el ejercicio ejecutado');
  const direct = await removeStrengthExercise(db, strengthId);
  check(direct.archived, 'Archivo de fuerza');
  await putData(db, 'strength_exercises', { id: 'unused', name: 'Sin uso' });
  await putData(db, 'strength_circuits', { id: 'temporary', name: 'Temporal', exercises: [{ exerciseId: 'unused' }] });
  // Forzar un fallo después de solicitar el borrado y antes de confirmar la transacción.
  const update = IDBCursor.prototype.update;
  IDBCursor.prototype.update = function () {
    this.source.transaction.abort();
    return {};
  };
  try {
    let aborted = false;
    try { await removeStrengthExercise(db, 'unused'); } catch { aborted = true; }
    check(aborted && (await getAllData(db, 'strength_exercises')).some(ex => ex.id === 'unused'), 'Rollback del ejercicio');
    check((await getAllData(db, 'strength_circuits')).find(c => c.id === 'temporary').exercises.length === 1, 'Rollback del circuito');
  } finally { IDBCursor.prototype.update = update; }
  await removeStrengthExercise(db, 'unused');
  check(!(await getAllData(db, 'strength_exercises')).some(ex => ex.id === 'unused'), 'Borrado sin uso');
  check(!(await getAllData(db, 'strength_circuits')).find(c => c.id === 'temporary').exercises.length, 'Desvinculación');
  await putData(db, 'strength_circuits', { id: 'temporary', name: 'Temporal', status: 'archived', exercises: [] });
  const wait = async predicate => {
    for (let i = 0; i < 100; i++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Espera agotada: ' + predicate);
  };
  const button = label => [...host.querySelectorAll('button')].find(el => el.textContent.trim() === label);
  await renderStrengthManager(host, db);
  host.querySelector('label input[type=checkbox]').click();
  host.querySelector('.strength-edit-exercise').click();
  host.querySelector('#strength-ex-name').value = 'Ejercicio editado';
  host.querySelector('#strength-exercise-form').requestSubmit();
  await wait(async () => (await getAllData(db, 'strength_exercises')).some(ex =>
    ex.id === strengthId && ex.name === 'Ejercicio editado' && ex.familyId === 'family-test' && ex.status === 'archived'));
  const fixtures = [
    ['strength_circuits', 'str', 'exercises', async () => { await renderStrengthManager(host, db); host.querySelector('#strength-tab-circuits').click(); }, '#strength-cancel-circuit', '#strength-circuit-form'],
    ['mobility_routines', 'mob', 'steps', renderMobilityScreen, '#mobility-back', '#mobility-save'],
    ['yoga_sequences', 'yoga', 'items', renderYogaScreen, '#btn-editor-cancel', '#btn-editor-save'],
    ['compound_sessions', 'session', 'blocks', renderSessionsScreen, '#btn-discard', '#form-builder']
  ];
  for (const [store, id, key, mount, cancel, save] of fixtures) {
    host.replaceChildren();
    await mount(host, db, nav);
    const all = () => getAllData(db, store);
    const original = (await all()).find(item => item.id === id);
    const size = (await all()).length;
    button('Archivar').click();
    await wait(async () => (await all()).find(item => item.id === id)?.status === 'archived' && !button('Duplicar versión'));
    host.querySelector('label input[type=checkbox]').click();
    await wait(() => button('Duplicar versión'));
    button('Duplicar versión').click();
    await wait(() => host.querySelector(cancel));
    host.querySelector(cancel).click();
    await wait(() => button('Duplicar versión'));
    check((await all()).length === size, 'Cancelar ' + store);
    button('Duplicar versión').click();
    await wait(() => host.querySelector(save));
    const control = host.querySelector(save);
    if (control.tagName === 'FORM') control.requestSubmit(); else control.click();
    try { await wait(async () => (await all()).length === size + 1); }
    catch (error) { throw new Error('Guardar copia en ' + store, { cause: error }); }
    const copy = (await all()).find(item => item.name === original.name + ' (copia)');
    check(copy?.status === 'active' && equal(copy[key], original[key]), 'Parámetros de copia ' + store);
    check((await all()).find(item => item.id === id).status === 'archived', 'Estado de origen ' + store);
    await wait(() => button('Reactivar'));
    button('Reactivar').click();
    await wait(async () => (await all()).find(item => item.id === id).status === 'active');
  }
  check(await chart() === beforeChart, 'Series de progreso alteradas');
  check(equal(await getAllData(db, 'sessions_log'), logs), 'Historial alterado');
  db.close();
  return 'Paquetes, cuatro editores, archivo histórico, rollback y series de progreso verificados.';
}
