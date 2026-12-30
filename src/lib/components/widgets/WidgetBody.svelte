<script lang="ts">
	import type {
		BirthdayItem,
		CalendarEvent,
		DecisionItem,
		IssueItem,
		MailItem,
		MatrixMessageItem,
		PollItem,
		ProtocolItem
	} from '#lib/widgets/meta.ts';
	import {
		dayParts,
		formatDate,
		formatFull,
		formatTime,
		relative,
		type Fmt
	} from '#lib/client/format.ts';

	let {
		type,
		data,
		settings,
		fmt
	}: { type: string; data: { items: unknown[] }; settings: Record<string, unknown>; fmt: Fmt } =
		$props();

	const items = $derived(data.items);
	const ext = { target: '_blank', rel: 'noopener noreferrer' } as const;
</script>

<ul class="items" role="list">
	{#if type === 'nextcloud-calendar'}
		{#each items as CalendarEvent[] as ev (ev.id + ev.start)}
			{@const parts = dayParts(ev.start, fmt)}
			<li>
				<a class="row" href={ev.url} {...ext}>
					<span class="date-badge" aria-hidden="true">
						<span class="d">{parts.day}</span><span class="m">{parts.month}</span>
					</span>
					<span class="body">
						<span class="title">
							{#if settings.showColor && ev.calendar.color}<span
									class="dot"
									style:background={ev.calendar.color}
								></span>{/if}
							{ev.title}
						</span>
						<span class="meta">
							<time datetime={ev.start} title={formatFull(ev.start, fmt)}>
								{#if ev.inProgress}<strong>Läuft gerade</strong> ·
								{/if}
								{parts.weekday}{ev.allDay
									? ', ganztägig'
									: `, ${formatTime(ev.start, fmt)}${ev.end ? `–${formatTime(ev.end, fmt)}` : ''}`}
							</time>
							{#if settings.showLocation && ev.location}
								· {ev.location}{/if}
						</span>
						{#if settings.showDescription && ev.description}<span class="preview">
								{ev.description}
							</span>{/if}
						<span class="sr-only">{formatFull(ev.start, fmt)}, Kalender {ev.calendar.name}</span>
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'nextcloud-birthdays'}
		{#each items as BirthdayItem[] as b (b.id)}
			{@const parts = dayParts(b.date, fmt)}
			<li>
				<a class="row" href={b.url} {...ext}>
					<span class="date-badge" aria-hidden="true">
						<span class="d">{parts.day}</span><span class="m">{parts.month}</span>
					</span>
					<span class="body">
						<span class="title">{b.name}</span>
						<span class="meta">
							{b.daysUntil === 0
								? 'Heute 🎉'
								: b.daysUntil === 1
									? 'Morgen'
									: `in ${b.daysUntil} Tagen`}
							{#if settings.showAge && b.turning}
								· wird {b.turning}{/if}
						</span>
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'bot-decisions'}
		{#each items as DecisionItem[] as d (d.id)}
			<li>
				<a class="row" href={d.url} {...ext}>
					<span class="body">
						<span class="title">{d.title}</span>
						<span class="preview">{d.text}</span>
						<span class="meta">
							{#if d.date}<time datetime={d.date}>{formatDate(d.date, fmt, true)}</time> ·
							{/if}{d.group}
							{#if d.validUntil}
								· gültig bis {formatDate(d.validUntil, fmt, true)}{/if}
						</span>
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'bot-protocols'}
		{#each items as ProtocolItem[] as p (p.id)}
			<li>
				<a class="row" href={p.url} {...ext}>
					{#if p.date}
						{@const parts = dayParts(p.date, fmt)}
						<span class="date-badge" aria-hidden="true">
							<span class="d">{parts.day}</span><span class="m">{parts.month}</span>
						</span>
					{/if}
					<span class="body">
						<span class="title">{p.title}</span>
						<span class="meta">
							{p.group}{#if p.attendeeCount}
								· {p.attendeeCount} anwesend{/if}{#if p.decisionCount}
								· {p.decisionCount}
								{p.decisionCount === 1 ? 'Beschluss' : 'Beschlüsse'}{/if}
						</span>
						{#if p.preview}<span class="preview">{p.preview}</span>{/if}
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'meldesystem-issues'}
		{#each items as IssueItem[] as i (i.id)}
			<li>
				<a class="row" href={i.url} {...ext}>
					<span class="body">
						<span class="title">{i.title}</span>
						<span class="meta">
							<span class="chip urgency-{i.urgency}">{i.urgencyLabel}</span>
							<span class="chip">{i.statusLabel}</span>
							{#if i.room}{i.room}{/if}
							{#if i.updatedAt}
								· <time datetime={i.updatedAt}>{relative(i.updatedAt, fmt)}</time>{/if}
						</span>
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'nextcloud-mail'}
		{#each items as MailItem[] as m (m.id)}
			<li>
				<a class="row" class:unread={m.unread} href={m.url} {...ext}>
					<span class="body">
						<span class="title">
							{#if m.unread}<span class="sr-only">Ungelesen: </span>{/if}{m.subject ||
								'(kein Betreff)'}
						</span>
						<span class="meta">
							{m.from} ·
							<time datetime={m.date} title={formatFull(m.date, fmt)}>{relative(m.date, fmt)}</time>
						</span>
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'nextcloud-polls'}
		{#each items as PollItem[] as p (p.id)}
			<li>
				<a class="row" href={p.url} {...ext}>
					<span class="body">
						<span class="title">{p.title}</span>
						<span class="meta">
							{#if p.owner}von {p.owner}{/if}
							{#if p.expire}
								· endet <time datetime={p.expire}>{relative(p.expire, fmt)}</time>{/if}
						</span>
					</span>
				</a>
			</li>
		{/each}
	{:else if type === 'matrix-messages'}
		{#each items as MatrixMessageItem[] as m (m.id)}
			<li>
				<a class="row" href={m.url} {...ext}>
					<span class="body">
						<span class="title">{m.sender}</span>
						<span class="meta">
							<time datetime={m.sentAt} title={formatFull(m.sentAt, fmt)}>
								{relative(m.sentAt, fmt)}
							</time>
							{#if m.edited}
								· bearbeitet{/if}
						</span>
						<span class="message">{m.text}</span>
					</span>
				</a>
			</li>
		{/each}
	{/if}
</ul>

<style>
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li + li {
		border-top: 1px solid var(--line);
	}
	.row {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		padding: 10px 4px;
		color: inherit;
		text-decoration: none;
		border-radius: var(--radius-sm);
		min-height: 44px;
	}
	.row:hover .title {
		color: var(--primary);
		text-decoration: underline;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}
	.title {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.unread .title {
		font-weight: 800;
	}
	.unread::before {
		content: '';
		flex: none;
		width: 8px;
		height: 8px;
		margin-top: 8px;
		border-radius: 50%;
		background: var(--primary);
	}
	.meta {
		font-size: var(--text-sm);
		color: var(--muted);
	}
	.preview {
		font-size: var(--text-sm);
		color: var(--muted);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.message {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.date-badge {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 46px;
		height: 46px;
		border-radius: var(--radius-sm);
		background: var(--surface-2);
		color: var(--primary);
		line-height: 1.05;
	}
	.date-badge .d {
		font-weight: 800;
		font-size: var(--text-lg);
	}
	.date-badge .m {
		font-size: var(--text-xs);
		text-transform: uppercase;
		font-weight: 700;
	}
	.dot {
		display: inline-block;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		margin-right: 4px;
		vertical-align: 1px;
	}
	.chip {
		display: inline-block;
		margin-right: 4px;
		font-size: var(--text-xs);
		font-weight: 700;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--ink);
	}
	.urgency-dringend {
		background: var(--err-bg);
		color: var(--err);
	}
	.urgency-bald {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}
</style>
