import { addData, getAllData, putData, deleteData } from '../db.js';
import { renderDotMatrix } from '../utils/dotmatrix.js';
import { escapeAttribute, escapeHTML } from '../utils/sanitize.js';
import {
  bindSynthPanel,
  createTimerShell,
  createWakeLockController,
  requestTimerExitConfirmation,
  populateTimerDots,
  renderSynthPanel,
  getTimerElapsedMs
} from './timerShell.js';
import { createSynthEngine, playQuartzBowlRing } from '../utils/synth.js';
import { getFreqLabel, valueToFreq, freqToValue } from '../utils/freqUtils.js';
import { renderLobbyAction, renderLobbyShell, renderLobbyTabs } from './lobbyUi.js';
import {
  calculateSequenceDuration,
  validateMeditationSequence,
  formatSequenceBlocksSummary,
  sanitizeMeditationSequence
} from '../utils/meditationUtils.js';

export async function renderMeditationScreen(container, db, onNavigate) {
  const synth = createSynthEngine();
  let activeView = 'lobby';

  let durationMins = 5;
  let durationSecs = 0;
  let bellMins = 0;
  let bellSecs = 0;
  let intervalType = 'equidistant';
  let randomBellsCount = 3;
  let blocks = [
    { name: 'Fase Inicial', mins: 5, secs: 0 },
    { name: 'Fase Profunda', mins: 5, secs: 0 }
  ];

  let savedPresets = [];
  let activePresetId = null;
  let activePresetName = '';

  let randomTimes = [];
  let blockBoundaries = [];
  let localFreq = 6.0;
  let localBaseFreq = 432;
  let localAudioMode = 'binaural';
  let localAudioActive = false;

  let timerInterval = null;
  let timeLeft = 0;
  let totalDuration = 0;
  let elapsedSeconds = 0;
  let isPaused = false;
  const wakeLockController = createWakeLockController();

  async function loadPresets() {
    try {
      const all = await getAllData(db, 'meditation_presets');
      savedPresets = (all || []).filter(item => Array.isArray(item.blocks) && item.blocks.length > 0);
      savedPresets.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));

      const lastId = localStorage.getItem('meridiano_last_meditation_preset');
      if (lastId && savedPresets.some(p => p.id === lastId)) {
        const found = savedPresets.find(p => p.id === lastId);
        activePresetId = found.id;
        activePresetName = found.name;
        blocks = structuredClone(found.blocks);
      }
    } catch (err) {
      console.error('[Meditation] Error loading presets:', err);
    }
  }

  const render = () => {
    container.innerHTML = '';
    if (activeView === 'timer') renderTimer();
    else renderLobby();
  };

  function renderLobby() {
    const staging = document.createElement('div');
    staging.innerHTML = renderLobbyShell({
      title: 'Meditación',
      variant: 'config',
      className: 'meditation-lobby-screen',
      content: `
          <div class="timer-config-group">
            <label>TIPO DE INTERVALO</label>
            ${renderLobbyTabs({
              label: 'Tipo de intervalo',
              activeValue: intervalType,
              items: [
                { value: 'equidistant', text: 'Fijos' },
                { value: 'random', text: 'Aleatorios' },
                { value: 'sequential', text: 'Secuencias' }
              ]
            })}
          </div>

          <div id="interval-settings-container" class="meditation-interval-settings"></div>
          <div class="lobby-start-row">
            ${renderLobbyAction({ kind: 'icon', icon: 'play', label: 'Iniciar meditación', id: 'btn-med-start' })}
          </div>`
    });
    const lobbyEl = staging.firstElementChild;

    container.appendChild(lobbyEl);

    const intervalContainer = lobbyEl.querySelector('#interval-settings-container');

    const renderIntervalSettings = () => {
      if (intervalType === 'sequential') {
        const totalSeconds = calculateSequenceDuration(blocks);
        const totalLabel = `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
        intervalContainer.innerHTML = `
          <div class="timer-config-group" style="margin-bottom: 16px;">
            <label>SECUENCIA GUARDADA</label>
            <div style="display: flex; gap: 8px; align-items: center;">
              <select id="med-preset-select" class="acu-select-flat" style="flex: 1; font-size: 0.8rem;">
                <option value="">${savedPresets.length ? '(Personalizada / Sin guardar)' : '(No hay secuencias guardadas)'}</option>
                ${savedPresets.map(p => `
                  <option value="${escapeAttribute(p.id)}" ${p.id === activePresetId ? 'selected' : ''}>
                    ${escapeHTML(p.name)} (${Math.floor((p.totalDuration || 0)/60)}m ${((p.totalDuration || 0)%60)}s)
                  </option>
                `).join('')}
              </select>
              ${activePresetId ? `
                <button type="button" id="btn-med-delete-preset" class="btn-action-icon delete-icon" title="Eliminar secuencia" aria-label="Eliminar secuencia" style="padding: 6px;">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                </button>
              ` : ''}
            </div>
          </div>

          <div class="timer-config-group">
            <div class="timer-config-heading">
              <label>BLOQUES ${activePresetName ? `· ${escapeHTML(activePresetName.toUpperCase())}` : ''}</label>
              <span style="font-family: var(--font-digital); color: var(--color-text-muted); font-size: 0.75rem;">TOTAL: ${totalLabel}</span>
            </div>
            <div class="meditation-block-list">
              ${blocks.map((block, index) => `
                <div class="meditation-block-row" data-index="${index}" style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 0; border-bottom: 1px dashed rgba(46,43,40,0.1);">
                  <input type="text" class="block-name-input acu-input-flat" value="${block.name || 'Bloque ' + (index+1)}" style="flex: 1; min-width: 100px; font-size: 0.8rem; padding: 4px; background: transparent; border: none; border-bottom: 1px solid rgba(46,43,40,0.2);">
                  <div style="display: flex; gap: 4px; align-items: center;">
                    <input type="number" class="block-mins-input acu-step-num-input" min="0" max="60" value="${block.mins}" style="width: 45px; padding: 4px;">
                    <span style="font-size: 0.75rem;">m</span>
                    <input type="number" class="block-secs-input acu-step-num-input" min="0" max="59" value="${block.secs}" style="width: 45px; padding: 4px;">
                    <span style="font-size: 0.75rem;">s</span>
                  </div>
                  <button type="button" class="btn-delete-block" title="Eliminar bloque" style="background: transparent; border: none; color: var(--color-accent-red); cursor: pointer; font-size: 1.2rem; padding: 0 4px;">×</button>
                </div>
              `).join('')}
            </div>
            ${renderLobbyAction({
              kind: 'text',
              label: `+ Añadir Bloque (${blocks.length}/7)`,
              id: 'btn-add-block',
              className: 'btn-block-action',
              disabled: blocks.length >= 7
            })}
            <div style="display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap;">
              ${activePresetId ? `
                <button type="button" class="btn-braun-tab active" id="btn-med-update-preset" style="font-size: 0.72rem; padding: 6px 14px; font-family: var(--font-digital); text-transform: uppercase;">
                  Guardar cambios
                </button>
              ` : ''}
              <button type="button" class="btn-braun-tab" id="btn-med-save-new-preset" style="font-size: 0.72rem; padding: 6px 14px; font-family: var(--font-digital); text-transform: uppercase;">
                + Guardar como nueva
              </button>
            </div>
          </div>
        `;

        const presetSelect = intervalContainer.querySelector('#med-preset-select');
        if (presetSelect) {
          presetSelect.addEventListener('change', (e) => {
            const val = e.target.value;
            if (!val) {
              activePresetId = null;
              activePresetName = '';
              localStorage.removeItem('meridiano_last_meditation_preset');
              renderIntervalSettings();
            } else {
              const found = savedPresets.find(p => p.id === val);
              if (found) {
                activePresetId = found.id;
                activePresetName = found.name;
                blocks = structuredClone(found.blocks);
                localStorage.setItem('meridiano_last_meditation_preset', found.id);
                renderIntervalSettings();
              }
            }
          });
        }

        const deletePresetBtn = intervalContainer.querySelector('#btn-med-delete-preset');
        if (deletePresetBtn) {
          deletePresetBtn.addEventListener('click', async () => {
            if (!activePresetId) return;
            if (confirm(`¿Eliminar la secuencia "${activePresetName}" de tus secuencias de meditación?`)) {
              await deleteData(db, 'meditation_presets', activePresetId);
              activePresetId = null;
              activePresetName = '';
              localStorage.removeItem('meridiano_last_meditation_preset');
              await loadPresets();
              renderIntervalSettings();
            }
          });
        }

        const updatePresetBtn = intervalContainer.querySelector('#btn-med-update-preset');
        if (updatePresetBtn) {
          updatePresetBtn.addEventListener('click', async () => {
            if (!activePresetId) return;
            const validation = validateMeditationSequence({ name: activePresetName, blocks });
            if (!validation.isValid) {
              alert(validation.reason);
              return;
            }
            const updated = sanitizeMeditationSequence({ id: activePresetId, name: activePresetName, blocks });
            await putData(db, 'meditation_presets', updated);
            await loadPresets();
            alert(`Secuencia "${activePresetName}" actualizada con éxito.`);
            renderIntervalSettings();
          });
        }

        const saveNewPresetBtn = intervalContainer.querySelector('#btn-med-save-new-preset');
        if (saveNewPresetBtn) {
          saveNewPresetBtn.addEventListener('click', async () => {
            const enteredName = prompt(
              'Nombre para la nueva secuencia de meditación:',
              activePresetName ? `${activePresetName} (Copia)` : 'Mi Secuencia de Meditación'
            );
            if (enteredName === null) return;
            const name = enteredName.trim();
            const validation = validateMeditationSequence({ name, blocks });
            if (!validation.isValid) {
              alert(validation.reason);
              return;
            }
            const newSeq = sanitizeMeditationSequence({ name, blocks });
            await putData(db, 'meditation_presets', newSeq);
            activePresetId = newSeq.id;
            activePresetName = newSeq.name;
            localStorage.setItem('meridiano_last_meditation_preset', newSeq.id);
            await loadPresets();
            alert(`Secuencia "${name}" guardada con éxito.`);
            renderIntervalSettings();
          });
        }

        intervalContainer.querySelectorAll('.meditation-block-row').forEach(row => {
          const index = parseInt(row.dataset.index);
          row.querySelector('.block-name-input').addEventListener('change', (event) => {
            blocks[index].name = event.target.value;
          });
          row.querySelector('.block-mins-input').addEventListener('input', (event) => {
            blocks[index].mins = Math.max(0, parseInt(event.target.value) || 0);
            renderIntervalSettings();
          });
          row.querySelector('.block-secs-input').addEventListener('input', (event) => {
            blocks[index].secs = Math.max(0, Math.min(59, parseInt(event.target.value) || 0));
            renderIntervalSettings();
          });
          row.querySelector('.btn-delete-block').addEventListener('click', () => {
            if (blocks.length <= 1) {
              alert('La sesión debe contener al menos un bloque.');
              return;
            }
            blocks.splice(index, 1);
            renderIntervalSettings();
          });
        });

        const addBlock = intervalContainer.querySelector('#btn-add-block');
        if (addBlock) {
          addBlock.addEventListener('click', () => {
            if (blocks.length >= 7) {
              alert('Se ha alcanzado el límite máximo de 7 bloques por sesión.');
              return;
            }
            blocks.push({ name: `Bloque ${blocks.length + 1}`, mins: 5, secs: 0 });
            renderIntervalSettings();
          });
        }
        return;
      }

      intervalContainer.innerHTML = `
        <div class="timer-config-group">
          <label>DURACIÓN DE MEDITACIÓN</label>
          <div class="timer-time-row">
            <input type="number" id="lobby-med-mins" class="acu-step-num-input" min="0" max="180" value="${durationMins}">
            <span>min</span>
            <input type="number" id="lobby-med-secs" class="acu-step-num-input" min="0" max="59" value="${durationSecs}">
            <span>seg</span>
          </div>
        </div>

        ${intervalType === 'equidistant' ? `
          <div class="timer-config-group is-separated">
            <label>CAMPANAS DE INTERVALO</label>
            <div class="timer-time-row">
              <input type="number" id="lobby-bell-mins" class="acu-step-num-input" min="0" max="59" value="${bellMins}">
              <span>min</span>
              <input type="number" id="lobby-bell-secs" class="acu-step-num-input" min="0" max="59" value="${bellSecs}">
              <span>seg</span>
            </div>
            <p>Sonidos equidistantes durante la meditación.</p>
          </div>
        ` : `
          <div class="timer-config-group is-separated">
            <label>CANTIDAD DE CAMPANAS</label>
            <select id="lobby-random-bells" class="acu-step-num-input meditation-select">
              ${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${n === randomBellsCount ? 'selected' : ''}>${n} campanas</option>`).join('')}
            </select>
            <p>Las campanas sonarán a intervalos aleatorios e impredecibles.</p>
          </div>
        `}
      `;

      intervalContainer.querySelector('#lobby-med-mins').addEventListener('input', (event) => {
        durationMins = Math.max(0, parseInt(event.target.value) || 0);
      });
      intervalContainer.querySelector('#lobby-med-secs').addEventListener('input', (event) => {
        durationSecs = Math.max(0, Math.min(59, parseInt(event.target.value) || 0));
      });

      if (intervalType === 'equidistant') {
        intervalContainer.querySelector('#lobby-bell-mins').addEventListener('input', (event) => {
          bellMins = Math.max(0, parseInt(event.target.value) || 0);
        });
        intervalContainer.querySelector('#lobby-bell-secs').addEventListener('input', (event) => {
          bellSecs = Math.max(0, Math.min(59, parseInt(event.target.value) || 0));
        });
      } else {
        intervalContainer.querySelector('#lobby-random-bells').addEventListener('change', (event) => {
          randomBellsCount = parseInt(event.target.value) || 3;
        });
      }
    };

    lobbyEl.querySelectorAll('.segment-btn').forEach(button => {
      button.addEventListener('click', () => {
        intervalType = button.dataset.type;
        lobbyEl.querySelectorAll('.segment-btn').forEach(item => item.classList.remove('active'));
        button.classList.add('active');
        lobbyEl.querySelectorAll('.segment-btn').forEach(item => {
          const active = item === button;
          item.setAttribute('aria-pressed', String(active));
        });
        renderIntervalSettings();
      });
    });

    lobbyEl.querySelector('#btn-back-home').addEventListener('click', () => {
      synth.destroy();
      onNavigate('inicio');
    });
    lobbyEl.querySelector('#btn-med-start').addEventListener('click', startMeditation);
    renderIntervalSettings();
  }

  function startMeditation() {
    randomTimes = [];
    blockBoundaries = [];

    if (intervalType === 'sequential') {
      totalDuration = blocks.reduce((sum, block) => sum + block.mins * 60 + block.secs, 0);
      let boundary = 0;
      blocks.forEach(block => {
        boundary += block.mins * 60 + block.secs;
        blockBoundaries.push(boundary);
      });
    } else {
      totalDuration = durationMins * 60 + durationSecs;
      if (intervalType === 'random' && totalDuration > 60) {
        const minGap = 45;
        let attempts = 0;
        while (randomTimes.length < randomBellsCount && attempts < 200) {
          const randomSecond = Math.floor(Math.random() * (totalDuration - 60)) + 30;
          if (!randomTimes.some(time => Math.abs(time - randomSecond) < minGap)) {
            randomTimes.push(randomSecond);
          }
          attempts++;
        }
        randomTimes.sort((a, b) => a - b);
      }
    }

    if (totalDuration <= 0) {
      alert('Por favor, indica una duración mayor a 0 segundos.');
      return;
    }

    timeLeft = totalDuration;
    elapsedSeconds = 0;
    isPaused = false;
    activeView = 'timer';
    render();
  }

  function renderTimer() {
    let gridAnimFrame = null;
    let phaseStartTime = Date.now();
    let phaseElapsedBeforePause = 0;
    const totalDotsCount = 5184;
    const bellIntervalSeconds = bellMins * 60 + bellSecs;
    const canSkip = intervalType === 'sequential' && blocks.length > 1;

    const timerEl = createTimerShell({
      gridId: 'meditation-dots-grid',
      className: 'meditation-active-timer',
      content: `
        <div id="med-countdown-matrix" class="acu-timer-dot-display yoga-timer-dot-display meditation-timer-clock"></div>
        <div id="med-subtle-readout" class="timer-subtle-readout"></div>

        <div id="med-timer-controls" class="timer-minimal-controls">
          ${renderSynthPanel({
            idPrefix: 'med-active',
            baseFreq: localBaseFreq,
            diffFreq: localFreq,
            audioMode: localAudioMode,
            isAudioActive: localAudioActive,
            statusWithWave: false,
            compact: true,
            dark: document.body.classList.contains('dark-theme'),
            optionClass: 'timer-dropdown-option'
          })}

          <div class="timer-icon-controls">
            <div class="timer-icon-control-group">
              <button class="btn-acu-icon btn-acu-active" id="btn-med-flow" title="Pausar" style="width:48px; height:48px; display:flex; align-items:center; justify-content:center; pointer-events:auto; cursor:pointer;">
                <svg id="svg-med-flow-icon" viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                  <rect x="6" y="4" width="3" height="16" rx="1"></rect>
                  <rect x="15" y="4" width="3" height="16" rx="1"></rect>
                </svg>
              </button>
              <span id="lbl-med-flow">Pausar</span>
            </div>

            <div class="timer-icon-control-group">
              <button class="btn-acu-icon" id="btn-med-skip" title="Saltar bloque" ${canSkip ? '' : 'disabled'} style="width:48px; height:48px; display:flex; align-items:center; justify-content:center; pointer-events:auto; cursor:pointer; ${canSkip ? '' : 'opacity:0.35; pointer-events:none;'}">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="4 3 13 12 4 21 4 3" fill="currentColor"></polygon>
                  <line x1="17" y1="4" x2="17" y2="20"></line>
                </svg>
              </button>
              <span>Saltar</span>
            </div>

            <div class="timer-icon-control-group">
              <button class="btn-acu-icon btn-acu-danger" id="btn-med-stop" aria-label="Salir sin guardar" title="Salir sin guardar" style="width:48px; height:48px; display:flex; align-items:center; justify-content:center; pointer-events:auto; cursor:pointer;">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                  <rect x="5" y="5" width="14" height="14" rx="1"></rect>
                </svg>
              </button>
            </div>
          </div>
        </div>
      `
    });

    container.appendChild(timerEl);
    const dots = populateTimerDots(timerEl.querySelector('#meditation-dots-grid'), totalDotsCount);
    const countdownMatrix = timerEl.querySelector('#med-countdown-matrix');
    const subtleReadout = timerEl.querySelector('#med-subtle-readout');
    const controls = timerEl.querySelector('#med-timer-controls');
    const btnFlow = timerEl.querySelector('#btn-med-flow');
    const btnSkip = timerEl.querySelector('#btn-med-skip');
    const btnStop = timerEl.querySelector('#btn-med-stop');
    const flowIcon = timerEl.querySelector('#svg-med-flow-icon');
    const flowLabel = timerEl.querySelector('#lbl-med-flow');



    const getElapsedMs = () => getTimerElapsedMs(phaseStartTime, phaseElapsedBeforePause, isPaused);

    const getSequentialIndex = () => {
      const activeBlockIndex = blockBoundaries.findIndex(boundary => elapsedSeconds < boundary);
      return activeBlockIndex === -1 ? blockBoundaries.length - 1 : activeBlockIndex;
    };

    const updateDisplay = () => {
      const mins = Math.floor(Math.max(0, timeLeft) / 60);
      const secs = Math.max(0, timeLeft) % 60;
      renderDotMatrix(countdownMatrix, `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);

      let readout = '';
      if (intervalType === 'sequential') {
        const safeBlockIndex = getSequentialIndex();
        const blockStart = safeBlockIndex === 0 ? 0 : blockBoundaries[safeBlockIndex - 1];
        const blockEnd = blockBoundaries[safeBlockIndex] || totalDuration;
        const blockTimeLeft = Math.max(0, blockEnd - elapsedSeconds);
        const blockName = blocks[safeBlockIndex]?.name || `Bloque ${safeBlockIndex + 1}`;
        readout = `${blockName} - ${String(Math.floor(blockTimeLeft / 60)).padStart(2, '0')}:${String(blockTimeLeft % 60).padStart(2, '0')}`;
      }
      subtleReadout.textContent = readout;
      subtleReadout.hidden = !readout;
    };

    const synthController = bindSynthPanel({
      root: timerEl,
      idPrefix: 'med-active',
      synthEngine: synth,
      statusWithWave: false,
      getState: getAudioState,
      setState: setAudioState,
      onChange: updateDisplay
    });

    const updateGrid = () => {
      const safeElapsed = Math.min(Math.max(getElapsedMs() / 1000, 0), totalDuration);
      const activeDotsLimit = Math.min(totalDotsCount, Math.floor((safeElapsed / totalDuration) * totalDotsCount));
      dots.forEach((dot, index) => {
        if (index < activeDotsLimit) {
          dot.style.setProperty('--dot-color', 'var(--timer-shell-ink, var(--color-text-main))');
          dot.style.setProperty('--dot-glow', 'rgba(232, 230, 227, 0.55)');
          dot.classList.add('dot-on');
        } else if (dot.classList.contains('dot-on')) {
          dot.style.removeProperty('--dot-color');
          dot.style.removeProperty('--dot-glow');
          dot.classList.remove('dot-on');
        }
      });
    };

    const startAnimationLoop = () => {
      if (gridAnimFrame) return;
      const loop = () => {
        updateGrid();
        gridAnimFrame = requestAnimationFrame(loop);
      };
      gridAnimFrame = requestAnimationFrame(loop);
    };

    const stopAnimationLoop = () => {
      if (!gridAnimFrame) return;
      cancelAnimationFrame(gridAnimFrame);
      gridAnimFrame = null;
    };

    const setPaused = (paused) => {
      isPaused = paused;
      btnFlow.classList.toggle('btn-acu-active', !isPaused);
      btnFlow.title = isPaused ? 'Reanudar' : 'Pausar';
      flowLabel.textContent = isPaused ? 'Reanudar' : 'Pausar';
      flowIcon.innerHTML = isPaused
        ? '<polygon points="6 4 19 12 6 20 6 4"></polygon>'
        : '<rect x="6" y="4" width="3" height="16" rx="1"></rect><rect x="15" y="4" width="3" height="16" rx="1"></rect>';

      if (isPaused) {
        phaseElapsedBeforePause += Date.now() - phaseStartTime;
        stopAnimationLoop();
      } else {
        phaseStartTime = Date.now();
        startAnimationLoop();
      }
    };

    const cleanupTimer = async () => {
      clearInterval(timerInterval);
      stopAnimationLoop();
      synth.stop();
      await wakeLockController.release();
    };

    const finishMeditation = async () => {
      await cleanupTimer();
      playQuartzBowlRing(432, 4.5);
      setTimeout(() => playQuartzBowlRing(432, 4.0), 2000);

      const durationMin = Math.max(1, Math.round(totalDuration / 60));
      const details = intervalType === 'equidistant'
        ? `Fijos: campanas cada ${bellMins}m ${bellSecs}s`
        : intervalType === 'random'
          ? `Aleatorios: ${randomBellsCount} campanas`
          : `Secuencia: ${activePresetName ? `"${activePresetName}" · ` : ''}${formatSequenceBlocksSummary(blocks)}`;

      const notes = intervalType === 'sequential' && activePresetName
        ? `Secuencia "${activePresetName}" completada (${durationMin} min).`
        : `Meditacion silenciosa completada (${durationMin} min).`;

      try {
        await addData(db, 'sessions_log', {
          type: 'meditation',
          sessionId: activePresetId || null,
          tags: ['meditation'],
          date: new Date().toISOString(),
          duration: durationMin,
          notes,
          details
        });
      } catch (err) {
        console.error('[Meditation] Error saving session log:', err);
      }

      alert('Sesion de meditacion completada.');
      activeView = 'lobby';
      await loadPresets();
      render();
    };

    const ringIfNeeded = () => {
      if (timeLeft <= 0) return;
      const shouldRing = (
        (intervalType === 'equidistant' && bellIntervalSeconds > 0 && elapsedSeconds % bellIntervalSeconds === 0) ||
        (intervalType === 'random' && randomTimes.includes(elapsedSeconds)) ||
        (intervalType === 'sequential' && blockBoundaries.slice(0, -1).includes(elapsedSeconds))
      );
      if (shouldRing) playQuartzBowlRing(648, 3.0);
    };

    timerInterval = setInterval(() => {
      if (isPaused) return;
      timeLeft--;
      elapsedSeconds++;
      updateDisplay();
      ringIfNeeded();
      if (timeLeft <= 0) finishMeditation();
    }, 1000);

    btnFlow.addEventListener('click', () => setPaused(!isPaused));

    btnSkip.addEventListener('click', () => {
      if (!canSkip) return;
      const currentIndex = getSequentialIndex();
      const nextBoundary = blockBoundaries[currentIndex] || totalDuration;
      elapsedSeconds = Math.min(nextBoundary, totalDuration);
      timeLeft = Math.max(0, totalDuration - elapsedSeconds);
      phaseStartTime = Date.now();
      phaseElapsedBeforePause = elapsedSeconds * 1000;
      if (timeLeft > 0) playQuartzBowlRing(648, 2.4);
      updateDisplay();
      updateGrid();
      if (timeLeft <= 0) finishMeditation();
    });

    btnStop.addEventListener('click', async () => {
      const wasPaused = isPaused;
      if (!isPaused) setPaused(true);
      if (await requestTimerExitConfirmation(timerEl)) {
        await cleanupTimer();
        activeView = 'lobby';
        render();
      } else if (!wasPaused) {
        setPaused(false);
      }
    });

    controls.addEventListener('mousemove', () => {
      controls.style.opacity = '1';
    });

    playQuartzBowlRing(432, 4.0);
    wakeLockController.request();
    updateDisplay();
    synthController.sync();
    startAnimationLoop();
  }
  const getAudioState = () => ({
    baseFreq: localBaseFreq,
    diffFreq: localFreq,
    audioMode: localAudioMode,
    isAudioActive: localAudioActive
  });

  const setAudioState = (next) => {
    if (next.baseFreq !== undefined) localBaseFreq = next.baseFreq;
    if (next.diffFreq !== undefined) localFreq = next.diffFreq;
    if (next.audioMode !== undefined) localAudioMode = next.audioMode;
    if (next.isAudioActive !== undefined) localAudioActive = next.isAudioActive;
  };

  await loadPresets();
  render();
}
