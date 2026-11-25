import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMobilityExercise, getMobilityTechniqueSummary, validateMobilityRoutine, buildMobilityPhases, estimateMobilityDuration, getMobilityPhaseDuration, resolveMobilityAdvance, recordMobilityEntry } from '../js/utils/mobilityUtils.js';

const exercises = [{ id: 'a', name: 'Ejercicio A' }, { id: 'b', name: 'Ejercicio B' }];
const routine = { name: 'Rutina', steps: [{ exerciseId: 'a', mode: 'repetitions', targetValue: 10, side: 'left', transitionAfter: 5 }, { exerciseId: 'b', mode: 'hold', targetValue: 30, side: 'bilateral', transitionAfter: 0 }] };
test('valida referencias, prescripciones y lateralidad', () => {
  assert.equal(validateMobilityRoutine(routine, exercises), '');
  assert.ok(validateMobilityRoutine({ name: 'Vacía', steps: [] }, exercises));
  for (const change of [{ exerciseId: 'missing' }, { mode: 'bad' }, { targetValue: 0 }, { side: 'bad' }, { transitionAfter: -1 }]) assert.ok(validateMobilityRoutine({ ...routine, steps: [{ ...routine.steps[0], ...change }] }, exercises));
});
test('construye fases mixtas y estima sin controlar repeticiones', () => {
  const phases = buildMobilityPhases(routine, exercises);
  assert.deepEqual(phases.map(p => p.type), ['exercise', 'transition', 'exercise']);
  assert.equal(estimateMobilityDuration(routine), 75);
  const entry = recordMobilityEntry([], phases[0], 'completed', 12.4)[0];
  assert.equal(entry.elapsedSeconds, 12); assert.equal(entry.targetValue, 10); assert.equal(entry.side, 'left'); assert.equal('actualValue' in entry, false);
  assert.equal(recordMobilityEntry([entry], phases[0], 'skipped', 3).length, 1);
});
test('normaliza ejercicios heredados, resume notas técnicas y expone siguiente paso en transición', () => {
  const legacy = normalizeMobilityExercise({ id: 'x', name: 'Legacy', description: 'Enfoque X', instructions: 'Ejecución X', precautions: 'Cuidado X' });
  assert.equal(legacy.focus, 'Enfoque X');
  assert.equal(legacy.execution, 'Ejecución X');
  assert.equal(legacy.defaultMode, 'duration');
  assert.equal(legacy.defaultTarget, 60);
  assert.deepEqual(getMobilityTechniqueSummary(legacy), { completed: 3, total: 4 });

  const phases = buildMobilityPhases(routine, exercises);
  assert.equal(phases[1].type, 'transition');
  assert.equal(phases[1].nextExercise?.id, 'b');
  assert.equal(phases[1].nextStep?.targetValue, 30);
});

test('emite campana final cuando el último paso es por tiempo (duration, sin repeticiones)', () => {
  const timedRoutine = {
    name: 'Rutina por tiempo',
    steps: [
      { exerciseId: 'a', mode: 'duration', targetValue: 45, side: 'left', transitionAfter: 5 },
      { exerciseId: 'b', mode: 'duration', targetValue: 60, side: 'right', transitionAfter: 0 }
    ]
  };
  const phases = buildMobilityPhases(timedRoutine, exercises);
  assert.equal(getMobilityPhaseDuration(phases[0]), 45);
  assert.equal(getMobilityPhaseDuration(phases[1]), 5);
  assert.equal(getMobilityPhaseDuration(phases[2]), 60);
  assert.equal(getMobilityPhaseDuration(buildMobilityPhases(routine, exercises)[0]), null);

  assert.deepEqual(resolveMobilityAdvance(phases, 0), {
    isLastPhase: false,
    nextIndex: 1,
    cue: { frequency: 432, duration: 2 }
  });
  assert.deepEqual(resolveMobilityAdvance(phases, 1), {
    isLastPhase: false,
    nextIndex: 2,
    cue: { frequency: 432, duration: 2 }
  });
  assert.deepEqual(resolveMobilityAdvance(phases, 2), {
    isLastPhase: true,
    nextIndex: 2,
    cue: { frequency: 432, duration: 4.5 }
  });

  const singleTimedPhases = buildMobilityPhases({
    name: 'Paso único por tiempo',
    steps: [{ exerciseId: 'a', mode: 'duration', targetValue: 30, side: 'none', transitionAfter: 0 }]
  }, exercises);
  assert.equal(getMobilityPhaseDuration(singleTimedPhases[0]), 30);
  assert.deepEqual(resolveMobilityAdvance(singleTimedPhases, 0), {
    isLastPhase: true,
    nextIndex: 0,
    cue: { frequency: 432, duration: 4.5 }
  });
});
