/** @type {import('tailwindcss').Config} */
// Cutline "teal & orange" grade: the classic film colour grade. Cool, deep teal shadows; warm
// bone highlights; one tungsten-orange accent. Token names are kept so every component maps over:
//   ink  = surfaces, from the page (950) through cards and hovers to borders (700–500)
//   fog  = type, from warm bone (100) down to quiet captions (500)
//   accent = tungsten orange: AI cuts, primary actions, the cut in the logo
//   sky  = teal, the user's own cuts   jade = done/ok   coral = danger   lilac = gold, Shorts
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#061012', 900: '#0A1719', 850: '#0E1C1F', 800: '#122327', 750: '#172A2E', 700: '#1E3439', 600: '#2A444A', 500: '#3B585E' },
        fog: { 100: '#F3EADB', 200: '#DCD2C1', 300: '#B3AA9A', 400: '#8C8679', 500: '#68645B' },
        accent: { 200: '#FFD5BC', 300: '#FFA978', 400: '#FF7B3D', 500: '#F2672B', 600: '#D9531C' },
        sky: { 300: '#9FDCD2', 400: '#5FBFB1', 500: '#3FA597' },
        jade: { 400: '#84CF94', 500: '#5DB570' },
        coral: { 400: '#FF7A72', 500: '#E5484D' },
        lilac: { 400: '#F2C25A', 500: '#E0A82E' },
        night: { 900: '#030809', 800: '#071012', 700: '#0D1B1E' },
      },
      fontFamily: {
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
        sans: ['Geist', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        lift: '0 1px 0 rgba(243,234,219,.04) inset, 0 16px 40px -18px rgba(0,0,0,.7)',
        glow: '0 0 0 1px rgba(255,123,61,.55), 0 0 0 4px rgba(255,123,61,.14)',
        print: '0 1px 0 rgba(243,234,219,.05) inset, 0 40px 80px -30px rgba(0,0,0,.8)',
      },
    },
  },
  plugins: [],
}
