<script lang="ts">
	import { deviceLanguage, isLanguage, locale } from '$lib/i18n';
	import { user } from '../../stores/user.store';

	// The language a user chose, else the device's, as before anyone signs in
	$effect(() => {
		const language = $user?.settings.language?.slice(0, 2);
		locale.set(isLanguage(language) ? language : deviceLanguage());
	});

	// A user who has not chosen a language gets the device's, saved so that the
	// server chooses the audio of their releases in it too
	let savedDeviceLanguage = false;
	$effect(() => {
		if (!$user || $user.settings.language || savedDeviceLanguage) return;
		savedDeviceLanguage = true;
		const language = deviceLanguage();
		user.updateUser((current) => ({ ...current, settings: { ...current.settings, language } }));
	});

	$effect(() => {
		document.documentElement.lang = $locale;
	});
</script>
