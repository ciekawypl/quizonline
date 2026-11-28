<script lang="ts">
    import type { PageProps } from './$types';
    import { Bar } from 'svelte-chartjs';
    import {
        Chart as ChartJS,
        Title, Tooltip, Legend,
        BarElement, CategoryScale, LinearScale, Colors
    } from 'chart.js';
    
    import { summarizeScores } from '$lib/stats';

    ChartJS.register(Title, Tooltip, Legend, BarElement, CategoryScale, LinearScale);

    let { data }: PageProps = $props();

    let summary = $derived(summarizeScores(data.game.players.map((p) => p.score)));

    const chart_data = {
        // svelte-ignore state_referenced_locally
		labels: data.game.players.map(p => p.name),
        datasets: [{
            label: 'Wynik',
            // svelte-ignore state_referenced_locally
			data: data.game.players.map(p => p.score),
            backgroundColor: ["#f56b3d"],
        borderWidth: 2,
        }],
    };
</script>

<div class="grid grid-1-2">
	<article class="keepPadding">
		<hgroup>
			<h2>{data.game.title}</h2>
			<p>Informacje o quizie</p>
		</hgroup>
		<p>Ilość uczestników: {data.game.players.length}</p>
		{#if summary}
			<p>Średni wynik: {Math.round(summary.mean)}%</p>
			<p>Mediana wyników: {Math.round(summary.median)}%</p>
			<p>Najwyższy wynik: {summary.max}%</p>
			<p>Najniższy wynik: {summary.min}%</p>
		{/if}
	</article>
	<div>
		<Bar data={chart_data} options={{ responsive: true }} />
	</div>
</div>

<table>
	<thead>
		<tr>
			<td>Uczestnik</td>
			<td>Punkty</td>
			<td>Wynik</td>
		</tr>
	</thead>
	<tbody>
		{#each data.game.players as player}
			<tr>
				<td>{player.name}</td>
				<td>{player.points}</td>
				<td>{player.score}%</td>
			</tr>
		{/each}
	</tbody>
</table>
