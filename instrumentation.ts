export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ ensureOwner }, { bootModels }, { startAutoBackup }, { startIndexing }, { startIdleTimer }] = await Promise.all([import("./lib/auth"), import("./lib/models"), import("./lib/backup"), import("./lib/knowledge"), import("./lib/warm")]);
  await ensureOwner();
  bootModels();
  startAutoBackup();
  startIdleTimer();
  void startIndexing();
}
