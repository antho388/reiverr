<script lang="ts">
	import { t } from '$lib/i18n';
</script>

<div class="h-full w-full flex flex-col items-center justify-center">
	<div class="flex items-center justify-center hover:text-inherit selectable rounded-sm mb-2">
		<div class="rounded-full bg-amber-300 h-4 w-4 mr-2"></div>
		<h1 class="font-display uppercase font-semibold tracking-wider text-xl">{$t('Reiverr')}</h1>
	</div>
	<div>{$t('Loading...')}</div>
</div>
