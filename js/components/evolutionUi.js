import { duplicateVersion, visibleRecords } from '../utils/evolution.js';

export function createArchiveFilter() {
  let showArchived = false;
  return function filterList(list, records, render) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = showArchived;
    checkbox.onchange = () => {
      showArchived = checkbox.checked;
      render();
    };
    label.append(checkbox, ' Mostrar archivadas');
    list.before(label);
    return visibleRecords(records, showArchived);
  };
}

export function addVersionActions(target, record, openCopy, saveStatus, badgeTarget = target) {
  const archived = record.status === 'archived';
  if (archived) {
    const badge = document.createElement('small');
    badge.textContent = 'Archivada';
    badgeTarget.append(badge);
  }
  for (const [label, action] of [
    ['Duplicar versión', () => openCopy(duplicateVersion(record))],
    [archived ? 'Reactivar' : 'Archivar', () => saveStatus(archived ? 'active' : 'archived')]
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'compound-text-action';
    button.textContent = label;
    button.onclick = async () => {
      button.disabled = true;
      try { await action(); }
      catch (error) { alert(error.message); }
      finally { button.disabled = false; }
    };
    target.append(button);
  }
}
