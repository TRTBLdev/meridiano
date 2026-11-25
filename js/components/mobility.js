import { getAllData, putData, deleteData, addData } from '../db.js';
import { escapeHTML, escapeAttribute } from '../utils/sanitize.js';
import { createWakeLockController, createTimerShell, requestTimerExitConfirmation, renderTimerIcon, populateTimerDots } from './timerShell.js';
import { renderTechniqueDetails } from './techniqueDetails.js';
import { renderLobbyAction, renderLobbyShell, renderPracticeRow } from './lobbyUi.js';
import { renderTechnicalTitle } from './ui.js';
import { renderDotMatrix } from '../utils/dotmatrix.js';
import { playQuartzBowlRing, prepareQuartzAudio } from '../utils/synth.js';
import { createModuleResult, formatDurationSeconds } from '../utils/sessionResults.js';
import { MOBILITY_MODES, MOBILITY_MODE_LABELS, MOBILITY_SIDES, MOBILITY_SIDE_LABELS, normalizeMobilityExercise, validateMobilityRoutine, buildMobilityPhases, estimateMobilityDuration, getMobilityPhaseDuration, resolveMobilityAdvance, recordMobilityEntry } from '../utils/mobilityUtils.js';

const playIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><polygon points="5 3 19 12 5 21"></polygon></svg>';
const pauseIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="3" height="16" rx="1"></rect><rect x="15" y="4" width="3" height="16" rx="1"></rect></svg>';

export function renderMobilityTimerContent() {
  return `<div class="mobility-timer-panel"><button class="mobility-timer__exit" id="mobility-exit" type="button" aria-label="Salir sin guardar" title="Salir sin guardar">×</button><div class="mobility-timer-meta"><progress id="mobility-progress" class="mobility-progress" max="100" value="0" aria-label="Progreso de la rutina"></progress><output id="mobility-total-elapsed" class="mobility-total-elapsed" aria-label="Tiempo total">00:00</output></div><div id="mobility-phase"></div><div id="mobility-clock" class="mobility-clock acu-timer-dot-display" role="timer" aria-label="Tiempo del paso"></div><div id="mobility-technique"></div><div class="timer-icon-controls mobility-controls"><button class="btn-acu-icon" id="mobility-prev" type="button" aria-label="Paso anterior" title="Paso anterior">${renderTimerIcon('previous')}</button><button class="btn-acu-icon btn-acu-active" id="mobility-play" type="button" aria-label="Iniciar" title="Iniciar">${playIcon}</button><button class="btn-acu-icon" id="mobility-skip" type="button" aria-label="Saltar fase" title="Saltar fase">${renderTimerIcon('next')}</button><button class="btn-acu-icon" id="mobility-restart" type="button" aria-label="Reiniciar paso" title="Reiniciar paso">${renderTimerIcon('restart')}</button></div><button class="strength-manager__text-action mobility-complete" id="mobility-complete" type="button">Completar paso</button></div>`;
}

export async function renderMobilityScreen(container, db, onNavigate, orchestratorConfig = null) {
  let exercises = await getAllData(db, 'mobility_exercises');
  let routines = await getAllData(db, 'mobility_routines');
  let draft = null;
  const wake = createWakeLockController();
  const options = (values, labels, selected) => values.map(value => `<option value="${value}" ${selected === value ? 'selected' : ''}>${labels[value]}</option>`).join('');
  const shell = (title, body) => `<div class="dashboard-layout fade-in"><nav class="nav-bar"><div class="nav-logo dot-digital">M.</div><ul class="nav-links"><li class="nav-item" id="mobility-back" style="cursor: pointer;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg><span>Volver</span></li></ul></nav><main class="main-viewport"><div class="viewport-inner mobility-page">${renderTechnicalTitle(title)}${body}</div></main></div>`;

  async function reload() { exercises = await getAllData(db, 'mobility_exercises'); routines = await getAllData(db, 'mobility_routines'); }
  function lobby() {
    container.innerHTML = renderLobbyShell({ title: 'Movilidad', action: renderLobbyAction({ kind: 'text', label: '+ Crear rutina', id: 'mobility-create' }), variant: 'list', content: '<div id="mobility-routines" class="practice-list"></div>' });
    container.querySelector('#btn-back-home').onclick = () => onNavigate('inicio');
    container.querySelector('#mobility-create').onclick = () => { draft = { id: `mobility-routine-${Date.now()}`, name: '', description: '', steps: [] }; builder(); };
    const list = container.querySelector('#mobility-routines');
    if (!routines.length) list.innerHTML = '<p class="lobby-empty">No hay rutinas. Crea ejercicios en Base de Datos y construye una rutina aquí.</p>';
    routines.forEach(routine => {
      const issue = validateMobilityRoutine(routine, exercises);
      const staging = document.createElement('div');
      const actions = renderLobbyAction({ kind: 'icon', icon: 'play', label: 'Iniciar rutina', className: 'play', disabled: Boolean(issue) });
      const timeline = (routine.steps || []).map((step, idx) => {
        const ex = exercises.find(item => item.id === step.exerciseId);
        const unit = step.mode === 'repetitions' ? 'reps' : 's';
        const trans = Number(step.transitionAfter) > 0 ? ` + ${step.transitionAfter}s transición` : '';
        return `<div class="practice-timeline__item"><span class="practice-timeline__index">${idx + 1}</span><div class="practice-timeline__body"><span class="practice-timeline__title">${escapeHTML(ex?.name || 'Ejercicio no disponible')} · ${escapeHTML(MOBILITY_SIDE_LABELS[step.side] || step.side)}</span><span class="practice-timeline__meta">${escapeHTML(MOBILITY_MODE_LABELS[step.mode] || step.mode)}: ${escapeHTML(String(step.targetValue))} ${unit}${trans}</span>${step.notes ? `<span class="practice-timeline__meta">Nota: ${escapeHTML(step.notes)}</span>` : ''}</div></div>`;
      }).join('');
      const details = `<p class="practice-row__description">${escapeHTML(routine.description || '')}</p>${issue ? `<p class="strength-manager__warning">${escapeHTML(issue)}</p>` : ''}${timeline ? `<span class="practice-row__section-label">Pasos de la rutina</span><div class="practice-timeline">${timeline}</div>` : ''}<div class="practice-row__actions">${renderLobbyAction({ kind: 'icon', icon: 'edit', label: 'Editar rutina', className: 'edit' })}${renderLobbyAction({ kind: 'icon', icon: 'delete', label: 'Eliminar rutina', className: 'remove' })}</div>`;
      staging.innerHTML = renderPracticeRow({ title: routine.name, metadata: `${routine.steps?.length || 0} pasos`, duration: `${Math.ceil(estimateMobilityDuration(routine) / 60)} min`, details, actions, state: issue ? 'invalid' : '' });
      const row = staging.firstElementChild;
      row.querySelector('.practice-row__expand').onclick = event => { const expanded = row.classList.toggle('is-expanded'); event.currentTarget.setAttribute('aria-expanded', String(expanded)); event.currentTarget.querySelector('.disclosure-mark').textContent = expanded ? '−' : '+'; row.querySelector('.practice-row__details').hidden = !expanded; };
      row.querySelector('.play').onclick = () => timer(routine);
      row.querySelector('.edit').onclick = () => { draft = structuredClone(routine); builder(); };
      row.querySelector('.remove').onclick = async () => {
        const sessions = await getAllData(db, 'compound_sessions');
        const affected = sessions.filter(s => s.blocks?.some(b => b.module === 'mobility' && b.presetId === routine.id));
        if (!confirm(`¿Eliminar “${routine.name}”? Se retirará de ${affected.length} sesión(es) compuesta(s).`)) return;
        for (const session of affected) { session.blocks = session.blocks.filter(b => !(b.module === 'mobility' && b.presetId === routine.id)); await putData(db, 'compound_sessions', session); }
        await deleteData(db, 'mobility_routines', routine.id); await reload(); lobby();
      };
      list.appendChild(row);
    });
  }

  function builder() {
    container.innerHTML = shell('Constructor de movilidad', `<section class="glass-panel mobility-builder-panel"><div class="mobility-form"><label class="mobility-wide">Nombre<input id="routine-name" class="acu-input-flat" value="${escapeAttribute(draft.name)}"></label><label class="mobility-wide">Descripción<textarea id="routine-description" class="acu-input-flat">${escapeHTML(draft.description || '')}</textarea></label></div></section><section class="glass-panel mobility-builder-panel"><div id="mobility-steps"></div><div class="mobility-add"><select id="mobility-add-select" class="acu-select-flat"><option value="">Seleccionar ejercicio</option>${exercises.map(e => `<option value="${escapeAttribute(e.id)}">${escapeHTML(e.name)}</option>`).join('')}</select><button class="btn-primary" id="mobility-add" type="button">+ Añadir paso</button></div></section><div class="mobility-builder-footer"><p id="mobility-estimate" class="mobility-estimate"></p><button class="btn-primary" id="mobility-save" type="button">Guardar rutina</button></div>`);
    container.querySelector('#mobility-back').onclick = lobby;
    container.querySelector('#routine-name').oninput = e => { draft.name = e.target.value; };
    container.querySelector('#routine-description').oninput = e => { draft.description = e.target.value; };
    const renderSteps = () => {
      const list = container.querySelector('#mobility-steps'); list.innerHTML = '';
      draft.steps.forEach((step, index) => {
        const exercise = exercises.find(e => e.id === step.exerciseId);
        const row = document.createElement('section'); row.className = 'mobility-step';
        row.innerHTML = `<div class="mobility-step-header"><strong>${index + 1}. ${escapeHTML(exercise?.name || 'Ejercicio no disponible')}</strong><div class="mobility-step-actions"><button class="mobility-action dup" type="button" aria-label="Duplicar paso" title="Duplicar paso">⧉</button><button class="mobility-action up" type="button" aria-label="Subir paso" ${index === 0 ? 'disabled' : ''}>↑</button><button class="mobility-action down" type="button" aria-label="Bajar paso" ${index === draft.steps.length - 1 ? 'disabled' : ''}>↓</button>${renderLobbyAction({ kind: 'icon', icon: 'delete', label: 'Quitar paso', className: 'remove' })}</div></div><div class="mobility-form"><label>Modo<select class="acu-select-flat mode">${options(MOBILITY_MODES, MOBILITY_MODE_LABELS, step.mode)}</select></label><label>Objetivo (segundos o repeticiones)<input class="acu-input-flat target" type="number" min="1" step="1" value="${escapeAttribute(step.targetValue)}"></label><label>Lado<select class="acu-select-flat side">${options(MOBILITY_SIDES, MOBILITY_SIDE_LABELS, step.side)}</select></label><label>Transición posterior (s)<input class="acu-input-flat transition" type="number" min="0" step="1" value="${escapeAttribute(step.transitionAfter)}"></label><label class="mobility-wide">Notas<textarea class="acu-input-flat notes" rows="2" placeholder="Ej. Sentido horario, pausa 3s arriba, mantener cuello relajado">${escapeHTML(step.notes || '')}</textarea></label></div>`;
        row.querySelector('.dup').onclick = () => { draft.steps.splice(index + 1, 0, structuredClone(step)); renderSteps(); };
        row.querySelector('.up').onclick = () => { [draft.steps[index - 1], draft.steps[index]] = [draft.steps[index], draft.steps[index - 1]]; renderSteps(); };
        row.querySelector('.down').onclick = () => { [draft.steps[index + 1], draft.steps[index]] = [draft.steps[index], draft.steps[index + 1]]; renderSteps(); };
        row.querySelector('.remove').onclick = () => { draft.steps.splice(index, 1); renderSteps(); };
        for (const [selector, key] of [['mode','mode'],['target','targetValue'],['side','side'],['transition','transitionAfter'],['notes','notes']]) row.querySelector(`.${selector}`).oninput = e => { step[key] = ['targetValue','transitionAfter'].includes(key) ? (e.target.value === '' ? NaN : Number(e.target.value)) : e.target.value; container.querySelector('#mobility-estimate').textContent = `Duración estimada: ${formatDurationSeconds(estimateMobilityDuration(draft))}`; };
        list.appendChild(row);
      });
      container.querySelector('#mobility-estimate').textContent = `Duración estimada: ${formatDurationSeconds(estimateMobilityDuration(draft))}`;
    };
    container.querySelector('#mobility-add').onclick = () => { const exercise = exercises.find(e => e.id === container.querySelector('#mobility-add-select').value); if (!exercise) return; const norm = normalizeMobilityExercise(exercise); draft.steps.push({ exerciseId: exercise.id, mode: norm.defaultMode, targetValue: norm.defaultTarget, side: 'none', transitionAfter: 0 }); renderSteps(); };
    container.querySelector('#mobility-save').onclick = async () => { draft.name = (draft.name || '').trim(); draft.description = (draft.description || '').trim(); const issue = validateMobilityRoutine(draft, exercises); if (issue) { alert(issue); return; } draft.steps.forEach(step => { step.notes = (step.notes || '').trim(); if (!step.notes) delete step.notes; }); await putData(db, 'mobility_routines', draft); await reload(); lobby(); };
    renderSteps();
  }

  function timer(routine) {
    const issue = validateMobilityRoutine(routine, exercises); if (issue) { alert(issue); if (!orchestratorConfig) lobby(); return; }
    const phases = buildMobilityPhases(routine, exercises); let index = 0; let shownIndex = -1; let entries = []; let running = false; let started = false; let elapsed = 0; let phaseElapsed = 0; let lastTick = 0; let interval = null; let finishing = false;
    const root = createTimerShell({ gridId: 'mobility-timer-grid', className: 'mobility-timer', content: renderMobilityTimerContent() });
    container.innerHTML = ''; container.appendChild(root);
    populateTimerDots(root.querySelector('#mobility-timer-grid'), 5184);
    const phaseEl = root.querySelector('#mobility-phase'); const clockEl = root.querySelector('#mobility-clock'); const techniqueEl = root.querySelector('#mobility-technique'); const play = root.querySelector('#mobility-play'); const complete = root.querySelector('#mobility-complete'); const progressEl = root.querySelector('#mobility-progress'); const totalElapsedEl = root.querySelector('#mobility-total-elapsed');
    const phaseDuration = getMobilityPhaseDuration;
    function renderPhaseTechnique(exercise) {
      return renderTechniqueDetails({ open: true, sections: [{ title: 'Enfoque', content: exercise.focus }, { title: 'Preparación', content: exercise.preparation }, { title: 'Ejecución', content: exercise.execution }, { title: 'Precauciones', content: exercise.precautions }] });
    }
    function show() {
      const phase = phases[index]; const duration = phaseDuration(phase);
      if (shownIndex !== index) {
        if (phase.type === 'transition') {
          const next = phase.nextExercise; const nextStep = phase.nextStep;
          const nextMeta = next && nextStep ? `${escapeHTML(MOBILITY_SIDE_LABELS[nextStep.side])} · ${escapeHTML(MOBILITY_MODE_LABELS[nextStep.mode])}: ${nextStep.targetValue} ${nextStep.mode === 'repetitions' ? 'repeticiones' : 'segundos'}` : '';
          phaseEl.innerHTML = `<p>Transición · Prepárate</p><h2>${next ? `SIGUIENTE · ${escapeHTML(next.name)}` : 'Siguiente paso'}</h2>${nextMeta ? `<p>${nextMeta}</p>` : ''}${nextStep?.notes ? `<p class="mobility-note mobility-transition-next">${escapeHTML(nextStep.notes)}</p>` : ''}`;
          techniqueEl.innerHTML = next ? renderPhaseTechnique(next) : '';
        } else {
          const isReps = phase.step.mode === 'repetitions';
          phaseEl.innerHTML = `<p>Paso ${phase.index + 1} de ${routine.steps.length} · ${escapeHTML(MOBILITY_SIDE_LABELS[phase.step.side])}</p><h2>${escapeHTML(phase.exercise.name)}</h2><p>${escapeHTML(MOBILITY_MODE_LABELS[phase.step.mode])}: ${phase.step.targetValue} ${isReps ? 'repeticiones · Cuenta libre' : 'segundos'}</p>${phase.step.notes ? `<p class="mobility-note">${escapeHTML(phase.step.notes)}</p>` : ''}`;
          techniqueEl.innerHTML = renderPhaseTechnique(phase.exercise);
        }
        shownIndex = index;
      }
      if (progressEl) progressEl.value = phases.length ? ((index + (phase.type === 'exercise' ? 0.5 : 1)) / phases.length) * 100 : 0;
      if (totalElapsedEl) totalElapsedEl.textContent = formatDurationSeconds(elapsed);
      const clockValue = formatDurationSeconds(duration === null ? phaseElapsed : Math.max(0, duration - phaseElapsed));
      if (clockEl.dataset.value !== clockValue) { renderDotMatrix(clockEl, clockValue); clockEl.dataset.value = clockValue; clockEl.setAttribute('aria-label', `Tiempo del paso ${clockValue}`); }
      complete.disabled = !started || phase.type !== 'exercise';
      complete.classList.toggle('mobility-complete--primary', started && phase.type === 'exercise' && phase.step.mode === 'repetitions');
      root.querySelector('#mobility-skip').disabled = !started; root.querySelector('#mobility-prev').disabled = !started || index === 0; root.querySelector('#mobility-restart').disabled = !started;
      const playLabel = !started ? 'Iniciar' : running ? 'Pausar' : 'Continuar';
      play.innerHTML = running ? pauseIcon : playIcon;
      play.setAttribute('aria-label', playLabel); play.title = playLabel;
    }
    function capture() { if (!running) return; const now = Date.now(); const delta = Math.max(0, (now - lastTick) / 1000); lastTick = now; elapsed += delta; phaseElapsed += delta; }
    async function finish(cue = { frequency: 432, duration: 4.5 }) {
      if (finishing) return; finishing = true; running = false; clearInterval(interval);
      if (cue) playQuartzBowlRing(cue.frequency, cue.duration);
      await wake.release();
      const result = createModuleResult('mobility', elapsed, { routineId: routine.id, routineName: routine.name, entries });
      if (orchestratorConfig?.onComplete) { orchestratorConfig.onComplete(result); return; }
      try { await addData(db, 'sessions_log', { type: 'mobility', sessionId: routine.id, tags: ['mobility'], date: new Date().toISOString(), duration: Math.max(1, Math.round(elapsed / 60)), activeDurationSeconds: Math.round(elapsed), notes: `Rutina de movilidad completada: ${routine.name}.`, details: `Movilidad: ${routine.name}`, mobilityResult: result }); }
      catch (error) { console.error('[Mobility] Error al guardar historial:', error); alert('La rutina terminó, pero no se pudo guardar en el historial.'); }
      container.innerHTML = shell('Rutina completada', `<section class="glass-panel mobility-builder-panel"><p class="mobility-estimate">${escapeHTML(routine.name)} · ${formatDurationSeconds(elapsed)}</p><button id="mobility-done" class="btn-primary" type="button">Volver a Movilidad</button></section>`); container.querySelector('#mobility-back').onclick = lobby; container.querySelector('#mobility-done').onclick = lobby;
    }
    function advance(status = 'completed') {
      const phase = phases[index]; if (phase.type === 'exercise') entries = recordMobilityEntry(entries, phase, status, phaseElapsed);
      const next = resolveMobilityAdvance(phases, index);
      if (next.isLastPhase) { finish(next.cue); return; }
      index = next.nextIndex; phaseElapsed = 0; lastTick = Date.now();
      if (next.cue) playQuartzBowlRing(next.cue.frequency, next.cue.duration);
      show();
    }
    play.onclick = () => { if (running) { capture(); running = false; clearInterval(interval); wake.release(); } else { prepareQuartzAudio().catch(() => {}); started = true; running = true; lastTick = Date.now(); wake.request(); interval = setInterval(() => { capture(); const duration = phaseDuration(phases[index]); if (duration !== null && phaseElapsed >= duration) { advance(); } else show(); }, 250); } show(); };
    complete.onclick = () => { capture(); advance(); };
    root.querySelector('#mobility-skip').onclick = () => { capture(); advance('skipped'); };
    root.querySelector('#mobility-prev').onclick = () => { capture(); index = Math.max(0, index - 1); phaseElapsed = 0; lastTick = Date.now(); show(); };
    root.querySelector('#mobility-restart').onclick = () => { capture(); phaseElapsed = 0; lastTick = Date.now(); show(); };
    root.querySelector('#mobility-exit').onclick = async () => { const wasRunning = running; if (running) { capture(); running = false; clearInterval(interval); } show(); if (await requestTimerExitConfirmation(root)) { await wake.release(); if (orchestratorConfig) onNavigate('sessions'); else lobby(); } else if (wasRunning) { prepareQuartzAudio().catch(() => {}); running = true; lastTick = Date.now(); interval = setInterval(() => { capture(); const duration = phaseDuration(phases[index]); if (duration !== null && phaseElapsed >= duration) advance(); else show(); }, 250); show(); } };
    show();
  }
  if (orchestratorConfig) { const routine = routines.find(item => item.id === orchestratorConfig.presetId); if (routine) timer(routine); else { container.innerHTML = shell('Movilidad', '<p>Rutina no disponible.</p>'); container.querySelector('#mobility-back').onclick = () => onNavigate('sessions'); } }
  else lobby();
}
