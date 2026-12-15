<script lang="ts">
	import Container from '$components/Container.svelte';
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import { LANGUAGES, isLanguage, locale, t, type Language } from '$lib/i18n';
	import { scrollIntoView } from '$lib/selectable';
	import { createModal } from '../../components/Modal/modal.store';
	import { createErrorNotification } from '../../components/Notifications/notification.store';
	import SelectField from '../../components/SelectField.svelte';
	import { user } from '../../stores/user.store';

	// The names of the languages are written in their own language, and are not translated
	const names = Object.values(LANGUAGES) as string[];

	async function save(language: Language) {
		const error = await user.updateUser((current) => ({
			...current,
			settings: { ...current.settings, language }
		}));
		if (error) createErrorNotification('Could not save the language', String(error));
	}

	function choose() {
		createModal(SelectDialog, {
			title: 'Language',
			subtitle: 'The language of the interface, and of the audio chosen for you',
			options: names,
			selectedOption: LANGUAGES[$locale],
			handleSelectOption: (name: string) => {
				const code = Object.keys(LANGUAGES).find((key) => LANGUAGES[key as Language] === name);
				if (isLanguage(code) && code !== $locale) save(code);
			}
		});
	}
</script>

<Container class="max-w-sm" onEnter={scrollIntoView({ vertical: 64 })}>
	<h1 class="h3 mb-8">{$t('Language')}</h1>
	<SelectField value={LANGUAGES[$locale]} onClickOrSelect={choose}>
		{$t('Language')}
	</SelectField>
</Container>
