<script lang="ts">
	import { t } from '$lib/i18n';
	import Button from '$lib/components/Button/Button.svelte';
	import Container from '$lib/components/Container.svelte';
	import { Sheet } from '$lib/components/Sheet';
	import { useComponentStack } from '$lib/components/StackRouter/stack-router.store';

	const componentStack = useComponentStack();
</script>

<Sheet size="lg" onClose={() => componentStack.close()}>
	<h1 class="h3 mb-2">{$t('Sheet')}</h1>
	<p class="body mb-8">{$t('Opened with createModal. Back closes it, so does the cross.')}</p>
	<Container class="flex flex-col space-y-4">
		<Button onClickOrSelect={() => componentStack.close()}>{$t('Close')}</Button>
		<Button type="secondary" onClickOrSelect={() => componentStack.close()}>
			{$t('Also close')}
		</Button>
	</Container>
</Sheet>
