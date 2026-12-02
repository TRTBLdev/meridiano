import { addVersionActions, createArchiveFilter } from './evolutionUi.js';
import { getAllData, addData, putData } from '../db.js';
import { renderBreathworkScreen } from './breathwork.js';
import { renderStrengthScreen } from './strength.js';
import { renderMobilityScreen } from './mobility.js';
import { validateMobilityRoutine, estimateMobilityDuration } from '../utils/mobilityUtils.js';
import { renderYogaScreen } from './yoga.js';
import { renderAcupunctureScreen } from './acupuncture.js';
import { escapeHTML } from '../utils/sanitize.js';
import { renderTechnicalTitle } from './ui.js';
import { renderLobbyAction, renderLobbyShell } from './lobbyUi.js';
import { renderCompoundAction, renderCompoundSessionBlock, renderCompoundSessionCard } from './sessionsUi.js';
import { estimateStrengthCircuitDuration, getCircuitValidation } from '../utils/strengthUtils.js';
import { createCompoundSessionResult } from '../utils/sessionResults.js';

export async function renderSessionsScreen(container, db, onNavigate, initialSessionId = null, initialView = 'lobby') {
  let activeView = initialView; // 'lobby' | 'builder' | 'transition'
  const filterList = createArchiveFilter();
  let sessionsCatalog = [];
  let currentSession = null;
  let currentBlockIndex = 0;
  let currentBlockResults = [];
  let sessionStartedAt = 0;
  let strengthCircuits = [];
  let strengthExercises = [];
  let routineMode = 'habitual';

  // Estado del editor (builder)
  let editingSession = initialSessionId?.draft || null;
  if (editingSession) { activeView = 'builder'; initialSessionId = null; }
  let presetsCatalog = {
    breathwork: [],
    strength: [],
    mobility: [],
    yoga: [],
    acupuncture: []
  };

  async function loadData() {
    try {
      sessionsCatalog = await getAllData(db, 'compound_sessions');
      
      const bw = await getAllData(db, 'breathwork_patterns');
      const st = await getAllData(db, 'strength_circuits');
      const strengthExerciseCatalog = await getAllData(db, 'strength_exercises');
      const yg = await getAllData(db, 'yoga_sequences');
      const ac = await getAllData(db, 'acupuncture_sequences');
      const mobilityRoutines = await getAllData(db, 'mobility_routines');
      const mobilityExercises = await getAllData(db, 'mobility_exercises');

      presetsCatalog.breathwork = bw.map(p => ({ id: p.id, name: p.name, defaultDuration: (p.inhale + p.holdIn + p.exhale + p.holdOut) * 10 }));
      strengthCircuits = st;
      strengthExercises = strengthExerciseCatalog;
      presetsCatalog.strength = st
        .filter(circuit => getCircuitValidation(circuit, strengthExercises).isValid)
        .map(circuit => ({
          id: circuit.id,
          status: circuit.status,
          name: circuit.name,
          defaultDuration: estimateStrengthCircuitDuration(circuit, strengthExercises)
        }));
      presetsCatalog.yoga = yg.map(s => ({ id: s.id, status: s.status, name: s.name, defaultDuration: 600 }));
      presetsCatalog.acupuncture = ac.map(a => ({ id: a.id, name: a.name, defaultDuration: 420 }));
      presetsCatalog.mobility = mobilityRoutines.filter(r => !validateMobilityRoutine(r, mobilityExercises)).map(r => ({ id: r.id, status: r.status, name: r.name, defaultDuration: estimateMobilityDuration(r) }));

      // Si nos pasaron un sessionId inicial para editar
      if (initialSessionId && !editingSession) {
        const found = sessionsCatalog.find(s => s.id === initialSessionId);
        if (found) {
          initialSessionId = null;
          if (found.packId === 'integral-movimiento-v13') {
            currentSession = found;
            currentBlockIndex = 0;
            currentBlockResults = [];
            sessionStartedAt = Date.now();
            activeView = 'transition';
          } else {
            editingSession = JSON.parse(JSON.stringify(found));
            activeView = 'builder';
          }
        }
      }
    } catch (err) {
      console.error('[Sessions] Error al cargar datos del sistema:', err);
    }
  }

  function getStrengthBlockIssue(block) {
    if (block.module !== 'strength') return '';
    const circuit = strengthCircuits.find(item => item.id === block.presetId);
    if (!circuit) return 'Circuito de fuerza no disponible';
    return getCircuitValidation(circuit, strengthExercises).reason;
  }

  function getBlockIssue(block) {
    if (block.module === 'mobility' && !presetsCatalog.mobility.some(preset => preset.id === block.presetId)) return 'Rutina de movilidad no disponible o inválida';
    return getStrengthBlockIssue(block);
  }

  function getSessionIssue(session) {
    if (!Array.isArray(session.blocks) || session.blocks.length === 0) return 'Borrador sin bloques';
    const invalidBlock = session.blocks.find(block => getBlockIssue(block));
    return invalidBlock ? getBlockIssue(invalidBlock) : '';
  }

  async function refresh() {
    await loadData();
    container.innerHTML = '';
    if (activeView === 'transition' && currentSession) {
      // runCurrentBlock es el único lugar que presenta la transición. Llamar a
      // renderTransitionScreen aquí creaba dos cuentas regresivas consecutivas
      // al llegar desde una acción de cierre (p. ej. Fuerza B → B4).
      runCurrentBlock();
      return;
    }
    
    if (activeView === 'lobby') {
      renderLobby();
    } else if (activeView === 'builder') {
      renderBuilder();
    }
  }

  function renderLobby() {
    // El selector de modo vuelve a pintar la lista en el mismo contenedor.
    // Limpiar aquí evita apilar una segunda pantalla debajo de la anterior.
    container.innerHTML = '';
    const staging = document.createElement('div');
    staging.innerHTML = renderLobbyShell({
      title: 'Sesiones Compuestas',
      description: 'Rutinas integrales personalizables que encadenan respiración, fuerza, yoga y acupuntura en un solo flujo ininterrumpido.',
      action: renderLobbyAction({ kind: 'text', label: '+ Crear Sesión', id: 'btn-create-session' }),
      variant: 'list',
      className: 'compound-sessions-lobby',
      content: `
        <div class="routine-mode-selector" role="group" aria-label="Modo de rutina">
          <button type="button" class="compound-text-action routine-mode-btn ${routineMode === 'habitual' ? 'is-active' : ''}" data-mode="habitual" aria-pressed="${routineMode === 'habitual' ? 'true' : 'false'}">Habitual</button>
          <button type="button" class="compound-text-action routine-mode-btn ${routineMode === 'adapted' ? 'is-active' : ''}" data-mode="adapted" aria-pressed="${routineMode === 'adapted' ? 'true' : 'false'}">Adaptada por síntomas</button>
        </div>
        
        <p class="routine-mode-status" aria-live="polite">Mostrando rutinas: <strong>${routineMode === 'adapted' ? 'Adaptada por síntomas' : 'Habitual'}</strong></p>
        <div class="compound-sessions-list" id="sessions-list"></div>`
    });
    const layout = staging.firstElementChild;

    container.appendChild(layout);
    layout.querySelector('#btn-back-home').addEventListener('click', () => onNavigate('inicio'));
    layout.querySelector('#btn-create-session').addEventListener('click', () => {
      editingSession = {
        status: 'active',
        id: 'compound-' + Date.now(),
        name: 'Nueva Sesión Integrada',
        description: 'Descripción breve de la rutina...',
        blocks: [
          { module: 'breathwork', presetId: presetsCatalog.breathwork[0]?.id || 'breath-1', nameOverride: 'Respiración de Conexión', duration: 300 }
        ]
      };
      activeView = 'builder';
      refresh();
    });

    layout.querySelectorAll('.routine-mode-btn').forEach(button => {
      button.addEventListener('click', () => {
        routineMode = button.dataset.mode === 'adapted' ? 'adapted' : 'habitual';
        renderLobby();
      });
    });

    const listContainer = layout.querySelector('#sessions-list');
    
    const visible = filterList(listContainer, sessionsCatalog, renderLobby);
    const visibleSessions = visible
      .filter(session => (session.mode || 'habitual') === routineMode)
      .sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));

    if (visibleSessions.length === 0) {
      listContainer.innerHTML = '<p class="compound-sessions-empty">No hay sesiones disponibles. Haz clic en "+ Crear Sesión" para construir tu primera rutina.</p>';
      return;
    }

    visibleSessions.forEach(session => {
      const el = document.createElement('div');
      const invalidReason = getSessionIssue(session);
      el.className = `compound-session-card${invalidReason ? ' compound-session-card--invalid' : ''}`;
      
      const today = new Date().getDay();
      el.innerHTML = renderCompoundSessionCard(session, {
        invalidReason,
        system: session.packId === 'integral-movimiento-v13',
        suggested: session.suggestedWeekday === today
      });

      el.querySelector('.btn-edit-session')?.addEventListener('click', () => {
        editingSession = JSON.parse(JSON.stringify(session));
        activeView = 'builder';
        refresh();
      });

      addVersionActions(el.querySelector('.compound-session-card__icons'), session, copy => {
        delete copy.packId;
        editingSession = copy;
        activeView = 'builder';
        refresh();
      }, async status => {
        await putData(db, 'compound_sessions', { ...session, status });
        await refresh();
      });

      const playButton = el.querySelector('.btn-play-session');
      if (!invalidReason) {
        playButton.addEventListener('click', () => startSession(session));
      }

      listContainer.appendChild(el);
    });
  }

  /* =============================================================
     VISTA 2: CONSTRUCTOR / BUILDER DE SESIONES COMPUESTAS
     ============================================================= */
  function renderBuilder() {
    if (!editingSession) {
      activeView = 'lobby';
      refresh();
      return;
    }

    const layout = document.createElement('div');
    layout.className = 'dashboard-layout fade-in';

    layout.innerHTML = `
      <nav class="nav-bar">
        <div class="nav-logo dot-digital">M.</div>
        <ul class="nav-links">
          <li class="nav-item" id="btn-cancel-builder">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="19" y1="12" x2="5" y2="12"></line>
              <polyline points="12 19 5 12 12 5"></polyline>
            </svg>
            <span>Cancelar</span>
          </li>
        </ul>
      </nav>

      <main class="main-viewport" style="display: flex; flex-direction: column; align-items: center; justify-content: flex-start; padding: 20px; overflow-y: auto;">
        <div class="glass-panel compound-sessions-panel compound-sessions-builder">
          ${renderTechnicalTitle(sessionsCatalog.some(s => s.id === editingSession.id) ? 'Editar Sesión Compuesta' : 'Crear Sesión Compuesta', { style: 'margin-bottom: 16px;' })}

          <form id="form-builder" class="compound-builder-form">
            <div style="display: flex; flex-direction: column; gap: 4px;">
              <label style="font-size: 0.65rem; color: var(--color-text-muted); text-transform: uppercase; font-family: var(--font-digital);">Nombre de la Sesión</label>
              <input type="text" id="builder-name" class="acu-input-flat" value="${escapeHTML(editingSession.name)}" style="padding: 8px; font-size: 0.9rem;" required>
            </div>

            <div style="display: flex; flex-direction: column; gap: 4px;">
              <label style="font-size: 0.65rem; color: var(--color-text-muted); text-transform: uppercase; font-family: var(--font-digital);">Descripción / Intención Clínica</label>
              <textarea id="builder-desc" class="acu-input-flat" style="padding: 8px; font-size: 0.85rem; min-height: 60px; resize: vertical;" required>${escapeHTML(editingSession.description || '')}</textarea>
            </div>

            <div class="compound-builder-blocks">
              <div class="compound-builder-blocks__header">
                <label style="font-size: 0.75rem; font-weight: 600; text-transform: uppercase; font-family: var(--font-digital);">Bloques Secuenciales (${editingSession.blocks.length})</label>
                ${renderCompoundAction('+ Agregar Bloque', { id: 'btn-add-block' })}
              </div>

              <div id="blocks-container" class="compound-blocks-container"></div>
            </div>

            <div class="compound-builder-actions">
              ${renderCompoundAction('Guardar Sesión Compuesta', { type: 'submit', className: 'compound-primary-action' })}
              ${renderCompoundAction('Cancelar', { id: 'btn-discard', className: 'compound-secondary-action' })}
            </div>
          </form>
        </div>
      </main>
    `;

    container.appendChild(layout);

    layout.querySelector('#btn-cancel-builder').addEventListener('click', () => { activeView = 'lobby'; refresh(); });
    layout.querySelector('#btn-discard').addEventListener('click', () => { activeView = 'lobby'; refresh(); });
    layout.querySelector('#btn-add-block').addEventListener('click', () => {
      const defaultMod = 'breathwork';
      const defaultPreset = presetsCatalog.breathwork[0];
      editingSession.blocks.push({
        module: defaultMod,
        presetId: defaultPreset ? defaultPreset.id : 'preset-default',
        nameOverride: defaultPreset ? defaultPreset.name : 'Bloque Nuevo',
        duration: defaultPreset ? defaultPreset.defaultDuration : 300
      });
      renderBlocksList();
    });

    const form = layout.querySelector('#form-builder');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      editingSession.name = layout.querySelector('#builder-name').value.trim();
      editingSession.description = layout.querySelector('#builder-desc').value.trim();

      if (editingSession.blocks.length === 0) {
        alert('Debes incluir al menos un bloque en la sesión compuesta.');
        return;
      }

      const sessionIssue = getSessionIssue(editingSession);
      if (sessionIssue) {
        alert(`No puedes guardar una sesión inválida: ${sessionIssue}. Repara o elimina el bloque afectado.`);
        return;
      }

      try {
        await putData(db, 'compound_sessions', editingSession);
        alert('Sesión compuesta guardada exitosamente.');
        editingSession = null;
        activeView = 'lobby';
        refresh();
      } catch (err) {
        console.error('[Builder] Error al guardar sesión compuesta:', err);
        alert('Error al guardar la sesión compuesta en la base de datos.');
      }
    });

    function renderBlocksList() {
      const blocksContainer = layout.querySelector('#blocks-container');
      blocksContainer.innerHTML = '';

      if (editingSession.blocks.length === 0) {
        blocksContainer.innerHTML = '<p style="font-size:0.75rem; color:var(--color-text-muted); font-style:italic;">No hay bloques agregados. Haz clic en "+ Agregar Bloque".</p>';
        return;
      }

      editingSession.blocks.forEach((block, index) => {
        const blockEl = document.createElement('div');
        const invalidReason = getBlockIssue(block);
        blockEl.className = `compound-block${invalidReason ? ' compound-block--invalid' : ''}`;

        blockEl.innerHTML = renderCompoundSessionBlock(
          block,
          index,
          editingSession.blocks.length,
          presetsCatalog,
          { invalidReason }
        );

        // Eventos del bloque
        blockEl.querySelector('.btn-move-up').addEventListener('click', () => {
          if (index > 0) {
            const temp = editingSession.blocks[index];
            editingSession.blocks[index] = editingSession.blocks[index - 1];
            editingSession.blocks[index - 1] = temp;
            renderBlocksList();
          }
        });

        blockEl.querySelector('.btn-move-down').addEventListener('click', () => {
          if (index < editingSession.blocks.length - 1) {
            const temp = editingSession.blocks[index];
            editingSession.blocks[index] = editingSession.blocks[index + 1];
            editingSession.blocks[index + 1] = temp;
            renderBlocksList();
          }
        });

        blockEl.querySelector('.btn-remove-block').addEventListener('click', () => {
          editingSession.blocks.splice(index, 1);
          renderBlocksList();
        });

        const modSelect = blockEl.querySelector('.block-module-select');
        const presetSelect = blockEl.querySelector('.block-preset-select');
        const nameInput = blockEl.querySelector('.block-name-input');
        const durInput = blockEl.querySelector('.block-dur-input');

        modSelect.addEventListener('change', (e) => {
          block.module = e.target.value;
          const newPresets = (presetsCatalog[block.module] || []).filter(p => p.status !== 'archived');
          if (newPresets.length > 0) {
            block.presetId = newPresets[0].id;
            block.nameOverride = newPresets[0].name;
            block.duration = newPresets[0].defaultDuration;
          } else {
            block.presetId = '';
            block.nameOverride = 'Sin preset disponible';
            block.duration = 10;
          }
          renderBlocksList();
        });

        presetSelect.addEventListener('change', (e) => {
          block.presetId = e.target.value;
          const foundPreset = (presetsCatalog[block.module] || []).find(p => p.id === block.presetId);
          if (foundPreset) {
            block.nameOverride = foundPreset.name;
            block.duration = foundPreset.defaultDuration;
            nameInput.value = foundPreset.name;
            durInput.value = foundPreset.defaultDuration;
          }
        });

        nameInput.addEventListener('input', (e) => {
          block.nameOverride = e.target.value;
        });

        durInput.addEventListener('input', (e) => {
          block.duration = parseInt(e.target.value) || 60;
        });

        blocksContainer.appendChild(blockEl);
      });
    }

    renderBlocksList();
  }

  function startSession(session) {
    const invalidReason = getSessionIssue(session);
    if (invalidReason) {
      alert(`Esta sesión no puede iniciarse: ${invalidReason}. Edítala para reparar el flujo.`);
      return;
    }
    currentSession = session;
    currentBlockIndex = 0;
    currentBlockResults = [];
    sessionStartedAt = Date.now();
    runCurrentBlock();
  }

  function runCurrentBlock() {
    if (!currentSession || currentBlockIndex >= currentSession.blocks.length) {
      finishCompoundSession();
      return;
    }

    const block = currentSession.blocks[currentBlockIndex];
    renderTransitionScreen(block, () => {
      const orchestratorConfig = {
        presetId: block.presetId,
        duration: block.duration,
        onComplete: result => {
          if (result) currentBlockResults[currentBlockIndex] = result;
          currentBlockIndex++;
          runCurrentBlock();
        }
      };

      container.innerHTML = '';

      try {
        if (block.module === 'breathwork') {
          renderBreathworkScreen(container, db, onNavigate, orchestratorConfig);
        } else if (block.module === 'strength') {
          renderStrengthScreen(container, db, onNavigate, orchestratorConfig);
        } else if (block.module === 'mobility') {
          renderMobilityScreen(container, db, onNavigate, orchestratorConfig);
        } else if (block.module === 'yoga') {
          renderYogaScreen(container, db, onNavigate, orchestratorConfig);
        } else if (block.module === 'acupuncture') {
          renderAcupunctureScreen(container, db, onNavigate, orchestratorConfig);
        } else {
          console.warn(`[Sessions] Módulo desconocido: ${block.module}`);
          currentBlockIndex++;
          runCurrentBlock();
        }
      } catch (err) {
        console.error(`[Sessions] Error ejecutando bloque ${block.module}:`, err);
        container.innerHTML = `
          <div class="dashboard-layout" style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; background: #0A0A0A; color: #E8E6E3; padding: 24px; text-align: center;">
            <h2 style="color: #EF4444; font-size: 1.5rem; margin-bottom: 16px;">Error al Iniciar Bloque</h2>
            <p style="color: var(--color-text-muted); max-width: 500px; margin-bottom: 24px;">
              No se pudo cargar el ejercicio o técnica <strong>${escapeHTML(block.nameOverride || block.presetId)}</strong> del módulo <em>${escapeHTML(block.module)}</em>.
            </p>
            <div style="display: flex; gap: 12px;">
              <button id="btn-skip-failed-block" style="background: var(--color-accent, #F59E0B); color: #000; border: none; padding: 10px 20px; font-weight: 600; cursor: pointer;">
                Saltar este bloque
              </button>
              <button id="btn-abort-failed-session" style="background: transparent; border: 1px solid rgba(255,255,255,0.2); color: #E8E6E3; padding: 10px 20px; cursor: pointer;">
                Salir
              </button>
            </div>
          </div>
        `;
        container.querySelector('#btn-skip-failed-block')?.addEventListener('click', () => {
          currentBlockIndex++;
          runCurrentBlock();
        });
        container.querySelector('#btn-abort-failed-session')?.addEventListener('click', () => {
          onNavigate('sessions');
        });
      }
    });
  }

  function renderTransitionScreen(block, onReady) {
    activeView = 'transition';
    container.innerHTML = `
      <div class="dashboard-layout" style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; background: #0A0A0A; color: #E8E6E3;">
        ${renderTechnicalTitle('Preparando Siguiente Bloque', { style: 'font-size: 1.5rem; margin-bottom: 24px; color: var(--color-text-muted);' })}
        <div style="font-size: 2rem; font-weight: 300; margin-bottom: 8px;">${block.module.toUpperCase()}</div>
        <div style="font-size: 1.2rem; color: var(--color-text-muted);">${escapeHTML(block.nameOverride)}</div>
        
        <div id="countdown" style="font-size: 4rem; font-weight: 600; margin-top: 40px;">5</div>
        
        <button id="btn-cancel-transition" style="margin-top: 40px; background: transparent; border: 1px solid rgba(255,255,255,0.2); color: #E8E6E3; padding: 12px 24px; border-radius: 4px; cursor: pointer;">
          ABANDONAR SESIÓN
        </button>
      </div>
    `;

    let timeLeft = 5;
    const countEl = container.querySelector('#countdown');
    const interval = setInterval(() => {
      timeLeft--;
      if (timeLeft <= 0) {
        clearInterval(interval);
        onReady();
      } else {
        countEl.textContent = timeLeft;
      }
    }, 1000);

    container.querySelector('#btn-cancel-transition').addEventListener('click', () => {
      clearInterval(interval);
      if (confirm('¿Deseas cancelar la sesión compuesta actual?')) {
        onNavigate('inicio');
      } else {
        onReady();
      }
    });
  }

  async function finishCompoundSession() {
    let completedLogId = null;
    try {
      const completedAt = Date.now();
      const sessionResult = createCompoundSessionResult(
        currentSession.blocks,
        currentBlockResults,
        sessionStartedAt,
        completedAt
      );

      completedLogId = await addData(db, 'sessions_log', {
        type: 'compound',
        version: 2,
        sessionId: currentSession.id,
        packId: currentSession.packId || null,
        groupId: currentSession.groupId || null,
        slot: currentSession.slot || null,
        coverageKey: currentSession.coverageKey || currentSession.slot || null,
        suggestedWeekday: currentSession.suggestedWeekday ?? null,
        mode: currentSession.mode || 'habitual',
        tags: currentSession.tags || [],
        date: new Date(completedAt).toISOString(),
        startedAt: new Date(sessionStartedAt).toISOString(),
        completedAt: new Date(completedAt).toISOString(),
        duration: Math.max(1, Math.round(sessionResult.activeDurationSeconds / 60)),
        activeDurationSeconds: sessionResult.activeDurationSeconds,
        elapsedDurationSeconds: sessionResult.elapsedDurationSeconds,
        notes: `Sesión Compuesta Completada: ${currentSession.name}`,
        details: `Compuesta: ${escapeHTML(currentSession.name)}`,
        blocks: sessionResult.blocks,
        vitality: null
      });
    } catch (err) {
      console.error('[Sessions] Error saving compound session log:', err);
    }

    renderCompletionScreen(completedLogId);
  }

  function renderCompletionScreen(logId) {
    activeView = 'completed';
    const actions = Array.isArray(currentSession.completionActions) ? currentSession.completionActions : [];
    container.innerHTML = `
      <div class="dashboard-layout compound-completion-screen">
        <div class="vitality-completion-modal">
          ${renderTechnicalTitle('Sesión completada', { className: 'compound-completion-screen__title' })}
          <div class="compound-completion-screen__name">${escapeHTML(currentSession.name)}</div>
          <p class="compound-completion-screen__prompt">¿Cómo percibes tu energía al cerrar esta práctica?</p>
          
          <div class="vitality-options-grid" role="group" aria-label="Vitalidad al terminar">
            <button class="btn-vitality-option" data-vitality="calm" type="button" aria-pressed="false">
              <span class="vitality-option-emoji" aria-hidden="true">🌿</span>
              <span class="vitality-option-text">Calma</span>
            </button>
            <button class="btn-vitality-option" data-vitality="vital" type="button" aria-pressed="false">
              <span class="vitality-option-emoji" aria-hidden="true">⚡</span>
              <span class="vitality-option-text">Vital</span>
            </button>
            <button class="btn-vitality-option" data-vitality="fatigued" type="button" aria-pressed="false">
              <span class="vitality-option-emoji" aria-hidden="true">⏳</span>
              <span class="vitality-option-text">Fatigada</span>
            </button>
          </div>

          <div class="compound-completion-screen__actions">
            ${actions.map((action, index) => `<button type="button" class="compound-text-action" data-completion-action="${index}">${escapeHTML(action.label || 'Continuar')}</button>`).join('')}
            <button id="btn-session-finish" type="button" class="compound-text-action">Terminar y volver a Sesiones</button>
          </div>
        </div>
      </div>
    `;

    const optionBtns = container.querySelectorAll('.btn-vitality-option');
    optionBtns.forEach(btn => {
      btn.addEventListener('click', async () => {
        optionBtns.forEach(b => {
          b.classList.remove('selected');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('selected');
        btn.setAttribute('aria-pressed', 'true');
        const vitality = btn.getAttribute('data-vitality');
        if (!vitality || !logId) return;
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction('sessions_log', 'readwrite');
            const req = tx.objectStore('sessions_log').get(logId);
            req.onsuccess = () => {
              const record = req.result;
              if (record) {
                record.vitality = vitality;
                tx.objectStore('sessions_log').put(record);
              }
              resolve(record);
            };
            req.onerror = () => reject(req.error);
          });
        } catch (e) {
          console.warn('[Sessions] No se pudo actualizar vitalidad en log:', e);
        }
      });
    });

    container.querySelectorAll('[data-completion-action]').forEach(button => {
      button.addEventListener('click', () => {
        if (button.disabled) return;
        const action = actions[Number(button.dataset.completionAction)];
        if (!action) return;
        button.disabled = true;
        if (action.type === 'continue-session' && action.sessionId) {
          onNavigate('sessions', action.sessionId);
          return;
        }
        if (action.type === 'open-complement' && action.sequenceId) {
          onNavigate(action.module || 'acupuncture', { presetId: action.sequenceId, originLogId: logId, isComplement: true, requireFicha: true });
          return;
        }
        button.disabled = false;
      });
    });
    container.querySelector('#btn-session-finish').addEventListener('click', () => onNavigate('sessions'));
  }

  // Inicio
  refresh();
}
