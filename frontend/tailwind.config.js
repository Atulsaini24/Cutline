/** @type {import('tailwindcss').Config} */
// Cutline design tokens: a neutral, near-black "pro tool" palette with one violet accent.
// ink  = surfaces (950 is the page, 700/600 are borders), fog = text, accent = brand and AI,
// sky  = the user's own edits, jade = success, coral = danger, lilac = Shorts / secondary data.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#09090B', 900: '#0C0C0F', 850: '#111114', 800: '#16161A', 750: '#1C1C21', 700: '#25252B', 600: '#323239', 500: '#46464F' },
        fog: { 100: '#EDEDF0', 200: '#D1D1D6', 300: '#A6A6AF', 400: '#86868F', 500: '#64646C' },
        accent: { 200: '#DCD7FF', 300: '#B8AEFF', 400: '#8E80FF', 500: '#7566F2', 600: '#5B4BD8' },
        sky: { 300: '#9EE6F5', 400: '#56CFE8', 500: '#22B3D1' },
        jade: { 400: '#4ADE9A', 500: '#22C27D' },
        coral: { 400: '#FB7F7F', 500: '#EF5A5A' },
        lilac: { 400: '#F0A8E0', 500: '#DB7FC6' },
      },
      fontFamily: {
        display: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        lift: '0 1px 0 rgba(255,255,255,.03) inset, 0 12px 32px -12px rgba(0,0,0,.6)',
        glow: '0 0 0 1px rgba(142,128,255,.45), 0 0 0 4px rgba(142,128,255,.12)',
      },
    },
  },
  plugins: [],
}
