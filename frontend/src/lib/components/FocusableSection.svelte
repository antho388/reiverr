<script lang="ts">
	import { t } from '$lib/i18n';
	import type { Snippet } from 'svelte';
	import Container from './Container.svelte';
	interface Props {
		children?: Snippet;
	}

	let { children }: Props = $props();
</script>

<Container>
	<h1>{$t('Title')}</h1>
	{@render children?.()}
</Container>
