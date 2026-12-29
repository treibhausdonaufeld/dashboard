<script lang="ts">
	/* Curated, tree-shaken icon set (lucide). Unknown names fall back to a grid icon. */
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import CakeIcon from '@lucide/svelte/icons/cake';
	import GavelIcon from '@lucide/svelte/icons/gavel';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import MailIcon from '@lucide/svelte/icons/mail';
	import VoteIcon from '@lucide/svelte/icons/vote';
	import CloudIcon from '@lucide/svelte/icons/cloud';
	import MessageCircleIcon from '@lucide/svelte/icons/message-circle';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import ImageIcon from '@lucide/svelte/icons/image';
	import ShareTwoIcon from '@lucide/svelte/icons/share-2';
	import ShoppingBasketIcon from '@lucide/svelte/icons/shopping-basket';
	import NetworkIcon from '@lucide/svelte/icons/network';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';
	import WalletIcon from '@lucide/svelte/icons/wallet';
	import LandmarkIcon from '@lucide/svelte/icons/landmark';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import FlameIcon from '@lucide/svelte/icons/flame';
	import VideoIcon from '@lucide/svelte/icons/video';
	import ArchiveIcon from '@lucide/svelte/icons/archive';
	import SendIcon from '@lucide/svelte/icons/send';
	import UserCogIcon from '@lucide/svelte/icons/user-cog';
	import UsersIcon from '@lucide/svelte/icons/users';
	import MenuIcon from '@lucide/svelte/icons/menu';
	import XIcon from '@lucide/svelte/icons/x';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import TrashTwoIcon from '@lucide/svelte/icons/trash-2';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import SunIcon from '@lucide/svelte/icons/sun';
	import MoonIcon from '@lucide/svelte/icons/moon';
	import MonitorIcon from '@lucide/svelte/icons/monitor';
	import LogOutIcon from '@lucide/svelte/icons/log-out';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import ArrowRightIcon from '@lucide/svelte/icons/arrow-right';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import CheckIcon from '@lucide/svelte/icons/check';
	import UndoTwoIcon from '@lucide/svelte/icons/undo-2';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import PanelLeftCloseIcon from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpenIcon from '@lucide/svelte/icons/panel-left-open';
	import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import MoveIcon from '@lucide/svelte/icons/move';
	import type { Component } from 'svelte';

	let { name, size = 20, label }: { name: string; size?: number; label?: string } = $props();

	const icons: Record<string, Component<Record<string, unknown>>> = {
		calendar: CalendarIcon,
		cake: CakeIcon,
		gavel: GavelIcon,
		'file-text': FileTextIcon,
		wrench: WrenchIcon,
		mail: MailIcon,
		vote: VoteIcon,
		cloud: CloudIcon,
		'message-circle': MessageCircleIcon,
		'message-square': MessageSquareIcon,
		image: ImageIcon,
		'share-2': ShareTwoIcon,
		'shopping-basket': ShoppingBasketIcon,
		network: NetworkIcon,
		'list-checks': ListChecksIcon,
		wallet: WalletIcon,
		landmark: LandmarkIcon,
		globe: GlobeIcon,
		flame: FlameIcon,
		video: VideoIcon,
		archive: ArchiveIcon,
		send: SendIcon,
		'user-cog': UserCogIcon,
		users: UsersIcon,
		menu: MenuIcon,
		x: XIcon,
		'refresh-cw': RefreshCwIcon,
		pencil: PencilIcon,
		plus: PlusIcon,
		settings: SettingsIcon,
		'trash-2': TrashTwoIcon,
		copy: CopyIcon,
		'grip-vertical': GripVerticalIcon,
		sun: SunIcon,
		moon: MoonIcon,
		monitor: MonitorIcon,
		'log-out': LogOutIcon,
		'chevron-left': ChevronLeftIcon,
		'chevron-right': ChevronRightIcon,
		'external-link': ExternalLinkIcon,
		'arrow-up': ArrowUpIcon,
		'arrow-down': ArrowDownIcon,
		'arrow-left': ArrowLeftIcon,
		'arrow-right': ArrowRightIcon,
		'circle-alert': CircleAlertIcon,
		check: CheckIcon,
		'undo-2': UndoTwoIcon,
		'layout-grid': LayoutGridIcon,
		'panel-left-close': PanelLeftCloseIcon,
		'panel-left-open': PanelLeftOpenIcon,
		'rotate-ccw': RotateCcwIcon,
		download: DownloadIcon,
		eye: EyeIcon,
		'eye-off': EyeOffIcon,
		move: MoveIcon
	};

	const Icon = $derived(icons[name] ?? LayoutGridIcon);
</script>

<Icon
	{size}
	aria-hidden={label ? undefined : 'true'}
	aria-label={label}
	role={label ? 'img' : undefined}
	strokeWidth={1.9}
/>
