import { registerRootComponent } from 'expo';
import { registerWidgetTaskHandler } from 'react-native-android-widget';

import './src/background'; // defines the background sync task (must be top-level)
import { widgetTaskHandler } from './src/widget/handler';
import App from './App';

registerRootComponent(App);
registerWidgetTaskHandler(widgetTaskHandler);
