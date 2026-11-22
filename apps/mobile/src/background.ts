import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { ensureReady, sync } from './store';
import { rescheduleReminders } from './reminders';
import { updateWidgets } from './widget/handler';

/**
 * Every ~15 minutes (Android decides exactly when), even with the app closed:
 * fetch changes from the laptop, then refresh reminders and the widget.
 * This must be defined at the top level, before the app renders.
 */
export const SYNC_TASK = 'daybook-background-sync';

TaskManager.defineTask(SYNC_TASK, async () => {
  try {
    await ensureReady();
    await sync.syncNow();
    await rescheduleReminders();
    await updateWidgets();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundSync(): Promise<void> {
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(SYNC_TASK))) {
      await BackgroundTask.registerTaskAsync(SYNC_TASK, { minimumInterval: 15 });
    }
  } catch (e) {
    console.warn('background sync not available', e);
  }
}
