export function visibleRecords(records, showArchived = false) {
  return showArchived ? records : records.filter(record => record.status !== 'archived');
}

export function duplicateVersion(record) {
  const copy = structuredClone(record);
  copy.id = `custom-${crypto.randomUUID()}`;
  copy.name += ' (copia)';
  copy.status = 'active';
  return copy;
}

export function strengthEntriesForLog(log) {
  if (log.type === 'strength') return log.strengthResult?.entries || [];
  if (log.type !== 'compound') return [];
  return (log.blocks || []).filter(block => block.module === 'strength')
    .flatMap(block => block.result?.entries || []);
}

export function hasExecution(log, exerciseId) {
  return strengthEntriesForLog(log).some(entry =>
    entry.exerciseId === exerciseId && entry.status !== 'skipped');
}
