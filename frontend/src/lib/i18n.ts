import { derived, get, writable } from 'svelte/store';

/**
 * The languages of the interface, by ISO 639-1 code, with their own names.
 * A text is written in English in the code and looked up by that English
 * text in the catalog of the language (`lang/<code>.json`); a text a catalog
 * does not have is shown in English.
 */
export const LANGUAGES = {
	en: 'English',
	fr: 'Français',
	de: 'Deutsch',
	it: 'Italiano',
	es: 'Español',
	pt: 'Português',
	nl: 'Nederlands',
	pl: 'Polski',
	sv: 'Svenska',
	da: 'Dansk',
	fi: 'Suomi',
	cs: 'Čeština',
	ro: 'Română',
	el: 'Ελληνικά',
	hu: 'Magyar'
} as const;

export type Language = keyof typeof LANGUAGES;

const catalogs = import.meta.glob<Record<string, string>>('./lang/*.json', {
	eager: true,
	import: 'default'
});

function catalogOf(language: string): Record<string, string> {
	return catalogs[`./lang/${language}.json`] ?? {};
}

export function isLanguage(code: string | undefined): code is Language {
	return !!code && code in LANGUAGES;
}

/** The language of the device, when the interface has it, for before a user is signed in */
export function deviceLanguage(): Language {
	const code = navigator.language?.slice(0, 2).toLowerCase();
	return isLanguage(code) ? code : 'en';
}

export const locale = writable<Language>(deviceLanguage());

export type Translate = (text: string, values?: Record<string, string | number>) => string;

function translator(language: Language): Translate {
	const catalog = catalogOf(language);
	return (text, values) => {
		const translated = catalog[text] || text;
		return values
			? translated.replace(/\{(\w+)\}/g, (match, name: string) =>
					name in values ? String(values[name]) : match
				)
			: translated;
	};
}

/**
 * The texts of the interface in the language of the user: `$t('Try Again')`,
 * with values for the `{name}` in a text: `$t('Season {season}', { season })`
 */
export const t = derived(locale, translator);

/** `t` outside a component, as it is now */
export const translate: Translate = (text, values) => get(t)(text, values);
