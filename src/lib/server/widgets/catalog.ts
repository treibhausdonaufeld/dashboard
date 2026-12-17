import { WIDGETS, WIDGET_TYPES } from '#lib/widgets/meta.ts';
import { OPTIONS_FOR } from './service';
import { normalizeSettings } from './schemas';

/** Public widget catalog: metadata plus default settings and option kinds. */
export function catalog() {
	return WIDGET_TYPES.map((type) => ({
		...WIDGETS[type],
		defaultSettings: normalizeSettings(type, {}),
		optionKinds: OPTIONS_FOR[type]
	}));
}
