import { requestWidgetUpdate, type WidgetTaskHandlerProps } from 'react-native-android-widget';
import { ensureReady, repo, sync } from '../store';
import { AgendaWidget } from './AgendaWidget';

export const WIDGET_NAME = 'Agenda';

/** Runs when Android asks for the widget: added, resized, periodic refresh, or tapped. */
export async function widgetTaskHandler({ widgetInfo, widgetAction, clickAction, clickActionData, renderWidget }: WidgetTaskHandlerProps) {
  await ensureReady();
  switch (widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      renderWidget(AgendaWidget(widgetInfo));
      break;
    case 'WIDGET_CLICK':
      if (clickAction === 'TOGGLE_TASK' && typeof clickActionData?.id === 'string') {
        repo.toggleDone(clickActionData.id, typeof clickActionData.date === 'string' ? clickActionData.date : undefined);
        renderWidget(AgendaWidget(widgetInfo));
        // Let the laptop know too (fine if there's no internet; it goes next time).
        await sync.syncNow();
      }
      break;
    default:
      break;
  }
}

/** Redraw every Daybook widget on the home screen with the latest data. */
export async function updateWidgets(): Promise<void> {
  try {
    await requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget: (info) => AgendaWidget(info) });
  } catch {
    // No widget placed, or not running on Android.
  }
}
