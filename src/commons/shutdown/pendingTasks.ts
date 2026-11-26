// Tâches de fond lancées après la réponse HTTP (mises à jour des statements, notification Redis).
// L'arrêt propre les attend avant de fermer MongoDB et Redis.
const pendingTasks = new Set<Promise<unknown>>();

export const trackPendingTask = <T>(task: Promise<T>): Promise<T> => {
  pendingTasks.add(task);
  const forget = () => {
    pendingTasks.delete(task);
  };
  task.then(forget, forget);
  return task;
};

export const countPendingTasks = (): number => pendingTasks.size;

// Attend aussi les tâches ajoutées pendant l'attente.
export const waitForPendingTasks = async (): Promise<void> => {
  while (pendingTasks.size > 0) {
    await Promise.allSettled([...pendingTasks]);
  }
};
