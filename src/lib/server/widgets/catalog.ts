import { WIDGETS } from '#lib/widgets/meta.ts';
import { availableWidgetTypes } from './access';
import { OPTIONS_FOR } from './service';
import { normalizeSettings } from './schemas';

/** Widget catalog for a user with these groups: metadata plus default settings and option kinds. */
export function catalog(groups: string[]) {
	return availableWidgetTypes(groups).map((type) => ({
		...WIDGETS[type],
		defaultSettings: normalizeSettings(type, {}),
		optionKinds: OPTIONS_FOR[type]
	}));
}
