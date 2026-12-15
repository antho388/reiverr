<script lang="ts">
	import { t, translate } from '$lib/i18n';
	import { Reload } from 'radix-icons-svelte';
	import Button from './Button/Button.svelte';
	import Container from './Container.svelte';
	import Spinner from './Utils/Spinner.svelte';
	import classNames from 'classnames';

	/** What QueryStatus reads of the result of a query */
	interface QueryLike {
		isPending: boolean;
		isError: boolean;
		error: unknown;
		data?: unknown;
		refetch: () => Promise<unknown>;
	}

	interface Props {
		/** The queries of what the page shows; nothing is shown of them while any has data */
		queries: QueryLike[];
		/** Whether everything loaded and there is nothing to show */
		empty?: boolean;
		emptyText?: string;
		/** What failed to load, as "Could not load <what>" */
		what?: string;
		class?: string;
	}

	let {
		queries,
		empty = false,
		emptyText = 'Nothing here yet.',
		what = 'this page',
		class: className
	}: Props = $props();

	let hasData = $derived(queries.some((query) => query.data !== undefined));
	let failed = $derived(queries.filter((query) => query.isError));
	let loading = $derived(!hasData && queries.some((query) => query.isPending));

	function messageOf(error: unknown): string {
		const e = error as { response?: { data?: { message?: string } }; message?: string };
		const message = e?.response?.data?.message ?? e?.message;
		if (!message || /network error|failed to fetch/i.test(message)) {
			return translate(
				'The server cannot be reached. Check that it is running and that this device is online.'
			);
		}
		return message;
	}

	const retry = () => Promise.all(failed.map((query) => query.refetch()));
</script>

<!--
	What a page shows instead of nothing: a spinner while its data loads, what
	failed and a button to try again, or that there is nothing to show
-->
{#if failed.length}
	<Container
		class={classNames(
			'flex flex-col items-start space-y-4 rounded-xl bg-secondary-800/80 p-8 max-w-2xl',
			className
		)}
	>
		<h2 class="h3 text-red-400">{$t('Could not load {what}', { what: $t(what) })}</h2>
		<p class="body text-secondary-200">{messageOf(failed[0]?.error)}</p>
		<Button icon={Reload} action={retry}>{$t('Try Again')}</Button>
	</Container>
{:else if loading}
	<div
		class={classNames('flex items-center justify-center py-16 text-secondary-300', className)}
		role="status"
		aria-label={$t('Loading')}
	>
		<Spinner class="w-12 h-12" />
	</div>
{:else if empty}
	<p class={classNames('body text-secondary-300 py-8', className)}>{emptyText}</p>
{/if}
