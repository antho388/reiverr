<script lang="ts">
	import { t } from '$lib/i18n';
	import type { Snippet } from 'svelte';
	import { usePageQuery } from '$lib/queries/page-query';
	import { setTmdbAccount, tmdbQueries } from '$lib/queries/tmdb.queries';
	import { user } from '../../stores/user.store';
	import { createErrorNotification } from '../Notifications/notification.store';
	import SelectField from '../SelectField.svelte';
	import { Trash } from 'radix-icons-svelte';
	import classNames from 'classnames';
	interface Props {
		children?: Snippet<[{ connected: boolean }]>;
	}

	let { children }: Props = $props();

	let userId = $derived($user?.settings.tmdb.userId);
	const username = usePageQuery(() => ({ ...tmdbQueries.accountUsername(), enabled: !!userId }));

	const handleDisconnectTmdb = () =>
		setTmdbAccount({ userId: '', sessionId: '' }).catch((e) =>
			createErrorNotification(
				'Could not disconnect the account',
				e?.response?.data?.message ?? e?.message
			)
		);
</script>

{#if !username.isLoading}
	{#if userId}
		<SelectField value={username.data || 'TMDB account'} action={handleDisconnectTmdb}>
			{$t('Connected to')}
			{#snippet icon({ size, iconClass })}
				<Trash {size} class={classNames(iconClass, '')} />
			{/snippet}
		</SelectField>
	{/if}
	{@render children?.({ connected: !!userId })}
{/if}
