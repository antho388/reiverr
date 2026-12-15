<script lang="ts">
	import { t } from '$lib/i18n';
	import Container from '$components/Container.svelte';
	import type { VpnServerDto, VpnSettingsDto } from '$lib/apis/reiverr/reiverr.openapi';
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import {
		downloadsQueries,
		reconnectVpn,
		updateVpnSettings
	} from '$lib/queries/downloads.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import { scrollIntoView } from '$lib/selectable';
	import classNames from 'classnames';
	import { Globe, Reload } from 'radix-icons-svelte';
	import Button from '../../components/Button/Button.svelte';
	import { createModal } from '../../components/Modal/modal.store';
	import SelectField from '../../components/SelectField.svelte';
	import Tag from '../../components/Tag.svelte';
	import Toggle from '../../components/Toggle.svelte';

	const ANY_COUNTRY = 'Any country';

	const settingsQuery = usePageQuery(() => downloadsQueries.vpnSettings());
	const statusQuery = usePageQuery(() => downloadsQueries.vpnStatus());
	const serversQuery = usePageQuery(() => downloadsQueries.vpnServers());

	let error = $state('');

	let settings = $derived(settingsQuery.data);
	let status = $derived(statusQuery.data);

	/** The countries VPN Gate has servers in, most servers first */
	let countries = $derived(countriesOf(serversQuery.data ?? []));

	const errorMessage = (e: any) => e?.response?.data?.message ?? e?.message;

	const STATE_LABELS = {
		off: 'Off',
		connecting: 'Connecting',
		connected: 'Connected',
		failed: 'Failed'
	} as const;

	function countriesOf(servers: VpnServerDto[]) {
		const byCode: Record<string, { code: string; name: string; servers: number }> = {};
		for (const server of servers) {
			const country = (byCode[server.countryCode] ??= {
				code: server.countryCode,
				name: server.country,
				servers: 0
			});
			country.servers++;
		}
		return Object.values(byCode).sort((a, b) => b.servers - a.servers);
	}

	const countryLabel = (code: string | null) => {
		if (!code) return ANY_COUNTRY;
		const country = countries.find((c) => c.code === code);
		return country ? `${country.name} (${code})` : code;
	};

	const formatSpeed = (bitsPerSecond: number) => `${Math.round(bitsPerSecond / 1_000_000)} Mbit/s`;

	async function save(next: VpnSettingsDto) {
		error = '';
		await updateVpnSettings(next).catch((e) => (error = errorMessage(e)));
	}

	function selectCountry(current: VpnSettingsDto) {
		createModal(SelectDialog, {
			title: 'VPN country',
			subtitle: 'The servers of VPN Gate to connect through',
			options: [ANY_COUNTRY, ...countries.map((c) => countryLabel(c.code))],
			selectedOption: countryLabel(current.country),
			handleSelectOption: (label: string) => {
				const country = countries.find((c) => countryLabel(c.code) === label)?.code ?? null;
				if (country !== current.country) save({ ...current, country });
			}
		});
	}

	async function reconnect() {
		error = '';
		await reconnectVpn().catch((e) => (error = errorMessage(e)));
	}
</script>

<Container>
	<div class="mb-8">
		<h1 class="h3 mb-1">{$t('VPN')}</h1>
		<p class="body">
			{$t(
				'Torrents connect to peers through a free VPN Gate server, without an account. The rest of the server stays on its own connection, and while the tunnel is down torrents connect to nothing. VPN Gate servers are run by volunteers and keep connection logs.'
			)}
		</p>
	</div>

	{#if status?.unavailable}
		<p class="text-secondary-300 mb-4">{status.unavailable}</p>
	{/if}

	{#if settings}
		<Container class="flex flex-col space-y-4 max-w-sm">
			<Toggle
				label={$t('Download through a VPN')}
				checked={settings.enabled}
				onChange={(enabled) => save({ ...settings, enabled })}
			/>
			<SelectField
				value={countryLabel(settings.country)}
				onEnter={scrollIntoView({ vertical: 128 })}
				onClickOrSelect={() => selectCountry(settings)}
			>
				{$t('Country')}
				{#snippet icon({ size, iconClass })}
					<Globe {size} class={classNames(iconClass)} />
				{/snippet}
			</SelectField>
		</Container>
	{:else if settingsQuery.error}
		<p class="error">{errorMessage(settingsQuery.error)}</p>
	{/if}

	{#if status && status.state !== 'off'}
		<div class="mt-8 space-y-2 max-w-lg">
			<div class="flex items-center space-x-4">
				<Tag
					label={STATE_LABELS[status.state]}
					type={status.state === 'failed'
						? 'error'
						: status.state === 'connected'
							? 'default'
							: 'progress'}
				/>
				{#if !status.killSwitch}
					<Tag label={$t('Torrents stopped')} type="error" />
				{/if}
			</div>
			{#if status.server}
				<p class="body">
					{status.server.hostName} · {status.server.country} · {formatSpeed(status.server.speed)}
				</p>
			{/if}
			{#if status.error}
				<p class="text-secondary-300">{status.error}</p>
			{/if}
		</div>
		{#if settings?.enabled}
			<Button
				class="mt-4"
				icon={Reload}
				action={reconnect}
				onEnter={scrollIntoView({ vertical: 128 })}
			>
				{$t('Use Another Server')}
			</Button>
		{/if}
	{/if}

	{#if error}
		<p class="error mt-4">{error}</p>
	{/if}
</Container>
