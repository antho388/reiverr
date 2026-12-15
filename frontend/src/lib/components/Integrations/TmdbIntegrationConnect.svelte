<script lang="ts">
	import { t } from '$lib/i18n';
	import Container from '../Container.svelte';
	import { connectTmdbAccount, requestTmdbToken } from '../../queries/tmdb.queries';
	import Button from '../Button/Button.svelte';
	import { ExternalLink, Reload } from 'radix-icons-svelte';
	import Spinner from '../Utils/Spinner.svelte';

	interface Props {
		onConnected?: () => void;
	}

	let { onConnected }: Props = $props();

	let requestToken: string | undefined = $state(undefined);
	let connectLink: string | undefined = $derived(
		requestToken
			? `https://www.themoviedb.org/auth/access?request_token=${requestToken}`
			: undefined
	);
	let qrCode: string | undefined = $derived(
		connectLink
			? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(connectLink)}`
			: undefined
	);
	let loading = $state(true);
	let error: string = $state('');

	const errorMessage = (e: unknown) =>
		(e as { message?: string })?.message || 'TMDB cannot be reached. Check the connection.';

	generateLink();

	async function generateLink() {
		loading = true;
		error = '';
		requestToken = undefined;
		try {
			const response = await requestTmdbToken();
			if (!response?.request_token) throw new Error('TMDB did not give a link to connect with.');
			requestToken = response.request_token;
		} catch (e) {
			error = errorMessage(e);
		} finally {
			loading = false;
		}
	}

	async function completeConnection() {
		if (!requestToken) return;
		error = '';
		try {
			await connectTmdbAccount(requestToken);
			onConnected?.();
		} catch (e) {
			error = errorMessage(e);
		}
	}
</script>

<h1 class="h3 mb-2">{$t('Connect a TMDB Account')}</h1>
<div class="body mb-8">
	{$t(
		'To connect your TMDB account, log in via the link below and then click "Complete Connection".'
	)}
</div>

{#if loading}
	<div class="flex justify-center mb-8"><Spinner /></div>
{:else if qrCode}
	<div
		class="w-[150px] h-[150px] bg-contain bg-center mb-8 mx-auto"
		style={`background-image: url(${qrCode})`}
	></div>
{/if}

{#if error}
	<div class="text-red-500 mb-4">{error}</div>
{/if}

<Container direction="horizontal" class="flex space-x-4 *:flex-1">
	{#if connectLink}
		<Button type="primary-dark" action={completeConnection}>{$t('Complete Connection')}</Button>
		<Button
			icon={ExternalLink}
			iconPosition="after"
			type="primary-dark"
			onClickOrSelect={() => window.open(connectLink)}
		>
			{$t('Open Link')}
		</Button>
	{:else if !loading}
		<Button type="primary-dark" icon={Reload} action={generateLink}>{$t('Try Again')}</Button>
	{/if}
</Container>
