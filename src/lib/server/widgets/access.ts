/**
 * Widgets reserved for certain groups. For everyone else they do not exist:
 * they are left out of dashboards and the catalog, and their API answers 404.
 * Stored widgets are kept, so they appear once a user joins the group.
 */
import { WIDGET_TYPES, type WidgetType } from '#lib/widgets/meta.ts';
import { hasRequiredGroup } from '../auth/groups';
import { getConfig } from '../config';
import type { DashboardView } from '../db/repositories/dashboards';
import { omitWidgets } from './order';

export function canUseWidget(type: string, groups: string[]): boolean {
	return type !== 'nextcloud-mail' || hasRequiredGroup(groups, getConfig().mailWidgetGroups);
}

export function availableWidgetTypes(groups: string[]): WidgetType[] {
	return WIDGET_TYPES.filter((type) => canUseWidget(type, groups));
}

/** The dashboard as the user may see it. */
export function visibleDashboard(view: DashboardView, groups: string[]): DashboardView {
	return { ...view, widgets: omitWidgets(view.widgets, (w) => canUseWidget(w.type, groups)) };
}
