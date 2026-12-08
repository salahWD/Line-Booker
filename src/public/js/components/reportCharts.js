// Owner report charts (Chart.js is loaded only on the reports page).
import { dataJson } from '../lib/i18n.js';

// The app's dark palette (input.css tokens): teal = attended, coral = no-show, amber = still
// upcoming, quiet grey-green = cancelled.
const COLORS = {
  completed: '#62c6b6',
  noShow: '#ec8b7c',
  cancelled: '#4b5a54',
  open: '#e7b24a',
};

export default () => ({
  init() {
    const daily = dataJson(this.$el, 'daily', []);
    const labels = dataJson(this.$el, 'labels', {});
    const start = () => {
      if (!window.Chart) return setTimeout(start, 100); // wait for the deferred script
      this.draw(daily, labels);
    };
    start();
  },

  draw(daily, labels) {
    const { Chart } = window;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.color = '#a5b0aa';
    Chart.defaults.borderColor = 'rgba(236, 231, 214, 0.08)';
    const days = daily.map((d) => d.day.slice(5)); // MM-DD
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const base = {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 400 },
      plugins: {
        legend: { rtl: true, position: 'bottom', labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3 } },
        tooltip: { rtl: true, backgroundColor: '#1a2a25', borderColor: 'rgba(236, 231, 214, 0.2)', borderWidth: 1, titleColor: '#f1efe6', bodyColor: '#d6d8cf', padding: 10, cornerRadius: 10 },
      },
      datasets: { bar: { maxBarThickness: 28 } },
    };

    this.charts = [
      new Chart(this.$refs.appointments, {
        type: 'bar',
        data: {
          labels: days,
          datasets: ['completed', 'noShow', 'cancelled', 'open'].map((key) => ({
            label: labels[key],
            data: daily.map((d) => d[key]),
            backgroundColor: COLORS[key],
            stack: 'a',
          })),
        },
        options: { ...base, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } } },
      }),
    ];
  },

  destroy() {
    this.charts?.forEach((c) => c.destroy());
  },
});
