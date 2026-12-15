<script lang="ts">
	import { t } from '$lib/i18n';
	import Container from '$components/Container.svelte';
	import type { ReleasePreferencesDto } from '$lib/apis/reiverr/reiverr.openapi';
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import { scrollIntoView } from '$lib/selectable';
	import { createModal } from '../../components/Modal/modal.store';
	import { createErrorNotification } from '../../components/Notifications/notification.store';
	import SelectField from '../../components/SelectField.svelte';
	import Toggle from '../../components/Toggle.svelte';
	import { user } from '../../stores/user.store';

	const DEFAULTS: ReleasePreferencesDto = { mode: 'auto', quality: '1080p', audio: 'language' };

	const QUALITY_LABELS: Record<ReleasePreferencesDto['quality'], string> = {
		'2160p': '4K (2160p)',
		'1080p': 'Full HD (1080p)',
		'720p': 'HD (720p)'
	};
	const AUDIO_LABELS: Record<ReleasePreferencesDto['audio'], string> = {
		language: 'My language first',
		multi: 'MULTI (several audio tracks) first'
	};

	let preferences = $derived({ ...DEFAULTS, ...$user?.settings.releases });

	async function save(changes: Partial<ReleasePreferencesDto>) {
		const error = await user.updateUser((current) => ({
			...current,
			settings: { ...current.settings, releases: { ...preferences, ...changes } }
		}));
		if (error) createErrorNotification('Could not save the release settings', String(error));
	}

	function choose<T extends string>(title: string, labels: Record<T, string>, current: T) {
		createModal(SelectDialog, {
			title,
			options: Object.values<string>(labels),
			selectedOption: labels[current],
			handleSelectOption: (label: string) => {
				const value = (Object.keys(labels) as T[]).find((key) => labels[key] === label);
				if (value && value !== current) {
					save(
						title === 'Quality'
							? { quality: value as ReleasePreferencesDto['quality'] }
							: { audio: value as ReleasePreferencesDto['audio'] }
					);
				}
			}
		});
	}
</script>

<Container class="max-w-sm" onEnter={scrollIntoView({ vertical: 64 })}>
	<h1 class="h3 mb-2">{$t('Releases')}</h1>
	<p class="body mb-8">
		{$t(
			'What you request is downloaded from the release that fits these settings best: the quality, then the audio, then how well it is shared.'
		)}
	</p>
	<Container class="flex flex-col space-y-4">
		<SelectField
			value={QUALITY_LABELS[preferences.quality]}
			onClickOrSelect={() => choose('Quality', QUALITY_LABELS, preferences.quality)}
		>
			{$t('Quality')}
		</SelectField>
		<SelectField
			value={AUDIO_LABELS[preferences.audio]}
			onClickOrSelect={() => choose('Audio', AUDIO_LABELS, preferences.audio)}
		>
			{$t('Audio')}
		</SelectField>
		<div class="pt-4">
			<h2 class="h4 mb-2 text-secondary-300">{$t('Advanced')}</h2>
			<div class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2">
				<label class="mr-2" for="manual-releases">{$t('Choose releases myself')}</label>
				<Toggle
					checked={preferences.mode === 'manual'}
					onChange={(manual) => save({ mode: manual ? 'manual' : 'auto' })}
				/>
			</div>
			<p class="text-secondary-400">
				{$t('Requests then wait until you pick a release for them on the page of the title.')}
			</p>
		</div>
	</Container>
</Container>
