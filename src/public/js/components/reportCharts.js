// Owner report charts (Chart.js is loaded only on the reports page).
import { dataJson } from '../lib/i18n.js';

// The app's night-navy palette (input.css tokens): teal = attended, coral = no-show, amber = still
// upcoming, a quiet slate blue = cancelled.
const COLORS = {
  completed: '#3dd6c0',
  noShow: '#ff8a8a',
  cancelled: '#4a5b80',
  open: '#f5b041',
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
    Chart.defaults.color = '#a3b3d1';
    Chart.defaults.borderColor = 'rgba(120, 160, 255, 0.12)';
    const days = daily.map((d) => d.day.slice(5)); // MM-DD
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const base = {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 400 },
      plugins: {
        legend: { rtl: true, position: 'bottom', labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3 } },
        tooltip: { rtl: true, backgroundColor: '#10203f', borderColor: 'rgba(120, 160, 255, 0.24)', borderWidth: 1, titleColor: '#f4f7ff', bodyColor: '#d3ddf2', padding: 10, cornerRadius: 10 },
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
